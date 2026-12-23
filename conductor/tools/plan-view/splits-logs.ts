// The split timer's side of the disk: reads what a bot's runs directory says of its route run (the plan logs, the
// supervisor's logs, the saves taken before each leg) into what splits.ts folds. Read-only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { constants, gunzipSync } from 'node:zlib';
import { REPO_ROOT } from '../../lib/env';
import { parseNdjson, pidAlive, PLAN_LOG } from '../../lib/run-logs';
import { levelForXp } from '../../lib/xp';
import { decodeSave, saveProgress } from '../lib/saves';
import { type LogEvent, stampTime } from './model';
import referenceRuns from './reference-runs.json';
import { countRun, type LegRunEnd, type Mark, type ReferenceRun, type RoutePart, type SplitsInput } from './splits';

/** A route that wrote nothing for this long is taken as gone, whatever its pid says: a phase logs every 30 s. */
const SILENT_MS = 5 * 60_000;
/** What the route adds to the reason of a leg it leaves in a dead end (conductor/lib/route.ts, `passes`). */
const GOES_ON = 'the leg goes on after it';

export interface SplitsReply extends SplitsInput {
    /** Skills at 99 as last recorded, of how many; null when nothing says. */
    maxed: { at99: number; of: number } | null;
}

/** What one plan's log says, kept while the file stays as it is. */
interface PlanFile {
    /** The leg's name, or `<leg>/<prep>`; null for a plan of no leg. */
    leg: string | null;
    ticks: { t: number; tick: number }[];
    /** Played on a fast clock, which stamps events in game time. A log killed early may not say so. */
    fast: boolean;
    end: { status: string; reason: string } | null;
    /** The phase still open at the log's end, whose own log goes on counting. */
    openPhase: string | null;
}

interface PlanEvent extends LogEvent {
    tick?: number;
    runId?: string;
    clock?: unknown;
    status?: string;
    reason?: string;
    route?: { leg?: string };
}

/** Lines worth parsing: a Slayer plan's log holds megabytes of selections. */
const WANTED = /"type":"(source|phase-start|phase-end|tick-rate|result)"/;
const wantedLines = (text: string) =>
    text
        .split('\n')
        .filter(l => WANTED.test(l.slice(0, 80)))
        .join('\n');

function readPlan(text: string): PlanFile {
    const plan: PlanFile = { leg: null, ticks: [], fast: text.includes('"clock":{'), end: null, openPhase: null };
    for (const e of parseNdjson<PlanEvent>(wantedLines(text), x => typeof x.type === 'string')) {
        if (e.type === 'source') plan.leg = e.route?.leg ?? null;
        else if (e.type === 'phase-start') plan.openPhase = e.runId ?? null;
        else if (e.type === 'phase-end') plan.openPhase = null;
        else if (e.type === 'result') plan.end = { status: e.status ?? '', reason: e.reason ?? '' };
        if (typeof e.tick === 'number') plan.ticks.push({ t: e.t, tick: e.tick });
    }
    return plan;
}

/** The last count in a phase's log, for a phase still running or killed before its end was written. */
function lastTick(text: string): { t: number; tick: number } | null {
    const at = text.lastIndexOf('"tick":');
    if (at < 0) return null;
    const line = text.slice(text.lastIndexOf('\n', at) + 1).split('\n', 1)[0]!;
    const t = /"t":(\d+)/.exec(line);
    const tick = /"tick":(\d+)/.exec(line);
    return t && tick ? { t: Number(t[1]), tick: Number(tick[1]) } : null;
}

/** supervise.log: when a client logged in, and when the bot was out of the world. */
export function supervisorMarks(text: string): Mark[] {
    const kinds: [RegExp, 'in' | 'out' | 'gone' | 'stopped'][] = [
        [/^starting a client: /, 'gone'],
        [/^client connected$/, 'in'],
        [/^the bot is out of the world$/, 'out'],
        [/^stopped$/, 'stopped'],
    ];
    return text.split('\n').flatMap((line): Mark[] => {
        const m = /^(\S+Z) (.*)$/.exec(line);
        const kind = m && kinds.find(([re]) => re.test(m[2]!))?.[1];
        return kind ? [{ at: Date.parse(m[1]!), kind }] : [];
    });
}

