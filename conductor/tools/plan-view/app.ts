// The plan viewer page: follows a bot's newest run (a plan, or a task run of its own) over /api/live,
// or shows a past one picked from the session list, and the bot in a live 3D world (rs-world). Folds
// the streamed log events with the server's own model functions.
import {
    applyPhaseEvent,
    type HeldItem,
    applyRunEvent,
    type BotSnapshot,
    lastEndTags,
    type PhaseLog,
    openRun,
    type PhaseRunEntry,
    planStats,
    type Run,
    type RunSummary,
    type Selection,
    type SessionGroup,
    xpTotal,
} from './model';
import { conditionReads, type PhaseConditions, phaseConditions, planUntil, sourceLine } from './source';
import type { TaskStatus } from '../../lib/task';
import { xpForLevel } from '../../lib/xp';
// The game's own side-panel sprites, on magenta that loadSprites makes transparent.
import statIcons from '../../../server/content/sprites/staticons.png';
import statIcons2 from '../../../server/content/sprites/staticons2.png';
import sideIcons from '../../../server/content/sprites/sideicons.png';
import wornIcons from '../../../server/content/sprites/wornicons.png';
import type { BotInfo, LiveEvents, RunReply, SessionsReply } from './server';
import { clearNow, renderNow, takeNow } from './now-panel';
import { initSplits, showSplits } from './splits-panel';
import type { WorldInfo } from './world';

// ---- state ----

let bot: string | null = null;
let follow = true;
let es: EventSource | null = null;
let connected = false;
let sessions: SessionsReply | null = null;
/** The bot's newest run, kept current by the stream. */
let live: RunReply | null = null;
/** The newest run's open (or last) phase log, kept current by the stream; a task run's own log. */
let livePhase: PhaseLog | null = null;
/** What the main panel shows: `live` when following. */
let viewing: RunReply | null = null;
/** A phase run picked on the timeline or table; null shows the open (or last) one. */
let picked: number | null = null;
/** Phase logs fetched for runs not followed live, by runId. */
const phaseLogs = new Map<string, { log: PhaseLog | null; at: number; loading: boolean }>();
let botSnap: BotSnapshot | null = null;
/** Which phase's source line is highlighted. */
let sourcePhase: string | null = null;
let sourceKey = '';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---- DOM helpers ----

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, string | number | boolean | EventListener | null | undefined>;

function add(el: Element, children: Child[]) {
    for (const c of children) {
        if (c === null || c === undefined || c === false) continue;
        if (Array.isArray(c)) add(el, c);
        else el.append(c instanceof Node ? c : String(c));
    }
}
function attrs(el: Element, a: Attrs) {
    for (const [k, v] of Object.entries(a)) {
        if (v === null || v === undefined || v === false) continue;
        if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
        else el.setAttribute(k, v === true ? '' : String(v));
    }
}
function h(tag: string, a: Attrs = {}, ...children: Child[]): HTMLElement {
    const el = document.createElement(tag);
    attrs(el, a);
    add(el, children);
    return el;
}
const SVG = 'http://www.w3.org/2000/svg';
function s(tag: string, a: Attrs = {}, ...children: Child[]): SVGElement {
    const el = document.createElementNS(SVG, tag);
    attrs(el, a);
    add(el, children);
    return el;
}

// ---- formatting ----

const pad = (n: number) => String(n).padStart(2, '0');
function clock(t: number): string {
    const d = new Date(t);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function dayClock(t: number): string {
    const d = new Date(t);
    return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function dur(ms: number): string {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    if (m < 60) return `${m}m ${pad(sec % 60)}s`;
    return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
const num = (n: number) => n.toLocaleString();
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const compact = (n: number) => compactFmt.format(n);
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((100 * part) / whole)}%` : '—');
/** XP per hour over `ms`. */
const perHour = (xp: number, ms: number) => (ms > 0 ? (xp * 3_600_000) / ms : 0);
/** An hourly rate, or a dash over no time: a run whose tick length is not known has none (model.ts ratedMs). */
const rateText = (xp: number, ms: number) => (ms > 0 ? compact(perHour(xp, ms)) : '—');
const xpText = (xp: Record<string, number> | undefined) =>
    Object.entries(xp ?? {})
        .map(([k, v]) => `${k} +${num(v)}`)
        .join(', ') || 'none';

/** Item count changes, signed: "Coins -5, Tuna +29". */
const deltaText = (delta: Record<string, number>) =>
    Object.entries(delta)
        .map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${num(v)}`)
        .join(', ') || 'unchanged';

type Status = 'done' | 'failed' | 'stuck' | 'error' | 'running' | 'killed';
const STATUS: Record<Status, { icon: string; label: string; cls: string }> = {
    done: { icon: '✓', label: 'done', cls: 'good' },
    stuck: { icon: '⏸', label: 'stuck', cls: 'warning' },
    failed: { icon: '✕', label: 'failed', cls: 'serious' },
    error: { icon: '⚠', label: 'error', cls: 'critical' },
    running: { icon: '▶', label: 'running', cls: 'run' },
    killed: { icon: '◼', label: 'no result', cls: 'killed' },
};
function badge(st: Status, label?: string): HTMLElement {
    const m = STATUS[st];
    return h(
        'span',
        { class: `st ${m.cls}` },
        h('span', { class: 'ic', 'aria-hidden': 'true' }, m.icon),
        label ?? m.label,
    );
}
const runStatus = (p: { state: Run['state']; status: TaskStatus | null }): Status =>
    p.state === 'running' ? 'running' : p.state === 'killed' ? 'killed' : (p.status ?? 'killed');
const phaseRunStatus = (r: PhaseRunEntry, run: Run): Status =>
    r.status ?? (run.state === 'running' ? 'running' : 'killed');

// ---- data ----

async function getJson<T>(url: string): Promise<T> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
}
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

function readHash(): { bot?: string; run?: string } {
    const p = new URLSearchParams(location.hash.slice(1));
    return { bot: p.get('bot') ?? undefined, run: p.get('run') ?? undefined };
}
function writeHash() {
    const p: Record<string, string> = {};
    if (bot) p.bot = bot;
    if (!follow && viewing) p.run = viewing.run.runId;
    history.replaceState(null, '', `#${q(p)}`);
}

function connect(name: string) {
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

async function pickListed(runId: string) {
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

function setFollow(on: boolean) {
    follow = on;
    if (on && live) show(live);
    writeHash();
    schedule();
}

function pickRun(index: number | null) {
    picked = index;
    const r = index === null ? null : viewing?.run.runs[index];
    if (r) sourcePhase = r.phase;
    schedule();
}

/** How often a run that has not ended, and is not followed live, is read again. */
const REREAD_MS = 2000;

/** The phase run the panel shows: the one picked, else the latest. */
const shownEntry = (run: Run): PhaseRunEntry | undefined => (picked !== null ? run.runs[picked] : run.runs.at(-1));

/** Where a phase run's log comes from: the live stream when it is that run's, else its runId to fetch. */
function logSource(entry: PhaseRunEntry, run: Run): { live: PhaseLog } | { runId: string } | null {
    const runId = entry.runId ?? (entry.endedAt === null && viewing?.run === run ? viewing.openPhase : null);
    const isLive = viewing === live && entry.index === run.runs.length - 1;
    if (isLive && livePhase && (!runId || runId === livePhase.runId)) return { live: livePhase };
    return runId ? { runId } : null;
}

/** The shown run's log, as far as it is known; reads only. */
function phaseLogFor(entry: PhaseRunEntry, run: Run): PhaseLog | null {
    const src = logSource(entry, run);
    if (!src) return null;
    return 'live' in src ? src.live : (phaseLogs.get(src.runId)?.log ?? null);
}

/** Fetches the shown run's log when it isn't live and isn't cached (an ended run's log never changes). */
function ensurePhaseLog() {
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

// ---- rendering ----

let pending = false;
function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
        pending = false;
        render();
    });
}

