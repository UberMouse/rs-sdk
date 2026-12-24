// One phase run, or a task's own run: its choice, its steps and its log.
import { type Child, h } from './dom';
import { lastEndTags, type PhaseLog, type Run, type Selection } from './model';
import { picked, pickRun, shownEntry, phaseLogFor } from './state';
import { clock, dur, num, badge, phaseRunStatus } from './words';

export function phasePanel(run: Run): HTMLElement {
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