/** What supervise-route.log adds to the plan logs: legs left in a dead end, and those last found met. */
export function routeLogFacts(text: string): { passed: Set<string>; met: string[] } {
    const passed = new Set<string>();
    let met: string[] = [];
    for (const line of text.split('\n')) {
        const m = /^(LEG|RESULT) (\{.*\})$/.exec(line);
        if (!m) continue;
        let x: { runId?: string; reason?: string; legs?: { leg: string; status: string; reason: string }[] };
        try {
            x = JSON.parse(m[2]!) as typeof x;
        } catch {
            continue;
        }
        if (m[1] === 'LEG' && x.runId && x.reason?.endsWith(GOES_ON)) passed.add(x.runId);
        if (m[1] === 'RESULT' && x.legs)
            met = x.legs.filter(l => l.status === 'skipped' && l.reason === 'until met').map(l => l.leg);
    }
    return { passed, met };
}

/** A save's playtime as a mark: exact where the route took it before a leg, `loose` where someone took it by hand. */
function saveMark(file: string, ticks: number): Mark {
    return { at: stampTime(file) ?? 0, kind: 'save', ticks, loose: !/Z-before-[a-z0-9-]+\.sav$/.test(file) };
}

const readJson = (file: string): Record<string, unknown> | null => {
    try {
        return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
        return null;
    }
};

const isAlive = (pid: unknown) => Number.isInteger(pid) && (pid as number) > 0 && pidAlive(pid as number);

export class SplitsLogs {
    private cache = new Map<string, { key: string; value: unknown }>();
    private routes = new Map<string, { key: string; parts: Promise<RoutePart[]> }>();

    constructor(private listLegs: (root: string) => Promise<RoutePart[]> = routeLegs) {}

    /** `read` of a file, done again only once the file has changed; null for a file that is gone. */
    private cached<T>(file: string, what: string, read: (bytes: Buffer) => T): T | null {
        try {
            const st = statSync(file);
            const key = `${st.mtimeMs}:${st.size}`;
            const slot = `${what} ${file}`;
            const hit = this.cache.get(slot);
            if (hit?.key === key) return hit.value as T;
            const value = read(readFileSync(file));
            this.cache.set(slot, { key, value });
            return value;
        } catch {
            return null;
        }
    }
    private text<T>(file: string, what: string, read: (text: string) => T): T | null {
        return this.cached(file, what, b => read(b.toString('utf8')));
    }

    /** The run in `dir` as splits.ts takes it; null when no plan there was a leg's or none counted ticks. */
    async read(
        bot: string,
        dir: string,
        now = Date.now(),
        references = referenceRuns as unknown as ReferenceRun[],
    ): Promise<SplitsReply | null> {
        const files = readdirSync(dir);
        const planIds = files.flatMap(f => PLAN_LOG.exec(f)?.[1] ?? []).sort();

        const plans = planIds.flatMap(runId => {
            const plan = this.text(join(dir, `${runId}.ndjson`), 'plan', readPlan);
            return plan?.ticks.length ? [{ runId, plan }] : [];
        });
        if (!plans.length) return null;
        const parts = await this.routeParts(dir);
        const legs = new Set(parts.flatMap(p => p.legs));
        const facts = this.text(join(dir, 'supervise-route.log'), 'route', routeLogFacts);
        const realTime = !plans.some(p => p.plan.fast);
        const marks: Mark[] = [];
        const runs: LegRunEnd[] = [];
        let lastAt = 0;
        for (const { runId, plan } of plans) {
            const stamp = stampTime(runId) ?? 0;
            // a plan started by hand names no route: its leg is the one it is called after
            const named = plan.leg ?? runId.slice(runId.indexOf('-plan-') + '-plan-'.length);
            const [leg, prep] = named.split('/') as [string, string?];
            if (plan.leg || legs.has(leg)) {
                marks.push({ at: stamp, kind: 'play', leg });
                const cutOff = !plan.end || plan.end.reason.startsWith('killed by ');
                const status = cutOff ? 'open' : plan.end!.status === 'done' ? 'done' : 'failed';
                const passed = facts?.passed.has(runId);
                const reason = plan.end?.reason ?? null;
                runs.push({ leg, prep: prep !== undefined, status: passed ? 'passed' : status, reason });
            }
            const open = plan.openPhase && this.text(join(dir, `${plan.openPhase}.ndjson`), 'phase', lastTick);
            // a fast clock's times are the game's, ahead of the real ones: its ticks go by the log's own stamp
            for (const { t, tick } of open ? [...plan.ticks, open] : plan.ticks)
                marks.push({ at: realTime ? t : stamp, kind: 'tick', tick });
            lastAt = marks.at(-1)!.at;
        }
        if (!runs.length) return null;

        const saves = join(dir, 'saves');
        for (const f of existsSync(saves) ? readdirSync(saves).filter(x => x.endsWith('.sav')) : []) {
            const ticks = this.cached(join(saves, f), 'save', b => saveProgress(b).playtime);
            if (ticks !== null) marks.push(saveMark(f, ticks));
        }
        marks.push(...(this.text(join(dir, 'supervise.log'), 'supervisor', supervisorMarks) ?? []));
        marks.sort((a, b) => a.at - b.at);

        const status = readJson(join(dir, 'route-status.json'));
        const supervisor = Number(this.text(join(dir, 'supervise.pid'), 'pid', t => t.trim()) ?? NaN);
        const complete = status?.routeEnded === 'complete';
        const alive =
            !complete &&
            (!realTime || now - lastAt < SILENT_MS) &&
            (isAlive(supervisor) || (!status?.routeEnded && isAlive(status?.pid)));

        return {
            bot,
            parts,
            references,
            count: countRun(marks, { now, alive, realTime }),
            runs,
            met: facts?.met ?? [],
            complete,
            maxed: this.maxed(dir, files, saves),
        };
    }

