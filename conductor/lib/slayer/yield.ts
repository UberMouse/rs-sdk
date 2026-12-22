// What a Slayer task yields per tick, and when a slow one is worth a Turael reroll instead (the Chaeldar plan's `skipSlow`).
// Measured on the main account (Att/Str/Def 99, Dragon longsword, flicked where a prayer applies, 2026-12-21 slayer-chaeldar runs):
// rockslugs, cockatrice and pyrefiends from the plan logs (phase ticks over the task's kills), lesser and greater demons from
// the wiki/skills/slayer.md Karamja and Brimhaven figures. The Slayer XP a kill pays is the measured 10 x the monster's hitpoints
// (skill_slayer/scripts/slayer_task.rs2 check_progress_task, combat_xp_multiplier default 1000), as the pages record it (790 per
// lesser demon, 870 per greater demon, 270 per rockslug). A kind whose npc sets a non-default combat_xp_multiplier must be
// re-measured before it gets a KIND_YIELD row.

/** What one kind's task costs and pays: per kill, and the ticks the plan spends getting to the spot and back from it. */
export interface KindYield {
    /** Slayer XP one kill pays. */
    xp: number;
    /** Ticks one kill takes at the spot, respawn waits and the finisher included. */
    ticks: number;
    /** Ticks of the walks, boats and restock the task adds (to the spot and from it to Zanaris, beyond the walk any task makes to the master). */
    overhead: number;
    /** The plan rate the task is judged against, when judged on a newer one than REFERENCE_XP_PER_TICK. */
    reference?: number;
}

/**
 * The kinds with a measured rate. A kind with no row is never skipped (its rate is not known to be low). The fast kinds are kept
 * so the table shows what the floor leaves alone: cockatrice 16 xp/tick, pyrefiends 15, lesser demons 16, against rockslugs 4.3.
 */
export const KIND_YIELD: Readonly<Record<string, KindYield>> = {
    // 63 ticks a kill: seven spawns and a 30-tick respawn, the Bag of salt finisher; the way in is the Fremennik cave (via 200).
    rockslugs: { xp: 270, ticks: 63, overhead: 200 },
    // 55 kills in 1,248 ticks.
    cockatrice: { xp: 370, ticks: 23, overhead: 200 },
    // 56 kills in 1,699 ticks.
    pyrefiends: { xp: 450, ticks: 30, overhead: 120 },
    // 83 kills in 4,014 ticks; the boat in (83-152) and out (111), the walk from it (59).
    'lesser demons': { xp: 790, ticks: 48, overhead: 320 },
    // 14 kills in 1,146 ticks; sail-in 47, pay 60, walk 105, leave 113, sail-home 76.
    'greater demons': { xp: 870, ticks: 82, overhead: 400 },
    // 85 kills in 10,428 fight-sparse ticks (the 2026-12-21 18:22 run, +133,450 Slayer XP: 1,570 a kill, 12.8 xp/tick); the Taverley walk in from the bank ~300.
    'black demons': { xp: 1570, ticks: 123, overhead: 300 },
    // 17 kills in 1,599 ticks from the first kill on (100 ms ticks, 2026-12-21): 58 on the giant, 9 on wild dogs, 26 between fights. Brimhaven round trip: sail-in 47, pay 60, walk 105, leave 113, sail-home 76.
    'fire giants': { xp: 1110, ticks: 94, overhead: 400 },
    // 52 kills at 78 ticks from one to the next with the prayers flicked, no potions (100 ms ticks, 2026-12-21); the Taverley walk in from Falador ~300.
    hellhounds: { xp: 1160, ticks: 78, overhead: 300 },
    // Whole tasks ran 10.4-12.0 xp/tick (2026-12-22), under the 12.2 floor at the plan's 15.7/tick: rerolled from about 27 kills up.
    trolls: { xp: 900, ticks: 75, overhead: 800, reference: 15.7 },
};

