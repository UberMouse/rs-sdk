// The walk's planning over the world index's graph and its hops: walkRoute and walkHops, the hop makers (crossHop, spellHop, bankHop), the spell way, and the run's give-ups, hop history and progress record (runAvoided, hopHistory, progressOf).
import type { BotWorldState } from '../../../sdk/types';
import { actName } from '../../../wiki/world/reach';
import { CAME_FROM, cameFrom } from '../../../wiki/world/requirements';
import { log, type Op } from '../../core/op';
import { type Account, accountOf, meetsOneOf } from '../../lib/account';
import { BANK_STAND_RADIUS, BANKS } from '../../lib/banks';
import { chebyshev, CONNECTORS, MAX_HOPS, planeOf, sameTile, type Tile } from '../../lib/connectors';
import { inFight } from '../../lib/interrupts';
import { configId, objInfo } from '../../lib/packs';
import { questProgress } from '../../lib/quests';
import { countItemId, countItems, exactName, findSkill, INVENTORY_SLOTS } from '../../lib/util';
import {
    bankDetourTicks,
    type Detour,
    type Hop,
    type Move,
    nearestWay,
    planWay,
    type Way,
    type WalkSearch,
    type WalkWorld,
    worldGraph,
} from '../../lib/walk-graph';
import { wildernessLevel } from '../../lib/wilderness';
import {
    BANK_TRANSFER_WAIT_TICKS,
    CLOSE_BANK_WAIT_TICKS,
    OPEN_BANK_WAIT_TICKS,
    packetAmounts,
    transfer,
    TRANSFER_ATTEMPTS,
    withBank,
    withdraw,
} from '../bank';
import { CLIMB_MAX_TICKS, climb } from '../climb';
import type { ActionContext, CastRule, WalkSpells } from '../context';
import { cross, crossAttemptTicks, retryFits } from '../cross';
import { GATE_MAX_TICKS, GNOME_GATE, passGate } from '../gate';
import {
    CAST_CLICKS,
    castWhenFree,
    LAW_RUNE,
    missingRunes,
    shortRunes,
    staffSupplies,
    TELEPORT_NAMES,
    TELEPORT_WAIT_TICKS,
    TELEPORTS,
    type TeleportName,
    type TeleportSpell,
} from '../teleport';
import { type WalkOptions, type WalkResult, walkBudget, walkOnPlane } from './plane';
import { posOf } from './doors';

/** Hops (climbs, moves, bank detours, the plans again after one fails) a walk makes before it gives up. */
const MAX_WALK_HOPS = 16;
/** A plan's targets are the tiles within the walk's tolerance of its destination, at most this far. */
const PLAN_RADIUS = 3;
/** A stop at a bank at its worst: the open, `waits` transfers waited for, the close. */
const bankStopTicks = (waits: number): number =>
    OPEN_BANK_WAIT_TICKS + waits * BANK_TRANSFER_WAIT_TICKS + CLOSE_BANK_WAIT_TICKS;
/** A fetched cast's hop at its worst: the bank (its runes go in one transfer, sent again once) and the cast. */
const FETCH_HOP_TICKS = bankStopTicks(TRANSFER_ATTEMPTS) + CAST_CLICKS + TELEPORT_WAIT_TICKS;
/** The Gnome Stronghold gate's loc config (gate.ts GNOME_GATE). */
const GNOME_GATE_LOC = 'gnome_areagate';

/**
 * A failed leg of a walk across planes, as that walk's failure. A `timeout` (or a `no-time`, the budget
 * spent) of a walk that `progressed` is an advancing `timeout`: walking again carries on. Without progress
 * the leg's own result stands, so a caller's failure count bounds a walk that goes nowhere.
 */
export function failedLeg(r: Extract<WalkResult, { ok: false }>, progressed: boolean, prefix = ''): WalkResult {
    const message = prefix + r.message;
    if (progressed && (r.reason === 'timeout' || r.reason === 'no-time'))
        return { ok: false, reason: 'timeout', advancing: true, message };
    return { ...r, message };
}

/**
 * What a walk knows on its way. Per walk: what it came in by (`met`), the moves it passed up for now (`skipped`:
 * a target out of sight, an item missing, a send that failed, the gnome gate), the bank objs not there (`absent`)
 * and the rolls fallen. Per run: `avoid`, the moves given up on for good (avoidedFor), with the reason.
 */
interface Learned {
    met: Set<string>;
    /** The run's hard give-ups (by moveKey) and why; shared by all the walks of the run. */
    avoid: Map<string, string>;
    /** Moves given up on for this walk only, by moveKey: a transient failure that a later walk may not meet. */
    skipped: Set<string>;
    absent: Set<string>;
    /** The failed rolls of each move (by moveKey) that cross() did not try again. */
    falls: Map<string, number>;
    /** Whether the walk may cast: its own WalkOptions.spells, else the route's leave (ActionContext.walkSpells). */
    spells: CastRule | WalkSpells | undefined;
    /** The teleport the way just planned leaves out for want of its runes: the spell and the run ticks it would save. */
    dry?: { spell: TeleportName; saves: number };
    /** `dry` was logged: once a walk. */
    saidDry?: boolean;
    /** A bank's runes for a cast were not taken, or not spent: this walk goes for none again (later ones: shunnedOf). */
    noFetch?: boolean;
    /** The last hop that failed, for the message when no way is left. */
    failed?: string;
    /** A hop's stand the walk could not walk to: with no way left on the plane, the walk falls back to walkOnPlane. */
    unreached?: boolean;
}

/** A rolled move that fell this many times on one walk, with no retry left, is given up on for the rest of the run. */
export const MAX_FALLS = 3;

/** A leg's failures that end the walk however optional its hop: the budget spent, a web, no player. */
const FINAL_LEG: ReadonlySet<string> = new Set(['timeout', 'no-time', 'no-blade', 'no-player']);

/** Cycles of the same hops, each ending the same way, after which a walk ends `stuck` (the essence-mine hop loop). */
export const HOP_REPEAT_LIMIT = 4;
/** The longest hop cycle looked for: a hop and its way back, or a hop, a landing fix and the way back. */
const HOP_CYCLE_MAX = 3;
/**
 * The moves a run's walks have hard given up on (by moveKey, with the reason): the game refused them, the bot fell
 * off them MAX_FALLS times, nothing moved the bot, or their stand cannot be walked to. Kept across the run's walk
 * steps, so the next walk step does not plan through them again (a task that walks in several steps would otherwise re-plan
 * and retry a given-up move on every step). A run is one ctx.
 */
const runAvoided = new WeakMap<object, Map<string, string>>();

/** The run's hard give-ups, which every walk of the run plans without. */
function avoidedFor(ctx: ActionContext): Map<string, string> {
    let a = runAvoided.get(ctx);
    if (!a) runAvoided.set(ctx, (a = new Map()));
    for (const [name, then] of spellsOf(ctx).lacking)
        if (spellStanding(ctx.state(), name, then.why) !== then.read) {
            spellsOf(ctx).lacking.delete(name);
            a.delete(spellKey(name));
        }
    return a;
}

