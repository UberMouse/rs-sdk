// What a Slayer task yields per tick, and when a slow one is worth a Turael reroll instead (the Chaeldar plan's `skipSlow`).
// Every kind is judged against one number, the plan's own long-run rate, which itself depends on which kinds are fought: the two
// were solved together over Chaeldar's and Turael's lists (the odds of slayer_task.rs2's walk down each list) with the rows below.
// A kill's by-products count as ticks saved: the bones buried are Prayer the route need not train, the coins, herbs and runes picked up
// are not earned elsewhere. They come off the kill's ticks (`netTicks`), so the average is Slayer XP per tick the task really costs.
// Measured on the main account (Att/Str 99, Dragon longsword, flicked where a prayer applies) from the 2026-12-22 plan logs: a row's
// ticks are the fight phases over the task's kills and its overhead the other phases, without the trip to Chaeldar every task makes.
// The Slayer XP a kill pays is 10 x the monster's hitpoints (slayer_task.rs2 check_progress_task). A kind whose npc sets a
// non-default combat_xp_multiplier must be measured before it gets a row.

/**
 * The rate a kind with no row is held to where other players share its spot: under what any rerollable kind measured alone
 * (a guess, low on purpose; the rows run from 4 to 19 XP a tick).
 */
export const UNKNOWN_KIND_XP_PER_TICK = 8;

/** What one kind's task costs and pays: per kill, and the ticks the plan spends getting to the spot and back from it. */
export interface KindYield {
    /** Slayer XP one kill pays. */
    xp: number;
    /** Ticks one kill takes at the spot, respawn waits and the finisher included. */
    ticks: number;
    /** Ticks of the walks, boats, restock and gear errands the task adds beyond the trip any task makes to the master. */
    overhead: number;
    /** Prayer XP of the bones the spot buries for one kill (nothing once Prayer is 99). */
    prayer?: number;
    /** Ticks the coins, herbs and runes picked up at one kill save (coins at 17 a tick, a herb 32.6): measured pickups, not table odds. */
    loot?: number;
    /** Ticks one kill takes below the level of the prayer against its attacks; `ticks` where that was not measured. */
    unprotected?: number;
}
/** Prayer XP a tick of the route's own Prayer training, which the bones replace (the Bone Yard). */
export const PRAYER_XP_PER_TICK = 28.4;

