// What the page shows and how that changes: the bot, its newest run as the stream tells it, the run and phase run looked at.
// The panels read it and ask for a change through its functions; an import cannot be assigned to, so only this file writes it.
import { getJson, q } from './api';
import { applyPhaseEvent, applyRunEvent, type BotSnapshot, type PhaseLog, type PhaseRunEntry, type Run } from './model';
import { clearNow, takeNow } from './now-panel';
import type { LiveEvents, RunReply, SessionsReply } from './server';
import { showSplits } from './splits-panel';

export let bot: string | null = null;
export let follow = true;
let es: EventSource | null = null;
export let connected = false;
export let sessions: SessionsReply | null = null;
/** The bot's newest run, kept current by the stream. */
export let live: RunReply | null = null;
/** The newest run's open (or last) phase log, kept current by the stream; a task run's own log. */
let livePhase: PhaseLog | null = null;
/** What the main panel shows: `live` when following. */
export let viewing: RunReply | null = null;
/** A phase run picked on the timeline or table; null shows the open (or last) one. */
export let picked: number | null = null;
/** Phase logs fetched for runs not followed live, by runId. */
const phaseLogs = new Map<string, { log: PhaseLog | null; at: number; loading: boolean }>();
export let botSnap: BotSnapshot | null = null;
/** Which phase's source line is highlighted. */
export let sourcePhase: string | null = null;

let draw = () => {};
let pending = false;
/** Draws the page once, at the next frame. */
export function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
        pending = false;
        draw();
    });
}
export const drawWith = (render: () => void) => {
    draw = render;
};

export function readHash(): { bot?: string; run?: string } {
    const p = new URLSearchParams(location.hash.slice(1));
    return { bot: p.get('bot') ?? undefined, run: p.get('run') ?? undefined };
}
export function writeHash() {
    const p: Record<string, string> = {};
    if (bot) p.bot = bot;
    if (!follow && viewing) p.run = viewing.run.runId;
    history.replaceState(null, '', `#${q(p)}`);
}

export function connect(name: string) {
    showSplits(name);
    clearNow();
    es?.close();
    connected = false;
    live = null;
    livePhase = null;
    sessions = null;
    botSnap = null;
    phaseLogs.clear();
    const src = new EventSource(`/api/live?${q({ bot: name })}`);
    es = src;
    const on = <K extends keyof LiveEvents>(event: K, fn: (d: LiveEvents[K]) => void) =>
        src.addEventListener(event, ev => {
            if (es !== src) return;
            fn(JSON.parse((ev as MessageEvent<string>).data) as LiveEvents[K]);
            schedule();
        });
    src.addEventListener('open', () => {
        connected = true;
        schedule();
    });
    src.addEventListener('error', () => {
        connected = false;
        schedule();
    });
    on('runs', d => {
        sessions = d;
    });
    on('run', d => {
        live = d;
        livePhase = null;
        // A page reloaded on the live run's link holds a fetched copy: take the live one instead.
        if (follow || viewing?.run.runId === d.run.runId) show(d);
    });
    on('run-events', d => {
        if (live?.run.runId !== d.runId) return;
        for (const e of d.events) applyRunEvent(live.run, e);
    });
    on('run-state', d => {
        if (live?.run.runId === d.runId) live.run.state = d.state;
    });
    on('phase', d => {
        livePhase = d;
        // Logs without phase-start name the open run only through this.
        if (live) live.openPhase = d.runId;
    });
    on('phase-events', d => {
        if (livePhase?.runId !== d.runId) return;
        for (const e of d.events) applyPhaseEvent(livePhase, e);
    });
    on('bot', d => {
        botSnap = d;
    });
    on('now', takeNow);
}

function show(reply: RunReply) {
    if (viewing?.run.runId !== reply.run.runId) {
        picked = null;
        sourcePhase = null;
    }
    viewing = reply;
    writeHash();
}

export async function pickListed(runId: string) {
    if (!bot) return;
    follow = runId === live?.run.runId && follow;
    if (live?.run.runId === runId) show(live);
    else {
        try {
            show(await getJson<RunReply>(`/api/run?${q({ bot, runId })}`));
        } catch (e) {
            console.error(e);
        }
    }
    schedule();
}

export function setFollow(on: boolean) {
    follow = on;
    if (on && live) show(live);
    writeHash();
    schedule();
}

export function pickRun(index: number | null) {
    picked = index;
    const r = index === null ? null : viewing?.run.runs[index];
    if (r) sourcePhase = r.phase;
    schedule();
}

/** How often a run that has not ended, and is not followed live, is read again. */
const REREAD_MS = 2000;

/** The phase run the panel shows: the one picked, else the latest. */
export const shownEntry = (run: Run): PhaseRunEntry | undefined =>
    picked !== null ? run.runs[picked] : run.runs.at(-1);

/** Where a phase run's log comes from: the live stream when it is that run's, else its runId to fetch. */
function logSource(entry: PhaseRunEntry, run: Run): { live: PhaseLog } | { runId: string } | null {
    const runId = entry.runId ?? (entry.endedAt === null && viewing?.run === run ? viewing.openPhase : null);
    const isLive = viewing === live && entry.index === run.runs.length - 1;
    if (isLive && livePhase && (!runId || runId === livePhase.runId)) return { live: livePhase };
    return runId ? { runId } : null;
}

/** The shown run's log, as far as it is known; reads only. */
export function phaseLogFor(entry: PhaseRunEntry, run: Run): PhaseLog | null {
    const src = logSource(entry, run);
    if (!src) return null;
    return 'live' in src ? src.live : (phaseLogs.get(src.runId)?.log ?? null);
}

/** Fetches the shown run's log when it isn't live and isn't cached (an ended run's log never changes). */
export function ensurePhaseLog() {
    const run = viewing?.run;
    const entry = run && shownEntry(run);
    const src = entry && logSource(entry, run);
    if (!src || 'live' in src || !bot) return;
    const { runId } = src;
    const hit = phaseLogs.get(runId);
    if (hit && (hit.loading || hit.log?.result || Date.now() - hit.at < REREAD_MS)) return;
    const slot = { log: hit?.log ?? null, at: Date.now(), loading: true };
    phaseLogs.set(runId, slot);
    void getJson<PhaseLog>(`/api/phase?${q({ bot, runId })}`)
        .then(log => {
            slot.log = log;
        })
        .catch((e: unknown) => {
            console.error(e);
        })
        .finally(() => {
            slot.loading = false;
            slot.at = Date.now();
            schedule();
        });
}

export function pointAt(phase: string) {
    sourcePhase = phase;
    schedule();
}

/** Shows another bot, from its newest run on. */
export function setBot(name: string) {
    bot = name;
    follow = true;
    viewing = null;
}
/** Shows the bot the page opens on, and the past run its link names. */
export async function openOn(name: string, runId?: string) {
    bot = name;
    if (!runId) return;
    follow = false;
    try {
        show(await getJson<RunReply>(`/api/run?${q({ bot, runId })}`));
    } catch {
        follow = true;
    }
}