function render() {
    ensurePhaseLog();
    const follower = $<HTMLButtonElement>('follow');
    follower.setAttribute('aria-pressed', String(follow));
    $('conn').textContent = connected ? '' : 'reconnecting…';
    renderNow(viewing !== null && viewing === live ? viewing.run.runId : null, connected);
    renderSessions();
    renderMain();
    renderBot();
    // Its status reads the bot snapshot; the iframe stays put unless its source changes.
    renderWorld();
}

function renderSessions() {
    const nav = $('sessions');
    const groups = sessions?.sessions ?? [];
    const open = new Set(Array.from(nav.querySelectorAll('details[open]'), d => (d as HTMLElement).dataset.key));
    // Until the first groups render, open the newest; after that, whatever the viewer left open.
    const first = !nav.querySelector('details');
    if (!groups.length) {
        nav.replaceChildren(h('p', { class: 'muted' }, sessions ? 'No runs for this bot.' : 'Loading…'));
        return;
    }
    nav.replaceChildren(
        ...groups.map((g, i) => sessionGroup(g, first ? i === 0 || hasViewing(g) : open.has(g.key) || hasViewing(g))),
    );
}
const hasViewing = (g: SessionGroup) => {
    const runId = viewing?.run.runId;
    return !!runId && g.runs.some(p => p.runId === runId);
};

function sessionGroup(g: SessionGroup, isOpen: boolean): HTMLElement {
    const owner = g.session ? sessions?.owners.find(o => o.session === g.session) : undefined;
    const title = g.session
        ? `Session ${g.session.slice(0, 8)}${owner ? ` · conductor${owner.bot ? ` (${owner.bot})` : ''}` : ''}`
        : `Untagged · ${g.key.slice('untagged:'.length)}`;
    const sub = `${dayClock(g.firstAt)} – ${clock(g.lastAt)} · ${g.runs.length} run${g.runs.length === 1 ? '' : 's'}`;
    return h(
        'details',
        { class: 'session', 'data-key': g.key, open: isOpen },
        h(
            'summary',
            { title: owner?.goal ?? g.session ?? 'Plan logs from before runs were stamped with their session' },
            h('span', { class: 'title' }, title),
            h('span', { class: 'sub' }, sub),
            owner?.goal ? h('span', { class: 'sub' }, owner.goal) : null,
        ),
        g.runs.map(runItem),
    );
}

function runItem(p: RunSummary): HTMLElement {
    const st = runStatus(p);
    const m = STATUS[st];
    const current = viewing?.run.runId === p.runId;
    return h(
        'button',
        {
            class: 'plan-item',
            type: 'button',
            'aria-current': current ? 'true' : null,
            title: p.reason ?? m.label,
            onclick: () => void pickListed(p.runId),
        },
        h('span', { class: `st ${m.cls}`, 'aria-label': m.label }, h('span', { class: 'ic' }, m.icon)),
        h(
            'span',
            { class: 'name' },
            p.kind === 'task' ? h('span', { class: 'kind' }, 'task') : null,
            p.name,
            p.runId === live?.run.runId && follow ? h('span', { class: 'muted' }, ' · live') : null,
        ),
        h('span', { class: 'when' }, clock(p.startedAt), ' · ', dur((p.endedAt ?? Date.now()) - p.startedAt)),
    );
}

function renderMain() {
    const main = $('main');
    const scroll = main.querySelector('.source')?.scrollTop ?? null;
    const linesScroll = main.querySelector('.lines');
    const stick = linesScroll ? linesScroll.scrollTop + linesScroll.clientHeight >= linesScroll.scrollHeight - 4 : true;
    if (!viewing) {
        main.replaceChildren(h('p', { class: 'empty' }, bot ? 'No runs for this bot yet.' : 'No bots with run logs.'));
        return;
    }
    const run = viewing.run;
    // A task run of its own is one phase run: no timeline, phases or source to show.
    main.replaceChildren(
        ...(run.kind === 'plan'
            ? [runHeader(viewing), timeline(run), phaseTable(viewing), phasePanel(run), sourcePanel(viewing)]
            : [runHeader(viewing), phasePanel(run)]),
    );
    const src = main.querySelector('.source');
    const key = `${run.runId}:${sourcePhase}`;
    if (src && scroll !== null && sourceKey === key) src.scrollTop = scroll;
    else if (src) {
        main.querySelector('.source .hl')?.scrollIntoView({ block: 'center' });
        sourceKey = key;
    }
    const lines = main.querySelector('.lines');
    if (lines && stick) lines.scrollTop = lines.scrollHeight;
}

function runHeader(reply: RunReply): HTMLElement {
    const { run } = reply;
    const until = run.kind === 'plan' ? conditionsOf(reply).until : null;
    // What the plan's until read at the latest choice: how far it is from its end.
    const untilReads = Object.entries(run.selections.at(-1)?.planReads ?? {});
    const st = runStatus({ state: run.state, status: run.result?.status ?? null });
    const end = run.endedAt ?? Date.now();
    const r = run.result;
    const stops = run.stops
        .map(x => {
            const minutes =
                typeof x === 'object' && x !== null && 'kind' in x && x.kind === 'minutes' && 'minutes' in x;
            const ticks = typeof x === 'object' && x !== null && 'kind' in x && x.kind === 'ticks' && 'ticks' in x;
            return minutes ? `${x.minutes} min` : ticks ? `${x.ticks} ticks` : JSON.stringify(x);
        })
        .join(', ');
    return h(
        'section',
        { class: 'card' },
        h(
            'div',
            { class: 'plan-head' },
            run.kind === 'task' ? h('span', { class: 'kind' }, 'task') : null,
            h('span', { class: 'pname' }, run.name),
            badge(st),
            !follow && live && live.run.runId !== run.runId
                ? h('button', { type: 'button', onclick: () => setFollow(true) }, `Back to live: ${live.run.name}`)
                : null,
        ),
        h(
            'div',
            { class: 'kv' },
            h('span', {}, 'bot ', h('b', {}, run.bot)),
            h('span', {}, 'started ', h('b', {}, dayClock(run.startedAt))),
            h('span', {}, run.state === 'running' ? 'running for ' : 'took ', h('b', {}, dur(end - run.startedAt))),
            run.kind === 'plan' ? h('span', {}, 'phase runs ', h('b', {}, run.runs.length)) : null,
            stops ? h('span', { title: 'Stops given to this run' }, 'run until ', h('b', {}, stops)) : null,
            until
                ? h(
                      'span',
                      { class: 'plan-until', title: `The plan's own until: ${until}` },
                      'plan until ',
                      h('code', {}, until),
                      untilReads.length
                          ? h(
                                'span',
                                { class: 'muted' },
                                ` (${untilReads.map(([k, v]) => `${k} = ${readText(v)}`).join(', ')})`,
                            )
                          : null,
                  )
                : null,
            run.requires.length ? h('span', {}, 'requires ', h('b', {}, run.requires.join(', '))) : null,
            run.session ? h('span', {}, 'session ', h('b', { class: 'mono' }, run.session.slice(0, 8))) : null,
            h('span', { class: 'mono muted', title: run.sourceFile ?? '' }, run.runId),
        ),
        r
            ? h(
                  'div',
                  { class: `result ${STATUS[st].cls}` },
                  badge(st),
                  ' ',
                  r.reason,
                  h(
                      'div',
                      { class: 'kv' },
                      h('span', {}, 'XP ', h('b', {}, xpText(r.xpGained))),
                      Object.keys(r.levelsGained).length
                          ? h(
                                'span',
                                {},
                                'levels ',
                                h(
                                    'b',
                                    {},
                                    Object.entries(r.levelsGained)
                                        .map(([k, v]) => `${k} ${v.from}→${v.to}`)
                                        .join(', '),
                                ),
                            )
                          : null,
                      h('span', {}, 'inventory ', h('b', {}, deltaText(r.inventoryDelta))),
                      r.bankDelta
                          ? h(
                                'span',
                                { title: 'From the bank as first seen open in this plan to as last seen' },
                                'bank ',
                                h('b', {}, deltaText(r.bankDelta)),
                            )
                          : null,
                  ),
              )
            : run.state === 'killed'
              ? h(
                    'div',
                    { class: 'result' },
                    badge('killed'),
                    ` The ${run.kind} log has no result and its process is gone: hard-killed or crashed.`,
                )
              : null,
        run.errors.length
            ? h(
                  'ul',
                  { class: 'errors' },
                  run.errors.map(e => h('li', {}, `${clock(e.t)} ${e.message}`)),
              )
            : null,
    );
}