/** The kinds with a known rate. A kind with no row is judged by what its task turns out to make (`ownVerdict`). */
export const KIND_YIELD: Readonly<Record<string, KindYield>> = {
    // 330 kills over five tasks, 71 to 82 a kill.
    hellhounds: { xp: 1160, ticks: 74, overhead: 60 },
    // The Prayer is what 109 logged kills gave: not every one's Big bones were buried.
    'fire giants': { xp: 1110, ticks: 70, overhead: 325, prayer: 140, loot: 3 },
    'lesser demons': { xp: 790, ticks: 42, overhead: 220 },
    // In the room 30 a kill with the Dragon dagger (17 kills, c6fresh1 2026-12-23) and 36 with the longsword (71, c5slay 2026-12-22);
    // the 48 here before had the walk in with them, some 250 ticks a task: that is overhead.
    'blue dragons': { xp: 500, ticks: 30, overhead: 410, prayer: 750 },
    // With the Dragonfire shield: 19 kills at 90 (2026-12-22, bones and hides picked up), and a restock every 20 or so. Not taken
    // once Prayer is 99 (rules.ts `bestSpot`: the babies are): the hides are not counted, as no plan sells them yet.
    'adult blue dragons': { xp: 1050, ticks: 101, overhead: 300, prayer: 1800 },
    // The loot of 214 kills, 145 alone (c6fresh1, 2026-12-23) and a task of 69 on the public server (2026-12-24): 0.23 herbs and 46 coins
    // each. Among the 5.6 others of that task a kill took 55 ticks, where `sharedTicks` says 62. A task of 69 stops paying at 68 a kill,
    // and with CROWD_MARGIN_TICKS it is swapped from some 6.8 others counted on: by the crowd rule, not `skipSlow`.
    basilisks: { xp: 750, ticks: 45, overhead: 200, loot: 10.3 },
    pyrefiends: { xp: 450, ticks: 25, overhead: 205, loot: 3 },
    // 14.3 a kill over two whole tasks of 75, its walks to the next crawler and no bank trip in them (2026-12-23), and the cure's doses.
    'cave crawlers': { xp: 220, ticks: 14.3, overhead: 390, loot: 6 },
    cockatrice: { xp: 370, ticks: 23, overhead: 255 },
    // Two whole tasks, 65 kills in 617 ticks (c6fresh2) and 75 in 772 (public server), 230 and 268 around them (2026-12-23/24). Turael's
    // own, never rerolled: the row is what the leg's aim is read from.
    'crawling hands': { xp: 160, ticks: 10, overhead: 250 },
    // Its loot: 17 herbs and 10,366 coins off 163 kills (c6fresh1, two tasks, 2026-12-23).
    kurask: { xp: 970, ticks: 70, overhead: 295, loot: 7 },
    jellies: { xp: 750, ticks: 50, overhead: 200, loot: 3 },
    // 45 kills at 89 (sr5a) and 15 at 92 (c5slay, 2026-12-24) with both potions and the Amulet of power, 123 before those; two or three
    // flicked prayers made no difference. The way in from Falador is 254 of the overhead.
    'black demons': { xp: 1570, ticks: 90, overhead: 300, loot: 4 },
    // 82 on 14 unflicked kills (2026-12-21), scaled by what the fire giants of the same dungeon gained since (94 to 70).
    'greater demons': { xp: 870, ticks: 61, overhead: 400, loot: 4 },
    // 47 kills in 3,529 ticks, 75 each, with both potions, the Amulet of power and three flicked prayers (c5slay, 2026-12-24): 81 with the two
    // of this plan by the damage model, 111 before those. The Tower's second floor is 380 from Zanaris. The nechryael are 29 kills in 2,155 of 2026-12-22, without the potions.
    'abyssal demons': { xp: 1500, ticks: 81, overhead: 400 },
    nechryael: { xp: 1050, ticks: 71, overhead: 400 },
    // Seven spawns, a 30-tick respawn and the Bag of salt finisher.
    rockslugs: { xp: 270, ticks: 63, overhead: 350 },
    // Its bank trips are counted in the kill: 90 ticks of fight and 2.2 Swordfish a kill, and 338 a trip, over 12.5 kills in five fights
    // (combat 124, 3 to 6 other players about, public server 2026-12-24). Those five left at 14 fish made 236 a kill; leaving at 7, a
    // trip is good for 5 kills (computed). With no trips at all a long task would still be slow.
    'aberrant specters': { xp: 900, ticks: 158, overhead: 360 },
    // Three whole tasks of 70, 57 to 61 a kill with the walks in, leaving at 5 fish (c5slay, 2026-12-25; 64 to 68 leaving at 10), and four or
    // five restocks. The Prayer is what those and the three before gave a kill.
    // Unprotected: 14 kills at Prayer 30, the fight alone (TrollRead, 2026-12-25).
    trolls: { xp: 900, ticks: 59, overhead: 320, prayer: 179, loot: 5, unprotected: 138 },
    // Turael's own, never rerolled: the row is what a crowd at the zoo is measured against.
    monkeys: { xp: 60, ticks: 20.5, overhead: 0 },
    // Modelled (125 ticks: 122 HP at defence 112, Dragonfire shield on), Dragon bones each.
    'bronze dragons': { xp: 1220, ticks: 125, overhead: 650, prayer: 1800, loot: 5 },
};

/** Slayer XP of a kill (10 x the Hitpoints) of the kinds without a row that are rerolled or have a second spot: what the kills left still pay. */
const KILL_XP: Readonly<Record<string, number>> = {
    turoth: 770,
    bloodveld: 1200,
    'infernal mages': 600,
    spiders: 350,
    bears: 250,
};
export const killXp = (kind: string): number | undefined => KIND_YIELD[kind]?.xp ?? KILL_XP[kind];

