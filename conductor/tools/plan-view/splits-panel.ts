// The Path to max panel: the route's sections against the best run, as a speedrunner's split timer. Asks /api/splits for the
// bot shown and ticks on by itself between two answers. Everything shown is counted in split-pace.ts, and every name is
// from split-sections.ts.
import { h } from './dom';
import { advance, isHere, type LegRow, type PaceView, type SectionRow, type SplitState } from './split-pace';
import { AIM_TICKS, TARGET_TICKS, TICK_MS } from './splits';
import type { SplitsReply } from './splits-logs';

const POLL_MS = 2000;
/** With no answer for this long the clock is not guessed on any further. */
const SILENT_MS = 15_000;
/** On a phone the folded list shows this many sections before and after the one being played, and those left half way. */
const NEAR = 2;

let bot: string | null = null;
let reply: SplitsReply | null = null;
let answeredAt = 0;
/** Sections the viewer opened. */
const opened = new Set<string>();
/** The viewer asked for every section on a phone. */
let showAll = false;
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
const paceClass = (d: number | null) => (d === null || d === 0 ? '' : d > 0 ? 'behind' : 'ahead');
const paceWords = (d: number) => (d === 0 ? 'Level' : `${num(Math.abs(d))} ${d > 0 ? 'behind' : 'ahead'}`);
/** To the nearest hundred: a projection is no more exact than that. */
const about = (n: number) => num(Math.round(n / 100) * 100);
const MARKS: Record<SplitState, [icon: string, words: string]> = {
    done: ['✓', 'done'],
    playing: ['▶', 'being played'],
    stopped: ['◼', 'next to play; the bot is logged out'],
    paused: ['‖', 'begun, to be finished later'],
    skipped: ['–', 'not needed'],
    todo: ['', 'to come'],
};

/** What the pace of the section being played goes by. */
const BASIS: Record<NonNullable<SectionRow['basis']>, string> = {
    xp: 'at the same XP',
    steps: 'at the same step',
    end: 'until this split ends, nothing to compare',
    new: 'the best run did not do this split',
    over: 'this split was done before',
};

// ---- DOM ----

/** An element `letter` fills in and keeps current, by its key. */
const live = (key: string, cls = '') => h('span', { 'data-live': key, 'data-class': cls, class: cls });

interface Text {
    text: string;
    /** Added to the element's own class. */
    cls?: string;
}

const panel = () => document.getElementById('splits')!;

/** The figures that move as the clock runs, by key. */
function figures(v: PaceView): Map<string, Text> {
    const out = new Map<string, Text>();
    out.set('behind', { text: paceWords(v.behind), cls: paceClass(v.behind) });
    out.set('behind-time', { text: time(v.behind) });
    out.set('ticks', { text: num(v.ticks) });
    out.set('ticks-time', { text: time(v.ticks) });
    out.set('projected', { text: num(v.projected) });
    out.set('projected-time', { text: time(v.projected) });
    for (const [key, room] of [
        ['room', v.room],
        ['aim', v.aimRoom],
    ] as const) {
        out.set(key, { text: `${num(Math.abs(room))} ${room < 0 ? 'over' : 'under'}`, cls: paceClass(-room) });
        out.set(`${key}-time`, { text: time(room) });
    }
    for (const s of v.sections) {
        const pace = s.gold ? `★ ${signed(s.behind)}` : signed(s.behind);
        out.set(`d:${s.id}`, {
            // coins before they are settled: nothing is known yet
            text:
                s.state === 'todo' || (s.id === 'coins' && !s.behind)
                    ? ''
                    : s.state === 'skipped' && !s.behind
                      ? '–'
                      : pace,
            cls: s.gold ? 'gold' : paceClass(s.behind),
        });
        out.set(`t:${s.id}`, { text: num(s.state === 'todo' ? s.reference : s.ticks) });
        for (const r of s.legs) {
            out.set(`d:${r.leg}`, {
                text: r.behind !== null ? signed(r.behind) : r.ticks ? 'by XP' : '',
                cls: r.behind === null ? 'by-xp' : paceClass(r.behind),
            });
            out.set(`t:${r.leg}`, { text: num(r.ticks || (r.reference ?? 0)) });
        }
        if (s.here) out.set('here-pace', { text: paceWords(s.here.behind), cls: paceClass(s.here.behind) });
    }
    return out;
}

/** Writes the figures into the elements built for them. */
function letter(v: PaceView) {
    const at = figures(v);
    for (const e of panel().querySelectorAll<HTMLElement>('[data-live]')) {
        const f = at.get(e.dataset.live!);
        if (!f) continue;
        if (e.textContent !== f.text) e.textContent = f.text;
        const cls = `${e.dataset.class} ${f.cls ?? ''}`.trim();
        if (e.className !== cls) e.className = cls;
    }
}

