// The "right now" panel's side of the disk: gathers what a run has written (its plan log, the phase's log and recording, the leg's
// goal, the supervisor's waits) into what lib/now describes. Read-only.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { FOODS } from '../../lib/food';
import QUEST_STEPS from '../../lib/now/quest-steps.json';
import { describeNow } from '../../lib/now/describe';
import type { PlanAbout } from '../../lib/now/goals';
import {
    type Now,
    type NowEvent,
    type NowInput,
    type NowPhase,
    obj,
    type Seen,
    str,
    type TaskBefore,
} from '../../lib/now/now';
import { PLAN_LOG } from '../../lib/run-logs';
import { BASE_TICK_MS } from '../../lib/tick-rate';
import { errMessage } from '../../lib/util';
import { AREAS } from '../../../wiki/world/areas';
import { areaResolver } from '../../../wiki/world/area-resolve';
import { openRun, type Run } from './model';
import { Recording } from './recording';
import { splits } from './splits';
import type { SplitsLogs } from './splits-logs';
import { Tail } from './store';

export interface NowReply {
    /** Seconds since the run was last heard of, where that is too long for "right now"; else null. */
    quiet: number | null;
    /** playing: by the logs. waiting: logged out until `now.nextAt`. stopped: nothing plays it. */
    state: 'playing' | 'waiting' | 'stopped' | 'unread';
    now: Now;
}

/** How often the leg's ticks are counted: that reads every plan log. */
const LEG_TICKS_MS = 5000;
/** How long what could not be read is left alone: each try is a process of its own. */
const RETRY_MS = 60_000;
/** A run that plays and has written nothing for so long is not shown as what happens now. */
const QUIET_MS = 15_000;
/** The plan logs before this one that are looked through for the Slayer task's size. */
const LOOK_BACK = 40;

const areasAt = areaResolver(AREAS);
const areaNames = new Map(AREAS.map(a => [a.id, a.name]));
/** The smallest named place at a tile, a bank's town and not the bank. */
export function placeAt(x: number, z: number): string | null {
    const path = areasAt({ x, z, level: 0 }).map(id => areaNames.get(id) ?? id);
    return path.findLast(name => !/ bank$/i.test(name)) ?? null;
}

const recordOf = (x: unknown): Record<string, number> | null => obj(x) as Record<string, number> | null;

/** Reads what a leg says of itself, in a process of its own (plan-about.ts). */
export type ReadAbout = (root: string, leg: string, file: string, reads: unknown) => Promise<PlanAbout>;
export const readAbout: ReadAbout = async (root, leg, file, reads) => {
    const proc = Bun.spawn(
        ['bun', join(import.meta.dir, 'plan-about.ts'), root, leg, file, JSON.stringify(reads ?? {})],
        { cwd: root, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 },
    );
    const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) throw new Error(err.trim().split('\n').at(-1) || `plan-about.ts ended with ${code}`);
    return JSON.parse(out) as PlanAbout;
};

interface Following {
    runId: string;
    tail: Tail;
    events: NowEvent[];
    phase: { runId: string; tail: Tail; events: NowEvent[]; recording: Recording } | null;
    /** The phase's before that: its end is written as it closes, and it stands until the new one has a state. */
    before: { runId: string; recording: Recording } | null;
    taskBefore: TaskBefore | null;
    /** NowInput.walked: of the finished fights, each worked out once. */
    walked: Record<string, number>;
    /** The fight of `walked` still being played. */
    open: string | null;
}

/** The ticks a combat run spent on the walk to its spot, up to `now` (the time of its last step's end). */
export function walkedTicks(events: readonly NowEvent[], tickMs: number, now: number): number {
    let ms = 0;
    let since: number | null = null;
    for (const e of events) {
        if (e.type !== 'step' && e.type !== 'result') continue;
        if (since !== null) ms += e.t - since;
        since = e.step === 'return-to-area' ? e.t : null;
    }
    if (since !== null) ms += Math.max(0, now - since);
    return Math.round(ms / tickMs);
}

