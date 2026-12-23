// nature-spirit: a death leaves the bot in Lumbridge, west of the Salve, with the quest begun and three items.
import { describe, expect, test } from 'bun:test';
import { Rails } from '../../lib/plan/rails';
import { planView } from '../../lib/plan/view';
import type { PlanView } from '../../lib/plan';
import type { TaskResult } from '../../lib/task';
import { toWield } from '../../lib/intents';
import plan from '../../plans/nature-spirit';
import { against } from '../../plans/lib/weapon';
import { ended } from '../view';
import { type World, world } from '../world';

const viewOf = (w: World, ran: string[] = [], text?: string, bank: Record<string, number> | null = null) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0)])),
        last: null,
        bank: bank && new Map(Object.entries(bank)),
        journal: { text: () => text, age: () => (text === undefined ? undefined : 1) } as never,
        slayer: undefined,
    });
const picks = (w: World, ran: string[] = [], text = 'I need to look for Filliman Tarlock') => {
    const v = viewOf(w, ran, text);
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};
const LUMBRIDGE = { x: 3222, z: 3218 };
const AMULET = { name: 'Ghostspeak amulet', id: 552 };
const SICKLE = ['Silver sickle', 1, { id: 2961 }] as const;
/** It wields the Dragon dagger, whose quest is Lost City. */
const fighter = () => world().skill('Attack', 85).skill('Strength', 85);
const dead = fighter()
    .player({ at: LUMBRIDGE })
    .quests({ priestperil: 'done', zanaris: 'done', druidspirit: 'started' });

/** The world with that many prayer points left. */
const low = (w: World, points = 10): World => {
    const { build } = w;
    return Object.assign(Object.create(w) as World, {
        build: () => {
            const s = build.call(w);
            return { ...s, prayers: { ...s.prayers, prayerPoints: points } };
        },
    });
};

/** At the holy barrier in Drezel's dungeon, the sickle blessed. */
const atBarrier = (pouchId: number) =>
    dead
        .player({ at: { x: 3440, z: 9889 } })
        .equipment(AMULET, { name: 'Dragon dagger', id: 1215 })
        .inv('Silver sickle(b)', 1, { id: 2963 })
        .inv('Druid pouch', 1, { id: pouchId });
/** Which of the walks to the logs its `when` lets it take. */
const walks = (w: World) => {
    const v = viewOf(w, ['refit', 'arm']);
    return plan.phases.filter(p => ['to-logs', 'to-logs-2'].includes(p.name) && p.when!(v)).map(p => p.name);
};

