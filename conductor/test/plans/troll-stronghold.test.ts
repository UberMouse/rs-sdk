// The Troll Stronghold plan's markers: what survives a restart (the quest journal) and what does not (dialog history).
// Eadgar's cell gives the same "You unlock the cell door" message as Godric's, which once ended the plan at Dunstan with
// Godric still in his cell.
import { describe, expect, test } from 'bun:test';
import { prayerIndex } from '../../actions/prayer';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/troll-stronghold';
import { ended } from '../view';
import { resumed as resumedStep, resumedView } from './resumed';
import { bankReact } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

interface Opts {
    x: number;
    z: number;
    level?: number;
    journal?: string;
    journalAge?: number;
    messages?: string[];
    dialogs?: string[];
    held?: string[];
    last?: { phase: string; status: string };
    hp?: number;
    prayer?: boolean;
    ran?: string[];
}

const view = (o: Opts): PlanView =>
    ({
        quest: () => 'started',
        questDone: () => false,
        questStarted: () => true,
        held: (item: string) => (o.held ?? []).filter(h => h === item).length,
        inv: (item: string | RegExp) =>
            (o.held ?? []).filter(h => (typeof item === 'string' ? h === item : item.test(h))).length,
        runs: (name: string) => (o.ran?.includes(name) ? 1 : 0),
        last: o.last ?? null,
        level: () => (o.prayer ? 99 : 1),
        journalSays: (_id: string, re: RegExp) => (o.journal === undefined ? undefined : re.test(o.journal)),
        journalAge: () => (o.journal === undefined ? undefined : (o.journalAge ?? 0)),
        hp: { current: o.hp ?? 90, max: 93 },
        state: {
            player: { worldX: o.x, worldZ: o.z, level: o.level ?? 0, combat: { inCombat: false } },
            recentDialogs: (o.dialogs ?? []).map(t => ({ text: [t] })),
            gameMessages: (o.messages ?? []).map(text => ({ text, type: 0 })),
            nearbyNpcs: [],
            groundItems: [],
            dialog: { isOpen: false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            skills: o.prayer ? [{ name: 'Prayer', level: 99, baseLevel: 99, xp: 0 }] : [],
            prayers: { activePrayers: [], prayerPoints: o.prayer ? 99 : 0, prayerLevel: o.prayer ? 99 : 0 },
        },
    }) as unknown as PlanView;

const phase = (name: string) => plan.phases.find(p => p.name === name)!;
// Burthorpe side, where Dunstan stands.
const AT_DUNSTAN = { x: 2919, z: 3573 };
const JOURNAL_EADGAR_ONLY = "I've rescued Mad Eadgar. I have to rescue Godric I have to rescue Godric";
const JOURNAL_BOTH = "I've rescued Godric and Mad Eadgar. I should return and tell Dunstan his son is safe.";

describe('troll-stronghold markers', () => {
    test('Eadgar\'s "You unlock the cell door" does not make Godric freed', () => {
        const v = view({ ...AT_DUNSTAN, messages: ['You unlock the cell door.'], journal: JOURNAL_EADGAR_ONLY });
        expect(phase('dunstan').when!(v)).toBe(false);
    });

    test("Godric's thanks, or a journal that says he is rescued, send the plan to Dunstan", () => {
        expect(phase('dunstan').when!(view({ ...AT_DUNSTAN, dialogs: ['Thank you, my friend.'] }))).toBe(true);
        expect(phase('dunstan').when!(view({ ...AT_DUNSTAN, journal: JOURNAL_BOTH }))).toBe(true);
    });

    test('the journal is read when the plan starts and after a step that changes it, not while mid-read', () => {
        const read = phase('journal-read');
        expect(read.when!(view({ x: 2850, z: 3560 }))).toBe(true);
        expect(read.when!(view({ x: 2850, z: 3560, journal: JOURNAL_BOTH, journalAge: 0 }))).toBe(false);
        expect(read.when!(view({ x: 2850, z: 3560, journal: JOURNAL_BOTH, journalAge: 3 }))).toBe(false);
        expect(
            read.when!(
                view({
                    x: 2833,
                    z: 10080,
                    journal: JOURNAL_EADGAR_ONLY,
                    journalAge: 1,
                    last: { phase: 'cell-godric', status: 'done' },
                }),
            ),
        ).toBe(true);
    });

    test('Mad Eadgar counts as freed from the journal, so Berry is not pickpocketed again after a restart', () => {
        const berry = phase('berry-key');
        expect(berry.when!(view({ x: 2833, z: 10080, level: 0, journal: JOURNAL_EADGAR_ONLY }))).toBe(false);
        expect(berry.when!(view({ x: 2833, z: 10080, level: 0, journal: 'I have to rescue Godric' }))).toBe(true);
    });

    test("Dad's refusal to fight again ends the fight the prayer flick left running", () => {
        const dad = phase('dad');
        const IN_ARENA = { x: 2906, z: 3615, prayer: true };
        expect(dad.until!(view({ ...IN_ARENA }))).toBe(false);
        expect(dad.until!(view({ ...IN_ARENA, messages: ["You don't need to fight him again."] }))).toBe(true);
    });

    test('the journal is not read while the bot is attacked, and is read under a flag that only lingers', () => {
        const base = view({ x: 2850, z: 3560 });
        const flagged = (lastDamageTick: number) =>
            ({
                ...base,
                state: {
                    ...base.state,
                    tick: 100,
                    player: { ...base.state.player, combat: { inCombat: true, lastDamageTick } },
                },
            }) as unknown as PlanView;
        expect(phase('journal-read').when!(base)).toBe(true);
        expect(phase('journal-read').when!(flagged(100))).toBe(false);
        expect(phase('journal-read').when!(flagged(-1))).toBe(true);
    });

    // No settle phase waits the flag out: the runner disengages if the engine refuses the click (lib/plan/escape.ts).
    test('a lingering combat flag with no attacker does not hold back the stronghold door', () => {
        const base = view({ x: 2839, z: 3689, journal: JOURNAL_EADGAR_ONLY });
        const flagged = {
            ...base,
            state: { ...base.state, player: { ...base.state.player, combat: { inCombat: true } } },
        } as PlanView;
        expect(phase('stronghold-door').when!(flagged)).toBe(true);
        expect(plan.phases.map(p => p.name).filter(n => n.endsWith('-settle'))).toEqual([]);
    });

    test('the Troll Generals are not walked past under 72 HP while there is food', () => {
        const eat = phase('eat-up');
        const inside = { x: 2833, z: 10080, held: ['Swordfish'] };
        expect(eat.when!(view({ ...inside, hp: 71 }))).toBe(true);
        expect(eat.when!(view({ ...inside, hp: 72 }))).toBe(false);
        expect(eat.when!(view({ ...inside, held: [], hp: 40 }))).toBe(false);
        expect(eat.when!(view({ x: 2850, z: 3560, held: ['Swordfish'], hp: 40 }))).toBe(false);
    });

    test("Protect from Melee goes on before the Generals' key is taken", () => {
        const hall = { x: 2831, z: 10086, level: 2 };
        expect(phase('prayer-hall').when!(view({ ...hall, prayer: true }))).toBe(true);
        expect(phase('prayer-hall').when!(view({ ...hall }))).toBe(false);
        expect(phase('prayer-hall').when!(view({ x: 2831, z: 10086, level: 1, prayer: true }))).toBe(false);
    });

    test("after Dad's fight with no last words seen, the journal is read for the win", () => {
        const o = { x: 2905, z: 3617, journal: 'I have to beat Dad', journalAge: 2, ran: ['dad'], prayer: true };
        expect(phase('journal-read').when!(view(o))).toBe(true);
        expect(phase('journal-read').when!(view({ ...o, ran: [] }))).toBe(false);
    });
});

describe('troll-stronghold prison door already unlocked', () => {
    const UNLOCKED = 'I have found my way into the prison.';
    const hall = { x: 2831, z: 10090, level: 2, prayer: true };

    test('the Generals are not fought for a key that no longer drops, and the way down is taken without one', () => {
        expect(phase('general').when!(view({ ...hall, journal: 'I beat the Troll Champion' }))).toBe(true);
        const after = view({ ...hall, journal: UNLOCKED });
        expect(phase('general').when!(after)).toBe(false);
        expect(phase('to-generals').when!(view({ ...hall, x: 2838, journal: UNLOCKED }))).toBe(false);
        expect(phase('stairs-down').when!(after)).toBe(true);
    });
});

// The food floor: no talk to Denulth on a bank short of fish, and no block on a run already started.
const noJournal = { text: () => null, age: () => null };
const fed = (w: World, banked: Record<string, number> | null, after?: string, status: 'done' | 'failed' = 'done') =>
    Object.values(plan.requires!).every(holds =>
        holds(
            planView(w.build(), {
                def: plan,
                summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
                last: after ? { phase: after, status, reason: '' } : null,
                bank: banked && new Map(Object.entries(banked)),
                journal: noJournal as never,
                slayer: undefined,
            }),
        ),
    );
const fresh = world().quests({}).skill('Prayer', 99).skill('Attack', 85).skill('Strength', 85);

/** What the plan does first, the bank as last seen and the phases already run. */
const first = (w: World, bank: Record<string, number> | null, ran: string[] = []) => {
    const v = planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0)])),
        last: null,
        bank: bank && new Map(Object.entries(bank)),
        journal: noJournal as never,
        slayer: undefined,
    });
    return plan.phases.find(p => p.when?.(v))?.name;
};

