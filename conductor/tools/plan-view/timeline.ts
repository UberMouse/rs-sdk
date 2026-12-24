// The run's phase runs over time, a lane a phase.
import { h, s } from './dom';
import type { Run } from './model';
import { picked, pickRun } from './state';
import { clock, dur, type Status, STATUS, badge, phaseRunStatus } from './words';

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

export function timeline(run: Run): HTMLElement {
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
