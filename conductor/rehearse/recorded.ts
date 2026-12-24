// Recorded runs of a plan (conductor/runs, any checkout), read for two things: the accounts they started from, and
// whether each phase run came to something the model allows. A model verdict on a plan is worth what this check says.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { readStage } from '../../wiki/world/quest-facts/match';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { EmptyRecordingError, readRecording, recordingFile, StateDecoder } from '../core/drivers/recording';
import { loadTask } from '../lib/catalog';
import { type Intent, isIntent, pattern } from '../lib/intents';
import { journalMemory } from '../lib/journal-memory';
import { configName } from '../lib/packs';
import { seededRng } from '../lib/plan-literals';
import { type QuestProgress, questProgress } from '../lib/quests';
import type { TaskDef } from '../lib/task';
import { botRunDirs } from '../tools/lib/history';
import { type At, isFood, near, objName } from './data';
import { Game, type Learned, type Shape } from './game';

type Bag = Record<string, number>;
export interface Snap extends Shape {
    held: Bag;
    worn: string[];
    tab: QuestProgress | null;
    /** All experience together. */
    xpSum: number;
    xp: Record<string, number>;
    tick: number;
    /** A dialog is open, and it is a question. */
    talks: boolean;
    asks: boolean;
}
export interface RecordedPhase {
    run: string;
    phase: string;
    task: string;
    params: Record<string, unknown>;
    status: string;
    reason: string;
    start: Snap;
    /** The last state recorded and, as an effect can show a tick later, the first of the plan's next phase run. */
    ends: Snap[];
    /** Nothing or the same phase again came next: this run may have ended before there was anything to see. */
    unsettled: boolean;
    /** Npcs in view at the start that a script raises. */
    raised: string[];
    /** The stages the quest could be at, by the journal the run last read before; absent while it had read none. */
    stages?: readonly number[];
}

const bag = (items: readonly { id: number; count: number }[]): Bag => {
    const out: Bag = {};
    for (const i of items) {
        const o = configName('obj', i.id);
        if (o) out[o] = (out[o] ?? 0) + i.count;
    }
    return out;
};
const snap = (s: BotWorldState, quest: string, name: string): Snap => ({
    name,
    at: { x: s.player!.worldX, z: s.player!.worldZ, level: s.player!.level },
    hp: s.player!.hp,
    levels: Object.fromEntries(s.skills.map(k => [k.name, k.baseLevel])),
    held: bag(s.inventory),
    worn: Object.keys(bag(s.equipment)),
    said: s.recentDialogs.flatMap(d => d.text),
    tab: questProgress(s, quest),
    xpSum: s.skills.reduce((n, k) => n + k.experience, 0),
    xp: Object.fromEntries(s.skills.map(k => [k.name, k.experience])),
    tick: s.tick,
    talks: s.dialog.isOpen,
    asks: s.dialog.isOpen && s.dialog.options.length > 1,
});

/** The runner keeps the plan's kit through every bank visit (lib/plan/kit.ts keepKit); old headers have the plan's own list. */
function withKit(params: Record<string, unknown>, kit: readonly RegExp[], start: Snap): Record<string, unknown> {
    const keep = params.depositAllExcept as string[] | undefined;
    if (!keep) return params;
    const held = Object.keys(start.held).map(objName);
    return { ...params, depositAllExcept: [...keep, ...held.filter(n => kit.some(k => k.test(n)))] };
}