describe('troll-stronghold food floor', () => {
    test('a short or empty fish bank ends the run before the talk, naming the food', () => {
        expect(Object.keys(plan.requires!).join()).toContain('200 Hitpoints');
        expect(fed(fresh, { Coins: 100 })).toBe(false);
        expect(fed(fresh, { Tuna: 19 })).toBe(false);
        // what supplies took is all there is, though the bank as last seen may still list it
        expect(fed(fresh.inv('Tuna', 12, { id: 361 }), { Tuna: 12 }, 'supplies')).toBe(false);
    });

    test('20 of any mix held or banked, or a bank not yet seen, lets it start', () => {
        expect(fed(fresh, null)).toBe(true);
        expect(fed(fresh, { Tuna: 12, Shark: 8 })).toBe(true);
        expect(fed(fresh.inv('Tuna', 20, { id: 361 }), {}, 'supplies')).toBe(true);
    });

    test('weaker food that heals as much starts it too, less does not', () => {
        expect(fed(fresh, { Coins: 1, Salmon: 23 })).toBe(true);
        expect(fed(fresh.inv('Salmon', 23, { id: 329 }), { Coins: 1 }, 'other-food')).toBe(true);
        expect(fed(fresh, { Coins: 1, Salmon: 20 })).toBe(false);
        expect(first(fresh.equipment(SWORD), { Coins: 1, Salmon: 23 }, ['prep'])).toBe('other-food');
    });

    test('every bank stop takes one Falador Teleport along, as far as the bank has it', () => {
        for (const name of ['prep', 'supplies', 'refit']) {
            const p = plan.phases.find(q => q.name === name)!;
            expect(p.task.params.safeParse(p.params).success).toBe(true);
            const { depositAllExcept: kept, withdraw } = p.params as { depositAllExcept: string[]; withdraw: object[] };
            for (const [item, count] of [
                ['Law rune', 1],
                ['Air rune', 3],
                ['Water rune', 1],
            ] as const) {
                expect(withdraw).toContainEqual({ item, count, upTo: true, fillTo: { items: [item], count } });
                expect(kept).toContain(item);
                expect(p.optionalItems).toContain(item);
            }
        }
    });

    test('a weapon of Attack 60 is not left in the bank for a weaker one in hand', () => {
        const pack = fresh
            .quests({ zanaris: 'done' })
            .equipment({ name: 'Mithril scimitar', id: 1329 })
            .inv('Shark', 23, { id: 385 });
        expect(first(pack, null)).toBe('prep');
        expect(first(pack, { Coins: 1, 'Dragon dagger': 1 })).toBe('prep');
        expect(first(pack.quests({ zanaris: 'done', troll: 'started' }), { Coins: 1, 'Dragon dagger': 1 })).toBe(
            'prep',
        );
        expect(first(pack, { Coins: 1 })).not.toBe('prep');
    });

    test('a bank stop comes first for a rune of it that is missing, with the weapon in hand too', () => {
        const pack = fresh.player({ hp: 90, maxHp: 90 }).equipment(SWORD).inv('Shark', 23, { id: 385 });
        const banked = { 'Law rune': 9, 'Air rune': 90, 'Water rune': 90 };
        expect(first(pack, banked)).toBe('prep');
        expect(first(pack.inv('Law rune', 1, { id: 563 }).inv('Air rune', 3, { id: 556 }), banked)).toBe('prep');
        expect(first(pack, null)).toBe('prep');
        // once, only for what the bank has, and not with the set held or the quest begun
        expect(first(pack, banked, ['prep'])).not.toBe('prep');
        expect(first(pack, { 'Law rune': 0, 'Water rune': 0 })).not.toBe('prep');
        const set = pack.inv('Law rune', 1, { id: 563 }).inv('Air rune', 3, { id: 556 });
        expect(first(set.inv('Water rune', 1, { id: 555 }), banked)).not.toBe('prep');
        expect(first(pack.quests({ troll: 'started' }), banked)).not.toBe('prep');
    });

    test('a pack full of fish gives up as many as the runes home take, and the Climbing boots stay in it', async () => {
        const { task, params } = plan.phases.find(p => p.name === 'prep')!;
        const pack = fresh
            .player({ at: { x: 3185, z: 3436 }, hp: 90, maxHp: 90 })
            .loc('Bank booth', 3185, 3433, { options: ['Bank', 'Collect'] })
            .equipment(SWORD)
            .inv('Coins', 50, { id: 995 })
            .inv('Climbing boots', 1, { id: 3105 })
            .inv('Shark', 26, { id: 385 });
        const banked = [
            { id: 563, name: 'Law rune', count: 9 },
            { id: 556, name: 'Air rune', count: 90 },
            { id: 555, name: 'Water rune', count: 90 },
        ];
        const r = await simulate(task, {
            params: params as object,
            timeline: [pack.build()],
            react: bankReact(banked),
        });
        expect(r.result.status).toBe('done');
        const held = Object.groupBy(r.driver.state().inventory, i => i.name);
        const count = (name: string) => (held[name] ?? []).reduce((n, i) => n + i.count, 0);
        expect(['Shark', 'Climbing boots', 'Coins', 'Law rune', 'Air rune', 'Water rune'].map(count)).toEqual([
            22, 1, 50, 1, 3, 1,
        ]);
    });

    test('a supplies visit that failed is made again: the bank still counts', () => {
        expect(fed(fresh, { Tuna: 23 }, 'supplies', 'failed')).toBe(true);
        expect(fed(fresh, null, 'supplies', 'failed')).toBe(true);
        expect(fed(fresh, { Tuna: 19 }, 'supplies', 'failed')).toBe(false);
    });

    test('a started run with its fish eaten carries on', () => {
        const resumed = world()
            .quests({ troll: 'started' })
            .skill('Prayer', 99)
            .skill('Attack', 85)
            .skill('Strength', 85);
        expect(fed(resumed, { Coins: 100 })).toBe(true);
        expect(fed(resumed, {}, 'supplies')).toBe(true);
    });
});

