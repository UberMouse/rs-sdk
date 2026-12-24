// The split timer's counting: a run's ticks (splits.ts) against the reference run, section by section. Pure.
//
// The counting rule:
// 1. Every tick belongs to one section, by the leg it was played in (split-sections.ts).
// 2. A section is given credit for what it has got done: the ticks the reference had needed to get as far. For a skill
//    that is read off the reference's XP curve; for a quest or an errand it is that leg's ticks once it is done, and up to
//    the last phase done before that.
// 3. Behind (+) or ahead (-) = its ticks less its credit. The run's figure is the sum of its sections', and the projected
//    end is the reference's end plus that figure: what is left is taken to go as it did in the reference.
// 4. Work not done earns no credit, so a leg skipped, put off or stopped half way is never time won. What the run turned
//    out not to need is settled when its section closes, with its goal reached and no leg of it open.
// 5. Work done again costs its ticks and earns nothing twice.
import { levelForXp } from '../../lib/xp';
import { isMain, legName, type Section, SECTIONS, sectionsOf, STANDS_FOR } from './split-sections';
import { AIM_TICKS, type RunCount, TARGET_TICKS, type TrailPoint, type Xp } from './splits';

/** Ticks used, at an XP (a curve) or at the first end of a phase (a leg's steps). */
export type Curve = [xp: number, ticks: number][];
export type Steps = [phase: string, ticks: number][];

/** A finished run to compare with: its ticks, and each leg's, in the order it first played them; they add up to `ticks`. */
export interface ReferenceRun {
    name: string;
    ticks: number;
    legs: [leg: string, ticks: number][];
    /** By section: the ticks of its main legs against its XP. */
    curves?: Record<string, Curve>;
    /** By leg: the phases of its plan in the order they first ended. */
    steps?: Record<string, Steps>;
}

/** How a plan of a leg ended. `open`: it hasn't, or it was stopped from outside. `passed`: in a dead end the route goes on after, its goal unmet. */
export interface LegRunEnd {
    leg: string;
    /** A prep of the leg, not its own plan. */
    prep: boolean;
    status: 'done' | 'passed' | 'failed' | 'open';
}

export interface PaceInput {
    bot: string;
    /** The route's legs, in order. */
    route: string[];
    references: ReferenceRun[];
    count: RunCount;
    /** Every plan run of a leg, in order. */
    runs: LegRunEnd[];
    /** The route has ended with nothing left to do. */
    complete: boolean;
}

/**
 * - playing: the clock is on it; stopped: the same with the bot out of the world.
 * - paused: begun, not done, and something else is being played.
 * - skipped: never played, and the route has gone past it.
 */
export type SplitState = 'done' | 'playing' | 'stopped' | 'paused' | 'skipped' | 'todo';

export const isHere = (state: SplitState) => state === 'playing' || state === 'stopped';

export interface LegRow {
    leg: string;
    name: string;
    state: SplitState;
    ticks: number;
    /** The reference's ticks for this leg; null when it never played it. */
    reference: number | null;
    /** Behind (+) or ahead (-) for the leg by itself; null where it is counted by the section's XP, or not yet known. */
    behind: number | null;
    /** Times its own plan was started. */
    tries: number;
}

export interface SectionRow {
    id: string;
    name: string;
    state: SplitState;
    ticks: number;
    /** The reference's ticks for the whole section. */
    reference: number;
    /** What of those its work so far is worth. */
    credit: number;
    /** ticks - credit; 0 for a section to come. */
    behind: number;
    /**
     * What the figure of the section being played goes by: XP, or the finished steps of its leg. `end`: the reference has
     * nothing to compare with before the leg's end. `new`: it never played this leg. `over`: the split was done
     * already. Null: not being played.
     */
    basis: 'xp' | 'steps' | 'end' | 'new' | 'over' | null;
    /** Ticks that may still pass before the figure moves: the run is not behind before the next step or XP is due. */
    grace: number;
    /**
     * The leg being played, or all the section's legs of its skill together: behind (+) or ahead (-), the reference's ticks,
     * and where it ends if it goes on as it has so far, null while there is too little to say. The section's other legs
     * are in `behind` alone. Null: not being played.
     */
    here: { behind: number; reference: number; projected: number | null } | null;
    /** Its skills' levels now. */
    levels: [skill: string, level: number][];
    /** XP this section had less (+) or more (-) than the reference when it began, where that matters. */
    shortOf: number;
    /** Done in fewer ticks than in any reference run. */
    gold: boolean;
    legs: LegRow[];
}

