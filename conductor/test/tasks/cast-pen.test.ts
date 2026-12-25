import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import castPen, { bestSpell } from '../../tasks/cast-pen';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const AREA = { x: 3016, z: 3188, radius: 9 };
const PIRATE = 11;
const KNIGHT = 12;
const params = { targets: ['Black Knight', 'Pirate'], area: AREA, level: 66 };
const penned = { options: ['Attack'], reachable: false };
const RUNES = { 'Mind rune': 50, 'Air rune': 400, 'Death rune': 20, 'Chaos rune': 5 };

const jail = (magic: number, runes: Record<string, number> = RUNES): World =>
    world()
        .player({ at: { x: 3012, z: 3191 } })
        .skill('Magic', magic, 1_000)
        .pack(runes)
        .equipment({ name: 'Staff of fire', id: 1387 })
        .npc('Pirate', 3015, 3190, { ...penned, index: PIRATE, combatLevel: 23 })
        .npc('Black Knight', 3018, 3184, { ...penned, index: KNIGHT, combatLevel: 33 });

/** A cast pays its Magic XP the tick after it is sent. */
const pays = (a: BotAction) =>
    a.type === 'spellOnNpc'
        ? (s: BotWorldState): BotWorldState => ({
              ...s,
              skills: s.skills.map(k => (k.name === 'Magic' ? { ...k, experience: k.experience + 700 } : k)),
          })
        : undefined;
/** The world goes on for ever: the run is stopped after `n` ticks. */
const after = (n: number) => [{ kind: 'ticks' as const, ticks: n }];
const casts = (sends: string[]) => sends.filter(s => s.startsWith('cast '));

const spellAt = (level: number, runes: Record<string, number> = RUNES) =>
    bestSpell(jail(level, runes).build(), ['Wind Strike', 'Fire Strike', 'Fire Bolt', 'Wind Blast', 'Fire Blast']);

describe('cast-pen: the spell', () => {
    test('the highest the level and the runes held allow, the worn staff counted', () => {
        expect(spellAt(1)).toBe('Wind Strike');
        expect(spellAt(13)).toBe('Fire Strike');
        expect(spellAt(35)).toBe('Fire Bolt');
        expect(spellAt(41)).toBe('Wind Blast');
        expect(spellAt(59)).toBe('Fire Blast');
        expect(spellAt(59, { 'Air rune': 400, 'Chaos rune': 5 })).toBe('Fire Bolt');
        expect(spellAt(59, { 'Air rune': 400 })).toBeUndefined();
    });

    test('only spells of the list are cast', () => {
        expect(bestSpell(jail(60).build(), ['Wind Strike'])).toBe('Wind Strike');
    });
});

const first = async (w: World) =>
    casts((await simulate(castPen, { params, timeline: w.series(1), react: pays, stops: after(4) })).sends)[0];
const pirate = (w: World) => w.npc('Pirate', 3015, 3190, { ...penned, index: PIRATE, combatLevel: 23 });

