// The doors a walk opens (openDoorBy, tryOpenDoor, openDoorAt, payTollAt, slashWebAt, tryOpen, walkBeside) and the
// locked-door memory. Also the lowest module of walk/: it holds the Walk state, its budget helpers (allowed,
// outOfTime, pause) and the leg send and wait (sendWalk, awaitLeg), which walkBeside needs and plane.ts shares, so
// doors <- plane <- hops <- walk has no cycle.
import type { BotWorldState, NearbyLoc } from '../../../sdk/types';
import { log, type Op, send, wait } from '../../core/op';
import { chebyshev } from '../../lib/connectors';
import { isAttacked } from '../../lib/interrupts';
import { TICK_MS } from '../../lib/util';
import { isInWilderness } from '../../lib/wilderness';
import type { ActionContext } from '../context';
import { LOC_BACK_TICKS } from '../cross';
import { interactLoc } from '../interact';
import { isEastOfToll, isTollGate, payToll, TOLL_MAX_TICKS } from '../toll';
import { messageCursor, messageSince } from '../messages';
import type { DoorInfo, Pathfinder } from '../paths';

/** Slashes of one web a walk tries (each cuts it half the time) before it routes around. */
export const WEB_SLASH_ATTEMPTS = 6;
/** Blocking-door opens a walk tries when it is stuck (upstream MAX_DOOR_RETRIES). */
const MAX_DOOR_RETRIES = 3;
/** Failed opens of one door before the walk routes around it. */
const DOOR_FAIL_LIMIT = 3;
/** How far a door may be to be opened: a door on the route, or the nearest openable when stuck. */
export const DOOR_REACH = 15;

/** openDoorAt's 8 s wait for the door to change, in ticks. */
export const DOOR_OPEN_TICKS = Math.ceil(8000 / TICK_MS);
/** Running speed, in tiles a tick. */
const RUN_TILES_PER_TICK = 2;
/** Further from one state to the next than this is no run, even with a state missed between. */
const CARRIED_TILES = 2 * RUN_TILES_PER_TICK;
/**
 * A leg gets this many times the ticks running straight to its waypoint takes: the server's route there
 * can be longer than the straight line (round a corner, a door), and the send itself can cost a tick.
 */
const LEG_SLACK = 1.5;

/** A leg has stopped when the bot, once on its way, has not moved for this many ticks. */
const STOPPED_TICKS = 2;
/**
 * The ticks a click the client took gets to show the bot's first step. On the public server every one of 1143 showed it
 * after one or two (2026-12-24), and a third of them after two: a limit of two had no room left.
 */