export interface PaceView {
    reference: { name: string; ticks: number };
    sections: SectionRow[];
    ticks: number;
    /** The sum of the sections' `behind`, and `before`. */
    behind: number;
    /** The reference's end + `behind`. */
    projected: number;
    /** What that leaves under TARGET_TICKS, and under AIM_TICKS. */
    room: number;
    aimRoom: number;
    /** The section being played, or stood in. */
    current: string | null;
    done: number;
    /** An account that came with ticks: those against the reference's for the sections it came with. */
    before: number | null;
    /** Sections before the first one these logs hold: taken as level with the reference where no playtime tells. */
    unseen: number;
}

/** An XP figure may stand this long before the clock runs on it: a progress line comes every 75 ticks. */
const XP_GRACE = 100;
/** A projection needs this much of the reference's section behind it: ticks, and a share where the section names none. */
const PROJECT_TICKS = 300;
const PROJECT_FROM = 0.04;
/** An XP difference at a section's start under this share of the section is not worth a word. */
const SHORT_SHARE = 0.03;

const sum = (ns: Iterable<number>) => [...ns].reduce((a, b) => a + b, 0);

// ---- how far a run got, and when: for the run shown and for the reference alike ----

/** The XP that measures a section: its skills', up to the goal. */
const measure = (s: Section, xp: Xp) => sum((s.skills ?? []).map(k => Math.min(xp[k] ?? 0, s.goal ?? Infinity)));

export interface Progress {
    /** By section: its main legs' ticks against its XP, from their start. */
    curves: Map<string, Curve>;
    /** By leg: when each phase of it first ended. */
    steps: Map<string, Steps>;
    /** The last XP known. */
    xp: Xp;
}

/** Folds the clock's trail into every section's curve and every leg's steps. */
export function progressOf(trail: readonly TrailPoint[], sections: ReadonlyMap<string, Section>): Progress {
    const curves = new Map<string, Curve>();
    const steps = new Map<string, Steps>();
    const played = new Map<string, number>();
    const mainTicks = new Map<string, number>();
    let xp: Xp = {};
    for (const p of trail) {
        const s = sections.get(p.leg)!;
        const main = isMain(s, p.leg);
        if (main) mainTicks.set(s.id, (mainTicks.get(s.id) ?? 0) + p.ticks - (played.get(p.leg) ?? 0));
        played.set(p.leg, p.ticks);
        if (p.phase) {
            const of = steps.get(p.leg) ?? [];
            steps.set(p.leg, of);
            if (!of.some(([phase]) => phase === p.phase)) of.push([p.phase, p.ticks]);
        }
        if (!p.xp) continue;
        xp = p.xp;
        if (!s.skills || (!main && !curves.has(s.id))) continue;
        const curve = curves.get(s.id) ?? [];
        curves.set(s.id, curve);
        curve.push([measure(s, xp), mainTicks.get(s.id) ?? 0]);
    }
    return { curves, steps, xp };
}

/** The ticks a curve had used when it last stood at `xp`: straight between its points, its ends beyond them. */
export function ticksAt(curve: Curve, xp: number): number {
    const i = curve.findLastIndex(([x]) => x <= xp);
    if (i < 0) return 0;
    const [x, t] = curve[i]!;
    const next = curve[i + 1];
    return next ? t + ((next[1] - t) * (xp - x)) / (next[0] - x) : t;
}

/** The fewest of a curve's points that keep it within `off` ticks: the farthest one out is kept, on and on. */
export function thin(curve: Curve, off: number): Curve {
    if (curve.length < 3) return curve;
    const [first, last] = [curve[0]!, curve.at(-1)!];
    const slope = (last[1] - first[1]) / (last[0] - first[0] || 1);
    let worst = 0;
    let at = 0;
    for (const [i, [x, t]] of curve.entries()) {
        const d = Math.abs(t - first[1] - slope * (x - first[0]));
        if (d > worst) [worst, at] = [d, i];
    }
    if (worst <= off) return [first, last];
    return [...thin(curve.slice(0, at + 1), off).slice(0, -1), ...thin(curve.slice(at), off)];
}

// ---- credit ----

interface Credit {
    credit: number;
    grace: number;
}

/**
 * What a leg under way is worth against the reference's `total` ticks: its ticks up to the furthest step done here too,
 * and the time since then, for as long as the next step took it. A step counts as reached once half of those before it
 * were done as well: some phases come at any time.
 */
