import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import {
    CROWD_KEPT_MS,
    DRY_TICKS,
    LOST_TICKS,
    NO_PACE,
    paceMemory,
    type PaceRecord,
    type PaceSeen,
    type PaceSpec,
    paceVerdict,
    SLICE_TICKS,
    sightOf,
    TAKEN_TICKS,
    WINDOW_TICKS,
} from '../../lib/pace';
import { dropPaceRecord, PACE_KEPT_MS, paceStore } from '../../lib/pace-record';
import { definePlan, phase } from '../../lib/plan';
import waitTask from '../../tasks/wait';
import { simulatePlan } from '../simulate';
import { LUMBRIDGE, type World, world } from '../world';

/** Spawns the spot has; the numbers are abyssal demons': 1,500 XP in 111 ticks. */
const SPAWNS = 6;
const SPEC: PaceSpec = {
    key: 'demons',
    skill: 'Slayer',
    unit: { xp: 1500, ticks: 111 },
    target: 'Abyssal demon',
    area: { ...LUMBRIDGE, radius: 14 },
};
const NONE: PaceSeen = { slices: [], quiet: { ticks: 0, taken: 0 }, most: 0 };
const window = (ticks: number, share: number, others: number): PaceSeen => ({
    ...NONE,
    slices: [{ ticks, xp: ticks * share * (1500 / 111), others: ticks * others }],
});

/** The spot at tick `i`: `rivals` players each on a demon of their own, and `up` demons in all. */
const spot = (w: World, rivals: number, up: number): World => {
    let out = w;
    for (let n = 1; n <= up; n++)
        out = out.npc('Abyssal demon', LUMBRIDGE.x + n, LUMBRIDGE.z, { index: n, inCombat: n <= rivals });
    for (let n = 1; n <= rivals; n++)
        out = out.otherPlayer(`rival${n}`, 100 + n, { x: LUMBRIDGE.x + n, z: LUMBRIDGE.z + 1 });
    const s = out.build();
    return world({
        ...s,
        nearbyPlayers: s.nearbyPlayers.map((p, n) =>
            n < up ? { ...p, combatTargetType: 'npc' as const, combatTargetIndex: n + 1 } : p,
        ),
    });
};
/** `n` ticks at the spot, a kill of the bot's every `every` ticks (0: none), from tick `from` with `xp`. */
const ticksAt = (n: number, o: { rivals: number; up?: number; every?: number; from?: number; xp?: number }) =>
    world()
        .tick(o.from ?? 1)
        .series(n, (w, i) =>
            spot(w, o.rivals, o.up ?? SPAWNS).skill(
                'Slayer',
                90,
                (o.xp ?? 6_000_000) + (o.every ? Math.floor(i / o.every) * 1500 : 0),
            ),
        );
/** The tick count at which the gate first says to leave, or undefined. */
const leavesAt = (states: BotWorldState[], spec = SPEC, kept?: PaceRecord) => {
    const m = paceMemory(kept);
    m.begin(spec);
    for (const [i, s] of states.entries()) {
        m.observe(s);
        const seen = m.seen(spec.key);
        const verdict = seen && paceVerdict(spec, seen);
        if (verdict) return { at: i, ...verdict };
    }
    return undefined;
};

/** 300 ticks at this XP a tick, beside others. */
const beside300 = (xp: number) => ({
    slices: Array.from({ length: 6 }, () => ({ ticks: 50, xp: 50 * xp, others: 50 })),
    quiet: { ticks: 0, taken: 0 },
    most: 5,
});

