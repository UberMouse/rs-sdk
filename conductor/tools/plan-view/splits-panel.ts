// The Path to max panel: the route's legs against the best run, as a speedrunner's split timer. Asks /api/splits for the
// bot shown and ticks on by itself between two answers. Everything shown is worked out in splits.ts.
import {
    advance,
    AIM_TICKS,
    LOGIN_ERROR,
    type SplitPart,
    type SplitRow,
    splits,
    type SplitsView,
    TARGET_TICKS,
    TICK_MS,
} from './splits';
import type { SplitsReply } from './splits-logs';

const POLL_MS = 2000;
/** With no answer for this long the clock is not guessed on any further. */
const SILENT_MS = 15_000;

let bot: string | null = null;
let reply: SplitsReply | null = null;
let answeredAt = 0;
/** Parts the viewer opened or folded; the others are open while the leg being played is in them. */
const opened = new Map<string, boolean>();
/** What the rows were last built from: they are built again only when it changes, and just re-lettered in between. */
let builtFrom = '';

// ---- words ----

const num = (n: number) => n.toLocaleString('en');
const signed = (n: number) => (n > 0 ? `+${num(n)}` : n < 0 ? `−${num(-n)}` : '±0');
/** Ticks as time played at 400 ms: "3h 04m". */
const time = (ticks: number) => {
    const min = Math.round((Math.abs(ticks) * TICK_MS) / 60_000);
    return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
};
const deltaClass = (d: number | null) => (d === null || d === 0 ? '' : d > 0 ? 'behind' : 'ahead');
const partName = (name: string) => {
    const words = name.replace(/^ironman-(\d+)-/, '$1 ').replaceAll('-', ' ');
    return words.replace(/[a-z]/, c => c.toUpperCase());
};
const MARKS: Record<SplitRow['state'], [icon: string, words: string]> = {
    done: ['✓', 'done'],
    playing: ['▶', 'being played'],
    stopped: ['◼', 'where the run stands; the bot is out of the world'],
    'put-off': ['…', 'put off, to be played later'],
    passed: ['…', 'left unfinished, the route went on'],
    met: ['–', 'not needed: the account already had it'],
    todo: ['', 'to come'],
};

// ---- DOM ----

type Attrs = Record<string, string | null>;
function el(tag: string, a: Attrs, ...children: (Node | string)[]): HTMLElement {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(a)) if (v !== null) e.setAttribute(k, v);
    e.append(...children);
    return e;
}
/** An element `letter` fills in and keeps current, by its key. */
const live = (key: string, cls = '') => el('span', { 'data-live': key, 'data-class': cls, class: cls });

interface Text {
    text: string;
    /** Added to the element's own class. */
    cls?: string;
}

const panel = () => document.getElementById('splits')!;

const partIsOpen = (p: SplitPart, current: string | null) =>
    opened.get(p.name) ?? (!p.done && p.rows.some(r => r.leg === current));

/** The figures that move as the clock runs, by key. */
function figures(v: SplitsView): Map<string, Text> {
    const out = new Map<string, Text>();
    out.set('delta', {
        text: v.delta === 0 ? 'level' : `${num(Math.abs(v.delta))} ${v.delta > 0 ? 'behind' : 'ahead'}`,
        cls: deltaClass(v.delta),
    });
    out.set('delta-time', { text: time(v.delta) });
    out.set('ticks', { text: num(v.ticks) });
    out.set('ticks-time', { text: time(v.ticks) });
    out.set('forecast', { text: num(v.forecast) });
    out.set('forecast-time', { text: time(v.forecast) });
    for (const [key, room] of [
        ['room', v.room],
        ['aim', v.aimRoom],
    ] as const) {
        out.set(key, { text: room < 0 ? `${num(-room)} over` : num(room), cls: room < 0 ? 'behind' : 'ahead' });
        out.set(`${key}-time`, { text: time(room) });
    }
    for (const p of v.parts) {
        out.set(`d:${p.name}`, { text: p.delta === null ? '' : signed(p.delta), cls: deltaClass(p.delta) });
        out.set(`t:${p.name}`, { text: num(p.ticks || p.best), cls: p.ticks ? '' : 'todo' });
        for (const r of p.rows) {
            const over = r.delta === null ? '' : signed(r.delta);
            out.set(`d:${r.leg}`, { text: r.gold ? `★ ${over}` : over, cls: r.gold ? 'gold' : deltaClass(r.delta) });
            out.set(`t:${r.leg}`, { text: num(r.state === 'todo' ? (r.best ?? 0) : r.ticks) });
        }
    }
    return out;
}

