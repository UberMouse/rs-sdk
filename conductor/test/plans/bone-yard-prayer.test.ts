// The bone-yard-prayer plan: the way out of the swamp (the worn gear needs pack room before it comes off), and the yard left
// to other players who take its bones.
import { describe, expect, test } from 'bun:test';
import { type Crowd, paceMemory, type PaceRecord } from '../../lib/pace';
import { type Fill, toFill } from '../../lib/intents';
import { planParams, type PlanView } from '../../lib/plan';
import { MAX_XP } from '../../lib/xp';
import plan, { YARD } from '../../plans/bone-yard-prayer';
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
        hp: { current: 99, max: 99 },
        inv: () => 0,
        outpaced: () => undefined,
        count: () => 0,
        runs: () => 0,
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
        .inv('Tuna', 24, eaten(361))
        .inv('Swordfish', 1, eaten(373))
        .inv('Shark', 1, eaten(385));
const crowdOf = (measured: number): Crowd => ({ why: 'slow', measured, planned: 29, ticks: 900, others: 1, at: 0 });

/** The plan's view of it: `crowd` as measured, `kit` in the bank. */
const seen = (
    o: { left?: number; crowd?: Crowd; counts?: Record<string, number>; kit?: object; food?: number; hp?: number } = {},
) => {
    const state = bot(o.left).build();
    const kit = (o.kit ?? KIT) as Record<string, number>;
    return {
        state,
        level: (skill: string) => (skill === 'Prayer' ? 92 : 99),
        hp: { current: o.hp ?? 99, max: 99 },
        inv: () => o.food ?? 26,
        held: () => 0,
        worn: () => 0,
        free: 25,
        questDone: () => true,
        // an intent stands for the weapon or the food here
        bank: (i: unknown) => (typeof i === 'string' ? (kit[i] ?? 0) : (kit['Dragon dagger'] ?? 0)),
        outpaced: () => o.crowd,
        count: (name: string) => o.counts?.[name] ?? 0,
        runs: () => 0,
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

/** A pace record with the yard found crowded. */
const store = (measured?: number) => {
    const kept = {
        spots: {},
        crowds: measured === undefined ? {} : { 'bone-yard': crowdOf(measured) },
    } as PaceRecord;
    for (const c of Object.values(kept.crowds)) c.at = Date.now();
    const written: PaceRecord[] = [];
    return { written, pace: { kept: () => kept, write: (r: PaceRecord) => written.push(structuredClone(r)) } };
};
const replay = (o: Partial<Parameters<typeof simulatePlan>[1]>) =>
    simulatePlan(plan, {
        timeline: bot().series(1),
        react: walking(),
        bank: new Map(Object.entries(KIT)),
        stops: [{ kind: 'ticks', ticks: 3000 }],
        ...o,
    });

const outside = (o: Parameters<typeof seen>[0], kebabs = 3) => {
    const v = seen(o);
    v.state = world(v.state)
        .player({ at: { x: 3220, z: 3219 } })
        .build();
    // the bank record: a bank never read, one with food, one without
    v.bank = () => kebabs;
    return v;
};

describe('a trip from outside the Wilderness', () => {
    test('starts with all its food and in health, and not with the three pieces a death leaves', () => {
        expect(picked(outside({ food: 26 }))).toBe('bones');
        for (const hp of [1, 39, 99]) expect(picked(outside({ food: 3, hp }, 30))).toBe('restock');
        expect(picked(outside({ food: 25 }))).toBe('restock');
        expect(picked(outside({ food: 26, hp: 39 }))).toBe('eat-up');
    });
    test('goes with fewer only where the bank has no more, and never with next to none', () => {
        expect(picked(outside({ food: 10 }, 0))).toBe('bones');
        expect(picked(outside({ food: 9 }, 1))).toBe('restock');
    });
    test('with less than a trip takes left in pack and bank the plan ends no-food, eats none of it and visits no bank', async () => {
        for (const hp of [39, 99]) expect(picked(outside({ food: 9, hp }, 0))).toBeUndefined();
        const { result, runs } = await replay({
            bank: new Map(Object.entries({ ...KIT, 'Druid pouch': 0, Tuna: 4 })),
            timeline: world()
                .player({ at: { x: 3094, z: 3492 }, hp: 60, maxHp: 99 })
                .skill('Prayer', 92)
                .skill('Hitpoints', 99)
                .inv('Tuna', 5, eaten(361))
                .series(1),
        });
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'no-food' });
        expect(runs).toEqual([]);
    });
    test('that dead end holds outside the Wilderness only: in there the bones go on', () => {
        const few = seen({ food: 1 });
        few.bank = () => 0;
        expect([plan.deadEnds!['no-food']!(few), plan.deadEnds!['no-food']!(outside({ food: 1 }, 0))]).toEqual([
            false,
            true,
        ]);
    });
    test('hurt, with as little banked as a trip takes: what it eats of it leaves too little, and the end is no-food', async () => {
        // the first sight of the bank is after two of its ten were eaten
        const booth = { options: ['Bank', 'Collect'] };
        const { result } = await replay({
            bank: undefined,
            timeline: world()
                .player({ at: { x: 3094, z: 3492 }, hp: 60, maxHp: 99 })
                .skill('Prayer', 92)
                .skill('Hitpoints', 99)
                .loc('Bank booth', 3096, 3492, booth)
                .inv('Tuna', 8, eaten(361))
                .bank([{ name: 'Coins', count: 5 }])
                .series(6),
        });
        expect(result).toMatchObject({ deadEnd: 'no-food' });
        expect(result.code).not.toBe('plan-needs');
    });
    test('out there already it goes on with what it has: the task walks out by itself', () => {
        expect(picked(seen({ food: 1, hp: 50 }))).toBe('bones');
    });
    test('a fight lost there is kept as the others having the yard, as an attack and a death are', () => {
        for (const code of ['attacked', 'losing-fight', 'died', 'no-bones', 'low-hp']) {
            const pace = paceMemory();
            pace.begin(YARD);
            pace.end({ status: 'failed', code, xpGained: {} });
            expect([code, pace.crowd(YARD.key) !== undefined]).toEqual([code, code !== 'low-hp']);
        }
    });
});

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
    test('left once a run of it was ended for the crowd, whatever is measured after', () => {
        expect(leaves(seen({ counts: { left: 1 } }))).toEqual([true, true]);
        expect(leaves(seen({ counts: { 'no-bones': 1, attacked: 1 } }))).toEqual([false, false]);
        expect(bones.counts!({ status: 'done' } as never, seen())).toEqual(['left']);
        expect(bones.counts!({ status: 'done', code: 'low-hp' } as never, seen())).toEqual([]);
        expect(bones.counts!({ status: 'failed', code: 'no-bones' } as never, seen())).toEqual(['no-bones']);
        expect(bones.counts!({ status: 'failed', code: 'losing-fight' } as never, seen())).toEqual(['attacked']);
        expect(bones.counts!({ status: 'failed' } as never, seen())).toEqual(['fault']);
    });
    test('an account that cannot hunt the ghasts stays, however slow the yard', () => {
        for (const missing of Object.keys(KIT).filter(i => i !== 'Tuna')) {
            const kit = { ...KIT, [missing]: 0 };
            expect(leaves(seen({ crowd: crowdOf(3), kit }))).toEqual([false, false]);
        }
        // the fish are fetched on the way (plan ghast-food)
        expect(leaves(seen({ crowd: crowdOf(3), kit: { ...KIT, Tuna: 0, Kebab: 200 } }))).toEqual([true, true]);
    });
    test('still in the Wilderness it walks out, and out of it the plan ends in the dead end', () => {
        const crowd = crowdOf(5);
        expect(picked(seen({ crowd }))).toBe('walk-out');
        const out = seen({ crowd });
        out.state.player = { ...out.state.player!, worldX: 3100, worldZ: 3515 };
        expect(picked(out)).toBe('dead-end');
    });

    test('a rival who takes every bone: the plan leaves and says why, for the route to go on', async () => {
        const { result, runs } = await play({ rival: true, bank: KIT, ticks: 3000 });
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        // the run gives the yard up by itself (bone-route CROWDED_TICKS), before the pace rule would have ended it
        expect(runs[0]).toMatchObject({ phase: 'bones', result: { status: 'failed', code: 'no-bones' } });
        expect(runs.map(r => r.phase)).not.toContain('wait-out');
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
        expect(new Set(runs.map(r => r.phase))).toEqual(new Set(['bones', 'wait-out']));
    }, 20_000);
    test('a restart in the yard with the crowd on record walks out to Edgeville, then ends', async () => {
        const { result, runs } = await replay({ pace: store(5).pace });
        expect(runs.map(r => r.result.status)).toEqual(runs.map(() => 'done'));
        expect([...new Set(runs.map(r => r.phase))]).toEqual(['walk-out', 'dead-end']);
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        expect(result.finalPos!.z).toBeLessThan(3520);
    });
    test('a death there is a crowd on record: the leg started again ends at once', async () => {
        const w = bot().build();
        const dead = bot()
            .player({ at: { x: 3222, z: 3218 } })
            .message('Oh dear you are dead!')
            .build();
        const first = store();
        const died = await replay({
            pace: first.pace,
            timeline: [...bot().series(20), { ...dead, player: { ...dead.player!, respawnCount: 1 } }].map((x, i) => ({
                ...x,
                tick: w.tick + i,
            })),
        });
        expect(died.result.code).toBe('died');
        const kept = first.written.at(-1)!;
        expect(kept.crowds['bone-yard']).toMatchObject({ measured: 0 });
        const again = await replay({
            pace: { kept: () => kept, write: () => {} },
            timeline: bot()
                .player({ at: { x: 3222, z: 3218 } })
                .series(1),
        });
        expect(again.result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
        expect(new Set(again.runs.map(r => r.phase))).toEqual(new Set(['dead-end']));
    });
    test('a rival who goes as the bot leaves does not send it back in', async () => {
        // 1,500 ticks behind it at half the pay, a rival in view in just a third of them; he is seen while it stands in the yard
        const slices = Array.from({ length: 30 }, () => ({ ticks: 50, xp: 700, others: 16 }));
        const kept = { spots: { 'bone-yard': { slices, quiet: { ticks: 0, taken: 0 }, most: 0 } }, crowds: {} };
        for (const from of [0, 20, 40]) {
            const timeline = Array.from({ length: 300 }, (_, tick) => {
                const w =
                    tick >= from && tick < from + 40 ? bot().otherPlayer('rival', 7, { x: 3228, z: 3745 }) : bot();
                return { ...w.build(), tick };
            });
            const { result, runs } = await replay({ timeline, pace: { kept: () => kept, write: () => {} } });
            expect(result).toMatchObject({ ranOut: true, deadEnd: 'crowded' });
            expect(runs.filter(r => r.phase === 'bones').length).toBe(1);
        }
    }, 60_000);

    const NO_KIT = new Map([['Tuna', 125]]);
    test('without the kit, empty laps go on, each after a wait outside', async () => {
        const { result, runs } = await replay({ bank: NO_KIT, stops: [{ kind: 'ticks', ticks: 16_000 }] });
        const laps = runs.filter(r => r.phase === 'bones');
        expect(laps.length).toBeGreaterThan(10);
        expect(runs.filter(r => r.phase === 'wait-out').length).toBeGreaterThanOrEqual(laps.length - 1);
        expect(result.code).toBeUndefined();
    }, 120_000);
    test('without the kit, the third attack ends the plan', async () => {
        const s = bot().otherPlayer('rival', 7, { x: 3228, z: 3745 }).build();
        const skulled = s.nearbyPlayers.map(p => ({ ...p, headicons: 1 }));
        const timeline = Array.from({ length: 6000 }, (_, tick) => ({
            ...s,
            tick,
            nearbyPlayers: skulled,
            player: { ...s.player!, combat: { ...s.player!.combat, lastDamageTick: tick } },
        }));
        const { result, runs } = await replay({ bank: NO_KIT, timeline, stops: [{ kind: 'ticks', ticks: 5900 }] });
        expect(runs.filter(r => r.phase === 'bones').map(r => r.result.code)).toEqual([
            'attacked',
            'attacked',
            'attacked',
        ]);
        expect(result.status).toBe('failed');
    }, 60_000);
});
