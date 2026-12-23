import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { type Death, deathBook, dropDeaths, markLooked } from '../../lib/deaths';
import { type World, world } from '../world';

const dir = mkdtempSync(join(tmpdir(), 'deaths-'));
const path = join(dir, 'deaths.json');
afterAll(() => rmSync(dir, { recursive: true }));
beforeEach(() => dropDeaths(path));

/** A book on a bot whose states are handed in one by one, and the deaths it said. */
function follow(start: World, code = 'c1') {
    let state = start.build();
    let listen: ((s: BotWorldState) => void) | undefined;
    const said: Death[] = [];
    const sdk = {
        getState: () => state,
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listen = l;
            return () => {};
        },
    };
    const book = deathBook(sdk, { path, code, warn: m => expect(m).toBe(''), onDeath: d => void said.push(d) });
    const see = (w: World, respawns = 0) => {
        state = w.build();
        state.player!.respawnCount = respawns;
        listen?.(state);
    };
    /** The bot dies in `leg`, which had got to `gains`. */
    const dies = (leg: string, gains: string) => {
        book.playing(leg, () => gains);
        book.died(leg);
    };
    return { book, see, said, dies };
}
const GEAR = world().inv('Swordfish', 5, { id: 373 }).inv('Coins', 300).equipment({ name: 'Rune scimitar', id: 1333 });
const assertSkills = (): string => {
    throw new Error('no skills');
};
const hit = (sourceType: 'npc' | 'other_player', sourceIndex: number, tick: number): CombatEvent => ({
    tick,
    type: 'damage_taken',
    damage: 9,
    sourceType,
    sourceIndex,
    targetType: 'player',
    targetIndex: 0,
});
const TWICE = '2 deaths in it with nothing gained between';

test('what was carried at the death and is gone after it is lost; the next process knows', () => {
    const { book, see, said } = follow(GEAR);
    book.playing('slayer', () => 'Slayer 5');
    see(GEAR.inv('Law rune', 2).player({ at: { x: 3200, z: 3400 } }));
    see(world().inv('Rune scimitar', 1, { id: 1333 }).inv('Coins', 1), 1);
    book.died('slayer');
    expect(book).toMatchObject({ count: 1, lost: ['Swordfish', 'Law rune'] });
    const tile = { x: 3200, z: 3400, level: 0 };
    expect(said).toEqual([{ leg: 'slayer', gains: 'Slayer 5', tile, by: null, lost: ['Swordfish', 'Law rune'] }]);
    expect(follow(world()).book).toMatchObject({ count: 1, lost: ['Swordfish', 'Law rune'] });
});

test('a death is said a few ticks after the respawn, though the leg goes on, with what hit last', () => {
    const { book, see, said } = follow(GEAR.tick(100));
    book.playing('slayer', () => 'Slayer 5');
    const fight = GEAR.tick(103).npc('Kurask', 3223, 3218, { index: 7 }).build();
    fight.combatEvents = [hit('npc', 7, 102)];
    see(world(fight));
    see(world().tick(105), 1);
    expect(said).toEqual([]);
    see(world().tick(109), 1);
    expect(said).toMatchObject([{ leg: 'slayer', by: 'Kurask', lost: ['Swordfish', 'Coins', 'Rune scimitar'] }]);
    // told of it later, it is the same death
    book.died('slayer');
    expect(book.count).toBe(1);
    expect(said).toHaveLength(1);
    const robbed = GEAR.tick(203).build();
    robbed.combatEvents = [hit('other_player', 4, 202)];
    see(world(robbed), 1);
    see(world().tick(205), 2);
    see(world().tick(209), 2);
    expect(said[1]!.by).toBe('a player');
});

test('a leg is refused after two deaths in it with nothing gained between, in the next process too', () => {
    const { book, dies } = follow(GEAR);
    dies('bones', 'Prayer 60');
    dies('slayer', 'Slayer 100');
    expect([book.refuses('bones'), book.refuses('slayer')]).toEqual([null, null]);
    const next = follow(GEAR);
    next.dies('bones', 'Prayer 60');
    expect(next.book.refuses('bones')).toBe(TWICE);
    expect(next.book.refuses('slayer')).toBeNull();
    expect(follow(GEAR).book.refuses('bones')).toBe(TWICE);
});

test('a gain starts the count again, and a fourth death in the leg ends that', () => {
    const { book, dies } = follow(GEAR);
    for (const xp of [100, 200, 300]) dies('slayer', `Slayer ${xp}`);
    expect(book.refuses('slayer')).toBeNull();
    markLooked(path);
    const next = follow(GEAR);
    next.dies('slayer', 'Slayer 400');
    expect(next.book.refuses('slayer')).toBe('4 deaths in it');
    expect(next.book.count).toBe(1);
});

test('gains that cannot be read are none', () => {
    const { book } = follow(GEAR);
    for (const read of [() => 'Slayer 1', () => assertSkills()]) {
        book.playing('slayer', read);
        book.died('slayer');
    }
    expect(book.refuses('slayer')).toBe(TWICE);
});

test('changed code lets the legs be tried again, but brings no gear back', () => {
    const { see, dies } = follow(GEAR);
    see(world(), 1);
    dies('slayer', '');
    dies('slayer', '');
    const { book } = follow(world(), 'c2');
    expect(book).toMatchObject({ count: 0, lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
    expect(book.refuses('slayer')).toBeNull();
});

test('a look at the bot lets the route and the leg go on, and forgets what was lost', () => {
    const { see, dies } = follow(GEAR);
    see(world(), 1);
    dies('slayer', '');
    dies('slayer', '');
    markLooked(path);
    const { book } = follow(world());
    expect(book).toMatchObject({ count: 0, lost: [] });
    expect(book.refuses('slayer')).toBeNull();
    dropDeaths(path);
    markLooked(path);
    expect(follow(world()).book.count).toBe(0);
});

test('a death counts though the process ends before the route is told of it', () => {
    const { book, see } = follow(GEAR);
    book.playing('slayer', () => 'Slayer 5');
    see(world(), 1);
    const next = follow(world());
    expect(next.book).toMatchObject({ count: 1, lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
    next.dies('slayer', 'Slayer 5');
    expect(next.book.refuses('slayer')).toBe(TWICE);
});

test('a pack shown empty a few ticks before the respawn is still what was lost', () => {
    const { book, see } = follow(GEAR.tick(100));
    see(world().tick(103));
    see(world().tick(105), 1);
    book.died('slayer');
    expect(book).toMatchObject({ count: 1, lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
});

test('a death told of before its respawn shows counts once, and a later one counts again', () => {
    const { book, see, said } = follow(GEAR.tick(100));
    book.died('slayer');
    see(world().tick(102), 1);
    see(world().tick(110), 1);
    expect(book).toMatchObject({ count: 1, lost: ['Swordfish', 'Coins', 'Rune scimitar'] });
    expect(said).toHaveLength(1);
    see(world().tick(400), 2);
    expect(book.count).toBe(2);
});

test("a new client's ticks start again: a death after that is one of its own", () => {
    const { book, see } = follow(GEAR.tick(9000));
    book.died('slayer');
    see(world().inv('Rope', 1, { id: 954 }).tick(5));
    see(world().tick(8), 1);
    see(world().tick(12), 1);
    expect(book).toMatchObject({ count: 2, lost: ['Rope'] });
});
