import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import {
    LOST_TICKS,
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

describe('the gate', () => {
    test('a spot that pays nothing is slow after LOST_TICKS, one at half its rate only after the whole window', () => {
        expect(paceVerdict(SPEC, window(LOST_TICKS - 1, 0, 1))).toBeUndefined();
        expect(paceVerdict(SPEC, window(LOST_TICKS, 0, 1))).toMatchObject({ why: 'slow', measured: 0 });
        expect(paceVerdict(SPEC, window(WINDOW_TICKS - SLICE_TICKS, 0.5, 1))).toBeUndefined();
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0.49, 1))?.why).toBe('slow');
        expect(paceVerdict(SPEC, window(WINDOW_TICKS, 0.6, 1))).toBeUndefined();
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

describe('what is measured', () => {
    test('the sight: targets, the free ones, the players there; the dead and those outside the area left out', () => {
        const w = spot(world(), 2, 4)
            .npc('Abyssal demon', LUMBRIDGE.x, LUMBRIDGE.z + 2, { hp: 0, maxHp: 150 })
            .npc('Abyssal demon', LUMBRIDGE.x + 30, LUMBRIDGE.z)
            .npc('Nechryael', LUMBRIDGE.x, LUMBRIDGE.z + 3);
        expect(sightOf(w.build(), SPEC)).toEqual({ targets: 4, free: 2, players: 2, fought: true });
        expect(sightOf(spot(world(), 0, 3).build(), SPEC)).toEqual({ targets: 3, free: 3, players: 0, fought: false });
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
        let written: PaceRecord = {};
        const first = paceMemory({}, r => (written = structuredClone(r)));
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
        const spots = { demons: window(500, 0, 1) };
        store().write(spots);
        expect(store({ xp: 1200, now: 5_000_000 + PACE_KEPT_MS }).kept()).toEqual(spots);
        expect(store({ server: 'there' }).kept()).toEqual({});
        expect(store({ xp: 999 }).kept()).toEqual({});
        expect(store({ now: 5_000_001 + PACE_KEPT_MS }).kept()).toEqual({});
        dropPaceRecord(join(dir, 'pace.json'));
        expect(store().kept()).toEqual({});
        writeFileSync(join(dir, 'broken.json'), '{"spots":');
        expect(store({ file: 'broken.json' }).kept()).toEqual({});
    });

    const held = definePlan({
        name: 'held',
        phases: [phase(waitTask, { ticks: 400 }, { name: 'fight', pace: () => SPEC, until: v => !!v.outpaced(SPEC) })],
        until: v => !!v.outpaced(SPEC),
    });

    test('a plan measures while its phase runs, and one started again goes on counting', async () => {
        let spots: PaceRecord = {};
        const pace = { kept: () => spots, write: (r: PaceRecord) => (spots = structuredClone(r)) };
        const run = (n: number, from: number) =>
            simulatePlan(held, {
                timeline: ticksAt(n, { rivals: SPAWNS, from }),
                pace,
                stops: [{ kind: 'ticks', ticks: 70 }],
            });
        const first = await run(90, 1);
        expect(first.result.reason).not.toContain('until');
        expect(spots.demons!.quiet.taken).toBeGreaterThanOrEqual(SLICE_TICKS);
        const second = await run(90, 500);
        expect(second.result).toMatchObject({ status: 'done' });
        expect(second.driver.state().tick - 500).toBeLessThan(70);
    });

    test('a new task forgets what the old one measured, the gem reading does not', async () => {
        const kept = { demons: { ...NONE, quiet: { ticks: 200, taken: 200 } } };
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
        expect(await said("You've completed your task, return to a Slayer master.")).toEqual({});
        expect(await said("You're assigned to kill abyssal demons; only 12 more to go.")).toEqual(kept);
    });
});
