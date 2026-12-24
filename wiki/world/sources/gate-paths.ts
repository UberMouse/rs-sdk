// One path of the gate scan's walker (gate-walker.ts): its state, and which paths and conditions are the same.
import type { HpDamage, Tile } from '../types';
import { cmp } from '../util';
import { TooManyPaths, type Flow as SharedFlow, type Value } from './evaluate';
import type { Cond } from './gate-conditions';
import type { SeenRoll } from './gate-types';
import { MAX_PATHS } from './gate-walker';

export interface Path {
    env: ReadonlyMap<string, Value>;
    conds: readonly Cond[];
    /** Coins taken. */
    fare: number;
    /** Objs taken, net of any given: obj -> count. */
    taken: ReadonlyMap<string, number>;
    moved: boolean;
    /** The queue scripts the path queued, by `queue,name`, with the arguments each gets, to run once the trigger ends. */
    queued?: readonly { call: string; args: readonly Value[] }[];
    /**
     * A bound run's: the last move the scan counts on the path, as `` `text` (file:line) ``, and where the
     * scan says each it counted goes (GateMove.to).
     */
    move?: { at: string; tos: readonly string[] };
    /** A bound run's: how many calls the scan counts as one move the path is inside. */
    within?: number;
    /**
     * A bound run's: the conditions it can't read that the path passed (Cond `passed`), by text, each true when every
     * path merged into this one that passed it took it as a wait. Kept out of the path's key: paths that differ by
     * these alone run on as one, with both paths' conditions.
     */
    passed?: ReadonlyMap<string, boolean>;
    /** A bound run's: the last move the scan counts outside every such call, as `move.at` writes it. */
    outer?: string;
    /** A bound run's: where the last position-setting command left the player, or why that isn't known offline. */
    landing?: { tile: Tile; player: boolean; at: string } | { why: string };
    /** A bound run's: the command that deleted the loc or swapped it for one that doesn't block, as `file:line`. */
    opened?: string;
    /**
     * A bound run's: the ticks the path's delays take (`p_delay(n)` n + 1, `p_arrivedelay` one, as for a player
     * who has just walked to the loc; a forced walk's proc delays a tick a tile, skill_agility/scripts/agility.rs2:41),
     * the hitpoints its `damage` and `~damage_self` calls take (at the player's hitpoints, the most when the amount
     * rolls or reads another stat, as `most` takes it), and why the ticks (`untimed`) or the damage (`unsure`) are
     * not known offline.
     */
    ticks?: number;
    damage?: HpDamage;
    untimed?: string;
    unsure?: string;
}

export type Flow = SharedFlow<Path>;

/** The rolls a bound run's path took (Cond `roll`). */
const rollsOf = (p: Path) => p.conds.filter(c => c.k === 'roll');

/** Whether a bound run's path failed a roll. */
export const failed = (p: Path): boolean => rollsOf(p).some(c => !c.ok);

/** A bound run's path's one roll, or why it has none a row can take (two, or bounds not known offline). */
export function rollOf(p: Path): SeenRoll | { why: string } | undefined {
    const [r, ...more] = rollsOf(p);
    if (!r) return undefined;
    if (more.length) return { why: `${r.text}: one of ${more.length + 1} stat_random rolls on one path` };
    if (r.low === undefined || r.high === undefined) return { why: `${r.text}: its bounds are not known offline` };
    return { stat: r.stat, low: r.low, high: r.high, source: r.at };
}

/** The labels and procs a statement runs inside, outermost first. */
export type Stack = readonly string[];

/** A move one path made, with what the path had taken by then. */
interface Moved {
    to: string;
    conds: readonly Cond[];
    fare: number;
    taken: ReadonlyMap<string, number>;
}

/** One trigger's run: its moves, the paths that ended without one, and what stopped the walker. */
export interface Run {
    moves: Moved[];
    blocked: Path[];
    /** Every path at the end of the run, moved or not. */
    ends: Path[];
    /** A bound run's: each condition read, by its text, with the requirement its passing way holds. */
    passing?: ReadonlyMap<string, readonly string[]>;
    why: string[];
}

/** A condition as a key: two that read the same mean the same. */
const condKey = (c: Cond): string => {
    switch (c.k) {
        case 'side':
            return `side ${c.side}`;
        case 'req':
            return `req ${c.req}`;
        case 'quest':
            return `quest ${c.ref.varp} ${c.op} ${c.n}`;
        case 'coins':
            return `coins ${c.n}`;
        case 'unread':
            return `unread ${c.want} ${c.text}`;
        case 'roll':
            return `roll ${c.ok} ${c.text}`;
        case 'passed':
            return `passed ${c.wait} ${c.text}`;
        default:
            return `${c.k} ${c.text}`;
    }
};