describe('the gate', () => {
    test('a spot that pays nothing is slow after LOST_TICKS, one at half its rate only after the whole window', () => {
        expect(paceVerdict(SPEC, window(LOST_TICKS - 1, 0, 1))).toBeUndefined();
        expect(paceVerdict(SPEC, window(LOST_TICKS, 0, 1))).toMatchObject({ why: 'slow', measured: 0 });
        expect(paceVerdict(SPEC, window(WINDOW_TICKS - SLICE_TICKS, 0.5, 1))).toBeUndefined();
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0.49, 1))?.why).toBe('slow');
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0.6, 1))).toBeUndefined();
    });

    test('a phase with its own window and loss is judged by those', () => {
        const spec = { unit: { xp: 100, ticks: 1 }, slow: { window: 300, lost: 120 } };
        expect(paceVerdict(spec, beside300(50))).toMatchObject({ why: 'slow', ticks: 300 });
        expect(paceVerdict(spec, beside300(70))).toBeUndefined();
        expect(paceVerdict({ unit: spec.unit }, beside300(50))).toBeUndefined();
    });

    test('slow without other players at the targets is not the spot', () => {
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0, 0.4))).toBeUndefined();
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0, 0.5))?.why).toBe('slow');
    });

    test('without a unit only a spot wholly taken is left', () => {
        const spec = { ...SPEC, unit: undefined };
        expect(paceVerdict(spec, window(WINDOW_TICKS, 0, 1))).toBeUndefined();
        const quiet = { ticks: TAKEN_TICKS, taken: TAKEN_TICKS };
        expect(paceVerdict(spec, { ...NONE, quiet })).toMatchObject({ why: 'taken', measured: 0, planned: undefined });
        expect(paceVerdict(spec, { ...NONE, quiet: { ...quiet, taken: 80 } })).toBeUndefined();
        expect(paceVerdict(spec, { ...NONE, quiet: { ticks: 99, taken: 99 } })).toBeUndefined();
    });
});

describe('a spot with nothing to fight, and a gate of its own', () => {
    const BONES: PaceSpec = {
        key: 'bones',
        skill: 'Slayer',
        unit: { xp: 1500, ticks: 111 },
        area: SPEC.area,
        slow: { window: 900, lost: 300, others: 1 / 3 },
    };
    test('its own numbers replace the reroll ones', () => {
        expect(paceVerdict(BONES, window(299, 0, 1))).toBeUndefined();
        expect(paceVerdict(BONES, window(300, 0, 1))?.why).toBe('slow');
        expect(paceVerdict(BONES, window(900, 0.6, 0.34))?.why).toBe('slow');
        expect(paceVerdict(BONES, window(900, 0.7, 1))).toBeUndefined();
        expect(paceVerdict(BONES, window(900, 0, 0.3))).toBeUndefined();
    });
    test('any other player in the area is in the way, and dry ticks alone are not a spot taken', () => {
        expect(sightOf(spot(world(), 1, 0).build(), BONES)).toMatchObject({ players: 1, fought: true });
        expect(sightOf(world().build(), BONES)).toMatchObject({ players: 0, fought: false });
        const far = world().otherPlayer('far', 9, { x: LUMBRIDGE.x + 15, z: LUMBRIDGE.z });
        expect(sightOf(far.build(), BONES)).toMatchObject({ players: 0, fought: false });
        const left = leavesAt(ticksAt(1000, { rivals: 1, up: 0 }), BONES)!;
        expect(left).toMatchObject({ why: 'slow', measured: 0 });
        expect(left.at).toBeGreaterThanOrEqual(300);
        expect(left.at).toBeLessThan(310);
    });
    test('the window is its own too: a bad stretch is forgotten after it', () => {
        const m = paceMemory();
        m.begin(BONES);
        for (const s of ticksAt(2000, { rivals: 0, up: 0, every: 111 })) m.observe(s);
        const ticks = m.seen('bones')!.slices.reduce((n, s) => n + s.ticks, 0);
        expect(ticks).toBeGreaterThanOrEqual(900);
        expect(ticks).toBeLessThan(900 + SLICE_TICKS + 1);
    });
});