/** A recording, or null for one a live run has only just begun or a clean-up has removed. */
function whole(file: string): ReturnType<typeof readRecording> | null {
    try {
        return readRecording(file);
    } catch (e) {
        if (e instanceof EmptyRecordingError || (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
    }
}

/** A run folder's files; none for one that went away with its worktree while they were being listed. */
function logsIn(dir: string): string[] {
    try {
        return readdirSync(dir);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw e;
    }
}

/** Every phase run of `plan` under `root` whose recording is still there, the oldest run first; `unread` counts those whose params no longer parse. */
export async function recordedPhases(
    root: string,
    plan: string,
    facts: QuestFacts,
): Promise<{ runs: RecordedPhase[]; unread: number }> {
    let unread = 0;
    const tasks = new Map<string, TaskDef>();
    /** The params with today's defaults, as an old header has only what its plan gave; null when they no longer parse. */
    const parsed = async (task: string, params: unknown) => {
        if (!tasks.has(task)) tasks.set(task, await loadTask(task));
        const r = tasks.get(task)!.params.safeParse(params);
        return r.success ? (r.data as Record<string, unknown>) : null;
    };
    const raises = new Set(
        Object.values(facts.steps).flatMap(s =>
            s.npc?.raisedBy && (s.act.k === 'npc' || s.act.k === 'kill') ? [s.act.npc] : [],
        ),
    );
    const out: RecordedPhase[] = [];
    for (const { bot, dir } of botRunDirs(root))
        for (const log of logsIn(dir)
            .filter(f => f.endsWith(`-plan-${plan}.ndjson`))
            .sort()) {
            const events = readFileSync(join(dir, log), 'utf8')
                .split('\n')
                .flatMap(line => {
                    try {
                        return [JSON.parse(line) as Record<string, unknown>];
                    } catch {
                        // The last line of a run that was killed.
                        return [];
                    }
                });
            let bank: Bag | undefined;
            let kit: RegExp[] = [];
            const journal = journalMemory();
            const phases: RecordedPhase[] = [];
            for (const e of events.filter(x => x.type === 'phase-start')) {
                const file = recordingFile(join(dir, `${e.runId}.ndjson`));
                if (!existsSync(file)) continue;
                const read = whole(file);
                if (!read) continue;
                const { header, records } = read;
                const decoder = new StateDecoder();
                let first: BotWorldState | undefined;
                let last: BotWorldState | undefined;
                let firstBank: Bag | undefined;
                const told = journal.text(facts.id);
                for (const r of records) {
                    if (r.k !== 'p') continue;
                    const s = decoder.decode(r.d, r.x);
                    if (!s.player) continue;
                    first ??= s;
                    last = s;
                    journal.observe(s);
                    if (!s.bank.isOpen || !s.bank.items.length) continue;
                    firstBank ??= bag(s.bank.items);
                    bank = bag(s.bank.items);
                }
                if (!first || !last || !first.questTab?.length || !last.questTab?.length) continue;
                const end = events.find(x => x.type === 'phase-end' && x.runId === e.runId);
                // Recordings of before the header held the params, or of a task whose params have changed.
                const params = header.run.params ? await parsed(header.run.task, header.run.params) : null;
                if (!params) {
                    unread++;
                    continue;
                }
                const run = `${bot} ${log.slice(0, 19)}`;
                const stages = told !== undefined && facts.journal ? readStage(facts.journal, told).stages : undefined;
                const start = { ...snap(first, facts.id, run), bank: firstBank ?? bank ?? {} };
                const before = phases.at(-1);
                if (before) {
                    before.ends.push(start);
                    before.unsettled = before.phase === e.phase;
                }
                phases.push({
                    run,
                    phase: String(e.phase),
                    task: header.run.task,
                    params: withKit(params, kit, start),
                    status: String(end?.status ?? 'killed'),
                    reason: String(end?.reason ?? ''),
                    start,
                    ends: [snap(last, facts.id, run)],
                    unsettled: true,
                    raised: first.nearbyNpcs.flatMap(n => configName('npc', n.id) ?? []).filter(n => raises.has(n)),
                    ...(stages?.length && { stages }),
                });
                const fetched = (params as { kit?: { item: string | Intent }[] }).kit;
                if (fetched) kit = fetched.map(k => (isIntent(k.item) ? pattern(k.item) : new RegExp(k.item, 'i')));
            }
            out.push(...phases);
        }
    return { runs: out, unread };
}

const apart = (a: At, b: At) => (a.level === b.level ? near(a, b) : Infinity);
const loose = (o: string) => o === 'coins' || isFood(o);
/** What of a state the model must come to: the pack without food and coins, what is worn, the quest tab. */
const outcome = (s: { held: Bag; worn: readonly string[]; tab: QuestProgress | null }) =>
    JSON.stringify([
        Object.entries(s.held)
            .filter(([o]) => !loose(o))
            .sort(),
        [...s.worn].sort(),
        s.tab,
    ]);

/** `refuted`'s answer for a run that shows nothing to hold the model against. */
export const UNSEEN = 'unseen';
const SEEDS = 12;
const ARRIVED = 16;
/** Why the model cannot come to what a recorded phase run came to, null when it can, UNSEEN when the run shows nothing. Throws NotModelled for a task it lacks. */
export function refuted(r: RecordedPhase, facts: QuestFacts, learned?: Learned): string | null {
    const wants = r.ends.map(e => ({ is: outcome(e), at: e.at }));
    // A run that did not end done, or that was run again, may have ended with nothing yet to see.
    if ((r.status !== 'done' || r.unsettled) && outcome(r.start) === wants[0]!.is) return UNSEEN;
    // The quest is over: what its facts say of the acts no longer holds.
    if (r.start.tab === 'done') return UNSEEN;
    const { complete } = facts;
    const known = Object.values(facts.stages).filter(s => s > 0 && s < complete);
    const stages = r.start.tab === 'none' ? [0] : known;
    const seen = new Set<string>();
    for (const stage of stages)
        for (let seed = 1; seed <= SEEDS; seed++) {
            const g = new Game(facts, { ...r.start, stage }, seededRng(seed), learned);
            for (const npc of r.raised) {
                const kills = Object.values(facts.steps).some(s => s.act.k === 'kill' && s.act.npc === npc);
                g.live.push({ npc, at: { ...g.at }, until: 1000, fights: kills });
            }
            const why = g.run(r.task, r.params);
            // A raised npc a kill phase was after is fought by the phase that raised it, too.
            for (let t = 0; t < 40 && g.foes().length; t++) g.tick();
            const got = { held: Object.fromEntries(g.held), worn: g.worn, tab: questProgress(g.state(1), facts.id) };
            if (
                (why === null || r.status !== 'done') &&
                wants.some(w => w.is === outcome(got) && apart(g.at, w.at) <= ARRIVED)
            )
                return null;
            // The reward of a last step can come a tick after the tab turned, on no recording.
            if (r.unsettled && got.tab === 'done' && r.ends[0]!.tab === 'done') return null;
            seen.add(`${why ?? 'done'}: ${outcome(got)} at ${g.at.x},${g.at.z},${g.at.level}`);
        }
    const { is, at } = wants[0]!;
    return `${r.run} ${r.phase} (${r.status}): from ${r.start.at.x},${r.start.at.z}: ${is} at ${at.x},${at.z},${at.level}; the model: ${[...seen].slice(0, 3).join(' / ')}`;
}
