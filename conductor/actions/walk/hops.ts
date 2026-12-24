// The walk hop by hop: walkRoute plans the way (way.ts), walks to its first hop and makes it, and plans again from where
// that leaves the bot. stopOf is the table of the hop kinds: a climb, a crossing, a bank stop, a cast.
import type { BotWorldState } from '../../../sdk/types';
import { CAME_FROM, cameFrom } from '../../../wiki/world/requirements';
import { log, type Op } from '../../core/op';
import { BANK_STAND_RADIUS } from '../../lib/banks';
import { chebyshev, planeOf, sameTile, type Tile } from '../../lib/connectors';
import type { Hop, Move } from '../../lib/walk-graph';
import { climb, CLIMB_MAX_TICKS } from '../climb';
import type { ActionContext } from '../context';
import { cross, crossAttemptTicks, retryFits } from '../cross';
import { GATE_MAX_TICKS, GNOME_GATE, passGate } from '../gate';
import { TELEPORT_WAIT_TICKS, TELEPORTS } from '../teleport';
import { bankHop, bankStopTicks, castAfter, FETCH_HOP_TICKS, fetchHop, putBack } from './bank-hops';
import { failedLeg, walkBudget, type WalkOptions, type WalkResult } from './contract';
import { giveUp, hopName, type Learned, moveKey, newLearned, noteStuck, retryStuck } from './learned';
import { posOf } from './legs';
import { walkOnPlane } from './plane';
import { arrived, noProgress, repeatedHops, stuckOnHops, triedHop } from './progress';
import { runMemory } from './run-memory';
import { spellHop } from './spell-hop';
import { firstHop, lostWay, planRoute, worldOf } from './way';

/** Hops (climbs, moves, bank detours, the plans again after one fails) a walk makes before it gives up. */
const MAX_WALK_HOPS = 16;

/** A rolled move that fell this many times on one walk, with no retry left, is given up on for the rest of the run. */
export const MAX_FALLS = 3;

/** A leg's failures that end the walk however optional its hop: the budget spent, a web, no player. */
const FINAL_LEG: ReadonlySet<string> = new Set(['timeout', 'no-time', 'no-blade', 'no-player']);

/** The Gnome Stronghold gate's loc config (gate.ts GNOME_GATE). */
const GNOME_GATE_LOC = 'gnome_areagate';

/** The Gnome Stronghold gate, which gate.ts passes (Femi's dialog asks a choice its rows do not carry). */
const isGnomeGate = (m: Move) => m.act.kind === 'loc-op' && m.act.loc === GNOME_GATE_LOC;

type CrossHop = Extract<Hop, { kind: 'cross' }>;

/** A hop as the walk makes it. */
interface Stop {
    name: string;
    /** Where it is made from, and within how many tiles. */
    stand: Tile;
    within: number;
    /** The ticks it takes there at its worst, which the walk to it keeps back. */
    ticks: number;
    /** Whether making it puts the bot somewhere else. */
    puts: boolean;
    /** Makes it: whether it went through, or the result that ends the walk. */
    make: () => Op<boolean | WalkResult>;
}

/** What the hop `h` of `hops` is to the walk. `stillBest`: whether the way from where the bot stands now begins with `h`. */
function stopOf(
    ctx: ActionContext,
    h: Exclude<Hop, { kind: 'door' }>,
    hops: readonly Hop[] | undefined,
    rec: Learned,
    { deadline, reserve }: { deadline: number; reserve: number },
    stillBest: (h: CrossHop) => boolean,
): Stop {
    const name = hopName(h);
    switch (h.kind) {
        case 'climb': {
            const make = () => climbHop(ctx, h, name);
            return { name, stand: h.connector.stand, within: 0, ticks: CLIMB_MAX_TICKS, puts: true, make };
        }
        case 'cross': {
            const at = { name, stand: h.stand, within: 0, puts: true };
            if (isGnomeGate(h.move)) return { ...at, ticks: GATE_MAX_TICKS, make: () => gnomeGateHop(ctx, h, rec) };
            const make = () => crossHop(ctx, h, rec, deadline, () => stillBest(h));
            return { ...at, ticks: crossAttemptTicks(h.move), make };
        }
        case 'spell': {
            const make = () => spellHop(ctx, h, rec);
            return { name, stand: h.stand, within: 0, ticks: TELEPORT_WAIT_TICKS, puts: true, make };
        }
        case 'bank': {
            const at = { name, stand: h.stand, within: BANK_STAND_RADIUS - 1 };
            const cast = castAfter(hops, h);
            if (cast)
                return { ...at, ticks: FETCH_HOP_TICKS, puts: true, make: () => fetchHop(ctx, h, cast, rec, reserve) };
            const make = () => bankHop(ctx, h, rec);
            return { ...at, ticks: bankStopTicks(h.withdraw.length), puts: false, make };
        }
    }
}

