// Every long trip of a bot's recorded runs, ranked by the ticks the best way open to the account at that moment would
// have saved: on foot, or by any teleport of the spellbook its level and quests allowed.
//
//   bun conductor/tools/long-walks.ts <bot | runs folder> [--min <ticks>] [--since <ISO>] [--until <ISO>]
//                                     [--to-leg <leg>] [--top <n>] [--json] [--root <checkout>]
//
// A trip runs from one stop (a bank, a shop, a chat, work on one tile) to the next, across phases and legs. --min is 80,
// --to-leg stops before that leg's first run. For each trip:
//   saves   its ticks less the best way's. The way is the walk planner's, five ticks a cast: a model, and what a fight, a
//           shut door or a detour round danger cost on the way is in it
//   runes   whether the best teleport's runes were in the pack, in the bank as last seen, or short
//   also at the legs that stood where the trip ends at another time, with the ticks between: could the errand ride along?
//   same way  other legs' trips between the same two places
// It cannot tell whether the errand was needed at all: read the row. Read-only; never connects to a bot.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { missingRunes, TELEPORT_NAMES, TELEPORTS, type TeleportName } from '../actions/teleport';
import { SPELL_QUESTS } from '../actions/walk/learned';
import { SPELL_CAST_TICKS } from '../actions/walk/spells';
import { walkAccount } from '../actions/walk/way';
import { parseRecording, recordingFile } from '../core/drivers/recording';
import { CONNECTORS, MAX_HOPS, type Tile } from '../lib/connectors';
import { REPO_ROOT } from '../lib/env';
import { alsoAt, sameWay, type Step, type Trip, trips } from '../lib/long-walks';
import { fail, findSkill, parseCli, totalXp } from '../lib/util';
import { nearestWay } from '../lib/walk-graph';
import { wildernessLevel } from '../lib/wilderness';
import { phasesOf, readLogs } from './lib/run-files';

const usage =
    'usage: bun conductor/tools/long-walks.ts <bot | runs folder> [--min <ticks>] [--since <ISO>] [--until <ISO>] [--to-leg <leg>] [--top <n>] [--json] [--root <checkout>]';
const str = { type: 'string' } as const;
const { values, positionals } = parseCli(
    { min: str, since: str, until: str, 'to-leg': str, top: str, json: { type: 'boolean' }, root: str },
    usage,
);
const [what] = positionals;
if (!what || positionals.length > 1) fail(usage, 2);
const number = (name: 'min' | 'top', none: number) => {
    const n = Number(values[name] ?? none);
    return n > 0 ? n : fail(`bad --${name} "${values[name]}"\n${usage}`, 2);
};
const time = (name: 'since' | 'until', none: number) => {
    const t = values[name] === undefined ? none : Date.parse(values[name]);
    return Number.isNaN(t) ? fail(`bad --${name} "${values[name]}"\n${usage}`, 2) : t;
};
const min = number('min', 80);
const top = number('top', Infinity);
const dir = what.includes('/') ? resolve(what) : join(values.root ?? REPO_ROOT, 'conductor/runs', what);
if (!existsSync(dir)) fail(`no ${dir}`, 2);

interface Seen {
    state: BotWorldState;
    /** The bank as last seen open. */
    bank: ReadonlyMap<string, number> | null;
}
const logs = readLogs(dir, time('since', 0), time('until', Infinity));
const phases = phasesOf(logs);
const steps: Step<Seen>[] = [];
let bank: Seen['bank'] = null;
let unread = 0;
/**
 * The bank once it shut: the last deposits and withdrawals go out with the close, and the server lists no bank after it, so
 * what the pack gained or lost since is taken off or put on.
 */
