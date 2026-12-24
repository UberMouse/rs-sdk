// The doors, gates and webs on a walk's way: which one to open, opening it, and giving up on one.
import type { BotWorldState, NearbyLoc } from '../../../sdk/types';
import { log, type Op, wait } from '../../core/op';
import { chebyshev } from '../../lib/connectors';
import { TICK_MS } from '../../lib/util';
import { isInWilderness } from '../../lib/wilderness';
import { interactLoc } from '../interact';
import { messageCursor, messageSince } from '../messages';
import type { DoorInfo } from '../paths';
import { isEastOfToll, isTollGate, payToll, TOLL_MAX_TICKS } from '../toll';
import { allowed, awaitLeg, isDone, outOfTime, pause, type Point, posOf, sendWalk, tileKey, type Walk } from './legs';
import { doorKey, noteLocked } from './locked-doors';

/** Slashes of one web a walk tries (each cuts it half the time) before it routes around. */
export const WEB_SLASH_ATTEMPTS = 6;

/** Blocking-door opens a walk tries when it is stuck (upstream MAX_DOOR_RETRIES). */
const MAX_DOOR_RETRIES = 3;

/** Failed opens of one door before the walk routes around it. */
const DOOR_FAIL_LIMIT = 3;

/** Times a walk goes back to one door that was open for somebody else only. */
const MAX_RETURNS = 10;

/**
 * The ticks a walk stands by a door that is gone before it takes it for open. Another player's passage takes it away for 3
 * (open_and_close_doors.rs2) and it shows on the 4th; the states come 1 to 3 ticks late on the public server, and only the
 * change of that between two states adds to what the walk sees: 2.
 */
const AWAY_TICKS = 4 + 2;

/** How far a door may be to be opened: a door on the route, or the nearest openable when stuck. */
export const DOOR_REACH = 15;

/** openDoorAt's 8 s wait for the door to change, in ticks. */
export const DOOR_OPEN_TICKS = Math.ceil(8000 / TICK_MS);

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

type DoorOpen = 'opened' | 'already-open' | 'locked' | 'cant-reach' | 'not-found' | 'no-blade' | 'unslashed';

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
    return !shownShut(s, door);
}

/** Gives up on a door for the rest of the walk: its next routes go round it. */
function* routeAround(w: Walk, door: DoorInfo, why: string, what = 'door'): Op<void> {
    w.avoided.set(doorKey(door), door);
    yield* log(`walk: ${what} at (${door.x}, ${door.z}) ${why}; routing around it`);
}

/** Counts a failed open of the door at `key`: how many so far. */
function failedOpen(w: Walk, key: string): number {
    const fails = (w.doorFails.get(key) ?? 0) + 1;
    w.doorFails.set(key, fails);
    return fails;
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
            // The toll gate is locked only while the bot has no coins, which changes: not remembered.
            if (!isTollGate(door)) noteLocked(w.ctx.state(), door);
            shut.delete(key);
            yield* routeAround(w, door, 'is locked');
        } else if (r === 'no-blade') {
            w.noBlade = { x: door.x, z: door.z };
            yield* log(`walk: web at (${door.x}, ${door.z}): only a sharp blade can cut it`);
        } else if (r === 'unslashed') {
            shut.delete(key);
            yield* routeAround(w, door, `not cut in ${WEB_SLASH_ATTEMPTS} slashes`, 'web');
        } else {
            const fails = failedOpen(w, key);
            if (fails >= DOOR_FAIL_LIMIT) {
                shut.delete(key);
                yield* routeAround(w, door, `out of reach ${fails} times`);
            } else if (!isDone(w))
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
            if (!isDone(w)) yield* pause(w, 1);
            return true;
        }
    }
    // Cut off, not failed.
    if (isDone(w)) return false;
    // Upstream looks again after the failed open: the nearest may have changed as the bot moved.
    const s = w.ctx.state();
    const blocking = openables(w)[0];
    if (blocking) {
        const level = s.player?.level ?? 0;
        const fails = failedOpen(w, tileKey(blocking));
        const door = w.paths.doorAt(level, blocking.x, blocking.z);
        if (fails >= DOOR_FAIL_LIMIT && door && !w.avoided.has(doorKey(door)))
            yield* routeAround(w, door, 'will not open');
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
    w.standOpen.delete(tileKey(door));
    if (isTollGate(door)) {
        // Only to cross it: a bot already on the side it is heading for (just through, or the route runs beside it) pays nothing.
        if (!crossesToll(w, toward)) return 'already-open';
        return yield* payTollAt(w);
    }
    let first = yield* tryOpen(w, door, open.opIndex);
    for (let n = 0; n < DOOR_WAKES && first === 'woke' && !isDone(w); n++)
        first = yield* tryOpen(w, door, open.opIndex);
    if (first === 'opened' || first === 'locked') return first;
    if (!(yield* walkBeside(w, door)) || isDone(w)) return 'cant-reach';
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
 * can be opened; false when the walk is done, and for one that stays away: something else stopped the bot, and the walk
 * takes the door for open (`standsOpen`).
 */
export function* backTo(w: Walk, door: DoorInfo): Op<boolean> {
    w.returns.set(doorKey(door), (w.returns.get(doorKey(door)) ?? 0) + 1);
    const beside = yield* walkBeside(w, door);
    if (isDone(w)) return false;
    if (beside) {
        if (shownShut(w.ctx.state(), door)) return true;
        const back = (s: BotWorldState) => shownShut(s, door) || w.done?.(s) === true;
        yield* wait(`door at (${door.x}, ${door.z}) back`, back, allowed(w, AWAY_TICKS));
        if (isDone(w)) return false;
        if (shownShut(w.ctx.state(), door)) return true;
    }
    w.standOpen.add(tileKey(door));
    return false;
}

const shownShut = (s: BotWorldState, door: Point) =>
    s.nearbyLocs.some(l => l.x === door.x && l.z === door.z && isShut(l));

/** Whether `door` stayed away while the walk stood by it, and has not been seen shut since. */
export function standsOpen(w: Walk, door: Point): boolean {
    if (shownShut(w.ctx.state(), door)) w.standOpen.delete(tileKey(door));
    return w.standOpen.has(tileKey(door));
}

/** Walks to a tile beside `door`, trying each cardinal side nearest first. True once beside it; no further once the walk is done. */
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
        if (outOfTime(w) || isDone(w)) return false;
        yield* sendWalk(w, side);
        const moved = yield* awaitLeg(w, side, 1, w.done);
        if (moved.arrived) return true;
        const q = moved.state.player;
        if (q && adjacent(posOf(q), door)) return true;
    }
    return false;
}
