// The scripts as the quest reader walks them: every block of every .rs2 file by its header, parsed once with its
// string texts, and what each block and statement can come to (Can), through every script it calls, jumps to or
// queues, so that a walk skips the parts that cannot matter to it.
import { blocks, type Block } from '../sources/triggers';
import { push } from '../util';
import { parseScript, type Expr, type Script, type Stmt } from '../sources/runescript';

export interface Unit extends Block {
    /** `@name`, `~name`, `queue,name`, `timer,name` ... for what a script calls; the header for a trigger. */
    key: string;
    /** `opnpc1`, `label`, ... */
    kind: string;
    subject: string;
    script: Script | { error: string };
}

/** What running a piece of script can come to. */
export const Can = {
    /** Reach what the walk is after (a write of the quest's var, an `npc_add`). */
    goal: 1,
    /** Change the pack, the ground, the npcs, the player's tile or a var. */
    effect: 2,
    /** Ask the player to choose. */
    choose: 4,
    /** Leave the script it is in: a `return`, or a jump. */
    leave: 8,
    /** Set a local. */
    local: 16,
    /** Jump to a label: the scripts below it on the stack never go on. */
    jump: 32,
} as const;

/** The commands that start another script, by what kind it is: `queue(name, ...)`. */
export const STARTS: Readonly<Record<string, string>> = {
    queue: 'queue',
    strongqueue: 'queue',
    weakqueue: 'queue',
    longqueue: 'queue',
    settimer: 'timer',
    softtimer: 'softtimer',
    walktrigger: 'walktrigger',
};

const EFFECTS =
    /^(?:~player_teleport_normal|~inv_(?:delcat|changeitem2?|delenum)|inv_(?:add|del|delslot|setslot|clear|changeslot|moveitem|dropitem|dropslot|dropall|movetoslot|movefromslot)|obj_(?:add|addall|takeitem)|npc_add|p_telejump|p_teleport|p_exactmove|stat_advance)$/;

export class Scripts {
    readonly units = new Map<string, Unit>();
    /** Set by the first Reach, for all of them. */
    graph?: Graph;

    constructor(files: readonly [file: string, text: string][]) {
        for (const [file, text] of files)
            for (const b of blocks(file, text)) {
                const m = b.header.match(/^\[([a-z0-9_]+),(.+)\]$/);
                if (!m) continue;
                const [, kind, subject] = m as unknown as [string, string, string];
                const key = kind === 'label' ? `@${subject}` : kind === 'proc' ? `~${subject}` : `${kind},${subject}`;
                let script: Unit['script'] | undefined;
                const unit = { ...b, key, kind, subject } as Unit;
                Object.defineProperty(unit, 'script', {
                    get: () => (script ??= parseScript(file, b.line, b.body, { strings: true })),
                });
                this.units.set(key, unit);
            }
    }

    /** The script a call names: a proc, a label, `gosub(x)`; undefined for a command. */
    called(name: string, args: readonly Expr[] | null): Unit | undefined {
        if (name.startsWith('~') || name.startsWith('@')) return this.units.get(name);
        const first = args?.[0];
        if (first?.t !== 'name' || first.args !== null) return undefined;
        if (name === 'gosub') return this.units.get(`~${first.name}`);
        if (name === 'jump') return this.units.get(`@${first.name}`);
        const kind = STARTS[name];
        return kind ? this.units.get(`${kind},${first.name}`) : undefined;
    }
}

function* walk(e: Expr | null): Generator<Expr> {
    if (!e) return;
    yield e;
    if (e.t === 'bin') {
        yield* walk(e.l);
        yield* walk(e.r);
    } else if (e.t === 'name') for (const a of e.args ?? []) yield* walk(a);
}

/** Every statement of a block, those in its branches too. */
export function* statements(body: readonly Stmt[]): Generator<Stmt> {
    for (const s of body) {
        yield s;
        for (const b of bodiesOf(s)) yield* statements(b);
    }
}

/** Every expression under a statement, its own conditions and subjects included, calls' arguments too. */
export function* exprsOf(s: Stmt, deep: boolean): Generator<Expr> {
    switch (s.t) {
        case 'if':
        case 'while':
            yield* walk(s.cond);
            break;
        case 'switch':
            yield* walk(s.subject);
            break;
        case 'return':
            for (const v of s.values) yield* walk(v);
            break;
        case 'set':
        case 'def':
            yield* walk(s.value);
            break;
        case 'call':
            yield* walk(s.call);
    }
    if (deep) for (const b of bodiesOf(s)) for (const x of b) yield* exprsOf(x, true);
}

export const bodiesOf = (s: Stmt): readonly Stmt[][] =>
    s.t === 'if' ? [s.yes, s.no] : s.t === 'while' ? [s.body] : s.t === 'switch' ? s.cases.map(c => c.body) : [];

/**
 * The game's shared machinery: combat, deaths, skills, level-ups, random events, treasure trails. A quest script calls
 * it, but what it does belongs to no quest, so it is stepped over unless it leads to what the walk is after (the
 * anvil script that writes Doric's stage).
 */
