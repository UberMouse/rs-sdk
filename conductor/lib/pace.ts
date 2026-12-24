// Whether other players make a spot hopeless, judged by what the bot sees there and by nothing else: no list of monsters, no
// server's name. A plan's phase says what its work should pay (`Phase.pace`); while the phase runs at that spot the plan's pace
// memory measures it, waits included, and `PlanView.outpaced` tells the plan when to go elsewhere. The gate is a pure function
// (`paceVerdict`); the memory only counts. Two ways to be hopeless:
//
//   slow    of the last WINDOW_TICKS the XP paid for LOST_TICKS fewer than were spent, at the planned rate: a spot that pays nothing
//           shows after LOST_TICKS, one at half its rate after the whole window; a phase may name its own two (`slow`). And other players fought the spot's targets in at
//           least OTHERS_SHARE of it: slow without them is the bot's own fault, not the spot's.
//   taken   no XP at all for TAKEN_TICKS, with no free target in view and a player for every target in nearly all of them; or for
//           twice as long in most of them (a respawn stands free for a tick or two before a rival has it).
//
// What was measured lives as long as the job (a Slayer assignment): the plan clears it when the job changes. That a spot was hopeless
// is kept for CROWD_KEPT_MS beyond it: the next job there is judged from that instead of being walked to. The process writes both
// beside the bank record, so a restart goes on counting (lib/pace-record.ts).
import type { BotWorldState, NearbyNpc, NearbyPlayer } from '../../sdk/types';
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
    /**
     * The `slow` rule's window, the ticks lost in it and the share of it with others there (default OTHERS_SHARE), for a job shorter than
     * WINDOW_TICKS or a spot with another price for leaving.
     */
    slow?: { window: number; lost: number; others?: number };
    /**
     * The NPCs worked on, by exact name (case-insensitive). Absent, the work is no fight (bones picked up off the map): every other
     * player in the area is then in its way, and only `slow` is judged.
     */
    target?: string;
    /** Codes of a phase run's end that say by themselves that others have the spot (an attack by a player): kept as a crowd that left no pay. */
    crowdedBy?: readonly string[];
    /** Where the work is; ticks outside it (the way in, a bank trip) do not count. */
    area: Area;
}

/** Ticks a counted slice of the window spans. */
export const SLICE_TICKS = 50;
/**
 * The window of the `slow` rule and the ticks lost in it that make a spot slow: what leaving costs. A Slayer reroll is 1,140 ticks and
 * pays 8,000 XP on the way, so it costs some 580 (slayer/yield.ts). Luck alone lost 482 at most in windows of 1,200 (every Slayer
 * fight recorded on a server of one's own, 2026-12-22/23), and took windows of 600 down to 37% of the planned rate.
 */
export const WINDOW_TICKS = 1200;
export const LOST_TICKS = 600;
/** Other players fight the targets in at least this share of a slow window. */
export const OTHERS_SHARE = 0.5;
/** Ticks without XP, every target taken, that end the wait. */
export const TAKEN_TICKS = 100;
/** Of those ticks, the share in which no target was free and there was a player for each. */
export const TAKEN_SHARE = 0.9;
/**
 * The same for a longer wait: six rivals on six Abyssal demons (2026-12-23) left the bot 340 ticks without XP, every demon taken in 83%
 * of them. The bot's own faults make long waits too, 114 ticks at the Hellhounds with nobody else there (2026-12-21: the run had ended
 * to drink a potion and stood out a fight still on), which is why the share counts and not the wait alone.
 */
export const DRY_TICKS = 200;
export const DRY_SHARE = 0.6;
/** Away from the spot (or from the game) for longer than this, the bot counts its quiet ticks there anew. */
const AWAY_TICKS = 100;
/** A crowd is taken to be there still for this long after it was last seen (wall clock: the players' time, not the server's ticks). */
export const CROWD_KEPT_MS = 2 * 60 * 60_000;
/** More ticks between two states than this are a gap (a lost connection), not work. */
export const GAP_TICKS = 10;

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