/** The wait for a shelf the supervisor's log ends in, or null. */
export function shelfWait(text: string): { till: number; leg: string; what: string; tries: string } | null {
    const lines = text.trimEnd().split('\n');
    const at = lines.findLastIndex(l => l.includes(' for a shelf ('));
    if (at < 0 || lines.slice(at + 1).some(l => /route started|client connected/.test(l))) return null;
    const m = /^(\S+) waiting (\d+) minutes? for a shelf \(([^:]+): sold out: (.*?)(?:; wait (.*?))?\)$/.exec(
        lines[at]!,
    );
    if (!m) return null;
    return { till: Date.parse(m[1]!) + Number(m[2]) * 60_000, leg: m[3]!, what: m[4]!, tries: m[5] ?? '' };
}

/** What the panel says of a run that could not be read even once. */
const UNREAD: NowReply = {
    state: 'unread',
    quiet: null,
    now: {
        title: 'No word of the bot',
        kind: '',
        doing: "The page can't read this run just now. It keeps trying.",
        count: null,
        pace: null,
        facts: [],
        next: null,
        nextAt: null,
        ends: null,
        alarms: [],
    },
};

/** What the panel shows while the bot is logged out for a shelf. */
export function waitingNow(w: NonNullable<ReturnType<typeof shelfWait>>): Now {
    return {
        title: 'Waiting for a shop',
        kind: w.leg.replace(/-/g, ' '),
        doing: 'Sold out: logged out until the shelf fills up, so no play time runs',
        count: null,
        pace: null,
        facts: w.what.split(', ').map(lack => {
            const m = /^(\d+) (.+) at (.+)$/.exec(lack);
            return m
                ? { label: `${m[2]} at ${m[3]}`, value: `${m[1]} still to buy` }
                : { label: 'Still to buy', value: lack };
        }),
        next: 'Tries again',
        nextAt: w.till,
        ends: w.tries ? `Try ${w.tries.replace(' logged out', '')}` : null,
        alarms: [],
    };
}

export class NowReader {
    private following: Following | null = null;
    private seen: { of: string; seen: Seen } | null = null;
    /** Of the run read last; `failedAt` when it could not be read. */
    private aboutRead: { key: string; about: PlanAbout | null; failedAt: number | null } | null = null;
    /** The last reply that could be worked out, and the newest writing of the run it is of. */
    private last: { runId: string; reply: NowReply; heardAt: number } | null = null;
    private lastError = '';
    private legTicks: { at: number; leg: string; value: NowInput['legTicks'] } | null = null;

    constructor(
        private readonly splitsLogs: SplitsLogs,
        private readonly about: ReadAbout = readAbout,
        private readonly questSteps: Readonly<Record<string, readonly string[]>> = QUEST_STEPS,
    ) {}

    /** Never rejects: a run that can't be read just now is shown as last seen, and says since when. */
    async read(run: Run, dir: string, now = Date.now()): Promise<NowReply> {
        try {
            const reply = await this.reply(run, dir, now);
            this.lastError = '';
            const heardAt = this.heardAt(run, dir);
            this.last = { runId: run.runId, reply, heardAt };
            const quiet = reply.state === 'playing' && now - heardAt >= QUIET_MS;
            return quiet ? { ...reply, quiet: Math.floor((now - heardAt) / 1000) } : reply;
        } catch (e) {
            const msg = errMessage(e);
            if (msg !== this.lastError) console.error(`plan-view: right now, ${run.runId}: ${msg}`);
            this.lastError = msg;
            if (this.last?.runId !== run.runId) return UNREAD;
            return { ...this.last.reply, quiet: Math.max(0, Math.floor((now - this.last.heardAt) / 1000)) };
        }
    }

    private async reply(run: Run, dir: string, now: number): Promise<NowReply> {
        const wait = run.state === 'running' ? null : await this.wait(dir);
        if (wait && wait.till > now - 60_000) return { state: 'waiting', quiet: null, now: waitingNow(wait) };
        const input = await this.input(run, dir, now);
        const said = describeNow(input);
        if (run.state === 'running') return { state: 'playing', quiet: null, now: said };
        const stopped = { ...said, doing: 'Nothing plays the bot now', next: null, nextAt: null };
        return { state: 'stopped', quiet: null, now: stopped };
    }

