import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { type GuardOutcome, interpret } from '../../core/interpret';
import { type Op, ticks, wait } from '../../core/op';
import {
    FLICK_PERIOD_TICKS,
    FLICK_HOLD_TICKS,
    FLICK_SETTLE_TICKS,
    flickAhead,
    flickInFlight,
    prayerFlickGuard,
    withoutFlick,
    withoutReattack,
    withRetake,
    onOnceLanded,
    thirdDrains,
} from '../../lib/prayer-flick';
import type { GuardRun } from '../../lib/interrupts';
import { world } from '../world';

const MELEE = 14;
const ULTIMATE = 10;
const INCREDIBLE = 11;
const withPrayers = (tick: number, on: number[]) => {
    const s = world().tick(tick).build();
    return { ...s, prayers: { ...s.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => on.includes(i)) } };
};
const withPrayer = (tick: number, on = true) => withPrayers(tick, on ? [MELEE] : []);
const run = {} as GuardRun;

/**
 * Runs the guard's op for a state, as the engine does, with every send succeeding. `now` is the state by the time the
 * op runs, the fired one unless a slow send held the guard back.
 */
const fire = (g: ReturnType<typeof prayerFlickGuard>, s: ReturnType<typeof withPrayer>, now = s) => {
    const sent: string[] = [];
    const op = g.run(s, run, g.episode()) as Op<GuardOutcome>;
    const reply = (c: { type: string }) =>
        c.type === 'wait' ? { kind: 'timeout', state: now } : { success: true, message: 'ok' };
    for (let r = op.next(); !r.done; r = op.next(reply(r.value))) {
        if (r.value.type === 'send' && r.value.action.type === 'togglePrayer') sent.push(r.value.action.reason);
        if (r.value.type === 'send' && r.value.action.type === 'interactNpc')
            sent.push(`attack ${r.value.action.npcIndex}`);
        if (r.value.type === 'send' && r.value.action.type === 'pickupItem') sent.push(`take ${r.value.action.itemId}`);
    }
    return sent;
};

describe('withoutFlick', () => {
    test('flicks first, then not while the interaction is on', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        const s = withPrayer(10);
        const op = withoutFlick(
            key,
            s,
            wait('interaction', () => false, 9),
        );
        const toggles: string[] = [];
        for (let r = op.next(); !r.done;) {
            if (r.value.type === 'wait' && r.value.label === 'interaction') break;
            if (r.value.type === 'send' && r.value.action.type === 'togglePrayer') toggles.push(r.value.action.reason);
            const reply = r.value.type === 'wait' ? { kind: 'timeout', state: s } : { success: true, message: 'ok' };
            r = op.next(reply as never);
        }
        expect(toggles).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on']);
        expect(g.when(withPrayer(20), run)).toBe(false);
        op.return(undefined as never);
        expect(g.when(withPrayer(20), run)).toBe(true);
    });
});

const fighting = (tick: number, on: number[]) => {
    const w = world()
        .tick(tick)
        .npcBeside('Hill giant', { index: 7, options: ['Attack'] })
        .fighting(7)
        .build();
    return {
        ...w,
        prayers: { ...w.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => on.includes(i)) },
    };
};

const base = () =>
    world()
        .tick(3)
        .npcBeside('Hill giant', { index: 7, options: ['Attack'] });

/** The built world with Protect from Melee on. */
const prayed = (w: { build(): ReturnType<typeof withPrayer> }) => {
    const s = w.build();
    return { ...s, prayers: { ...s.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => i === MELEE) } };
};

/** Fires `g` on `s`, the first `ok` clicks going out and the rest lost. */
const cutAfter = (g: ReturnType<typeof prayerFlickGuard>, s: ReturnType<typeof withPrayer>, ok: number) => {
    const op = g.run(s, run, g.episode()) as Op<GuardOutcome>;
    const sent: string[] = [];
    const reply = (c: { type: string }) => {
        if (c.type === 'wait') return { kind: 'timeout', state: s };
        if (c.type !== 'send' || sent.length <= ok) return { success: true, message: 'ok' };
        return { success: false, message: 'lost', reason: 'disconnected' };
    };
    for (let r = op.next(); !r.done; r = op.next(reply(r.value) as never))
        if (r.value.type === 'send') sent.push(r.value.action.reason);
    return sent;
};