/**
 * The ways of a run given up on because the bot stuck on the walk to them, by moveKey: where it stood then, and whether
 * they were planned again. What it stuck at may be behind it, or gone, once it stands elsewhere.
 */
const runStuck = new WeakMap<object, Map<string, { name: string; at: Tile; again: boolean }>>();

function noteStuck(ctx: ActionContext, h: Extract<Hop, { kind: 'cross' }>): void {
    const p = ctx.state().player;
    let stuck = runStuck.get(ctx);
    if (!stuck) runStuck.set(ctx, (stuck = new Map()));
    const key = moveKey(h.move);
    if (p && !stuck.has(key))
        stuck.set(key, { name: hopName(h), at: { level: p.level, x: p.worldX, z: p.worldZ }, again: false });
}

/** Lets the walk plan again, once a run, by each way it stuck on the walk to, now that the bot stands elsewhere. */
function* retryStuck(ctx: ActionContext, rec: Learned, here: Tile): Op<void> {
    for (const [key, stuck] of runStuck.get(ctx) ?? []) {
        if (stuck.again || sameTile(stuck.at, here)) continue;
        stuck.again = true;
        rec.avoid.delete(key);
        yield* log(`walk: planning by the ${stuck.name} again, from (${here.x}, ${here.z})`);
    }
}

/** The moves of a run whose loc stayed in place while every click on it was discarded, on one walk: a second is enough. */
const runStayed = new WeakMap<object, Set<string>>();
function stayedOf(ctx: ActionContext): Set<string> {
    let r = runStayed.get(ctx);
    if (!r) runStayed.set(ctx, (r = new Set()));
    return r;
}

/** A teleport that took nobody anywhere, without a word, on this many walks in a row is given up on for the run. */
export const MAX_SILENT_CASTS = 3;

/**
 * What a run knows of the spellbook teleports: `silent`, the walks in a row each did nothing on, and `lacking`, the ones
 * the server refused, why, and how what it refused them for read then (spellStanding).
 */
type SpellRefusal = 'level' | 'not-learnt' | 'no-runes' | 'refused';
interface RunSpells {
    silent: Map<TeleportName, number>;
    lacking: Map<TeleportName, { why: SpellRefusal; read: string }>;
}
const runSpells = new WeakMap<object, RunSpells>();
function spellsOf(ctx: ActionContext): RunSpells {
    let r = runSpells.get(ctx);
    if (!r) runSpells.set(ctx, (r = { silent: new Map(), lacking: new Map() }));
    return r;
}

/** The scrolls that teach the Ardougne and Watchtower teleports, used up as they are read. */
const TELEPORT_SCROLLS = /^(A magic scroll|Spell scroll)$/i;
/**
 * What a refused spell waits for, as the state shows it: its runes; for a refusal of the place (a random event's room, a
 * minigame) another map square; else the Magic level, the quest in the quest tab and its scroll in the pack. Any change is
 * worth another look: a cast refused again costs a tick or two.
 */
function spellStanding(s: BotWorldState, name: TeleportName, why: SpellRefusal): string {
    if (why === 'no-runes') return TELEPORTS[name].runes.map(r => countItems(s, r.rune)).join(' ');
    if (why === 'refused') {
        const p = s.player;
        return p ? `${p.level} ${p.worldX >> 6} ${p.worldZ >> 6}` : '';
    }
    const quest = SPELL_QUESTS[name];
    return [
        findSkill(s, 'Magic')?.level,
        quest && questProgress(s, quest),
        quest && countItems(s, TELEPORT_SCROLLS),
    ].join(' ');
}

/** The hops a run has made since a walk last arrived, as `name from -> to` (or `name failed: reason`), newest last. */
const hopHistory = new WeakMap<object, string[]>();

/**
 * Notes a hop the walk made (or failed) in the run's history, and says the hop sequence it is repeating when the
 * last HOP_REPEAT_LIMIT cycles of 1 to HOP_CYCLE_MAX hops are the same, each hop ending as before: a walk that
 * keeps making the same hops and never arrives (which no timeout or failure streak stops, each walk ending
 * differently or advancing). A run of a task is one ctx, so the history spans the walks of a bank or travel loop.
 */
function repeatedHops(ctx: ActionContext, entry: string): string | undefined {
    const h = hopHistory.get(ctx) ?? [];
    hopHistory.set(ctx, h);
    h.push(entry);
    if (h.length > HOP_CYCLE_MAX * HOP_REPEAT_LIMIT) h.shift();
    for (let period = 1; period <= HOP_CYCLE_MAX; period++) {
        const n = period * HOP_REPEAT_LIMIT;
        if (h.length < n) continue;
        const tail = h.slice(-n);
        if (tail.every((e, i) => e === tail[i % period])) return tail.slice(0, period).join('; ');
    }
    return undefined;
}

/**
 * Ticks a run's walks to one target may go without getting closer (or changing plane, or making a move) before they
 * end `no-progress`. The longest legitimate silence is one walk along a plane to a staircase or move that leads away
 * from the target (WALK_MAX_TICKS, 200, caps a whole walk), which ends in a plane change or a made move, both
 * progress; 450 outlasts two such walks back to back.
 */
export const NO_PROGRESS_TICKS = 450;
/** A walk starting more than this many idle ticks after the run's last walk ended starts a fresh record (other work in between). */
const NO_PROGRESS_GAP_TICKS = 100;
/** The hops named in a `no-progress` message: the newest of those the walks tried. */
const NO_PROGRESS_TRIED = 6;

interface Progress {
    key: string;
    /** The plane the best distance was taken on, and the best chebyshev distance to the target on it. */
    plane: string;
    best: number;
    bestTick: number;
    lastTick: number;
    tried: string[];
}
const progressOf = new WeakMap<object, Progress>();

/**
 * Notes where a walk stands relative to its target in the run's record, which spans the run's walks to the same target:
 * a closer tile on the target's plane, a plane change or a made move (`moved`) is progress. Fails with `no-progress`
 * once the best has not improved for NO_PROGRESS_TICKS: a walk that bounces between tiles (the gnome maze railing and
 * the Ent) never times out or repeats a hop, each walk and hop ending differently.
 *
 * The record starts afresh on a new target, or when `first` (a walk's first hop) finds more than NO_PROGRESS_GAP_TICKS
 * since the last walk ended (walkRoute stamps `lastTick` on every exit). A failed walk keeps the record, so a retry to
 * the same target within that gap fails at once; it clears after the idle gap, a target change, or arrival. Callers
 * (travel, spot) count the failure in their fail streak.
 */
