// Fight Arena begun again with the dialog history lost: the quest journal (arena_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import fightArena from '../../plans/fight-arena';
import { world } from '../world';
import { type Resumed, resumed as resumedPlan, resumedView } from './resumed';

const DRUNK = 'One of the guards told me that he really likes Khali Brew.';
const KEYS = "After plying one of the guards with some Khali Brew I was able to steal his keys. Now I've got the keys";
const OGRE = 'We went to the arena to save him. I need to protect Jeremy and his father from a huge Ogre.';
const OGRE_DOWN =
    'I had to fight a large Ogre to stop it killing Sir Servil. I should talk to Jeremy in the Fight Arena!';
const CELLS =
    "I had to fight a large Ogre to stop it killing Sir Servil. When I'd defeated it, General Khazard had me locked up.";
const SCORPION = `${CELLS} After I'd defeated the Scorpion, General Khazard ordered me to fight his pet, Bouncer.`;
const BOUNCER = `${CELLS} I defeated a giant Scorpion and a monstrous dog in the Fight Arena. General Khazard agreed to release the Servils, but he wants to kill me himself!`;
const FREED = `${CELLS} I defeated a giant Scorpion and a monstrous dog in the Fight Arena. General Khazard agreed to release the Servils. He challenged me to fight him, but I ran away.`;

const GUARD = { x: 2615, z: 3141 };
const ARENA = { x: 2603, z: 3154 };
const CELL = { x: 2600, z: 3142 };
const OUTSIDE = { x: 2607, z: 3151 };
const PACK = { 'Khazard cell keys': 1, Swordfish: 10 };
/** Protect from Melee, which the plan puts on before anything else in there. */
const PROTECT = 14;
const worn = ['Khazard armour', 'Khazard helmet'];
const LEVEL = 47;
const resumed = (plan: typeof fightArena, r: Resumed) => resumedPlan(plan, { points: LEVEL, prayerLevel: LEVEL, ...r });

