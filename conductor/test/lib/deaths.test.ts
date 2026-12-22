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

test('changed code starts afresh', () => {
    follow(GEAR).book.died('slayer');
    expect(follow(GEAR, 'c2').book.count).toBe(0);
});