/**
 * Walks to `dest` hop by hop: plans the way over the world index's graph (lib/walk-graph.ts planWay), walks to its
 * first hop (a connector, a move, a bank detour) and makes it, then plans again from where the bot stands, so a
 * random landing or a failed roll is walked on from wherever it left the bot. A way with no hop is walked on the
 * plane (walkOnPlane), as is a destination the graph has no way to on the bot's own plane, unless the walk gave up on
 * a move on the way (`cross-failed`). A move the game refuses (or that did nothing, or the bot fell off MAX_FALLS times) is
 * given up on (see RunMemory and Learned for how long), and a destination on the plane with no way left after
 * that is walked on the plane. Inside a step a hop starts only with its ticks (Stop.ticks) left
 * before the walk's reserve, else the walk ends `no-time` (an advancing `timeout` once it has moved).
 */
export function* walkRoute(ctx: ActionContext, dest: Tile, tolerance: number, opts: WalkOptions): Op<WalkResult> {
    try {
        return yield* walkHops(ctx, dest, tolerance, opts);
    } finally {
        // Whatever ended the walk, the idle gap to the next one counts from here.
        const r = runMemory(ctx).progress;
        if (r) r.lastTick = ctx.state().tick;
    }
}

function* walkHops(ctx: ActionContext, dest: Tile, tolerance: number, opts: WalkOptions): Op<WalkResult> {
    const start = ctx.state();
    const what = `(${dest.x}, ${dest.z}) on level ${dest.level}`;
    const destPlane = planeOf(dest.level, dest.x, dest.z);
    const p0 = start.player;
    if (p0 && planeOf(p0.level, p0.worldX, p0.worldZ) === destPlane && chebyshev(posOf(p0), dest) <= tolerance)
        return arrived(ctx, 'Already at destination');
    // On its own level a walk names the destination as walkOnPlane does.
    const own = p0?.level === dest.level ? `(${dest.x}, ${dest.z})` : what;
    const { maxTicks, reserve, noTime } = walkBudget(ctx, opts, own);
    if (noTime) return noTime;
    const deadline = start.tick + maxTicks;
    const rec = newLearned(ctx, opts.met ?? [], opts.spells || ctx.walkSpells);
    /** The last hop made; `put`: it moved the bot to where it stands. */
    let madeMove = false;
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
        const samePlane = planeOf(here.level, here.x, here.z) === destPlane;
        if (samePlane && chebyshev(here, dest) <= tolerance) return arrived(ctx, 'Arrived');
        const stalled = noProgress(ctx, dest, here, s.tick, madeMove, hop === 0);
        if (stalled) return stalled;
        const landed = madeMove && put;
        madeMove = false;
        yield* putBack(ctx, reserve);
        yield* retryStuck(ctx, rec, here);
        const way = planRoute(ctx, ctx.state(), dest, tolerance, rec);
        yield* logDry(rec);
        const next = firstHop(way?.hops);
        if (!next) {
            // A walk that gave up on a move and finds no way left ends; one with no hop to make, or a destination the
            // graph does not reach, is walked on the plane, as is one whose graph planned a way to a stand the
            // pathfinder could not walk to (the graph's way there is not the collision's).
            if (!way && rec.failed && !(samePlane && rec.unreached))
                return { ok: false, reason: 'cross-failed', message: `No way left to ${what}: ${rec.failed}` };
            if (!samePlane)
                return {
                    ok: false,
                    reason: 'no-connector',
                    message: `No connector from level ${here.level} (${here.x}, ${here.z}) to ${what}${rec.failed ? `; the last hop that failed: ${rec.failed}` : lostWay(ctx, dest, tolerance, rec)}`,
                };
            const last = yield* walkOnPlane(ctx, dest.x, dest.z, tolerance, {
                maxTicks: deadline - s.tick,
                reserveTicks: reserve,
                met: rec.met,
                landed,
                ...(opts.done && { done: opts.done }),
                ...(opts.maxRouteTiles === undefined ? {} : { maxRouteTiles: opts.maxRouteTiles }),
            });
            if (last.ok) return arrived(ctx, last.message);
            // A fallback after the graph's way was given up on says why it was, as cross-failed would.
            const why = way
                ? ''
                : rec.failed
                  ? `; no way left to ${what}: ${rec.failed}`
                  : lostWay(ctx, dest, tolerance, rec);
            return failedLeg({ ...last, message: last.message + why }, hop > 0);
        }
        const stop = stopOf(ctx, next, way?.hops, rec, { deadline, reserve }, h => {
            const again = firstHop(planRoute(ctx, ctx.state(), dest, tolerance, rec)?.hops);
            return again?.kind === 'cross' && moveKey(again.move) === moveKey(h.move);
        });
        const { name, stand } = stop;
        // A door beside the approach that the walk opens from its free side walks the bot through: the move is made, and
        // walking back to the stand would send the door's op from the locked side.
        const sides = next.kind === 'cross' && next.move.via === 'gate' ? next.move.landings : [];
        const over = ({ player: me }: BotWorldState) =>
            !!me && sides.some(t => sameTile(t, { level: me.level, x: me.worldX, z: me.worldZ }));
        // The stand tile exactly: a tile beside it can be across a wall (the Falador stairs are in a house).
        const walked = yield* walkOnPlane(ctx, stand.x, stand.z, stop.within, {
            maxTicks: deadline - s.tick,
            reserveTicks: reserve + stop.ticks,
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
        if (left !== undefined && left - reserve < stop.ticks) {
            const message = `No time for the ${name}: the step has ${left} ticks left and needs ${stop.ticks + reserve}`;
            return failedLeg({ ok: false, reason: 'no-time', message }, progressed);
        }
        const made = yield* stop.make();
        if (typeof made === 'object') return made;
        // A move that fell or was refused has its own limits (MAX_FALLS, giving the move up).
        if (!made) {
            triedHop(ctx, `${name} (${rec.failed ?? 'failed'})`);
            continue;
        }
        madeMove = true;
        put = stop.puts;
        triedHop(ctx, `${name} (made)`);
        const after = ctx.state().player;
        const to = after ? `(${after.worldX}, ${after.worldZ}) level ${after.level}` : 'nowhere';
        const cycle = repeatedHops(ctx, `${name} from (${here.x}, ${here.z}) level ${here.level} to ${to}`);
        if (cycle) return stuckOnHops(cycle);
    }
    const why = rec.failed ? `; the last hop that failed: ${rec.failed}` : '';
    return { ok: false, reason: 'gave-up', message: `Could not reach ${what} in ${MAX_WALK_HOPS} hops${why}` };
}

/** Says once a walk which teleport its way leaves out for want of runes. */
function* logDry(rec: Learned): Op<void> {
    if (!rec.dry || rec.saidDry) return;
    rec.saidDry = true;
    const { spell, saves } = rec.dry;
    yield* log(
        `walk: ${TELEPORTS[spell].name} left out, its runes short or kept for a later leg (would save ${saves} run ticks)`,
        { teleportLeftOut: spell },
    );
}

/** Climbs a staircase or ladder. One that fails ends the walk. */
function* climbHop(
    ctx: ActionContext,
    { connector: c }: Extract<Hop, { kind: 'climb' }>,
    name: string,
): Op<true | WalkResult> {
    if (c.hazard) yield* log(`walk: WARNING at the ${c.name}: ${c.hazard}`);
    const climbed = yield* climb(ctx, c);
    if (!climbed.ok) return { ok: false, reason: 'climb-failed', message: `${name}: ${climbed.message}` };
    yield* log(`walk: climbed ${c.direction} the ${c.name}`);
    return true;
}

/** Passes the Gnome Stronghold gate (gate.ts: Femi's dialog asks a choice the move's rows do not carry). */
function* gnomeGateHop(ctx: ActionContext, h: CrossHop, rec: Learned): Op<boolean> {
    const r = yield* passGate(ctx, GNOME_GATE, h.landing.z > h.move.at.z ? 'in' : 'out');
    if (r.ok) yield* log('walk: passed the Gnome Stronghold gate');
    else {
        rec.skipped.add(moveKey(h.move));
        rec.failed = `${hopName(h)}: ${r.message}`;
        yield* log(`walk: ${rec.failed}; planning without it`);
    }
    return r.ok;
}

/**
 * Makes a move of the way (cross.ts), noting what the walk learns:
 * the wizard it came in by (an npc the graph's came-from requirements name), a move refused (given up on for the rest
 * of the run, as is a lock not picked in its cap; one that failed for want of a target or an item, by clicks the server discarded, or a trapped lock that
 * left the bot hurt, for the rest of the walk). A failed roll is tried again where it leaves the bot while `stillBest` holds and another attempt ends
 * by `deadline`; one that leaves it elsewhere (or is not tried again) is planned again from there, until the move has
 * fallen MAX_FALLS times on the walk, when it is given up on and named as the hop that failed. Returns whether the
 * move was made.
 */
function* crossHop(
    ctx: ActionContext,
    h: CrossHop,
    rec: Learned,
    deadline: number,
    stillBest: () => boolean,
): Op<boolean> {
    const m = h.move;
    const name = hopName(h);
    const { stayed } = runMemory(ctx);
    const r = yield* cross(ctx, m, { deadline, retry: () => !m.roll?.fail.to && stillBest() });
    if (r.ok) {
        const came = m.act.kind === 'npc-op' ? cameFrom(m.act.npc) : undefined;
        if (came && worldOf(ctx).graph.cameFrom.has(came)) {
            for (const t of rec.met) if (t.startsWith(CAME_FROM)) rec.met.delete(t);
            rec.met.add(came);
        }
        stayed.delete(moveKey(m));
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
    const again = r.reason === 'discarded' && r.stayed && stayed.has(moveKey(m));
    if (r.reason === 'discarded' && r.stayed) stayed.add(moveKey(m));
    if (r.reason === 'refused' || r.reason === 'no-move' || again) rec.avoid.set(moveKey(m), r.message);
    else rec.skipped.add(moveKey(m));
    yield* log(`walk: ${r.reason}: ${r.message}; planning without it`);
    return false;
}
