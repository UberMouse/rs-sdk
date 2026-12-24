import { afterAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { type Death, deathBook, dropDeaths, markLooked, takeReload } from '../../lib/deaths';
import { type World, world } from '../world';

const dir = mkdtempSync(join(tmpdir(), 'deaths-'));
const path = join(dir, 'deaths.json');
afterAll(() => rmSync(dir, { recursive: true }));
beforeEach(() => dropDeaths(path));

/** A book on a bot whose states are handed in one by one, and the deaths it said. */
function follow(start: World, code = 'c1', now?: () => number) {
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
    const book = deathBook(sdk, { path, code, warn: m => expect(m).toBe(''), onDeath: d => void said.push(d), now });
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
    expect(said).toEqual([
        { leg: 'slayer', gains: 'Slayer 5', tile, by: null, said: true, lost: ['Swordfish', 'Law rune'] },
    ]);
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

test('a gain starts the count again, until as many deaths as end the route; a look gives all tries back', () => {
    const { book, dies } = follow(GEAR);
    for (const xp of [100, 200, 300]) dies('slayer', `Slayer ${xp}`);
    expect(book.refuses('slayer')).toBeNull();
    dies('slayer', 'Slayer 400');
    expect(book.refuses('slayer')).toBe('4 deaths in it');
    markLooked(path);
    const next = follow(GEAR);
    expect([next.book.refuses('slayer'), next.book.count]).toEqual([null, 0]);
});

test('a quest got further when a phase ended that had not before, whatever order they come in', () => {
    const { book } = follow(GEAR);
    const dies = (...phases: string[]) => {
        book.playing('grail', () => 'grail started');
        book.did(phases);
        book.died('grail');
    };
    dies('bank', 'merlin');
    dies('bank', 'merlin', 'titan');
    expect(book.refuses('grail')).toBeNull();
    // the start again, after a restart
    const next = follow(GEAR);
    next.book.playing('grail', () => 'grail started');
    next.book.died('grail');
    expect(next.book.refuses('grail')).toBe(TWICE);
});

test('phases told after the respawn was seen are of that death', () => {
    const { book, see } = follow(GEAR.tick(100));
    for (const [phases, tick] of [
        [['bank'], 105],
        [['bank', 'titan'], 205],
    ] as const) {
        book.playing('grail', () => '');
        see(GEAR.tick(tick - 2), (tick - 105) / 100);
        see(world().tick(tick), (tick - 5) / 100);
        book.did(phases);
        book.died('grail');
    }
    expect(book.count).toBe(2);
    expect(book.refuses('grail')).toBeNull();
});

test('what a later run ends is not of the death before it', () => {
    const { book, see, said } = follow(GEAR.tick(100));
    book.playing('grail', () => '');
    see(GEAR.tick(103));
    see(world().tick(105), 1);
    book.did(['bank']);
    book.did(['titan']);
    see(world().tick(109), 1);
    expect(said).toMatchObject([{ phases: ['bank'] }]);
});

/** Far from Lumbridge, and home with the bare hands a death leaves. */
const AWAY = GEAR.inv('Rope', 1, { id: 954 }).player({ at: { x: 3200, z: 3400 } });
const HOME = world().inv('Rune scimitar', 1, { id: 1333 });

test('a death nobody was connected for is told by the last moment alive, to the next process', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => 'Slayer 5');
    see(AWAY.tick(101));
    const next = follow(HOME.tick(3));
    expect(next.book.count).toBe(0);
    next.see(HOME.tick(7));
    expect(next.said).toMatchObject([
        { leg: 'slayer', gains: 'Slayer 5', tile: { x: 3200, z: 3400 }, lost: ['Swordfish', 'Coins', 'Rope'] },
    ]);
    expect(next.book).toMatchObject({ count: 1, lost: ['Swordfish', 'Coins', 'Rope'] });
    // once
    const third = follow(HOME.tick(3));
    third.see(HOME.tick(7));
    expect([third.book.count, third.said.length]).toEqual([1, 0]);
});