// Lumbridge, the quest begun, Dad beaten; the Climbing boots, the coins and the fish are gone.
const SWORD = { name: 'Dragon longsword', id: 1305 };
const dead = world({
    ...world().build(),
    prayers: { activePrayers: [], prayerPoints: 99, prayerLevel: 99 },
})
    .player({ at: { x: 3222, z: 3218 } })
    .quests({ troll: 'started', zanaris: 'done' })
    .skill('Prayer', 99)
    .skill('Attack', 85)
    .skill('Strength', 85)
    .equipment(SWORD);
const boots = (w: World) => w.equipment(SWORD, { name: 'Climbing boots', id: 3105 });
const pick = (w: World, ran: string[], failed: string[] = []) => {
    const v = planView(w.build(), {
        def: plan,
        summaries: new Map(
            plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0, failed.includes(p.name) ? 1 : 0)]),
        ),
        last: null,
        bank: null,
        journal: { text: () => 'I have defeated the Troll Champion.', age: () => 0 } as never,
        slayer: undefined,
    });
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};

describe('troll-stronghold after a death on the climb', () => {
    test('coins and fish from the bank once, then Tenzing for new boots', () => {
        expect(pick(dead, [])).toBe('refit');
        expect(pick(dead, [], ['refit'])).toBe('refit');
        expect(pick(dead.inv('Coins', 300), ['refit'])).toBe('to-hut');
        expect(pick(boots(dead), ['refit'])).toBe('to-stile');
    });

    test('with the boots kept and nothing to eat, a bank comes before the climb', () => {
        expect(pick(boots(dead), [])).toBe('other-food');
    });

    const fedAgain = dead.inv('Tuna', 9, { id: 361 });

    test('Dad beaten, it goes through his arena again', () => {
        expect(pick(boots(fedAgain.player({ at: { x: 2895, z: 3617 }, hp: 90, maxHp: 90 })), ['refit'])).toBe(
            'arena-gate',
        );
        expect(pick(boots(fedAgain.player({ at: { x: 2900, z: 3617 }, hp: 90, maxHp: 90 })), ['refit'])).toBe(
            'arena-exit',
        );
    });

    test('a full pack at Tenzing makes a slot for the boots, and without them the bot comes back over the stile', () => {
        const full = dead.inv('Coins', 100).inv('Tuna', 27, { id: 361 });
        expect(pick(full.player({ at: { x: 2820, z: 3555 }, hp: 90, maxHp: 90 }), ['refit'])).toBe('boots-slot');
        expect(pick(full.player({ at: { x: 2857, z: 3609 }, hp: 90, maxHp: 90 }), ['refit'])).toBe('path-back');
        expect(pick(full.player({ at: { x: 2817, z: 3564 }, hp: 90, maxHp: 90 }), ['refit'])).toBe('stile-back');
        // on the way to Tenzing's it goes on
        for (const at of [
            { x: 2857, z: 3576 },
            { x: 2833, z: 3583 },
        ])
            expect(pick(full.player({ at, hp: 90, maxHp: 90 }), ['refit'])).not.toBe('path-back');
    });
    test('the rocks are climbed only in the boots', () => {
        const rocks = fedAgain.player({ at: { x: 2857, z: 3609 }, hp: 90, maxHp: 90 });
        expect(pick(rocks, ['refit']) ?? '').not.toMatch(/^rocks/);
        expect(pick(boots(rocks), ['refit'])).toBe('rocks-1');
    });
});

