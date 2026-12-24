// The list of runs by conductor session, down the side of the page.
import { $, h } from './dom';
import type { RunSummary, SessionGroup } from './model';
import { follow, sessions, live, viewing, pickListed } from './state';
import { clock, dayClock, dur, STATUS, runStatus } from './words';

export function renderSessions() {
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