function noProgress(
    ctx: ActionContext,
    dest: Tile,
    here: Tile,
    tick: number,
    moved: boolean,
    first: boolean,
): WalkResult | undefined {
    const key = `${dest.level},${dest.x},${dest.z}`;
    const plane = planeOf(here.level, here.x, here.z);
    const onDest = plane === planeOf(dest.level, dest.x, dest.z);
    const dist = onDest ? chebyshev(here, dest) : Infinity;
    let r = progressOf.get(ctx);
    if (!r || r.key !== key || (first && tick - r.lastTick > NO_PROGRESS_GAP_TICKS))
        progressOf.set(ctx, (r = { key, plane, best: dist, bestTick: tick, lastTick: tick, tried: [] }));
    r.lastTick = tick;
    if (moved || plane !== r.plane || dist < r.best) {
        r.plane = plane;
        r.best = dist;
        r.bestTick = tick;
    } else if (tick - r.bestTick > NO_PROGRESS_TICKS) {
        const tried = r.tried.length ? `; tried ${r.tried.join('; ')}` : '';
        const best = r.best === Infinity ? 'never on its plane' : `${r.best} tiles`;
        return {
            ok: false,
            reason: 'no-progress',
            message: `No progress toward (${dest.x}, ${dest.z}) level ${dest.level} in ${tick - r.bestTick} ticks (best distance ${best}), now at (${here.x}, ${here.z}) level ${here.level}${tried}`,
        };
    }
    return undefined;
}

/** Records a hop the walk tried (made or failed) for a `no-progress` message. */
function triedHop(ctx: ActionContext, entry: string): void {
    const r = progressOf.get(ctx);
    if (!r) return;
    r.tried.push(entry);
    if (r.tried.length > NO_PROGRESS_TRIED) r.tried.shift();
}

const stuckOnHops = (cycle: string): WalkResult => ({
    ok: false,
    reason: 'stuck',
    message: `Repeating the same hops ${HOP_REPEAT_LIMIT} times without arriving: ${cycle}`,
});

/**
 * Gives up on a move for the rest of the run (`why` kept for the walks that find no way without it) or a bank detour
 * for the rest of the walk: the move avoided, the detour's objs absent.
 */
function giveUp(h: Extract<Hop, { kind: 'cross' | 'bank' | 'spell' }>, rec: Learned, why: string): void {
    if (h.kind === 'cross') rec.avoid.set(moveKey(h.move), why);
    else if (h.kind === 'spell') rec.avoid.set(spellKey(h.spell), why);
    else for (const w of h.withdraw) rec.absent.add(w.obj);
}

/** A move's key: its act on its tile, and its source line. */
const moveKey = (m: Move) => `${actName(m)} ${m.at.level},${m.at.x},${m.at.z} ${m.source}`;

/** The tiles a walk to (x, z) within `tolerance` may end on, as a plan's targets: at least the tile's neighbours. */
function targetsOf(dest: Tile, tolerance: number): Tile[] {
    const r = Math.max(1, Math.min(tolerance, PLAN_RADIUS));
    const out: Tile[] = [dest];
    for (let dx = -r; dx <= r; dx++)
        for (let dz = -r; dz <= r; dz++) if (dx || dz) out.push({ level: dest.level, x: dest.x + dx, z: dest.z + dz });
    return out;
}

/**
 * The account a walk plans for: what the state shows (`accountOf`, which adds the essence mine's any-wizard way out)
 * and what the walk has learned (`learned`; a wizard on record beats that wildcard in meetsToken).
 */
export function walkAccount(s: BotWorldState, learned: Iterable<string>): Account {
    const seen = accountOf(s);
    return { ...seen, met: new Set([...(seen.met ?? []), ...learned]) };
}

/** The way from where the bot stands to `dest`, over what the bot carries and the walk has learned. */
function planRoute(ctx: ActionContext, s: BotWorldState, dest: Tile, tolerance: number, rec: Learned) {
    const p = s.player!;
    const world = worldOf(ctx);
    const account = walkAccount(s, rec.met);
    const banks = world.banks.filter(b => meetsOneOf(account, b.reach)).map(b => b.stand);
    const counted = ctx.bank;
    const detour: Detour | undefined = counted && {
        bank: obj => (rec.absent.has(obj) ? 0 : counted(objInfo(obj)?.name ?? obj)),
        banks,
        free: INVENTORY_SLOTS - s.inventory.length,
        stackable: obj => objInfo(obj)?.stackable ?? false,
    };
    const from = { level: p.level, x: p.worldX, z: p.worldZ };
    const targets = targetsOf(dest, tolerance);
    const search = {
        account,
        connectors: world.connectors,
        maxHops: MAX_HOPS,
        graph: world.graph,
        avoid: (m: Move) => rec.avoid.has(moveKey(m)) || rec.skipped.has(moveKey(m)),
    };
    const plain = planWay(from, targets, { ...search, ...(detour && { detour }) });
    // a bot in a fight starts no cast on the route's leave: getting out of one is its plan's to decide
    const { spells } = rec;
    const ofRoute = typeof spells === 'object' && 'keep' in spells;
    if (!spells || (ofRoute && inFight(s))) return plain;
    const leaves = (spell: TeleportSpell) =>
        spells === true ||
        (ofRoute ? leavesKept(s, spell, spells.keep, counted) : leavesKept(s, spell, spells.leaves, undefined));
    const runesFor = (spell: TeleportSpell) => !missingRunes(s, spell).length && leaves(spell);
    // each spell's way on is searched once: the choices below differ in the runes only
    const ways = new Map<TeleportName, Way | undefined>();
    const onwardOf = (name: TeleportName) => {
        if (!ways.has(name)) ways.set(name, nearestWay(TELEPORTS[name].dest, targets, search));
        return ways.get(name);
    };
    const best = spellWay(s, from, onwardOf, search, plain, rec, runesFor) ?? plain;
    const fetched =
        ofRoute &&
        !rec.noFetch &&
        best &&
        detour &&
        fetchWay(s, from, onwardOf, search, best, rec, { ...detour, banks: fetchBanks(ctx, banks) }, leaves);
    if (fetched) {
        rec.dry = undefined;
        return fetched;
    }
    // The same choice with runes to spare: a better spell than the one made is left out for want of them.
    const wanted = spellWay(s, from, onwardOf, search, plain, rec, () => true);
    const first = wanted?.hops[0];
    rec.dry =
        wanted && best && first?.kind === 'spell' && wanted.runTicks < best.runTicks
            ? { spell: first.spell, saves: Math.round(best.runTicks - wanted.runTicks) }
            : undefined;
    return best;
}

/** Whether the graph has a way from where the bot stands to `dest`, without a spell or the moves the run gave up on. */
export function hasWay(ctx: ActionContext, dest: Tile, tolerance: number, met: Iterable<string> = []): boolean {
    return planRoute(ctx, ctx.state(), dest, tolerance, newLearned(ctx, met, undefined)) !== undefined;
}