describe('prayerFlickGuard', () => {
    test('fires once the period has passed since the last flick, whatever tick that lands on', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const fired: number[] = [];
        // Tick 3 is missed (no state): the next flick comes on tick 4, not tick 6.
        for (const t of [0, 1, 2, 4, 5, 6, 7]) {
            if (!g.when(withPrayer(t), run)) continue;
            fired.push(t);
            fire(g, withPrayer(t));
        }
        expect(fired).toEqual([0, 4, 7]);
        expect(FLICK_PERIOD_TICKS).toBe(3);
    });

    describe('a flick the connection was lost in', () => {
        const names = ['Protect from Melee', 'Ultimate Strength'];
        test('an off lost has no on after it, and with the prayer still on the flick goes on', () => {
            const g = prayerFlickGuard('Protect from Melee', {});
            expect(cutAfter(g, withPrayer(10), 0)).toEqual(['Protect from Melee flick off']);
            expect(g.when(withPrayer(10), run)).toBe(false);
            // the off may still land
            expect(g.when(withPrayer(11), run)).toBe(false);
            expect(g.when(withPrayer(12), run)).toBe(true);
            expect(fire(g, withPrayer(12))).toEqual([]);
            expect(g.when(withPrayer(12), run)).toBe(true);
            expect(fire(g, withPrayer(12))).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on']);
        });

        test('an on lost leaves it off: it is switched on once, by the first settled state, and flicked again', () => {
            const key = {};
            const g = prayerFlickGuard('Protect from Melee', key);
            expect(cutAfter(g, withPrayer(10), 1)).toHaveLength(2);
            // the outage took 40 ticks
            expect(g.when(withPrayer(50, false), run)).toBe(false);
            expect(g.when(withPrayer(51, false), run)).toBe(true);
            expect(fire(g, withPrayer(51, false))).toEqual(['Protect from Melee on again']);
            for (const t of [51, 52, 53, 54]) {
                expect(g.when(withPrayer(t, false), run)).toBe(false);
                // no step or guard of the task switches it on as well
                expect(flickInFlight(key, t)).toBe(true);
            }
            expect(g.when(withPrayer(55), run)).toBe(true);
            expect(fire(g, withPrayer(55))).toEqual([]);
            expect(flickInFlight(key, 55)).toBe(false);
            expect(g.when(withPrayer(55), run)).toBe(true);
        });

        test('cut with the answer after the outage: put right one tick later', () => {
            const g = prayerFlickGuard('Protect from Melee', {});
            const back = withPrayer(50, false);
            const op = g.run(withPrayer(10), run, g.episode()) as Op<GuardOutcome>;
            let sends = 0;
            const reply = (c: { type: string }) => {
                if (c.type === 'wait') return { kind: 'timeout', state: sends < 2 ? withPrayer(10) : back };
                if (c.type !== 'send' || ++sends < 2) return { success: true, message: 'ok' };
                return { success: false, message: 'lost', reason: 'disconnected' };
            };
            for (let r = op.next(); !r.done;) r = op.next(reply(r.value) as never);
            expect(g.when(back, run)).toBe(false);
            expect(g.when(withPrayer(51, false), run)).toBe(true);
        });

        test('of a set only what the state shows off is switched on', () => {
            const g = prayerFlickGuard(names, {});
            // both offs and the first on went out
            expect(cutAfter(g, withPrayers(10, [MELEE, ULTIMATE]), 3)).toHaveLength(4);
            expect(g.when(withPrayers(11, []), run)).toBe(false);
            expect(g.when(withPrayers(12, [MELEE]), run)).toBe(true);
            expect(fire(g, withPrayers(12, [MELEE]))).toEqual(['Ultimate Strength on again']);
        });

        test('a click that shows nothing is tried three times in all, and none is sent without points', () => {
            const key = {};
            const g = prayerFlickGuard('Protect from Melee', key);
            cutAfter(g, withPrayer(10), 1);
            const clicked: number[] = [];
            for (let t = 11; t < 80; t++)
                if (g.when(withPrayer(t, false), run) && fire(g, withPrayer(t, false)).length > 0) clicked.push(t);
            expect(clicked).toEqual([12, 19, 26]);
            expect(flickInFlight(key, 80)).toBe(false);

            const dry = prayerFlickGuard('Protect from Melee', {});
            cutAfter(dry, withPrayer(10), 1);
            const none = (t: number) => {
                const s = withPrayer(t, false);
                return { ...s, prayers: { ...s.prayers, prayerPoints: 0 } };
            };
            expect(dry.when(none(11), run)).toBe(false);
            expect(fire(dry, none(12))).toEqual([]);
        });
    });

    test('never fires with the prayer off', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        expect([0, 3, 6].some(t => g.when(withPrayer(t, false), run))).toBe(false);
    });

    test('leaves an open dialog, interface, bank or shop alone: a prayer click would close it', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const open = (patch: object) => ({ ...withPrayer(3), ...patch });
        expect(g.when(open({ dialog: { ...withPrayer(3).dialog, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ interface: { ...withPrayer(3).interface, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ bank: { ...withPrayer(3).bank, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ shop: { ...withPrayer(3).shop, isOpen: true } }), run)).toBe(false);
    });

    test('sends an off and an on in one tick, and holds off for the rest of that tick', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const s = withPrayer(3);
        expect(g.when(s, run)).toBe(true);
        expect(fire(g, s)).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on']);
        expect(g.when(s, run)).toBe(false);
        expect(g.when(withPrayer(5), run)).toBe(false);
        expect(g.when(withPrayer(6), run)).toBe(true);
    });

    test('a set is switched all off and then all on in one tick, only those on now', () => {
        const names = ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'];
        const g = prayerFlickGuard(names, {});
        expect(fire(g, withPrayers(3, [MELEE, ULTIMATE, INCREDIBLE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Incredible Reflexes flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
            'Incredible Reflexes flick on',
        ]);
        // One still to be turned on by the task: a toggle of it would turn it on, so it is left out.
        expect(fire(prayerFlickGuard(names, {}), withPrayers(3, [MELEE, ULTIMATE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
        ]);
    });

    test('the protection is clicked first whatever order the set is listed in, the rest keep theirs', () => {
        const names = ['Ultimate Strength', 'Incredible Reflexes', 'Protect from Melee'];
        const g = prayerFlickGuard(names, {}, 'Protect from Melee');
        expect(fire(g, withPrayers(3, [MELEE, ULTIMATE, INCREDIBLE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Incredible Reflexes flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
            'Incredible Reflexes flick on',
        ]);
    });

    test('a set fires while any of it is on, and never with none on', () => {
        const g = prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {});
        expect(g.when(withPrayers(3, [ULTIMATE]), run)).toBe(true);
        expect(prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {}).when(withPrayers(3, []), run)).toBe(
            false,
        );
    });

    test('ends the flick with the attack op on the NPC being fought, after every prayer click', () => {
        expect(fire(prayerFlickGuard('Protect from Melee', {}), fighting(3, [MELEE]))).toEqual([
            'Protect from Melee flick off',
            'Protect from Melee flick on',
            'attack 7',
        ]);
        // The protection and one more prayer: four clicks and the attack are the five packets the server takes in a tick.
        const sent = fire(
            prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {}),
            fighting(3, [MELEE, ULTIMATE]),
        );
        expect(sent).toHaveLength(5);
        expect(sent.at(-1)).toBe('attack 7');
    });

    test('three prayers are six clicks and the attack, the attack last: seven sends', () => {
        const sent = fire(
            prayerFlickGuard(['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'], {}),
            fighting(3, [MELEE, ULTIMATE, INCREDIBLE]),
        );
        expect(sent).toHaveLength(7);
        expect(sent.at(-1)).toBe('attack 7');
    });

    test('sends no attack at a dying NPC, out of combat, or with reattack off', () => {
        const flickOnly = ['Protect from Melee flick off', 'Protect from Melee flick on'];
        const dying = world()
            .tick(3)
            .npcBeside('Hill giant', { index: 7, options: ['Attack'], healthPercent: 0 })
            .fighting(7);
        expect(fire(prayerFlickGuard('Protect from Melee', {}), prayed(dying))).toEqual(flickOnly);
        const s = prayed(base().fighting(7));
        const idle = { ...s, player: { ...s.player!, combat: { ...s.player!.combat, inCombat: false } } };
        expect(fire(prayerFlickGuard('Protect from Melee', {}), idle)).toEqual(flickOnly);
        expect(fire(prayerFlickGuard('Protect from Melee', {}, undefined, { reattack: () => false }), s)).toEqual(
            flickOnly,
        );
    });

    test('sends no attack when the bot targets no NPC, or the target is out of view or has no attack option', () => {
        const flickOnly = ['Protect from Melee flick off', 'Protect from Melee flick on'];
        expect(fire(prayerFlickGuard('Protect from Melee', {}), prayed(base()))).toEqual(flickOnly);
        expect(fire(prayerFlickGuard('Protect from Melee', {}), prayed(base().fighting(8)))).toEqual(flickOnly);
        expect(
            fire(
                prayerFlickGuard('Protect from Melee', {}),
                prayed(
                    world()
                        .tick(3)
                        .npcBeside('Guard', { index: 7, options: ['Talk-to'] })
                        .fighting(7),
                ),
            ),
        ).toEqual(flickOnly);
    });

    test('sends only the clicks while a walk runs under withoutReattack, and attacks again once it ends', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        const walk = withoutReattack(
            key,
            (function* (): Op<void> {
                yield* ticks(10);
            })(),
        );
        walk.next();
        expect(fire(g, fighting(3, [MELEE]))).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on']);
        walk.return();
        expect(fire(g, fighting(6, [MELEE])).at(-1)).toBe('attack 7');
    });

    test('sends a pending take again instead of the attack while its item lies there, and attacks once it ends', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        const at = (s: ReturnType<typeof fighting>, there: boolean) => ({
            ...s,
            groundItems: there ? [{ id: 526, name: 'Bones', count: 1, x: 10, z: 20, distance: 3 }] : [],
        });
        const before = at(fighting(3, [MELEE]), true);
        const take = withRetake(
            key,
            before.groundItems[0]!,
            before,
            (function* (): Op<void> {
                yield* ticks(10);
            })(),
        );
        started(take, before);
        const flickOnly = ['Protect from Melee flick off', 'Protect from Melee flick on'];
        expect(fire(g, at(fighting(7, [MELEE]), true))).toEqual([...flickOnly, 'take 526']);
        expect(fire(g, at(fighting(11, [MELEE]), false))).toEqual(flickOnly);
        take.return();
        expect(fire(g, at(fighting(15, [MELEE]), true))).toEqual([...flickOnly, 'attack 7']);
    });

    // [last flick, take sent on, item distance, the take flicks first]
    test.each([
        ['the flick just fired', 3, 4, 2, false],
        ['two ticks old, the item underfoot', 3, 5, 0, false],
        ['two ticks old, a run to make', 3, 5, 3, true],
        ['about to be due', 3, 6, 2, true],
    ])('a take that would be cut flicks first: %s', (_name, flicked, tick, distance, first) => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        fire(g, fighting(flicked, [MELEE]));
        const item = { id: 526, name: 'Bones', count: 1, x: 10, z: 20, distance, reachable: true };
        const take = withRetake(
            key,
            item,
            fighting(tick, [MELEE]),
            (function* (): Op<void> {
                yield* ticks(10);
            })(),
        );
        expect(started(take, fighting(tick, [MELEE]))).toEqual(
            first ? ['Protect from Melee flick off', 'Protect from Melee flick on'] : [],
        );
        // The flick holds while the take is on.
        const from = first ? tick : flicked;
        expect(g.when(fighting(from + FLICK_HOLD_TICKS - 1, [MELEE]), run)).toBe(false);
        expect(g.when(fighting(from + FLICK_HOLD_TICKS, [MELEE]), run)).toBe(true);
    });

    test('a name that is no prayer is refused', () => {
        expect(() => prayerFlickGuard('Protect from Nothing', {})).toThrow();
    });
});

