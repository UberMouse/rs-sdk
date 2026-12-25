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
import {
    NowReader,
    type NowReply,
    placeAt,
    shelfWait,
    taskBefore,
    waitingNow,
    walkedTicks,
} from '../../../tools/plan-view/now-logs';
import { isOf, labelOf, verdictOf } from '../../../tools/plan-view/now-panel';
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

    test('after a swap: the new task and its own kills', async () => {
        const { now } = await nowOf('swapped');
        expect(now).toMatchObject({
            title: 'Dwarves',
            kind: 'Slayer task from Turael',
            count: { done: 10, total: 14 },
            alarms: [],
        });
        // The master was reached in ticks of the task before.
        expect(fact(now, 'Time fighting')).toBe('51%');
    });

    test('finished: no kills left over from it', async () => {
        const { now } = await nowOf('finished');
        expect(now).toMatchObject({ title: 'Getting a new Slayer task', count: null, alarms: [] });
        // held to the way to the master, as the alarm is
        expect(now!.pace).toMatchObject({ expected: 160, slow: false });
    });

    test('no count when the rises do not add up to the XP gained', async () => {
        const { dir, said } = runOf('specters');
        const plan = newestPlan(dir);
        // one kill the logs do not have
        writeFileSync(plan, readFileSync(plan, 'utf8').replace(/"gains":\[\d+,/g, '"gains":['));
        const { now } = await twice('specters', dir, () => Promise.resolve(said));
        expect(now.title).toBe('Aberrant Specters');
        expect(now.count).toBeNull();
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

    test('no food floor where the page cannot know it', async () => {
        const { dir, said } = runOf('swapped');
        const floor = async (about: PlanAbout) =>
            fact((await twice('swapped', dir, () => Promise.resolve(about))).now, 'Goes for more');
        const withWay = (way: 'past' | 'ahead') => ({ ...said, spots: said.spots.map(s => ({ ...s, way })) });
        expect(await floor(said)).toBe('under 4');
        // a dangerous way still to walk
        expect(await floor(withWay('ahead'))).toBe('—');
        expect(await floor(withWay('past'))).toBe('under 4');
        // a reserve for the walk out is kept unless the bot can teleport instead
        const kept = { ...said, spots: said.spots.map(sp => ({ ...sp, reserve: true, food: 10 })) };
        expect(await floor(kept)).toBe('under 10');
        expect(await floor({ ...kept, spots: kept.spots.map(sp => ({ ...sp, toll: true as const })) })).toBe('—');
        // hale, with the points for the way's prayer and with too few: then it hangs on the shield worn
        const open = readFileSync(newestPlan(dir), 'utf8')
            .trim()
            .split('\n')
            .map(l => JSON.parse(l) as { type: string; runId?: string })
            .findLast(e => e.type === 'phase-start')!;
        const file = join(dir, `${open.runId}.ticks.ndjson.gz`);
        const { tick, x, z, maxHp } = new Recording(file).read()!;
        const hale = async (prayerPoints: number) => {
            const player = { worldX: x, worldZ: z, hp: maxHp, maxHp };
            appendFileSync(
                file,
                gzipSync(`${JSON.stringify({ k: 'p', at: 0, d: { tick, player, prayers: { prayerPoints } } })}\n`),
            );
            return floor(withWay('past'));
        };
        expect([await hale(5), await hale(4)]).toEqual(['under 2', '—']);
        // more food below a combat level no log says
        for (const f of readdirSync(dir).filter(name => name.endsWith('.ndjson')))
            writeFileSync(join(dir, f), readFileSync(join(dir, f), 'utf8').replaceAll('dwarves', 'hill giants'));
        const giants = JSON.parse(JSON.stringify(said).replaceAll('dwarves', 'hill giants')) as PlanAbout;
        expect(await floor(giants)).toBe('—');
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

    test('what the leg is for: asked again after a failure, and for each run', async () => {
        const { dir, said } = runOf('fishing');
        let asked = 0;
        const reader = new NowReader(() => {
            asked++;
            return asked === 1 ? Promise.reject(new Error('timed out')) : Promise.resolve(said);
        });
        const at = Date.now();
        await reader.read(running('fishing'), dir, at);
        expect((await reader.read(running('fishing'), dir, at + 1000)).now.kind).toBe('Errand');
        expect(asked).toBe(1);
        await reader.read(running('fishing'), dir, at + 61_000);
        expect((await reader.read(running('fishing'), dir, at + 62_000)).now.kind).toBe('Training');
        expect(asked).toBe(2);
        // the bot restarted on the same plan file, perhaps changed
        const id = newestPlan(dir).split('/').at(-1)!;
        cpSync(join(dir, id), join(dir, id.replace('T07-30', 'T07-50')));
        await reader.read(running('fishing'), dir, at + 63_000);
        expect(asked).toBe(3);
    });

    test('a word on another run is not shown, and a lost connection says so', () => {
        expect(isOf({ runId: 'a' }, 'a')).toBe(true);
        expect(isOf({ runId: 'a' }, 'b')).toBe(false);
        expect(isOf({ runId: 'a' }, null)).toBe(false);
        expect(isOf(null, 'a')).toBe(false);
        expect(labelOf({ state: 'playing', quiet: null }, true)).toEqual(['playing', 'Right now']);
        expect(labelOf({ state: 'playing', quiet: null }, false)).toEqual(['quiet', 'Connection lost']);
    });
});

describe('the other kinds of work', () => {
    test('gathering: the level to reach, how many more, when it banks', async () => {
        const { now } = await nowOf('fishing');
        expect(now).toMatchObject({
            title: 'Fishing to 99',
            kind: 'Training',
            doing: 'Fishing with a harpoon in Catherby',
            count: { unit: 'Fishing level', done: 87, total: 99, leftText: 'about 246 fish to go' },
            next: 'Stops when the pack is full, 7 slots to go',
            ends: 'Ends at Fishing 99 and Cooking 99',
        });
        expect(fact(now, 'In this step')).toBe('15 fish caught');
    });

    test('making: what was made and the materials left', async () => {
        const { now } = await nowOf('glass');
        expect(now.doing).toBe('Making glass from seaweed and sand');
        expect(fact(now, 'In this step')).toBe('48 pieces made');
        expect(fact(now, 'Materials left')).toBe('8 Seaweed');
        // it gathers more itself: no word of a bank
        expect(now.next).toBeNull();
    });

    test('a quest: which step of how many', async () => {
        const { now } = await nowOf('quest');
        expect(now).toMatchObject({
            title: 'Holy Grail',
            kind: 'Quest',
            count: { unit: 'steps', done: 22, total: 38 },
            ends: 'Ends when Holy Grail is done',
        });
    });

    test('a shop wait: what is still to buy and until when it stands there', async () => {
        const { now } = await nowOf('shopwait');
        expect(now).toMatchObject({
            doing: 'Waiting at the shop for more Vial of water',
            next: 'Goes on without it',
            alarms: ['Sold out: Vial of water'],
        });
        expect(fact(now, 'Vial of water')).toBe('24 still to buy');
        // said at 1798057127326: 200 ticks of 390 ms
        expect(now.nextAt).toBe(1798057127326 + 200 * 390);
    });

    test('a plain leg: one line, nothing made up', async () => {
        const { now } = await nowOf('errand', false);
        expect(now).toMatchObject({
            title: 'Gnome errands',
            doing: 'Talking to Parroty Pete in East Ardougne',
            count: null,
            ends: null,
        });
        expect(now.facts.map(f => f.label)).toEqual(['Hitpoints', 'Food left', 'Free slots']);
    });
});

const step = (t: number, name: string) => ({ t, type: 'step', step: name });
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
    test('a wait for a shelf, logged out, until the run goes on', () => {
        const wait =
            '2026-12-23T20:20:52.799Z waiting 8 minutes for a shelf (herblore-to-slayer: sold out: 24 Vial of water at Aemad, 9 Eye of newt at Jatix; wait 1 of 6 logged out)\n';
        const w = shelfWait(`2026-12-23T20:20:00.000Z route started\n${wait}`)!;
        expect(w.till).toBe(Date.parse('2026-12-23T20:28:52.799Z'));
        expect(waitingNow(w)).toMatchObject({
            title: 'Waiting for a shop',
            kind: 'herblore to slayer',
            facts: [
                { label: 'Vial of water at Aemad', value: '24 still to buy' },
                { label: 'Eye of newt at Jatix', value: '9 still to buy' },
            ],
            nextAt: w.till,
            ends: 'Try 1 of 6',
        });
        expect(shelfWait(`${wait}2026-12-23T20:28:53.000Z route started\n`)).toBeNull();
        expect(shelfWait('')).toBeNull();
    });

    test('the walk of a fight, and none of the fight', () => {
        const steps = [step(0, 'return-to-area'), step(4000, 'fight'), step(8000, 'return-to-area')];
        expect(walkedTicks(steps, 400, 10_000)).toBe(15);
        expect(walkedTicks([...steps, { t: 8400, type: 'result' }], 400, 10_000)).toBe(11);
    });

    test('the task of the runs before, and none after it was done', () => {
        const dir = join(RUNS, 'restarted');
        const id = readdirSync(dir)
            .sort()
            .findLast(f => f.includes('-plan-'))!
            .replace('.ndjson', '');
        expect(taskBefore(dir, id)).toEqual({ key: 'aberrant specters', count: 80, by: 'Chaeldar' });
        expect(taskBefore(dir, '2020')).toBeNull();
    });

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

    test('a place is its town, never the bank in it', () => {
        expect(placeAt(3512, 3480)).toBe('Canifis');
        expect(placeAt(1, 1)).toBeNull();
    });
});
