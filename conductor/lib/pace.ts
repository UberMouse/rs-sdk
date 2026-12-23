// Whether other players make a spot hopeless, judged by what the bot sees there and by nothing else: no list of monsters, no
// server's name. A plan's phase says what its work should pay (`Phase.pace`); while the phase runs at that spot the plan's pace
// memory measures it, waits included, and `PlanView.outpaced` tells the plan when to go elsewhere. The gate is a pure function
// (`paceVerdict`); the memory only counts. Two ways to be hopeless:
//
//   slow    of the last WINDOW_TICKS the XP paid for LOST_TICKS fewer than were spent, at the planned rate: a spot that pays nothing
//           shows after LOST_TICKS, one at half its rate after the whole window. And other players fought the spot's targets in at
//           least OTHERS_SHARE of it: slow without them is the bot's own fault, not the spot's.
//   taken   no XP at all for TAKEN_TICKS, with no free target in view and a player for every target in nearly all of them.
//
// What was measured lives as long as the job (a Slayer assignment): the plan clears it when the job changes. The process writes it
// beside the bank record, so a restart goes on counting (lib/pace-record.ts).
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { type Area, inArea } from './area';
import { PLAYER_TARGET_OFFSET } from './interrupts';
import { findSkill, totalXp } from './util';

/** What a phase's work at one spot should pay. */
export interface PaceSpec {
    /** The spot, unique in the plan. */
    key: string;
    /** The skill whose XP is the pay. */
    skill: string;
    /** One unit of the work (a kill): its XP and the ticks it takes on a spot of one's own. Absent: only `taken` is judged. */
    unit?: { xp: number; ticks: number };
    /** The NPCs worked on, by exact name (case-insensitive). */
    target: string;
    /** Where the work is; ticks outside it (the way in, a bank trip) do not count. */
    area: Area;
}

/** Ticks a counted slice of the window spans. */
export const SLICE_TICKS = 50;
/**
 * The window of the `slow` rule and the ticks lost in it that make a spot slow. Luck alone took windows of 600 ticks down to 37% of
 * the planned rate and none of 1,200 under 51% (every Slayer fight recorded on a server of one's own, 2026-12-22/23).
 */
export const WINDOW_TICKS = 1200;
export const LOST_TICKS = 600;
/** Other players fight the targets in at least this share of a slow window. */
export const OTHERS_SHARE = 0.5;
/** Ticks without XP, every target taken, that end the wait. */
export const TAKEN_TICKS = 100;
/** Of those ticks, the share in which no target was free and there was a player for each. */
export const TAKEN_SHARE = 0.9;
/** More ticks between two states than this are a gap (a lost connection), not work. */
const GAP_TICKS = 10;

/** Ticks of work, the XP they paid, and the ticks of them in which another player fought a target. */
export interface Slice {
    ticks: number;
    xp: number;
    others: number;
}

/** What the bot has seen at one spot. Plain data: it is written to disk as it is. */
export interface PaceSeen {
    /** The last slices, oldest first, the running one last. */
    slices: Slice[];
    /** Ticks since the last XP in any skill, and the ticks of them in which every target was taken. */
    quiet: { ticks: number; taken: number };
    /** The most targets seen at once: the spawns, as far as the bot can tell. */
    most: number;
}

export interface PaceVerdict {
    why: 'slow' | 'taken';
    /** XP a tick: measured over the window (0 for `taken`), and planned (undefined without a `unit`). */
    measured: number;
    planned?: number;
    /** The ticks it was judged over, and the share of them with other players at the targets. */
    ticks: number;
    others: number;
}

export const plannedRate = (spec: Pick<PaceSpec, 'unit'>): number | undefined =>
    spec.unit && spec.unit.xp / spec.unit.ticks;

/** The gate: whether what was seen at a spot says to leave it, and why. */
export function paceVerdict(spec: Pick<PaceSpec, 'unit'>, seen: PaceSeen): PaceVerdict | undefined {
    const planned = plannedRate(spec);
    const { quiet } = seen;
    if (quiet.ticks >= TAKEN_TICKS && quiet.taken >= TAKEN_SHARE * quiet.ticks)
        return { why: 'taken', measured: 0, planned, ticks: quiet.ticks, others: quiet.taken / quiet.ticks };
    const sum = seen.slices.reduce(
        (a, s) => ({ ticks: a.ticks + s.ticks, xp: a.xp + s.xp, others: a.others + s.others }),
        { ticks: 0, xp: 0, others: 0 },
    );
    if (planned === undefined || sum.ticks === 0) return undefined;
    const measured = sum.xp / sum.ticks;
    const others = sum.others / sum.ticks;
    return sum.ticks - sum.xp / planned >= LOST_TICKS && others >= OTHERS_SHARE
        ? { why: 'slow', measured, planned, ticks: sum.ticks, others }
        : undefined;
}