/** Slayer XP per tick the plan makes over a whole cycle, assignment, walks and restocks included: 72k an hour (plan runs 2026-12-21/22: 58-77k, 9,000 ticks to the hour; wiki/skills/slayer.md), rounded down. */
export const REFERENCE_XP_PER_TICK = 8;
/** Ticks a reroll adds beyond the assignment trip every task makes: leave Zanaris 27, put the weapon back 2, walk to Turael ~300 (a Falador Teleport cuts it to ~100), his talk 26. 363 is the measured on-foot cost (before the Falador Teleport; ~190 with Water runes held), deliberately the conservative no-runes value as the bank may hold none (plan runs 2026-12-21/22, wiki/skills/slayer.md). */
export const REROLL_TICKS = 363;
/**
 * The task Turael hands back (his easy list), the median of the six rerolled tasks of the 2026-12-21 logs (1,114 ticks and 2,960 xp, rounded): dwarves 22 (3,520 xp,
 * 544 ticks), spiders 27 (1,350, 1,098), ghosts 42 (10,375, 1,620), dwarves 25 (4,000, 579), monkeys 40 (2,400, 1,130 + the boat), spiders 40 (2,000,
 * 1,516). Ticks of the fight and its walks, the reroll's own cost excluded (`REROLL_TICKS`).
 */
export const TURAEL_TASK = { ticks: 1100, xp: 3000 } as const;

export interface SkipVerdict {
    /** The task's kind and kills, as the figures below were computed for. */
    key: string;
    kills: number;
    /** Slayer XP and ticks of fighting the task, with its way in and out. */
    xp: number;
    ticks: number;
    /** xp / ticks. */
    rate: number;
    /** The rate a task of this length must beat to be worth fighting rather than rerolling (see `skipVerdict`). */
    floor: number;
    /** The plan rate it was judged against. */
    reference: number;
    /** The task is slow enough that the reroll pays. */
    skip: boolean;
}

/**
 * Whether a task of `kills` of `key` is worth fighting. Fighting it takes T ticks and pays X. Rerolling spends `REROLL_TICKS` and
 * the Turael task's `TURAEL_TASK.ticks` for `TURAEL_TASK.xp`, and works the rest of the T ticks at the reference rate: skip when
 *   X < TURAEL_TASK.xp + REFERENCE_XP_PER_TICK x (T - REROLL_TICKS - TURAEL_TASK.ticks),
 * that is, when the task's rate is under `floor` = that right side / T. The floor rises with the length of the task from 0 (a task
 * of under `REROLL_TICKS + TURAEL_TASK.ticks` is never worth the detour) toward `REFERENCE_XP_PER_TICK`, so only a kind paying well
 * under the reference (rockslugs) is skipped and nothing that pays 15 a tick is, at any length. The kind's overhead is charged in
 * full even for a task part-done at the spot (a deliberate approximation: it moves the kill count where a kind flips). Undefined for a kind with no measured rate.
 */
export function skipVerdict(key: string, kills: number): SkipVerdict | undefined {
    const y = KIND_YIELD[key];
    if (!y || kills <= 0) return undefined;
    const xp = kills * y.xp;
    const ticks = y.overhead + kills * y.ticks;
    const reference = y.reference ?? REFERENCE_XP_PER_TICK;
    const best = TURAEL_TASK.xp + reference * (ticks - REROLL_TICKS - TURAEL_TASK.ticks);
    return { key, kills, xp, ticks, rate: xp / ticks, floor: Math.max(0, best) / ticks, reference, skip: xp < best };
}

/** The line a skip decision writes to the run's log; `[slayer-skip]` is the tag to grep. */
export const SKIP_TAG = '[slayer-skip]';
export const skipNote = (v: SkipVerdict): string =>
    `${SKIP_TAG} ${v.key} x${v.kills}: ${v.rate.toFixed(1)} xp/tick (${v.xp} xp in ${v.ticks} ticks) under the ${v.floor.toFixed(1)} floor ` +
    `(reference ${v.reference}/tick, reroll ${REROLL_TICKS} ticks + a Turael task of ${TURAEL_TASK.ticks} ticks, ${TURAEL_TASK.xp} xp): rerolled at Turael`;