/** That weapon worn. */
const wielding = (name: string, id = 1) => ({
    equipment: [{ name, id, slot: 3, count: 1, options: [], optionsWithIndex: [] }],
});

const THREE = ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'];
/** Every tick from 1 to `end`, the points of an account of its own falling by 3 on each of `falls`: from which tick on they drain. */
const drained = (name: string, falls: number[], end: number, on = [MELEE, ULTIMATE, INCREDIBLE]) => {
    const g = prayerFlickGuard(THREE, {});
    for (let t = 1; t <= end; t++) {
        const f = fighting(t, on);
        const prayerPoints = 90 - 3 * falls.filter(x => x <= t).length;
        const s = { ...f, player: { ...f.player!, name }, prayers: { ...f.prayers, prayerPoints } };
        // asked several times a tick, as the engine does
        for (let n = 0; n < 2; n++) g.when(s, run);
        if (thirdDrains(s)) return t;
    }
    return undefined;
};

/** The ticks flicks go out on from tick 10, with the splats of the bot's swings showing on `splats`. */
const flicks = (
    splats: number[],
    { names = THREE, on = [MELEE, ULTIMATE, INCREDIBLE], weapon = 'Dragon dagger' } = {},
) => {
    const g = prayerFlickGuard(names, {});
    const at: number[] = [];
    for (let t = 10; t <= 30; t++) {
        const past = splats.filter(x => x <= t).map(tick => ({ tick, type: 'damage_dealt' }));
        const s = { ...fighting(t, on), ...wielding(weapon), combatEvents: past } as unknown as BotWorldState;
        if (!g.when(s, run)) continue;
        at.push(t);
        fire(g, s);
    }
    return at;
};