function legRow(r: LegRow): HTMLElement {
    const [icon, words] = MARKS[r.state];
    const best = r.reference === null ? 'the best run did not do this split' : `best run ${num(r.reference)} ticks`;
    const tip = [
        r.name,
        `${words}${r.tries > 1 ? `, started ${r.tries} times` : ''}`,
        r.ticks ? `${num(r.ticks)} ticks here, ${best}` : best,
        ...(r.behind === null && r.ticks ? ['compared by XP, together with the other splits of this skill'] : []),
    ].join('\n');
    const name = h('span', { class: 'split-name' }, r.name);
    if (r.tries > 1) name.append(h('span', { class: 'split-tries' }, `×${r.tries}`));
    return h(
        'div',
        { class: `split split-leg ${r.state}${isHere(r.state) ? ' current' : ''}`, 'data-tip': tip },
        h('span', { class: 'split-mark', role: 'img', 'aria-label': words }, icon),
        name,
        live(`d:${r.leg}`, 'split-delta'),
        live(`t:${r.leg}`, `split-ticks${r.ticks ? '' : ' todo'}`),
    );
}

const line = (...of: (Node | string)[]) => h('div', { class: 'split-here-line' }, ...of);

/** Under the section being played, of its leg alone: how it stands against the best run, and where it is heading. */
function hereLines(s: SectionRow, here: NonNullable<SectionRow['here']>): HTMLElement {
    const leg = s.legs.find(r => isHere(r.state));
    const levels =
        s.levels.length === 1 ? `level ${s.levels[0]![1]}` : s.levels.map(([k, l]) => `${k} ${l}`).join(', ');
    const lines = [
        ...(leg ? [line(h('b', {}, leg.name))] : []),
        ...(levels ? [line(`Now ${levels}`)] : []),
        line(live('here-pace', 'split-here-pace'), ` ${s.basis ? BASIS[s.basis] : ''}`),
    ];
    const rest = s.behind - here.behind;
    if (rest) lines.push(line('Rest of this split: ', h('b', { class: paceClass(rest) }, paceWords(rest))));
    if (here.projected !== null) {
        const over = here.projected - here.reference;
        lines.push(
            line(
                `On pace for ≈ ${about(here.projected)}, `,
                h('b', { class: paceClass(over) }, `${about(Math.abs(over))} ${over < 0 ? 'faster' : 'slower'}`),
            ),
        );
    } else if (here.reference) lines.push(line(`Best run: ${num(here.reference)}`));
    if (s.shortOf)
        lines.push(line(`Began ${num(Math.abs(s.shortOf))} XP ${s.shortOf > 0 ? 'below' : 'above'} the best run`));
    return h('div', { class: 'split-here' }, ...lines);
}

function sectionRow(s: SectionRow, near: boolean): HTMLElement[] {
    const open = opened.has(s.id);
    const [icon, words] = MARKS[s.state];
    const name = h('span', { class: 'split-name' }, h('span', {}, s.name));
    if (s.state === 'paused') {
        const level = s.levels.length ? ` at ${s.levels.map(([, l]) => l).join('/')}` : '';
        name.append(h('span', { class: 'split-waiting' }, s.id === 'coins' ? 'so far' : `paused${level}`));
    }
    const far = near ? '' : ' far';
    const tip = [
        s.name,
        words,
        s.state === 'todo' || s.state === 'skipped'
            ? `best run ${num(s.reference)} ticks`
            : `${num(s.ticks)} ticks here, best run ${num(s.reference)}`,
        ...(s.state === 'paused' ? [`the best run took ${num(s.credit)} to get this far`] : []),
        ...(s.gold ? ['faster than in any run before'] : []),
    ].join('\n');
    const row = h(
        'button',
        {
            type: 'button',
            class: `split split-part ${s.state}${isHere(s.state) ? ' current' : ''}${far}`,
            'data-part': s.id,
            'aria-expanded': String(open),
            'data-tip': tip,
        },
        h('span', { class: 'split-mark', role: 'img', 'aria-label': words }, icon),
        name,
        live(`d:${s.id}`, 'split-delta'),
        live(`t:${s.id}`, 'split-ticks'),
    );
    return [
        row,
        ...(s.here ? [hereLines(s, s.here)] : []),
        ...(open ? [h('div', { class: `split-legs${far}` }, ...s.legs.map(legRow))] : []),
    ];
}

const total = (label: string, key: string) =>
    h('div', { class: 'split-total' }, h('span', {}, label), live(key, 'n'), live(`${key}-time`, 'time'));

