import { afterAll, describe, expect, test } from 'bun:test';
import {
    appendFileSync,
    cpSync,
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { PlanAbout } from '../../../lib/now/goals';
import type { Now } from '../../../lib/now/now';
import { NowReader, type NowReply } from '../../../tools/plan-view/now-logs';
import { labelOf, verdictOf } from '../../../tools/plan-view/now-panel';
import { Recording } from '../../../tools/plan-view/recording';
import { RunsStore } from '../../../tools/plan-view/store';

/**
 * Runs of 2026-12-23 on the public server as they stood at one moment: the plan log with the reads of the Slayer task only, the
 * fights' steps, and of the open phase its log and the recording's tick, player, skills and pack. `about.json` is what
 * plan-about.ts said of the leg.
 */
const RUNS = join(import.meta.dir, 'now-runs');
const root = mkdtempSync(join(tmpdir(), 'now-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

type About = ConstructorParameters<typeof NowReader>[0];
const running = (name: string) => {
    const store = new RunsStore([root]);
    return store.run(name, store.runs(name)[0]!.runId)!.run;
};
/** A copy of a recorded run to change, written to a moment ago: a run still going. */
function runOf(name: string, as = name): { dir: string; said: PlanAbout } {
    const dir = join(root, 'conductor/runs', as);
    rmSync(dir, { recursive: true, force: true });
    cpSync(join(RUNS, name), dir, { recursive: true });
    // the fixtures hold the open phase's recording alone; of a run the pace needs the first one's too, for the account's XP
    for (const f of readdirSync(dir).filter(x => /-plan-.*\.ndjson$/.test(x))) {
        const first = readFileSync(join(dir, f), 'utf8')
            .split('\n')
            .find(l => l.slice(0, 80).includes('"phase-start"'));
        const file = first && join(dir, `${String((JSON.parse(first) as { runId: string }).runId)}.ticks.ndjson.gz`);
        const state = { d: { skills: [{ name: 'Slayer', experience: 1_000_000 }] } };
        if (file && !existsSync(file)) writeFileSync(file, gzipSync(`${JSON.stringify(state)}\n`));
    }
    for (const f of readdirSync(dir)) utimesSync(join(dir, f), new Date(), new Date());
    return { dir, said: JSON.parse(readFileSync(join(dir, 'about.json'), 'utf8')) as PlanAbout };
}
/** Read twice: the first asks what the leg is for, the second has the answer. */
async function twice(name: string, dir: string, about: About): Promise<NowReply> {
    const reader = new NowReader(about);
    await reader.read(running(name), dir);
    return reader.read(running(name), dir);
}
async function nowOf(name: string, about = true): Promise<NowReply> {
    const { dir, said } = runOf(name);
    return twice(name, dir, () => (about ? Promise.resolve(said) : Promise.reject(new Error('no plan'))));
}
const newestPlan = (dir: string) =>
    join(
        dir,
        readdirSync(dir)
            .filter(f => /-plan-.*\.ndjson$/.test(f))
            .sort()
            .at(-1)!,
    );
const fact = (now: Now, label: string) => now.facts.find(f => f.label === label)?.value;

describe('a Slayer task', () => {
    test('in progress: kills left, who gave it, the pace with its trips, the food it leaves at', async () => {
        const { state, now } = await nowOf('specters');
        expect(state).toBe('playing');
        expect(now).toMatchObject({
            title: 'Aberrant Specters',
            kind: 'Slayer task from Chaeldar',
            doing: 'Fighting the Aberrant Specters',
            count: { unit: 'kills', done: 19, total: 80 },
            next: 'Goes for food with fewer than 14 left',
        });
        expect(fact(now, 'Food left')).toBe('17');
        expect(fact(now, 'Food trips')).toBe('7');
        // 17 when the seventh trip began: the two since are of a load not eaten up yet
        expect(fact(now, 'Kills a trip')).toBe('2.4');
        // what the alarm says of it: a kind this poor is held to the average
        expect(now.pace).toMatchObject({ slow: true, early: false, poor: { average: 14.3 } });
        expect(now.pace!.expected).toBeCloseTo(14.3, 6);
        expect(verdictOf(now.pace!)).toEqual(['bad', 'Slow']);
        expect(now.alarms).toEqual([
            "Slow: 2.2 Slayer XP a tick, 14.3 expected: the plan's average, as it swaps a task this slow",
            'Only 32% of the time goes on fighting: 7 food trips so far',
            'This monster is planned at 5.5 Slayer XP a tick, all tasks together at 14.3',
        ]);
    });

    test('after a restart: the gem says 57 left, the run before that 80 were asked for and by whom', async () => {
        const { now } = await nowOf('restarted');
        expect(now).toMatchObject({
            title: 'Aberrant Specters',
            kind: 'Slayer task from Chaeldar',
            count: { done: 23, total: 80 },
        });
        expect(now.pace).toMatchObject({ unit: 'Slayer XP a tick', early: true, slow: false });
    });

    test('the count stands at a change of phase: the kill written as the old recording closed is in it', async () => {
        const { dir, said } = runOf('specters');
        const reader = new NowReader(() => Promise.resolve(said));
        await reader.read(running('specters'), dir);
        const plan = newestPlan(dir);
        const events = readFileSync(plan, 'utf8')
            .trim()
            .split('\n')
            .map(l => JSON.parse(l) as Record<string, unknown>);
        const open = events.findLast(e => e.type === 'phase-start')!;
        const read = events.findLast(e => e.type === 'select')!;
        const task = Object.values(read.reads as Record<string, { slayer: { xp: number; gains: number[] } }>)[0]!
            .slayer;
        const file = join(dir, `${String(open.runId)}.ticks.ndjson.gz`);
        const { rises, tick, xp } = new Recording(file).read()!;
        const kill = { name: 'Slayer', baseLevel: 77, experience: xp.Slayer! + 900 };
        appendFileSync(file, gzipSync(`${JSON.stringify({ k: 'p', at: 0, d: { tick: tick + 5, skills: [kill] } })}\n`));
        const gains = [...task.gains, ...rises.filter(r => r.skill === 'Slayer').map(r => r.xp), 900];
        const t = Number(open.t) + 200_000;
        const added = [
            { t, type: 'phase-end', phase: 'fight', runId: open.runId, status: 'done', ticks: 300, tick: tick + 5 },
            { ...read, t, phase: 'finish', reads: { finish: { slayer: { ...task, gains } } } },
            { t, type: 'phase-start', phase: 'finish', runId: '2026-12-23T22-50-00-000Z-combat', tick: tick + 5 },
        ];
        appendFileSync(plan, added.map(e => `${JSON.stringify(e)}\n`).join(''));
        const { now } = await reader.read(running('specters'), dir);
        expect(now.count).toMatchObject({ done: 20, total: 80 });
    });
});

describe('what cannot be read', () => {
    test('a run that plays and writes nothing is last seen, not right now', async () => {
        const { dir, said } = runOf('fishing');
        const reader = new NowReader(() => Promise.resolve(said));
        const at = Date.now();
        expect((await reader.read(running('fishing'), dir, at + 5000)).quiet).toBeNull();
        const later = await reader.read(running('fishing'), dir, at + 40_000);
        expect(later.quiet).toBeGreaterThanOrEqual(38);
        expect(labelOf(later, true)[1]).toMatch(/^Last seen \d\d s ago$/);
        expect(later.now.title).toBe('Fishing to 99');
    });

    test('a read that fails: the last word with its age, or that there is none', async () => {
        const { dir, said } = runOf('fishing');
        const run = running('fishing');
        const broken = {
            ...run,
            get phases(): never {
                throw new Error('half written');
            },
        };
        const reader = new NowReader(() => Promise.resolve(said));
        expect(await reader.read(broken, dir)).toMatchObject({ state: 'unread', now: { title: 'No word of the bot' } });
        await reader.read(run, dir);
        await reader.read(run, dir);
        const failed = await reader.read(broken, dir, Date.now() + 200_000);
        expect(failed).toMatchObject({ state: 'playing', now: { title: 'Fishing to 99' } });
        expect(labelOf(failed, true)[1]).toBe('Last seen 3 min ago');
    });
});

const state = (tick: number, xp: number) => ({
    k: 'p',
    at: 0,
    d: {
        tick,
        player: { worldX: 1, worldZ: 2, hp: 9, maxHp: 10 },
        skills: [
            { name: 'Slayer', baseLevel: 5, experience: xp },
            { name: 'Hitpoints', baseLevel: 10, experience: 1200 },
        ],
        inventory: [{ name: 'Shark', count: 1 }],
    },
});
const member = (...s: object[]) => gzipSync(s.map(x => `${JSON.stringify(x)}\n`).join(''));

describe('what is read', () => {
    test('a recording grows, is cut off mid-write, and goes on after a login', () => {
        const file = join(root, 'x.ticks.ndjson.gz');
        const first = member(state(100, 50), state(110, 60));
        // after a login: ticks from 0 again, and no XP for a moment
        const second = member(state(3, 0), state(8, 75));
        const rec = new Recording(file);
        expect(rec.read()).toBeNull();
        writeFileSync(file, first);
        expect(rec.read()).toMatchObject({ tick: 110, passed: 10, free: 27, pack: { Shark: 1 } });
        writeFileSync(file, Buffer.concat([first, second.subarray(0, 20)]));
        expect(rec.read()).toMatchObject({ tick: 110 });
        writeFileSync(file, Buffer.concat([first, second]));
        expect(rec.read()).toMatchObject({
            tick: 8,
            passed: 18,
            rises: [
                { tick: 110, skill: 'Slayer', xp: 10 },
                { tick: 8, skill: 'Slayer', xp: 15 },
            ],
        });
    });
});