function stepCredit(ticks: number, mine: Steps, theirs: Steps, total: number): Credit {
    const at = new Map(mine);
    let [reached, done, latest, since] = [0, 0, 0, 0];
    for (const [i, [phase, t]] of theirs.entries()) {
        const when = at.get(phase);
        if (when === undefined) continue;
        done++;
        latest = Math.max(latest, when);
        if (done * 2 > i) [reached, since] = [t, latest];
    }
    const next = theirs.find(([, t]) => t > reached)?.[1] ?? total;
    const used = Math.min(ticks - since, next - reached);
    return { credit: Math.min(total, reached + used), grace: next - reached - used };
}

/** The same for main legs, by XP. */
function xpCredit(ticks: number, mine: Curve, theirs: Curve | undefined, total: number): Credit {
    const [x, at] = mine.at(-1) ?? [0, 0];
    const gained = mine.length > 0 && x > mine[0]![0];
    if (!theirs || !gained) {
        // nothing gained yet, or nothing to compare with: as long as the reference took to its first XP, or to its end
        const allowed = theirs ? Math.min(total, ticksAt(theirs, x)) : total;
        const credit = Math.min(ticks, allowed);
        return { credit, grace: allowed - credit };
    }
    const reached = Math.min(total, ticksAt(theirs, x));
    const allowed = Math.min(XP_GRACE, total - reached);
    const used = Math.min(ticks - at, allowed);
    return { credit: reached + used, grace: allowed - used };
}

/** Ticks spent here for each tick of the reference, since both were training; null while that is too little to go by. */
function rate(mine: Curve, theirs: Curve, least: number): number | null {
    const from = Math.max(mine[0]![0], theirs[0]![0]);
    const [x, at] = mine.at(-1)!;
    const worth = ticksAt(theirs, x) - ticksAt(theirs, from);
    return worth < Math.max(PROJECT_TICKS, least) ? null : (at - ticksAt(mine, from)) / worth;
}

// ---- the sections ----