const praying = (w: World, name: string | null, points?: number) => {
    const s = w.build();
    const activePrayers = Array.from({ length: 15 }, (_, i) => name !== null && i === prayerIndex(name));
    const prayers = { ...s.prayers, activePrayers, ...(points !== undefined && { prayerPoints: points }) };
    return { build: () => ({ ...s, prayers }) } as World;
};
const inHall = (w: World, prayer = true) => praying(w, prayer ? 'Protect from Melee' : null, 99);
const onRidge = (x: number, z: number, points = 99) =>
    world({ ...world().build(), prayers: { activePrayers: [], prayerPoints: points, prayerLevel: points } })
        .player({ at: { x, z }, hp: 90, maxHp: 90 })
        .quests({ troll: 'started' })
        .skill('Prayer', points)
        .skill('Attack', 85)
        .skill('Strength', 85)
        .equipment(SWORD, { name: 'Climbing boots', id: 3105 })
        .inv('Tuna', 9, { id: 361 });

describe('troll-stronghold on the ridge the Thrower Trolls line', () => {
    const MISSILES = 'Protect from Missiles';

    test('Protect from Missiles goes on before the walk, which flicks it, and off at the Stronghold', () => {
        expect(pick(praying(onRidge(2908, 3654), null), [])).toBe('missiles-on');
        expect(pick(praying(onRidge(2908, 3654), MISSILES), [])).toBe('to-door');
        expect(phase('to-door').params).toMatchObject({ flick: MISSILES });
        expect(pick(praying(onRidge(2841, 3690), MISSILES), [])).toBe('missiles-off');
        expect(pick(praying(onRidge(2841, 3690), null), [])).toBe('stronghold-door');
    });
});