/**
 * The ways, each once (as sets of conditions): a condition the scan doesn't read adds nothing, so a long
 * `&`/`|` of them is one way, not a product of them; ways that differ only by a bound run's `passed` marks are one,
 * with the marks of both. Throws past MAX_PATHS.
 */
export function distinct(ways: readonly Cond[][]): Cond[][] {
    const out = new Map<string, Cond[]>();
    for (const w of ways) {
        const unique = [...new Map(w.map(c => [condKey(c), c])).values()];
        const key = unique
            .filter(c => c.k !== 'passed')
            .map(condKey)
            .sort(cmp)
            .join('\n');
        const had = out.get(key);
        out.set(key, had ? [...new Map([...had, ...unique].map(c => [condKey(c), c])).values()] : unique);
    }
    if (out.size > MAX_PATHS) throw new TooManyPaths();
    return [...out.values()];
}

/** Path.passed with more conditions passed: a text stays a wait only while each time it is passed is one. */
function joinPassed(
    passed: ReadonlyMap<string, boolean> | undefined,
    more: Iterable<readonly [string, boolean]>,
): ReadonlyMap<string, boolean> {
    const out = new Map(passed);
    for (const [text, wait] of more) out.set(text, (out.get(text) ?? true) && wait);
    return out;
}

/** A value as a key. */
const valueKey = (v: Value): string =>
    v.t === 'int'
        ? `i${v.n}`
        : v.t === 'bool'
          ? `b${v.b}`
          : v.t === 'name'
            ? `n${v.v}`
            : v.t === 'range'
              ? `r${v.lo},${v.hi}`
              : v.t === 'coord'
                ? `c${v.relative}${v.from ?? ''}${v.level},${v.x},${v.z}`
                : `u${v.choice ?? ''}${v.side ?? ''}${v.text}`;

/**
 * Each path part's key, once, as a number standing for the key string: a path's locals, conditions and objs taken
 * are never changed, only replaced, and the number keeps a path's key short.
 */
const partKeys = new WeakMap<object, number>();

const keyIds = new Map<string, number>();

const keyOf = <T extends object>(part: T, key: (part: T) => string): number => {
    let k = partKeys.get(part);
    if (k === undefined) {
        const s = key(part);
        k = keyIds.get(s);
        if (k === undefined) keyIds.set(s, (k = keyIds.size));
        partKeys.set(part, k);
    }
    return k;
};

/**
 * The paths, each state once: two that took the same conditions, paid the same, moved alike and hold the
 * same locals go on the same way, so dialogue the scan doesn't read doesn't multiply them; the one kept has
 * the conditions both passed (Path.passed).
 */
export function distinctPaths(paths: readonly Path[]): Path[] {
    const out = new Map<string, Path>();
    for (const p of paths) {
        const key = [
            p.moved,
            p.landing ? JSON.stringify(p.landing) : '',
            p.opened ?? '',
            `${p.ticks ?? ''} ${p.damage ? JSON.stringify(p.damage) : ''} ${p.untimed ?? ''} ${p.unsure ?? ''}`,
            p.fare,
            (p.queued ?? []).map(q => `${q.call}(${q.args.map(valueKey).join(',')})`).join(' '),
            keyOf(p.taken, t => [...t].map(([o, n]) => `${o}=${n}`).join(',')),
            keyOf(p.conds, cs => cs.map(condKey).join('\n')),
            keyOf(p.env, env => [...env].map(([k, v]) => `${k}=${valueKey(v)}`).join('\n')),
        ].join('\t');
        const had = out.get(key);
        if (!had) out.set(key, p);
        else if (p.passed) out.set(key, { ...had, passed: joinPassed(had.passed, p.passed) });
    }
    return [...out.values()];
}

/** The paths that take each way: its `passed` marks go to Path.passed, the rest onto the conditions. */
export const branch = (p: Path, ways: readonly Cond[][]): Path[] =>
    ways.map(cs => {
        const passed = cs.flatMap(c => (c.k === 'passed' ? [[c.text, c.wait] as const] : []));
        const conds = passed.length ? cs.filter(c => c.k !== 'passed') : cs;
        return {
            ...p,
            conds: [...p.conds, ...conds],
            ...(passed.length ? { passed: joinPassed(p.passed, passed) } : {}),
        };
    });