const SHARED =
    /^(?:general|skill_\w+|npc|player|macro events|levelup|drop tables|interfaces?|interface_\w+|music|shop|minigames|doors|ladders\+stairs)\//;

/** What the walk is after: whether a statement or a call is it. `hint` is in the text of every script that has one. */
export interface Goal {
    hint: string;
    set?(name: string): boolean;
    call?(name: string, args: readonly Expr[]): boolean;
}

/** One script's own part of Can, no goal counted, and the scripts it calls. */
interface Own {
    bits: number;
    calls: Unit[];
}

/** What every walk shares of the scripts: each one's own bits and calls, and who calls it. */
class Graph {
    private readonly own = new Map<Unit, Own>();
    private callers: Map<Unit, Unit[]> | null = null;

    constructor(
        private readonly scripts: Scripts,
        /** Vars whose writes count as an effect. */
        private readonly tracked: (varName: string) => boolean,
    ) {}

    of(u: Unit): Own {
        let own = this.own.get(u);
        if (own) return own;
        own = { bits: 0, calls: [] };
        this.own.set(u, own);
        if ('error' in u.script) return own;
        for (const s of u.script.body) own.bits |= this.direct(s, own.calls);
        return own;
    }

    private readonly readers = new Map<string, ReadonlySet<Unit>>();
    /** The scripts that read or set a var, themselves or in one they call. */
    readersOf(varName: string): ReadonlySet<Unit> {
        let found = this.readers.get(varName);
        if (!found) {
            const all = new Set([...this.scripts.units.values()].filter(u => u.body.includes(varName)));
            for (const u of all) for (const c of this.callersOf(u)) all.add(c);
            this.readers.set(varName, (found = all));
        }
        return found;
    }

    callersOf(u: Unit): readonly Unit[] {
        if (!this.callers) {
            this.callers = new Map();
            for (const x of this.scripts.units.values()) for (const c of this.of(x).calls) push(this.callers, c, x);
        }
        return this.callers.get(u) ?? [];
    }

    /** The bits of a statement's own text; the scripts it calls go to `calls`. */
    direct(s: Stmt, calls: Unit[]): number {
        let bits = 0;
        if (s.t === 'return') bits |= Can.leave;
        if (s.t === 'def' || (s.t === 'set' && s.name.startsWith('$'))) bits |= Can.local;
        if (s.t === 'set' && s.name.startsWith('%') && this.tracked(s.name)) bits |= Can.effect;
        for (const e of exprsOf(s, false)) {
            if (e.t !== 'name') continue;
            if (isChoice(e.name)) bits |= Can.choose;
            if (e.name.startsWith('@') || e.name === 'jump') bits |= Can.leave | Can.jump;
            if (EFFECTS.test(e.name)) bits |= Can.effect;
            const unit = this.scripts.called(e.name, e.args);
            if (unit && !isChoice(e.name)) calls.push(unit);
            // A label handed on as an argument: `@multi2("Yes", say_yes, "No", say_no)`.
            for (const a of e.args ?? [])
                if (a.t === 'name' && a.args === null && /^[~@]/.test(e.name)) {
                    const label = this.scripts.units.get(`@${a.name}`);
                    if (label) calls.push(label);
                }
        }
        for (const b of bodiesOf(s)) for (const x of b) bits |= this.direct(x, calls);
        return bits;
    }
}

/** Works out Can for statements and scripts, for one goal. */
export class Reach {
    private readonly ofUnit = new Map<Unit, number>();
    private readonly ofStmt = new WeakMap<Stmt, number>();
    private readonly graph: Graph;
    /** Every script that can meet the goal: those that do themselves, and whatever calls them, back to the triggers. */
    private readonly goals = new Set<Unit>();
    private readonly own = new Set<Unit>();

    constructor(
        scripts: Scripts,
        private readonly goal: Goal,
        tracked: (varName: string) => boolean,
    ) {
        this.graph = scripts.graph ??= new Graph(scripts, tracked);
        for (const u of scripts.units.values())
            if (u.body.includes(goal.hint) && !('error' in u.script) && u.script.body.some(s => this.isGoal(s)))
                this.own.add(u);
        for (const u of this.own) this.goals.add(u);
        for (const u of this.goals) for (const c of this.graph.callersOf(u)) this.goals.add(c);
    }

    /** Whether a statement, or one in it, is what the walk is after. */
    private isGoal(s: Stmt): boolean {
        if (s.t === 'set' && this.goal.set?.(s.name)) return true;
        if (this.goal.call)
            for (const e of exprsOf(s, false))
                if (e.t === 'name' && e.args && this.goal.call(e.name, e.args)) return true;
        return bodiesOf(s).some(b => b.some(x => this.isGoal(x)));
    }

    /** Whether what a script does can turn on a var: one that never reads it runs alike whatever it is. */
    reads(u: Unit, varName: string): boolean {
        return this.graph.readersOf(varName).has(u);
    }

    /** Whether running a script can meet the goal. */
    meets(u: Unit): boolean {
        return this.goals.has(u);
    }