/** What a walk has learned as it starts: the caller's tokens and the moves the run gave up on. */
const newLearned = (ctx: ActionContext, met: Iterable<string>, spells: Learned['spells']): Learned => ({
    met: new Set(met),
    spells,
    avoid: avoidedFor(ctx),
    skipped: new Set(),
    absent: new Set(),
    falls: new Map(),
});

/** Typical ticks a spell teleport takes when it works (the animation and the jump), as priced in a plan; the cast waits at most TELEPORT_WAIT_TICKS. */
export const SPELL_CAST_TICKS = 5;
/**
 * The ticks a spell must save over the way without it to be cast: the runes (law runes above all) are worth more than a
 * short leg, and a plan's own return trips stay on foot.
 */
export const SPELL_MIN_SAVING_TICKS = 40;
/** The Wilderness level above which the server refuses a teleport (teleport.ts WILDERNESS). */
const SPELL_MAX_WILDERNESS = 20;
/** The quests a spell asks of the account beyond its level (teleport.rs2), by their ids in lib/quests.ts. */
// Ardougne and Watchtower also need the read-scroll stage in teleport.rs2 (30 and 14), one past the quest tab's complete
// (29 and 13): an account between them is planned a cast the game refuses, which spellHop gives up on at no runes lost.
export const SPELL_QUESTS: Partial<Record<TeleportName, string>> = {
    ardougne: 'elena',
    watchtower: 'itwatchtower',
    trollheim: 'eadgar',
};
const spellKey = (name: string) => `spell ${name}`;
/**
 * The items teleport.rs2 deletes on a cast (post_tele_checks; the Haunted Mine's fungus turns to ashes) or refuses it for
 * (tele_checks), by their names. The last line is what Peer the Seer's house of riddles hands out (clear_peer_trial_items).
 */
const TELEPORT_LOST_ITEMS = new RegExp(
    `^(${[
        'Plague sample|Karamjan rum|Monkey|Ana in a barrel|Glowing fungus',
        "Vase|Frozen vase|Vase of water|Sealed vase|Vase lid|(\\d/\\d\\w+ full|Full|Empty|Frozen) (bucket|jug)|Seers' key|Frozen key|Magnet|Small pick|Toy ship|Blue thread|Red herring|Sticky red goop|Red disk|Wooden disk",
    ].join('|')})$`,
);

/** Whether a cast leaves the runes a later leg needs: held and banked, by the bank's record (none: only the pack counts). */
export function leavesKept(
    s: BotWorldState,
    spell: TeleportSpell,
    keep: WalkSpells['keep'],
    banked: ActionContext['bank'],
): boolean {
    return spell.runes.every(
        r =>
            !keep[r.name] ||
            staffSupplies(s, r.name) ||
            countItems(s, r.rune) + (banked?.(r.name) ?? 0) - r.count >= keep[r.name]!,
    );
}

/**
 * What the runes of a walk's cast must save, the way by the bank counted, to be taken from it: a Law rune costs
 * 40 coins, and 240 at an emptied shelf, some 20 ticks of earning; those left are for the later walks, whose casts save 40 at
 * the least and some 130 on average (test/route-casts.test.ts).
 */
export const FETCH_MIN_SAVING_TICKS = 50;

/** Ticks a bank at which a fetched cast failed is left out of the run's later fetches: a walk's longest, twice. */
const SHUN_TICKS = 400;
/** The banks at which one failed, by stand tile, and the tick until which they are left out; per run. */
const runShunned = new WeakMap<object, Map<string, number>>();
const standKey = (t: Tile) => `${t.level},${t.x},${t.z}`;
/** The banks of `banks` a fetch may go to now. */
const fetchBanks = (ctx: ActionContext, banks: readonly Tile[]) => {
    const until = runShunned.get(ctx);
    const now = ctx.state().tick;
    return until ? banks.filter(b => now >= (until.get(standKey(b)) ?? 0)) : banks;
};
function shunBank(ctx: ActionContext, stand: Tile): void {
    let until = runShunned.get(ctx);
    if (!until) runShunned.set(ctx, (until = new Map()));
    until.set(standKey(stand), ctx.state().tick + SHUN_TICKS);
}

/** A rune's config name, as the bank detour withdraws it. */
const runeObj = (name: string) => name.toLowerCase().replace(' ', '');

/**
 * The way that takes the runes of its one cast from the bank nearest by and casts there, when that saves
 * FETCH_MIN_SAVING_TICKS over `held`, the best way with what the pack holds; undefined otherwise. For a leg begun elsewhere
 * than planned, whose runes stayed in the bank. The pack needs a free slot for each rune it has none of, and only until the
 * cast: it takes no more than that spends, so nothing is carried on into a death or out of a slot count. `leaves` is the
 * route's word on what later legs need, pack and bank together. fetchHop makes the stop and the cast as one hop.
 */
function fetchWay(
    s: BotWorldState,
    from: Tile,
    onwardOf: (name: TeleportName) => Way | undefined,
    search: WalkSearch,
    held: Way,
    rec: Learned,
    detour: Detour,
    leaves: (spell: TeleportSpell) => boolean,
): Way | undefined {
    const banked = (spell: TeleportSpell) => {
        const short = shortRunes(s, spell);
        return (
            leaves(spell) &&
            short.every(r => detour.bank(runeObj(r.name)) >= r.count) &&
            short.filter(r => !countItems(s, exactName(r.name))).length <= detour.free
        );
    };
    const onward = spellWay(s, from, onwardOf, search, held, rec, banked);
    const [cast, ...rest] = onward?.hops ?? [];
    if (!onward || cast?.kind !== 'spell') return undefined;
    const takes = shortRunes(s, TELEPORTS[cast.spell]).map(r => ({ obj: runeObj(r.name), count: r.count }));
    const packets = takes.reduce((n, t) => n + packetAmounts(t.count, detour.bank(t.obj)).length, 0);
    const atBank = bankDetourTicks(packets);
    const limit = held.runTicks - FETCH_MIN_SAVING_TICKS - atBank;
    if (onward.runTicks > limit) return undefined;
    const toBank = nearestWay(from, detour.banks, search);
    if (!takes.length || !toBank || toBank.runTicks + onward.runTicks > limit) return undefined;
    const stand = detour.banks[toBank.target]!;
    return {
        target: onward.target,
        runTicks: toBank.runTicks + atBank + onward.runTicks,
        chain: [...toBank.chain, ...onward.chain],
        hops: [...toBank.hops, { kind: 'bank', stand, withdraw: takes, requires: [[]] }, { ...cast, stand }, ...rest],
    };
}

/**
 * The way that casts the spellbook teleport saving the most ticks over `plain` (at least SPELL_MIN_SAVING_TICKS), or
 * undefined: a spell the account can cast now (Magic level, its quest, `runesFor`) whose destination
 * is not given up on, cast outside the Wilderness above level 20 and on to a way from its landing. Runes in the bank
 * are fetchWay's. The cast is the way's first hop, made where the bot stands; with no plain way there is none to beat, so
 * none is offered.
 */
