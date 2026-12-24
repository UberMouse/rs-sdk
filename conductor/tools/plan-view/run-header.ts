// The run shown: what it is, how it stands and what it got.
import { h } from './dom';
import { conditionsOf, readText } from './phase-table';
import type { RunReply } from './server';
import { follow, live, setFollow } from './state';
import { clock, dayClock, dur, xpText, deltaText, STATUS, badge, runStatus } from './words';

export function runHeader(reply: RunReply): HTMLElement {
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