/** The run against the best reference that is not itself; null without one. */
export function pace(input: PaceInput): PaceView | null {
    const { count, runs, route, complete } = input;
    const references = input.references.filter(r => r.name !== input.bot);
    const best = references.reduce<ReferenceRun | null>((a, r) => (a && a.ticks <= r.ticks ? a : r), null);
    if (!best) return null;

    const theirs = new Map(best.legs);
    const works = Object.keys(count.legs);
    const home = sectionsOf([...new Set([...works, ...route, ...theirs.keys()])], route);
    const mine = progressOf(count.trail, home);
    const own = Map.groupBy(
        runs.filter(r => !r.prep),
        r => r.leg,
    );
    const current = count.current === null ? null : home.get(count.current)!;
    const place = (work: string) => route.indexOf(work.split('/')[0]!);
    const furthest = Math.max(...works.map(place));

    const reached = (s: Section): boolean => {
        if (complete) return true;
        if (s.closedBy) return works.some(w => home.get(w)!.id === s.closedBy);
        if (!s.skills) return true;
        if (s.skills.every(k => (mine.xp[k] ?? 0) >= s.goal!)) return true;
        return (s.last ?? []).some(leg => own.get(leg)?.at(-1)?.status === 'done');
    };
    const goals = new Map(SECTIONS.map(s => [s.id, reached(s)]));

    /** The plan played last has not ended, or was cut off. */
    const underWay = !complete && runs.at(-1)?.status === 'open' && runs.at(-1)!.leg === count.current?.split('/')[0];

    /** A leg played, by its plans' ends. */
    const stateOf = (work: string): SplitState => {
        const leg = work.split('/')[0]!;
        const last = own.get(leg)?.at(-1);
        // a prep after the leg's own plan was done is the leg started again
        const again = last !== undefined && runs.findLast(r => r.leg === leg) !== last;
        const here = work === count.current && !complete;
        const s = home.get(work)!;
        if (isMain(s, work))
            return here && (underWay || !goals.get(s.id)) ? standing() : goals.get(s.id) ? 'done' : 'paused';
        if (complete || (last?.status === 'done' && !again)) return 'done';
        if (here) return standing();
        // left in a dead end: what it had still to do is settled with its section's goal
        if (last?.status === 'passed' && s.skills && goals.get(s.id)) return 'done';
        // Stopped from outside, and the route went on to a later leg: a route starts at its first leg not met, so this was.
        const cutOff = last?.status === 'open' ? runs.lastIndexOf(last) : runs.length;
        return runs.slice(cutOff + 1).some(r => place(r.leg) > place(leg)) ? 'done' : 'paused';
    };
    const standing = (): SplitState => (count.ticking ? 'playing' : 'stopped');
    const states = new Map(works.map(w => [w, stateOf(w)]));
    // The first leg left open. The route leaves out a leg it finds met without a word, so one passed by was met; but what
    // comes after an open leg may be waiting for that one.
    const isOpen = (w: string) => {
        const s = home.get(w)!;
        return isMain(s, w) ? !s.closedBy && !goals.get(s.id) : states.get(w) !== 'done';
    };
    const openAt = Math.min(...works.filter(isOpen).map(place), Infinity);
    const passedBy = (leg: string) => complete || (place(leg) < furthest && place(leg) < openAt);

    const first = SECTIONS.findIndex(s => works.some(w => home.get(w) === s));
    let settled = 0;
    const sections = SECTIONS.map((s): SectionRow => {
        const played = works.filter(w => home.get(w) === s);
        const reference = sum(best.legs.filter(([leg]) => home.get(leg) === s).map(([, t]) => t));
        const mainTotal = sum(best.legs.filter(([leg]) => home.get(leg) === s && isMain(s, leg)).map(([, t]) => t));
        const mainTicks = sum(played.filter(w => isMain(s, w)).map(w => count.legs[w]!));
        const ticks = sum(played.map(w => count.legs[w]!));

        // the other legs, each with the ones that stand in for it
        const others = [...played, ...best.legs.map(([leg]) => leg).filter(leg => home.get(leg) === s)]
            .filter(w => !isMain(s, w))
            .map(w => STANDS_FOR[w] ?? w);
        const units = [...new Set(others)].map(leg => {
            const doing = played.filter(w => (STANDS_FOR[w] ?? w) === leg);
            const last = doing
                .toSorted((a, b) => runs.findLastIndex(r => r.leg === a) - runs.findLastIndex(r => r.leg === b))
                .at(-1);
            const spent = sum(doing.map(w => count.legs[w]!));
            const total = theirs.get(leg) ?? null;
            const names = [leg, ...Object.keys(STANDS_FOR).filter(l => STANDS_FOR[l] === leg)];
            const state: SplitState = last ? states.get(last)! : names.some(passedBy) ? 'skipped' : 'todo';
            const all = { credit: total ?? 0, grace: 0 };
            const steps = best.steps?.[leg] ?? [];
            const c =
                state === 'done'
                    ? all
                    : !last || total === null
                      ? { credit: 0, grace: 0 }
                      : stepCredit(spent, doing.length > 1 ? [] : (mine.steps.get(last) ?? []), steps, total);
            const basis = total === null ? 'new' : steps.length ? 'steps' : 'end';
            return { leg: last ?? leg, state, ticks: spent, total, basis: basis as SectionRow['basis'], ...c };
        });
        const unsettled = units.some(u => u.state !== 'done' && u.state !== 'skipped');
        const closed = complete || (goals.get(s.id)! && !unsettled);
        if (closed) settled++;

        const curve = mine.curves.get(s.id) ?? [];
        const curveOfBest = best.curves?.[s.id];
        const main = xpCredit(mainTicks, curve, curveOfBest, mainTotal);
        const credit = closed ? reference : ticks === 0 ? 0 : main.credit + sum(units.map(u => u.credit));
        const here = current === s;
        const state: SplitState =
            here && (underWay || !closed)
                ? standing()
                : closed
                  ? played.length
                      ? 'done'
                      : 'skipped'
                  : played.length
                    ? 'paused'
                    : 'todo';
        const running = units.find(u => u.leg === count.current);
        const inMain = here && isMain(s, count.current!);
        const per =
            curve.length && curveOfBest ? rate(curve, curveOfBest, (s.projectFrom ?? PROJECT_FROM) * mainTotal) : null;
        const begun = curve[0]?.[0] ?? 0;
        const theirStart = curveOfBest?.[0]?.[0] ?? 0;
        const short = theirStart - begun;
        const span = (curveOfBest?.at(-1)?.[0] ?? 0) - theirStart;
        return {
            id: s.id,
            name: s.name,
            state,
            ticks,
            reference,
            credit: Math.round(credit),
            behind: ticks - Math.round(credit),
            basis: !isHere(state)
                ? null
                : closed
                  ? 'over'
                  : inMain
                    ? curveOfBest
                        ? 'xp'
                        : 'end'
                    : (running?.basis ?? null),
            grace: closed || !here ? 0 : Math.floor(inMain ? main.grace : (running?.grace ?? 0)),
            here: !isHere(state)
                ? null
                : inMain
                  ? {
                        behind: mainTicks - Math.round(closed ? mainTotal : main.credit),
                        reference: mainTotal,
                        projected:
                            closed || per === null ? null : Math.round(mainTicks + (mainTotal - main.credit) * per),
                    }
                  : {
                        behind: running ? running.ticks - Math.round(running.credit) : 0,
                        reference: running?.total ?? 0,
                        projected: null,
                    },
            levels: !played.length
                ? []
                : (s.skills ?? []).map(k => [k, levelForXp(Math.min(mine.xp[k] ?? 0, s.goal ?? Infinity))]),
            shortOf: curve.length && Math.abs(short) > SHORT_SHARE * span ? short : 0,
            gold:
                state === 'done' && !s.closedBy && !count.before && references.every(r => ticks < ticksIn(r, s, route)),
            legs: rows(s, played),
        };

        function rows(section: Section, playedHere: string[]): LegRow[] {
            const mains: LegRow[] = playedHere
                .filter(w => isMain(section, w))
                .map(w => ({
                    leg: w,
                    name: legName(w),
                    state: states.get(w)!,
                    ticks: count.legs[w]!,
                    reference: theirs.get(w) ?? null,
                    behind: null,
                    tries: 0,
                }));
            // a skill still to come shows the legs that trained it in the reference
            if (!mains.length && !closed)
                for (const [leg, t] of best!.legs)
                    if (home.get(leg) === section && isMain(section, leg))
                        mains.push({
                            leg,
                            name: legName(leg),
                            state: 'todo',
                            ticks: 0,
                            reference: t,
                            behind: null,
                            tries: 0,
                        });
            if (mains.length === 1 && mainTicks)
                mains[0]!.behind = Math.round(mainTicks - (closed ? mainTotal : main.credit));
            const rest = units.map((u): LegRow => ({
                leg: u.leg,
                name: legName(u.leg),
                state: u.state,
                ticks: u.ticks,
                reference: u.total,
                behind: u.ticks ? Math.round(u.ticks - u.credit) : null,
                tries: 0,
            }));
            const order = (r: LegRow) => (place(r.leg) < 0 ? Infinity : place(r.leg));
            return [...mains, ...rest]
                .map(r => ({
                    ...r,
                    tries: own.get(r.leg)?.length ?? 0,
                }))
                .sort((a, b) => order(a) - order(b));
        }
    });

    // An account that came with work done: what the reference took for it stands against the playtime it came with. A skill
    // not yet at its goal is still to come.
    const xpKnown = Object.keys(mine.xp).length > 0;
    const missing = sections
        .slice(0, Math.max(first, 0))
        .filter((s, i) => s.ticks === 0 && (goals.get(s.id)! || SECTIONS[i]!.closedBy !== undefined || !xpKnown));
    for (const s of missing) Object.assign(s, { state: 'skipped', credit: 0, behind: 0 });
    const came = count.before ? count.before - sum(missing.map(s => s.reference)) : 0;

    const behind = sum(sections.map(s => s.behind)) + came;
    const projected = best.ticks + behind;
    return {
        reference: { name: best.name, ticks: best.ticks },
        sections,
        ticks: count.ticks,
        behind,
        projected,
        room: TARGET_TICKS - projected,
        aimRoom: AIM_TICKS - projected,
        current: complete ? null : (current?.id ?? null),
        done: settled + missing.filter(s => !goals.get(s.id)).length,
        before: count.before ? came : null,
        unseen: missing.length,
    };
}