/** A spot found hopeless, and when it was last seen so (wall clock, ms). */
export interface Crowd extends PaceVerdict {
    at: number;
}

export const plannedRate = (spec: Pick<PaceSpec, 'unit'>): number | undefined =>
    spec.unit && spec.unit.xp / spec.unit.ticks;

const wasTaken = (quiet: PaceSeen['quiet'], least: number, share = TAKEN_SHARE) =>
    quiet.ticks >= least && quiet.taken >= share * quiet.ticks;
const takenVerdict = (spec: Pick<PaceSpec, 'unit'>, quiet: PaceSeen['quiet']): PaceVerdict => ({
    why: 'taken',
    measured: 0,
    planned: plannedRate(spec),
    ticks: quiet.ticks,
    others: quiet.taken / quiet.ticks,
});

/** The gate: whether what was seen at a spot says to leave it, and why. */
export function paceVerdict(spec: Pick<PaceSpec, 'unit' | 'slow'>, seen: PaceSeen): PaceVerdict | undefined {
    const planned = plannedRate(spec);
    const { quiet } = seen;
    if (wasTaken(quiet, TAKEN_TICKS) || wasTaken(quiet, DRY_TICKS, DRY_SHARE)) return takenVerdict(spec, quiet);
    const sum = seen.slices.reduce(
        (a, s) => ({ ticks: a.ticks + s.ticks, xp: a.xp + s.xp, others: a.others + s.others }),
        { ticks: 0, xp: 0, others: 0 },
    );
    if (planned === undefined || sum.ticks === 0) return undefined;
    const measured = sum.xp / sum.ticks;
    const others = sum.others / sum.ticks;
    return sum.ticks - sum.xp / planned >= (spec.slow?.lost ?? LOST_TICKS) &&
        others >= (spec.slow?.others ?? OTHERS_SHARE)
        ? { why: 'slow', measured, planned, ticks: sum.ticks, others }
        : undefined;
}

const fights = (p: NearbyPlayer, n: NearbyNpc) =>
    (p.combatTargetType === 'npc' && p.combatTargetIndex === n.index) ||
    n.targetIndex - PLAYER_TARGET_OFFSET === p.index;

/** What one state shows of the spot: its targets, those free, the other players there (shooting in from outside it included), and whether they are at the work. */
export function sightOf(
    s: BotWorldState,
    spec: PaceSpec,
): { targets: number; free: number; players: number; fought: boolean } {
    if (spec.target === undefined) {
        const players = s.nearbyPlayers.filter(p => inArea(spec.area, p)).length;
        return { targets: 0, free: 0, players, fought: players > 0 };
    }
    const name = spec.target.toLowerCase();
    const targets = s.nearbyNpcs.filter(
        n => n.name.toLowerCase() === name && n.hp !== 0 && n.healthPercent !== 0 && inArea(spec.area, n),
    );
    const players = s.nearbyPlayers.filter(p => inArea(spec.area, p) || targets.some(n => fights(p, n)));
    const fought = targets.filter(n => players.some(p => fights(p, n)));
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
    /** The phase run is over. One that failed without any of the pay at a spot wholly taken found a crowd, though it did not wait TAKEN_TICKS. */
    end(result: { status: string; code?: string; xpGained: Readonly<Record<string, number>> }): void;
    observe(s: BotWorldState): BotWorldState;
    seen(key: string): PaceSeen | undefined;
    /** The spot was found hopeless, in this job or one before it, and not too long ago. */
    crowd(key: string): Crowd | undefined;
    /** The job is over or another: nothing measured for it holds any more, only the crowds found. */
    clear(): void;
    /** The plans' counts that outlive a run (`PlanDef.keptCounts`), as the last ones left them. */
    keptCounts(): Readonly<Record<string, number>>;
    keepCount(name: string, n: number): void;
    /** The bot was away too long for any of it to hold, the crowds included: each spot is judged from what it sees there next. The kept counts stay. */
    forget(): void;
}