// ---- timeline ----

/** The timeline's viewBox width; it scales to the card. */
const TIMELINE_W = 1000;
const LANE = 26;
const LABEL_W = 140;
const AXIS_H = 22;

/** Axis tick spacings, smallest first: the first that gives at most 8 ticks is used. */
const TICK_STEPS_MS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400].map(x => x * 1000);
function niceStep(spanMs: number): number {
    return TICK_STEPS_MS.find(st => spanMs / st <= 8) ?? TICK_STEPS_MS.at(-1)!;
}

function timeline(run: Run): HTMLElement {
    const lanes = run.phases.length ? run.phases.map(p => p.phase) : [...new Set(run.runs.map(r => r.phase))];
    const t0 = run.startedAt;
    const t1 = Math.max(run.endedAt ?? Date.now(), t0 + 1000);
    const width = TIMELINE_W;
    const plotW = width - LABEL_W - 8;
    const x = (t: number) => LABEL_W + ((t - t0) / (t1 - t0)) * plotW;
    const height = lanes.length * LANE + AXIS_H;
    const step = niceStep(t1 - t0);
    const ticks: number[] = [];
    for (let t = 0; t <= t1 - t0; t += step) ticks.push(t);

    const svg = s(
        'svg',
        { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `Phase runs of ${run.name} over time` },
        ticks.map(t =>
            s(
                'g',
                {},
                s('line', { class: 'gridline', x1: x(t0 + t), x2: x(t0 + t), y1: 0, y2: lanes.length * LANE }),
                s(
                    'text',
                    { class: 'tick', x: x(t0 + t), y: lanes.length * LANE + 15, 'text-anchor': 'middle' },
                    dur(t),
                ),
            ),
        ),
        s('line', { class: 'baseline', x1: LABEL_W, x2: width - 8, y1: lanes.length * LANE, y2: lanes.length * LANE }),
        lanes.map((name, i) =>
            s(
                'text',
                { class: 'lane-label', x: LABEL_W - 8, y: i * LANE + LANE / 2 + 4, 'text-anchor': 'end' },
                name.length > 20 ? `${name.slice(0, 19)}…` : name,
            ),
        ),
        run.runs.map(r => {
            const lane = lanes.indexOf(r.phase);
            if (lane < 0) return null;
            const st = phaseRunStatus(r, run);
            const x0 = x(r.startedAt);
            const w = Math.max(4, x(r.endedAt ?? t1) - x0);
            const y = lane * LANE + 5;
            const tip = `${r.phase} · ${STATUS[st].label}\n${clock(r.startedAt)} for ${dur((r.endedAt ?? Date.now()) - r.startedAt)}${r.reason ? `\n${r.reason}` : ''}`;
            const choose = () => pickRun(r.index);
            return s(
                'g',
                { 'data-tip': tip, onclick: choose },
                s('rect', {
                    class: `bar ${STATUS[st].cls}${picked === r.index ? ' selected' : ''}`,
                    x: x0,
                    y,
                    width: w,
                    height: LANE - 10,
                    rx: 4,
                }),
                // A hit target taller and wider than the mark.
                s('rect', { class: 'hit', x: x0 - 3, y: lane * LANE, width: w + 6, height: LANE }),
            );
        }),
        run.state === 'running'
            ? s('line', { class: 'now', x1: x(t1), x2: x(t1), y1: 0, y2: lanes.length * LANE })
            : null,
    );
    const used = new Set(run.runs.map(r => phaseRunStatus(r, run)));
    return h(
        'section',
        { class: 'card timeline' },
        h('h2', {}, 'Timeline'),
        run.runs.length ? h('div', { class: 'scroll' }, svg) : h('p', { class: 'muted' }, 'No phase has run yet.'),
        h(
            'div',
            { class: 'legend' },
            (Object.keys(STATUS) as Status[]).filter(k => used.has(k)).map(k => badge(k)),
        ),
    );
}

// ---- phase table ----

/** The viewed run's conditions, its phases' and its own until, read from its source once. */
let conditionsFor: {
    runId: string;
    conditions: Record<string, PhaseConditions | null>;
    until: string | null;
} | null = null;
function conditionsOf(reply: RunReply): NonNullable<typeof conditionsFor> {
    const { run } = reply;
    if (conditionsFor?.runId !== run.runId)
        conditionsFor = {
            runId: run.runId,
            conditions: reply.source ? phaseConditions(reply.source, run.phases) : {},
            until: reply.source ? planUntil(reply.source) : null,
        };
    return conditionsFor;
}