describe('three prayers on', () => {
    test('go out on the splat of each swing, so the late third is back before the next', () => {
        expect(flicks([12, 16, 20, 24, 28])).toEqual([10, 12, 16, 20, 24, 28]);
    });

    test('go at the rhythm of a weapon of 5 ticks too, and never drift into its swing where a splat is missed', () => {
        const weapon = 'Dragon longsword';
        // Every splat at 12 + 5n: a flick on that tick is read behind the swing. Sent every 4, those of 16 and 20 would be read at 17 and 21.
        expect(flicks([12, 17, 22, 27], { weapon })).toEqual([10, 12, 17, 22, 27]);
        expect(flicks([12, 27], { weapon })).toEqual([10, 12, 17, 22, 27]);
        // a slower one is flicked inside the drain timer, not at its own 6
        expect(flicks([12], { weapon: 'Dragon battleaxe' })).toEqual([10, 12, 17, 22, 27]);
    });

    test('a splat that shows while the bot has no target counts by the NPC it fought: the flick falls in behind it', () => {
        const g = prayerFlickGuard(THREE, {});
        const at: number[] = [];
        // Swings show on 12, 17, 22 and so on; the flick of 11 has the bot without a target on 12.
        for (let t = 11; t <= 27; t++) {
            const blank = at.at(-1) === t - 1;
            const splat = { tick: t, damage: 0, targetType: 'npc', targetIndex: 7, sourceIndex: -1 };
            const mine = { ...splat, type: 'damage_dealt', sourceType: 'player' };
            const laidToOther = { ...splat, type: 'damage_taken', sourceType: 'other_player' };
            const f = fighting(t, [MELEE, ULTIMATE, INCREDIBLE]);
            const s = {
                ...f,
                ...wielding('Dragon longsword'),
                player: {
                    ...f.player!,
                    combat: { ...f.player!.combat, ...(blank && { targetIndex: -1, targetType: null }) },
                },
                combatEvents: t % 5 === 2 ? [blank ? laidToOther : mine] : [],
            } as unknown as ReturnType<typeof withPrayer>;
            if (!g.when(s, run)) continue;
            at.push(t);
            fire(g, s);
        }
        expect(at).toEqual([11, 13, 17, 22, 27]);
    });

    test('with no swing seen go out within the drain timer, and fall in behind the next', () => {
        expect(flicks([12, 16, 27])).toEqual([10, 12, 16, 20, 24, 27]);
    });

    describe('that cost points: the server reads their clicks unevenly', () => {
        test('four times within 400 ticks they drain; more seldom, or with two on, they do not', () => {
            expect(drained('often', [10, 40, 70, 100], 200)).toBe(100);
            expect(drained('seldom', [10, 200, 400, 600, 800, 1000], 1200)).toBeUndefined();
            expect(drained('two', [10, 40, 70, 100], 200, [MELEE, ULTIMATE])).toBeUndefined();
        });

        test('that holds for the next fight of the account, and for no other account', () => {
            expect(drained('late', [10, 20, 30, 40], 60)).toBe(40);
            expect(drained('late', [], 1)).toBe(1);
            expect(drained('prompt', [], 1)).toBeUndefined();
        });
    });

    test('two on keep the short period, however many are named', () => {
        expect(flicks([12, 16], { on: [MELEE, ULTIMATE] })).toEqual([10, 13, 16, 19, 22, 25, 28]);
    });
});