/** What one state shows of the spot: its targets, those free, and the other players there. */
export function sightOf(
    s: BotWorldState,
    spec: PaceSpec,
): { targets: number; free: number; players: number; fought: boolean } {
    const name = spec.target.toLowerCase();
    const targets = s.nearbyNpcs.filter(
        n => n.name.toLowerCase() === name && n.hp !== 0 && n.healthPercent !== 0 && inArea(spec.area, n),
    );
    const players = s.nearbyPlayers.filter(p => inArea(spec.area, p));
    const foughtBy = (n: NearbyNpc) =>
        players.some(
            p =>
                (p.combatTargetType === 'npc' && p.combatTargetIndex === n.index) ||
                n.targetIndex - PLAYER_TARGET_OFFSET === p.index,
        );
    const fought = targets.filter(foughtBy);
    return {
        targets: targets.length,
        free: targets.filter(n => !n.inCombat && !fought.includes(n)).length,
        players: players.length,
        fought: fought.length > 0,
    };
}

const standsIn = (area: Area, p: { worldX: number; worldZ: number; level: number }) =>
    inArea(area, { x: p.worldX, z: p.worldZ }) && (area.level === undefined || area.level === p.level);

export interface PaceMemory {
    /** A phase run starts, with what it is held to (undefined: nothing is measured until the next). */
    begin(spec: PaceSpec | undefined): void;
    observe(s: BotWorldState): BotWorldState;
    seen(key: string): PaceSeen | undefined;
    /** The job is over or another: nothing measured for it holds any more. */
    clear(): void;
}

/** What is kept of a job, by spot. */
export type PaceRecord = Record<string, PaceSeen>;

/** A pace memory, from what an earlier process measured of the same job. `onSlice` hears of the record each time a slice is full. */
export function paceMemory(kept: PaceRecord = {}, onSlice: (r: PaceRecord) => void = () => {}): PaceMemory {
    let record: PaceRecord = structuredClone(kept);
    let spec: PaceSpec | undefined;
    let last: { tick: number; xp: number; total: number } | undefined;

    const count = (seen: PaceSeen, at: PaceSpec, s: BotWorldState, ticks: number, xp: number, gained: boolean) => {
        const sight = sightOf(s, at);
        seen.most = Math.max(seen.most, sight.targets);
        const taken = sight.free === 0 && sight.players >= Math.max(1, seen.most);
        seen.quiet = gained
            ? { ticks: 0, taken: 0 }
            : { ticks: seen.quiet.ticks + ticks, taken: seen.quiet.taken + (taken ? ticks : 0) };
        let slice = seen.slices.at(-1);
        const full = slice !== undefined && slice.ticks >= SLICE_TICKS;
        if (!slice || full) seen.slices.push((slice = { ticks: 0, xp: 0, others: 0 }));
        slice.ticks += ticks;
        slice.xp += xp;
        slice.others += sight.fought ? ticks : 0;
        // The oldest slices go while the rest still make a window.
        let sum = seen.slices.reduce((n, x) => n + x.ticks, 0);
        while (sum - seen.slices[0]!.ticks >= WINDOW_TICKS) sum -= seen.slices.shift()!.ticks;
        if (full) onSlice(record);
    };

    return {
        begin(next) {
            spec = next;
            last = undefined;
        },
        observe(s) {
            const { player } = s;
            if (!spec || !player || s.tick === last?.tick) return s;
            const skill = findSkill(s, spec.skill);
            if (!skill || !standsIn(spec.area, player)) {
                last = undefined;
                return s;
            }
            const now = { tick: s.tick, xp: skill.experience, total: totalXp(s) };
            const ticks = last ? now.tick - last.tick : 0;
            if (last && ticks > 0 && ticks <= GAP_TICKS) {
                const seen = (record[spec.key] ??= { slices: [], quiet: { ticks: 0, taken: 0 }, most: 0 });
                count(seen, spec, s, ticks, now.xp - last.xp, now.total > last.total);
            }
            last = now;
            return s;
        },
        seen: key => record[key],
        clear() {
            if (Object.keys(record).length === 0) return;
            record = {};
            last = undefined;
            onSlice(record);
        },
    };
}