function spellWay(
    s: BotWorldState,
    from: Tile,
    onwardOf: (name: TeleportName) => Way | undefined,
    search: WalkSearch,
    plain: Way | undefined,
    rec: Learned,
    runesFor: (spell: TeleportSpell) => boolean,
): Way | undefined {
    if (!plain || plain.runTicks < SPELL_MIN_SAVING_TICKS + SPELL_CAST_TICKS) return undefined;
    if (wildernessLevel(from.level, from.x, from.z) > SPELL_MAX_WILDERNESS) return undefined;
    if (countItems(s, TELEPORT_LOST_ITEMS)) return undefined;
    const magic = findSkill(s, 'Magic')?.level ?? 1;
    let best: Way | undefined;
    for (const name of TELEPORT_NAMES) {
        const spell: TeleportSpell = TELEPORTS[name];
        if (magic < spell.level || !runesFor(spell)) continue;
        const quest = SPELL_QUESTS[name];
        if (quest && !search.account.met?.has(`quest:${quest}`)) continue;
        if (rec.avoid.has(spellKey(name)) || rec.skipped.has(spellKey(name))) continue;
        const landing = spell.dest;
        const onward = onwardOf(name);
        if (!onward) continue;
        const total = SPELL_CAST_TICKS + onward.runTicks;
        if (total + SPELL_MIN_SAVING_TICKS > plain.runTicks || (best && total >= best.runTicks)) continue;
        best = {
            target: onward.target,
            runTicks: total,
            chain: onward.chain,
            hops: [{ kind: 'spell', spell: name, stand: from, landing, requires: [[]] }, ...onward.hops],
        };
    }
    return best;
}

let builtWorld: WalkWorld | undefined;
/** The world index's walk world: its graph, the connector table, the banks a task may pick on its own. */
const defaultWorld = (): WalkWorld =>
    (builtWorld ??= { graph: worldGraph(), connectors: CONNECTORS, banks: BANKS.filter(b => b.auto) });
/** The walk world a walk plans on: the context's, else the world index's. */
const worldOf = (ctx: ActionContext): WalkWorld => ctx.walkWorld ?? defaultWorld();

/** The first hop of a way the walk acts on: a door is opened along the walk to the next one. */
const firstHop = (hops: readonly Hop[] | undefined) => hops?.find(h => h.kind !== 'door');

/** What a hop is, for logs and messages. */
function hopName(h: Exclude<Hop, { kind: 'door' }>): string {
    if (h.kind === 'climb') return `${h.connector.name} at (${h.connector.stand.x}, ${h.connector.stand.z})`;
    if (h.kind === 'bank') return `the bank at (${h.stand.x}, ${h.stand.z})`;
    if (h.kind === 'spell') return TELEPORTS[h.spell].name;
    return `${actName(h.move)} at (${h.move.at.x}, ${h.move.at.z})`;
}

/**
 * What an earlier walk of the run gave up on that this walk has no way without, for a failure's message: the plan with
 * the run's give-ups lifted, and the hop in it that was given up on. Empty when lifting them finds no such hop.
 */
function lostWay(ctx: ActionContext, dest: Tile, tolerance: number, rec: Learned): string {
    if (!rec.avoid.size) return '';
    const lifted = { ...rec, avoid: new Map<string, string>() };
    for (const h of planRoute(ctx, ctx.state(), dest, tolerance, lifted)?.hops ?? []) {
        if (h.kind !== 'cross') continue;
        const why = rec.avoid.get(moveKey(h.move));
        if (why) return `; the way by ${hopName(h)} was given up on earlier in this run: ${why}`;
    }
    return '';
}

type BankStop = Extract<Hop, { kind: 'bank' }>;
type SpellCast = Extract<Hop, { kind: 'spell' }>;

/** The cast a bank stop takes the runes for (fetchWay), or undefined: a stop for what a crossing needs (planWay). */
function castAfter(hops: readonly Hop[] | undefined, stop: Hop): SpellCast | undefined {
    const next = stop.kind === 'bank' ? hops?.[hops.indexOf(stop) + 1] : undefined;
    return next?.kind === 'spell' ? next : undefined;
}

/** The ticks a hop takes once the walk is at its stand, which the walk to it keeps back; `cast`: castAfter's. */
function hopTicks(h: Exclude<Hop, { kind: 'door' }>, cast?: SpellCast): number {
    if (h.kind === 'climb') return CLIMB_MAX_TICKS;
    if (h.kind === 'bank') return cast ? FETCH_HOP_TICKS : bankStopTicks(h.withdraw.length);
    if (h.kind === 'spell') return TELEPORT_WAIT_TICKS;
    if (isGnomeGate(h.move)) return GATE_MAX_TICKS;
    return crossAttemptTicks(h.move);
}

/** The Gnome Stronghold gate, which gate.ts passes (Femi's dialog asks a choice its rows do not carry). */
const isGnomeGate = (m: Move) => m.act.kind === 'loc-op' && m.act.loc === GNOME_GATE_LOC;

/**
 * Walks to `dest` hop by hop: plans the way over the world index's graph (lib/walk-graph.ts planWay), walks to its
 * first hop (a connector, a move, a bank detour) and makes it, then plans again from where the bot stands, so a
 * random landing or a failed roll is walked on from wherever it left the bot. A way with no hop is walked on the
 * plane (walkOnPlane), as is a destination the graph has no way to on the bot's own plane, unless the walk gave up on
 * a move on the way (`cross-failed`). A move the game refuses (or that did nothing, or the bot fell off MAX_FALLS times) is
 * given up on (see runAvoided and Learned for how long), and a destination on the plane with no way left after
 * that is walked on the plane. Inside a step a hop starts only with its ticks (hopTicks) left
 * before the walk's reserve, else the walk ends `no-time` (an advancing `timeout` once it has moved).
 */
export function* walkRoute(ctx: ActionContext, dest: Tile, tolerance: number, opts: WalkOptions): Op<WalkResult> {
    try {
        return yield* walkHops(ctx, dest, tolerance, opts);
    } finally {
        // Whatever ended the walk, the idle gap to the next one counts from here.
        const r = progressOf.get(ctx);
        if (r) r.lastTick = ctx.state().tick;
    }
}