describe('fight-arena begun again', () => {
    test.each([
        ['nothing read yet', CELL, PACK, [], undefined, 'journal-read'],
        [
            "the guard wants a brew: the road's prayer goes off first",
            GUARD,
            { Coins: 100 },
            [],
            DRUNK,
            'again-road-off',
        ],
        ['the keys are held', GUARD, PACK, [], KEYS, 'free-jeremy'],
        ['the ogre is out', ARENA, PACK, ['Khazard Ogre'], OGRE, 'ogre'],
        ['the ogre is gone, not killed', ARENA, PACK, [], OGRE, 'nudge'],
        ['the ogre is dead', ARENA, PACK, [], OGRE_DOWN, 'nudge'],
        ['in the cell', CELL, PACK, [], CELLS, 'cell-prayers'],
        ['the scorpion is out', ARENA, PACK, ['Khazard Scorpion'], CELLS, 'scorpion'],
        ['the scorpion is to come', ARENA, PACK, [], CELLS, 'nudge'],
        ['the Bouncer is out', ARENA, PACK, ['Bouncer'], SCORPION, 'bouncer'],
        ['the Bouncer is to come', ARENA, PACK, [], SCORPION, 'nudge'],
        ['the General has not spoken', ARENA, PACK, [], BOUNCER, 'nudge'],
        ['the Servils are free', ARENA, PACK, ['General Khazard'], FREED, 'arena-exit'],
        ['the Servils are free, out of the arena', OUTSIDE, PACK, [], FREED, 'protect-off'],
    ])('%s', (_name, at, held, npcs, journal, next) => {
        const ran = ['ring-look'];
        expect(resumed(fightArena, { quest: 'arena', at, held, worn, npcs, prayer: PROTECT, journal, ran })).toBe(next);
    });

    test('the prayer comes before the journal in the arena', () => {
        expect(resumed(fightArena, { quest: 'arena', at: ARENA, held: PACK, worn })).toBe('protect-on');
    });

    test('in the cell the guard has had his say', () => {
        expect(resumed(fightArena, { quest: 'arena', at: CELL, held: PACK, worn, journal: CELLS })).toBe('hengrad');
    });

    // The journal does not open under attack.
    test.each([
        ['Khazard Ogre', 'ogre'],
        ['Khazard Scorpion', 'scorpion'],
        ['Bouncer', 'bouncer'],
        ['General Khazard', 'arena-exit'],
    ])('in the fight with the %s', (npc, next) => {
        const at = { quest: 'arena', at: ARENA, held: PACK, worn, prayer: PROTECT };
        expect(resumed(fightArena, { ...at, npcs: [npc], inCombat: true })).toBe(next);
    });

    // The three beasts stand in their cages east of the ring, always in view.
    const caged = (journal: string | undefined, inRing?: string, inCombat = false) => {
        const names = ['Khazard Ogre', 'Khazard Scorpion', 'Bouncer'];
        const w = names.reduce(
            (sum, name, i) => sum.npc(name, name === inRing ? ARENA.x : 2608, name === inRing ? ARENA.z : 3159 + 3 * i),
            world()
                .player({ at: ARENA, inCombat, ...(inCombat ? { lastDamageTick: world().build().tick } : {}) })
                .quests({ arena: 'started' })
                .skill('Prayer', LEVEL)
                .inv('Khazard cell keys', 1, { id: 76 })
                .equipment(...worn.map((name, i) => ({ name, id: 100 + i }))),
        );
        const state = w.build();
        state.prayers = {
            activePrayers: Array.from({ length: 18 }, (_, i) => i === PROTECT),
            prayerPoints: LEVEL,
            prayerLevel: LEVEL,
        };
        const view = planView(state, {
            def: fightArena,
            summaries: new Map(fightArena.phases.map(p => [p.name, { runs: p.name === 'ring-look' ? 1 : 0 }])),
            last: null,
            bank: null,
            journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
            slayer: undefined,
        });
        return fightArena.phases.find(p => !p.when || p.when(view))?.name;
    };

    test.each([
        ['ogre to come', OGRE, undefined, 'nudge'],
        ['scorpion to come', CELLS, undefined, 'nudge'],
        ['Bouncer to come', SCORPION, undefined, 'nudge'],
        ['ogre out', OGRE, 'Khazard Ogre', 'ogre'],
        ['scorpion out', CELLS, 'Khazard Scorpion', 'scorpion'],
    ])('the cages full: %s', (_name, journal, inRing, next) => {
        expect(caged(journal, inRing)).toBe(next);
    });

    test('attacked by the ogre before the journal is read, the caged Bouncer is not the fight', () => {
        expect(caged(undefined, 'Khazard Ogre', true)).toBe('ogre');
    });

    // After the Bouncer: the dialog history in one go, and a journal read before the fight or never.
    const after = (
        pages: string[],
        { at = ARENA, journal, last = 'bouncer' }: { at?: typeof ARENA; journal?: string; last?: string } = {},
    ) => {
        const state = world()
            .player({ at })
            .quests({ arena: 'started' })
            .skill('Prayer', LEVEL)
            .inv('Khazard cell keys', 1, { id: 76 })
            .equipment(...worn.map((name, i) => ({ name, id: 100 + i })))
            .build();
        state.prayers = {
            activePrayers: Array.from({ length: 18 }, (_, i) => i === PROTECT),
            prayerPoints: LEVEL,
            prayerLevel: LEVEL,
        };
        // protect-off has run by the time Lady Servil is spoken to
        if (last === 'finish') state.prayers.activePrayers[PROTECT] = false;
        state.recentDialogs = pages.map(text => ({ text: [text], tick: 1, interfaceId: 0 }));
        const view = planView(state, {
            def: fightArena,
            summaries: new Map(
                fightArena.phases.map(p => [p.name, { runs: p.name === 'nudge' || p.name === 'start' ? 1 : 0 }]),
            ),
            last: { phase: last, status: 'done' } as never,
            bank: null,
            journal: { text: () => journal, age: () => (journal === undefined ? undefined : 3) },
            slayer: undefined,
        });
        return fightArena.phases.find(p => !p.when || p.when(view))?.name;
    };
    const DIED = "Nooooo! Bouncer! How dare you? You've taken the life of my only friend.";
    const LAST_PAGE = 'You must remain here so that I may at least have the pleasure of killing you myself.';
    const REFUSED = "Oh no, they won't stand a chance. Please go back and help.";

    test.each([
        ['the death scene cut short, in one go', [DIED], {}, 'nudge'],
        ['the same with the journal read before the Bouncer', [DIED], { journal: SCORPION }, 'nudge'],
        ["the General's last page seen", [DIED, LAST_PAGE], {}, 'arena-exit'],
        ['Lady Servil refuses', [DIED, REFUSED], { at: OUTSIDE, last: 'finish' }, 'back-in'],
        ['back in the arena after that', [DIED, LAST_PAGE, REFUSED], { last: 'back-in' }, 'nudge'],
    ])('%s', (_name, pages, more, next) => {
        expect(after(pages, more)).toBe(next);
    });
});

