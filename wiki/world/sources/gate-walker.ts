// The walker of the gate scan (gate-scan.ts). It runs every loc op trigger (op 1-5 and use-item) that can move the
// player, down every path, and records each move with what the path took on the way to it:
//
// - a move is `p_telejump`, `p_teleport` or `p_exactmove`; a call of a door proc (a proc under
//   doors/scripts/ that moves the player or changes a loc: `~open_and_close_door`, `~open_door`, the
//   double-door procs), which crosses the loc; a call of any other moving proc given a fixed tile
//   (`~forcemove(0_44_46_54_9)`, `~climb_ladder(<coord>, true)`), a move there; or a call of a moving
//   proc with no condition the scan reads anywhere below it (conditions.ts readsSubjects; an agility
//   walk), a crossing. A move to a coord the script fixes is a jump to that tile; any other (relative to
//   the loc or the player) crosses the loc. Moves inside a random event, the ring of life, equipping or a
//   death (INCIDENTAL) are not passage.
// - a `queue*` command names a `[queue,name]` script (GateScanInput.queues) the engine runs once the
//   trigger's script ends, however it ended: each path runs the moving scripts it queued then, and their
//   moves are the trigger's, under every condition the path took (the Shantay Pass's way in,
//   areas/area_alkharid/scripts/shantay_pass.rs2:97, moves in [queue,shantay_pass_enter], :103). The engine
//   runs queued scripts in the order queued within the main queue list, as delays allow; the weak queue runs
//   after it (Player.ts processQueues). The walker runs a path's in the order queued, which differs only where
//   one has a delay or a weakqueue comes before another queue, and follows a weakqueue as if it ran, though the
//   engine drops one when a modal closes or the active script resumes (Player.ts closeModal, executeScript): the
//   build reports each moving script queued with a delay other than 0 or on the weak queue (untimedQueues).
//   processQueue starts a queued script with no active loc, so its loc commands leave the trigger's loc as it was.
// - a condition on a quest varp, `%qp`, `stat`/`stat_base`, `inv_total(inv|worn, obj)`,
//   `inv_totalcat(inv|worn, category)`, `inv_getobj(worn, slot)`, `last_useitem`, `map_members`, a
//   loadout proc (gates.ts LOADOUT_PROCS) or a tool checker's result against null (`~pickaxe_checker`,
//   conditions.ts toolCheckers) is read by sources/conditions.ts, and a parameterless proc that only
//   returns a condition is read as it; one on the player's tile (`~check_axis(coord, loc_coord,
//   loc_angle)`, `coordx(coord) < coordx(loc_coord)`) records the side the player stands on; one on the
//   loc alone (`loc_coord`, `loc_angle`, `loc_type`) and a dialogue choice or random draw go both ways and
//   add nothing; any other (an npc nearby, another varp) is unread: it adds nothing to the sets, but one
//   that decides whether or where the trigger moves is listed (GateCandidate.unread) and makes it a
//   candidate. `inv_del(inv, coins, n)` before the move is a toll, other objs deleted are consumed.
//
// A bound run (Binding, gateLander) runs one trigger for one placed loc and one tile the player uses it
// from, to say where its move puts the player (sources/gate-landings.ts). The loc's facts and params are
// known, `coord` is the player's tile, moved by each position-setting command on the path, and `inzone`,
// `map_blocked` (from the collision data) and `~check_axis` are computed, so a side condition is settled
// rather than recorded. A call the scan counts as one move is run through to the position-setting commands in
// its body (a proc given only known values may call itself, as ~agility_walk does), and the landing is where
// the last one leaves the player; `loc_del`, and `loc_change` to a loc whose collision does not block,
// open the loc. A `stat_random` roll is followed both ways, each path marked: a slip is not the move, but
// its path says what a failure does, from the delays (Path.ticks) and damage (Path.damage) on it, as the path
// that makes the move says, from its delays, what a success takes. `loc_find` finds a placed loc
// (LanderWorld.locAt) and makes it the active loc, so `loc_coord` reads its tile from there on. A
// condition the scan reads only as other:<text>, or not at all, goes both ways, as which paths are kept
// (consistent) reads only requirements, refusals and quest stages; but the path keeps its text (Path.passed),
// and one past any but a wait (a var against `map_clock` taken the way time opens, waits) is not free. A
// dialogue choice is not kept: the player picks it.
import { codeOf } from '../classify';
import type { HpDamage, Side } from '../types';
import { push } from '../util';
import { conditionReader, FLIP, nameOf, NEGATE, readsSubjects } from './conditions';
import { first, type Config } from './configs';
import {
    equal,
    fold,
    merge,
    scriptCache,
    TooManyPaths,
    truthOf,
    unknown,
    type CoordValue,
    type Value,
} from './evaluate';
import { settle, type Completes, type Cond } from './gate-conditions';
import { consistent, fallOf, landingOf, needsNothing, waits, waitsOf } from './gate-lander';
import { branch, distinct, distinctPaths, failed, type Flow, type Path, type Run, type Stack } from './gate-paths';
import { CROSS, type Binding, type GateScanInput, type LanderWorld, type LandingOutcome } from './gate-types';
import { coordTile, isCoordLiteral, tileCoord, type Expr, type Stmt } from './runescript';
import type { Trigger } from './triggers';

/** Bounds label and proc calls, so a cycle can't recurse forever. */
const MAX_DEPTH = 16;

/** Bounds the paths one trigger's run follows; past it the trigger is unclear. */
export const MAX_PATHS = 512;

/** Where the door procs are: a call of one that moves the player or changes a loc crosses the loc. */
export const DOOR_PROCS = 'doors/scripts/';

/**
 * Where a move is not passage: a random event takes the player away and back (macro events/), a ring of
 * life saves a dying player (general/scripts/enchanted_jewellry/ring_of_life.rs2), equipping an item
 * in the Tourist Trap camp gets the player searched and thrown out (player/scripts/equip.rs2:23), and a death
 * respawns the player ([queue,player_death], player/scripts/death.rs2:52). A callable there never counts as
 * moving, nor does one that moves only through it.
 */
const INCIDENTAL = [
    'macro events/',
    'general/scripts/enchanted_jewellry/ring_of_life.rs2',
    'player/scripts/equip.rs2',
    'player/scripts/death.rs2',
];

/** The commands that move the player, by the argument that is the destination. */
const MOVE_COMMANDS: Readonly<Record<string, number>> = { p_telejump: 0, p_teleport: 0, p_exactmove: 1 };