describe('what is measured', () => {
    test('the sight: targets, the free ones, the players there; the dead and those outside the area left out', () => {
        const w = spot(world(), 2, 4)
            .npc('Abyssal demon', LUMBRIDGE.x, LUMBRIDGE.z + 2, { hp: 0, maxHp: 150 })
            .npc('Abyssal demon', LUMBRIDGE.x + 30, LUMBRIDGE.z)
            .npc('Nechryael', LUMBRIDGE.x, LUMBRIDGE.z + 3);
        expect(sightOf(w.build(), SPEC)).toEqual({ targets: 4, free: 2, players: 2, fought: true });
        expect(sightOf(spot(world(), 0, 3).build(), SPEC)).toEqual({ targets: 3, free: 3, players: 0, fought: false });
    });

    test('players who shoot at the targets from outside the area count, others outside it do not', () => {
        const far = (aims: boolean) => {
            const s = spot(world(), SPAWNS, SPAWNS).build();
            return {
                ...s,
                nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, inCombat: false })),
                nearbyPlayers: s.nearbyPlayers.map(p => ({
                    ...p,
                    x: LUMBRIDGE.x + 20,
                    ...(!aims && { combatTargetType: null, combatTargetIndex: -1 }),
                })),
            } as BotWorldState;
        };
        expect(sightOf(far(true), SPEC)).toMatchObject({ free: 0, players: SPAWNS, fought: true });
        expect(sightOf(far(false), SPEC)).toMatchObject({ free: SPAWNS, players: 0, fought: false });
    });

    test('taken ticks from before the bot was away do not count with those after it', () => {
        const m = paceMemory();
        m.begin(SPEC);
        for (const s of ticksAt(96, { rivals: SPAWNS })) m.observe(s);
        expect(m.seen('demons')!.quiet.taken).toBe(95);
        for (const s of ticksAt(11, { rivals: 0, from: 2100 })) m.observe(s);
        expect(m.seen('demons')!.quiet).toEqual({ ticks: 10, taken: 0 });
        expect(m.crowd('demons')).toBeUndefined();
    });

    test('every spawn held by another player: left after TAKEN_TICKS, the respawn waits included', () => {
        const held = leavesAt(ticksAt(300, { rivals: SPAWNS }));
        expect(held).toMatchObject({ why: 'taken', at: TAKEN_TICKS });
        // the demons die and come back; the players stay
        const first = ticksAt(1, { rivals: SPAWNS });
        const respawning = world()
            .tick(2)
            .series(200, (w, i) => spot(w, SPAWNS, i % 40 < 25 ? SPAWNS : 0).skill('Slayer', 90, 6_000_000));
        expect(leavesAt([...first, ...respawning])?.why).toBe('taken');
    });

    test('respawns that stand free for a moment before a rival has them only make the wait twice as long', () => {
        const contested = world()
            .tick(1)
            .series(400, (w, i) => spot(w, i % 10 < 2 ? SPAWNS - 1 : SPAWNS, SPAWNS).skill('Slayer', 90, 6_000_000));
        expect(leavesAt(contested)).toMatchObject({ why: 'taken', at: DRY_TICKS });
        // every other tick free: a target to be had
        const half = world()
            .tick(1)
            .series(400, (w, i) => spot(w, i % 2 ? SPAWNS - 1 : SPAWNS, SPAWNS).skill('Slayer', 90, 6_000_000));
        expect(leavesAt(half)).toBeUndefined();
    });

    test('one spawn free, or fewer players than spawns, is no taken spot', () => {
        expect(leavesAt(ticksAt(400, { rivals: SPAWNS - 1 }))).toBeUndefined();
    });

    test('one kill now and then no longer keeps the spot: 1 in 400 ticks beside others is left within the window', () => {
        const left = leavesAt(ticksAt(1500, { rivals: SPAWNS - 1, every: 400 }));
        expect(left?.why).toBe('slow');
        expect(left!.at).toBeLessThanOrEqual(WINDOW_TICKS);
        expect(leavesAt(ticksAt(3000, { rivals: SPAWNS - 1, every: 150 }))).toBeUndefined();
        expect(leavesAt(ticksAt(3000, { rivals: 0, every: 400 }))).toBeUndefined();
    });

    test('ticks outside the area, between runs and across a gap do not count', () => {
        const m = paceMemory();
        const at = ticksAt(41, { rivals: SPAWNS });
        for (const s of at) m.observe(s);
        expect(m.seen('demons')).toBeUndefined();
        m.begin(SPEC);
        for (const s of at) m.observe(s);
        expect(m.seen('demons')!.quiet.ticks).toBe(40);
        m.begin(undefined);
        for (const s of ticksAt(30, { rivals: SPAWNS, from: 60 })) m.observe(s);
        m.begin(SPEC);
        for (const s of ticksAt(11, { rivals: SPAWNS, from: 100 })) m.observe(s);
        for (const s of ticksAt(11, { rivals: SPAWNS, from: 200 })) m.observe(s);
        for (const s of ticksAt(30, { rivals: SPAWNS, from: 211 }))
            m.observe(
                world(s)
                    .player({ at: { x: 3100, z: 3500 } })
                    .build(),
            );
        expect(m.seen('demons')!.quiet.ticks).toBe(60);
    });

    test('the window forgets: a crowd that comes late is judged by the last WINDOW_TICKS alone', () => {
        const good = ticksAt(4000, { rivals: 0, every: 111 });
        const xp = 6_000_000 + Math.floor(3999 / 111) * 1500;
        const bad = ticksAt(1500, { rivals: SPAWNS - 1, from: 4001, xp });
        const left = leavesAt([...good, ...bad])!;
        expect(left.why).toBe('slow');
        expect(left.at - 4000).toBeLessThanOrEqual(WINDOW_TICKS);
    });
});

