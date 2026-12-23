// The bone-yard-prayer plan: the way out of the swamp (the worn gear needs pack room before it comes off), and the yard left
// to other players who take its bones.
import { describe, expect, test } from 'bun:test';
import type { Crowd } from '../../lib/pace';
import { type Fill, toFill } from '../../lib/intents';
import { planParams, type PlanView } from '../../lib/plan';
import { MAX_XP } from '../../lib/xp';
import plan from '../../plans/bone-yard-prayer';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { type World, world } from '../world';

function view({ free = 20, worn = 6 } = {}): PlanView {
    return {
        free,
        state: {
            player: { worldX: 3462, worldZ: 3382, level: 0 },
            equipment: Array.from({ length: worn }, () => ({ name: 'Gear' })),
            inventory: [{ name: 'Herb' }],
        },
        level: () => 90,
        inv: () => 0,
        outpaced: () => undefined,
        count: () => 0,
    } as unknown as PlanView;
}
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

describe('bone-yard-prayer', () => {
    test('takes the least food first, the fish left for Herblore', () => {
        const i = plan.phases.findIndex(p => p.name === 'restock');
        const [entry] = (planParams(plan).phases[i]!.params as { withdraw: Fill[] }).withdraw;
        const banked = (b: Record<string, number>) =>
            toFill(entry!, {
                held: () => 0,
                bank: n => b[n] ?? 0,
                level: () => 99,
                questDone: () => true,
                worn: () => 0,
            });
        expect(banked({ Kebab: 114, Swordfish: 40 })).toEqual([{ item: 'Kebab', count: 26 }]);
        expect(banked({ Kebab: 4, Swordfish: 40 })).toEqual([
            { item: 'Kebab', count: 4 },
            { item: 'Swordfish', count: 22 },
        ]);
    });
    test('banks a pack with no room for the worn gear before taking it off', () => {
        expect(picked(view({ free: 5 }))).toBe('unload');
        expect(picked(view({ free: 6 }))).toBe('strip');
    });
});

/** What the ghasts take, as the bank held it after Slayer (c6fresh2). */
const KIT = { 'Druid pouch': 19, 'Silver sickle(b)': 1, 'Dragon dagger': 1, Tuna: 125 };
const eaten = (id: number) => ({ id, options: [{ text: 'Eat', opIndex: 1 }] });

/** A bot in the yard, its pack food, with `left` Prayer XP to go. */
const bot = (left = 380_000) =>
    world()
        .player({ at: { x: 3226, z: 3745 }, hp: 99, maxHp: 99 })
        .autoRetaliate(false)
        .skill('Prayer', 92, MAX_XP - left)
        .skill('Ranged', 99)
        .skill('Attack', 99)
        .skill('Hitpoints', 99)
        .quests({ druidspirit: 'done', zanaris: 'done' })
        .inv('Tuna', 1, eaten(361))
        .inv('Swordfish', 1, eaten(373))
        .inv('Shark', 1, eaten(385));
const crowdOf = (measured: number): Crowd => ({ why: 'slow', measured, planned: 29, ticks: 900, others: 1, at: 0 });

/** The plan's view of it: `crowd` as measured, `kit` in the bank. */
const seen = (o: { left?: number; crowd?: Crowd; counts?: Record<string, number>; kit?: object } = {}) => {
    const state = bot(o.left).build();
    const kit = (o.kit ?? KIT) as Record<string, number>;
    return {
        state,
        level: (skill: string) => (skill === 'Prayer' ? 92 : 99),
        inv: () => 3,
        held: () => 0,
        worn: () => 0,
        free: 25,
        questDone: () => true,
        // an intent stands for the weapon or the food here
        bank: (i: unknown) => (typeof i === 'string' ? (kit[i] ?? 0) : (kit['Dragon dagger'] ?? 0) && (kit.Tuna ?? 0)),
        outpaced: () => o.crowd,
        count: (name: string) => o.counts?.[name] ?? 0,
    } as unknown as PlanView;
};
/** The plan played from the yard, where no bone lies for the bot; `rival` stands in view all along. */
const play = (o: { rival: boolean; bank: Record<string, number>; ticks: number }) => {
    const w: World = o.rival ? bot().otherPlayer('rival', 7, { x: 3228, z: 3745 }) : bot();
    return simulatePlan(plan, {
        timeline: w.series(1),
        react: walking(),
        bank: new Map(Object.entries(o.bank)),
        stops: [{ kind: 'ticks', ticks: o.ticks }],
    });
};