function* walkHops(ctx: ActionContext, dest: Tile, tolerance: number, opts: WalkOptions): Op<WalkResult> {
    const start = ctx.state();
    const what = `(${dest.x}, ${dest.z}) on level ${dest.level}`;
    const p0 = start.player;
    if (
        p0 &&
        planeOf(p0.level, p0.worldX, p0.worldZ) === planeOf(dest.level, dest.x, dest.z) &&
        chebyshev(posOf(p0), dest) <= tolerance
    ) {
        hopHistory.delete(ctx);
        progressOf.delete(ctx);
        return { ok: true, message: 'Already at destination' };
    }
    // On its own level a walk names the destination as walkOnPlane does.
    const own = p0?.level === dest.level ? `(${dest.x}, ${dest.z})` : what;
    const { maxTicks, reserve, noTime } = walkBudget(ctx, opts, own);
    if (noTime) return noTime;
    const deadline = start.tick + maxTicks;
    const rec = newLearned(ctx, opts.met ?? [], opts.spells || ctx.walkSpells);
    let madeMove = false;
    /** That move put the bot where it stands: any but a bank detour. */
    let put = false;
    for (let hop = 0; hop <= MAX_WALK_HOPS; hop++) {
        const s = ctx.state();
        const p = s.player;
        if (!p) return { ok: false, reason: 'no-player', message: 'No player state' };
        if (s.tick >= deadline)
            return {
                ok: false,
                reason: 'timeout',
                advancing: hop > 0,
                message: `Walk to ${what} ran out of its ${maxTicks} ticks at (${p.worldX}, ${p.worldZ}) level ${p.level}`,
            };
        const here = { level: p.level, x: p.worldX, z: p.worldZ };
        const samePlane = planeOf(here.level, here.x, here.z) === planeOf(dest.level, dest.x, dest.z);
        if (samePlane && chebyshev(here, dest) <= tolerance) {
            hopHistory.delete(ctx);
            progressOf.delete(ctx);
            return { ok: true, message: 'Arrived' };
        }
        const stalled = noProgress(ctx, dest, here, s.tick, madeMove, hop === 0);
        if (stalled) return stalled;
        const landed = madeMove && put;
        madeMove = false;
        if (unspentOf.has(ctx)) yield* putBack(ctx, reserve);
        yield* retryStuck(ctx, rec, here);
        const way = planRoute(ctx, ctx.state(), dest, tolerance, rec);
        if (rec.dry && !rec.saidDry) {
            rec.saidDry = true;
            const { spell, saves } = rec.dry;
            yield* log(
                `walk: ${TELEPORTS[spell].name} left out, its runes short or kept for a later leg (would save ${saves} run ticks)`,
                {
                    teleportLeftOut: spell,
                },
            );
        }
        const next = firstHop(way?.hops);
        if (!next) {
            // A walk that gave up on a move and finds no way left ends; one with no hop to make, or a destination the
            // graph does not reach, is walked on the plane, as is one whose graph planned a way to a stand the
            // pathfinder could not walk to (the graph's way there is not the collision's).
            if (!way && rec.failed && !(samePlane && rec.unreached))
                return { ok: false, reason: 'cross-failed', message: `No way left to ${what}: ${rec.failed}` };
            if (samePlane) {
                const last = yield* walkOnPlane(ctx, dest.x, dest.z, tolerance, {
                    maxTicks: deadline - s.tick,
                    reserveTicks: reserve,
                    met: rec.met,
                    landed,
                    ...(opts.done && { done: opts.done }),
                    ...(opts.maxRouteTiles === undefined ? {} : { maxRouteTiles: opts.maxRouteTiles }),
                });
                if (last.ok) {
                    hopHistory.delete(ctx);
                    progressOf.delete(ctx);
                    return last;
                }
                // A fallback after the graph's way was given up on says why it was, as cross-failed would.
                const why = !way
                    ? rec.failed
                        ? `; no way left to ${what}: ${rec.failed}`
                        : lostWay(ctx, dest, tolerance, rec)
                    : '';
                return failedLeg({ ...last, message: last.message + why }, hop > 0);
            }
            return {
                ok: false,
                reason: 'no-connector',
                message: `No connector from level ${here.level} (${here.x}, ${here.z}) to ${what}${rec.failed ? `; the last hop that failed: ${rec.failed}` : lostWay(ctx, dest, tolerance, rec)}`,
            };
        }
        const cast = castAfter(way?.hops, next);
        const needs = hopTicks(next, cast);
        const name = hopName(next);
        const stand = next.kind === 'climb' ? next.connector.stand : next.stand;
        // A door beside the approach that the walk opens from its free side walks the bot through: the move is made, and
        // walking back to the stand would send the door's op from the locked side.
        const sides = next.kind === 'cross' && next.move.via === 'gate' ? next.move.landings : [];
        const over = ({ player: me }: BotWorldState) =>
            !!me && sides.some(t => sameTile(t, { level: me.level, x: me.worldX, z: me.worldZ }));
        // The stand tile exactly: a tile beside it can be across a wall (the Falador stairs are in a house).
        const walked = yield* walkOnPlane(ctx, stand.x, stand.z, next.kind === 'bank' ? BANK_STAND_RADIUS - 1 : 0, {
            maxTicks: deadline - s.tick,
            reserveTicks: reserve + needs,
            met: rec.met,
            landed,
            ...((opts.done || sides.length) && {
                done: (x: BotWorldState) => opts.done?.(x) === true || (sides.length > 0 && !over(s) && over(x)),
            }),
        });
        // The caller's `done` ends the whole walk: no hop is made from short of its stand.
        if (opts.done?.(ctx.state())) return { ok: true, message: 'Arrived' };
        if (walked.ok && !over(s) && over(ctx.state())) {
            madeMove = put = true;
            triedHop(ctx, `${name} (walked through)`);
            yield* log(`walk: walked through ${name} on the way to it`);
            continue;
        }
        const now = ctx.state().player;
        const progressed = hop > 0 || (!!now && chebyshev(posOf(now), stand) < chebyshev(here, stand));
        if (!walked.ok) {
            if (next.kind === 'climb' || FINAL_LEG.has(walked.reason))
                return failedLeg(walked, progressed, `walking to the ${name}: `);
            const again = repeatedHops(
                ctx,
                `${name} failed at (${here.x}, ${here.z}) level ${here.level}: ${walked.reason}`,
            );
            if (again) return stuckOnHops(again);
            rec.failed = `walking to the ${name}: ${walked.message}`;
            triedHop(ctx, `${name} (${walked.reason})`);
            giveUp(next, rec, rec.failed);
            if (next.kind === 'cross' && walked.reason === 'stuck') noteStuck(ctx, next);
            rec.unreached = true;
            yield* log(`walk: ${rec.failed}; planning without it`);
            continue;
        }
        const left = ctx.stepTicksLeft();
        if (left !== undefined && left - reserve < needs) {
            const message = `No time for the ${name}: the step has ${left} ticks left and needs ${needs + reserve}`;
            return failedLeg({ ok: false, reason: 'no-time', message }, progressed);
        }
        let crossed = true; // climb and bank hops always count; a failed bank hop is still recorded
        if (next.kind === 'climb') {
            const c = next.connector;
            if (c.hazard) yield* log(`walk: WARNING at the ${c.name}: ${c.hazard}`);
            const climbed = yield* climb(ctx, c);
            if (!climbed.ok) return { ok: false, reason: 'climb-failed', message: `${name}: ${climbed.message}` };
            yield* log(`walk: climbed ${c.direction} the ${c.name}`);
        } else if (next.kind === 'bank' && cast) crossed = yield* fetchHop(ctx, next, cast, rec, reserve);
        else if (next.kind === 'bank') yield* bankHop(ctx, next, rec);
        else if (next.kind === 'spell') crossed = yield* spellHop(ctx, next, rec);
        else
            crossed = yield* crossHop(ctx, next, rec, deadline, () => {
                const again = firstHop(planRoute(ctx, ctx.state(), dest, tolerance, rec)?.hops);
                return again?.kind === 'cross' && moveKey(again.move) === moveKey(next.move);
            });
        // A move that fell or was refused has its own limits (MAX_FALLS, giving the move up).
        if (!crossed) {
            triedHop(ctx, `${name} (${rec.failed ?? 'failed'})`);
            continue;
        }
        madeMove = true;
        put = next.kind !== 'bank' || !!cast;
        triedHop(ctx, `${name} (made)`);
        const after = ctx.state().player;
        const to = after ? `(${after.worldX}, ${after.worldZ}) level ${after.level}` : 'nowhere';
        const cycle = repeatedHops(ctx, `${name} from (${here.x}, ${here.z}) level ${here.level} to ${to}`);
        if (cycle) return stuckOnHops(cycle);
    }
    const why = rec.failed ? `; the last hop that failed: ${rec.failed}` : '';
    return { ok: false, reason: 'gave-up', message: `Could not reach ${what} in ${MAX_WALK_HOPS} hops${why}` };
}