    /** Whether a script is shared machinery (SHARED) that never meets the goal: a walk steps over it. */
    skips(u: Unit): boolean {
        return SHARED.test(u.file) && !this.goals.has(u);
    }

    unit(u: Unit): number {
        const known = this.ofUnit.get(u);
        if (known !== undefined) return known;
        // Everything reachable from u, then its bits: a call graph with cycles needs no order this way.
        const seen = new Set([u]);
        let bits = 0;
        for (const x of seen) {
            const own = this.graph.of(x);
            bits |= own.bits | (this.own.has(x) ? Can.goal | Can.effect : 0);
            for (const c of own.calls) if (!this.skips(c)) seen.add(c);
        }
        this.ofUnit.set(u, bits);
        return bits;
    }

    stmt(s: Stmt): number {
        let bits = this.ofStmt.get(s);
        if (bits !== undefined) return bits;
        const calls: Unit[] = [];
        bits = this.graph.direct(s, calls) | (this.isGoal(s) ? Can.goal | Can.effect : 0);
        for (const c of calls) {
            if (this.skips(c)) continue;
            const of = this.unit(c);
            bits |= of & (Can.goal | Can.effect | Can.choose);
            // A proc's own returns and locals end with it, but a label it jumps to does not come back. A queued
            // script runs by itself later.
            if (c.kind === 'proc' && of & Can.jump) bits |= Can.jump | Can.leave;
        }
        this.ofStmt.set(s, bits);
        return bits;
    }

    private readonly lives = new WeakMap<readonly Stmt[], Map<string, ReadonlySet<string>[]>>();
    /**
     * The locals whose value still matters after the `i`th statement of a block, `after` being those that matter after
     * the block. One that only goes into what an npc says does not, so the paths that differ in it are one.
     */
    live(body: readonly Stmt[], i: number, after: ReadonlySet<string>): ReadonlySet<string> {
        let by = this.lives.get(body);
        if (!by) this.lives.set(body, (by = new Map()));
        const key = [...after].sort().join();
        let sets = by.get(key);
        if (!sets) {
            sets = [];
            let now = after;
            for (let k = body.length - 1; k >= 0; k--) {
                sets[k] = now;
                now = this.before(body[k]!, now);
            }
            by.set(key, sets);
        }
        return sets[i]!;
    }

    /** The locals that matter before a statement, given those that do after it. */
    private before(s: Stmt, after: ReadonlySet<string>): ReadonlySet<string> {
        const matters = this.stmt(s) & (Can.goal | Can.effect | Can.choose | Can.leave);
        if (s.t === 'set' || s.t === 'def') {
            const names = s.t === 'def' ? s.names : s.name.startsWith('$') ? [s.name] : [];
            if (names.length && !matters && !names.some(n => after.has(n))) return after;
            return new Set([...[...after].filter(n => !names.includes(n)), ...localsRead(s.value)]);
        }
        if (s.t === 'call' || s.t === 'return') {
            if (!matters) return after;
            const read = s.t === 'call' ? localsRead(s.call) : s.values.flatMap(v => [...localsRead(v)]);
            return new Set([...after, ...read]);
        }
        if (!matters && ![...assigned(s)].some(n => after.has(n))) return after;
        if (s.t === 'while') return new Set([...after, ...localsIn(s)]);
        const inside = bodiesOf(s).flatMap(b => (b.length ? [...this.before(b[0]!, this.live(b, 0, after))] : []));
        return new Set([...after, ...inside, ...localsRead(s.t === 'if' ? s.cond : s.subject)]);
    }

    private readonly suffix = new WeakMap<readonly Stmt[], number[]>();
    /** What the statements of a block after the `i`th can come to. */
    after(body: readonly Stmt[], i: number): number {
        let bits = this.suffix.get(body);
        if (!bits) {
            bits = Array.from({ length: body.length }, () => 0);
            for (let k = body.length - 2; k >= 0; k--) bits[k] = bits[k + 1]! | this.stmt(body[k + 1]!);
            this.suffix.set(body, bits);
        }
        return bits[i]!;
    }
}

const LOCAL = /\$[a-z0-9_]+/gi;
const localsRead = (e: Expr | null): string[] => e?.text.match(LOCAL) ?? [];

/** Every local a statement names. */
export function localsIn(s: Stmt): Set<string> {
    const out = new Set(assigned(s));
    for (const e of exprsOf(s, true)) for (const n of localsRead(e)) out.add(n);
    return out;
}

/** The locals a statement sets, in its branches too. */
export function* assigned(s: Stmt): Generator<string> {
    if (s.t === 'set' && s.name.startsWith('$')) yield s.name;
    if (s.t === 'def') yield* s.names;
    for (const b of bodiesOf(s)) for (const x of b) yield* assigned(x);
}

/** Whether a call asks the player to pick an option: `~p_choice3(...)` returns the pick, `@multi3(...)` jumps by it. */
export const isChoice = (name: string): boolean => /^(?:~p_choice\d|@multi\d)/.test(name);