/** The step picked in Lumbridge or on the way back, the prayer off. */
const back = (
    at: { x: number; z: number },
    journal: string,
    held: Record<string, number> = {},
    dressed: string[] = [],
) => resumed(fightArena, { quest: 'arena', at, held, worn: dressed, journal });

const at = (r: Partial<Resumed> & Pick<Resumed, 'at'>) => resumed(fightArena, { quest: 'arena', ...r });

describe('fight-arena after a death', () => {
    const LUMBRIDGE = { x: 3222, z: 3218 };
    const ROAD = { x: 2700, z: 3300 };
    const WEST_DOOR = { x: 2582, z: 3141 };
    const BLOCK = { x: 2610, z: 3147 };
    const wentIn = `${KEYS} ${OGRE}`;

    test("the brew's coins from the Men first, when it is still to buy", () => {
        expect(back(LUMBRIDGE, DRUNK)).toBe('again-coins');
        expect(back(LUMBRIDGE, DRUNK, { Coins: 9 })).toBe('again-road-on');
        expect(back(LUMBRIDGE, KEYS)).toBe('again-road-on');
        expect(back(GUARD, DRUNK, { Coins: 9 }, worn)).toBe('buy-brew');
    });

    test('too few coins for the brew without a death: from the Man in Yanille', () => {
        expect(back(GUARD, DRUNK, { Coins: 1 }, worn)).toBe('brew-coins');
        expect(back(GUARD, DRUNK, { Coins: 5 }, worn)).toBe('buy-brew');
    });

    test("locked up before: the west door's guard takes the bot to the arena, prayer on, no armour", () => {
        expect(back(ROAD, CELLS)).toBe('again-door');
        expect(back(WEST_DOOR, CELLS)).toBe('again-ring-on');
        expect(resumed(fightArena, { quest: 'arena', at: WEST_DOOR, journal: CELLS, prayer: PROTECT })).toBe(
            'again-in',
        );
    });

    test('before that: the armour again, the spare keys, or the inner door once Jeremy is out', () => {
        expect(back(ROAD, KEYS)).toStartWith('chest-');
        expect(back(BLOCK, KEYS, {}, worn)).toBe('drunk-guard');
        expect(back(BLOCK, wentIn, {}, worn)).toBe('again-ring-on');
        expect(resumed(fightArena, { quest: 'arena', at: BLOCK, journal: wentIn, worn, prayer: PROTECT })).toBe(
            'again-ring',
        );
    });

    // NorthRead4, 2026-12-25: three comebacks with 8 or 9 points of 47 at the west door, and dead behind it
    test('the prayer of the road goes off at its end, and short of points the altar comes before any door', () => {
        expect(at({ at: { x: 2809, z: 3439 }, journal: SCORPION, prayer: PROTECT })).toBe('again-road-off');
        for (const journal of [CELLS, SCORPION, BOUNCER, KEYS, wentIn])
            expect(at({ at: WEST_DOOR, journal, worn, points: 8, last: 'again-door' })).toBe('again-altar');
        expect(at({ at: WEST_DOOR, journal: SCORPION, points: 36 })).toBe('again-altar');
        expect(at({ at: WEST_DOOR, journal: SCORPION, points: 37 })).toBe('again-ring-on');
        // no more than a full bar is asked for
        expect(at({ at: WEST_DOOR, journal: SCORPION, points: 43, prayerLevel: 43 })).toBe('again-ring-on');
        // with the Servils free no beast is ahead
        expect(at({ at: OUTSIDE, journal: FREED, points: 8 })).toBe('finish');
        // to the cell and out of it with the guard: no way to an altar
        expect(at({ at: { x: 2606, z: 3146 }, journal: undefined, points: 8, last: 'cell-settle' })).not.toBe(
            'again-altar',
        );
    });

    test('a door into the ring is left alone from there: its run ends with the bot in the ring', () => {
        for (const name of ['again-in', 'again-ring', 'back-in']) {
            const { until, when } = fightArena.phases.find(p => p.name === name)!;
            const seen = (spot: { x: number; z: number }) =>
                resumedView(fightArena, {
                    quest: 'arena',
                    at: spot,
                    journal: SCORPION,
                    worn,
                    points: 8,
                    last: 'finish',
                });
            expect(until!(seen(ARENA))).toBeTrue();
            expect(until!(seen({ x: 2607, z: 3152 }))).toBeTrue();
            expect(until!(seen(WEST_DOOR))).toBeFalse();
            expect(when!(seen(ARENA))).toBeFalse();
        }
        expect(at({ at: ARENA, journal: SCORPION, npcs: ['Bouncer'], prayer: PROTECT })).toBe('bouncer');
    });

    test('in the ring with no points left the beast is fought bare, at any Hitpoints; past the Bouncer the door', () => {
        const ring = { at: ARENA, inCombat: true, points: 0, prayerLevel: LEVEL, hp: 20 };
        for (const [beast, phase] of [
            ['Khazard Ogre', 'ogre-bare'],
            ['Khazard Scorpion', 'scorpion-bare'],
            ['Bouncer', 'bouncer-bare'],
            ['General Khazard', 'arena-exit'],
        ] as const)
            expect(at({ ...ring, npcs: [beast] })).toBe(phase);
        for (const { name, task, params } of fightArena.phases.filter(p => p.task.name === 'combat')) {
            const p = task.params.parse(params);
            expect([name, task.keepGoingWithoutFood!(p), task.failsToPlan!(p)]).toEqual([name, true, true]);
        }
    });

    test('back in the ring the beast a death left loose is looked for and fought, and Jeremy not asked for a second', () => {
        const back1 = { at: ARENA, prayer: PROTECT, journal: SCORPION };
        expect(at(back1)).toBe('ring-look');
        const loose = { npcAt: [{ name: 'Bouncer', x: 2583, z: 3161 }] };
        expect(at({ ...back1, ...loose, at: { x: 2594, z: 3161 }, ran: ['ring-look'] })).toBe('bouncer');
        expect(at({ ...back1, ran: ['ring-look'] })).toBe('nudge');
    });

    test('with no points and no beast out, in the ring and in the cell, the Hitpoints are waited for', () => {
        const bare = { ran: ['ring-look'], points: 0, prayerLevel: LEVEL, journal: CELLS };
        expect(at({ ...bare, at: ARENA, hp: 20 })).toBe('ring-rest');
        expect(at({ ...bare, at: ARENA, hp: 76 })).toBe('nudge');
        expect(at({ ...bare, at: CELL, hp: 20 })).toBe('cell-rest');
        expect(at({ ...bare, at: CELL, hp: 76 })).toBe('hengrad');
    });

    test('the keys kept through a death: the armour, the west door, then on as the journal says', () => {
        const held = { 'Khazard cell keys': 1 };
        expect(at({ at: LUMBRIDGE, held, journal: KEYS })).toBe('again-road-on');
        expect(at({ at: ROAD, held, journal: KEYS, prayer: PROTECT })).toBe('again-road-off');
        expect(at({ at: ROAD, held, journal: KEYS })).toStartWith('chest-');
        expect(at({ at: ROAD, held, journal: KEYS, worn })).toBe('keys-door');
        expect(at({ at: { x: 2585, z: 3141 }, held, journal: KEYS, worn, prayer: PROTECT })).toBe('free-jeremy');
        expect(at({ at: ROAD, held, journal: wentIn, worn })).toBe('keys-door');
        expect(at({ at: { x: 2585, z: 3141 }, held, journal: wentIn, worn, prayer: PROTECT })).toBe('again-ring');
    });

    test('dead with the General still to be heard: straight back to the ring, not to Lady Servil', () => {
        expect(at({ at: ROAD, journal: BOUNCER })).toBe('again-door');
        expect(at({ at: LUMBRIDGE, journal: `${KEYS} ${FREED}` })).toBe('again-road-on');
        expect(at({ at: ROAD, journal: FREED })).toBe('finish');
    });
});