function afterClose(listed: ReadonlyMap<string, number>, was: BotWorldState, now: BotWorldState) {
    const out = new Map(listed);
    const move = (s: BotWorldState, sign: 1 | -1) => {
        for (const i of s.inventory) out.set(i.name, (out.get(i.name) ?? 0) + sign * i.count);
    };
    move(was, 1);
    move(now, -1);
    return new Map([...out].filter(([, n]) => n > 0));
}
/** What stands round the bot: most of a state, and nothing a way is judged on. */
const SCENE = {
    nearbyNpcs: [],
    nearbyLocs: [],
    nearbyPlayers: [],
    groundItems: [],
    gameMessages: [],
    recentDialogs: [],
};
const countAll = (s: BotWorldState) => s.inventory.reduce((n, i) => n + i.count, 0);
for (const l of logs) {
    if (l.isPlan) continue;
    const phase = phases.get(l.id)?.plan;
    if (values['to-leg'] && phase?.leg.split('/')[0] === values['to-leg']) break;
    let records;
    try {
        ({ records } = parseRecording(readFileSync(recordingFile(l.file))));
    } catch {
        unread++;
        continue;
    }
    // each field is the last one published: a whole copy a tick is gigabytes over a run
    const state: Record<string, unknown> = {};
    const task = l.id.replace(/^.{24}-/, '');
    const inRun = { leg: phase?.leg ?? `(${task})`, phase: phase?.phase ?? task, task, run: l.id };
    let was: BotWorldState | undefined;
    for (const r of records) {
        if (r.k !== 'p') continue;
        Object.assign(state, r.d, SCENE);
        for (const k of r.x ?? []) delete state[k];
        const s = { ...state } as unknown as BotWorldState;
        const p = s.player;
        if (!p || typeof s.tick !== 'number') continue;
        if (s.bank?.isOpen && s.bank.items.length)
            bank = s.bank.items.reduce(
                (m, i) => m.set(i.name, (m.get(i.name) ?? 0) + i.count),
                new Map<string, number>(),
            );
        else if (bank && was?.bank?.isOpen) bank = afterClose(bank, was, s);
        const step: Step<Seen> = {
            ...inRun,
            tick: s.tick,
            x: p.worldX,
            z: p.worldZ,
            level: p.level,
            counter: Boolean(s.bank?.isOpen || s.shop?.isOpen),
            dialog: Boolean(s.dialog?.isOpen),
            busy: p.animId !== -1 || (was !== undefined && (totalXp(s) > totalXp(was) || countAll(s) > countAll(was))),
            keep: { state: s, bank },
        };
        // a tick is published more than once: its last state counts, and a chat or a shop that any of them showed
        const same = steps.at(-1);
        if (same?.tick === s.tick) {
            step.counter ||= same.counter;
            step.dialog ||= same.dialog;
            step.busy ||= same.busy;
            steps[steps.length - 1] = step;
        } else steps.push(step);
        was = s;
    }
}
if (!steps.length) fail(`no recorded runs in ${dir}`, 2);

/** The Wilderness level above which the server refuses a teleport. */
const MAX_WILDERNESS = 20;
interface Best {
    how: 'foot' | TeleportName;
    ticks: number;
    runes?: 'pack' | 'bank' | 'short';
}
function runesAt({ state, bank: banked }: Seen, name: TeleportName): Best['runes'] {
    const spell = TELEPORTS[name];
    if (!missingRunes(state, spell).length) return 'pack';
    const all = spell.runes.every(r => {
        const held = state.inventory.filter(i => r.rune.test(i.name)).reduce((n, i) => n + i.count, 0);
        const stored = [...(banked ?? [])].filter(([n]) => r.rune.test(n)).reduce((n, [, c]) => n + c, 0);
        return held + stored >= r.count || !missingRunes(state, { ...spell, runes: [r] }).length;
    });
    return all ? 'bank' : 'short';
}
/** The ways open at the trip's start, the quickest first. */
function ways(t: Trip<Seen>): Best[] {
    const { state } = t.from.keep;
    const search = { account: walkAccount(state, []), connectors: CONNECTORS, maxHops: MAX_HOPS };
    const { x, z, level } = t.to;
    const goal: Tile[] = [{ x, z, level }];
    for (let dx = -2; dx <= 2; dx++)
        for (let dz = -2; dz <= 2; dz++) if (dx || dz) goal.push({ x: x + dx, z: z + dz, level });
    const ticksFrom = (from: Tile) => nearestWay(from, goal, search)?.runTicks;
    const out: Best[] = [];
    const foot = ticksFrom(t.from);
    if (foot !== undefined) out.push({ how: 'foot', ticks: Math.round(foot) });
    if (wildernessLevel(t.from.level, t.from.x, t.from.z) <= MAX_WILDERNESS)
        for (const name of TELEPORT_NAMES) {
            const quest = SPELL_QUESTS[name];
            if ((findSkill(state, 'Magic')?.baseLevel ?? 1) < TELEPORTS[name].level) continue;
            if (quest && !search.account.met?.has(`quest:${quest}`)) continue;
            const on = ticksFrom(TELEPORTS[name].dest);
            const runes = runesAt(t.from.keep, name);
            if (on !== undefined)
                out.push({ how: name, ticks: Math.round(on) + SPELL_CAST_TICKS, ...(runes && { runes }) });
        }
    return out.sort((a, b) => a.ticks - b.ticks);
}