const MOVES = /\b(?:p_telejump|p_teleport|p_exactmove)\s*\(/;

const CHANGES_LOC = /\bloc_(?:add|change|del)\s*\(/;

/** A payment the scan reads; the conditions it reads are sources/conditions.ts readsSubjects. */
const PAYS = /\binv_del\s*\(/;

const CALL = /[@~][a-z0-9_]+|\bjump\(\s*([a-z0-9_]+)/g;

/** The commands that queue a script for the player (handlers/PlayerOps.ts); `.queue`, the other player's, is not one. */
const QUEUE_COMMANDS: ReadonlySet<string> = new Set(['queue', 'strongqueue', 'weakqueue', 'longqueue']);

/** A queue command, its `*` form too: the command, the script it queues, and its delay as written. */
const QUEUES = new RegExp(
    `(?<![\\w.])(${[...QUEUE_COMMANDS].join('|')})\\s*\\*?\\(\\s*([a-z0-9_]+)\\s*(?:,\\s*([^,()]*))?`,
    'g',
);

/** A random draw (an agility or thieving roll, a chance): it goes both ways and gates nothing. */
const RANDOM = /\b(?:random|randominc|stat_random)\s*\(|~random_range\b|~chance\b/;

/** Whether a statement is `return(<b>);` for a bare name b (`true`, `false`). */
const returns = (x: Stmt | undefined, b: string): boolean =>
    x?.t === 'return' && x.value?.t === 'name' && x.value.name === b && x.value.args === null;

/** The callables a body's code calls, by `@label` / `~proc`, and the queue scripts it queues, by `queue,name`. */
const calls = (code: string): string[] => [
    ...[...code.matchAll(CALL)].map(m => (m[1] ? `@${m[1]}` : m[0])),
    ...[...code.matchAll(QUEUES)].map(m => `queue,${m[2]}`),
];

const sideUnknown = (text: string): Value => ({ t: 'unknown', text, side: true });

const isSide = (v: Value): boolean => v.t === 'unknown' && v.side === true;

const locUnknown = (text: string): Value => ({ t: 'unknown', text, loc: true });

const isLoc = (v: Value): boolean => v.t === 'unknown' && v.loc === true;

/** A value fixed offline, or one that depends only on which loc this is. */
const locOrKnown = (v: Value): boolean => isLoc(v) || v.t !== 'unknown';

/** The active loc's own facts (handlers/LocOps.ts): a condition on them alone says nothing of the player. */
const LOC_FACTS = new Set(['loc_coord', 'loc_angle', 'loc_type', 'loc_shape', 'loc_category']);

/** Commands whose value is a side of the loc when an argument is the player's tile. */
const SIDE_COMMANDS = new Set([
    'coordx',
    'coordy',
    'coordz',
    'movecoord',
    'inzone',
    '~check_axis',
    '~check_axis_locactive',
]);

/**
 * The Side a comparison of the player's tile names, taken `want` way; undefined when it names none.
 * `side` is the operand on the player's tile, `other` the one it is compared with.
 */
function sideOf(side: Value & { t: 'unknown' }, op: string, other: Value, otherText: string): Side | undefined {
    if (side.text.startsWith('~check_axis')) {
        const truth = truthOf(other);
        if (truth === undefined || (op !== '=' && op !== '!')) return undefined;
        return truth === (op === '=') ? 'loc' : 'far';
    }
    const axis = side.text.match(/^coord([xz])\(coord\)$/)?.[1];
    if (!axis) return undefined;
    if (op === '<' || op === '<=') return axis === 'x' ? 'west' : 'south';
    if (op === '>' || op === '>=') return axis === 'x' ? 'east' : 'north';
    // On the loc's own row or column: its tile.
    if (/\bloc_coord\b/.test(otherText)) return op === '=' ? 'loc' : 'far';
    return undefined;
}

/** The key a bound run keeps the player's tile under in a path's locals; no local is named so. */
const POS = 'coord';

/** The highest level a stat reaches: what `most` takes a `stat` read for. */
const MAX_STAT = 99;

/** An amount that reads no hitpoints, as HpDamage. */
export const flat = (n: number): HpDamage => ({ a: 0, b: 1, c: n });

/** `stat(hitpoints)`, the player's current hitpoints, as HpDamage. */
const HITPOINTS: HpDamage = { a: 1, b: 1, c: 0 };

/**
 * `x op y` as HpDamage, where the engine's integer arithmetic (handlers/NumberOps.ts; the quotient truncated, the
 * floor of what is not negative) keeps that form: a sum or product with an amount that reads no hitpoints, a sum
 * of two whole multiples of them, and a quotient by a whole y > 0 of an amount not negative whose c it divides
 * (floor(floor(HP a / b) / y) is floor(HP a / (b y))). Undefined for any other.
 */
function combineDamage(op: string, x: HpDamage, y: HpDamage): HpDamage | undefined {
    if (op === '-') return y.a === 0 ? { ...x, c: x.c - y.c } : undefined;
    if (op === '+') {
        if (x.a === 0 || y.a === 0) return x.a === 0 ? { ...y, c: y.c + x.c } : { ...x, c: x.c + y.c };
        return x.b === 1 && y.b === 1 ? { a: x.a + y.a, b: 1, c: x.c + y.c } : undefined;
    }
    if (op === '*') {
        if (x.a === 0 && y.a === 0) return flat(x.c * y.c);
        const [d, k] = x.a === 0 ? [y, x.c] : y.a === 0 ? [x, y.c] : [];
        return d && d.b === 1 ? { a: d.a * k!, b: 1, c: d.c * k! } : undefined;
    }
    if (op === '/') {
        const k = y.a === 0 ? y.c : 0;
        if (k <= 0) return undefined;
        if (x.a === 0) return flat(Math.trunc(x.c / k));
        return x.a > 0 && x.c >= 0 && x.c % k === 0 ? { a: x.a, b: x.b * k, c: x.c / k } : undefined;
    }
    return undefined;
}

/** A proc argument's most (`most`), kept under MOST as its three parts. */
const keepMost = (env: Map<string, Value>, param: string, d: HpDamage): void => {
    for (const part of ['a', 'b', 'c'] as const) env.set(`${MOST}${part} ${param}`, { t: 'int', n: d[part] });
};

/** A local's most (keepMost), or undefined when its call kept none. */
const mostOf = (env: ReadonlyMap<string, Value>, name: string): HpDamage | undefined => {
    const [a, b, c] = (['a', 'b', 'c'] as const).map(part => intOf(env.get(`${MOST}${part} ${name}`)));
    return a === undefined || b === undefined || c === undefined ? undefined : { a, b, c };
};

/** The engine's two-int arithmetic commands (handlers/NumberOps.ts) as the operators they compute, for `most`. */
const OPERATORS: Readonly<Record<string, string>> = { add: '+', sub: '-', multiply: '*', divide: '/' };

/**
 * The key prefix a bound run keeps a proc argument's most under (`most`, an HpDamage as its three parts), beside the
 * local; no local is named so.
 */
const MOST = '#most ';

/**
 * The key prefix a bound run keeps the active loc's facts under once `loc_find` has made another loc the active one
 * (LocOps.ts:91), beside the locals; no local is named so.
 */
const ACTIVE = '#loc ';

/** The active loc's facts a path's locals keep (ACTIVE), as entries. */
const activeOf = (env: ReadonlyMap<string, Value>): [string, Value][] => [...env].filter(([k]) => k.startsWith(ACTIVE));

/** A command that delays the player: a bound run follows a proc with one for its ticks (Path.ticks). */
const DELAYS = /\bp_(?:delay|arrivedelay)\b/;

/** LOC_FIND: a bound run follows a proc with one, as it can change the active loc. */
const FINDS_LOC = /\bloc_find\s*\(/;

/** Bounds a bound run's calls, a proc calling itself among them: ~agility_walk steps one tile a call. */
const BOUND_DEPTH = 64;

/** The engine's two-int arithmetic commands (handlers/NumberOps.ts). */
const ARITHMETIC: Readonly<Record<string, (a: number, b: number) => number>> = {
    add: (a, b) => a + b,
    sub: (a, b) => a - b,
    multiply: (a, b) => a * b,
    divide: (a, b) => Math.trunc(a / b),
    modulo: (a, b) => a % b,
};

/**
 * Whether a loc of `cfg` placed with `shape` blocks walking, as the engine adds its collision
 * (server/engine/src/engine/GameMap.ts changeLocCollision, by routefinder/flags.ts locShapeLayer): a wall
 * (0-3) or a ground loc (9-21) when it has `blockwalk`, ground decor (22) when it is active too, wall decor
 * (4-8) never. Undefined for a config not known, or ground decor whose being active the config leaves to
 * its models (cache/config/LocType.ts postDecode: one with an op is active).
 */
export function blocksWalk(cfg: Config | undefined, shape: number): boolean | undefined {
    if (!cfg) return undefined;
    if (first(cfg, 'blockwalk') === 'no' || (shape >= 4 && shape <= 8)) return false;
    if (shape !== 22) return true;
    const active = first(cfg, 'active');
    if (active !== undefined) return active === 'yes';
    return [1, 2, 3, 4, 5].some(n => first(cfg, `op${n}`) !== undefined) ? true : undefined;
}

/** A whole number's value; undefined for any other. */
const intOf = (v: Value | undefined): number | undefined => (v?.t === 'int' ? v.n : undefined);

/** A coord the script fixes or computes offline, not a shift of an unknown tile. */
const isFixed = (v: Value | undefined): v is CoordValue => v?.t === 'coord' && !v.relative;

/** Where a move lands as GateMove.to writes it: the coord literal of a fixed tile, else CROSS. */
const moveTarget = (v: Value | undefined): string =>
    v?.t === 'coord' && !v.relative && !v.from ? tileCoord(v) : CROSS;

/** Each way of `a` with each way of `b`. */
const both = (a: Cond[][], b: Cond[][]) => a.flatMap(x => b.map(y => [...x, ...y]));

/** Runs loc op triggers, over the callables. */
export function gateWalker(input: GateScanInput, world?: LanderWorld) {
    const callables = [...input.callables, ...(input.queues ?? [])];
    const byCall = new Map(callables.map(c => [c.call, c]));
    const scriptOf = scriptCache();
    const read = conditionReader(input.quests, input.loadoutProcs, input.tools);
    const loadoutCalls = new Set(Object.values(input.loadoutProcs).map(p => p.call));

    // The call graph: each callable's code and the callables it calls or queues, and who calls each.
    const graph = new Map(
        callables.map(c => {
            const code = codeOf(c.body);
            return [c.call, { code, callees: calls(code) }];
        }),
    );
    const callers = new Map<string, string[]>();
    for (const [call, { callees }] of graph) for (const callee of callees) push(callers, callee, call);
    /**
     * The callables `seed` marks, and every one that calls a marked one, back along the call graph; none
     * that `except` names, nor through one.
     */
    const marking = (
        seed: (call: string, code: string) => boolean,
        except: (call: string) => boolean = () => false,
    ): Set<string> => {
        const marked = new Set(
            [...graph].filter(([call, { code }]) => !except(call) && seed(call, code)).map(([c]) => c),
        );
        const queue = [...marked];
        while (queue.length)
            for (const caller of callers.get(queue.pop()!) ?? [])
                if (!marked.has(caller) && !except(caller)) {
                    marked.add(caller);
                    queue.push(caller);
                }
        return marked;
    };
    const incidental = (call: string): boolean => INCIDENTAL.some(dir => byCall.get(call)?.file.startsWith(dir));
    // Procs under DOOR_PROCS that move the player or change a loc, themselves or through a callee.
    const changing = marking((_, code) => MOVES.test(code) || CHANGES_LOC.test(code));
    const doorProcs = new Set(
        input.callables
            .filter(c => c.call.startsWith('~') && c.file.startsWith(DOOR_PROCS) && changing.has(c.call))
            .map(c => c.call),
    );
    const doorProc = (call: string): boolean => doorProcs.has(call);
    // Callables that can move the player: a move in their body, a door proc, or a callee that can.
    const moving = marking((call, code) => doorProcs.has(call) || MOVES.test(code), incidental);
    const moves = (call: string): boolean => moving.has(call);
    // Callables with a condition the scan reads, themselves or through a callee. A moving proc with none
    // is a move as a whole: what it does inside (an agility walk, a door's swing) can't gate it.
    const reads = readsSubjects(input.loadoutProcs, input.tools);
    const readsConditions = marking((_, code) => reads.test(code) || PAYS.test(code));
    // Callables that change a loc, themselves or through a callee: a bound run follows them for `opened`.
    const changingLoc = marking((_, code) => CHANGES_LOC.test(code), incidental);
    // Callables that delay the player or find a loc, themselves or through a callee: a bound run follows them for
    // its ticks and the active loc.
    const timing = marking((_, code) => DELAYS.test(code) || FINDS_LOC.test(code), incidental);
    // The loc categories: in a bound run, `loc_category = jungle_bush` compares two names.
    const categories = new Set([...(world?.locConfigs.values() ?? [])].flatMap(c => c.category ?? []));
    /**
     * The bound run's loc (Binding), while one runs: its facts as LocOps.ts gives them, its params by
     * name, and its shape. A run is synchronous, so one at a time.
     */
    let bound:
        | {
              facts: Map<string, Value>;
              params: Map<string, Value>;
              shape: number;
              /** Each condition read, by its text: the requirement the way it lets the player through holds. */
              passing: Map<string, string[]>;
          }
        | undefined;
    /** Whether a trigger's body can move the player. */
    const bodyMoves = (body: string): boolean => {
        const code = codeOf(body);
        return MOVES.test(code) || calls(code).some(moves);
    };

    const constant = (name: string): Value | undefined => {
        const c = input.constants.get(name);
        if (!c) return undefined;
        if (/^-?\d+$/.test(c.value)) return { t: 'int', n: Number(c.value), name };
        if (isCoordLiteral(c.value)) return { t: 'coord', relative: false, ...coordTile(c.value), at: c.at };
        return undefined;
    };
    const known = (name: string): boolean =>
        name === 'inv' || name === 'worn' || input.names.has(name) || byCall.has(`@${name}`);

    const evaluate = (e: Expr, env: ReadonlyMap<string, Value>, file: string, depth = 0): Value => {
        switch (e.t) {
            case 'num':
                return { t: 'int', n: e.n };
            case 'coord':
                return { t: 'coord', relative: false, ...e.tile, at: `${file}:${e.line}` };
            case 'str':
                return unknown(e.text);
            case 'bin': {
                const [l, r] = [evaluate(e.l, env, file, depth), evaluate(e.r, env, file, depth)];
                const side = isSide(l) || isSide(r);
                // About the loc alone: a loc fact against a loc fact or a value fixed offline.
                const loc = !side && locOrKnown(l) && locOrKnown(r) && (isLoc(l) || isLoc(r));
                const folded = fold(e.op, l, r, e.text);
                if (folded && folded.t === 'unknown' && (side || loc))
                    return side ? sideUnknown(e.text) : locUnknown(e.text);
                if (folded) return folded;
                if (l.t === 'int' && r.t === 'int') {
                    const n = { '+': l.n + r.n, '-': l.n - r.n, '*': l.n * r.n, '/': Math.trunc(l.n / r.n) }[e.op];
                    if (n !== undefined) return { t: 'int', n };
                    const b = { '<': l.n < r.n, '>': l.n > r.n, '<=': l.n <= r.n, '>=': l.n >= r.n }[e.op];
                    if (b !== undefined) return { t: 'bool', b };
                }
                const choice = (l.t === 'unknown' && l.choice) || (r.t === 'unknown' && r.choice);
                return side ? sideUnknown(e.text) : loc ? locUnknown(e.text) : unknown(e.text, choice);
            }
            case 'name':
                break;
        }
        if (e.name.startsWith('$')) return env.get(e.name) ?? unknown(e.name);
        if (e.name.startsWith('^')) return constant(e.name) ?? unknown(e.name);
        // COORD is the player's tile (server/engine/src/engine/script/handlers/PlayerOps.ts), written `coord` or
        // `coord()`; the loc's facts the same. A bound run knows them.
        if (!e.args?.length && e.name === 'coord') return env.get(POS) ?? sideUnknown('coord');
        if (!e.args?.length && LOC_FACTS.has(e.name))
            return env.get(`${ACTIVE}${e.name}`) ?? bound?.facts.get(e.name) ?? locUnknown(e.text);
        if (e.args === null) {
            if (e.name === 'true' || e.name === 'false') return { t: 'bool', b: e.name === 'true' };
            return known(e.name) || (bound && categories.has(e.name)) ? { t: 'name', v: e.name } : unknown(e.text);
        }
        // LOC_PARAM reads the active loc's config param (LocOps.ts).
        const param = e.args[0];
        if (bound && e.name === 'loc_param' && param?.t === 'name' && param.args === null)
            return bound.params.get(param.name) ?? unknown(e.text);
        const args = e.args.map(a => evaluate(a, env, file, depth));
        if (SIDE_COMMANDS.has(e.name) && args.some(isSide)) return sideUnknown(e.text);
        if (SIDE_COMMANDS.has(e.name) && args.every(locOrKnown) && args.some(isLoc)) return locUnknown(e.text);
        const [a0, a1, a2, a3] = args;
        // `calc(x)` is x; ADD, SUB, MULTIPLY and DIVIDE as their names say.
        if (e.name === 'calc' && args.length === 1 && a0!.t !== 'unknown') return a0!;
        // INZONE: the third coord within the box the first two span, level included (ServerOps.ts).
        if (e.name === 'inzone' && isFixed(a0) && isFixed(a1) && isFixed(a2))
            return {
                t: 'bool',
                b: [a2.x, a2.level, a2.z].every(
                    (n, i) => n >= [a0.x, a0.level, a0.z][i]! && n <= [a1.x, a1.level, a1.z][i]!,
                ),
            };
        // MAP_BLOCKED, in a bound run, from the collision data.
        if (bound && world && e.name === 'map_blocked' && a0?.t === 'coord' && !a0.relative)
            return { t: 'bool', b: world.mapBlocked(a0) };
        // DISTANCE: the Chebyshev distance between two coords, levels aside (ServerOps.ts:94, CoordGrid.distanceToSW).
        if (e.name === 'distance' && isFixed(a0) && isFixed(a1))
            return { t: 'int', n: Math.max(Math.abs(a0.x - a1.x), Math.abs(a0.z - a1.z)) };
        // `~check_axis(coord, loc_coord, angle)`, in a bound run: at angle north or south (odd) the two coords
        // share their z, at west or east their x (doors/scripts/door_procs.rs2:77); `_locactive` on the bound
        // loc's (:90).
        if (bound && (e.name === '~check_axis' || e.name === '~check_axis_locactive')) {
            const [c, l, angle] =
                e.name === '~check_axis'
                    ? [a0, a1, a2]
                    : [a0, bound.facts.get('loc_coord'), bound.facts.get('loc_angle')];
            if (isFixed(c) && isFixed(l) && angle?.t === 'int')
                return { t: 'bool', b: angle.n % 2 === 1 ? c.z === l.z : c.x === l.x };
        }
        const arithmetic = ARITHMETIC[e.name];
        if (arithmetic && a0?.t === 'int' && a1?.t === 'int') return { t: 'int', n: arithmetic(a0.n, a1.n) };
        // COORDX, COORDY (the level) and COORDZ split a coord; MOVECOORD adds (x, level, z) to one
        // (handlers/ServerOps.ts).
        if (/^coord[xyz]$/.test(e.name) && a0?.t === 'coord')
            return { t: 'int', n: e.name === 'coordx' ? a0.x : e.name === 'coordz' ? a0.z : a0.level };
        if (e.name === 'movecoord' && a0?.t === 'coord' && a1?.t === 'int' && a2?.t === 'int' && a3?.t === 'int')
            return { ...a0, level: a0.level + a2.n, x: a0.x + a1.n, z: a0.z + a3.n };
        // `$min + randominc($max - $min)`: min to max inclusive (general/scripts/misc/random_range.rs2:2).
        if (e.name === '~random_range' && a0?.t === 'int' && a1?.t === 'int') return { t: 'range', lo: a0.n, hi: a1.n };
        if (e.name.startsWith('~p_choice')) return unknown(e.text, true);
        return valueOf(e.name, args, depth) ?? unknown(e.text);
    };

    /**
     * What a call of a proc that only sets locals and returns one value gives (`~setcoord_mapsquare`,
     * general/scripts/misc/coord_procs.rs2:253): its return value, when every set and the return settle with the
     * arguments `args`, a coord marked computed from the player's or the loc's tile when an argument is; undefined
     * for any other callable, or past BOUND_DEPTH calls deep.
     */
    const valueOf = (call: string, args: readonly Value[], depth: number): Value | undefined => {
        const c = byCall.get(call);
        if (!c || !call.startsWith('~') || depth >= BOUND_DEPTH) return undefined;
        const s = scriptOf(call, c.file, c.line, c.body);
        if ('error' in s || s.params.length !== args.length) return undefined;
        const last = s.body.at(-1);
        if (
            last?.t !== 'return' ||
            !last.value ||
            !s.body.slice(0, -1).every(x => x.t === 'set' && x.name.startsWith('$'))
        )
            return undefined;
        const env = new Map<string, Value>(s.params.map((p, i) => [p, args[i]!]));
        for (const x of s.body.slice(0, -1)) {
            if (x.t !== 'set') return undefined;
            const v = evaluate(x.value, env, c.file, depth + 1);
            if (v.t === 'unknown') return undefined;
            env.set(x.name, v);
        }
        const v = evaluate(last.value, env, c.file, depth + 1);
        if (v.t === 'unknown') return undefined;
        // A coord computed from the player's tile or the loc's is still one: another stand gives another tile.
        const from = args.find((a): a is CoordValue => a.t === 'coord' && a.from !== undefined)?.from;
        return v.t === 'coord' && from && !v.from ? { ...v, from } : v;
    };

    /**
     * The most an amount (a failed roll's damage) can be, at the player's hitpoints (HpDamage): what it evaluates
     * to, or with `stat(hitpoints)` the player's current hitpoints, each other `stat` at MAX_STAT and each random
     * draw at its top (`random(n)` n - 1, `randominc(n)` n), through `calc` and the four operations, written or as
     * ADD, SUB, MULTIPLY and DIVIDE (a difference or quotient only of a number known offline; combineDamage); a
     * local not known offline is the most of the argument passed for it (MOST). Undefined for anything else, and
     * for an amount not of HpDamage's form.
     */
    const most = (e: Expr, env: ReadonlyMap<string, Value>, file: string): HpDamage | undefined => {
        const v = evaluate(e, env, file);
        if (v.t === 'int') return flat(v.n);
        if (v.t === 'range') return flat(v.hi);
        const [l, r] = e.t === 'bin' ? [e.l, e.r] : e.t === 'name' ? (e.args ?? []) : [];
        const op = e.t === 'bin' ? e.op : e.t === 'name' ? OPERATORS[e.name] : undefined;
        if (op && l && r) {
            const exact = op === '-' || op === '/';
            const k = exact ? intOf(evaluate(r, env, file)) : undefined;
            const [a, b] = [most(l, env, file), exact ? (k === undefined ? undefined : flat(k)) : most(r, env, file)];
            return a && b && combineDamage(op, a, b);
        }
        if (e.t !== 'name') return undefined;
        if (e.name.startsWith('$')) return mostOf(env, e.name);
        if (!l) return undefined;
        if (e.name === 'stat' && l.t === 'name' && l.name === 'hitpoints' && l.args === null) return HITPOINTS;
        if (e.name === 'stat' || e.name === 'stat_base') return flat(MAX_STAT);
        const n = most(l, env, file);
        if (e.name === 'calc' || e.name === 'randominc') return n;
        return e.name === 'random' && n?.a === 0 ? flat(n.c - 1) : undefined;
    };

    /**
     * A condition on LOC_FIND (`loc_find(coord, type)`, alone or `=`/`!` a truth; LocOps.ts:79-93) in a bound run
     * with LanderWorld.locAt: whether it holds, and the facts of the loc found, which the engine makes the active
     * one. Undefined for any other condition, or a coord or type not known offline.
     */
    const locFind = (
        e: Expr,
        env: ReadonlyMap<string, Value>,
        file: string,
    ): { holds: boolean; found?: Map<string, Value> } | undefined => {
        if (!world?.locAt) return undefined;
        const [call, op, rhs] =
            e.t === 'bin' && (e.op === '=' || e.op === '!') ? [e.l, e.op, e.r] : [e, '=', undefined];
        if (call.t !== 'name' || call.name !== 'loc_find' || call.args?.length !== 2) return undefined;
        const truth = rhs ? truthOf(evaluate(rhs, env, file)) : true;
        const [tile, type] = call.args.map(a => evaluate(a, env, file));
        if (truth === undefined || !isFixed(tile) || type?.t !== 'name') return undefined;
        const loc = world.locAt(tile, type.v);
        const taken = (loc !== undefined) === (truth === (op === '='));
        if (!loc) return { holds: taken };
        const at = `\`${e.text}\` (${file}:${e.line})`;
        const found = new Map<string, Value>([
            ['loc_coord', { t: 'coord', relative: false, level: tile.level, x: tile.x, z: tile.z, at, from: 'loc' }],
            ['loc_angle', { t: 'int', n: loc.angle }],
            ['loc_shape', { t: 'int', n: loc.shape }],
            ['loc_type', type],
        ]);
        return { holds: taken, found };
    };

    /**
     * What a condition the walker can't settle means, taken `want` way (meaning): in a bound run, a requirement
     * goes into `passing` rather than onto the path, as that is all `consistent` reads of it, and leaves only a
     * `met` mark (none for `members`, met on a members world), so paths that met the same condition by different
     * requirements (an axe held or worn) run on as one.
     */
    const classify = (e: Expr, want: boolean, env: ReadonlyMap<string, Value>, file: string): Cond[][] => {
        const ways = meaning(e, want, env, file);
        if (!bound) return ways;
        for (const c of ways.flat()) {
            if (c.k !== 'req' && c.k !== 'coins') continue;
            const req = c.k === 'req' ? c.req : `coins:${c.n}`;
            if (!bound.passing.get(c.text)?.includes(req)) push(bound.passing, c.text, req);
        }
        return ways.map(w =>
            w.flatMap((c): Cond[] =>
                c.k === 'req' && c.req === 'members'
                    ? []
                    : c.k === 'req' || c.k === 'coins'
                      ? [{ k: 'met', text: c.text }]
                      : [c],
            ),
        );
    };

    /**
     * What a condition the walker can't settle means, taken `want` way: the ways it can hold, each a list of
     * what it means (one way unless it reads as a choice of objs, a tool any of whose categories does).
     */
    const meaning = (e: Expr, want: boolean, env: ReadonlyMap<string, Value>, file: string): Cond[][] => {
        const text = `\`${e.text}\` (${file}:${e.line})`;
        // The player's side: a comparison with an operand on the player's tile.
        const [l, op0, r] = e.t === 'bin' && NEGATE[e.op] ? [e.l, e.op, e.r] : [e, '=', undefined];
        const [lv, rv] = [evaluate(l, env, file), r ? evaluate(r, env, file) : ({ t: 'bool', b: true } as Value)];
        if (isSide(lv) || isSide(rv)) {
            const [s, o, oText, op1] = isSide(lv) ? [lv, rv, r?.text ?? 'true', op0] : [rv, lv, l.text, FLIP[op0]!];
            const named = s.t === 'unknown' ? sideOf(s, want ? op1 : NEGATE[op1]!, o, oText) : undefined;
            return [[{ k: 'side', side: named ?? `${e.text} = ${want}` }]];
        }
        const reading = read(e, want, { evaluate: x => evaluate(x, env, file), nameOf: x => nameOf(x, env) });
        switch (reading.k) {
            case 'members':
                return [[reading.holds ? { k: 'req', req: 'members', text } : { k: 'free', text }]];
            case 'loadout':
                return [[reading.clear ? { k: 'req', req: `loadout:${reading.rule}`, text } : { k: 'free', text }]];
            case 'quest':
                return [
                    [
                        {
                            k: 'quest',
                            ref: reading.ref,
                            op: reading.op,
                            n: reading.n,
                            name: reading.name,
                            text,
                            shown: `\`${reading.ref.varp} ${reading.op} ${reading.name ?? reading.n}\` (${file}:${e.line})`,
                        },
                    ],
                ];
            case 'inv':
                if (reading.least <= 0) return [[{ k: 'free', text }]];
                if (reading.obj === 'coins' && reading.where === 'inv')
                    return [[{ k: 'coins', n: reading.least, text }]];
                return [[{ k: 'req', req: `item:${reading.obj}:${reading.where === 'inv' ? 'held' : 'worn'}`, text }]];
            case 'category':
                if (!reading.has) return [[{ k: 'free', text }]];
                return reading.ways.map(w => [
                    { k: 'req', req: `category:${w.category}:${w.where === 'inv' ? 'held' : 'worn'}`, text },
                ]);
            case 'questpoints':
                return [
                    [
                        reading.least <= 0
                            ? { k: 'free', text }
                            : { k: 'req', req: `questpoints:${reading.least}`, text },
                    ],
                ];
            case 'stat':
                return [
                    [
                        reading.least <= 0
                            ? { k: 'free', text }
                            : { k: 'req', req: `skill:${reading.skill}:${reading.least}`, text },
                    ],
                ];
            case 'useitem':
                return [[reading.is ? { k: 'req', req: `item:${reading.obj}:held`, text } : { k: 'free', text }]];
            case 'other':
                // STAT_RANDOM is true when the roll succeeds (PlayerOps.ts): a bound run follows both ways, each
                // marked, as a failed roll (an agility slip, a fall) is not the move but says what a failure does.
                if (bound && l.t === 'name' && l.name === 'stat_random') {
                    const truth = r ? truthOf(rv) : true;
                    if (truth !== undefined && (op0 === '=' || op0 === '!')) {
                        const [stat, low, high] = l.args ?? [];
                        const [lo, hi] = [low, high].map(a => intOf(a && evaluate(a, env, file)));
                        return [
                            [
                                {
                                    k: 'roll',
                                    text,
                                    ok: want === (truth === (op0 === '=')),
                                    stat: stat?.text ?? '',
                                    ...(lo === undefined ? {} : { low: lo }),
                                    ...(hi === undefined ? {} : { high: hi }),
                                    at: `${file}:${e.line}`,
                                },
                            ],
                        ];
                    }
                }
                // A bound run goes both ways, marking the path (Path.passed): which paths it keeps (consistent)
                // reads only the conditions above, and paths that differ by these alone run on as one, but a path
                // past one needs nothing only when it is a wait (needsNothing).
                if (bound) return [[{ k: 'passed', text, wait: waits(l, op0, r, want) }]];
                // Taken false, it says so: two paths that differ only by it hold either way (minimalOptions).
                if (reading.subject) return [[{ k: 'other', text: want ? text : `not ${text}` }]];
                // A random draw (in the condition, or held in a local it tests: `$rand = random(20)`) goes
                // both ways and gates nothing; any other condition the scan can't read is noted, so a move
                // behind it still makes the trigger a candidate.
                return RANDOM.test(e.text) || [lv, rv].some(v => v.t === 'unknown' && RANDOM.test(v.text))
                    ? [[]]
                    : [[{ k: 'unread', text, want }]];
        }
    };

    /**
     * A condition proc, `[proc,x]()(boolean)` whose body is `if (<cond>) { return(true); } return(false);`
     * (`~wearing_slave_robes`, quests/quest_desertrescue/scripts/quest_desertrescue.rs2:469): the condition
     * and its file, so a test of the proc reads as its condition. Loadout procs are read as rules instead.
     */
    const conditionProcs = new Map<string, { cond: Expr; file: string } | null>();
    const conditionOf = (call: string): { cond: Expr; file: string } | null => {
        const cached = conditionProcs.get(call);
        if (cached !== undefined) return cached;
        const c = byCall.get(call);
        const script = c && !loadoutCalls.has(call) ? scriptOf(call, c.file, c.line, c.body) : undefined;
        const [check, last, ...rest] = script && !('error' in script) && !script.params.length ? script.body : [];
        const found =
            check?.t === 'if' &&
            !check.no.length &&
            check.yes.length === 1 &&
            returns(check.yes[0], 'true') &&
            returns(last, 'false') &&
            !rest.length
                ? { cond: check.cond, file: c!.file }
                : null;
        conditionProcs.set(call, found);
        return found;
    };

    /** The ways a condition can hold as `want`: each a list of what it means; [] when it can't. */
    const assume = (e: Expr, want: boolean, env: ReadonlyMap<string, Value>, file: string, depth = 0): Cond[][] => {
        const v = evaluate(e, env, file);
        if (v.t === 'bool') return v.b === want ? [[]] : [];
        // A dialogue choice, or a fact about the loc alone (which tile, angle or type it is), goes both ways.
        if (v.t === 'unknown' && (v.choice || v.loc)) return [[]];
        // `~proc = <bool>` or a bare `~proc` on a condition proc: its condition, taken the way it is wanted.
        const [subject, op, rhs] =
            e.t === 'bin' && (e.op === '=' || e.op === '!') ? [e.l, e.op, e.r] : [e, '=', undefined];
        const proc =
            subject.t === 'name' && subject.name.startsWith('~') && !subject.args?.length
                ? conditionOf(subject.name)
                : null;
        const truth = rhs ? truthOf(evaluate(rhs, env, file)) : true;
        if (proc && truth !== undefined && depth < MAX_DEPTH)
            return assume(proc.cond, want === (truth === (op === '=')), new Map(), proc.file, depth + 1);
        if (e.t === 'bin' && (e.op === '&' || e.op === '|')) {
            const [l, r] = [assume(e.l, want, env, file, depth), assume(e.r, want, env, file, depth)];
            // `a & b` holds when both do, and `a | b` fails when both do. Otherwise it holds as `a`, or as
            // `!a` and `b`: ways that don't overlap, so the second keeps what `a` failing says (its side).
            if ((e.op === '&') === want) return distinct(both(l, r));
            return distinct([...l, ...both(assume(e.l, !want, env, file, depth), r)]);
        }
        return classify(e, want, env, file);
    };

    const runTrigger = (trigger: Trigger, binding?: Binding): Run => {
        const run: Run = { moves: [], blocked: [], ends: [], why: [] };
        const stop = (why: string) => {
            if (!run.why.includes(why)) run.why.push(why);
        };

        const block = (stmts: readonly Stmt[], paths: Path[], file: string, stack: Stack): Flow => {
            const ended: Path[] = [];
            let live = paths;
            for (const s of stmts) {
                const next: Path[] = [];
                for (const p of live) {
                    const f = statement(s, p, file, stack);
                    // Checked before adding: one switch can merge many cases' paths.
                    if (next.length + ended.length + f.live.length + f.ended.length > MAX_PATHS)
                        throw new TooManyPaths();
                    next.push(...f.live);
                    ended.push(...f.ended);
                }
                live = distinctPaths(next);
            }
            return { live, ended };
        };

        const statement = (s: Stmt, p: Path, file: string, stack: Stack): Flow => {
            const at = `${file}:${s.line}`;
            const move = (to: string): Flow => {
                run.moves.push({ to, conds: p.conds, fare: p.fare, taken: p.taken });
                return { live: [{ ...p, moved: true }], ended: [] };
            };
            /** A bound run's path `q` made a move the scan counts, to `to`, here. */
            const made = (q: Path, to: string): NonNullable<Path['move']> => ({
                at: `\`${s.text}\` (${at})`,
                tos: [...(q.move?.tos ?? []), to],
            });
            /**
             * A bound run's position-setting command: the player is at `v` from here on, and it is the
             * path's landing until a later one; it follows the stand while every landing before it did. The
             * player's tile is never a fixed tile to the scan, so after a jump to one a move from it still
             * crosses (GateMove.to), as the scan reads it (the Shantay Pass's step south of its literal,
             * areas/area_alkharid/scripts/shantay_pass.rs2:109).
             */
            const reposition = (q: Path, v: Value | undefined): Path => {
                const follows = !q.landing || ('tile' in q.landing && q.landing.player);
                const landing =
                    v?.t === 'coord' && !v.relative
                        ? { tile: { level: v.level, x: v.x, z: v.z }, player: v.from === 'player' && follows, at }
                        : {
                              why: `\`${s.text}\` (${at}): ${v?.t === 'unknown' ? `\`${v.text}\`` : 'the tile'} is not known offline`,
                          };
                return {
                    ...q,
                    landing,
                    env: new Map(q.env).set(
                        POS,
                        v?.t === 'coord' && 'tile' in landing
                            ? { ...v, from: v.from ?? 'player' }
                            : unknown(`coord after ${at}`),
                    ),
                };
            };
            switch (s.t) {
                case 'set':
                    if (!s.name.startsWith('$')) return { live: [p], ended: [] };
                    return {
                        live: [{ ...p, env: new Map(p.env).set(s.name, evaluate(s.value, p.env, file)) }],
                        ended: [],
                    };
                case 'def': {
                    const env = new Map(p.env);
                    for (const name of s.names) env.set(name, unknown(name));
                    return { live: [{ ...p, env }], ended: [] };
                }
                case 'return':
                    return { live: [], ended: [p] };
                case 'if': {
                    // `loc_find(coord, type)`, in a bound run, settled by LanderWorld.locAt: found, the loc is the
                    // active one (LocOps.ts:79-93), its tile `loc_coord`.
                    const find = bound && locFind(s.cond, p.env, file);
                    if (find) {
                        const env = new Map(p.env);
                        for (const [fact, v] of find.found ?? []) env.set(`${ACTIVE}${fact}`, v);
                        return block(find.holds ? s.yes : s.no, [{ ...p, env }], file, stack);
                    }
                    return merge(
                        block(s.yes, branch(p, assume(s.cond, true, p.env, file)), file, stack),
                        block(s.no, branch(p, assume(s.cond, false, p.env, file)), file, stack),
                    );
                }
                case 'while':
                    // Run as an `if`: the body once or not at all, which is enough to see what it moves.
                    return merge(block(s.body, branch(p, assume(s.cond, true, p.env, file)), file, stack), {
                        live: branch(p, assume(s.cond, false, p.env, file)),
                        ended: [],
                    });
                case 'switch': {
                    const subject = evaluate(s.subject, p.env, file);
                    const keyed = s.cases.filter(c => c.keys !== null);
                    const fallback = s.cases.find(c => c.keys === null);
                    const hits = keyed.map(c => c.keys!.map(k => equal(evaluate(k, p.env, file), subject)));
                    if (hits.every(h => h.every(x => x !== undefined))) {
                        const hit = keyed.find((_, i) => hits[i]!.includes(true));
                        if (hit) return block(hit.body, [p], file, stack);
                        return fallback ? block(fallback.body, [p], file, stack) : { live: [p], ended: [] };
                    }
                    // A subject not known offline: each case runs on its own condition, `subject = key`.
                    const is = (k: Expr, want: boolean) =>
                        assume(
                            {
                                t: 'bin',
                                op: '=',
                                l: s.subject,
                                r: k,
                                text: `${s.subject.text} = ${k.text}`,
                                line: s.line,
                            },
                            want,
                            p.env,
                            file,
                        );
                    const flows = keyed.map(c =>
                        block(
                            c.body,
                            branch(
                                p,
                                c.keys!.flatMap(k => is(k, true)),
                            ),
                            file,
                            stack,
                        ),
                    );
                    // No case matched: every key's condition fails.
                    const none = keyed
                        .flatMap(c => c.keys!)
                        .reduce<Cond[][]>((ways, k) => ways.flatMap(x => is(k, false).map(y => [...x, ...y])), [[]]);
                    const rest = branch(p, none);
                    return merge(
                        ...flows,
                        fallback ? block(fallback.body, rest, file, stack) : { live: rest, ended: [] },
                    );
                }
                case 'call':
                    break;
            }
            const { name } = s.call;
            const raw = s.call.args ?? [];
            // A bound run's delays and damage: what a success and a failed roll's path cost (Path.ticks, Path.damage).
            if (bound && (name === 'p_delay' || name === 'p_arrivedelay')) {
                const n = name === 'p_arrivedelay' ? 0 : intOf(raw[0] && evaluate(raw[0], p.env, file));
                if (n === undefined)
                    return {
                        live: [{ ...p, untimed: p.untimed ?? `\`${s.text}\` (${at}): the delay is not known offline` }],
                        ended: [],
                    };
                return { live: [{ ...p, ticks: (p.ticks ?? 0) + n + 1 }], ended: [] };
            }
            const hurt = bound && (name === '~damage_self' ? raw[0] : name === 'damage' ? raw[2] : undefined);
            if (hurt) {
                const n = most(hurt, p.env, file);
                const had = p.damage ?? flat(0);
                // A second hit that reads hitpoints reads them after the first lowered them (Player.ts:1991
                // applyDamage): the most the two take, floor(x) + floor(y) <= floor(x + y), is floor(HP x (a1/b1 +
                // a2/b2)) + c1 + c2.
                const sum =
                    n &&
                    (n.a === 0 || had.a === 0
                        ? combineDamage('+', had, n)
                        : had.b === n.b
                          ? { a: had.a + n.a, b: n.b, c: had.c + n.c }
                          : { a: had.a * n.b + n.a * had.b, b: had.b * n.b, c: had.c + n.c });
                if (!sum)
                    return {
                        live: [{ ...p, unsure: p.unsure ?? `\`${s.text}\` (${at}): the damage is not known offline` }],
                        ended: [],
                    };
                return { live: [{ ...p, damage: sum }], ended: [] };
            }
            const index = MOVE_COMMANDS[name];
            if (index !== undefined) {
                const v = raw[index] && evaluate(raw[index], p.env, file);
                if (!bound) return move(moveTarget(v));
                // Inside a call the scan counts as one move, a command only moves the player on.
                const step = made(p, moveTarget(v));
                const counts = p.within ? {} : { move: step, outer: step.at };
                return { live: [reposition({ ...p, moved: true, ...counts }, v)], ended: [] };
            }
            // LOC_DEL removes the active loc and LOC_CHANGE swaps it in place, keeping its shape (LocOps.ts):
            // the loc's tiles are open once nothing there blocks. A queued script's active loc is one it found
            // (`loc_find`), never the trigger's.
            if (bound && (name === 'loc_del' || name === 'loc_change')) {
                if (stack[0]?.startsWith('queue,')) return { live: [p], ended: [] };
                const into = name === 'loc_change' && raw[0] ? evaluate(raw[0], p.env, file) : undefined;
                const opens =
                    name === 'loc_del' ||
                    (into?.t === 'name' && blocksWalk(world?.locConfigs.get(into.v), bound.shape) === false);
                const { opened: _, ...shut } = p;
                return { live: [opens ? { ...p, opened: at } : shut], ended: [] };
            }
            if (name === 'inv_del' || name === 'inv_add') {
                const obj = nameOf(raw[1], p.env);
                if (nameOf(raw[0], p.env) !== 'inv' || !obj) return { live: [p], ended: [] };
                const count = raw[2] && evaluate(raw[2], p.env, file);
                const n = count?.t === 'int' ? count.n : count?.t === 'range' ? count.hi : undefined;
                if (n === undefined) {
                    // Coins taken by a sum the scan can't compute: a fare in no form. Any other obj taken by an
                    // unknown count (all the player holds of it) needs nothing.
                    if (name === 'inv_add' || obj !== 'coins') return { live: [p], ended: [] };
                    return {
                        live: [{ ...p, conds: [...p.conds, { k: 'other', text: `\`${s.text}\` (${at})` }] }],
                        ended: [],
                    };
                }
                if (obj === 'coins' && name === 'inv_del') return { live: [{ ...p, fare: p.fare + n }], ended: [] };
                const sign = name === 'inv_del' ? 1 : -1;
                return {
                    live: [{ ...p, taken: new Map(p.taken).set(obj, (p.taken.get(obj) ?? 0) + sign * n) }],
                    ended: [],
                };
            }
            // A queued script that can move the player runs once the trigger ends (runQueued). Its arguments
            // follow the name and delay; a long queue's logout action, its fourth argument or the third of a `*`
            // form, is not one (Player.ts processQueue).
            if (QUEUE_COMMANDS.has(name)) {
                const target = nameOf(raw[0], p.env);
                const call = target && `queue,${target}`;
                if (!call || !byCall.has(call) || !moves(call)) return { live: [p], ended: [] };
                const starred = s.text.startsWith(`${name}*`);
                const given = name === 'longqueue' ? (starred ? raw.slice(3) : raw.slice(2, 3)) : raw.slice(2);
                const queued = { call, args: given.map(a => evaluate(a, p.env, file)) };
                return { live: [{ ...p, queued: [...(p.queued ?? []), queued] }], ended: [] };
            }
            const args = raw.map(a => evaluate(a, p.env, file));
            const jumped = name === 'jump' ? args[0] : undefined;
            const call = jumped
                ? jumped.t === 'name'
                    ? `@${jumped.v}`
                    : undefined
                : /^[@~]/.test(name)
                  ? name
                  : undefined;
            if (name === 'jump' && !call) {
                stop(`\`${s.text}\` (${at}): the label is not known offline`);
                return { live: [], ended: [p] };
            }
            // Any other command doesn't move the player.
            if (!call) return { live: [p], ended: [] };
            const isLabel = call.startsWith('@');
            const callee = byCall.get(call);
            // A call the scan counts as one move: a bound run reads it through, for where it lands.
            let counted = false;
            if (doorProc(call)) {
                if (!bound) return move(CROSS);
                counted = true;
            }
            // A call of a script already running (a dialogue that asks again) repeats what this path walks;
            // in a bound run a proc given only known values may call itself (~agility_walk steps one tile a
            // call), to BOUND_DEPTH.
            if (stack.includes(call) && (isLabel || !bound || args.some(a => a.t === 'unknown')))
                return isLabel ? { live: [], ended: [p] } : { live: [p], ended: [] };
            // A proc that can't move the player (nor, in a bound run, change or find a loc or delay the player)
            // returns to the script; a label never does.
            if (!callee || !(moves(call) || (bound && (changingLoc.has(call) || timing.has(call)))))
                return isLabel ? { live: [], ended: [p] } : { live: [p], ended: [] };
            // A moving proc given a fixed tile moves the player there; one that reads no condition the scan
            // reads crosses the loc.
            const fixed = isLabel ? undefined : args.find(a => a.t === 'coord' && !a.relative && !a.from);
            if (!counted && moves(call) && !isLabel && (fixed || !readsConditions.has(call))) {
                if (!bound) return move(moveTarget(fixed));
                counted = true;
            }
            const script = scriptOf(call, callee.file, callee.line, callee.body);
            if ('error' in script || stack.length >= (bound ? BOUND_DEPTH : MAX_DEPTH)) {
                stop('error' in script ? script.error : `\`${s.text}\` (${at}) calls too deep`);
                return { live: [], ended: [p] };
            }
            const env = new Map(script.params.map((param, i) => [param, args[i] ?? unknown(param)]));
            // A bound run carries the player's tile and the active loc (the script's, LocOps.ts) into the call and
            // back out of it, and the most of each argument not known offline that `most` can take (a damage
            // passed on to ~damage_self).
            if (bound) {
                env.set(POS, p.env.get(POS)!);
                for (const [k, v] of activeOf(p.env)) env.set(k, v);
                script.params.forEach((param, i) => {
                    const n = args[i]?.t === 'unknown' && raw[i] ? most(raw[i], p.env, file) : undefined;
                    if (n !== undefined) keepMost(env, param, n);
                });
            }
            const one = counted ? made(p, doorProc(call) ? CROSS : moveTarget(fixed)) : undefined;
            const entered = one
                ? { ...p, moved: true, move: one, ...(p.within ? {} : { outer: one.at }), within: (p.within ?? 0) + 1 }
                : p;
            const flow = block(script.body, [{ ...entered, env }], script.file, [...stack, call]);
            const out = [...flow.live, ...flow.ended];
            // A label is a jump: the script ends where it does. A proc returns, to the caller's locals.
            const back = (q: Path): Path => ({
                ...q,
                env: bound ? new Map([...p.env, ...activeOf(q.env)]).set(POS, q.env.get(POS)!) : p.env,
                within: p.within,
            });
            return isLabel ? { live: [], ended: out } : { live: out.map(back), ended: [] };
        };

        /** A path once the first script it queued has run: each path that script ends on, the rest still queued. */
        const runQueued = (p: Path): Path[] => {
            const [next, ...rest] = p.queued ?? [];
            if (!next) return [p];
            const callee = byCall.get(next.call)!;
            const script = scriptOf(next.call, callee.file, callee.line, callee.body);
            if ('error' in script) {
                stop(script.error);
                return [{ ...p, queued: rest }];
            }
            const env = new Map(script.params.map((param, i) => [param, next.args[i] ?? unknown(param)]));
            if (bound) env.set(POS, p.env.get(POS)!);
            // It starts outside every call the scan counts as one move, wherever the trigger's path ended.
            const flow = block(script.body, [{ ...p, env, queued: rest, within: 0 }], script.file, [next.call]);
            return [...flow.live, ...flow.ended];
        };

        const script = scriptOf(`${trigger.file}:${trigger.line}`, trigger.file, trigger.line, trigger.body);
        if ('error' in script) {
            stop(script.error);
            return run;
        }
        bound = binding && boundLoc(binding);
        if (bound) run.passing = bound.passing;
        try {
            // A bound run starts with the player on the stand.
            const env = new Map<string, Value>(
                binding
                    ? [[POS, { t: 'coord', relative: false, ...binding.stand, at: 'the stand', from: 'player' }]]
                    : [],
            );
            const start: Path = {
                env,
                conds: [],
                fare: 0,
                taken: new Map(),
                moved: false,
                ...(binding ? { ticks: 0, damage: flat(0) } : {}),
            };
            const flow = block(script.body, [start], script.file, []);
            let ends = [...flow.live, ...flow.ended];
            // The scripts each path queued, once the trigger has ended however it ended, in the order queued (the
            // header); one a queued script queues runs after them. MAX_DEPTH rounds, so queues that queue each
            // other end.
            for (let round = 0; ends.some(p => p.queued?.length); round++) {
                if (round === MAX_DEPTH) {
                    stop(`${trigger.file}:${trigger.line}: its queued scripts queue more past ${MAX_DEPTH} rounds`);
                    break;
                }
                ends = distinctPaths(ends.flatMap(runQueued));
            }
            run.ends = ends;
            run.blocked = run.ends.filter(p => !p.moved);
        } catch (e) {
            if (!(e instanceof TooManyPaths)) throw e;
            stop(`too many paths: ${trigger.file}:${trigger.line} branches past ${MAX_PATHS} ways`);
        } finally {
            bound = undefined;
        }
        return run;
    };

    /** A Binding's loc as a bound run reads it: LOC_COORD, LOC_ANGLE, LOC_SHAPE, LOC_TYPE and LOC_CATEGORY, and its params. */
    const boundLoc = (b: Binding): NonNullable<typeof bound> => {
        const cfg = world?.locConfigs.get(b.config);
        const facts = new Map<string, Value>([
            ['loc_coord', { t: 'coord', relative: false, ...b.tile, at: 'loc_coord', from: 'loc' }],
            ['loc_angle', { t: 'int', n: b.angle }],
            ['loc_shape', { t: 'int', n: b.shape }],
            ['loc_type', { t: 'name', v: b.config }],
        ]);
        const category = first(cfg, 'category');
        if (category) facts.set('loc_category', { t: 'name', v: category });
        // `param=next_loc_stage,kharazi_jungle_plant1_slashed`: a number, a coord, or a config's name.
        const params = new Map(
            (cfg?.param ?? []).map((line): [string, Value] => {
                const [key = '', ...rest] = line.split(',');
                const value = rest.join(',');
                const v: Value = /^-?\d+$/.test(value)
                    ? { t: 'int', n: Number(value) }
                    : isCoordLiteral(value)
                      ? {
                            t: 'coord',
                            relative: false,
                            ...coordTile(value),
                            at: `${b.config} param ${key}`,
                            from: 'loc',
                        }
                      : { t: 'name', v: value };
                return [key, v];
            }),
        );
        return { facts, params, shape: b.shape, passing: new Map() };
    };

    const completes: Completes = new Map(input.quests.map(q => [q.id, q.complete]));

    /**
     * What a gate row's move does from one stand (LandingOutcome), on each path that makes it (the scan's
     * move `to`, GateMove.to; any move when undefined) and that an account meeting one of `requires` can
     * take (consistent), quest windows and paths no account takes left out; and what stopped the run, if
     * anything did.
     */
    const land = (
        trigger: Trigger,
        binding: Binding,
        requires: readonly (readonly string[])[],
        to?: string,
    ): LandingOutcome[] => {
        const run = runTrigger(trigger, binding);
        const passing = run.passing ?? new Map<string, string[]>();
        const takes = (p: Path) => {
            const s = settle(p.conds, p.fare, p.taken);
            return (
                !s.dead &&
                s.window === undefined &&
                (!requires.length || requires.some(set => consistent(p.conds, set, passing, completes)))
            );
        };
        const kept = run.ends.filter(
            p => p.move && (to === undefined || p.move.tos.includes(to)) && !failed(p) && takes(p),
        );
        return [
            ...kept.map(p => {
                const o = landingOf(p);
                if (o.k !== 'landing' || !needsNothing(p)) return o;
                const passed = waitsOf(p);
                return { ...o, free: true as const, ...(passed.length ? { waits: passed } : {}) };
            }),
            ...run.ends.filter(p => failed(p) && takes(p)).flatMap(fallOf),
            ...run.why.map((why): LandingOutcome => ({ k: 'underived', why })),
        ];
    };
    /**
     * The queue commands of `scripts` that queue a moving script with a delay other than 0, or on the weak
     * queue, as `` `command(script, delay)` (file:line) ``: the walker runs those in the order queued and the
     * weak ones as if they ran (the header), which the engine may not.
     */
    const untimedQueues = (scripts: readonly { file: string; line: number; body: string }[]): string[] =>
        scripts.flatMap(t => {
            const code = codeOf(t.body);
            return [...code.matchAll(QUEUES)].flatMap(m => {
                if (!moves(`queue,${m[2]}`) || (m[1] !== 'weakqueue' && m[3]?.trim() === '0')) return [];
                const line = t.line + code.slice(0, m.index).split('\n').length - 1;
                return [`\`${m[1]}(${m[2]}, ${m[3]?.trim() ?? ''})\` (${t.file}:${line})`];
            });
        });
    return { bodyMoves, run: runTrigger, land, untimedQueues };
}
