// The pace signals on cut-down recorded runs (fixtures/leg-pace: plan logs with their progress reports between, only the
// fields the watch reads). Specters and hellhounds are the public server's, 2026-12-23.
import { type LogEvent, parseEvents } from '../../lib/run-logs';
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { marksOf, type PaceInput } from '../../lib/leg-pace';
import { check, type Finding } from '../../lib/run-watchdog';

const load = (name: string) =>
    parseEvents(readFileSync(join(import.meta.dir, '../fixtures/leg-pace', `${name}.ndjson`), 'utf8'));
const startXp = (log: LogEvent[]) => log[0]!.startXp as Record<string, number>;

/** What the watchdog says over the run, looking at each event, and the ticks since the first one it said it at. */
function watch(log: LogEvent[], pace: Partial<PaceInput> = {}): { f: Finding; after: number }[] {
    const said = new Map<string, { f: Finding; after: number }>();
    const from = log.find(e => typeof e.tick === 'number')!.tick as number;
    const input = { leg: 'slayer-99', startXp: startXp(log), ...pace };
    log.forEach((e, i) => {
        if (typeof e.tick !== 'number') return;
        const seen = log.slice(0, i + 1);
        const running = seen.findLastIndex(x => x.type === 'phase-start');
        const events = seen.filter(x => x.type !== 'progress');
        const phaseEvents = seen.slice(running + 1).filter(x => x.type === 'progress');
        for (const f of check({ events, phaseEvents, now: e.t, pace: input }))
            if (/^(lowrate|short-trip|unmeasured)$/.test(f.signal) && !said.has(f.key))
                said.set(f.key, { f, after: (e.tick as number) - from });
    });
    return [...said.values()];
}

test('80 aberrant specters fire within ten game minutes of being handed out, and again at 4 times the loss', () => {
    const [first, ...rest] = watch(load('specters'));
    expect(rest.map(r => r.f.key.split(':').at(-1))).toEqual(['x4']);
    expect(first!.f.evidence).toContain('the task of 80 aberrant specters');
    expect(first!.f.detail.expected).toBeCloseTo(14.3, 0);
    expect(first!.f.detail.rate as number).toBeLessThan(4);
    expect(first!.after).toBeLessThanOrEqual(1500);
});

test('healthy Slayer tasks say nothing: lesser demons, a swap, spiders, and trolls with a trip to the bank', () => {
    expect(watch(load('slayer-healthy'))).toEqual([]);
    expect(watch(load('trolls-healthy'))).toEqual([]);
});

test('a task at half its pace is not said yet at 1,300 ticks', () => {
    const first = load('hellhounds-1');
    const it = marksOf(first, [], { tick: 0, xp: startXp(first), away: 0, edge: true });
    const second = load('hellhounds-2');
    const pace = { before: it.marks, open: it.tasks[0]! };
    expect(watch(second, pace)).toEqual([]);
    // had it gone on like that for 900 more
    const last = second.findLast(e => typeof e.tick === 'number')!;
    const on: LogEvent[] = [];
    for (let i = 1; i <= 9; i++) {
        const tick = (last.tick as number) + i * 100;
        const t = last.t + i * 40_000;
        on.push({ t: t - 39_000, type: 'phase-start', phase: 'fight-sparse', tick: tick - 100 });
        on.push({
            t,
            type: 'phase-end',
            phase: 'fight-sparse',
            status: 'done',
            tick,
            ticks: 100,
            xpGained: { Slayer: 760 },
        });
    }
    const [f] = watch([...second, ...on], pace);
    expect(f!.f.evidence).toContain('the task of 80 hellhounds');
    expect(f!.f.detail.rate as number).toBeWithin(7, 9);
});

const trapXp = (tick: number) => Math.min(18_900, Math.floor((tick * 18_150) / 1992 / 900) * 900);
test('the troll trap: a task on pace that then gains nothing', () => {
    // Its recording is lost (c6fresh3, tick 145,519 on). These are the figures read from it before: 18,150 XP in the first
    // 1,992 ticks and 18,900 by 2,518, then none for 30,000.
    const log: LogEvent[] = [
        { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'fight', task: 'combat' }], startXp: {} },
        { t: 1, type: 'slayer', event: 'assigned', task: { key: 'trolls', left: 75 }, tick: 0 },
        { t: 2, type: 'phase-start', phase: 'fight', tick: 0 },
    ];
    for (let tick = 75; tick <= 6000; tick += 75)
        log.push({ t: 2 + tick * 400, type: 'progress', tick, gained: `Slayer +${trapXp(tick)}` });
    const [first] = watch(log).filter(x => x.f.signal === 'lowrate');
    expect(first!.f.evidence).toContain('the task of 75 trolls');
    expect(first!.after).toBeLessThanOrEqual(2700);
});