describe('the yard with other players in it', () => {
    const bones = plan.phases.find(p => p.name === 'bones')!;
    const leaves = (v: PlanView) => [bones.until!(v), plan.deadEnds!.crowded!(v)];

    test('nobody in the way: it works on', () => {
        expect(leaves(seen())).toEqual([false, false]);
        expect(picked(seen())).toBe('bones');
    });
    test('left when what is left costs more here than on the ghasts, the way included', () => {
        // one steady rival (12.1 a tick): 31,400 ticks here against 17,000
        expect(leaves(seen({ crowd: crowdOf(12.1) }))).toEqual([true, true]);
        expect(leaves(seen({ crowd: crowdOf(0) }))).toEqual([true, true]);
        // the last of it is done faster where the bot stands
        expect(leaves(seen({ crowd: crowdOf(12.1), left: 12_000 }))).toEqual([false, false]);
        expect(leaves(seen({ crowd: crowdOf(12.1), left: 14_000 }))).toEqual([true, true]);
    });
    test('left at once with no bone at all, and at the second attack', () => {
        expect(leaves(seen({ counts: { 'no-bones': 1 } }))).toEqual([true, true]);
        expect(leaves(seen({ counts: { attacked: 1 } }))).toEqual([false, false]);
        expect(leaves(seen({ counts: { attacked: 2 } }))).toEqual([true, true]);
        expect(bones.counts!({ code: 'no-bones' } as never, seen())).toEqual(['no-bones']);
        expect(bones.counts!({ code: 'low-hp' } as never, seen())).toEqual([]);
    });
    test('an account that cannot hunt the ghasts stays, however slow the yard', () => {
        for (const missing of Object.keys(KIT)) {
            const kit = { ...KIT, [missing]: 0 };
            expect(leaves(seen({ crowd: crowdOf(3), kit }))).toEqual([false, false]);
        }
    });
    test('still in the Wilderness it walks out, and out of it the plan ends in the dead end', () => {
        const crowd = crowdOf(5);
        expect(picked(seen({ crowd }))).toBe('walk-out');
        const out = seen({ crowd });
        out.state.player = { ...out.state.player!, worldX: 3100, worldZ: 3515 };
        expect(picked(out)).toBe('dead-end');
    });

    test('a rival who takes every bone: the plan leaves after 300 ticks and says why, for the route to go on', async () => {
        const { result, runs } = await play({ rival: true, bank: KIT, ticks: 3000 });
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        expect(runs[0]).toMatchObject({ phase: 'bones' });
        expect(runs[0]!.result.status).toBe('done');
        expect(result.finalPos!.z).toBeLessThan(3520);
    });
    test('a skulled player who hits it on the way out: it eats, walks on, strikes back at nobody, and still ends crowded', async () => {
        const calm = bot().otherPlayer('rival', 7, { x: 3228, z: 3745 });
        const s = calm.player({ hp: 40 }).build();
        const hit = {
            ...s,
            nearbyPlayers: s.nearbyPlayers.map(p => ({ ...p, headicons: 1 })),
            player: { ...s.player!, combat: { ...s.player!.combat, lastDamageTick: 330 } },
        };
        const timeline = [...calm.series(320), ...world(hit).series(60), ...calm.series(1)].map((x, tick) => ({
            ...x,
            tick,
        }));
        const sent: string[] = [];
        const move = walking();
        const { result } = await simulatePlan(plan, {
            timeline,
            react: (action, state) => {
                sent.push(action.type);
                return move(action, state);
            },
            bank: new Map(Object.entries(KIT)),
            stops: [{ kind: 'ticks', ticks: 3000 }],
        });
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        expect(result.finalPos!.z).toBeLessThan(3520);
        expect(sent).toContain('useInventoryItem');
        expect(sent.filter(t => /player|npc|spell/i.test(t))).toEqual([]);
    });
    test('no bone and nobody in view ends the same way, after the 500 ticks the task waits', async () => {
        const { result, runs } = await play({ rival: false, bank: KIT, ticks: 3000 });
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        expect(runs[0]!.result).toMatchObject({ status: 'failed', code: 'no-bones' });
    });
    test('without the Druid pouch it goes back time and again and does not fail', async () => {
        const { result, runs } = await play({ rival: false, bank: { ...KIT, 'Druid pouch': 0 }, ticks: 3500 });
        expect(result).toMatchObject({ status: 'done' });
        expect(runs.length).toBeGreaterThan(2);
        expect(new Set(runs.map(r => r.phase))).toEqual(new Set(['bones']));
    }, 20_000);
});