    /** The route's parts and legs in the checkout `dir` is in, else in this one. */
    private routeParts(dir: string): Promise<RoutePart[]> {
        // a copy of a run kept elsewhere is of no checkout
        const own = /\/conductor\/runs\/[^/]+$/.test(dir) ? join(dir, '../../..') : REPO_ROOT;
        const root = existsSync(join(own, 'conductor/routes/ironman.ts')) ? own : REPO_ROOT;
        const routes = join(root, 'conductor/routes');
        const key = String(Math.max(...readdirSync(routes).map(f => statSync(join(routes, f)).mtimeMs)));
        const hit = this.routes.get(root);
        if (hit?.key === key) return hit.parts;
        const parts = this.listLegs(root);
        this.routes.set(root, { key, parts });
        parts.catch(() => this.routes.delete(root));
        return parts;
    }

    /** Skills at 99: the newest recording's first full state and what its run has gained since, or a newer save. */
    private maxed(dir: string, files: string[], saves: string): SplitsReply['maxed'] {
        const save = existsSync(saves)
            ? readdirSync(saves)
                  .filter(f => f.endsWith('.sav'))
                  .sort()
                  .at(-1)
            : undefined;
        const recordings = files.filter(f => f.endsWith('.ticks.ndjson.gz')).sort();
        for (const f of recordings.toReversed().slice(0, 5)) {
            if (save && save > f) break;
            const start = this.cached(join(dir, f), 'skills', firstSkills);
            if (!start) continue;
            const log = join(dir, f.replace('.ticks.ndjson.gz', '.ndjson'));
            const gained = this.text(log, 'gained', gainedXp) ?? {};
            const levels = Object.entries(start).map(([skill, xp]) => levelForXp(xp + (gained[skill] ?? 0)));
            return { at99: levels.filter(l => l >= 99).length, of: levels.length };
        }
        if (!save) return null;
        const levels = this.cached(join(saves, save), 'levels', b => Object.values(decodeSave(b).levels));
        return levels && { at99: levels.filter(l => l >= 99).length, of: levels.length };
    }
}

/** Enough of a recording to hold its first state, which names every skill. */
const HEAD_BYTES = 200_000;
/** The client's name for the stat slot between Slayer and Runecraft that the game does not use. */
export const UNUSED_SKILL = /^Stat\d+$/;

/** Each skill's XP at a recording's start. */
function firstSkills(gz: Buffer): Record<string, number> | null {
    const head = gunzipSync(gz.subarray(0, HEAD_BYTES), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
    const list = /"skills":(\[[^\]]*\])/.exec(head)?.[1];
    if (!list) return null;
    const skills = JSON.parse(list) as { name: string; experience: number }[];
    return Object.fromEntries(skills.filter(s => !UNUSED_SKILL.test(s.name)).map(s => [s.name, s.experience]));
}

/** What a task run's log last says it gained: its result's xpGained, else its latest progress ("Agility +573088"). */
export function gainedXp(text: string): Record<string, number> {
    const result = [...text.matchAll(/"xpGained":(\{[^}]*\})/g)].at(-1)?.[1];
    if (result) return JSON.parse(result) as Record<string, number>;
    const progress = [...text.matchAll(/"gained":"([^"]*)"/g)].at(-1)?.[1] ?? '';
    return Object.fromEntries(
        [...progress.matchAll(/([A-Z][a-z]+) \+([\d,]+)/g)].map(m => [m[1]!, Number(m[2]!.replaceAll(',', ''))]),
    );
}

/** The route's parts, listed by a process that ends again (route-legs.ts). */
export async function routeLegs(root: string): Promise<RoutePart[]> {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'route-legs.ts'), root], { stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
    ]);
    if (code !== 0) throw new Error(`route-legs.ts ended with ${code}: ${err.slice(0, 500)}`);
    return JSON.parse(out) as RoutePart[];
}