/** Why each phase runs (its conditions, and what they read and answered), and where the plan's time and XP went. */
function phaseTable(reply: RunReply): HTMLElement {
    const { run } = reply;
    // The open run's XP so far, from its streamed log: a phase that runs most of the plan earns it there.
    const openEntry = viewing === live ? openRun(run) : null;
    const openLog = openEntry ? phaseLogFor(openEntry, run) : null;
    const stats = planStats(
        run,
        Date.now(),
        openLog?.xpGained && openLog.xpAt !== null ? { xp: openLog.xpGained, at: openLog.xpAt } : undefined,
    );
    const { conditions } = conditionsOf(reply);
    // The choice that started the phase run shown below: the latest one, unless a run was picked.
    const entry = shownEntry(run);
    const sel = entry ? run.selections[entry.selection] : run.selections.at(-1);
    const current = openRun(run)?.phase ?? null;
    const rows = run.phases.map((p, i) => {
        const ps = stats.phases[i]!;
        const cond = conditions[p.phase];
        const last = run.runs.filter(r => r.phase === p.phase).at(-1);
        const xp = ps.xp ? xpTotal(ps.xp) : null;
        const share = stats.elapsedMs > 0 ? ps.timeMs / stats.elapsedMs : 0;
        return h(
            'tr',
            { class: current === p.phase ? 'current' : null },
            h('td', { class: 'num muted' }, i + 1),
            h(
                'td',
                {},
                h('button', { type: 'button', class: 'linkish', onclick: () => highlight(p.phase) }, p.phase),
                p.task !== p.phase ? h('div', { class: 'muted' }, p.task) : null,
                cond?.onFail ? h('div', { class: 'muted' }, `on fail: ${cond.onFail.replace(/^'|'$/g, '')}`) : null,
            ),
            conditionCell(reply, p.phase, cond, sel),
            h(
                'td',
                { class: 'num' },
                last
                    ? h(
                          'button',
                          {
                              type: 'button',
                              class: 'linkish',
                              title: `Last: ${last.reason ?? 'running…'}`,
                              onclick: () => pickRun(last.index),
                          },
                          ps.runs,
                      )
                    : '0',
                ps.fails ? [' ', badge('failed', `${ps.fails}`)] : null,
            ),
            h(
                'td',
                { class: 'share' },
                ps.runs
                    ? [
                          h('span', { class: 'meter' }, h('span', { style: `width:${(100 * share).toFixed(1)}%` })),
                          h('span', { class: 'num' }, `${pct(ps.timeMs, stats.elapsedMs)} · ${dur(ps.timeMs)}`),
                      ]
                    : null,
            ),
            h('td', { class: 'num' }, ps.runs ? dur(ps.timeMs / ps.runs) : ''),
            h(
                'td',
                { class: 'num', title: ps.xp ? xpText(ps.xp) : null },
                !ps.runs ? '' : xp === null ? h('span', { class: 'muted' }, '—') : xp ? `+${compact(xp)}` : '0',
            ),
            h(
                'td',
                { class: 'num', title: ps.xp ? rates(ps.xp, ps.xpTimeMs) : null },
                xp ? `${rateText(xp, ps.xpTimeMs)}/h` : '',
            ),
        );
    });
    const total = stats.xp ? xpTotal(stats.xp) : null;
    const parts: [string, number, string][] = [
        ['productive', stats.productiveMs, 'in phases that gained XP'],
        ['overhead', stats.overheadMs, 'in phases that gained none: walking, banking, buying'],
        [
            'unrated',
            stats.unratedMs,
            'in phases whose XP is not known yet: a first run still going, or a log from before phase-end carried XP',
        ],
        ['between phases', stats.betweenMs, 'choosing the next phase and starting its run'],
    ];
    return h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Phases'),
        h(
            'p',
            { class: 'muted hint' },
            "In selection order: at each choice the first phase whose when holds (and whose until does not) runs. The marks, and the values each condition read, are from the choice that started the phase run shown below. Share is of the plan's elapsed time; XP and XP/h count the run in progress up to its latest progress report.",
        ),
        h(
            'div',
            { class: 'table-wrap' },
            h(
                'table',
                { class: 'phases' },
                h(
                    'thead',
                    {},
                    h(
                        'tr',
                        {},
                        ['#', 'Phase', 'Runs when', 'Runs', 'Share of time', 'Avg / run', 'XP', 'XP/h'].map(t =>
                            h('th', {}, t),
                        ),
                    ),
                ),
                h('tbody', {}, rows),
            ),
        ),
        h(
            'div',
            { class: 'kv' },
            parts
                .filter(([, ms]) => pct(ms, stats.elapsedMs) !== '0%')
                .map(([label, ms, tip]) =>
                    h('span', { title: `${dur(ms)} ${tip}` }, `${label} `, h('b', {}, pct(ms, stats.elapsedMs))),
                ),
            total
                ? h(
                      'span',
                      { title: stats.xp ? rates(stats.xp, stats.xpTimeMs) : null },
                      'plan ',
                      h('b', {}, `${rateText(total, stats.xpTimeMs)} XP/h`),
                  )
                : null,
        ),
    );
}
/** A phase's conditions, each marked with how it answered at `sel`, and the values they read there. */
function conditionCell(
    reply: RunReply,
    phase: string,
    cond: PhaseConditions | null | undefined,
    sel: Selection | undefined,
): HTMLElement {
    const answer = sel ? (sel.checks[phase] ?? 'not checked') : null;
    const held = answer === 'chosen' || answer === 'until holds';
    const line = (kw: string, text: string, ok: boolean | null, label: string) =>
        h(
            'code',
            { title: `${kw} ${text}${ok === null ? '' : `: ${label}`}` },
            mark(ok, label),
            h('span', { class: 'kw' }, `${kw} `),
            text,
        );
    const read = sel?.reads[phase] ?? {};
    // && and || stop at the first part that decides: a read the condition did not reach is listed
    // as such, not left out, once the log records reads at all and the phase was asked.
    const asked = answer === 'chosen' || answer === 'when false' || answer === 'until holds';
    const unreached =
        asked && Object.keys(sel?.reads ?? {}).length
            ? conditionReads(`${cond?.when ?? ''} ${cond?.until ?? ''}`).filter(k => !(k in read))
            : [];
    const reads = Object.entries(read);
    return h(
        'td',
        { class: `cond${answer === 'not checked' ? ' unchecked' : ''}` },
        cond?.when
            ? line(
                  'when',
                  cond.when,
                  answer === 'when false' ? false : held ? true : null,
                  answer === 'when false' ? 'false' : 'true',
              )
            : null,
        cond?.until
            ? line(
                  'until',
                  cond.until,
                  answer === 'until holds' ? false : answer === 'chosen' ? true : null,
                  answer === 'until holds' ? 'holds, so not started' : 'does not hold',
              )
            : null,
        !cond?.when && !cond?.until
            ? h(
                  'span',
                  { class: 'muted' },
                  answer === 'chosen' ? mark(true, 'chosen') : null,
                  !reply.source
                      ? 'no source to read'
                      : cond
                        ? 'always'
                        : 'not a phase() call of its own: see the source',
              )
            : null,
        answer === 'chosen' ? h('div', { class: 'tag chosen' }, 'chosen') : null,
        answer === 'skipped: failed last' ? h('div', { class: 'tag' }, '⏭ skipped: failed last time') : null,
        answer === 'not checked' ? h('div', { class: 'tag' }, 'not checked: an earlier phase was chosen') : null,
        reads.length || unreached.length
            ? h(
                  'div',
                  { class: 'reads' },
                  reads.map(([k, v]) => h('span', {}, `${k} = `, h('b', {}, readText(v)))),
                  unreached.map(k =>
                      h(
                          'span',
                          {
                              class: 'unreached',
                              title: 'Not read: an earlier part of the condition already decided it (&& and || stop there)',
                          },
                          `${k} `,
                          h('i', {}, 'not reached'),
                      ),
                  ),
              )
            : null,
    );
}
/** ✓ or ✗ with its meaning for a screen reader; nothing when the condition was not asked. */
const mark = (ok: boolean | null, label: string) =>
    ok === null
        ? null
        : h('span', { class: `mark ${ok ? 'yes' : 'no'}`, role: 'img', 'aria-label': label }, ok ? '✓' : '✗');