/** Writes the figures into the elements built for them, and the current leg's bar. */
function letter(v: SplitsView) {
    const at = figures(v);
    for (const e of panel().querySelectorAll<HTMLElement>('[data-live]')) {
        const f = at.get(e.dataset.live!);
        if (!f) continue;
        if (e.textContent !== f.text) e.textContent = f.text;
        const cls = `${e.dataset.class} ${f.cls ?? ''}`.trim();
        if (e.className !== cls) e.className = cls;
    }
    const now = v.parts.flatMap(p => p.rows).find(r => r.leg === reply?.count.current);
    const bar = panel().querySelector<HTMLElement>('.split-bar span');
    if (!bar || !now?.best) return;
    bar.style.width = `${Math.min(100, (100 * now.ticks) / now.best)}%`;
    bar.className = now.ticks > now.best ? 'over' : '';
}

function legRow(r: SplitRow, current: boolean): HTMLElement {
    const [icon, words] = MARKS[r.state];
    const best = r.best === null ? 'the best run never played it' : `best run ${num(r.best)} ticks`;
    const tip = [
        r.leg,
        `${words}${r.tries > 1 ? `, started ${r.tries} times` : ''}`,
        r.ticks ? `${num(r.ticks)} ticks here, ${best}` : best,
        ...(r.gold ? ['the fastest this leg has been in any run'] : []),
        ...(r.reason && r.state !== 'done' ? [`last end: ${r.reason.slice(0, 160)}`] : []),
    ].join('\n');
    const name = el('span', { class: 'split-name' }, r.leg);
    if (r.tries > 1) name.append(el('span', { class: 'split-tries' }, ` ×${r.tries}`));
    const row = el(
        'div',
        { class: `split split-leg ${r.state}${current ? ' current' : ''}`, 'data-tip': tip },
        el('span', { class: 'split-mark', 'aria-label': words }, icon),
        name,
        live(`d:${r.leg}`, 'split-delta'),
        live(`t:${r.leg}`, 'split-ticks'),
    );
    if (current && r.best !== null) {
        row.append(
            el('span', { class: 'split-bar', 'aria-hidden': 'true' }, el('span', {})),
            el('span', { class: 'split-best' }, `best run ${num(r.best)}`),
        );
    }
    return row;
}

function partRow(p: SplitPart, open: boolean, current: string | null): HTMLElement {
    const waiting = p.rows.filter(r => r.state === 'put-off' || r.state === 'passed').length;
    const here = p.rows.some(r => r.leg === current) && !p.done;
    const name = el('span', { class: 'split-name' }, partName(p.name));
    if (waiting) name.append(el('span', { class: 'split-waiting' }, ` ${waiting} open`));
    return el(
        'button',
        {
            type: 'button',
            class: `split split-part${here ? ' here' : ''}`,
            'data-part': p.name,
            'aria-expanded': String(open),
            'data-tip': `${partName(p.name)}\n${p.rows.length} legs, best run ${num(p.best)} ticks${waiting ? `\n${waiting} put off or left unfinished` : ''}`,
        },
        el('span', { class: 'split-mark' }, open ? '▾' : '▸'),
        name,
        live(`d:${p.name}`, 'split-delta'),
        live(`t:${p.name}`, 'split-ticks'),
    );
}

const total = (label: string, key: string) =>
    el('div', { class: 'split-total' }, el('span', {}, label), live(key, 'n'), live(`${key}-time`, 'time'));