/** In a fight with a weapon in hand. */
const armed = (tick: number, weapon: { name: string; id: number }) => ({
    ...fighting(tick, [MELEE, ULTIMATE]),
    ...wielding(weapon.name, weapon.id),
});

/** The ticks flicks go out on, every third from 11, with the special seen to have swung on tick `swung`. */
const specialFlicks = (weapon: { name: string; id: number }, swung = 17) => {
    const g = prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {});
    const at: number[] = [];
    for (let t = 11; t <= 23; t++) {
        const s = { ...armed(t, weapon), specialEnergy: t < swung ? 100 : 75 };
        if (!g.when(s, run)) continue;
        at.push(t);
        fire(g, s);
    }
    return at;
};

describe('a flick after a special', () => {
    test("waits a tick behind the dagger's, whose delay ignores the clicks", () => {
        expect(specialFlicks({ name: 'Dragon dagger', id: 1215 })).toEqual([11, 14, 18, 21]);
    });
    test('goes out again when the last was sent the tick before, as a round trip lands it in the delay', () => {
        expect(specialFlicks({ name: 'Dragon dagger', id: 1215 }, 18)).toEqual([11, 14, 17, 18, 21]);
        expect(specialFlicks({ name: 'Dragon dagger', id: 1215 }, 19)).toEqual([11, 14, 17, 20, 23]);
    });
    test('goes out on time behind the longsword, which has no delay', () => {
        expect(specialFlicks({ name: 'Dragon longsword', id: 1305 })).toEqual([11, 14, 17, 20, 23]);
    });
});

