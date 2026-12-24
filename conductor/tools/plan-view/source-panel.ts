// The copy of the plan that ran, the asked phase marked.
import { type Child, h } from './dom';
import type { RunReply } from './server';
import { sourceLine } from './source';
import { viewing, sourcePhase, pointAt } from './state';

export function sourcePanel(reply: RunReply): HTMLElement {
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

/** What the source was last scrolled to, so a redraw leaves it where the viewer scrolled it since. */
let scrolledTo = '';
export function highlight(phase: string) {
    scrolledTo = '';
    pointAt(phase);
}
/** After a redraw: the source where it was at `scroll`, or at the marked phase when that is another. */
export function keepSource(main: HTMLElement, scroll: number | null) {
    const src = main.querySelector('.source');
    if (!src) return;
    const key = `${viewing?.run.runId}:${sourcePhase}`;
    if (scroll !== null && scrolledTo === key) src.scrollTop = scroll;
    else {
        main.querySelector('.source .hl')?.scrollIntoView({ block: 'center' });
        scrolledTo = key;
    }
}
