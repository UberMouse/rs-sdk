import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { deathBook, dropDeaths } from '../../lib/deaths';
import { type World, world } from '../world';

const dir = mkdtempSync(join(tmpdir(), 'deaths-'));
const path = join(dir, 'deaths.json');
afterAll(() => rmSync(dir, { recursive: true }));
beforeEach(() => dropDeaths(path));

/** A book on a bot whose states are handed in one by one. */
function follow(start: World, code = 'c1') {
    let state = start.build();
    let listen: ((s: BotWorldState) => void) | undefined;
    const sdk = {
        getState: () => state,
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listen = l;
            return () => {};
        },
    };
    const book = deathBook(sdk, { path, code, warn: m => expect(m).toBe('') });
    const see = (w: World, respawns = 0) => {
        state = w.build();
        state.player!.respawnCount = respawns;
        listen?.(state);
    };
    return { book, see };
}
const GEAR = world().inv('Swordfish', 5, { id: 373 }).inv('Coins', 300).equipment({ name: 'Rune scimitar', id: 1333 });

test('what was carried at the death and is gone after it is lost; the next process knows', () => {
    const { book, see } = follow(GEAR);
    see(GEAR.inv('Law rune', 2));
    see(world().inv('Rune scimitar', 1, { id: 1333 }).inv('Coins', 1), 1);
    see(world().inv('Rune scimitar', 1, { id: 1333 }).inv('Coins', 1), 1);
    book.died('slayer');
    expect(book).toMatchObject({ count: 1, legs: ['slayer'], lost: ['Swordfish', 'Law rune'] });
    const next = follow(world()).book;
    expect(next).toMatchObject({ count: 1, legs: ['slayer'], lost: ['Swordfish', 'Law rune'] });
    next.died('troll');
    expect(follow(world()).book).toMatchObject({ count: 2, legs: ['slayer', 'troll'] });
});

test('changed code lets the legs be tried again, but brings no gear back', () => {
    const { book, see } = follow(GEAR);
    see(world(), 1);
    book.died('slayer');
    const { count, legs, lost } = follow(world(), 'c2').book;
    expect({ count, legs }).toEqual({ count: 1, legs: [] });
    expect(lost).toEqual(['Swordfish', 'Coins', 'Rune scimitar']);
});

test('a death counts though the process ends before the route is told of it', () => {
    follow(GEAR).see(world(), 1);
    expect(follow(world()).book).toMatchObject({ count: 1, legs: [], lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
});

test('a pack shown empty a few ticks before the respawn is still what was lost', () => {
    const { book, see } = follow(GEAR.tick(100));
    see(world().tick(103));
    see(world().tick(105), 1);
    book.died('slayer');
    expect(book).toMatchObject({ count: 1, lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
});

test('a death told of before its respawn shows counts once, and a later one counts again', () => {
    const { book, see } = follow(GEAR.tick(100));
    book.died('slayer');
    see(world().tick(102), 1);
    expect(book).toMatchObject({ count: 1, legs: ['slayer'], lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
    see(world().tick(400), 2);
    expect(book.count).toBe(2);
});

test("a new client's ticks start again: a death after that is one of its own", () => {
    const { book, see } = follow(GEAR.tick(9000));
    book.died('slayer');
    see(world().inv('Rope', 1, { id: 954 }).tick(5));
    see(world().tick(8), 1);
    expect(book).toMatchObject({ count: 2, lost: ['Rope'] });
});