/** A read value: null is what bank() gives before the bank has been seen open. */
const readText = (v: unknown) => (v === null ? 'unknown' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Each skill's XP/h over `ms`, for a tooltip. */
const rates = (xp: Record<string, number>, ms: number) =>
    Object.entries(xp)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k} ${ms > 0 ? num(Math.round(perHour(n, ms))) : '—'}/h`)
        .join(', ') || 'no XP';

function highlight(phase: string) {
    sourcePhase = phase;
    sourceKey = '';
    schedule();
}

// ---- phase run panel ----

function phasePanel(run: Run): HTMLElement {
    const entry = shownEntry(run);
    if (!entry)
        return h(
            'section',
            { class: 'card' },
            h('h2', {}, 'Phase run'),
            h('p', { class: 'muted' }, 'No phase has run yet.'),
        );
    const log = phaseLogFor(entry, run);
    const sel = run.selections[entry.selection];
    const st = phaseRunStatus(entry, run);
    const steps = Object.entries(log?.stepRuns ?? {}).sort((a, b) => b[1] - a[1]);
    return h(
        'section',
        { class: 'card' },
        h(
            'div',
            { class: 'plan-head' },
            run.kind === 'plan'
                ? [
                      h('h2', { class: 'flush' }, `Phase run ${entry.index + 1} of ${run.runs.length}`),
                      h('b', {}, entry.phase),
                  ]
                : h('h2', { class: 'flush' }, 'Task run'),
            badge(st),
            picked !== null ? h('button', { type: 'button', onclick: () => pickRun(null) }, 'Show latest') : null,
        ),
        h(
            'div',
            { class: 'kv' },
            h('span', {}, 'started ', h('b', {}, clock(entry.startedAt))),
            h('span', {}, 'for ', h('b', {}, dur((entry.endedAt ?? Date.now()) - entry.startedAt))),
            log?.step ? h('span', {}, 'step ', h('b', {}, log.step)) : null,
            log?.gained ? h('span', {}, 'gained ', h('b', {}, log.gained)) : null,
            entry.reason ? h('span', {}, 'reason ', h('b', {}, entry.reason)) : null,
            entry.runId ? h('span', { class: 'mono muted' }, entry.runId) : null,
        ),
        h(
            'div',
            { class: 'phase-grid' },
            h(
                'div',
                {},
                run.kind === 'task' ? taskParams(run, log) : selectionPanel(sel),
                h('div', { class: 'sub-h' }, 'Steps entered'),
                steps.length
                    ? h(
                          'div',
                          { class: 'chips' },
                          steps.map(([k, n]) => h('span', { class: 'chip' }, k, h('b', {}, n))),
                      )
                    : h('span', { class: 'muted' }, log ? 'none yet' : 'loading…'),
            ),
            h(
                'div',
                {},
                h('div', { class: 'sub-h' }, run.kind === 'plan' ? 'Phase log' : 'Log'),
                log && log.lines.length
                    ? h(
                          'pre',
                          { class: 'lines' },
                          log.lines.map(l =>
                              h(
                                  'div',
                                  { class: 'l' },
                                  h('span', { class: 't' }, clock(l.t)),
                                  h('span', { class: l.kind }, l.text),
                              ),
                          ),
                      )
                    : h('span', { class: 'muted' }, log ? 'no lines yet' : 'loading…'),
            ),
        ),
    );
}

/** A task run's params: what it was started with, where a phase shows the selection that chose it. */
function taskParams(run: Run, log: PhaseLog | null): Child[] {
    return [
        h('div', { class: 'sub-h' }, 'Params'),
        h('pre', { class: 'params-json' }, JSON.stringify(run.phases[0]?.params ?? log?.params ?? null, null, 2)),
    ];
}

/** The selection that started a phase run: each phase's answer, the inventory and the bank it saw. */
function selectionPanel(sel: Selection | undefined): Child[] {
    const head = h('div', { class: 'sub-h' }, 'Chosen at this selection');
    if (!sel) return [head, h('span', { class: 'muted' }, 'no selection recorded')];
    return [
        head,
        h(
            'div',
            { class: 'chips' },
            Object.entries(sel.checks).map(([k, v]) =>
                h('span', { class: 'chip' }, k, h('b', { class: v === 'chosen' ? '' : 'muted' }, v)),
            ),
        ),
        sel.last
            ? h(
                  'div',
                  { class: 'sub-h' },
                  `after ${sel.last.phase} ${sel.last.status}${lastEndTags(sel.last)}: ${sel.last.reason}`,
              )
            : null,
        h('div', { class: 'sub-h' }, `Inventory (${sel.free} free)`),
        countChips(sel.inventory),
        h('div', { class: 'sub-h' }, 'Bank as last seen'),
        sel.bank ? countChips(sel.bank) : h('span', { class: 'muted' }, 'not seen open yet in this plan'),
    ];
}

function countChips(counts: Record<string, number>): HTMLElement {
    const items = Object.entries(counts);
    if (!items.length) return h('span', { class: 'muted' }, 'empty');
    return h(
        'div',
        { class: 'chips' },
        items.map(([k, n]) => h('span', { class: 'chip' }, k, h('b', {}, num(n)))),
    );
}

// ---- bot panel ----

/** Fills the panel beside the 3D view in place, keeping where the viewer scrolled it to. */
function renderBot() {
    const panel = $('bot-panel');
    const scroll = panel.scrollTop;
    panel.replaceChildren();
    add(panel, botPanel());
    panel.scrollTop = scroll;
}

function botPanel(): Child[] {
    const b = botSnap;
    const watching = viewing === live;
    const title = h('h2', {}, `Bot${bot ? ` · ${bot}` : ''}`);
    if (!b) return [title, h('p', { class: 'muted' }, 'connecting…')];
    const stMap: Record<BotSnapshot['status'], Status> = {
        live: 'running',
        stale: 'stuck',
        connecting: 'killed',
        offline: 'error',
    };
    const label = { live: 'live', stale: 'stale', connecting: 'connecting', offline: 'offline' }[b.status];
    const p = b.player;
    return [
        title,
        h('div', {}, badge(stMap[b.status], label), b.message ? h('span', { class: 'muted' }, ` ${b.message}`) : null),
        !watching ? h('div', { class: 'sub-h' }, 'Now, not at the time of the plan shown.') : null,
        p
            ? h(
                  'div',
                  {},
                  h(
                      'div',
                      { class: 'kv' },
                      h(
                          'span',
                          {},
                          'at ',
                          h('b', { class: 'mono' }, `${p.x}, ${p.z}${p.plane ? ` (plane ${p.plane})` : ''}`),
                      ),
                      h('span', {}, 'combat ', h('b', {}, p.combatLevel)),
                      p.inCombat ? h('span', {}, h('b', {}, '⚔ in combat')) : null,
                  ),
                  h('div', { class: 'sub-h' }, `HP ${p.hp} / ${p.maxHp}`),
                  h(
                      'div',
                      {
                          class: 'hp',
                          role: 'meter',
                          'aria-valuenow': p.hp,
                          'aria-valuemax': p.maxHp,
                          'aria-valuemin': 0,
                      },
                      h('span', { style: `width:${p.maxHp ? Math.round((100 * p.hp) / p.maxHp) : 0}%` }),
                  ),
              )
            : null,
        sideTabs(b),
    ];
}

// ---- side tabs: the game's inventory, worn equipment and skills tabs ----

type SideTab = 'skills' | 'inventory' | 'equipment';
const SIDE_TABS: { tab: SideTab; label: string; icon: number }[] = [
    { tab: 'skills', label: 'Skills', icon: 1 },
    { tab: 'inventory', label: 'Inventory', icon: 3 },
    { tab: 'equipment', label: 'Worn equipment', icon: 4 },
];
const SIDE_TAB_KEY = 'plan-view.side-tab';
let sideTab: SideTab = (() => {
    const saved = localStorage.getItem(SIDE_TAB_KEY);
    return SIDE_TABS.some(t => t.tab === saved) ? (saved as SideTab) : 'inventory';
})();
function setSideTab(tab: SideTab) {
    sideTab = tab;
    localStorage.setItem(SIDE_TAB_KEY, tab);
    renderBot();
}

function sideTabs(b: BotSnapshot): Child[] {
    const caption = {
        skills: 'Skills',
        inventory: `Inventory (${b.slots - b.inventory.length} free)`,
        equipment: 'Worn equipment',
    }[sideTab];
    return [
        h(
            'div',
            { class: 'side-tabs', role: 'tablist', 'aria-label': 'Bot tabs' },
            SIDE_TABS.map(t =>
                h(
                    'button',
                    {
                        type: 'button',
                        role: 'tab',
                        class: `side-tab${t.tab === sideTab ? ' on' : ''}`,
                        'aria-selected': String(t.tab === sideTab),
                        'aria-label': t.label,
                        title: t.label,
                        onclick: () => setSideTab(t.tab),
                    },
                    h('i', { style: `background-position:-${t.icon * 30}px 0`, 'aria-hidden': true }),
                ),
            ),
        ),
        h('div', { class: 'sub-h' }, caption),
        sideTab === 'skills'
            ? b.skills.length
                ? skillTab(b.skills)
                : h('p', { class: 'muted' }, 'No skills reported.')
            : sideTab === 'inventory'
              ? inventoryTab(b)
              : equipmentTab(b.equipment),
    ];
}

/**
 * The stack size an icon is drawn for: items like coins and arrows change model with their stack,
 * at these counts. Bucketing keeps a stack that changes every tick from asking for a new icon.
 */
const ICON_COUNTS = [10_000, 1_000, 250, 100, 25, 5, 4, 3, 2];
const iconCount = (n: number) => ICON_COUNTS.find(c => n >= c) ?? 1;

/** A stack's count as the game prints it: yellow, then white thousands, then green millions. */
function stackLabel(n: number): HTMLElement {
    if (n < 100_000) return h('span', { class: 'stack' }, n);
    if (n < 10_000_000) return h('span', { class: 'stack k' }, `${Math.floor(n / 1000)}K`);
    return h('span', { class: 'stack m' }, `${Math.floor(n / 1_000_000)}M`);
}

function itemIcon(i: HeldItem): Child[] {
    const src = `/api/item-icon?${q({ bot: bot ?? '', id: String(i.id), count: String(iconCount(i.count)) })}`;
    return [
        h('img', {
            src,
            alt: i.name,
            width: 32,
            height: 32,
            draggable: 'false',
            // No icon (the engine is down, or serves none): the item's name stands in.
            onerror: (ev: Event) => (ev.target as Element).replaceWith(h('span', { class: 'item-name' }, i.name)),
        }),
        i.count > 1 ? stackLabel(i.count) : null,
    ];
}

const itemTip = (i: HeldItem) => (i.count > 1 ? `${i.name}\n${num(i.count)}` : i.name);

function inventoryTab(b: BotSnapshot): HTMLElement {
    const bySlot = new Map(b.inventory.map(i => [i.slot, i]));
    return h(
        'div',
        { class: 'rs-panel inv-tab' },
        Array.from({ length: b.slots }, (_, slot) => {
            const i = bySlot.get(slot);
            return i
                ? h('div', { class: 'inv-slot', 'data-tip': itemTip(i) }, itemIcon(i))
                : h('div', { class: 'inv-slot' });
        }),
    );
}

/** Wear positions as the worn equipment tab lays them out, and each slot's empty-slot icon. */
const WORN: Record<number, { area: string; icon: number }> = {
    0: { area: 'head', icon: 0 },
    1: { area: 'cape', icon: 1 },
    2: { area: 'neck', icon: 2 },
    3: { area: 'weapon', icon: 3 },
    4: { area: 'body', icon: 5 },
    5: { area: 'shield', icon: 6 },
    7: { area: 'legs', icon: 7 },
    9: { area: 'hands', icon: 8 },
    10: { area: 'feet', icon: 9 },
    12: { area: 'ring', icon: 4 },
    13: { area: 'ammo', icon: 10 },
};
const WORN_ICON = 32;

function equipmentTab(equipment: HeldItem[]): HTMLElement {
    const bySlot = new Map(equipment.map(i => [i.slot, i]));
    const other = equipment.filter(i => !WORN[i.slot]);
    return h(
        'div',
        { class: 'rs-panel worn-tab' },
        h(
            'div',
            { class: 'worn' },
            Object.entries(WORN).map(([slot, { area, icon }]) => {
                const i = bySlot.get(Number(slot));
                return h(
                    'div',
                    { class: 'worn-slot', style: `grid-area:${area}`, 'data-tip': i ? itemTip(i) : null },
                    i
                        ? itemIcon(i)
                        : h('i', {
                              class: 'worn-empty',
                              style: `background-position:-${(icon % 4) * WORN_ICON}px -${Math.floor(icon / 4) * WORN_ICON}px`,
                              'aria-label': `${area}: empty`,
                          }),
                );
            }),
        ),
        other.length ? h('div', { class: 'item-name' }, other.map(i => i.name).join(', ')) : null,
    );
}

// ---- skills tab ----

type Skill = BotSnapshot['skills'][number];
const TOTAL = 'Total level';
/**
 * The skills tab's grid, row by row, as the game lays it out: its icon sheet's rows are the
 * tab's columns. Skills it doesn't name follow the total.
 */
const SKILL_TAB = [
    ['Attack', 'Hitpoints', 'Mining'],
    ['Strength', 'Agility', 'Smithing'],
    ['Defence', 'Herblore', 'Fishing'],
    ['Ranged', 'Thieving', 'Cooking'],
    ['Prayer', 'Crafting', 'Firemaking'],
    ['Magic', 'Fletching', 'Woodcutting'],
    ['Runecraft', 'Slayer', TOTAL],
];
const ICON = 25;
/** A skill's icon: its sheet (staticons or staticons2) and pixel offset. */
function skillIcon(name: string): { sheet: 1 | 2; x: number; y: number } | null {
    if (name === 'Runecraft') return { sheet: 2, x: 0, y: 0 };
    if (name === 'Slayer') return { sheet: 2, x: ICON, y: 0 };
    for (const [row, names] of SKILL_TAB.slice(0, 6).entries()) {
        const col = names.indexOf(name);
        if (col >= 0) return { sheet: 1, x: row * ICON, y: col * ICON };
    }
    return null;
}

function skillTip(k: Skill): string {
    const lines = [`${k.name}`, `XP: ${num(k.xp)}`];
    if (k.baseLevel < 99) {
        const next = xpForLevel(k.baseLevel + 1);
        lines.push(`Next level at: ${num(next)}`, `Remaining XP: ${num(Math.max(0, next - k.xp))}`);
    }
    return lines.join('\n');
}

function skillCell(k: Skill): HTMLElement {
    const icon = skillIcon(k.name);
    return h(
        'div',
        { class: 'sk', 'data-tip': skillTip(k), 'aria-label': `${k.name} level ${k.level} of ${k.baseLevel}` },
        h('i', {
            class: `sk-icon${icon?.sheet === 2 ? ' s2' : ''}`,
            style: icon ? `background-position:-${icon.x}px -${icon.y}px` : null,
            'aria-hidden': true,
        }),
        h(
            'span',
            { class: 'sk-lv', 'aria-hidden': true },
            h('b', { class: 'cur' }, k.level),
            h('b', { class: 'slash' }, '/'),
            h('b', { class: 'base' }, k.baseLevel),
        ),
    );
}

/** The bot's skills laid out like the game's skills tab. */
function skillTab(skills: Skill[]): HTMLElement {
    const byName = new Map(skills.map(k => [k.name, k]));
    const placed = new Set(SKILL_TAB.flat());
    const total = h(
        'div',
        {
            class: 'sk sk-total',
            'data-tip': `${TOTAL}\nTotal XP: ${num(skills.reduce((n, k) => n + k.xp, 0))}`,
        },
        h('span', {}, `${TOTAL}:`),
        h(
            'span',
            {},
            skills.reduce((n, k) => n + k.baseLevel, 0),
        ),
    );
    const cell = (name: string) => {
        if (name === TOTAL) return total;
        const k = byName.get(name);
        return k ? skillCell(k) : h('div', { class: 'sk sk-none' });
    };
    return h(
        'div',
        { class: 'rs-panel skill-tab' },
        SKILL_TAB.flat().map(cell),
        skills.filter(k => !placed.has(k.name)).map(skillCell),
    );
}

/** Puts the side-panel sprite sheets in CSS variables with their magenta made transparent. */
function loadSprites() {
    for (const [prop, src] of [
        ['--staticons', statIcons],
        ['--staticons2', statIcons2],
        ['--sideicons', sideIcons],
        ['--wornicons', wornIcons],
    ] as const) {
        const img = new Image();
        img.addEventListener('load', () => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const g = c.getContext('2d');
            if (!g) return;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height);
            const p = d.data;
            for (let i = 0; i < p.length; i += 4) if (p[i] === 255 && p[i + 1] === 0 && p[i + 2] === 255) p[i + 3] = 0;
            g.putImageData(d, 0, 0);
            document.documentElement.style.setProperty(prop, `url(${c.toDataURL()})`);
        });
        img.src = src;
    }
}

// ---- source ----

function sourcePanel(reply: RunReply): HTMLElement {
    if (!reply.source)
        return h(
            'section',
            { class: 'card' },
            h('h2', {}, 'Plan source'),
            h('p', { class: 'muted' }, 'No copy of the source beside this log.'),
        );
    const lines = reply.source.split('\n');
    const task = reply.run.phases.find(p => p.phase === sourcePhase)?.task;
    const target = sourcePhase === null ? -1 : sourceLine(lines, sourcePhase, task ?? sourcePhase);
    return h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Plan source', h('span', { class: 'muted plain' }, ` · the copy that ran`)),
        h(
            'pre',
            { class: 'source' },
            lines.map((l, i) => h('span', { class: `ln${i === target ? ' hl' : ''}` }, tint(l))),
        ),
    );
}

/** Comments muted and strings tinted; enough to read a plan, not a TypeScript highlighter. */
function tint(line: string): Child[] {
    const out: Child[] = [];
    const re = /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)/g;
    let at = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
        if (m.index > at) out.push(line.slice(at, m.index));
        out.push(h('span', { class: m[1] ? 'cm' : 'str' }, m[0]));
        at = m.index + m[0].length;
    }
    out.push(line.slice(at) || (out.length ? '' : ' '));
    return out;
}

// ---- world ----

/** Whether the 3D view is open; remembered per browser. */
const WORLD_OPEN_KEY = 'plan-view:world-open';
/** How often a feed that is not on is asked about again: an engine restart turns it on. */
const WORLD_RECHECK_MS = 15_000;
/** How long a hidden page keeps its connection to a server that isn't ours. */
const REMOTE_HIDDEN_MS = 30_000;
/** The page has been hidden that long: a remote feed is let go until it is looked at again. */
let worldUnwatched = false;
let worldOpen = true;
/** The world panel's bot, and what /api/world says of it. */
let worldBot: string | null = null;
let world: WorldInfo | null = null;
let worldError: string | null = null;
let worldTimer: ReturnType<typeof setTimeout> | null = null;

function readWorldOpen(): boolean {
    try {
        return localStorage.getItem(WORLD_OPEN_KEY) !== 'false';
    } catch {
        return true;
    }
}
function setWorldOpen(open: boolean) {
    worldOpen = open;
    try {
        localStorage.setItem(WORLD_OPEN_KEY, String(open));
    } catch {
        // storage blocked: open for this page only
    }
    renderWorld();
}

/** The 3D view's height in px, dragged by its handle; remembered per browser. */
const WORLD_HEIGHT_KEY = 'plan-view:world-height';
/** Matches .world-frame's min-height. */
const WORLD_MIN_HEIGHT = 240;
/** How far one arrow key press moves the handle. */
const WORLD_KEY_STEP = 40;

/** Sets the frame's height (clamped), or back to the stylesheet's default when null. */
function applyWorldHeight(px: number | null) {
    const frame = $('world-frame');
    frame.style.height = px === null ? '' : `${Math.max(WORLD_MIN_HEIGHT, Math.round(px))}px`;
}
function saveWorldHeight() {
    const px = $('world-frame').style.height;
    try {
        if (px) localStorage.setItem(WORLD_HEIGHT_KEY, String(parseInt(px, 10)));
        else localStorage.removeItem(WORLD_HEIGHT_KEY);
    } catch {
        // storage blocked: this height lasts for this page only
    }
}
function readWorldHeight(): number | null {
    try {
        const n = Number(localStorage.getItem(WORLD_HEIGHT_KEY));
        return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
        return null;
    }
}

/** The handle under the frame: drag (or arrow keys) to resize, double-click to reset. */
function initWorldResize() {
    const frame = $('world-frame');
    const handle = $('world-resize');
    applyWorldHeight(readWorldHeight());
    let drag: { y: number; height: number } | null = null;
    handle.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        handle.setPointerCapture(ev.pointerId);
        drag = { y: ev.clientY, height: frame.getBoundingClientRect().height };
        frame.classList.add('resizing');
        handle.classList.add('active');
    });
    handle.addEventListener('pointermove', ev => {
        if (drag) applyWorldHeight(drag.height + ev.clientY - drag.y);
    });
    const end = () => {
        if (!drag) return;
        drag = null;
        frame.classList.remove('resizing');
        handle.classList.remove('active');
        saveWorldHeight();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', () => {
        applyWorldHeight(null);
        saveWorldHeight();
    });
    handle.addEventListener('keydown', ev => {
        const step = ev.key === 'ArrowDown' ? WORLD_KEY_STEP : ev.key === 'ArrowUp' ? -WORLD_KEY_STEP : 0;
        if (!step) return;
        ev.preventDefault();
        applyWorldHeight(frame.getBoundingClientRect().height + step);
        saveWorldHeight();
    });
}

/** rs-world, served by the viewer, streaming the engine's feed and following the bot. */
const worldSrc = (w: WorldInfo) => `/rs-world/?${q({ live: w.feed, follow: w.follow })}`;

async function loadWorld(name: string) {
    if (worldTimer) clearTimeout(worldTimer);
    worldTimer = null;
    if (worldBot !== name) {
        worldBot = name;
        world = null;
        worldError = null;
        renderWorld();
    }
    try {
        const w = await getJson<WorldInfo>(`/api/world?${q({ bot: name })}`);
        if (worldBot !== name) return;
        world = w;
        worldError = null;
    } catch (e) {
        if (worldBot !== name) return;
        worldError = String(e);
    }
    // A remote server's answer is a rule of ours, not a probe: asking again changes nothing.
    if (world?.status !== 'on' && !world?.remote) worldTimer = setTimeout(() => void loadWorld(name), WORLD_RECHECK_MS);
    renderWorld();
}

/** The world panel's one line: what it follows, or why it shows nothing. */
function worldStatus(isolated: boolean): string {
    if (!worldBot) return '';
    if (worldError) return `Can't tell where ${worldBot} is: ${worldError}`;
    if (!world) return 'Asking the engine for its world feed…';
    if (world.status !== 'on') return `No 3D view: ${world.message ?? world.status}`;
    if (!isolated)
        return 'No 3D view: this page is not cross-origin isolated. Open the viewer at http://localhost or 127.0.0.1.';
    // The bot panel's observer knows whether a game client plays the bot now.
    if (botSnap && botSnap.status !== 'live')
        return `Not in the game now (${botSnap.status}): the view follows ${world.follow} once a client logs in`;
    return `Following ${world.follow} over ${world.feed}`;
}