describe('flickInFlight', () => {
    test('is true only for the settle window after the tick a flick fired on', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        expect(flickInFlight(key, 5)).toBe(false);
        fire(g, withPrayer(4));
        expect([4, 5, 6, 7].map(t => flickInFlight(key, t))).toEqual([true, true, true, false]);
        expect(FLICK_SETTLE_TICKS).toBe(3);
    });

    test('counts from the last click when a tick starts between the off and the on', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        const op = g.run(withPrayer(152), run, g.episode()) as Op<GuardOutcome>;
        // The off goes out on tick 152 and the on on 153: the prayer reads off on 154, with the on still in flight.
        let now = withPrayer(152);
        const reply = (c: { type: string }) => {
            if (c.type === 'send') now = withPrayer(153);
            return c.type === 'wait' ? { kind: 'timeout', state: now } : { success: true, message: 'ok' };
        };
        for (let r = op.next(); !r.done; r = op.next(reply(r.value)));
        expect([153, 154, 155, 156].map(t => flickInFlight(key, t))).toEqual([true, true, true, false]);
    });

    test('is asked of one prayer: one the last flick did not click has none landing', () => {
        const key = {};
        fire(prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], key), withPrayers(4, [MELEE]));
        expect([MELEE, ULTIMATE].map(i => flickInFlight(key, 5, i))).toEqual([true, false]);
    });

    test('keeps a stamp for each prayer: one the flick before clicked is still landing behind a flick of another', () => {
        const key = {};
        const g = prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], key);
        fire(g, withPrayers(4, [MELEE, ULTIMATE]));
        // Two ticks later the state shows Ultimate Strength off, between its off and its on.
        fire(g, withPrayers(6, [MELEE]));
        expect([6, 7].map(t => flickInFlight(key, t, ULTIMATE))).toEqual([true, false]);
        expect([6, 8, 9].map(t => flickInFlight(key, t, MELEE))).toEqual([true, true, false]);
        expect(onOnceLanded(key, withPrayers(6, [MELEE]), ULTIMATE)).toBe(true);
        expect(onOnceLanded(key, withPrayers(7, [MELEE]), ULTIMATE)).toBe(false);
    });

    test('a new guard under the same key starts with no click in flight', () => {
        const key = {};
        fire(prayerFlickGuard('Protect from Melee', key), withPrayer(152));
        prayerFlickGuard('Protect from Melee', key);
        expect(flickInFlight(key, 152)).toBe(false);
    });

    test("is per run: another run's flick does not count", () => {
        const mine = {};
        fire(prayerFlickGuard('Protect from Melee', mine), withPrayer(4));
        expect(flickInFlight({}, 4)).toBe(false);
    });
});