const found = trips(steps, min);
const at = (s: Tile) => ({ x: s.x, z: s.z, level: s.level });
const rows = found
    .map(t => {
        const open = ways(t);
        // short of runes is no way open to it, but worth a line: the runes may have been for sale
        const best = open.find(w => w.runes !== 'short');
        const short = open[0]?.runes === 'short' ? open[0] : undefined;
        return {
            ticks: t.ticks,
            saves: best ? t.ticks - best.ticks : null,
            leg: t.to.leg,
            phase: t.to.phase,
            startedIn: `${t.from.leg}: ${t.from.phase}`,
            from: at(t.from),
            to: at(t.to),
            best: best ?? null,
            ...(short && { short }),
            foot: open.find(w => w.how === 'foot')?.ticks ?? null,
            ways: open,
            alsoAt: alsoAt(steps, t),
            sameWay: sameWay(found, t).map(o => ({ leg: o.to.leg, phase: o.to.phase, ticks: o.ticks })),
            run: t.to.run,
        };
    })
    .sort((a, b) => (b.saves ?? 0) - (a.saves ?? 0));
if (values.json) {
    console.log(JSON.stringify({ trips: rows, unread }, null, 1));
    process.exit(0);
}
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
console.log(
    `${rows.length} trips of ${min} ticks or more, ${sum(rows.map(r => r.ticks))} ticks; the best ways open save ${sum(rows.map(r => Math.max(0, r.saves ?? 0)))}${unread ? `; ${unread} runs without a recording left out` : ''}`,
);
const say = (t: { x: number; z: number; level: number }) => `(${t.x},${t.z}${t.level ? `,${t.level}` : ''})`;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
for (const r of rows.slice(0, top)) {
    const best = r.best
        ? `${r.best.how} ${r.best.ticks}${r.best.runes ? ` (runes: ${r.best.runes})` : ''}`
        : 'no way known';
    console.log(
        `\n${String(r.saves ?? '?').padStart(5)} saved of ${r.ticks}  ${r.leg}: ${r.phase}  ${say(r.from)} to ${say(r.to)}  best: ${best}${r.short ? `; ${r.short.how} ${r.short.ticks} but no runes` : ''}`,
    );
    if (r.startedIn !== `${r.leg}: ${r.phase}`) console.log(`        from ${r.startedIn}`);
    if (r.alsoAt.length)
        console.log(
            `        also at: ${r.alsoAt
                .slice(0, 5)
                .map(a => `${a.leg} ${signed(a.ticks)}`)
                .join(', ')}`,
        );
    if (r.sameWay.length)
        console.log(
            `        same way: ${r.sameWay
                .slice(0, 5)
                .map(a => `${a.leg}: ${a.phase} ${a.ticks}`)
                .join(', ')}`,
        );
}