describe('nature-spirit after a death', () => {
    test('the bank, the amulet, a new sickle, and back to the holy barrier', () => {
        expect(picks(dead)).toBe('refit');
        const coins = dead.inv('Coins', 400);
        expect(picks(coins, ['refit', 'arm'])).toBe('amulet');
        const amulet = coins.equipment(AMULET);
        expect(picks(amulet, ['refit', 'arm'])).toBe('bar');
        expect(picks(amulet.inv('Silver bar', 1, { id: 2355 }), ['refit', 'arm'])).toBe('mould');
        expect(picks(amulet.inv(...SICKLE), ['refit', 'arm'])).toBe('back-to-barrier');
        // from a dungeon of the mainland too (Taverley's)
        const taverley = amulet.inv(...SICKLE).player({ at: { x: 2884, z: 9798 } });
        expect(picks(taverley, ['refit', 'arm'])).toBe('back-to-barrier');
        expect(picks(amulet.inv(...SICKLE).player({ at: { x: 3438, z: 9888 } }))).toBe('pass');
    });

    test('without its bar the plan has nothing left to do but end at the counter, where the route may wait logged out', () => {
        const at = dead
            .inv('Coins', 400)
            .equipment(AMULET)
            .player({ at: { x: 2658, z: 3316 } });
        const v = viewOf(at, ['refit', 'arm'], 'I need to look for Filliman Tarlock');
        const others = plan.phases.filter(p => p.name !== 'bar' && (!p.when || p.when(v)) && !p.until?.(v));
        expect(others.map(p => p.name)).toEqual([]);
    });

    test('an amulet lost in an earlier quest is fetched before this one starts', () => {
        const fresh = fighter()
            .player({ at: LUMBRIDGE })
            .quests({ priestperil: 'done' })
            .inv('Coins', 100)
            .inv('Silver bar', 1, { id: 2355 });
        expect(picks(fresh)).toBe('amulet');
        expect(picks(fresh.equipment(AMULET))).toBe('mould');
    });

    test('in the swamp it goes on, sickle or not', () => {
        const swamp = dead.player({ at: { x: 3440, z: 3400 } }).equipment(AMULET);
        expect(picks(swamp.inv(...SICKLE))).toBe('to-bank');
    });

    test('the pouch lost after the blessing ends the plan: nobody gives another', () => {
        const blessed = 'Filliman has blessed the silver sickle for me.';
        expect(plan.until!(viewOf(dead, [], blessed))).toBe(true);
        expect(plan.until!(viewOf(dead.inv('Druid pouch', 1, { id: 2957 }), [], blessed))).toBe(false);
        expect(plan.until!(viewOf(dead, [], 'I need to look for Filliman Tarlock'))).toBe(false);
        expect(plan.until!(viewOf(dead))).toBe(false);
    });

    test('the pouch and the sickle another leg banked are fetched: they are not lost', () => {
        const blessed = 'Filliman has blessed the silver sickle for me.';
        const kit = { 'Druid pouch': 1, 'Silver sickle(b)': 1 };
        // off at another leg's shop, and in the swamp
        for (const at of [
            { x: 2593, z: 3089 },
            { x: 3440, z: 3349 },
        ]) {
            const v = viewOf(dead.player({ at }).equipment(AMULET), [], blessed, kit);
            expect(plan.until!(v)).toBe(false);
            const next = plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))!;
            expect(next.name).toBe('refit');
            const { withdraw } = next.params as { withdraw: { item?: string }[] };
            expect(withdraw.map(w => w.item)).toEqual(expect.arrayContaining(Object.keys(kit)));
        }
        const back = dead
            .player({ at: { x: 2612, z: 3093 } })
            .equipment(AMULET, { name: 'Dragon dagger', id: 1215 })
            .inv('Druid pouch', 1, { id: 2957 })
            .inv('Silver sickle(b)', 1, { id: 2963 });
        expect(picks(back, ['refit'])).toBe('back-to-barrier');
    });

    test('back with the blessed sickle, it passes the holy barrier before it walks to the logs', () => {
        // empty, and filled
        expect(picks(atBarrier(2957), ['refit'])).toBe('pass');
        expect(picks(atBarrier(2958), ['refit'])).toBe('pass');
        const over = atBarrier(2957).player({ at: { x: 3440, z: 3400 } });
        expect(picks(over, ['refit'])).toBe('to-logs-2');
    });

    test('no walk to the logs is open to it from the dungeon or from across the Salve, whatever failed before', () => {
        const kit = dead.equipment(AMULET, { name: 'Dragon dagger', id: 1215 });
        const blessed = kit.inv('Silver sickle(b)', 1, { id: 2963 }).inv('Druid pouch', 1, { id: 2957 });
        // the spell, with Drezel's blessing had
        const spell = kit
            .inv(...SICKLE)
            .inv('Druidic spell', 1, { id: 2968 })
            .recentDialog(["There you go, you're now blessed."]);
        for (const [w, walk] of [
            [blessed, 'to-logs-2'],
            [spell, 'to-logs'],
        ] as const) {
            expect(walks(w.player({ at: { x: 3440, z: 9889 } }))).toEqual([]);
            // Varrock East bank
            expect(walks(w.player({ at: { x: 3253, z: 3420 } }))).toEqual([]);
            expect(walks(w.player({ at: { x: 3440, z: 3400 } }))).toEqual([walk]);
        }
    });

    test('all of what was banked is fetched, so that a later start with the pack used up does not go back to the bank', () => {
        const bank: Record<string, number> = { 'Mort myre fungi': 3, 'Druid pouch': 27, 'Silver sickle(b)': 1 };
        const swamp = dead.player({ at: { x: 3440, z: 3349 } }).equipment(AMULET, { name: 'Dragon dagger', id: 1215 });
        const refit = plan.phases.find(p => p.name === 'refit')!;
        expect(refit.when!(viewOf(swamp, [], undefined, bank))).toBe(true);
        const { withdraw } = refit.params as { withdraw: { item?: string; count?: number; upTo?: boolean }[] };
        const left = Object.fromEntries(
            Object.entries(bank).map(([name, held]) => {
                const entry = withdraw.find(w => w.item === name)!;
                expect(entry.upTo).toBe(true);
                return [name, held - Math.min(held, entry.count!)];
            }),
        );
        expect(left).toEqual({ 'Mort myre fungi': 0, 'Druid pouch': 0, 'Silver sickle(b)': 0 });
        // another process, with nothing of it held
        expect(refit.when!(viewOf(swamp, [], undefined, left))).toBe(false);
    });

    test('the prayer points are topped up after the sickle is made, on the way to Drezel, once', () => {
        const fresh = fighter().skill('Prayer', 83).quests({ priestperil: 'done' }).equipment(AMULET);
        const errand = fresh.player({ at: LUMBRIDGE }).inv('Silver bar', 1, { id: 2355 });
        expect(picks(low(errand))).toBe('mould');
        const made = fresh.player({ at: { x: 3274, z: 3184 } }).inv(...SICKLE);
        expect(picks(low(made))).toBe('to-altar');
        expect(picks(low(made.player({ at: { x: 3415, z: 3488 } })))).toBe('pray');
        expect(picks(low(made, 80))).toBe('start');
    });

    test('the fight with a visible ghast ends with it: the next is unseen until the pouch is used', () => {
        const { until } = plan.phases.find(p => p.name === 'ghasts')!;
        const swamp = dead.player({ at: { x: 3440, z: 3349 } });
        const ghast = (options: string[]) => viewOf(swamp.npc('Ghast', 3441, 3350, { options }));
        expect(until!(ghast(['Attack']))).toBe(false);
        expect(until!(ghast([]))).toBe(true);
    });

    test('a visible ghast is left alone until a pouch has been filled: the game refuses the attack', () => {
        const swamp = dead
            .player({ at: { x: 3440, z: 3349 } })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .equipment({ name: 'Dragon dagger', id: 1215 })
            .npc('Ghast', 3441, 3350, { options: ['Attack'] });
        const empty = swamp.inv('Druid pouch', 1, { id: 2957 });
        expect(picks(empty)).toBe('cast-sickle');
        expect(picks(swamp.inv('Druid pouch', 1, { id: 2958 }))).toBe('ghasts');
        // the charge that made it visible was the last
        expect(picks(empty, ['fill', 'reveal'])).toBe('ghasts');
        // after a restart the journal tells, with the pouch empty
        const wrote = 'I collected some bloomed items from the swamp';
        expect(picks(empty, [], `${wrote}.`)).toBe('cast-sickle');
        expect(picks(empty, [], `${wrote} and put them into a druid pouch.`)).toBe('ghasts');
    });

    describe('the bloom', () => {
        const A = { x: 3438, z: 3349 };
        const B = { x: 3439, z: 3351 };
        const DONE = { status: 'done', reason: 'done', xpGained: {} } as TaskResult;
        const swamp = dead.inv('Silver sickle(b)', 1, { id: 2963 }).inv('Druid pouch', 1, { id: 2957 });
        const at = (tile: typeof A, points: number) => low(swamp.player({ at: tile }), points);
        /** How the runner's rails end the plan after these runs, each from one state to the next. */
        const endOf = (runs: [name: string, before: World, after: World][]) => {
            const rails = new Rails(plan, {}, runs[0]![1].build());
            for (const [i, [name, before, after]] of runs.entries()) {
                const end = rails.acted({
                    phase: plan.phases.find(p => p.name === name)!,
                    result: DONE,
                    decision: undefined,
                    phaseUntil: false,
                    before: before.build(),
                    after: after.build(),
                    progress: {
                        before: String(plan.progress!(viewOf(before))),
                        after: String(plan.progress!(viewOf(after))),
                    },
                    untilHolds: () => false,
                    deadEnd: () => undefined,
                });
                if (end) return { run: i, reason: end.reason };
            }
            return null;
        };

        /** Casts of so many prayer points each, with the walk between the two tiles after each. */
        const laps = (cost: number) =>
            Array.from({ length: 8 }, (_, i): [string, World, World][] => {
                const [from, to] = i % 2 ? [B, A] : [A, B];
                const left = 80 - (i + 1) * cost;
                return [
                    ['cast-sickle', at(from, left + cost), at(from, left)],
                    [i % 2 ? 'settle-b' : 'settle-a', at(from, left), at(to, left)],
                ];
            }).flat();

        // mPfVqXgFu, 2026-12-23T15-22: the last of these cast grew a pear bush, listed a tick later
        test('a cast is progress, though it leaves the pack, the tile and the XP as they were', () => {
            const before = at(A, 79);
            expect(
                endOf([
                    ['cast-sickle', at(A, 83), before],
                    ['ghasts', before, at(B, 79)],
                    ['to-logs-2', at(B, 79), before],
                    ['ghasts', before, before],
                    ['cast-sickle', before, at(A, 73)],
                ]),
            ).toBeNull();
        });

        test('casts that grow nothing go on between the two tiles, while each costs prayer points', () => {
            expect(endOf(laps(3))).toBeNull();
            // a sickle that does nothing still ends the plan
            expect(endOf(laps(0))?.reason).toContain('nothing left to do');
        });
    });

    test('at the logs with a filled pouch it goes on, whether the pouch failed on a ghast that walked on or none is near', () => {
        const swamp = dead
            .player({ at: { x: 3440, z: 3349 } })
            .equipment(AMULET, { name: 'Dragon dagger', id: 1215 })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .inv('Druid pouch', 1, { id: 2958 });
        const near = swamp.npc('Ghast', 3452, 3349, { id: 1052, options: [] });
        expect(picks(near)).toBe('reveal');
        const reveal = plan.phases.find(p => p.name === 'reveal')!;
        // at once again: skipped, it would leave nothing to choose
        expect(reveal.onFail).toBe('retry');
        expect(picks(swamp)).toBe('next-ghast');
        const waits = plan.phases.find(p => p.name === 'next-ghast')!;
        expect(waits.until!(viewOf(swamp))).toBe(false);
        expect(waits.until!(viewOf(near))).toBe(true);
        // an empty pouch is filled, not waited with
        const empty = swamp.inv('Druid pouch', 0, { id: 2958 }).inv('Druid pouch', 1, { id: 2957 });
        expect(picks(empty)).toBe('cast-sickle');
    });

    test('with the sickle blessed no single failure at the logs leaves it with nothing to choose', () => {
        const swamp = dead
            .player({ at: { x: 3440, z: 3349 } })
            .equipment(AMULET, { name: 'Dragon dagger', id: 1215 })
            .inv('Silver sickle(b)', 1, { id: 2963 });
        const empty = swamp.inv('Druid pouch', 1, { id: 2957 });
        const filled = swamp.inv('Druid pouch', 1, { id: 2958 });
        for (const [w, only] of [
            [empty, 'cast-sickle'],
            [empty.inv('Mort myre fungi', 3, { id: 2970 }), 'fill'],
            [filled.npc('Ghast', 3441, 3350, { id: 1052, options: [] }), 'reveal'],
            [filled.npc('Ghast', 3441, 3350, { options: ['Attack'] }), 'ghasts'],
        ] as const) {
            const v = viewOf(w, [], 'Filliman has blessed the silver sickle for me.');
            const open = plan.phases.filter(p => (!p.when || p.when(v)) && !p.until?.(v));
            expect(open.map(p => p.name)).toEqual([only]);
            const { onFail } = open[0]!;
            const broke = { status: 'failed', reason: 'no-effect', xpGained: {} } as TaskResult;
            expect(typeof onFail === 'function' ? onFail(broke, v) : onFail).toBe('retry');
        }
    });

    test('one charge left is used, and an empty pouch, of the same name, is filled again', () => {
        const swamp = dead
            .player({ at: { x: 3440, z: 3349 } })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .equipment({ name: 'Dragon dagger', id: 1215 })
            .npc('Ghast', 3441, 3350, { id: 1052, options: [] })
            .message("That's two Ghasts, 1 more to kill.");
        expect(picks(swamp.inv('Druid pouch', 1, { id: 2958 }))).toBe('reveal');
        expect(picks(swamp.inv('Druid pouch', 1, { id: 2957 }))).toBe('cast-sickle');
    });

    test('a ghast made visible at the edge of the swamp is fought where it stands', () => {
        const params = plan.phases.find(p => p.name === 'ghasts')!.params as (v: PlanView) => {
            area: { x: number; z: number; radius: number };
        };
        const pious = params(viewOf(low(dead.skill('Prayer', 40))));
        const { area } = pious;
        // no protection is kept for one, so the attack prayers are flicked
        expect(pious).toMatchObject({
            prayers: ['Ultimate Strength', 'Incredible Reflexes'],
        });
        // where one was lost at 20% health (conductor4w9, 2026-12-23)
        expect(Math.max(Math.abs(3455 - area.x), Math.abs(3359 - area.z))).toBeLessThan(area.radius);
    });

    const BOW = { name: 'Shortbow', id: 841 };
    const DAGGER = ['Dragon dagger', 1, { id: 1215 }] as const;

    test('back with the bow wielded and the dagger in the pack, it is wielded before a ghast is made visible', () => {
        const ready = dead
            .player({ at: { x: 3440, z: 3349 } })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .inv('Druid pouch', 3, { id: 2958 });
        const armed = ready.inv('Mithril scimitar', 1, { id: 1329 }).inv(...DAGGER);
        for (const w of [armed, armed.equipment(BOW)]) {
            expect(picks(w)).toBe('wield');
            const { params } = plan.phases.find(p => p.name === 'wield')!;
            expect(params).toEqual({ equip: [against('ghast_vis')] });
            expect(toWield(against('ghast_vis'), viewOf(w))).toBe('Dragon dagger');
        }
        expect(picks(ready.equipment({ name: 'Dragon dagger', id: 1215 }))).not.toBe('wield');
        // none at all: it goes on with what is worn
        expect(picks(ready.equipment(BOW))).not.toBe('wield');
    });

    test('with the dagger only in the bank, one bank visit takes it before the way back', () => {
        const bow = dead.equipment(BOW);
        expect(picks(bow, ['refit'])).toBe('arm');
        const { params } = plan.phases.find(p => p.name === 'arm')!;
        expect((params as { withdraw: unknown[] }).withdraw).toEqual([against('ghast_vis')]);
        expect(picks(bow, ['refit', 'arm'])).toBe('amulet');
        expect(picks(bow.inv(...DAGGER), ['refit'])).toBe('amulet');
    });
});