test('and to the same process when only the client is new', () => {
    const { book, see, said } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    see(HOME.tick(2));
    see(HOME.tick(6));
    expect(said).toMatchObject([{ leg: 'slayer', lost: ['Swordfish', 'Coins', 'Rope'] }]);
});

test.each([
    ['still there', AWAY],
    ['in Lumbridge with its pack', GEAR.inv('Rope', 1, { id: 954 })],
    ['in Lumbridge less its food and coins', HOME.inv('Rope', 1, { id: 954 })],
    ['in Lumbridge, its pack not shown', world()],
    ['in Lumbridge with other things', world().inv('Bronze axe', 1, { id: 1351 })],
    ['somewhere else without its pack', HOME.player({ at: { x: 3200, z: 3440 } })],
])('a bot found %s has not died', (_, found) => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    const next = follow(found.tick(3));
    next.see(found.tick(7));
    expect(next.book.count).toBe(0);
});

test('found by a new client and told of by the run it ended too, it is one death', () => {
    const { book, see, said } = follow(
        GEAR.inv('Nose peg', 1, { id: 4168 })
            .tick(900)
            .player({ at: { x: 3200, z: 3400 } }),
    );
    book.playing('slayer', () => 'Slayer 5');
    see(
        GEAR.inv('Nose peg', 1, { id: 4168 })
            .tick(901)
            .player({ at: { x: 3200, z: 3400 } }),
    );
    for (let t = 2; t < 9; t++) see(world().tick(t).inv('Rune scimitar', 1, { id: 1333 }));
    expect(said).toHaveLength(1);
    book.died('slayer');
    expect(book.count).toBe(1);
});

test('told of by the run before the new client shows the pack, it is one death too', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    see(HOME.tick(2));
    book.died('slayer');
    for (let t = 3; t < 9; t++) see(HOME.tick(t));
    expect(book.count).toBe(1);
});

test('a pack shown late is judged once it is there', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    const next = follow(world().tick(3));
    next.see(world().tick(7));
    next.see(HOME.tick(9));
    expect(next.book.count).toBe(1);
});

test('a last moment alive of long ago tells of no death: the account may have been played by hand', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    const later = follow(HOME.tick(3), 'c1', () => Date.now() + 11 * 60_000);
    later.see(HOME.tick(7));
    expect(later.book.count).toBe(0);
});

test('a respawn that was seen is not found again by the next process', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    see(HOME.tick(103), 1);
    const next = follow(HOME.tick(3));
    // it ended before saying it
    expect(next.said).toHaveLength(1);
    next.see(HOME.tick(7));
    expect(next.book.count).toBe(1);
    expect(follow(HOME.tick(9)).said).toEqual([]);
});

test('a death told of whose respawn no client saw is not found again either', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    book.died('slayer');
    const next = follow(HOME.tick(3));
    next.see(HOME.tick(7));
    expect(next.book.count).toBe(1);
});

test('a process that starts before the login finds it too', () => {
    const { book, see } = follow(AWAY.tick(100));
    book.playing('slayer', () => '');
    see(AWAY.tick(101));
    const next = follow(world({ ...world().build(), player: null }));
    next.see(HOME.tick(3));
    next.see(HOME.tick(7));
    expect(next.book.count).toBe(1);
});

test('a reload asked for while the route runs is a look at the bot', () => {
    const { book, dies } = follow(GEAR);
    dies('slayer', '');
    dies('slayer', '');
    const file = join(dir, 'route-reload');
    expect(takeReload(file, book)).toBeNull();
    expect(book.count).toBe(2);
    writeFileSync(file, '');
    expect(takeReload(file, book)).toContain('asked for');
    expect(existsSync(file)).toBe(false);
    const next = follow(GEAR).book;
    expect([next.count, next.refuses('slayer')]).toEqual([0, null]);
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