function build(d: SplitsReply, v: PaceView) {
    const { clock } = d;
    const state = d.complete ? '✓ finished' : clock.ticking ? '▶ playing' : '◼ logged out, clock stopped';
    // a finished run is at its end
    const at = v.current ? v.sections.findIndex(s => s.id === v.current) : v.sections.length - 1;
    // one left half way is never folded away
    const near = (s: SectionRow, i: number) => Math.abs(i - at) <= NEAR || (s.state === 'paused' && s.id !== 'coins');
    const rows = v.sections.flatMap((s, i) => sectionRow(s, near(s, i)));
    const counted = clock.loginsUnchecked > 0;
    const scrolled = panel().querySelector('.split-list')?.scrollTop ?? null;
    const focused = panel().contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    panel().classList.toggle('all', showAll);
    panel().replaceChildren(
        h(
            'div',
            { class: 'split-head' },
            h('h2', { id: 'splits-h', class: 'flush' }, 'Path to max'),
            h('span', { class: `split-state${clock.ticking ? ' on' : ''}` }, state),
        ),
        h('div', { class: 'split-now' }, live('behind', 'split-big'), live('behind-time', 'time')),
        h('div', { class: 'split-against' }, `Best run: ${num(v.reference.ticks)} ticks (${time(v.reference.ticks)})`),
        h(
            'div',
            { class: 'split split-cols' },
            h('span', {}),
            h('span', {}, `${v.done} of ${v.sections.length} splits done`),
            h('span', {}, '± best'),
            h('span', {}, 'Ticks'),
        ),
        h('div', { class: 'split-list', tabindex: '0', role: 'group', 'aria-label': 'Splits' }, ...rows),
        h(
            'button',
            { type: 'button', class: 'split-all', 'aria-expanded': String(showAll) },
            showAll ? 'Show fewer splits' : `Show all ${v.sections.length} splits`,
        ),
        h(
            'div',
            { class: 'split-totals' },
            total(d.complete ? 'Finished at' : counted ? 'So far ≈' : 'So far', 'ticks'),
            ...(d.complete ? [] : [total('Projected end', 'projected')]),
            total(`Record ${num(TARGET_TICKS)}`, 'room'),
            total(`Own aim ${num(AIM_TICKS)}`, 'aim'),
            h(
                'div',
                { class: 'split-total' },
                h('span', {}, 'Skills at 99'),
                h('span', { class: 'n' }, d.maxed ? `${d.maxed.at99} of ${d.maxed.of}` : '?'),
                h('span', { class: 'time' }, ''),
            ),
        ),
        h(
            'p',
            { class: 'split-note' },
            [
                d.complete ? '' : 'Projected end: the rest at the pace of the best run.',
                v.before !== null ? `Before these logs: ${signed(v.before)}.` : '',
                v.unseen ? `The first ${v.unseen} splits are not in these logs.` : '',
                counted ? '≈\u00a0Counted from logs, not exact.' : '',
            ]
                .filter(Boolean)
                .join(' '),
        ),
    );
    const now = panel().querySelector('.split-list');
    if (now && scrolled !== null) now.scrollTop = scrolled;
    if (!focused) return;
    const part = focused.dataset.part;
    const same = part ? `[data-part="${CSS.escape(part)}"]` : `.${focused.classList[0]}`;
    panel().querySelector<HTMLElement>(same)?.focus({ preventScroll: true });
}

/** What the rows are built from: without the figures `letter` writes, which move with every tick. */
const shape = (v: PaceView) =>
    v.sections.map(s => [
        s.id,
        s.state,
        s.basis,
        s.here && s.behind - s.here.behind,
        s.here?.projected && Math.round(s.here.projected / 100),
        s.levels,
        s.legs.map(r => [r.leg, r.state, r.tries]),
    ]);

function draw() {
    panel().hidden = !reply;
    if (!reply) return;
    const age = Math.min(Date.now() - answeredAt, SILENT_MS);
    const { clock } = reply;
    const view = advance(reply.view, clock.leg, clock.msPerTick ? Math.floor(age / clock.msPerTick) : 0);
    const from = JSON.stringify([
        bot,
        shape(view),
        reply.complete,
        reply.maxed,
        clock.ticking,
        clock.loginsUnchecked,
        [...opened],
        showAll,
    ]);
    if (from !== builtFrom) {
        build(reply, view);
        builtFrom = from;
    }
    letter(view);
    const here = `${bot} ${view.current}`;
    if (panel().dataset.here !== here) {
        panel().dataset.here = here;
        centre();
    }
}

/** Scrolls the list, not the page, to the section being played. */
function centre() {
    const list = panel().querySelector<HTMLElement>('.split-list');
    const row = list?.querySelector<HTMLElement>('.split-part.current');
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
    showAll = false;
    draw();
    void ask().then(draw);
}

/** Starts the panel; call once. */
export function initSplits() {
    panel().addEventListener('click', ev => {
        const target = ev.target as Element;
        const id = target.closest<HTMLElement>('[data-part]')?.dataset.part;
        if (target.closest('.split-all')) showAll = !showAll;
        else if (!id) return;
        else if (!opened.delete(id)) opened.add(id);
        draw();
    });
    const poll = async () => {
        await ask();
        setTimeout(() => void poll(), POLL_MS);
    };
    setTimeout(() => void poll(), POLL_MS);
    setInterval(draw, TICK_MS / 2);
}