const trollOn = (points: number) =>
    onRidge(2914, 3639, points).npc('Mountain Troll', 2914, 3640, { attacking: true, combatLevel: 71 });

describe('troll-stronghold with a Mountain Troll on the bot', () => {
    test('it is fought behind Protect from Melee, and left once there are no points', () => {
        expect(pick(trollOn(99), [])).toBe('troll-defend');
        expect(pick(praying(trollOn(99), null, 0), [])).toBe('out-leave-trolls');
    });
});

/** Few Hitpoints, few points: a General hits 38. */
const weak = (x: number, z: number, level: number, points: number) =>
    praying(
        world()
            .player({ at: { x, z, level }, hp: 20, maxHp: 49 })
            .quests({ troll: 'started' })
            .skill('Prayer', 47)
            .skill('Attack', 85)
            .skill('Strength', 85)
            .equipment(SWORD, { name: 'Climbing boots', id: 3105 }),
        null,
        points,
    );

const frailAtPass = (name: string | null) => {
    const s = praying(onRidge(2914, 3639, 40), name, 40).build();
    const troll = world().npc('Mountain Troll', 2914, 3640, { attacking: true, combatLevel: 71 }).build().nearbyNpcs;
    return {
        build: () => ({
            ...s,
            nearbyNpcs: troll,
            player: { ...s.player!, hp: 49, maxHp: 49 },
            recentDialogs: [{ text: ['You win'], tick: 0 }],
        }),
    } as unknown as World;
};
const frailAtDoor = (name: string | null) => {
    const s = praying(onRidge(2841, 3690, 40), name, 40).build();
    return { build: () => ({ ...s, player: { ...s.player!, hp: 49, maxHp: 49 } }) } as World;
};