/** Below this width rs-world's player list covers the player it follows. */
const NARROW_WORLD_PX = 600;
/** Folds rs-world's player list once it is drawn (it has no setting for it); a tap on it opens it again. */
function foldPlayerList(frame: HTMLElement) {
    const view = frame.querySelector('iframe');
    const timer = setInterval(() => {
        const list = view?.contentDocument?.querySelector<HTMLElement>('.live-header');
        if (list) list.click();
        if (list || !view?.isConnected) clearInterval(timer);
    }, 500);
}

function setWorldUnwatched(unwatched: boolean) {
    if (worldUnwatched === unwatched) return;
    worldUnwatched = unwatched;
    renderWorld();
}

/** Lets a remote feed go while nobody looks at the page. */
function initWorldWatch() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
        clearTimeout(timer);
        if (document.hidden) timer = setTimeout(() => setWorldUnwatched(true), REMOTE_HIDDEN_MS);
        else setWorldUnwatched(false);
    };
    document.addEventListener('visibilitychange', watch);
    watch();
}

function renderWorld() {
    const toggle = $<HTMLButtonElement>('world-toggle');
    const status = $('world-status');
    const tab = $<HTMLAnchorElement>('world-tab');
    const frame = $('world-frame');
    toggle.setAttribute('aria-pressed', String(worldOpen));
    // rs-world shares memory with its workers, which only a cross-origin isolated page may: the
    // server sends the headers, but a browser isolates only a secure context (https or localhost).
    const isolated = window.crossOriginIsolated;
    /** The world to show: its feed is on and the page can run rs-world. */
    const ready = world?.status === 'on' && isolated ? world : null;
    status.textContent = worldStatus(isolated);
    tab.hidden = !ready;
    if (world) tab.href = worldSrc(world);
    // With the frame shown the bot panel sits beside it; without, it runs down beside the plan.
    $('content').classList.toggle('world-shown', worldOpen && !!ready);
    if (!worldOpen || !ready || (ready.remote && worldUnwatched)) {
        // Unloading it stops the renderer and closes its feed connection.
        frame.replaceChildren();
        frame.hidden = true;
        $('world-resize').hidden = true;
        return;
    }
    frame.hidden = false;
    $('world-resize').hidden = false;
    const src = worldSrc(ready);
    if (frame.querySelector('iframe')?.dataset.src === src) return;
    frame.replaceChildren(h('iframe', { src, 'data-src': src, title: `${ready.follow} in the game world (rs-world)` }));
    if (frame.clientWidth < NARROW_WORLD_PX) foldPlayerList(frame);
}

