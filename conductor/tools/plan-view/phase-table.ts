// Why each phase runs (its conditions, and what they read and answered), and where the plan's time and XP went.
import { h } from './dom';
import { openRun, planStats, type Selection, xpTotal } from './model';
import type { RunReply } from './server';
import { conditionReads, type PhaseConditions, phaseConditions, planUntil } from './source';
import { highlight } from './source-panel';
import { live, viewing, pickRun, shownEntry, phaseLogFor } from './state';
import { dur, compact, pct, rateText, xpText, badge, rates } from './words';

/** The viewed run's conditions, its phases' and its own until, read from its source once. */
let conditionsFor: {
    runId: string;
    conditions: Record<string, PhaseConditions | null>;
    until: string | null;
} | null = null;
export function conditionsOf(reply: RunReply): NonNullable<typeof conditionsFor> {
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
export function phaseTable(reply: RunReply): HTMLElement {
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
export const readText = (v: unknown) =>
    v === null ? 'unknown' : typeof v === 'object' ? JSON.stringify(v) : String(v);