/**
 * Makes a move of the way (cross.ts; the Gnome Stronghold gate by gate.ts's passGate), noting what the walk learns:
 * the wizard it came in by (an npc the graph's came-from requirements name), a move refused (given up on for the rest
 * of the run, as is a lock not picked in its cap; one that failed for want of a target or an item, by clicks the server discarded, or a trapped lock that
 * left the bot hurt, for the rest of the walk). A failed roll is tried again where it leaves the bot while `stillBest` holds and another attempt ends
 * by `deadline`; one that leaves it elsewhere (or is not tried again) is planned again from there, until the move has
 * fallen MAX_FALLS times on the walk, when it is given up on and named as the hop that failed. Returns whether the
 * move was made.
 */
function* crossHop(
    ctx: ActionContext,
    h: Extract<Hop, { kind: 'cross' }>,
    rec: Learned,
    deadline: number,
    stillBest: () => boolean,
): Op<boolean> {
    const m = h.move;
    const name = hopName(h);
    if (isGnomeGate(m)) {
        const r = yield* passGate(ctx, GNOME_GATE, h.landing.z > m.at.z ? 'in' : 'out');
        if (r.ok) yield* log('walk: passed the Gnome Stronghold gate');
        else {
            rec.skipped.add(moveKey(m));
            rec.failed = `${name}: ${r.message}`;
            yield* log(`walk: ${rec.failed}; planning without it`);
        }
        return r.ok;
    }
    const r = yield* cross(ctx, m, { deadline, retry: () => !m.roll?.fail.to && stillBest() });
    if (r.ok) {
        const came = m.act.kind === 'npc-op' ? cameFrom(m.act.npc) : undefined;
        if (came && worldOf(ctx).graph.cameFrom.has(came)) {
            for (const t of rec.met) if (t.startsWith(CAME_FROM)) rec.met.delete(t);
            rec.met.add(came);
        }
        stayedOf(ctx).delete(moveKey(m));
        yield* log(`walk: crossed ${name}${r.attempts > 1 ? ` in ${r.attempts} attempts` : ''}`);
        return true;
    }
    if (r.reason === 'fell') {
        // A fall the walk's budget left no time to try again ends in its timeout, not as the move's.
        if (!retryFits(m, ctx.state().tick, deadline)) {
            yield* log(`walk: ${r.message}; no time to try it again`);
            return false;
        }
        const key = moveKey(m);
        const falls = (rec.falls.get(key) ?? 0) + 1;
        rec.falls.set(key, falls);
        if (falls < MAX_FALLS) {
            yield* log(`walk: ${r.message}; planning again from here`);
            return false;
        }
        rec.failed = `${r.message} (fell ${falls} times)`;
        rec.avoid.set(key, rec.failed);
        yield* log(`walk: fell: ${rec.failed}; planning without it`);
        return false;
    }
    rec.failed = r.message;
    // A refusal (a lock missed its whole cap counts) or a move that did nothing is given up on for the run; a target out of
    // sight, a missing item, low hitpoints, a failed send or discarded clicks may not recur.
    // Discarded with the loc in place is no passer's doing: a second walk of the run that meets it is the last.
    const again = r.reason === 'discarded' && r.stayed && stayedOf(ctx).has(moveKey(m));
    if (r.reason === 'discarded' && r.stayed) stayedOf(ctx).add(moveKey(m));
    if (r.reason === 'refused' || r.reason === 'no-move' || again) rec.avoid.set(moveKey(m), r.message);
    else rec.skipped.add(moveKey(m));
    yield* log(`walk: ${r.reason}: ${r.message}; planning without it`);
    return false;
}

/**
 * A spell teleport's hop (teleport.ts castWhenFree: a click the server drops behind a script delay, such as the ladder
 * climb just before it, is made again while no law rune has gone). One that fails is passed up for this walk.
 * It is given up on for the rest of the run when runes went and the bot did not, or after MAX_SILENT_CASTS walks in a row on
 * which it did nothing without a word (a due random event eats one click only); and, when the server refused it, until what
 * it was refused for reads differently (spellStanding). Returns whether the bot landed.
 */
function* spellHop(ctx: ActionContext, h: Extract<Hop, { kind: 'spell' }>, rec: Learned): Op<boolean> {
    const spell = TELEPORTS[h.spell];
    const run = spellsOf(ctx);
    const laws = countItems(ctx.state(), LAW_RUNE);
    const r = yield* castWhenFree(ctx, spell);
    if (r.ok) {
        run.silent.delete(h.spell);
        yield* log(`walk: cast ${spell.name}`);
        return true;
    }
    rec.skipped.add(spellKey(h.spell));
    if (r.reason === 'level' || r.reason === 'not-learnt' || r.reason === 'no-runes' || r.reason === 'refused') {
        rec.avoid.set(spellKey(h.spell), r.message);
        run.lacking.set(h.spell, { why: r.reason, read: spellStanding(ctx.state(), h.spell, r.reason) });
    } else if (r.reason === 'no-teleport' && countItems(ctx.state(), LAW_RUNE) < laws) {
        rec.avoid.set(spellKey(h.spell), r.message);
    } else if (r.reason === 'no-teleport') {
        const silent = (run.silent.get(h.spell) ?? 0) + 1;
        run.silent.set(h.spell, silent);
        if (silent >= MAX_SILENT_CASTS) rec.avoid.set(spellKey(h.spell), `${r.message} (on ${silent} walks in a row)`);
    }
    yield* log(`walk: ${spell.name} ${r.reason}: ${r.message}; planning without it`);
    return false;
}