describe('cast-pen: the targets', () => {
    test('the strongest is cast at through the bars, again and again, a cast every five ticks and no walk', async () => {
        const r = await simulate(castPen, { params, timeline: jail(41).series(1), react: pays, stops: after(22) });
        const sent = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'spellOnNpc' ? [c.action.npcIndex] : [],
        );
        expect(sent.length).toBeGreaterThanOrEqual(4);
        expect(new Set(sent)).toEqual(new Set([KNIGHT]));
        expect(new Set(r.sends)).toEqual(new Set(['cast Wind Blast on Black Knight']));
    });

    test("one in another player's fight, dead, or outside the area is left alone", async () => {
        const base = world()
            .player({ at: { x: 3012, z: 3191 } })
            .skill('Magic', 41, 1_000)
            .pack(RUNES);
        const knight = (over: object, x = 3018) =>
            base.npc('Black Knight', x, 3184, { ...penned, index: KNIGHT, combatLevel: 33, ...over });
        expect(await first(pirate(knight({ inCombat: true })))).toBe('cast Wind Blast on Pirate');
        expect(await first(pirate(knight({ hp: 0, maxHp: 42 })))).toBe('cast Wind Blast on Pirate');
        expect(await first(pirate(knight({}, 3040)))).toBe('cast Wind Blast on Pirate');
    });

    test('"Someone else is fighting that." turns it to the next one', async () => {
        const r = await simulate(castPen, {
            params,
            timeline: jail(41).series(12, (w, i) => (i === 1 ? w.message('Someone else is fighting that.') : w)),
            stops: after(12),
        });
        expect(casts(r.sends).slice(0, 2)).toEqual(['cast Wind Blast on Black Knight', 'cast Wind Blast on Pirate']);
    });

    test('every one of them in a fight of others: it ends, however often one seems free', async () => {
        const r = await simulate(castPen, {
            params: { ...params, waitTicks: 40 },
            timeline: jail(41).series(80, w => w.message('Someone else is fighting that.')),
            stops: after(80),
        });
        expect(r.result.code).toBe('no-target');
    });

    test('a prisoner still in the fight with the bot from an earlier run is its own, one in the fight of another player is not', async () => {
        const target = async (targetIndex: number) => {
            const state = jail(41).otherPlayer('Bob').build();
            const [knight] = state.nearbyNpcs.filter(n => n.name === 'Black Knight');
            Object.assign(knight!, { inCombat: true, targetIndex });
            const r = await simulate(castPen, { params, timeline: [state], stops: after(3) });
            return casts(r.sends)[0];
        };
        const bob = jail(41).otherPlayer('Bob').build().nearbyPlayers[0]!.index;
        expect(await target(32_768 + bob + 1)).toContain('Black Knight');
        expect(await target(32_768 + bob)).toContain('Pirate');
    });

    test('with nobody to cast at it waits, then fails by code', async () => {
        const empty = world()
            .player({ at: { x: 3012, z: 3191 } })
            .skill('Magic', 41, 1_000)
            .pack(RUNES);
        const r = await simulate(castPen, { params: { ...params, waitTicks: 20 }, timeline: empty.series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-target');
        expect(r.sends).toEqual([]);
    });
});

describe('cast-pen: ends and pages', () => {
    test('a level-up page is clicked away before the next cast', async () => {
        const page = {
            text: 'Congratulations, you just advanced a hitpoints level.',
            options: ['Click here to continue'],
        };
        const r = await simulate(castPen, {
            params,
            timeline: jail(41).series(9, (w, i) => (i === 3 ? w.dialog(page) : w)),
            react: pays,
            stops: after(9),
        });
        const order = r.sends.slice(0, 3);
        expect(order).toEqual([
            'cast Wind Blast on Black Knight',
            'continue level-up dialog',
            'cast Wind Blast on Black Knight',
        ]);
    });

    test('done at the level, with nothing cast', async () => {
        const r = await simulate(castPen, { params, timeline: jail(66).series(1) });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([]);
    });

    test('the last rune spent ends it `no-runes`; begun with none it is refused', async () => {
        const spent = await simulate(castPen, {
            params,
            timeline: jail(41).series(8, (w, i) => (i >= 3 ? jail(41, { 'Air rune': 5 }) : w)),
            react: pays,
        });
        expect(spent.result.code).toBe('no-runes');
        const none = await simulate(castPen, { params, timeline: jail(41, { 'Air rune': 5 }).series(1) });
        expect(none.result.status).toBe('failed');
        expect(none.sends).toEqual([]);
    });
});

/** Any cast pays the tick after its click. */
const both = (a: BotAction) => (a.type === 'spellOnItem' ? pays({ ...a, type: 'spellOnNpc' } as never) : pays(a));
const ticksOf = (r: Awaited<ReturnType<typeof simulate>>) =>
    r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
const firstInOrder = async (w: World) =>
    (
        await simulate(castPen, {
            params: { ...params, level: 99, spells: ['Fire Bolt', 'Fire Blast'], inOrder: true },
            timeline: w.series(1),
            react: pays,
            stops: after(3),
        })
    ).sends[0];

describe('cast-pen: an alch in the delay', () => {
    const ALCH = 'cast High Level Alchemy on Body rune';
    const KIT = { ...RUNES, 'Nature rune': 9, 'Body rune': 9 };
    const alch = { ...params, level: 99, alch: ['Body rune'] };

    test('one alch after each spell', async () => {
        const r = await simulate(castPen, {
            params: alch,
            timeline: jail(60, KIT).series(1),
            react: both,
            stops: after(26),
        });
        expect(ticksOf(r).slice(0, 6)).toEqual([
            'spellOnNpc',
            'spellOnItem',
            'spellOnNpc',
            'spellOnItem',
            'spellOnNpc',
            'spellOnItem',
        ]);
        expect(r.sends[1]).toBe(ALCH);
    });

    test('with no target free it alchs on; under Magic 55 or with no Nature rune it only casts', async () => {
        const empty = world()
            .player({ at: { x: 3012, z: 3191 } })
            .skill('Magic', 60, 1_000)
            .pack(KIT)
            .equipment({ name: 'Staff of fire', id: 1387 });
        const alone = await simulate(castPen, {
            params: alch,
            timeline: empty.series(1),
            react: both,
            stops: after(20),
        });
        expect(new Set(alone.sends)).toEqual(new Set([ALCH]));
        expect(alone.sends.length).toBeGreaterThanOrEqual(3);
        for (const w of [jail(54, KIT), jail(60, { ...KIT, 'Nature rune': 0 })]) {
            const r = await simulate(castPen, { params: alch, timeline: w.series(1), react: both, stops: after(20) });
            expect(r.sends).not.toContain(ALCH);
        }
    });

    test('three alchs without effect end them, and the spells go on', async () => {
        const r = await simulate(castPen, {
            params: alch,
            timeline: jail(60, KIT).series(1),
            react: pays,
            stops: after(80),
        });
        expect(r.sends.filter(s => s === ALCH)).toHaveLength(3);
        expect(r.sends.at(-1)).toContain('Blast');
    });

    test.each([
        // 9 alchs of 5, and 4 for the bolt
        [48, 'Wind Strike'],
        [49, 'Fire Bolt'],
    ])('with no Staff of fire the spells leave the Fire runes to the alchs: of %i', async (fire, spell) => {
        const w = jail(60, { ...KIT, 'Fire rune': fire }).equipment({ name: 'Staff of air', id: 1381 });
        const spells = { ...alch, spells: ['Fire Bolt', 'Wind Strike'], inOrder: true };
        const r = await simulate(castPen, { params: spells, timeline: w.series(1), react: pays, stops: after(3) });
        expect(r.sends[0]).toContain(spell);
    });

    test('`inOrder` takes the first spell that can be paid for, not the highest', async () => {
        expect(await firstInOrder(jail(60))).toContain('Fire Bolt');
        expect(await firstInOrder(jail(60, { ...RUNES, 'Chaos rune': 0 }))).toContain('Fire Blast');
    });
});