/** The crowd a run of 61 ticks at the spot found by its end. */
const ended = (rivals: number, xpGained: Record<string, number>, status = 'failed') => {
    const m = paceMemory();
    m.begin(SPEC);
    for (const s of ticksAt(61, { rivals })) m.observe(s);
    m.end({ status, xpGained });
    return m.crowd('demons')?.why;
};

test('a run that failed before it reached the spot finds no crowd in the ticks an earlier one left there', () => {
    const quiet = { ticks: 90, taken: 90 };
    const m = paceMemory({ spots: { demons: { slices: [], quiet, most: SPAWNS } }, crowds: {} });
    m.begin(SPEC);
    m.end({ status: 'failed', xpGained: {} });
    expect(m.crowd('demons')).toBeUndefined();
    // nor in those of the run before it in this process
    m.begin(SPEC);
    for (const s of ticksAt(40, { rivals: SPAWNS })) m.observe(s);
    m.end({ status: 'done', xpGained: {} });
    m.begin(SPEC);
    m.end({ status: 'failed', xpGained: {} });
    expect(m.crowd('demons')).toBeUndefined();
});

describe('over a restart', () => {
    let dir = '';
    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), 'pace-'));
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const store = (o: { file?: string; server?: string; xp?: number; now?: number } = {}) =>
        paceStore({
            path: join(dir, o.file ?? 'pace.json'),
            server: o.server ?? 'here',
            xp: () => o.xp ?? 1000,
            warn: m => {
                throw new Error(m);
            },
            now: () => o.now ?? 5_000_000,
        });

    test('a second memory goes on from the first one: together they take no longer than one', () => {
        let written = NO_PACE;
        const first = paceMemory(NO_PACE, r => (written = structuredClone(r)));
        first.begin(SPEC);
        for (const s of ticksAt(500, { rivals: SPAWNS - 1 })) first.observe(s);
        const rest = ticksAt(400, { rivals: SPAWNS - 1, from: 1 });
        const left = leavesAt(rest, SPEC, written)!;
        expect(left.why).toBe('slow');
        // at most a slice is lost with the process, and the tick between two states
        expect(500 + left.at).toBeLessThanOrEqual(LOST_TICKS + SLICE_TICKS + 2);
        expect(leavesAt(rest)).toBeUndefined();
    });

    test('the record holds on the same server, for an account with no less XP, for an hour; a save loaded removes it', () => {
        const spots = { ...NO_PACE, spots: { demons: window(500, 0, 1) } };
        store().write(spots);
        expect(store({ xp: 1200, now: 5_000_000 + PACE_KEPT_MS }).kept()).toEqual(spots);
        expect(store({ server: 'there' }).kept()).toEqual(NO_PACE);
        expect(store({ xp: 999 }).kept()).toEqual(NO_PACE);
        expect(store({ now: 5_000_001 + PACE_KEPT_MS }).kept()).toEqual(NO_PACE);
        dropPaceRecord(join(dir, 'pace.json'));
        expect(store().kept()).toEqual(NO_PACE);
        writeFileSync(join(dir, 'broken.json'), '{"spots":');
        expect(store({ file: 'broken.json' }).kept()).toEqual(NO_PACE);
    });

    test('the counts a plan keeps are in it for good, whatever job ends or trip forgets the spots', () => {
        const m = paceMemory(store({ file: 'counts.json' }).kept(), r => store({ file: 'counts.json' }).write(r));
        expect(m.keptCounts()).toEqual({});
        m.keepCount('poor', 2);
        m.clear();
        m.forget();
        const later = store({ file: 'counts.json', now: 5_000_000 + 100 * CROWD_KEPT_MS });
        expect(paceMemory(later.kept()).keptCounts()).toEqual({ poor: 2 });
        expect(paceMemory(store({ file: 'counts.json', xp: 1 }).kept()).keptCounts()).toEqual({});
    });

    test('a crowd found outlives its job and the process for two hours, by the time it was last seen', () => {
        let clock = 5_000_000;
        let written = NO_PACE;
        const first = paceMemory(
            NO_PACE,
            r => (written = structuredClone(r)),
            () => clock,
        );
        first.begin(SPEC);
        for (const s of ticksAt(120, { rivals: SPAWNS })) first.observe(s);
        expect(written.crowds.demons).toMatchObject({ why: 'taken', at: clock });
        first.clear();
        expect(first.seen('demons')).toBeUndefined();
        expect(first.crowd('demons')?.why).toBe('taken');
        store({ file: 'crowd.json', now: clock }).write(written);
        const later = (ms: number) => store({ file: 'crowd.json', now: clock + ms }).kept();
        expect(later(PACE_KEPT_MS + 1)).toEqual({ spots: {}, crowds: written.crowds });
        expect(later(CROWD_KEPT_MS + 1)).toEqual(NO_PACE);
        clock += CROWD_KEPT_MS + 1;
        expect(first.crowd('demons')).toBeUndefined();
    });

    test('a remembered crowd is forgotten once the spot pays again for as long as a dead one would have shown', () => {
        const m = paceMemory();
        m.begin(SPEC);
        for (const s of ticksAt(120, { rivals: SPAWNS })) m.observe(s);
        m.clear();
        const good = ticksAt(LOST_TICKS + 2, { rivals: 1, every: 111, from: 1000 });
        for (const s of good.slice(0, 300)) m.observe(s);
        expect(m.crowd('demons')).toBeDefined();
        for (const s of good.slice(300)) m.observe(s);
        expect(m.crowd('demons')).toBeUndefined();
    });

    test('a run that gave up unpaid at a spot wholly taken found a crowd before TAKEN_TICKS; paid, or with a target free, it did not', () => {
        // the teleport of the walk there pays Magic XP
        expect(ended(SPAWNS, { Magic: 480 })).toBe('taken');
        expect(ended(SPAWNS, { Slayer: 1500 })).toBeUndefined();
        expect(ended(SPAWNS, {}, 'stopped')).toBeUndefined();
        expect(ended(SPAWNS - 1, {})).toBeUndefined();
    });

    test('an end that says by itself that others have the spot is a crowd, a run that never got there included', () => {
        for (const code of ['attacked', 'died', 'no-bones', undefined]) {
            let kept = NO_PACE;
            const m = paceMemory(NO_PACE, r => (kept = structuredClone(r)));
            m.begin({ ...SPEC, crowdedBy: ['attacked', 'died'] });
            m.end({ status: 'failed', ...(code && { code }), xpGained: { [SPEC.skill]: 500 } });
            const crowd = code === 'attacked' || code === 'died';
            expect<number | undefined>(m.crowd(SPEC.key)?.measured).toBe(crowd ? 0 : undefined);
            expect(Object.keys(kept.crowds)).toEqual(crowd ? [SPEC.key] : []);
        }
        const m = paceMemory();
        m.begin(SPEC);
        m.end({ status: 'failed', code: 'died', xpGained: {} });
        expect(m.crowd(SPEC.key)).toBeUndefined();
    });

    const held = definePlan({
        name: 'held',
        phases: [phase(waitTask, { ticks: 400 }, { name: 'fight', pace: () => SPEC, until: v => !!v.outpaced(SPEC) })],
        until: v => !!v.outpaced(SPEC),
    });

    test('a plan measures while its phase runs, and one started again goes on counting', async () => {
        let spots = NO_PACE;
        const pace = { kept: () => spots, write: (r: PaceRecord) => (spots = structuredClone(r)) };
        const run = (n: number, from: number) =>
            simulatePlan(held, {
                timeline: ticksAt(n, { rivals: SPAWNS, from }),
                pace,
                stops: [{ kind: 'ticks', ticks: 70 }],
            });
        const first = await run(90, 1);
        expect(first.result.reason).not.toContain('until');
        expect(spots.spots.demons!.quiet.taken).toBeGreaterThanOrEqual(SLICE_TICKS);
        const slices = spots.spots.demons!.slices.reduce((n, x) => n + x.ticks, 0);
        await run(90, 500);
        expect(spots.spots.demons!.slices.reduce((n, x) => n + x.ticks, 0)).toBeGreaterThanOrEqual(
            slices + SLICE_TICKS,
        );
    });

    test('a phase that forgets the pace leaves neither what was measured nor a crowd, on disk too', async () => {
        const crowds = { demons: { why: 'slow' as const, measured: 1, ticks: 300, others: 1, at: Date.now() } };
        const kept = { spots: { demons: { ...NONE, quiet: { ticks: 90, taken: 90 } } }, crowds };
        const after = async (forgetsPace: boolean) => {
            let spots: PaceRecord = kept;
            const pace = { kept: () => kept, write: (r: PaceRecord) => (spots = structuredClone(r)) };
            const trip = phase(waitTask, { ticks: 5 }, { name: 'trip', ...(forgetsPace && { forgetsPace }) });
            await simulatePlan(definePlan({ name: 'trip', phases: [trip], until: v => v.runs('trip') > 0 }), {
                timeline: ticksAt(12, { rivals: 0 }),
                pace,
            });
            return spots;
        };
        expect(await after(true)).toEqual(NO_PACE);
        expect(await after(false)).toEqual(kept);
    });

    test('a new task forgets what the old one measured, the gem reading does not', async () => {
        const crowds = { demons: { why: 'taken' as const, measured: 0, ticks: 200, others: 1, at: Date.now() } };
        const kept = { spots: { demons: { ...NONE, quiet: { ticks: 200, taken: 200 } } }, crowds };
        const said = async (text: string) => {
            let spots: PaceRecord = kept;
            const pace = { kept: () => kept, write: (r: PaceRecord) => (spots = structuredClone(r)) };
            const timeline = ticksAt(8, { rivals: SPAWNS }).map((s, i) => (i < 2 ? s : world(s).message(text).build()));
            await simulatePlan(
                definePlan({ name: 'said', phases: [phase(waitTask, { ticks: 5 })], until: v => v.runs('wait') > 0 }),
                { timeline, pace },
            );
            return spots;
        };
        expect(await said("You've completed your task, return to a Slayer master.")).toEqual({ spots: {}, crowds });
        expect(await said("You're assigned to kill abyssal demons; only 12 more to go.")).toEqual(kept);
    });
});

test("a plan's kept counts go on from the last run's, the others start anew", async () => {
    let record: PaceRecord = structuredClone(NO_PACE);
    const pace = { kept: () => record, write: (r: PaceRecord) => void (record = structuredClone(r)) };
    const seen: number[][] = [];
    const def = definePlan({
        name: 'counting',
        description: 'counts one name for good and one for the run',
        keptCounts: ['for-good'],
        until: v => v.runs('look') === 1,
        phases: [
            phase(
                waitTask,
                { ticks: 1 },
                {
                    name: 'look',
                    counts: (_, v) => {
                        seen.push([v.count('for-good'), v.count('for-now')]);
                        return ['for-good', 'for-now'];
                    },
                },
            ),
        ],
    });
    const run = () => simulatePlan(def, { timeline: world().series(30), pace });
    await run();
    await run();
    expect(seen).toEqual([
        [0, 0],
        [1, 0],
    ]);
    expect(record.counts).toEqual({ 'for-good': 2 });
});
