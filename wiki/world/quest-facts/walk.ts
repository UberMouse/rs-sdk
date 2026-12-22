// Walks one trigger's script as a player at a known quest stage runs it, down every path that can reach what the walk
// is after (Goal), and says for each what it took: the answers picked, what had to be held, worn or true, and what the
// script gave, took and moved on the way.
//
// - The quest's own var is a number on every path, so its conditions settle themselves. A condition on the pack, the
//   gear, a level or another quest splits the path in two, and each half keeps what it assumed (Path.bounds,
//   Path.known); a condition nothing here reads splits it too and is kept as the script writes it.
// - A dialogue choice splits the path and adds the answer. Paths that come out alike are merged, the one with the
//   fewest answers kept, and a condition both sides of which come out alike is dropped: it decides nothing.
// - A label is jumped to and never returned from, so labels are walked from a queue, fewest answers first, and a label
//   reached again in the same state is not walked twice: a dialogue that loops costs one pass.
// - A script the path queues or sets a timer for runs after the trigger ends, as the engine runs it.
// - What cannot matter (Reach) is skipped, and nothing that could is: past MAX_PATHS the walk stops and says so.
//
// A walk takes a players' world as given: a members world, protected access granted, the killer credited (ASSUMED).
import type { Tile } from '../types';
import type { Expr, Stmt } from '../sources/runescript';
import {
    binary,
    builtin,
    call,
    constant,
    FALSE,
    interpolated,
    isConfig,
    num,
    same,
    show,
    str,
    truth,
    word,
    type Names,
} from './expr';
import { assigned, Can, isChoice, localsIn, STARTS, type Reach, type Scripts, type Unit } from './scripts';

/** Paths one walk may run before it gives up. */
const MAX_PATHS = 800;
/** Statements one walk may run before it gives up. */
const MAX_STEPS = 30_000;
/** How deep procs may call each other. */
const MAX_DEPTH = 14;