/** A reference's ticks in a section. */
function ticksIn(r: ReferenceRun, s: Section, route: string[]): number {
    const home = sectionsOf(
        r.legs.map(([leg]) => leg),
        route,
    );
    return sum(r.legs.filter(([leg]) => home.get(leg) === s).map(([, t]) => t));
}

/** The view `n` ticks later, for a page that ticks on between two answers. */
export function advance(v: PaceView, leg: string | null, n: number): PaceView {
    if (!v.current || leg === null || n <= 0) return v;
    let more = 0;
    const sections = v.sections.map((s): SectionRow => {
        if (s.id !== v.current) return s;
        more = Math.max(0, n - s.grace);
        return {
            ...s,
            ticks: s.ticks + n,
            credit: s.credit + n - more,
            behind: s.behind + more,
            grace: Math.max(0, s.grace - n),
            here: s.here && { ...s.here, behind: s.here.behind + more },
            legs: s.legs.map(r =>
                r.leg === leg ? { ...r, ticks: r.ticks + n, behind: r.behind === null ? null : r.behind + more } : r,
            ),
        };
    });
    const [behind, projected] = [v.behind + more, v.projected + more];
    return { ...v, sections, ticks: v.ticks + n, behind, projected, room: v.room - more, aimRoom: v.aimRoom - more };
}