describe('troll-stronghold with no food left at low Hitpoints', () => {
    test('one that two blows of a General kill goes in behind Protect from Melee', () => {
        expect(pick(frailAtDoor('Protect from Missiles'), [])).toBe('melee-door');
        expect(pick(frailAtDoor(null), [])).toBe('melee-door');
        expect(pick(frailAtDoor('Protect from Melee'), [])).toBe('stronghold-door');
    });

    test('past the trolls before the pass it runs behind Protect from Melee, one on it or not', () => {
        expect(pick(frailAtPass(null), [])).toBe('melee-pass');
        expect(pick(frailAtPass('Protect from Melee'), [])).toBe('past-trolls');
    });

    test('it leaves from wherever it stands, with prayer points and with none', () => {
        const spots = [
            [2831, 10088, 2, /leave-hall|prayer-first/],
            [2841, 10105, 2, /leave-hall|prayer-first/],
            [2841, 3690, 0, /^out-|prayer-last/],
            [2900, 3690, 0, /^out-|prayer-last/],
            [2910, 3661, 0, /^out-|prayer-pass/],
            [2905, 3643, 0, /^out-|prayer-pass/],
            [2906, 3615, 0, /^out-/],
            [2857, 3609, 0, /^rocks-south|^path-back|^to-rocks/],
        ] as const;
        for (const points of [0, 30])
            for (const [x, z, level, out] of spots)
                expect(pick(weak(x, z, level, points), []) ?? `none at ${x},${z} with ${points}`).toMatch(out);
    });

    test('out of the hall on few points, the prayer for the ridge stays on until it is over it', () => {
        const out = praying(weak(2841, 3690, 0, 9), 'Protect from Missiles', 9);
        expect(
            pick({ build: () => ({ ...out.build(), player: { ...out.build().player!, hp: 49 } }) } as World, []),
        ).toBe('out-over-ridge');
    });

    test('a bot of 49 Hitpoints eats before one blow of a General kills', () => {
        const v = planView(weak(2831, 10088, 2, 30).build(), {
            def: plan,
            summaries: new Map(),
            last: null,
            bank: null,
            journal: noJournal as never,
            slayer: undefined,
        });
        for (const name of ['dad', 'general', 'general-defend', 'troll-defend']) {
            const { eatBelow } = (phase(name).params as (v: PlanView) => { eatBelow: number })(v);
            expect(eatBelow * 49).toBeGreaterThan(38);
        }
    });
});