/**
 * A bank detour's hop: opens the bank and withdraws what the way on needs. An obj the bank turns out not to hold (or a
 * bank that does not open) is noted absent, so the walk plans again without it.
 */
function* bankHop(ctx: ActionContext, h: Extract<Hop, { kind: 'bank' }>, rec: Learned): Op<void> {
    const name = hopName(h);
    const r = yield* withBank(
        ctx,
        (function* (): Op<void> {
            for (const w of h.withdraw) {
                const id = configId('obj', w.obj);
                const item = ctx.state().bank.items.find(i => i.id === id);
                if (!item) {
                    rec.absent.add(w.obj);
                    yield* log(`walk: ${name} holds no ${w.obj}; planning without it`);
                    continue;
                }
                const got = yield* withdraw(ctx, item, Math.min(w.count, item.count));
                if (got.ok) yield* log(`walk: withdrew ${got.amountWithdrawn} ${item.name} at ${name}`);
                else {
                    rec.absent.add(w.obj);
                    yield* log(`walk: withdrawing ${item.name} at ${name}: ${got.message}`);
                }
            }
        })(),
    );
    if (r.ok) return;
    for (const w of h.withdraw) rec.absent.add(w.obj);
    yield* log(`walk: ${name} did not open (${r.message}); planning without it`);
}

/** Runes a fetched cast (fetchHop) took from a bank: what the pack held of each before, until they are spent or put back. */
interface Unspent {
    stand: Tile;
    runes: { id: number; name: string; count: number; before: number }[];
}
/** By the run's context, so that a walk cut off between the bank and the cast leaves the next one its runes to see to. */
const unspentOf = new WeakMap<object, Unspent>();

/** What of the fetched runes the pack still holds over what it held before them. */
const stillHeld = (s: BotWorldState, { runes }: Unspent) =>
    runes.map(r => ({ ...r, count: Math.min(r.count, countItemId(s, r.id) - r.before) })).filter(r => r.count > 0);

/**
 * Puts back what a fetched cast did not spend, so that the step after the walk finds the slots it had. Away from the bank,
 * or when it does not take them (transfer sends again once), the runes stay in the pack and the log says so (`runesLeft`): a later walk casts with them.
 */
function* putBack(ctx: ActionContext, reserve: number): Op<void> {
    const owed = unspentOf.get(ctx);
    if (!owed) return;
    const me = ctx.state().player;
    const here = !!me && me.level === owed.stand.level && chebyshev(posOf(me), owed.stand) <= BANK_STAND_RADIUS;
    let left = stillHeld(ctx.state(), owed);
    const ticks = ctx.stepTicksLeft();
    const list = () => left.map(r => `${r.count} ${r.name}`).join(', ');
    if (left.length && here) {
        // no time in this step: the next one's walk does it
        if (ticks !== undefined && ticks - reserve < bankStopTicks(TRANSFER_ATTEMPTS)) return;
        const what = list();
        yield* withBank(
            ctx,
            (function* (): Op<void> {
                const { inventory } = ctx.state();
                const moves = left.flatMap(r => {
                    const deposit = inventory.find(i => i.id === r.id);
                    return deposit ? [{ deposit, amount: r.count }] : [];
                });
                yield* transfer(ctx, moves);
            })(),
        );
        left = stillHeld(ctx.state(), owed);
        if (!left.length) yield* log(`walk: put back ${what}`);
    }
    if (left.length) yield* log(`walk: ${list()} from the bank left in the pack`, { runesLeft: left.map(r => r.name) });
    unspentOf.delete(ctx);
}

/**
 * The bank stop and the cast it is for (fetchWay), as one hop. The open bank is asked for the whole order, the later legs'
 * runes and the slots before anything is taken, and a fight that has begun by then, or before the cast, ends it. What was
 * taken and not spent goes back (putBack). Returns whether the bot was cast away; the walk goes for no other
 * runes after one that failed, but by a record that was wrong, which it corrects.
 */
function* fetchHop(ctx: ActionContext, h: BankStop, cast: SpellCast, rec: Learned, reserve: number): Op<boolean> {
    const spell = TELEPORTS[cast.spell];
    const name = hopName(h);
    const keep = typeof rec.spells === 'object' && 'keep' in rec.spells ? rec.spells.keep : {};
    const FIGHT = 'in a fight';
    /** Takes the runes, all or (short of a transfer that fails) none; returns why not. */
    function* take(): Op<string | undefined> {
        const s = ctx.state();
        if (inFight(s)) return FIGHT;
        const rows = h.withdraw.map(w => ({ ...w, item: s.bank.items.find(i => i.id === configId('obj', w.obj)) }));
        const short = rows.filter(r => (r.item?.count ?? 0) < r.count).map(r => r.obj);
        if (short.length) {
            for (const obj of short) rec.absent.add(obj);
            rec.noFetch = false;
            return `it is short of ${short.join(', ')}`;
        }
        const banked = (rune: string) => s.bank.items.find(i => i.name === rune)?.count ?? 0;
        if (!leavesKept(s, spell, keep, banked)) return 'its runes are kept for a later leg';
        const order = rows.flatMap(({ item, count }) => (item ? [{ item, count }] : []));
        const slots = order.filter(o => !countItemId(s, o.item.id)).length;
        if (slots > INVENTORY_SLOTS - s.inventory.length) return 'the pack has no room';
        unspentOf.set(ctx, {
            stand: h.stand,
            runes: order.map(({ item: { id, name: rune }, count }) => ({
                id,
                name: rune,
                count,
                before: countItemId(s, id),
            })),
        });
        const got = yield* transfer(
            ctx,
            order.map(({ item, count }) => ({ withdraw: item, amount: count })),
        );
        return got.find(g => !g.ok)?.message;
    }
    rec.noFetch = true;
    let why: string | undefined = inFight(ctx.state()) ? FIGHT : undefined;
    if (!why) {
        const r = yield* withBank(ctx, take());
        why = r.ok ? r.value : `it did not open (${r.message})`;
    }
    if (!why && inFight(ctx.state())) why = FIGHT;
    if (!why) {
        yield* log(`walk: withdrew ${h.withdraw.map(w => `${w.count} ${w.obj}`).join(', ')} at ${name}`);
        if (yield* spellHop(ctx, cast, rec)) {
            unspentOf.delete(ctx);
            return true;
        }
    } else {
        rec.failed = `${name}, for ${spell.name}: ${why}`;
        yield* log(`walk: ${rec.failed}; planning without it`);
    }
    // a record that was wrong is right now: the bank has been seen open
    if (rec.noFetch) shunBank(ctx, h.stand);
    yield* putBack(ctx, reserve);
    return false;
}