function build(d: SplitsReply, v: SplitsView) {
    const { count } = d;
    const state = d.complete ? '✓ finished' : count.ticking ? '▶ playing' : 'logged out, clock stopped';
    const rows = v.parts.flatMap(p => {
        const open = partIsOpen(p, count.current);
        const legs = open ? p.rows.map(r => legRow(r, r.leg === count.current && !d.complete)) : [];
        return [partRow(p, open, count.current), ...legs];
    });
    const off = count.loginsUnchecked * LOGIN_ERROR;
    const list = panel().querySelector('.split-list');
    const scrolled = list?.scrollTop ?? null;
    panel().replaceChildren(
        el(
            'div',
            { class: 'split-head' },
            el('h2', { id: 'splits-h', class: 'flush' }, 'Path to max'),
            el('span', { class: `split-state${count.ticking ? ' on' : ''}` }, state),
        ),
        el('div', { class: 'split-now' }, live('delta', 'split-big'), live('delta-time', 'time')),
        el(
            'div',
            { class: 'split-against' },
            `against ${v.best.name}, ${num(v.best.ticks)} ticks (${time(v.best.ticks)})`,
        ),
        el(
            'div',
            { class: 'split split-cols' },
            el('span', {}),
            el('span', {}, `${v.legsDone} of ${v.legsDone + v.legsLeft} legs`),
            el('span', {}, '± best'),
            el('span', {}, 'Ticks'),
        ),
        el('div', { class: 'split-list', tabindex: '0', role: 'group', 'aria-label': 'Legs' }, ...rows),
        el(
            'div',
            { class: 'split-totals' },
            total(d.complete ? 'Finished at' : off ? 'Ticks so far ≈' : 'Ticks so far', 'ticks'),
            ...(d.complete ? [] : [total('Forecast finish', 'forecast')]),
            total(`Under record ${num(TARGET_TICKS)}`, 'room'),
            total(`Under aim ${num(AIM_TICKS)}`, 'aim'),
            el(
                'div',
                { class: 'split-total' },
                el('span', {}, 'Skills at 99'),
                el('span', { class: 'n' }, d.maxed ? `${d.maxed.at99} / ${d.maxed.of}` : '?'),
                el('span', { class: 'time' }, ''),
            ),
        ),
        el(
            'p',
            { class: 'split-note' },
            d.complete ? '' : "Forecast = ticks so far + the best run's ticks for what is left. ",
            off ? `≈ Counted from logs: up to ${num(off)} ticks too low.` : '',
        ),
    );
    const now = panel().querySelector('.split-list');
    if (now && scrolled !== null) now.scrollTop = scrolled;
}

function draw() {
    if (!reply) {
        panel().hidden = true;
        return;
    }
    const age = Math.min(Date.now() - answeredAt, SILENT_MS);
    const view = splits({ ...reply, count: advance(reply.count, age) });
    panel().hidden = !view;
    if (!view) return;
    const { ticks: _, legs: __, msPerTick: ___, ...still } = reply.count;
    const from = JSON.stringify([
        reply.bot,
        reply.runs.length,
        reply.runs.at(-1),
        reply.maxed,
        reply.complete,
        still,
        [...opened],
    ]);
    const leg = reply.count.current;
    if (from !== builtFrom) {
        const moved = panel().dataset.leg !== `${reply.bot} ${leg}`;
        build(reply, view);
        builtFrom = from;
        panel().dataset.leg = `${reply.bot} ${leg}`;
        letter(view);
        if (moved) centre();
    } else letter(view);
}

/** Scrolls the list, not the page, to the leg being played. */
function centre() {
    const list = panel().querySelector<HTMLElement>('.split-list');
    const row = list?.querySelector<HTMLElement>('.current');
    if (list && row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 2;
}

async function ask() {
    const asked = bot;
    if (!asked || document.hidden) return;
    try {
        const res = await fetch(`/api/splits?bot=${encodeURIComponent(asked)}`);
        if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
        const got = (await res.json()) as SplitsReply | null;
        if (asked !== bot) return;
        reply = got;
        answeredAt = Date.now();
    } catch (e) {
        console.error('path to max:', e);
    }
}

/** Shows `name`'s run from here on. */
export function showSplits(name: string) {
    if (name === bot) return;
    bot = name;
    reply = null;
    opened.clear();
    draw();
    void ask().then(draw);
}

/** Starts the panel; call once. */
export function initSplits() {
    panel().addEventListener('click', ev => {
        const part = (ev.target as Element).closest<HTMLElement>('[data-part]');
        if (!part) return;
        const name = part.dataset.part!;
        opened.set(name, part.getAttribute('aria-expanded') !== 'true');
        draw();
        panel()
            .querySelector<HTMLElement>(`[data-part="${CSS.escape(name)}"]`)
            ?.focus();
    });
    const poll = async () => {
        await ask();
        setTimeout(() => void poll(), POLL_MS);
    };
    setTimeout(() => void poll(), POLL_MS);
    setInterval(draw, TICK_MS / 2);
}