// ---- tooltip ----

function initTip() {
    const tip = $('tip');
    document.addEventListener('pointermove', ev => {
        const el = (ev.target as Element | null)?.closest?.('[data-tip]');
        if (!el) {
            tip.hidden = true;
            return;
        }
        const [head, ...rest] = (el.getAttribute('data-tip') ?? '').split('\n');
        tip.replaceChildren(h('b', {}, head ?? ''), ...rest.map(r => h('div', {}, r)));
        tip.hidden = false;
        const gap = 14;
        const w = tip.offsetWidth;
        const left = ev.clientX + gap + w > innerWidth ? ev.clientX - gap - w : ev.clientX + gap;
        tip.style.left = `${Math.max(4, left)}px`;
        tip.style.top = `${ev.clientY + gap}px`;
    });
}

// ---- boot ----

const botOption = (b: BotInfo) =>
    h(
        'option',
        { value: b.bot, selected: b.bot === bot },
        `${b.bot}${b.latest?.state === 'running' ? ' ▶' : ''} (${b.runs})`,
    );

async function init() {
    initTip();
    initSplits();
    loadSprites();
    $('follow').addEventListener('click', () => setFollow(!follow));
    worldOpen = readWorldOpen();
    $('world-toggle').addEventListener('click', () => setWorldOpen(!worldOpen));
    initWorldResize();
    initWorldWatch();
    const select = $<HTMLSelectElement>('bot');
    let bots: BotInfo[] = [];
    try {
        bots = await getJson<BotInfo[]>('/api/bots');
    } catch (e) {
        $('main').replaceChildren(h('p', { class: 'empty' }, `Could not list bots: ${String(e)}`));
        return;
    }
    const hash = readHash();
    // Integration tests' throwaway bots go last, apart, so they don't bury the real ones.
    const real = bots.filter(b => !b.test);
    const tests = bots.filter(b => b.test);
    bot = bots.find(b => b.bot === hash.bot)?.bot ?? real[0]?.bot ?? bots[0]?.bot ?? null;
    select.replaceChildren(
        ...real.map(botOption),
        ...(tests.length ? [h('optgroup', { label: 'Integration test bots' }, tests.map(botOption))] : []),
    );
    select.addEventListener('change', () => {
        bot = select.value;
        follow = true;
        viewing = null;
        connect(bot);
        void loadWorld(bot);
        writeHash();
        schedule();
    });
    if (!bot) {
        schedule();
        return;
    }
    void loadWorld(bot);
    if (hash.run) {
        follow = false;
        try {
            show(await getJson<RunReply>(`/api/run?${q({ bot, runId: hash.run })}`));
        } catch {
            follow = true;
        }
    }
    connect(bot);
    // Durations and the timeline's "now" move while a run runs.
    setInterval(() => {
        if (viewing?.run.state === 'running') schedule();
    }, 1000);
    schedule();
}

void init();
