// The Right now panel: what the bot does at this moment, how much is left and whether it goes as fast as planned, big enough to
// read from across a room. Everything said is worked out in lib/now; this draws it. Every part has its own fixed place, so a value
// that changes moves nothing.
import { count, type Now, type NowCount, type NowPace, rate } from '../../lib/now/now';
import type { LiveEvents } from './server';

let said: LiveEvents['now'] | null = null;
let drawn = '';

export const clearNow = () => {
    said = null;
};
export const takeNow = (d: LiveEvents['now']) => {
    said = d;
};

type Part = HTMLElement | string | null;
function el(tag: string, cls: string, ...children: Part[]): HTMLElement {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...children.filter(c => c !== null));
    return e;
}

/** "4:05" to go; "any moment" once it is up. */
function countdown(ms: number): string {
    const s = Math.ceil(ms / 1000);
    return s <= 0 ? 'any moment now' : `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The big figure and the words beside and under it. */
function figures(c: NowCount): { big: string; beside: string; under: string } {
    if (c.leftText !== undefined && c.total !== null)
        return { big: count(c.done), beside: `of ${count(c.total)}`, under: `${c.unit}, ${c.leftText}` };
    if (c.total === null) return { big: count(c.done), beside: c.unit, under: c.leftText ?? '' };
    return {
        big: count(c.total - c.done),
        beside: `${c.unit} left`,
        under: `${count(c.done)} of ${count(c.total)} done`,
    };
}

function counter(c: NowCount | null): HTMLElement {
    if (!c) return el('div', 'now-count none');
    const { big, beside, under } = figures(c);
    const share = c.share ?? (c.total ? c.done / c.total : null);
    const bar = el('span', '');
    bar.style.width = `${Math.round(1000 * Math.min(1, share ?? 0)) / 10}%`;
    return el(
        'div',
        'now-count',
        el('div', 'now-big', el('b', '', big), el('span', '', beside)),
        share === null ? null : el('div', 'now-bar', bar),
        el('div', 'now-under', under),
    );
}

/** What the pace says, and its colour. A leg's best time is for all of it: inside it is no more than that. */
export function verdictOf(p: NowPace): [tone: string, words: string] {
    if (p.expected === null) return ['', ''];
    if (p.slow) return ['bad', 'Slow'];
    if (p.behind) return ['behind', p.lessIsBetter ? 'Over the best time' : 'Behind the plan'];
    if (p.poor) return ['bad', 'Poor task'];
    if (p.early) return ['', 'Too early to say'];
    return p.lessIsBetter ? ['', 'Within the best time'] : ['good', 'On pace'];
}

function paceBox(p: NowPace | null): HTMLElement {
    if (!p) return el('div', 'now-pace none');
    const figure = p.lessIsBetter ? count : rate;
    const against =
        p.expected === null ? null : `${figure(p.expected)} ${p.basis ?? 'planned'}${p.note ? `, ${p.note}` : ''}`;
    const [tone, verdict] = verdictOf(p);
    return el(
        'div',
        `now-pace ${tone}`,
        el('div', 'now-big', el('b', '', p.early && p.real === 0 ? '—' : figure(p.real)), el('span', '', p.unit)),
        el('div', 'now-under', against ?? 'nothing to compare it with'),
        el('div', 'now-verdict', verdict),
    );
}

function draw(now: Now, [style, label]: [string, string], at: number): HTMLElement[] {
    const next = now.next && (now.nextAt === null ? now.next : `${now.next} ${countdown(now.nextAt - at)}`);
    return [
        el(
            'div',
            'now-what',
            el('div', 'now-kind', el('span', `now-state ${style}`, label), el('span', '', now.kind)),
            el('div', 'now-title', now.title),
            el('div', 'now-doing', now.doing),
        ),
        counter(now.count),
        paceBox(now.pace),
        el(
            'dl',
            'now-facts',
            ...now.facts.map(f => el('div', f.tone ?? '', el('dt', '', f.label), el('dd', '', f.value))),
        ),
        el('div', `now-alarm${now.alarms.length ? ' on' : ''}`, ...now.alarms.slice(0, 3).map(a => el('span', '', a))),
        el('div', 'now-next', el('span', '', next ?? ''), el('span', '', now.ends ?? '')),
    ];
}

type State = LiveEvents['now']['state'];
const LABELS: Readonly<Record<State, string>> = {
    playing: 'Right now',
    waiting: 'Waiting',
    stopped: 'Stopped',
    unread: 'Unknown',
};
/** The word over the title and its style: "Right now" only for what is. */
export function labelOf(
    reply: Pick<LiveEvents['now'], 'state' | 'quiet'>,
    connected: boolean,
): [style: string, words: string] {
    if (!connected) return ['quiet', 'Connection lost'];
    if (reply.quiet === null) return [reply.state, LABELS[reply.state]];
    const ago = reply.quiet < 100 ? `${reply.quiet} s` : `${Math.round(reply.quiet / 60)} min`;
    return ['quiet', `Last seen ${ago} ago`];
}
/** Whether what was said is of the live run the page shows; `runId` is null while it shows a past one. */
export const isOf = (reply: Pick<LiveEvents['now'], 'runId'> | null, runId: string | null): boolean =>
    runId !== null && reply?.runId === runId;

/** Draws the panel again if anything it says has changed. */
export function renderNow(runId: string | null, connected: boolean): void {
    const panel = document.getElementById('now')!;
    panel.hidden = !isOf(said, runId);
    if (panel.hidden || !said) return;
    const at = Date.now();
    const parts = draw(said.now, labelOf(said, connected), at);
    const html = parts.map(p => p.outerHTML).join('');
    if (html === drawn && panel.childElementCount) return;
    drawn = html;
    panel.replaceChildren(...parts);
}