/** What these say, a player's own run takes for granted. */
const ASSUMED: readonly [RegExp, Expr][] = [
    [/^map_members$/, num(1)],
    [/^map_live$/, num(1)],
    [/^\.?(?:p_finduid|finduid|npc_finduid)\(/, word('true')],
    [/^npc_findhero$/, num(1)],
    [/^busy2?$/, FALSE],
    [/^(?:afk_event|~macro_event_\w*)/, FALSE],
];

/** The vars the walk's quest keeps its stage in: the whole var, or `bits` of it. */
export interface Track {
    varp: string;
    bits?: [number, number];
}

/** A range a count is known to be in; Infinity for no top. */
export interface Bound {
    lo: number;
    hi: number;
}

export interface Effect {
    k: 'give' | 'take' | 'drop' | 'spawn' | 'land' | 'xp' | 'set' | 'other';
    /** The obj, npc, skill or var; the text for `other`. */
    name: string;
    n: number | null;
    at?: Tile;
    value?: string;
}

/** An answer a path gave, and the others that do as well there. */
export interface Answer {
    text: string;
    or: string[];
}
export interface Path {
    env: ReadonlyMap<string, Expr>;
    /** The stage now. */
    stage: number;
    /** Where the goal was last met, `file:line`, what met it (a call's arguments), and the path then; null before. */
    hit: { src: string; args: Expr[]; stage: number; later: boolean; at: Path } | null;
    /**
     * What the path assumed of a count it started with: `inv:<obj>`, `worn:<obj>`, `invcat:<category>`, `stat:<skill>`,
     * `free`, `%<var>`.
     */
    bounds: ReadonlyMap<string, Bound>;
    /** How far the script has since moved a count. */
    moved: ReadonlyMap<string, number>;
    /** Any other condition the path assumed, by its plain text: as written, and whether it was taken true. */
    known: ReadonlyMap<string, { text: string; holds: boolean; cond: Expr }>;
    /** What a run-time word stands for on this path (`last_useitem`, `npc_type`): the names it may be. */
    binds: ReadonlyMap<string, readonly Expr[]>;
    /** Other vars the script has set. */
    vars: ReadonlyMap<string, Expr>;
    say: readonly Answer[];
    /** The answers after the goal was met, and how many of them the last effect came after. */
    after: readonly string[];
    afterNeeded: number;
    /** Every line that met the goal. */
    hits: readonly string[];
    effects: readonly Effect[];
    queued: readonly { unit: Unit; args: Expr[] }[];
    /** The labels and queued scripts the path has been through. */
    trail: readonly string[];
    chance: boolean;
    /** The path runs in a queued script. */
    later: boolean;
}

interface Ended {
    /** Paths that run on. */
    live: Path[];
    /** Paths that left by `return`, with the values. */
    returned: { path: Path; values: Expr[] }[];
}

export interface WalkResult {
    /** The paths that met the goal, run to the script's end. */
    paths: Path[];
    /** Why the walk is not complete, each with its line. */
    unread: { src: string; why: string }[];
}

class TooMany extends Error {}

export interface WalkInput {
    scripts: Scripts;
    names: Names;
    track: Track;
    /** Procs left as they are for the caller to read (`~woodcutting_axe_checker`), not walked for their value. */
    opaque: (name: string) => boolean;
    /** The part of the full budget (MAX_PATHS, MAX_STEPS) one walk may use; 1 when absent. */
    budget?: number;
}

/** Walks for one goal; `reach` is the goal's. */
export class Walker {
    private steps = 0;
    private limit = MAX_STEPS;
    private readonly maxPaths: number;
    private pending: { unit: Unit; args: Expr[]; path: Path }[] = [];
    private done: Path[] = [];
    private unread = new Map<string, string>();

    constructor(
        private readonly input: WalkInput,
        private readonly reach: Reach,
        private readonly isGoalSet: (name: string) => boolean,
        private readonly isGoalCall: (name: string, args: readonly Expr[]) => boolean,
    ) {
        this.maxPaths = MAX_PATHS * (input.budget ?? 1);
    }

    /** Runs `unit` at `stage`; `binds` what its header fixes (`npc_type`). */
    run(unit: Unit, stage: number, binds: ReadonlyMap<string, readonly Expr[]> = new Map()): WalkResult {
        this.steps = 0;
        this.limit = MAX_STEPS * (this.input.budget ?? 1);
        this.pending = [];
        this.done = [];
        this.unread = new Map();
        const start: Path = {
            env: new Map(),
            stage,
            hit: null,
            bounds: new Map(),
            moved: new Map(),
            known: new Map(),
            binds,
            vars: new Map(),
            say: [],
            after: [],
            afterNeeded: 0,
            hits: [],
            effects: [],
            queued: [],
            trail: [],
            chance: false,
            later: false,
        };
        this.pending.push({ unit, args: [], path: start });
        const seen = new Map<string, Path[]>();
        try {
            while (this.pending.length) {
                // Fewest answers first, so the first way to a label in a given state is the shortest.
                let best = 0;
                for (let i = 1; i < this.pending.length; i++)
                    if (answers(this.pending[i]!.path) < answers(this.pending[best]!.path)) best = i;
                const [next] = this.pending.splice(best, 1) as [(typeof this.pending)[number]];
                const key = `${next.unit.key}(${next.args.map(a => show(a, true)).join()}) ${stateKey(next.path, null)}`;
                const before = seen.get(key) ?? [];
                const kept = before.find(p => assumesNoMore(p, next.path));
                if (kept) {
                    asWell(kept, next.path);
                    continue;
                }
                seen.set(key, [...before, next.path]);
                // Twice through one script is a loop that has done its work (a dice game, a refilled hand-in).
                const { trail } = next.path;
                if (trail.filter(k => k === next.unit.key).length > 1) continue;
                const path = { ...next.path, trail: [...trail, next.unit.key] };
                const out = this.body(next.unit, next.args, path, 0, 0);
                for (const p of [...out.live, ...out.returned.map(r => r.path)]) this.finish(p);
            }
        } catch (e) {
            if (!(e instanceof TooMany)) throw e;
            this.unread.set(
                `${unit.file}:${unit.line}`,
                `more than ${this.maxPaths} paths or ${this.limit} statements`,
            );
        }
        return { paths: this.done, unread: [...this.unread].map(([src, why]) => ({ src, why })) };
    }

    /** A path whose script ended: its queued scripts run, then it is done if it met the goal. */
    private finish(p: Path): void {
        const [next, ...rest] = p.queued;
        if (next) {
            const wants = this.reach.unit(next.unit) & (p.hit ? Can.effect | Can.goal : Can.goal | Can.effect);
            const path = { ...p, queued: rest };
            if (wants)
                this.pending.push({ unit: next.unit, args: next.args, path: { ...path, env: new Map(), later: true } });
            else this.finish(path);
        } else if (p.hit) this.done.push(p);
    }

    private body(unit: Unit, args: readonly Expr[], p: Path, depth: number, rest: number): Ended {
        const { script } = unit;
        if ('error' in script) {
            this.unread.set(`${unit.file}:${unit.line}`, script.error);
            return { live: [p], returned: [] };
        }
        const env = new Map(script.params.map((name, i): [string, Expr] => [name, args[i] ?? word('null')]));
        return this.block(unit, script.body, { ...p, env }, depth, new Set(), rest);
    }

    /** `after`: the locals read after the block; `rest`: what the scripts still to run after it can come to (Can). */
    private block(
        unit: Unit,
        body: readonly Stmt[],
        p: Path,
        depth: number,
        after: ReadonlySet<string>,
        rest: number,
    ): Ended {
        let live = [p];
        const returned: Ended['returned'] = [];
        const settled: Path[] = [];
        for (const [i, s] of body.entries()) {
            const later = this.reach.live(body, i, after);
            const next: Path[] = [];
            const behind = this.reach.after(body, i) | rest;
            const ahead = behind | this.reach.stmt(s);
            for (const x of live) {
                if (++this.steps > this.limit) throw new TooMany();
                // Nothing left to run can meet the goal, or, once met, change anything: the path is over.
                if (!x.hit && !(ahead & Can.goal) && !this.willMeet(x)) continue;
                if (x.hit && !(ahead & (Can.goal | Can.effect))) {
                    settled.push(x);
                    continue;
                }
                const out = this.stmt(unit, s, x, depth, later, behind);
                next.push(...out.live);
                returned.push(...out.returned);
            }
            live = fewest(next, later);
            if (live.length + returned.length > this.maxPaths) throw new TooMany();
            if (!live.length) break;
        }
        return { live: [...live, ...settled], returned };
    }

    /** Whether a script the path has queued can meet the goal. */
    private willMeet(p: Path): boolean {
        return p.queued.some(q => this.reach.unit(q.unit) & Can.goal);
    }

    private stmt(unit: Unit, s: Stmt, p: Path, depth: number, later: ReadonlySet<string>, rest: number): Ended {
        const can = this.reach.stmt(s);
        const none: Ended = { live: [p], returned: [] };
        const src = `${unit.file}:${s.line}`;
        switch (s.t) {
            case 'return': {
                const outs = s.values.length ? this.evalAll(unit, s.values, p, depth) : [{ values: [], path: p }];
                return { live: [], returned: outs };
            }
            case 'def': {
                if (!s.value) {
                    const zero = s.text.startsWith('def_string')
                        ? str('')
                        : s.text.startsWith('def_int')
                          ? num(0)
                          : word('null');
                    return {
                        live: [{ ...p, env: new Map([...p.env, ...s.names.map((n): [string, Expr] => [n, zero])]) }],
                        returned: [],
                    };
                }
                // Several locals from one call: its values one by one, or unread ones.
                const callee = s.value.t === 'name' ? this.input.scripts.called(s.value.name, s.value.args) : undefined;
                if (callee && s.value.t === 'name' && depth < MAX_DEPTH) {
                    const outs = this.evalAll(unit, s.value.args ?? [], p, depth).flatMap(a =>
                        this.proc(callee, a.values, a.path, depth),
                    );
                    if (outs.length && outs.length <= 12)
                        return {
                            live: outs.map(o => ({
                                ...o.path,
                                env: new Map([
                                    ...p.env,
                                    ...s.names.map((n, i): [string, Expr] => [n, o.values[i] ?? call(n, null)]),
                                ]),
                            })),
                            returned: [],
                        };
                }
                const text = show(this.resolve(s.value, p));
                return {
                    live: [
                        {
                            ...p,
                            env: new Map([
                                ...p.env,
                                ...s.names.map((n): [string, Expr] => [n, word(`${n.slice(1)} of ${text}`)]),
                            ]),
                        },
                    ],
                    returned: [],
                };
            }
            case 'set':
                return {
                    live: this.eval(unit, s.value, p, depth).flatMap(({ value, path }) =>
                        s.name.startsWith('$')
                            ? [{ ...path, env: new Map(path.env).set(s.name, value) }]
                            : this.write(s.name, value, path, src),
                    ),
                    returned: [],
                };
            case 'call':
                return this.command(unit, s, p, depth, src, rest);
            case 'if': {
                if (!this.matters(s, can, p, later)) return none;
                const [yes, no]: [Path[], Path[]] = [[], []];
                for (const t of this.test(unit, s.cond, p, depth)) (t.holds ? yes : no).push(t.path);
                const a = this.branches(unit, s.yes, yes, depth, later, rest);
                const b = this.branches(unit, s.no, no, depth, later, rest);
                return { live: this.join(p, [a.live, b.live], later), returned: [...a.returned, ...b.returned] };
            }
            case 'while': {
                if (!this.matters(s, can, p, later)) return none;
                // Once round or not at all; the locals it sets are not known after it.
                const outs = this.test(unit, s.cond, p, depth);
                const round = this.branches(
                    unit,
                    s.body,
                    outs.filter(t => t.holds).map(t => t.path),
                    depth,
                    new Set([...later, ...localsIn(s)]),
                    rest,
                );
                const set = new Set(s.body.flatMap(x => [...assigned(x)]));
                const live = [...round.live, ...outs.filter(t => !t.holds).map(t => t.path)].map(x => ({
                    ...x,
                    env: new Map(
                        [...x.env].map(([k, v]): [string, Expr] => [
                            k,
                            set.has(k) ? word(`${k.slice(1)} of a loop`) : v,
                        ]),
                    ),
                }));
                return { live: this.join(p, [live], later), returned: round.returned };
            }
            case 'switch': {
                if (!this.matters(s, can, p, later)) return none;
                const lives: Path[][] = [];
                const returned: Ended['returned'] = [];
                for (const { value, path } of this.eval(unit, s.subject, p, depth)) {
                    const keys = s.cases.map(c => c.keys?.map(k => this.resolve(k, path)) ?? null);
                    for (const c of this.pick(value, keys, path)) {
                        const out =
                            c.at === null
                                ? { live: [c.path], returned: [] }
                                : this.branches(unit, s.cases[c.at]!.body, [c.path], depth, later, rest);
                        lives.push(out.live);
                        returned.push(...out.returned);
                    }
                }
                return { live: this.join(p, lives, later), returned };
            }
        }
    }

    /** Whether a statement that can come to `can` changes anything on this path: else it is stepped over. */
    private matters(s: Stmt, can: number, p: Path, later: ReadonlySet<string>): boolean {
        if (can & (Can.goal | Can.effect | Can.leave)) return true;
        // A question on the way to the goal has to be answered even when the answer changes nothing.
        if (can & Can.choose && !p.hit) return true;
        return !!(can & Can.local) && [...assigned(s)].some(n => later.has(n));
    }

    private branches(
        unit: Unit,
        body: readonly Stmt[],
        ps: readonly Path[],
        depth: number,
        later: ReadonlySet<string>,
        rest: number,
    ): Ended {
        const outs = ps.map(p => this.block(unit, body, p, depth, later, rest));
        return { live: outs.flatMap(o => o.live), returned: outs.flatMap(o => o.returned) };
    }

    /**
     * The paths a branching statement leaves, one list per branch: when every branch comes out as the path went in,
     * what the branches assumed decided nothing, and the path goes on as it was.
     */
    private join(p: Path, lives: readonly Path[][], later: ReadonlySet<string>): Path[] {
        const all = lives.flat();
        const before = stateKey(p, later);
        const alike = (x: Path) => answers(x) === answers(p) && stateKey(x, later) === before;
        if (all.length > 1 && lives.every(l => l.length > 0) && all.every(alike)) return [p];
        return fewest(all, later);
    }

    // ---- commands and writes ----

    private write(name: string, value: Expr, p: Path, src: string): Path[] {
        const { track } = this.input;
        const goal = this.isGoalSet(name);
        const hit = (stage: number) => ({ src, args: [value], stage, later: p.later, at: p });
        if (name === `%${track.varp}`) {
            const stage = this.stageIn(value, p);
            if (stage === undefined) {
                // A flag bit of the var the stage shares: `%cogquest = setbit(%cogquest, 5)`.
                if (track.bits && value.t === 'name' && value.args)
                    return [
                        this.effect(this.setBit(name, value, p), {
                            k: 'set',
                            name: show(value),
                            n: null,
                            value: show(value),
                        }),
                    ];
                this.unread.set(src, `the value written is not known: ${show(value)}`);
                return [p];
            }
            // A write of the stage it is at already moves nothing.
            if (stage === p.stage) return [p];
            return [{ ...p, stage, ...(goal ? { hit: hit(stage), hits: [...p.hits, src] } : {}) }];
        }
        const set = this.effect(this.setBit(name, value, p), {
            k: 'set',
            name,
            n: value.t === 'num' ? value.n : null,
            value: show(value),
        });
        return [goal ? { ...set, hit: hit(p.stage), hits: [...p.hits, src] } : set];
    }

    /** The stage a value of the quest's var is; undefined when it is not one. */
    private stageIn(value: Expr, p: Path): number | undefined {
        const { track } = this.input;
        if (value.t === 'num') return value.n;
        if (!track.bits || value.t !== 'name' || !value.args) return undefined;
        const [lo, hi] = track.bits;
        const [of, a, b, c] = value.args;
        if (of?.t !== 'name' || of.name !== `%${track.varp}`) return undefined;
        if (
            value.name === 'setbit_range_toint' &&
            a?.t === 'num' &&
            b?.t === 'num' &&
            c?.t === 'num' &&
            b.n === lo &&
            c.n === hi
        )
            return a.n;
        if (a?.t === 'num' && a.n >= lo && a.n <= hi) {
            if (value.name === 'setbit') return p.stage | (1 << (a.n - lo));
            if (value.name === 'clearbit') return p.stage & ~(1 << (a.n - lo));
        }
        return undefined;
    }

    /** `%v = setbit(%v, n)` settles `testbit(%v, n)`; any other write settles the var itself. */
    private setBit(name: string, value: Expr, p: Path): Path {
        const forget = [...p.known].filter(([k]) => !k.includes(name));
        const bit =
            value.t === 'name' && /^(?:set|clear)bit$/.test(value.name) && value.args?.[1]?.t === 'num' ? value : null;
        if (bit) {
            const vars = new Map(p.vars);
            vars.set(show(call('testbit', [word(name), bit.args![1]!]), true), num(bit.name === 'setbit' ? 1 : 0));
            return { ...p, vars };
        }
        return { ...p, known: new Map(forget), vars: new Map(p.vars).set(name, value) };
    }

    private effect(p: Path, e: Effect): Path {
        return { ...p, effects: [...p.effects, e], afterNeeded: p.after.length };
    }

    private command(unit: Unit, s: Stmt & { t: 'call' }, p: Path, depth: number, src: string, rest: number): Ended {
        const { name, args } = s.call;
        const { scripts } = this.input;
        const can = this.reach.stmt(s);
        const one = (path: Path): Ended => ({ live: [path], returned: [] });
        if (isChoice(name)) {
            if (p.hit && !(can & (Can.effect | Can.goal)) && !name.startsWith('@')) return one(p);
            if (name.startsWith('~')) {
                const options = this.choose(unit, args ?? [], p, depth);
                return { live: options.length ? options.map(c => c.path) : [p], returned: [] };
            }
            const options = this.choose(unit, args ?? [], p, depth);
            if (!options.length) this.finish(p);
            for (const c of options) this.jump(c.value, [], c.path);
            return { live: [], returned: [] };
        }
        const callee = scripts.called(name, args);
        if (STARTS[name]) {
            if (!callee || this.reach.skips(callee)) return one(p);
            // `queue(name, delay, arg)`; a timer takes no arguments.
            const given = STARTS[name] === 'queue' ? (args ?? []).slice(2).map(a => this.resolve(a, p)) : [];
            return one({ ...p, queued: [...p.queued, { unit: callee, args: given }] });
        }
        if (name.startsWith('@') || name === 'jump') {
            const at = name === 'jump' ? this.resolve(args![0]!, p) : word(name.slice(1));
            const list = name === 'jump' ? (args ?? []).slice(1) : (args ?? []);
            for (const a of this.evalAll(unit, list, p, depth)) this.jump(at, a.values, a.path);
            return { live: [], returned: [] };
        }
        const isGoal = this.isGoalCall(
            name,
            (args ?? []).map(a => this.resolve(a, p)),
        );
        if (callee && !isGoal && !this.reach.skips(callee)) {
            if (!(can & (Can.goal | Can.effect | Can.choose | Can.jump)) || (p.hit && !(can & (Can.effect | Can.goal))))
                return one(p);
            const outs = this.evalAll(unit, args ?? [], p, depth).flatMap(a =>
                this.proc(callee, a.values, a.path, depth, rest),
            );
            return {
                live: fewest(
                    outs.map(o => ({ ...o.path, env: p.env })),
                    null,
                    p.env,
                ),
                returned: [],
            };
        }
        const outs = this.evalAll(unit, args ?? [], p, depth);
        return {
            live: outs.map(o => {
                const path = this.builtIn(name, o.values, o.path);
                return isGoal
                    ? {
                          ...path,
                          hit: { src, args: o.values, stage: p.stage, later: p.later, at: p },
                          hits: [...path.hits, src],
                      }
                    : path;
            }),
            returned: [],
        };
    }

    private jump(to: Expr, args: Expr[], p: Path): void {
        const unit = to.t === 'name' ? this.input.scripts.units.get(`@${to.name}`) : undefined;
        if (!unit || this.reach.skips(unit)) return this.finish(p);
        const can = this.reach.unit(unit);
        if (p.hit ? can & (Can.effect | Can.goal) : can & Can.goal || this.willMeet(p)) {
            if (this.pending.length > this.maxPaths) throw new TooMany();
            this.pending.push({ unit, args, path: { ...p, env: new Map() } });
        } else this.finish(p);
    }

    /** What a built-in command does to the path. */
    private builtIn(name: string, args: Expr[], p: Path): Path {
        const [a, b, c, d] = args;
        const obj = (e: Expr | undefined): string | null => {
            if (e?.t !== 'name') return null;
            const bound = p.binds.get(e.name);
            if (isConfig(e, this.input.names)) return e.name;
            return bound?.length === 1 ? show(bound[0]!) : null;
        };
        const other = () =>
            this.effect(p, { k: 'other', name: `${name}(${args.map(x => show(x)).join(', ')})`, n: null });
        const inv = a && show(a);
        const move = (o: string, by: number, path = p) => {
            const key = `${inv === 'worn' ? 'worn' : 'inv'}:${o}`;
            const moved = new Map(path.moved);
            moved.set(key, (moved.get(key) ?? 0) + by);
            // A category's count, and any other condition on the pack, may have changed with it.
            // Those on what the path started with, the bank's whenever asked, are kept under another key: a later
            // test is not answered by them, and needsOf still lists them.
            const start = !path.moved.size;
            const known = new Map([...path.known].filter(([k]) => !/\binv_/.test(k) || k.includes(STALE)));
            for (const [k, v] of path.known) {
                if (known.has(k) || !(start || /\binv_total\(bank,/.test(k))) continue;
                let n = 0;
                while (path.known.has(`${k}${STALE}${n}`)) n++;
                known.set(`${k}${STALE}${n}`, v);
            }
            return { ...path, moved, known };
        };
        switch (name) {
            case 'inv_add':
            case 'inv_del': {
                if (inv !== 'inv' && inv !== 'worn') return p;
                const [o, n] = [obj(b), count(c)];
                if (o === null || n === null) return other();
                if (o === 'null') return p;
                const add = name === 'inv_add';
                return this.effect(move(o, add ? n : -n), { k: add ? 'give' : 'take', name: o, n });
            }
            case 'inv_delslot': {
                const used = p.binds.get(b && show(b) === 'last_useslot' ? 'last_useitem' : 'last_item');
                const o = used?.length === 1 && b && /^last_(?:use)?slot$/.test(show(b)) ? show(used[0]!) : null;
                return o === null ? other() : this.effect(move(o, -1), { k: 'take', name: o, n: 1 });
            }
            case 'inv_setslot': {
                const o = obj(c);
                if (o === null || inv !== 'inv') return inv === 'inv' ? other() : p;
                const slot = b && /^last_(?:use)?slot$/.test(show(b)) ? this.builtIn('inv_delslot', [a!, b], p) : p;
                return o === 'null'
                    ? slot
                    : this.effect(move(o, count(d) ?? 1, slot), { k: 'give', name: o, n: count(d) });
            }
            case 'inv_changeslot':
            case 'inv_clear':
            case 'inv_moveitem':
            case 'inv_dropitem':
            case 'inv_dropslot':
            case 'inv_dropall':
            case 'inv_movetoslot':
            case 'inv_movefromslot':
                return inv === 'inv' || inv === 'worn' || (b && /^(?:inv|worn)$/.test(show(b))) ? other() : p;
            case 'obj_add':
            case 'obj_addall':
                return this.effect(p, { k: 'drop', name: b ? show(b) : '', n: count(c), ...tileOf(a) });
            case 'obj_takeitem':
                return other();
            case 'npc_add':
                return this.effect(p, { k: 'spawn', name: b ? show(b) : '', n: count(c), ...tileOf(a) });
            case '~inv_delcat':
            case '~inv_changeitem':
            case '~inv_changeitem2':
            case '~inv_delenum':
                return other();
            case '~player_teleport_normal':
            case 'p_telejump':
            case 'p_teleport':
                return this.effect(p, { k: 'land', name, n: null, ...tileOf(a) });
            case 'stat_advance':
                return this.effect(p, { k: 'xp', name: a ? show(a) : '', n: count(b) });
        }
        return p;
    }

    // ---- choices ----

    /** One path per option, its answer said; `value` what the option gives (a number, or the label it jumps to). */
    private choose(unit: Unit, args: readonly Expr[], p: Path, depth: number): { value: Expr; path: Path }[] {
        // Once the goal is met a conversation may be left: one more answer is followed for what it gives, not a talk.
        if (p.hit && p.after.length) return [];
        return this.evalAll(unit, args, p, depth).flatMap(({ values, path }) => {
            const out: { value: Expr; path: Path }[] = [];
            for (let i = 0; i + 1 < values.length; i += 2) {
                const text = values[i]!;
                const said = text.t === 'str' ? (text.raw ?? '') : `{${show(text)}}`;
                const clean = said.replace(/\|/g, ' ');
                out.push({
                    value: values[i + 1]!,
                    path: path.hit
                        ? { ...path, after: [...path.after, clean] }
                        : { ...path, say: [...path.say, { text: clean, or: [] }] },
                });
            }
            return out;
        });
    }

    // ---- expressions ----

    /** An expression with its locals and constants put in, and computed as far as it goes; no script is run for it. */
    private resolve(e: Expr, p: Path): Expr {
        const { names, track } = this.input;
        switch (e.t) {
            case 'num':
            case 'coord':
                return e;
            case 'str':
                return str(
                    (e.raw ?? '').replace(/@[a-z0-9]{3}@/g, '').replace(/<([^<>]*)>/g, (_, code: string) => {
                        const inner = interpolated(code);
                        if (!inner) return '';
                        const v = this.resolve(inner, p);
                        return v.t === 'str' ? (v.raw ?? '') : v.t === 'num' ? String(v.n) : `{${show(v)}}`;
                    }),
                );
            case 'bin':
                return binary(e.op, this.side(e.l, p), this.side(e.r, p), names);
            case 'name': {
                if (e.args) {
                    const args = e.args.map(a => this.resolve(a, p));
                    if (track.bits && args[0]?.t === 'name' && args[0].name === `%${track.varp}`) {
                        const [lo, hi] = track.bits;
                        const [, a, b] = args;
                        if (e.name === 'getbit_range' && a?.t === 'num' && b?.t === 'num' && a.n === lo && b.n === hi)
                            return num(p.stage);
                        if (e.name === 'testbit' && a?.t === 'num' && a.n >= lo && a.n <= hi)
                            return num((p.stage >> (a.n - lo)) & 1);
                    }
                    const known = p.vars.get(show(call(e.name, args), true));
                    return known ?? this.assumed(builtin(e.name, args));
                }
                if (e.name.startsWith('$')) return p.env.get(e.name) ?? e;
                if (e.name.startsWith('^')) return constant(e.name, names) ?? e;
                if (e.name === `%${track.varp}` && (!track.bits || track.bits[0] === 0))
                    return track.bits ? e : num(p.stage);
                if (e.name.startsWith('%')) return p.vars.get(e.name) ?? e;
                const bound = p.binds.get(e.name);
                return bound?.length === 1 ? bound[0]! : this.assumed(e);
            }
        }
    }

    /** A side of a comparison: a var whose low bits hold the stage reads as the stage, its other bits unset. */
    private side(e: Expr, p: Path): Expr {
        const { varp, bits } = this.input.track;
        return bits?.[0] === 0 && e.t === 'name' && e.args === null && e.name === `%${varp}`
            ? num(p.stage)
            : this.resolve(e, p);
    }

    private assumed(e: Expr): Expr {
        if (e.t !== 'name') return e;
        const text = show(e);
        return ASSUMED.find(([re]) => re.test(text))?.[1] ?? e;
    }

    private evalAll(unit: Unit, es: readonly Expr[], p: Path, depth: number): { values: Expr[]; path: Path }[] {
        let outs: { values: Expr[]; path: Path }[] = [{ values: [], path: p }];
        for (const e of es)
            outs = outs.flatMap(o =>
                this.eval(unit, e, o.path, depth).map(v => ({ values: [...o.values, v.value], path: v.path })),
            );
        return outs;
    }

    /** An expression's values: one per path the procs in it take. */
    private eval(unit: Unit, e: Expr, p: Path, depth: number): { value: Expr; path: Path }[] {
        if (!hasProc(e)) return [{ value: this.resolve(e, p), path: p }];
        if (e.t === 'bin')
            return this.evalAll(unit, [e.l, e.r], p, depth).map(o => ({
                value: binary(e.op, o.values[0]!, o.values[1]!, this.input.names),
                path: o.path,
            }));
        if (e.t !== 'name') return [{ value: this.resolve(e, p), path: p }];
        if (isChoice(e.name)) {
            const options = this.choose(unit, e.args ?? [], p, depth);
            return options.length ? options : [{ value: word('no_answer'), path: p }];
        }
        return this.evalAll(unit, e.args ?? [], p, depth).flatMap(o => {
            const as = { value: this.assumed(builtin(e.name, o.values)), path: o.path };
            if (!e.name.startsWith('~')) return [as];
            const callee = this.input.scripts.called(e.name, e.args);
            const known = as.value.t !== 'name' || as.value.name !== e.name;
            if (!callee || known || this.reach.skips(callee) || this.input.opaque(e.name) || depth >= MAX_DEPTH)
                return [{ ...as, value: known ? as.value : call(e.name, o.values) }];
            // A proc that only computes and comes out many ways says less than its name does.
            const computes = !(this.reach.unit(callee) & (Can.goal | Can.effect | Can.choose));
            const outs = computes
                ? this.briefly(() => this.proc(callee, o.values, o.path, depth))
                : this.proc(callee, o.values, o.path, depth);
            if (!outs || (computes && outs.length > 4)) return [{ ...as, value: call(e.name, o.values) }];
            return outs.map(r => ({ value: r.values[0] ?? word('null'), path: { ...r.path, env: p.env } }));
        });
    }

    /** Runs `f` within a small part of the walk's budget; null when it needs more. */
    private briefly<T>(f: () => T): T | null {
        const before = this.limit;
        this.limit = Math.min(before, this.steps + 300);
        try {
            return f();
        } catch (e) {
            if (!(e instanceof TooMany) || this.steps > before) throw e;
            return null;
        } finally {
            this.limit = before;
        }
    }

    private proc(
        callee: Unit,
        args: readonly Expr[],
        p: Path,
        depth: number,
        /** What runs after it can come to; a proc run for its value is followed to its end. */
        rest: number = Can.goal | Can.effect,
    ): { path: Path; values: Expr[] }[] {
        if (depth >= MAX_DEPTH) return [{ path: p, values: [] }];
        const out = this.body(callee, args, p, depth + 1, rest);
        const ends = [...out.returned, ...out.live.map(path => ({ path, values: [] as Expr[] }))];
        // Alike ends with one value are one; the locals of the proc end with it.
        const by = new Map<string, { path: Path; values: Expr[] }[]>();
        for (const e of ends) {
            const path = { ...e.path, env: p.env };
            const key = `${e.values.map(v => show(v, true)).join()} ${stateKey(path, null)}`;
            const group = by.get(key) ?? [];
            const kept = group.find(g => assumesNoMore(g.path, path) && answers(g.path) <= answers(path));
            if (kept) {
                asWell(kept.path, path);
                continue;
            }
            by.set(key, [
                ...group.filter(g => !(assumesNoMore(path, g.path) && answers(path) <= answers(g.path))),
                { path, values: e.values },
            ]);
        }
        const all = [...by.values()].flat();
        // Every way out alike: what they assumed decided nothing.
        if (all.length > 1 && by.size === 1 && stateKey(all[0]!.path, null) === stateKey(p, null))
            return [{ path: p, values: all[0]!.values }];
        return all;
    }

    // ---- conditions ----

    /** The paths a condition splits into, by whether it holds. */
    private test(unit: Unit, e: Expr, p: Path, depth: number): { holds: boolean; path: Path }[] {
        if (e.t === 'bin' && (e.op === '&' || e.op === '|')) {
            const stop = e.op === '|';
            return this.test(unit, e.l, p, depth).flatMap(l =>
                l.holds === stop ? [l] : this.test(unit, e.r, l.path, depth),
            );
        }
        return this.eval(unit, e, p, depth).flatMap(({ value, path }) => this.split(value, path));
    }

    private split(cond: Expr, p: Path): { holds: boolean; path: Path }[] {
        const settled = truth(cond);
        if (settled !== undefined) return [{ holds: settled, path: p }];
        if (cond.t === 'bin' && (cond.op === '&' || cond.op === '|')) {
            const stop = cond.op === '|';
            const { r } = cond;
            return this.split(cond.l, p).flatMap(l => (l.holds === stop ? [l] : this.split(r, l.path)));
        }
        // `~is_ready` alone reads as `~is_ready = true`.
        const [l, op, r] = cond.t === 'bin' ? [cond.l, cond.op, cond.r] : [cond, '=', word('true')];
        let [subject, o, value] = this.isValue(l) && !this.isValue(r) ? [r, FLIPPED[op] ?? op, l] : [l, op, r];
        // `x = false` is `x ! true`.
        if (truth(value) === false && value.t === 'name' && (o === '=' || o === '!')) {
            o = o === '=' ? '!' : '=';
            value = word('true');
            cond = { t: 'bin', op: o, l: subject, r: value, text: '', line: 0 };
        }
        if (/\b(?:random|randominc|stat_random)\(|~random_range\b|~chance\b/.test(show(cond)))
            return [true, false].map(holds => ({ holds, path: { ...p, chance: true } }));
        const counted = this.counted(subject);
        if (counted !== null && value.t === 'num') return this.splitCount(counted, o, value.n, p);
        // A bit is 0 or 1.
        if (
            subject.t === 'name' &&
            subject.name === 'testbit' &&
            value.t === 'num' &&
            value.n === 0 &&
            (o === '=' || o === '!')
        )
            return this.split({ t: 'bin', op: o === '=' ? '!' : '=', l: subject, r: num(1), text: '', line: 0 }, p);
        const key = `${show(subject, true)} ${o === '!' ? '=' : o} ${show(value, true)}`;
        const known = p.known.get(key);
        if (known) return [{ holds: o === '!' ? !known.holds : known.holds, path: p }];
        if (
            subject.t === 'name' &&
            subject.args === null &&
            BOUND.has(subject.name) &&
            (o === '=' || o === '!') &&
            this.isValue(value)
        ) {
            const before = p.binds.get(subject.name);
            if (before) {
                const has = before.some(b => same(b, value, this.input.names));
                const left = before.filter(b => !same(b, value, this.input.names));
                return [
                    ...(has
                        ? [{ holds: o === '=', path: { ...p, binds: new Map(p.binds).set(subject.name, [value]) } }]
                        : []),
                    ...(left.length
                        ? [{ holds: o === '!', path: { ...p, binds: new Map(p.binds).set(subject.name, left) } }]
                        : []),
                ];
            }
            return [
                { holds: o === '=', path: { ...p, binds: new Map(p.binds).set(subject.name, [value]) } },
                { holds: o === '!', path: this.assume(p, key, false, cond) },
            ];
        }
        return [true, false].map(holds => ({ holds, path: this.assume(p, key, o === '!' ? !holds : holds, cond) }));
    }

    /** Keeps a condition in its `=` form, and whether that form holds. */
    private assume(p: Path, key: string, holds: boolean, cond: Expr): Path {
        const e = cond.t === 'bin' && cond.op === '!' ? { ...cond, op: '=' } : cond;
        return { ...p, known: new Map(p.known).set(key, { text: show(e), holds, cond: e }) };
    }

    private isValue(e: Expr): boolean {
        return (
            e.t === 'num' || e.t === 'coord' || e.t === 'str' || truth(e) !== undefined || isConfig(e, this.input.names)
        );
    }

    /** The count a condition is about, as Path.bounds names it; null for any other subject. */
    private counted(e: Expr): string | null {
        if (e.t !== 'name') return null;
        if (e.args === null) return e.name.startsWith('%') ? e.name : null;
        const [a, b] = e.args;
        const where = a ? show(a) : '';
        if (
            (e.name === 'inv_total' || e.name === 'inv_totalcat') &&
            (where === 'inv' || where === 'worn') &&
            b &&
            isConfig(b, this.input.names)
        )
            return `${where}${e.name === 'inv_totalcat' ? 'cat' : ''}:${b.name}`;
        if (e.name === 'inv_freespace' && where === 'inv') return 'free';
        if ((e.name === 'stat' || e.name === 'stat_base') && a) return `stat:${where}`;
        return null;
    }

    private splitCount(key: string, op: string, n: number, p: Path): { holds: boolean; path: Path }[] {
        const shift = p.moved.get(key) ?? 0;
        const now = p.bounds.get(key) ?? { lo: 0, hi: Infinity };
        // What the script has moved is known, so the condition is on what the path started with.
        const at = n - shift;
        const out: { holds: boolean; path: Path }[] = [];
        for (const [holds, o] of [
            [true, op],
            [false, OPPOSITE[op]!],
        ] as const) {
            const lo = o === '>=' || o === '=' ? at : o === '>' ? at + 1 : -Infinity;
            const hi = o === '<=' || o === '=' ? at : o === '<' ? at - 1 : Infinity;
            // `!`: the value cut off one end of the range, when it is one (a count is never below 0).
            const cut =
                o === '!'
                    ? at === now.lo
                        ? { lo: at + 1, hi: Infinity }
                        : at === now.hi
                          ? { lo: 0, hi: at - 1 }
                          : null
                    : null;
            const next = { lo: Math.max(now.lo, cut?.lo ?? lo), hi: Math.min(now.hi, cut?.hi ?? hi) };
            if (next.lo > next.hi) continue;
            const uncut = next.lo === now.lo && next.hi === now.hi;
            out.push({ holds, path: uncut ? p : { ...p, bounds: new Map(p.bounds).set(key, next) } });
        }
        return out;
    }

    /** The cases a switch takes: each case its keys may match, and the default (or none) when no key need. */
    private pick(value: Expr, cases: readonly (Expr[] | null)[], p: Path): { at: number | null; path: Path }[] {
        const names = this.input.names;
        const other = cases.indexOf(null);
        const rest = other < 0 ? null : other;
        if (this.isValue(value)) {
            const at = cases.findIndex(keys => keys?.some(k => same(k, value, names)));
            return [{ at: at < 0 ? rest : at, path: p }];
        }
        const bound = value.t === 'name' && value.args === null && BOUND.has(value.name) ? value.name : null;
        if (bound) {
            const before = p.binds.get(bound);
            const out: { at: number | null; path: Path }[] = [];
            const taken: Expr[] = [];
            for (const [at, keys] of cases.entries()) {
                if (!keys) continue;
                taken.push(...keys);
                const may = before ? before.filter(b => keys.some(k => same(k, b, names))) : keys;
                if (may.length) out.push({ at, path: { ...p, binds: new Map(p.binds).set(bound, may) } });
            }
            const left = before?.filter(b => !taken.some(k => same(k, b, names)));
            if (!before) {
                const text = `${bound} is none of ${taken.map(k => show(k)).join(', ')}`;
                out.push({
                    at: rest,
                    path: { ...p, known: new Map(p.known).set(text, { text, holds: true, cond: word(text) }) },
                });
            } else if (left!.length) out.push({ at: rest, path: { ...p, binds: new Map(p.binds).set(bound, left!) } });
            return out;
        }
        // Any other subject: one path per key, as `if (subject = key)` in turn.
        const out: { at: number | null; path: Path }[] = [];
        let left = [p];
        for (const [at, keys] of cases.entries())
            for (const k of keys ?? []) {
                const next: Path[] = [];
                for (const x of left)
                    for (const t of this.split(binary('=', value, k, names), x)) {
                        if (t.holds) out.push({ at, path: t.path });
                        else next.push(t.path);
                    }
                left = next;
            }
        out.push(...left.map(path => ({ at: rest, path })));
        return out;
    }
}

/** The run-time words a path may pin to a name: what was used, and on which npc, loc or item. */
const BOUND = new Set([
    'last_useitem',
    'last_item',
    'npc_type',
    'loc_type',
    'obj_type',
    'loc_coord',
    'npc_category',
    'loc_category',
]);
/** Marks the key of a condition on the pack from before the script changed the pack. */
const STALE = '\u0002';
const FLIPPED: Readonly<Record<string, string>> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
const OPPOSITE: Readonly<Record<string, string>> = { '=': '!', '!': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };

const tileOf = (e: Expr | undefined): { at?: Tile } => (e?.t === 'coord' ? { at: e.tile } : {});
const answers = (p: Path) => p.say.length + p.after.length;
const hasProc = (e: Expr): boolean =>
    e.t === 'bin'
        ? hasProc(e.l) || hasProc(e.r)
        : e.t === 'name' && (e.name.startsWith('~') || (e.args ?? []).some(hasProc));

/** What a path is, but for its answers and what it assumed; `later` the locals still read (null for none). */
function stateKey(p: Path, later: ReadonlySet<string> | null): string {
    const env = later ? [...p.env].filter(([k]) => later.has(k)).map(([k, v]) => `${k}=${show(v, true)}`) : [];
    return [
        p.stage,
        p.hit ? `${p.hit.src}>${p.hit.args.map(a => show(a, true)).join()}` : '',
        env.sort().join(),
        [...p.moved]
            .map(([k, v]) => `${k}${v}`)
            .sort()
            .join(),
        [...p.binds]
            .map(([k, v]) => `${k}:${v.map(x => show(x)).join('/')}`)
            .sort()
            .join(),
        [...p.vars]
            .map(([k, v]) => `${k}=${show(v, true)}`)
            .sort()
            .join(),
        p.effects.map(e => `${e.k}${e.name}${e.n}${e.value ?? ''}${e.at ? `${e.at.x},${e.at.z}` : ''}`).join(),
        p.queued.map(q => `${q.unit.key}(${q.args.map(a => show(a, true)).join()})`).join(),
        p.chance,
        p.later,
    ].join('\u0001');
}

/** Whether `a` assumes nothing `b` does not. */
export function assumesNoMore(a: Path, b: Path): boolean {
    for (const [k, v] of a.known) if (b.known.get(k)?.holds !== v.holds) return false;
    for (const [k, v] of a.bounds) {
        const w = b.bounds.get(k) ?? { lo: 0, hi: Infinity };
        if (w.lo < v.lo || w.hi > v.hi) return false;
    }
    return true;
}

/**
 * Two paths alike since they met the goal, as one: what was assumed after it only chose the words that followed, so
 * only what both assumed is kept. Null when they met it apart.
 */
function oneAfter(a: Path, b: Path): Path | null {
    if (!a.hit || a.hit !== b.hit) return null;
    const [short, long] = answers(a) <= answers(b) ? [a, b] : [b, a];
    const known = new Map([...short.known].filter(([k, v]) => long.known.get(k)?.holds === v.holds));
    const bounds = new Map<string, Bound>();
    for (const [k, v] of short.bounds) {
        const w = long.bounds.get(k);
        if (w && (w.lo > 0 || v.lo > 0 || (w.hi < Infinity && v.hi < Infinity)))
            bounds.set(k, { lo: Math.min(v.lo, w.lo), hi: Math.max(v.hi, w.hi) });
    }
    return { ...short, known, bounds };
}

/**
 * Notes that the last answer of `dropped` does as well as that of `kept`: they came to the same state on the same
 * assumptions, and differ in nothing else. The answer is shared by every path that goes on from it, so all hear of it.
 */
function asWell(kept: Path, dropped: Path): void {
    const [a, b] = [kept.say.at(-1), dropped.say.at(-1)];
    if (!a || !b || a === b || a.text === b.text || a.or.includes(b.text) || kept.say.length !== dropped.say.length)
        return;
    if (kept.say.slice(0, -1).some((x, i) => x !== dropped.say[i]) || !assumesNoMore(dropped, kept)) return;
    a.or.push(b.text, ...b.or.filter(t => t !== a.text && !a.or.includes(t)));
}

const count = (e: Expr | undefined): number | null => (e?.t === 'num' ? e.n : null);

/** Of paths that are alike, those no other makes needless: fewer answers and no more assumed. */
function fewest(ps: readonly Path[], later: ReadonlySet<string> | null, env?: ReadonlyMap<string, Expr>): Path[] {
    if (ps.length < 2) return [...ps];
    const by = new Map<string, Path[]>();
    for (const p of ps) {
        const key = stateKey(p, later ?? new Set(env?.keys() ?? []));
        const group = by.get(key) ?? [];
        const kept = group.find(g => assumesNoMore(g, p) && answers(g) <= answers(p));
        if (kept) {
            asWell(kept, p);
            continue;
        }
        const twin = group.findIndex(g => oneAfter(g, p));
        if (twin >= 0) group[twin] = oneAfter(group[twin]!, p)!;
        else by.set(key, [...group.filter(g => !(assumesNoMore(p, g) && answers(p) <= answers(g))), p]);
    }
    return [...by.values()].flat();
}