/** Runs a `withRetake` op started on `s` up to its take's wait, returning what it sent before it. */
function started(op: Op<void>, s: ReturnType<typeof fighting>): string[] {
    const sent: string[] = [];
    const reply = { success: true, message: 'ok', kind: 'timeout', state: s };
    for (let r = op.next(); !r.done; r = op.next(reply)) {
        // The flick reads the tick its clicks left on (`ticks(0)`); the take's own wait is longer.
        if (r.value.type === 'wait' && r.value.ticks > 0) break;
        if (r.value.type === 'send') sent.push(r.value.action.reason);
    }
    return sent;
}

/** What `flickAhead` sends for `key` on `s`. */
const ahead = (key: object, s: ReturnType<typeof fighting>) => {
    const sent: string[] = [];
    const op = flickAhead(key, s);
    const reply = (c: { type: string }) =>
        c.type === 'wait' ? { kind: 'timeout', state: s } : { success: true, message: 'ok' };
    for (let r = op.next(); !r.done; r = op.next(reply(r.value)))
        if (r.value.type === 'send') sent.push(r.value.action.reason);
    return sent;
};

describe('a flick held back by a slow send', () => {
    test('counts its period from the tick it sends on, not the older one it fired on', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        fire(g, fighting(57, [MELEE]), fighting(59, [MELEE]));
        expect(g.when(fighting(60, [MELEE]), run)).toBe(false);
        expect(g.when(fighting(62, [MELEE]), run)).toBe(true);
    });
});

describe('flickAhead', () => {
    const clicks = ['Protect from Melee flick off', 'Protect from Melee flick on'];

    test('sends the clicks alone whenever the last flick was, and restarts the period', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        fire(g, fighting(3, [MELEE]));
        expect(ahead(key, fighting(4, [MELEE]))).toEqual(clicks);
        expect(g.when(fighting(6, [MELEE]), run)).toBe(false);
        expect(g.when(fighting(7, [MELEE]), run)).toBe(true);
    });

    test('an abort guard that fires between the off and the on does not cut the pair short', async () => {
        class SlowSends extends TimelineDriver {
            override async send(action: BotAction) {
                // Still pending when the interpreter asks for a tick, as a live send is over a tick boundary.
                for (let i = 0; i < 100; i++) await Promise.resolve();
                await this.nextTick();
                return super.send(action);
            }
        }
        const key = {};
        prayerFlickGuard('Protect from Melee', key);
        const driver = new SlowSends([fighting(3, [MELEE])]);
        await interpret(flickAhead(key, driver.state()), {
            driver,
            guards: [{ name: 'low-hp', policy: 'abort', when: s => s.tick > 3, run: () => undefined }],
        });
        const sent = driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'togglePrayer' ? [c.action.reason] : [],
        );
        expect(sent).toEqual(clicks);
    });

    test('sends nothing on the tick a flick fired, with the prayer off, or for a run with no flick', () => {
        const key = {};
        fire(prayerFlickGuard('Protect from Melee', key), fighting(3, [MELEE]));
        expect(ahead(key, fighting(3, [MELEE]))).toEqual([]);
        expect(ahead(key, fighting(9, []))).toEqual([]);
        expect(ahead({}, fighting(9, [MELEE]))).toEqual([]);
    });
});