/**
 * Slayer XP per tick of the plan over a whole cycle when it follows the verdicts below (the solved average, Slayer 75 to 99; the 47,000
 * ticks of 2026-12-22 ran 13.5 before any by-product comes off): with Prayer still to train, and with it at 99.
 */
export const REFERENCE_XP_PER_TICK = { bones: 14.3, prayerDone: 13.6 } as const;
/** Ticks a reroll adds beyond the assignment trip every task makes: out of Zanaris and to Turael by the Falador Teleport, and his talk. */
export const REROLL_TICKS = 130;
/**
 * The task Turael hands back, without `REROLL_TICKS`: the mean over his list by its odds, 37 kills each, at the rates of 26 logged
 * reroll tasks, the zoo's monkeys (20.5 ticks a kill) and the bears south of Seers' Village (17.5) (2026-12-21/22; from 1,200 xp in
 * 700 ticks of goblins to 15,190 in 1,826 of dogs).
 * Measured again 2026-12-24 at Attack 94 and up with the Dragon dagger and the Falador Teleport: 8,240 xp in 974 ticks with the reroll,
 * the kinds' recorded tasks weighted by his odds (24 swaps of three runs as they fell: 9,830 in 950, with five Kalphite tasks where the
 * odds give two). The reference solved with it is 15.3 and 14.2. Not taken over: over those runs' assignments it changes no verdict that
 * their recorded costs bear out.
 */
export const TURAEL_TASK = { ticks: 1010, xp: 8000 } as const;

/** Ticks a kill takes among other players: the spawns are shared out evenly, each back `respawn` ticks after its kill of `ticks`. */
export const sharedTicks = (ticks: number, spawns: { count: number; respawn: number }, players: number): number =>
    Math.max(ticks, ((players + 1) * (ticks + spawns.respawn)) / spawns.count);

/** The ticks of a task of `kills` of a row, its way and its by-products counted, with `players` others at its spawns. */
export function sharedTaskTicks(
    y: KindYield,
    kills: number,
    o: { spawns: { count: number; respawn: number }; players: number; prayerDone: boolean },
): number {
    const slower = sharedTicks(y.ticks, o.spawns, o.players) - y.ticks;
    return y.overhead + kills * (netTicks(y, o.prayerDone) + slower);
}

/**
 * What the crowd at a spot must cost beyond the break-even before a task is rerolled, or another spot taken, for a count alone: a crowd
 * that comes and goes must not turn the bot round, and one that has gone when it arrives costs little.
 */
export const CROWD_MARGIN_TICKS = 300;

export interface SkipVerdict {
    /** The task's kind and kills, as the figures below were computed for. */
    key: string;
    kills: number;
    /** Slayer XP and ticks of fighting the task, with its way in and out, less the ticks its by-products save. */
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
    /** The ticks of the task itself the rate was measured over (`ownVerdict`); absent for a row's. */
    over?: number;
}

/** Ticks one kill costs, less what its by-products save (never under one). */
const netTicks = (y: KindYield, prayerDone = false) =>
    Math.max(1, y.ticks - (y.loot ?? 0) - (prayerDone ? 0 : (y.prayer ?? 0) / PRAYER_XP_PER_TICK));

/**
 * Whether a task of `kills` of `key` is worth fighting. Fighting it takes T ticks and pays X. Rerolling spends `REROLL_TICKS` and
 * the Turael task's `TURAEL_TASK.ticks` for `TURAEL_TASK.xp`, and works the rest of the T ticks at the reference rate: skip when
 *   X < TURAEL_TASK.xp + REFERENCE_XP_PER_TICK x (T - REROLL_TICKS - TURAEL_TASK.ticks),
 * that is, when the task's rate is under `floor` = that right side / T. The floor rises with the length of the task toward
 * `REFERENCE_XP_PER_TICK`, so a slow kind is still fought when few kills are left. `atSpot`: the bot stands
 * at the monster, so the kind's overhead is spent already and is not charged. `prayerDone`: Prayer is 99, its bones are worth nothing. Undefined for a kind with no row.
 */