const START_TICKS = 5;
/** What the server says to the walk click of a stunned or frozen bot, which it drops (their walktriggers) but counts as no refusal. */
const HELD = /^(you're stunned!|a magical force stops you from moving)/i;
const MIN_LEG_TICKS = 3;
/** Clicks sent again a tick after the last on one landing: the longest known hold is 4 ticks (the druid's bridge). */
const LANDING_REPEATS = 4;

// The door ops the walker sends: Open, or Unlock (a door whose script lets a bot through unkeyed, or fails "You need a key.").
const OPEN = /^(open|unlock)$/i;
const SLASH = /^slash$/i;
const LOCKED = /locked|need a key/i;
const NO_BLADE = /sharp blade/i;
const WEB_CUT_FAILED = /fail to cut/i;
// A web has no locked outcome, so its stop set differs from DOOR_REFUSAL; NO_BLADE is a subset of WEB_STOP.
const WEB_STOP = /sharp blade|can't reach|cannot reach/i;
const DOOR_REFUSAL = /locked|need a key|can't reach|cannot reach/i;
// The Taverley cauldron doors (prison_doors.rs2) wake a Suit of armour instead of opening, one per suit standing.
const DOOR_WOKE = /comes to life/i;
/** Opens a walk sends again at once after the door woke a suit instead: the door has two. */
const DOOR_WAKES = 2;
/** Times a walk goes back to one door that was open for somebody else only. */
const MAX_RETURNS = 10;

export type Point = { x: number; z: number };
type DoorOpen = 'opened' | 'already-open' | 'locked' | 'cant-reach' | 'not-found' | 'no-blade' | 'unslashed';

/** One walk's shared state: its budget and the doors it has given up on. */
export interface Walk {
    ctx: ActionContext;
    paths: Pathfinder;
    target: Point;
    startTick: number;
    /** The tick the walk ends `timeout` at. */
    deadline: number;
    /** Doors given up on, routed around (upstream's temporary door blocklist). */
    avoided: Map<string, DoorInfo>;
    /** The keys of `avoided` that came from the memory of earlier walks (lockedDoors), not this walk's own finds. */
    remembered: Set<string>;
    /** The doors on this level the account may not pass (lib/barred-doors.ts), by tileKey: never opened. */
    barred: ReadonlyMap<string, DoorInfo>;
    /** Failed opens per door. */
    doorFails: Map<string, number>;
    /** Blocking-door opens tried so far. */
    doorRetries: number;
    /** Times the walk went back to each door that was shut again before the bot was through (`backTo`). */
    returns: Map<string, number>;
    /** The client took none of the last walk click: the bot goes nowhere for it, and what it was on goes on. */
    refused?: boolean;
    /** The web the server said needs a sharper weapon: ends the walk `no-blade`. */
    noBlade?: Point;
    /** The caller's `WalkOptions.done`: a waypoint leg ends the tick it holds, as a run's leg is many ticks. */
    done?: (s: BotWorldState) => boolean;
    /** The walk may not enter the Wilderness: no door inside it is opened, no tile in it walked to beside one. */
    tame?: boolean;
    /** The tile the bot was seen on before the one it is on now. */
    before?: Point;
    /** Where a move of the way has just put the bot, until its first step from there (`offLanding`). */
    landing?: { at: Point; refused: boolean; repeats: number };
}

export const posOf = (p: { worldX: number; worldZ: number }): Point => ({ x: p.worldX, z: p.worldZ });
export const tileKey = (p: Point) => `${p.x},${p.z}`;
export const doorKey = (d: DoorInfo) => `${d.level},${d.x},${d.z}`;
const hasOpen = (l: NearbyLoc) => l.optionsWithIndex.some(o => OPEN.test(o.text));
/** A closed door, gate or web: it has an Open or Slash option (an open one has neither). */
const isShut = (l: NearbyLoc) => l.optionsWithIndex.some(o => OPEN.test(o.text) || SLASH.test(o.text));
const adjacent = (a: Point, b: Point) => chebyshev(a, b) === 1;
/** Within this many tiles a door's loc is in the state, so its absence means the door stands open. */
const DOOR_SEEN_TILES = 12;

/** Whether the state shows `door` open: in view, with no closed door or web on its tile (an opened one moves off it). */
export function seenOpen(s: BotWorldState, door: Point): boolean {
    const p = s.player;
    if (!p || chebyshev(posOf(p), door) > DOOR_SEEN_TILES) return false;
    return !s.nearbyLocs.some(l => l.x === door.x && l.z === door.z && isShut(l));
}

/** Ticks of `n` the walk's budget still allows. */
export const allowed = (w: Walk, n: number) => Math.max(0, Math.min(n, w.deadline - w.ctx.state().tick));
export const outOfTime = (w: Walk, s: BotWorldState = w.ctx.state()) => s.tick >= w.deadline;

/** Walks `n` ticks, or what is left of the budget. */
export function* pause(w: Walk, n: number): Op<void> {
    yield* wait(`ticks:${n}`, () => false, allowed(w, n));
}

/**
 * The doors this process's walks found locked, by player and doorKey, and the tick each was found at. A locked door
 * stays locked, and finding it out again costs the walk to it and the refused open (6-9 ticks); a plan's task runs
 * each walk afresh (one ctx per run), so the memory is the process's, as the SDK's is for its 30 s. It lasts
 * LOCKED_DOOR_TTL_TICKS (a quest or key may open it since), and an entry stamped after the present tick is from an
 * earlier session of the same name and is dropped.
 */
const lockedDoors = new Map<string, Map<string, { door: DoorInfo; tick: number }>>();
/** How long a door found locked is routed around by every walk of the process, in ticks (about 20 minutes). */
export const LOCKED_DOOR_TTL_TICKS = 3000;

/** The doors still known locked for the player in `s`, to start a walk's `avoided` with. */
export function knownLocked(s: BotWorldState): Map<string, DoorInfo> {
    const out = new Map<string, DoorInfo>();
    const known = lockedDoors.get(s.player?.name ?? '');
    if (!known) return out;
    for (const [k, e] of known) {
        if (e.tick <= s.tick && s.tick < e.tick + LOCKED_DOOR_TTL_TICKS) out.set(k, e.door);
        else known.delete(k);
    }
    return out;
}

/** Forgets every remembered locked door (for tests: the memory is the process's). */
export function clearLockedDoors(): void {
    lockedDoors.clear();
}

/**
 * A walk with no way left while it avoids doors remembered from earlier walks: forgets them (memory and this walk's
 * avoided set) so the next route tries them afresh; once per walk. False when there was nothing remembered to retry.
 */
export function retryRemembered(w: Walk): boolean {
    const keys = [...w.remembered].filter(k => w.avoided.has(k));
    w.remembered.clear();
    if (!keys.length) return false;
    const known = lockedDoors.get(w.ctx.state().player?.name ?? '');
    for (const k of keys) {
        w.avoided.delete(k);
        known?.delete(k);
    }
    return true;
}

function noteLocked(s: BotWorldState, door: DoorInfo): void {
    const name = s.player?.name ?? '';
    let known = lockedDoors.get(name);
    if (!known) lockedDoors.set(name, (known = new Map()));
    known.set(doorKey(door), { door, tick: s.tick });
}

/**
 * Opens the first route door within a tile (Manhattan) of `wp`, as upstream does: one opened (or open
 * already) leaves `shut`; a locked one is routed around from the next route on; one out of reach three
 * times is too; one the scene does not show (the collision data has a door the map does not) is skipped
 * for the next. Only one door is tried per waypoint, and the walk goes on either way. Returns the door it opened.
 */
export function* openDoorBy(
    w: Walk,
    doors: readonly DoorInfo[],
    shut: Set<string>,
    wp: Point,
): Op<DoorInfo | 'already-open' | undefined> {
    for (const door of doors) {
        if (w.barred.has(tileKey(door))) continue;
        if (w.avoided.has(doorKey(door))) return undefined;
        if (Math.abs(door.x - wp.x) + Math.abs(door.z - wp.z) > 1) continue;
        const key = tileKey(door);
        // The toll gate is crossed (and paid) only when this waypoint is on its far side: the route may
        // run through it and back to a destination on the bot's own side, and a waypoint on the near side
        // leaves it for the next one. `continue` (not 'already-open') keeps the door in `shut`, so that next waypoint retries it.
        if (isTollGate(door) && !crossesToll(w, wp)) continue;
        const r = yield* openDoorAt(w, door, wp);
        if (r === 'not-found') {
            shut.delete(key);
            continue;
        }
        if (r === 'opened' || r === 'already-open') {
            shut.delete(key);
            return r === 'opened' ? door : r;
        } else if (r === 'locked') {
            w.avoided.set(doorKey(door), door);
            // The toll gate is locked only while the bot has no coins, which changes: not remembered.
            if (!isTollGate(door)) noteLocked(w.ctx.state(), door);
            shut.delete(key);
            yield* log(`walk: door at (${door.x}, ${door.z}) is locked; routing around it`);
        } else if (r === 'no-blade') {
            w.noBlade = { x: door.x, z: door.z };
            yield* log(`walk: web at (${door.x}, ${door.z}): only a sharp blade can cut it`);
        } else if (r === 'unslashed') {
            w.avoided.set(doorKey(door), door);
            shut.delete(key);
            yield* log(
                `walk: web at (${door.x}, ${door.z}) not cut in ${WEB_SLASH_ATTEMPTS} slashes; routing around it`,
            );
        } else {
            const fails = (w.doorFails.get(key) ?? 0) + 1;
            w.doorFails.set(key, fails);
            if (fails >= DOOR_FAIL_LIMIT) {
                w.avoided.set(doorKey(door), door);
                shut.delete(key);
                yield* log(`walk: door at (${door.x}, ${door.z}) out of reach ${fails} times; routing around it`);
            } else
                yield* log(`walk: door at (${door.x}, ${door.z}) out of reach (attempt ${fails}/${DOOR_FAIL_LIMIT})`);
        }
        return undefined;
    }
    return undefined;
}

/**
 * When stuck: opens the nearest openable loc (door, gate, fence) within DOOR_REACH, at most
 * MAX_DOOR_RETRIES times a walk. When none opens, counts a failure against the nearest openable and
 * routes around it once it has DOOR_FAIL_LIMIT. True if something opened.
 */
export function* tryOpenDoor(w: Walk): Op<boolean> {
    if (w.doorRetries >= MAX_DOOR_RETRIES) return false;
    const nearest = openables(w)[0];
    if (nearest) {
        const r = yield* openDoorAt(w, nearest);
        if (r === 'no-blade') {
            w.noBlade = { x: nearest.x, z: nearest.z };
            return false;
        }
        if (r === 'opened' || r === 'already-open') {
            w.doorRetries++;
            yield* pause(w, 1);
            return true;
        }
    }
    // Upstream looks again after the failed open: the nearest may have changed as the bot moved.
    const s = w.ctx.state();
    const blocking = openables(w)[0];
    if (blocking) {
        const level = s.player?.level ?? 0;
        const key = tileKey(blocking);
        const fails = (w.doorFails.get(key) ?? 0) + 1;
        w.doorFails.set(key, fails);
        const door = w.paths.doorAt(level, blocking.x, blocking.z);
        if (fails >= DOOR_FAIL_LIMIT && door && !w.avoided.has(doorKey(door))) {
            w.avoided.set(doorKey(door), door);
            yield* log(`walk: door at (${door.x}, ${door.z}) will not open; routing around it`);
        }
    }
    return false;
}

/** Locs with an Open or Slash option within DOOR_REACH, nearest first, the barred doors left out. */
const openables = (w: Walk) => {
    const s = w.ctx.state();
    const level = s.player?.level ?? 0;
    return s.nearbyLocs
        .filter(l => isShut(l) && l.distance <= DOOR_REACH && !w.barred.has(tileKey(l)))
        .filter(l => !(w.tame && isInWilderness(level, l.x, l.z)))
        .sort((a, b) => a.distance - b.distance);
};

/**
 * Opens the door at `at`: Open on it, letting the server walk the bot there; if that neither opens it
 * nor shows it locked, walks beside it first (the server's route to it may run through the door) and
 * tries once more. The Al Kharid toll gate is paid for (10 coins, toll.ts) when the route crosses it.
 */
function* openDoorAt(w: Walk, at: Point, toward: Point = w.target): Op<DoorOpen> {
    const here = w.ctx.state().nearbyLocs.filter(l => l.x === at.x && l.z === at.z);
    const door = here.find(isShut) ?? here[0];
    if (!door) return 'not-found';
    const slash = door.optionsWithIndex.find(o => SLASH.test(o.text));
    if (slash) return yield* slashWebAt(w, door, slash.opIndex);
    const open = door.optionsWithIndex.find(o => OPEN.test(o.text));
    if (!open) return 'already-open';
    if (isTollGate(door)) {
        // Only to cross it: a bot already on the side it is heading for (just through, or the route runs beside it) pays nothing.
        if (!crossesToll(w, toward)) return 'already-open';
        return yield* payTollAt(w);
    }
    let first = yield* tryOpen(w, door, open.opIndex);
    for (let n = 0; n < DOOR_WAKES && first === 'woke'; n++) first = yield* tryOpen(w, door, open.opIndex);
    if (first === 'opened' || first === 'locked') return first;
    if (!(yield* walkBeside(w, door))) return 'cant-reach';
    const second = yield* tryOpen(w, door, open.opIndex);
    return second === 'opened' || second === 'locked' ? second : 'cant-reach';
}

/** Going to `toward` from where the bot stands crosses the toll gate's line. */
function crossesToll(w: Walk, toward: Point): boolean {
    const here = w.ctx.state().player;
    return !!here && isEastOfToll(here.worldX) !== isEastOfToll(toward.x);
}

/** The Al Kharid toll gate: pays and passes it (toll.ts), or is `locked` when the bot cannot pay, which routes around it. */
function* payTollAt(w: Walk): Op<DoorOpen> {
    const r = yield* payToll(w.ctx, { maxTicks: Math.min(TOLL_MAX_TICKS, allowed(w, TOLL_MAX_TICKS)) });
    if (r.ok) {
        yield* log('walk: paid the Al Kharid toll and passed the gate');
        return 'opened';
    }
    yield* log(`walk: Al Kharid toll gate: ${r.message}`);
    return r.reason === 'no-coins' ? 'locked' : 'cant-reach';
}

/**
 * Slashes the web until it is cut: Slash, then wait for the web to change or the game's answer. "You fail
 * to cut through it." slashes again (up to WEB_SLASH_ATTEMPTS); "Only a sharp blade ..." is `no-blade` (no
 * slash weapon wielded); a refused or unanswered slash is `cant-reach`.
 */
function* slashWebAt(w: Walk, web: NearbyLoc, option: number): Op<DoorOpen> {
    const intact = (s: BotWorldState) =>
        s.nearbyLocs.some(l => l.x === web.x && l.z === web.z && l.id === web.id && isShut(l));
    for (let attempt = 1; attempt <= WEB_SLASH_ATTEMPTS; attempt++) {
        const cursor = messageCursor(w.ctx.state());
        const sent = yield* interactLoc(web, option);
        if (!sent.ok) {
            yield* log(`walk: Slash on ${web.name} at (${web.x}, ${web.z}) not sent: ${sent.message}`);
            return 'cant-reach';
        }
        const stop = (s: BotWorldState) => messageSince(s, cursor, WEB_STOP);
        const failed = (s: BotWorldState) => messageSince(s, cursor, WEB_CUT_FAILED);
        const waited = yield* wait(
            `slash ${web.name}`,
            s => !!stop(s) || !!failed(s) || !intact(s),
            allowed(w, DOOR_OPEN_TICKS),
        );
        const said = stop(waited.state);
        if (said) return NO_BLADE.test(said) ? 'no-blade' : 'cant-reach';
        if (!intact(waited.state)) {
            yield* log(
                `walk: slashed the ${web.name} at (${web.x}, ${web.z})${attempt > 1 ? ` in ${attempt} attempts` : ''}`,
            );
            return 'opened';
        }
        if (!failed(waited.state)) return 'cant-reach';
    }
    return 'unslashed';
}

/** Sends Open on `door` and waits for it to open (gone, or no Open option), or the game's refusal. */
function* tryOpen(
    w: Walk,
    door: NearbyLoc,
    option: number,
): Op<'opened' | 'locked' | 'cant-reach' | 'woke' | 'timeout'> {
    const cursor = messageCursor(w.ctx.state());
    const sent = yield* interactLoc(door, option);
    if (!sent.ok) {
        yield* log(`walk: Open on ${door.name} at (${door.x}, ${door.z}) not sent: ${sent.message}`);
        return 'timeout';
    }
    const closed = (s: BotWorldState) =>
        s.nearbyLocs.some(l => l.x === door.x && l.z === door.z && l.id === door.id && hasOpen(l));
    const refusal = (s: BotWorldState) => messageSince(s, cursor, DOOR_REFUSAL);
    const woke = (s: BotWorldState) => messageSince(s, cursor, DOOR_WOKE);
    const waited = yield* wait(
        `open ${door.name}`,
        s => !!refusal(s) || !!woke(s) || !closed(s),
        allowed(w, DOOR_OPEN_TICKS),
    );
    const said = refusal(waited.state);
    if (said) return LOCKED.test(said) ? 'locked' : 'cant-reach';
    if (woke(waited.state)) return 'woke';
    return closed(waited.state) ? 'timeout' : 'opened';
}

/** Whether the walk may still go back to `door` (backTo). */
export const mayReturn = (w: Walk, door: DoorInfo) =>
    !w.avoided.has(doorKey(door)) &&
    !w.barred.has(tileKey(door)) &&
    !isTollGate(door) &&
    (w.returns.get(doorKey(door)) ?? 0) < MAX_RETURNS;

/**
 * Goes back to a door the walk took for open that lets the bot not through: beside it, and until it is shown shut. A door
 * that lets one player through (open_and_close_doors.rs2) is a wall in the loc's place for 3 ticks, which looks open, and
 * ends an Open on its way there. Waiting beside it leaves the next passer the least time to do so again. True when it
 * can be opened; false for one that stays away, which is open.
 */
export function* backTo(w: Walk, door: DoorInfo): Op<boolean> {
    w.returns.set(doorKey(door), (w.returns.get(doorKey(door)) ?? 0) + 1);
    if (!(yield* walkBeside(w, door))) return false;
    const shut = (s: BotWorldState) => s.nearbyLocs.some(l => l.x === door.x && l.z === door.z && isShut(l));
    if (shut(w.ctx.state())) return true;
    return (yield* wait(`door at (${door.x}, ${door.z}) back`, shut, allowed(w, LOC_BACK_TICKS))).kind === 'met';
}

/** Walks to a tile beside `door`, trying each cardinal side nearest first. True once beside it. */
function* walkBeside(w: Walk, door: Point): Op<boolean> {
    const p = w.ctx.state().player;
    if (!p) return false;
    const at = posOf(p);
    if (adjacent(at, door)) return true;
    // A leg ended for a new plan would read as this side out of reach.
    w.landing = undefined;
    const manhattan = (c: Point) => Math.abs(c.x - at.x) + Math.abs(c.z - at.z);
    const sides = [
        { x: door.x, z: door.z - 1 },
        { x: door.x, z: door.z + 1 },
        { x: door.x - 1, z: door.z },
        { x: door.x + 1, z: door.z },
    ]
        .filter(c => !(w.tame && isInWilderness(p.level, c.x, c.z)))
        .sort((a, b) => manhattan(a) - manhattan(b));
    // The nearest side may be across a wall.
    for (const side of sides) {
        if (outOfTime(w)) return false;
        yield* sendWalk(w, side);
        const moved = yield* awaitLeg(w, side, 1);
        if (moved.arrived) return true;
        const q = moved.state.player;
        if (q && adjacent(posOf(q), door)) return true;
    }
    return false;
}

/** The reason an interim send carries, so a reader of the sends tells a long leg's hops from its waypoints. */
export const INTERIM_REASON = 'walk toward';
export function* sendWalk(w: Walk, to: Point, toward?: Point, noHopTile = false): Op<void> {
    const reason = toward
        ? `${INTERIM_REASON} (${toward.x}, ${toward.z}) via (${to.x}, ${to.z})`
        : `walk to (${to.x}, ${to.z})${noHopTile ? ', no hop tile' : ''}`;
    w.refused = !(yield* send({ type: 'walkTo', x: to.x, z: to.z, running: true, reason })).success;
}

/**
 * What the state after a click says of a bot that a move has put on `w.landing`. The move's script may go on holding it
 * there (rocks climbed: 3 ticks), and the server drops each click in that time, which only a refusal tells: `again`, up
 * to LANDING_REPEATS times. A bot with no way of its own is then walked back to whoever hits it (auto-retaliate), and its
 * first step does not tell whose it is: `moved`, for a new plan from there. Under attack also with no refusal seen: the
 * client shows none on a tick the bot moves, so a hold of one tick can end in a step back that hides its dropped click.
 */
function offLanding(w: Walk, rejected: number, s: BotWorldState): 'again' | 'moved' | undefined {
    const l = w.landing;
    if (!l || !s.player) return undefined;
    const refused = (s.opFeedback?.opRejectedCount ?? 0) > rejected;
    if (chebyshev(posOf(s.player), l.at) > 0) {
        w.landing = undefined;
        return l.refused || isAttacked(s) ? 'moved' : undefined;
    }
    if (!refused) return undefined;
    l.refused = true;
    if (l.repeats >= LANDING_REPEATS || s.dialog.isOpen || s.interface.isOpen) return undefined;
    l.repeats++;
    return 'again';
}

/**
 * Waits a tick at a time until the bot is within `tolerance` of `to`, has not moved for STOPPED_TICKS (START_TICKS
 * before its first step, unless the client or the server refused the click), or has had LEG_SLACK times the ticks
 * running there takes (at least MIN_LEG_TICKS, from its first step), within the walk's budget.
 * Like upstream it judges only the states after the send, never the one it was sent on: a leg re-sent
 * to a waypoint already passed takes a tick, in which the bot carries on along its last walk. One tick
 * per wait, so the stop can compare positions; the guards act at every one. Before each it steps the run's carried item
 * actions (ActionContext.carry): the one place a walk waits with no loc or NPC interaction pending that they would cancel.
 * A standstill while a carried cast holds the bot is not a stop, nor one in which a move's script does (offLanding): the
 * click is sent again, and the leg counts from there. `replan`: the leg ended on the first step off such a landing.
 */
export function* awaitLeg(
    w: Walk,
    to: Point,
    tolerance: number,
    /** Ends the leg the tick it holds: a waypoint leg's, never a door approach's, which would read it as out of reach. */
    cut?: (s: BotWorldState) => boolean,
): Op<{ arrived: boolean; state: BotWorldState; replan?: boolean }> {
    let start = w.ctx.state();
    if (!start.player) return { arrived: false, state: start };
    let last = posOf(start.player);
    const legTicks = Math.max(
        MIN_LEG_TICKS,
        Math.ceil(Math.ceil(chebyshev(last, to) / RUN_TILES_PER_TICK) * LEG_SLACK),
    );
    let lastMoveTick = start.tick;
    let heldTicks = 0;
    /** The messages there were as the leg's click went out. */
    let cursor = messageCursor(start);
    /** The tick before the first step after the click; undefined until it shows. */
    let begun: number | undefined;
    let before = last;
    // The leg's click has just been sent.
    w.ctx.carry?.walked();
    for (;;) {
        const at = w.ctx.state().player;
        if (w.ctx.carry) {
            const here = at ? posOf(at) : last;
            yield* w.ctx.carry.step(w.ctx, {
                to,
                at: here,
                from: before,
                tiles: chebyshev(here, to),
                since: w.ctx.state().tick - start.tick,
            });
            before = here;
        }
        const s = (yield* wait(`walk to (${to.x}, ${to.z})`, () => false, allowed(w, 1))).state;
        const p = s.player;
        if (p && (p.worldX !== last.x || p.worldZ !== last.z)) {
            w.before = last;
            // Carried by a door or a script, not on its way: the leg's ticks count from the click.
            const carried = chebyshev(last, posOf(p)) > CARRIED_TILES;
            last = posOf(p);
            lastMoveTick = s.tick;
            begun ??= carried ? start.tick : s.tick - 1;
        } else if (w.ctx.carry?.holds(s)) {
            // Not stopped: the bot runs on when the cast's hold ends, and a click sent in it would be refused.
            lastMoveTick = s.tick;
            heldTicks++;
        }
        const landing = offLanding(w, start.opFeedback?.opRejectedCount ?? 0, s);
        // The next click would be refused in a cast's hold, and the bot runs on toward `to` meanwhile:
        // the leg ends the few tiles of `tolerance` later at most.
        if (p && chebyshev(posOf(p), to) <= tolerance && !w.ctx.carry?.busy(s)) return { arrived: true, state: s };
        if (landing === 'moved') return { arrived: false, state: s, replan: true };
        if (landing === 'again' && !cut?.(s) && !outOfTime(w, s)) {
            yield* sendWalk(w, to);
            w.ctx.carry?.walked();
            start = s;
            lastMoveTick = s.tick;
            heldTicks = 0;
            cursor = messageCursor(s);
            begun = undefined;
            continue;
        }
        const discarded =
            (s.opFeedback?.opRejectedCount ?? 0) > (start.opFeedback?.opRejectedCount ?? 0) ||
            !!messageSince(s, cursor, HELD);
        const starting = begun === undefined && !w.refused && !discarded;
        const stopped =
            s.tick - lastMoveTick >= (starting ? START_TICKS : STOPPED_TICKS) ||
            (!starting && s.tick - (begun ?? start.tick) - heldTicks >= legTicks);
        if (cut?.(s) || stopped || outOfTime(w, s)) return { arrived: false, state: s };
    }
}