// Another General is on the bot from the key's drop to the stairs: nothing there waits for calm or drops the prayer.
describe("troll-stronghold in the Generals' hall with a second General on the bot", () => {
    const attacked = world()
        .player({ at: { x: 2830, z: 10086, level: 2 } })
        .quests({ troll: 'started' })
        .skill('Prayer', 99)
        .skill('Attack', 85)
        .skill('Strength', 85)
        .equipment(SWORD)
        .inv('Tuna', 9, { id: 361 })
        .npc('Troll General', 2831, 10086, { attacking: true, combatLevel: 113 });
    const key = attacked.ground('Prison key', 2832, 10085, 1, { id: 3135 });
    const held = attacked.inv('Prison key', 1, { id: 3135 });

    test('it is fought until a key drops, then the key and the stairs come before it', () => {
        expect(pick(inHall(attacked), [])).toBe('general-defend');
        expect(pick(inHall(key), [])).toBe('key-pickup');
        expect(pick(inHall(held), [])).toBe('stairs-down');
    });

    test('Protect from Melee goes back on before the way to the stairs, up to them', () => {
        expect(pick(inHall(held, false), [])).toBe('prayer-hall');
        const byStairs = held.player({ at: { x: 2841, z: 10106, level: 2 } });
        expect(pick(inHall(byStairs, false), [])).toBe('prayer-hall');
        expect(pick(inHall(byStairs), [])).toBe('stairs-down');
    });

    test('driven out of the hall by a troll, it goes back in for the key', () => {
        const passage = onRidge(2841, 10105).player({ at: { x: 2841, z: 10105, level: 2 }, hp: 90, maxHp: 90 });
        expect(pick(inHall(passage), [])).toBe('to-generals');
    });

    test('a Mountain Troll on the bot does not hold it there either', () => {
        const troll = held.npc('Mountain Troll', 2830, 10087, { attacking: true, combatLevel: 69 });
        expect(pick(inHall(troll), [])).toBe('stairs-down');
    });

    test('the runs start and end under attack', () => {
        expect(phase('stairs-down').params).toMatchObject({ escape: true, flick: 'Protect from Melee' });
        expect(phase('key-pickup').params).toMatchObject({ ignoreAttackers: true, leaveAtOnce: true });
        expect(phase('prayer-hall').params).toMatchObject({ handOver: true });
    });
});

const beforeTenzing = (x: number, z: number, coins: number, worn: string[]) => ({
    quest: 'troll',
    at: { x, z },
    held: { Shark: 15, Coins: coins },
    worn: ['Rune scimitar', ...worn],
    journal: 'I have to rescue Godric',
    bank: { Coins: 0, Shark: 50 },
    points: 60,
    hp: 76,
});

describe('what stopped or killed a run begun again', () => {
    test('home with Godric free and no prayer it runs past the Mountain Trolls, and fights them with some', () => {
        const troll = { name: 'Mountain Troll', x: 2917, z: 3631, attacking: true, inCombat: true };
        const firstWith = (points: number) =>
            resumedStep(plan, {
                quest: 'troll',
                at: { x: 2916, z: 3631 },
                hp: 76,
                inCombat: true,
                held: { Cake: 20 },
                worn: ['Rune scimitar', 'Climbing boots'],
                npcAt: [troll],
                journal: JOURNAL_BOTH,
                points,
            });
        expect(firstWith(0)).toBe('home-west');
        expect(firstWith(40)).toBe('troll-defend');
    });

    test('a step leads on from every tile between Burthorpe and Tenzing, and without his price it ends by name', () => {
        for (const [x, z] of [
            [2833, 3579],
            [2833, 3583],
            [2835, 3590],
            [2852, 3605],
            [2820, 3588],
            [2836, 3601],
            [2850, 3608],
        ] as const)
            for (const worn of [[], ['Climbing boots']])
                expect(resumedStep(plan, beforeTenzing(x, z, 500, worn)), `${x},${z} ${worn}`).toBeDefined();
        expect(plan.lacks!(resumedView(plan, beforeTenzing(2820, 3555, 3, [])))).toEqual([
            '12 coins for the Climbing boots',
        ]);
        expect(plan.lacks!(resumedView(plan, beforeTenzing(2820, 3555, 12, [])))).toEqual([]);
    });
});