export function skipVerdict(
    key: string,
    kills: number,
    o: { atSpot?: boolean; prayerDone?: boolean; unprotected?: boolean } = {},
): SkipVerdict | undefined {
    const row = KIND_YIELD[key];
    if (!row || kills <= 0) return undefined;
    const y = o.unprotected && row.unprotected ? { ...row, ticks: row.unprotected } : row;
    const xp = kills * y.xp;
    const ticks = Math.round((o.atSpot ? 0 : y.overhead) + kills * netTicks(y, o.prayerDone));
    const reference = REFERENCE_XP_PER_TICK[o.prayerDone ? 'prayerDone' : 'bones'];
    const best = rerollWorth(ticks, o.prayerDone === true);
    return { key, kills, xp, ticks, rate: xp / ticks, floor: Math.max(0, best) / ticks, reference, skip: xp < best };
}

/**
 * Whether a reroll beats `ticks` more ticks for `xp`: it costs `REROLL_TICKS` and Turael's task, and works the rest of the ticks at
 * the plan's own rate.
 */
export const rerollPays = (xp: number, ticks: number, prayerDone = false): boolean =>
    xp < rerollWorth(ticks, prayerDone);
const rerollWorth = (ticks: number, prayerDone: boolean) =>
    TURAEL_TASK.xp +
    REFERENCE_XP_PER_TICK[prayerDone ? 'prayerDone' : 'bones'] * (ticks - REROLL_TICKS - TURAEL_TASK.ticks);

/**
 * Ticks a task of a kind with no row is played, from its first kill on, before its own rate is believed. Tried on the 32 tasks recorded
 * for longer up to 2026-12-24, rows or not: it ended four, which made 4.3, 6.5, 7.6 and 10.7 XP a tick over all, and none of the 25
 * that made 12 or more. The other three, of 4.5 to 10.6, had too few kills left for a swap to pay.
 */
export const OWN_RATE_TICKS = 1200;

/**
 * Whether the `kills` left of a kind with no row are worth fighting, at the rate the task itself has made (`made`: its ticks since the
 * first kill, bank trips and waits included, and the XP they paid). The Prayer trained comes off the ticks, as in a row, and the kill
 * the bot is at counts as made. The reroll must pay by the margin a crowd's does. Undefined with a row, or too early to tell.
 */
export function ownVerdict(
    key: string,
    kills: number,
    made: { ticks: number; xp: number; prayer: number },
    prayerDone = false,
): SkipVerdict | undefined {
    const kill = killXp(key);
    if (KIND_YIELD[key] || kill === undefined || kills <= 0 || made.ticks < OWN_RATE_TICKS) return undefined;
    const spent = Math.max(1, made.ticks - (prayerDone ? 0 : made.prayer / PRAYER_XP_PER_TICK));
    const xp = kills * kill;
    const ticks = Math.round((xp * spent) / (made.xp + kill));
    const best = rerollWorth(ticks - CROWD_MARGIN_TICKS, prayerDone);
    const reference = REFERENCE_XP_PER_TICK[prayerDone ? 'prayerDone' : 'bones'];
    const floor = Math.max(0, best) / ticks;
    return { key, kills, xp, ticks, rate: xp / ticks, floor, reference, skip: xp < best, over: made.ticks };
}

/** The line a skip decision writes to the run's log; `[slayer-skip]` is the tag to grep. */
export const SKIP_TAG = '[slayer-skip]';
export const skipNote = (v: SkipVerdict): string =>
    `${SKIP_TAG} ${v.key} x${v.kills}: ${v.rate.toFixed(1)} xp/tick (${v.xp} xp in ${v.ticks} ticks) under the ${v.floor.toFixed(1)} floor ` +
    (v.over === undefined ? '' : `by its own rate over ${v.over} ticks `) +
    `(reference ${v.reference}/tick, reroll ${REROLL_TICKS} ticks + a Turael task of ${TURAEL_TASK.ticks} ticks, ${TURAEL_TASK.xp} xp): rerolled at Turael`;