/** What is kept, by spot: what the present job measured, and the crowds of this one and those before it. */
export interface PaceRecord {
    spots: Record<string, PaceSeen>;
    crowds: Record<string, Crowd>;
    /** What `PlanDef.keptCounts` names, as last counted: it holds until the account is another. */
    counts?: Record<string, number>;
}
export const NO_PACE: PaceRecord = { spots: {}, crowds: {} };
export const crowdHolds = (c: Crowd, now: number): boolean => now >= c.at && now - c.at <= CROWD_KEPT_MS;

/** A pace memory, from what an earlier process kept. `onChange` hears of the record each time a slice is full or a crowd is found. */
export function paceMemory(
    kept: PaceRecord = NO_PACE,
    onChange: (r: PaceRecord) => void = () => {},
    clock: () => number = Date.now,
): PaceMemory {
    const record: PaceRecord = structuredClone(kept);
    /** The tick each spot was last counted at by this process. */
    const countedAt = new Map<string, number>();
    let spec: PaceSpec | undefined;
    let last: { tick: number; xp: number; total: number } | undefined;
    /** This phase run has counted a tick at the spot. */
    let counted = false;

    const count = (seen: PaceSeen, at: PaceSpec, s: BotWorldState, ticks: number, xp: number, gained: boolean) => {
        const sight = sightOf(s, at);
        const before = countedAt.get(at.key);
        // Who held the spot before the bot was away says nothing of who does now.
        if (before === undefined || s.tick - before > AWAY_TICKS) seen.quiet = { ticks: 0, taken: 0 };
        countedAt.set(at.key, s.tick);
        seen.most = Math.max(seen.most, sight.targets);
        const taken = at.target !== undefined && sight.free === 0 && sight.players >= Math.max(1, seen.most);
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
        while (sum - seen.slices[0]!.ticks >= (at.slow?.window ?? WINDOW_TICKS)) sum -= seen.slices.shift()!.ticks;
        const verdict = paceVerdict(at, seen);
        const found = verdict !== undefined && record.crowds[at.key] === undefined;
        if (verdict) record.crowds[at.key] = { ...verdict, at: clock() };
        // As many ticks as would have shown a dead spot, and it pays: whoever was there has gone.
        else if (sum >= (at.slow?.lost ?? LOST_TICKS)) delete record.crowds[at.key];
        if (full || found) onChange(record);
    };

    return {
        begin(next) {
            spec = next;
            last = undefined;
            counted = false;
        },
        end({ status, code, xpGained }) {
            if (spec && code !== undefined && spec.crowdedBy?.includes(code)) {
                const none = { ticks: 0, taken: 0 };
                record.crowds[spec.key] = { ...takenVerdict(spec, none), others: 0, at: clock() };
                onChange(record);
            }
            // Counted there by this run: the ticks an earlier one left say nothing of a run that failed on the way.
            const quiet = spec && counted ? record.spots[spec.key]?.quiet : undefined;
            if (spec && quiet && status === 'failed' && !xpGained[spec.skill] && wasTaken(quiet, SLICE_TICKS)) {
                record.crowds[spec.key] = { ...takenVerdict(spec, quiet), at: clock() };
                onChange(record);
            }
            spec = undefined;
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
                const seen = (record.spots[spec.key] ??= { slices: [], quiet: { ticks: 0, taken: 0 }, most: 0 });
                count(seen, spec, s, ticks, now.xp - last.xp, now.total > last.total);
                counted = true;
            }
            last = now;
            return s;
        },
        seen: key => record.spots[key],
        crowd(key) {
            const c = record.crowds[key];
            return c && crowdHolds(c, clock()) ? c : undefined;
        },
        clear() {
            if (Object.keys(record.spots).length === 0) return;
            record.spots = {};
            last = undefined;
            onChange(record);
        },
        keptCounts: () => record.counts ?? {},
        keepCount(name, n) {
            record.counts = { ...record.counts, [name]: n };
            onChange(record);
        },
        forget() {
            record.spots = {};
            record.crowds = {};
            last = undefined;
            onChange(record);
        },
    };
}