    /** The newest writing of the run: a recording grows every few seconds while the bot is in the world. */
    private heardAt(run: Run, dir: string): number {
        const ids = [this.following?.phase?.runId, this.following?.before?.runId].filter(id => id !== undefined);
        const files = [`${run.runId}.ndjson`, ...ids.map(id => `${id}.ticks.ndjson.gz`)];
        return Math.max(
            run.startedAt,
            ...files.map(f => statSync(join(dir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0),
        );
    }

    private async wait(dir: string): Promise<ReturnType<typeof shelfWait>> {
        const file = Bun.file(join(dir, 'supervise.log'));
        return (await file.exists()) ? shelfWait(await file.text()) : null;
    }

    private follow(run: Run, dir: string): Following {
        if (this.following?.runId !== run.runId)
            this.following = {
                runId: run.runId,
                tail: new Tail(join(dir, `${run.runId}.ndjson`)),
                events: [],
                phase: null,
                before: null,
                taskBefore: run.kind === 'plan' ? taskBefore(dir, run.runId) : null,
                walked: {},
                open: null,
            };
        const f = this.following;
        f.events.push(...f.tail.read());
        // Of a plan the open phase, or the last one until the next has its log; a task run is its own.
        const runId = run.kind === 'task' ? run.runId : ((openRun(run) ?? run.runs.at(-1))?.runId ?? null);
        if (runId && f.phase?.runId !== runId) {
            f.before = f.phase;
            f.phase = {
                runId,
                tail: new Tail(join(dir, `${runId}.ndjson`)),
                events: [],
                recording: new Recording(join(dir, `${runId}.ticks.ndjson.gz`)),
            };
        }
        if (f.phase) {
            f.phase.events.push(...f.phase.tail.read());
            const seen = f.phase.recording.read();
            if (seen) {
                this.seen = { of: f.phase.runId, seen };
                f.before = null;
            } else if (f.before) {
                const last = f.before.recording.read();
                if (last) this.seen = { of: f.before.runId, seen: last };
            }
        }
        return f;
    }

    private async input(run: Run, dir: string, now: number): Promise<NowInput> {
        const f = this.follow(run, dir);
        const source = f.events.find(e => e.type === 'source');
        const leg = str(obj(source?.route)?.leg);
        const entry = run.kind === 'task' ? run.runs[0] : (openRun(run) ?? run.runs.at(-1));
        const task = run.phases.find(p => p.phase === entry?.phase)?.task ?? entry?.phase ?? '';
        const start = f.phase?.events.find(e => e.type === 'start');
        const phaseStart = f.events.findLast(e => e.type === 'phase-start');
        const phase: NowPhase | null = entry
            ? {
                  name: entry.phase,
                  runId: f.phase?.runId ?? null,
                  open: entry.endedAt === null,
                  task,
                  params: obj(start?.params) ?? {},
                  events: f.phase?.events ?? [],
                  startTick: typeof phaseStart?.tick === 'number' ? phaseStart.tick : null,
                  startedAt: entry.startedAt,
              }
            : null;
        const tickMs = run.tickMs ?? BASE_TICK_MS;
        if (run.name.startsWith('slayer-')) this.walks(f, dir, tickMs, now);
        const selected = f.events.findLast(e => e.type === 'select');
        return {
            plan: run.name,
            leg,
            events: f.events,
            phase,
            seen: this.seen?.seen ?? null,
            seenOf: this.seen?.of ?? null,
            bank: recordOf(f.events.findLast(e => e.type === 'select' && obj(e.bank))?.bank),
            foods: FOODS,
            about: selected
                ? this.aboutOf(run.runId, dir, leg ?? '', str(source?.file) ?? '', selected.planReads, now)
                : null,
            taskBefore: f.taskBefore,
            legTicks: leg ? await this.ticksOf(run.bot, dir, leg.split('/')[0]!, now) : null,
            questSteps: this.questSteps[run.name] ?? null,
            tickMs,
            walked: f.walked,
            placeAt,
        };
    }

    /** Works out the walks of the plan's fights: a finished one once, the one being played each time. */
    private walks(f: Following, dir: string, tickMs: number, now: number): void {
        for (const e of f.events) {
            const id = str(e.runId);
            if (e.type !== 'phase-end' || !id?.endsWith('-combat') || (id in f.walked && id !== f.open)) continue;
            f.walked[id] = walkedTicks(new Tail(join(dir, `${id}.ndjson`)).read(), tickMs, 0);
            if (id === f.open) f.open = null;
        }
        const open = f.phase;
        if (!open?.runId.endsWith('-combat') || (open.runId in f.walked && f.open !== open.runId)) return;
        f.open = open.runId;
        f.walked[open.runId] = walkedTicks(open.events, tickMs, now);
    }

    /**
     * What the leg says of itself; null until the process that reads it has answered. Read again for every run, as a restarted bot may
     * play changed code, and a while after it could not be read.
     */
    private aboutOf(
        runId: string,
        dir: string,
        leg: string,
        file: string,
        reads: unknown,
        now: number,
    ): PlanAbout | null {
        const key = `${runId} ${leg} ${file}`;
        const hit = this.aboutRead;
        if (hit?.key === key && (hit.failedAt === null || now - hit.failedAt < RETRY_MS)) return hit.about;
        const entry: NonNullable<typeof hit> = { key, about: null, failedAt: null };
        this.aboutRead = entry;
        const own = /\/conductor\/runs\/[^/]+$/.test(dir) ? join(dir, '../../..') : REPO_ROOT;
        // a copy of a run kept elsewhere is of no checkout, or its checkout is gone: this one's plan of that name
        const root = existsSync(join(own, 'conductor/routes/ironman.ts')) ? own : REPO_ROOT;
        const plan = !file || file.startsWith(join(root, '/')) ? file : join(root, 'conductor/plans', basename(file));
        this.about(root, leg, plan, reads).then(
            about => {
                entry.about = about;
            },
            (e: unknown) => {
                entry.failedAt = now;
                console.error(`plan-view: what ${leg || basename(file)} is for: ${errMessage(e)}`);
            },
        );
        return null;
    }

    private async ticksOf(bot: string, dir: string, leg: string, now: number): Promise<NowInput['legTicks']> {
        const hit = this.legTicks;
        if (hit && hit.leg === leg && now - hit.at < LEG_TICKS_MS) return hit.value;
        let value: NowInput['legTicks'] = null;
        let at = now;
        try {
            const reply = await this.splitsLogs.read(bot, dir, now);
            const row = (reply && splits(reply))?.parts.flatMap(p => p.rows).find(r => r.leg === leg);
            if (row) value = { ticks: row.ticks, best: row.best };
        } catch (e) {
            // The panel does without them until they are asked for again.
            at = now + RETRY_MS - LEG_TICKS_MS;
            console.error(`plan-view: the ticks of ${leg}: ${errMessage(e)}`);
        }
        this.legTicks = { at, leg, value };
        return value;
    }
}

/** The Slayer task the runs before `runId` left unfinished, with the count its master gave. */
export function taskBefore(dir: string, runId: string): TaskBefore | null {
    const before = readdirSync(dir)
        .flatMap(f => PLAN_LOG.exec(f)?.[1] ?? [])
        .filter(id => id < runId && id.includes('slayer'))
        .sort()
        .slice(-LOOK_BACK);
    for (const id of before.toReversed()) {
        const events = new Tail(join(dir, `${id}.ndjson`)).read();
        const said = events.findLast(e => e.type === 'slayer');
        if (!said) continue;
        const task = obj(said.task);
        if (!task) return null;
        const count = typeof task.count === 'number' ? task.count : 0;
        // the gem's word only: the run before that one knew
        if (count === 0) continue;
        const given = events.findLast(e => e.type === 'phase-end' && /(\w+) assigned: kill/.test(str(e.reason) ?? ''));
        return {
            key: String(task.key),
            count,
            by: /(\w+) assigned: kill/.exec(str(given?.reason) ?? '')?.[1] ?? null,
        };
    }
    return null;
}
