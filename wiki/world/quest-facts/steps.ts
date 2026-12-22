// The steps of one quest: every trigger that can reach a write of the quest's stage, walked at every stage
// (walk.ts), and each path that moves the stage turned into a Step. Lines that write the stage and that no step
// covers go to `notRead` with why.
import { createHash } from 'crypto';
import type { LoadoutProc } from '../sources/loadout';
import type { Expr } from '../sources/runescript';
import type { Quest, Tile } from '../types';
import { formatRequirement } from '../requirements';
import { cmp, push } from '../util';
import type { Names } from './expr';
import { constant, show, word } from './expr';
import { exprsOf, Reach, statements, type Goal, type Scripts, type Unit } from './scripts';
import type { Act, Bag, Effects, FlagStep, Needs, NotRead, Raise, Source, Step } from './types';
import { assumesNoMore, Walker, type Path, type Track } from './walk';

/** The stages one trigger may be too much for before the others are left too. */
const MAX_OVER = 3;

/** How the reason starts when a trigger has more ways through than the walker follows. */
const TOO_MUCH = 'more than';

/** The part of the walker's budget a search for an item's or an npc's source gets: there are hundreds of them. */
const ASIDE_BUDGET = 0.2;

/** What the reader needs of the game data beside the scripts. */
export interface Content {
    scripts: Scripts;
    names: Names;
    quests: readonly Quest[];
    loadoutProcs: Readonly<Record<string, LoadoutProc>>;
    /** `~woodcutting_axe_checker` -> the obj categories it looks for (sources/conditions.ts toolCheckers). */
    tools: ReadonlyMap<string, readonly string[]>;
    /** An npc, loc or obj config's fields. */
    config(kind: 'npc' | 'loc' | 'obj', name: string): Record<string, string[]> | undefined;
    /** Npc configs the world has a spawn of. */
    placed: ReadonlySet<string>;
    /** Objs the quests' own configs define: those a source is looked for. */
    questObjs: ReadonlySet<string>;
    /** The vars each quest folder defines, by the folder's file prefix (`quests/quest_eadgar/`). */
    ownVars: ReadonlyMap<string, readonly string[]>;
    /** Vars that keep a player's progress (`scope=perm`) or are a varbit: what a step's `sets` lists. */
    vars: ReadonlySet<string>;
}

export const trackOf = (q: Quest): Track =>
    q.varbit ? { varp: q.varbit } : { varp: q.varp, ...(q.bits ? { bits: q.bits } : {}) };

/** Triggers a player's act starts, and the few that start by themselves; `label`, `proc` and `queue` are only called. */
const CALLED = new Set(['label', 'proc', 'queue', 'timer', 'softtimer', 'walktrigger', 'debugproc', 'command']);

/** The quest vars a script line compares or sets, so the stages are the numbers the game itself uses. */
function stagesIn(c: Content, track: Track): { values: Set<number>; names: Map<number, Map<string, number>> } {
    const values = new Set([0]);
    const names = new Map<number, Map<string, number>>();
    const main = `%${track.varp}`;
    const note = (e: Expr | undefined) => {
        const v = e?.t === 'name' && e.name.startsWith('^') ? constant(e.name, c.names) : e;
        if (v?.t !== 'num' || v.n < 0) return;
        values.add(v.n);
        if (!v.text.startsWith('^')) return;
        const by = names.get(v.n) ?? new Map<string, number>();
        by.set(v.text, (by.get(v.text) ?? 0) + 1);
        names.set(v.n, by);
    };
    for (const u of c.scripts.units.values()) {
        if (u.kind === 'debugproc' || !u.body.includes(main) || 'error' in u.script) continue;
        // `def_int $progress = %grail;`: the local stands for the var.
        const alias = new Set(
            [...u.body.matchAll(/(\$[a-z0-9_]+)\s*=\s*(%[a-z0-9_]+)\s*;/g)].filter(m => m[2] === main).map(m => m[1]!),
        );
        const isMain = (e: Expr): boolean =>
            e.t === 'name' &&
            ((e.args === null && (e.name === main || alias.has(e.name))) ||
                (e.name === 'getbit_range' && !!e.args && e.args[0]!.text === main));
        for (const s of statements(u.script.body)) {
            for (const e of exprsOf(s, false))
                if (e.t === 'bin' && /^(?:[=!<>]|[<>]=)$/.test(e.op)) {
                    if (isMain(e.l)) note(e.r);
                    if (isMain(e.r)) note(e.l);
                }
            if (s.t === 'set' && s.name === main) note(s.value);
            if (s.t === 'switch' && isMain(s.subject)) for (const k of s.cases) k.keys?.forEach(note);
        }
    }
    return { values, names };
}

const isBit = (e: Expr): boolean => /^(?:set|clear|toggle)bit/.test(e.text);

/** Everything one quest's walks share. */
export class QuestReader {
    readonly track: Track;
    readonly stages: Record<string, number> = {};
    private readonly values: Set<number>;
    private readonly nameOf: Map<number, Map<string, number>>;
    private readonly notRead = new Map<string, NotRead>();
    /** Triggers with more ways through than the walker follows. */
    private readonly tooMuch = new Set<Unit>();
    /** Objs of no quest's own configs that this quest's steps hand out and ask for (handled): sources looks them up. */
    private handed: readonly string[] = [];
    /** The script files that move the stage: a handed obj's ways in them go ahead of the rest of the game's. */
    private own: ReadonlySet<string> = new Set();

    constructor(
        private readonly c: Content,
        private readonly quest: Quest,
    ) {
        this.track = trackOf(quest);
        const { values, names } = stagesIn(c, this.track);
        this.values = values;
        this.nameOf = names;
        this.values.add(quest.complete);
        if (this.track.bits) {
            const top = 2 ** (this.track.bits[1] - this.track.bits[0] + 1);
            for (const v of this.values) if (v >= top) this.values.delete(v);
        }
    }

    private walker(goal: Goal, budget: number): { walker: Walker; reach: Reach } {
        const reach = new Reach(this.c.scripts, goal, v => this.c.vars.has(v.slice(1)));
        const opaque = (name: string) =>
            this.c.tools.has(name) || Object.values(this.c.loadoutProcs).some(p => p.call === name);
        const input = { scripts: this.c.scripts, names: this.c.names, track: this.track, opaque, budget };
        return {
            reach,
            walker: new Walker(
                input,
                reach,
                n => !!goal.set?.(n),
                (n, a) => !!goal.call?.(n, a),
            ),
        };
    }

    /** Every way to the goal, at every stage in `stages`, from the triggers that can reach it. */
    private ways(goal: Goal, stages: () => Iterable<number>, roots?: readonly Unit[], aside?: number) {
        const { walker, reach } = this.walker(goal, aside ?? 1);
        const main = `%${this.track.varp}`;
        const units = roots ?? [...this.c.scripts.units.values()].filter(u => !CALLED.has(u.kind));
        const found: { unit: Unit; from: number; path: Path }[] = [];
        for (const unit of units) {
            if (unit.subject.startsWith('questlist:') || !reach.meets(unit)) continue;
            if (aside && this.tooMuch.has(unit)) {
                this.miss(`${unit.file}:${unit.line}`, `${TOO_MUCH} the walker follows`);
                continue;
            }
            const walked = new Set<number>();
            let over = 0;
            /** The paths of a script that never reads the stage: the same at every one. */
            let once: Path[] | null = null;
            for (let more = true; more;) {
                more = false;
                // A Set grown while it is walked is walked to its new end.
                for (const s of stages()) {
                    if (walked.has(s) || over >= MAX_OVER) continue;
                    walked.add(s);
                    more = true;
                    if (once && !once.length) continue;
                    if (once) {
                        for (const path of once) found.push({ unit, from: s, path: { ...path, stage: s } });
                        continue;
                    }
                    const { paths, unread } = walker.run(unit, s, bindsOf(unit));
                    if (!reach.reads(unit, main)) once = paths;
                    for (const path of paths) found.push({ unit, from: s, path });
                    for (const u of unread) this.miss(u.src, u.why);
                    if (unread.some(u => u.why.startsWith(TOO_MUCH))) {
                        over += aside ? MAX_OVER : 1;
                        this.tooMuch.add(unit);
                    }
                }
            }
        }
        return found;
    }

    /**
     * The ways to something beside the stage. A trigger that proved too much for the walker is not walked again for
     * the next thing: it is listed as not read, so a way through it may be missing.
     */
    private aside(goal: Goal, what: NotRead['what'], stages: () => Iterable<number>) {
        const kept = [...this.notRead];
        this.notRead.clear();
        const found = this.ways(goal, stages, undefined, what === 'flag' ? 1 : ASIDE_BUDGET);
        const missed = [...this.notRead.values()].filter(n => n.why.startsWith(TOO_MUCH));
        this.notRead.clear();
        for (const [k, n] of kept) this.notRead.set(k, n);
        for (const n of missed) this.notRead.set(`${what} ${n.src}`, { ...n, what, text: goal.hint });
        return found;
    }

    /** What was not followed so far, the asides included. */
    unread(): NotRead[] {
        return [...this.notRead.values()].sort((a, b) => cmp(a.src, b.src) || cmp(a.what, b.what));
    }

    private miss(src: string, why: string): void {
        if (this.notRead.has(src)) return;
        this.notRead.set(src, { what: 'write', src, text: '', why });
    }

    /** The quest's steps by id, and the lines not read. */
    steps(): { steps: Record<string, Step>; notRead: NotRead[] } {
        const main = `%${this.track.varp}`;
        const goal: Goal = { hint: main, set: name => name === main };
        const stages = () => this.values;
        const top = Math.max(...this.values);
        const learn = (found: ReturnType<QuestReader['ways']>) => {
            for (const f of found) {
                const e = f.path.hit!.args[0]!;
                // A var that only counts up (`%viking = add(%viking, 1)`) has no stage past the last the scripts name.
                if (f.path.stage <= top) this.values.add(f.path.stage);
                if (e.t === 'num' && e.text.startsWith('^') && !this.track.bits) {
                    const by = this.nameOf.get(e.n) ?? new Map<string, number>();
                    by.set(e.text, (by.get(e.text) ?? 0) + 1);
                    this.nameOf.set(e.n, by);
                }
            }
            return found;
        };
        let before = -1;
        let found: ReturnType<QuestReader['ways']> = [];
        while (before !== this.values.size) {
            before = this.values.size;
            found = learn(this.ways(goal, stages));
        }
        const writes = this.writes(main);
        const covered = new Set(found.flatMap(f => f.path.hits));
        // A queued or timed script nothing walked starts: walked by itself, so its step at least says what it does.
        const left = writes.filter(w => !covered.has(w.src));
        const started = [...this.c.scripts.units.values()].filter(
            u => CALLED.has(u.kind) && !['label', 'proc', 'debugproc', 'command'].includes(u.kind),
        );
        const alone = left.length
            ? learn(this.ways(goal, stages, started)).filter(f => f.path.hits.some(h => left.some(w => w.src === h)))
            : [];
        found = [...found, ...alone];
        for (const f of alone) for (const h of f.path.hits) covered.add(h);
        for (const w of writes)
            if (!covered.has(w.src)) {
                const why = this.notRead.get(w.src)?.why ?? 'no path of any trigger the reader walks writes it';
                this.notRead.set(w.src, { what: 'write', src: w.src, text: w.text, why });
            }
        this.nameStages();
        const steps = this.build(found);
        this.raise(Object.values(steps));
        for (const s of Object.values(steps)) s.digest = digest(s);
        this.handed = this.handledBy(Object.values(steps));
        this.own = new Set(Object.values(steps).map(s => fileOf(s.src)));
        return { steps, notRead: this.unread() };
    }

    /**
     * The acts that set a flag of the quest's own that `asked` mentions and leave the stage as it is. `asked`: the
     * conditions of the steps and the journal, as text.
     */
    flagSteps(asked: string): Record<string, FlagStep> {
        const main = this.track.varp;
        const folder = [...this.c.ownVars].find(([, vars]) => vars.includes(main))?.[1] ?? [];
        const mine = folder.filter(v => v !== main && new RegExp(`%${v}\\b`).test(asked));
        const out: Record<string, FlagStep> = {};
        // A bit field's other bits are other flags: only the bits asked about count.
        const isAsked = (e: Expr) => {
            const bit = e.t === 'name' && /^(?:set|clear|toggle)bit$/.test(e.name) ? e.args?.[1] : undefined;
            return !bit || asked.includes(`, ${show(bit)})`);
        };
        for (const v of mine) {
            const found = this.aside(
                { hint: `%${v}`, set: name => name === `%${v}` },
                'flag',
                () => this.values,
            ).filter(f => f.path.stage === f.from && isAsked(f.path.hit!.args[0]!));
            for (const s of common(this.collect(found, true))) {
                const { to: _to, ...flag } = s;
                const id = `${v}/${target(s.act)}`;
                let key = id;
                for (let n = 2; key in out; n++) key = `${id}#${n}`;
                out[key] = { ...flag, digest: digest(flag) };
            }
        }
        return out;
    }

    /**
     * The objs some step gives and some step takes or needs held or worn: the quest's errand in all but the config's
     * folder (Rune Mysteries' air_talisman). Not stackables, which are coins and supplies.
     */
    private handledBy(steps: readonly Step[]): string[] {
        const used = new Set(steps.flatMap(s => [...Object.keys(s.does.takes ?? {}), ...itemsOf(s)]));
        return uniq(steps.flatMap(s => Object.keys(s.does.gives ?? {}))).filter(
            o => used.has(o) && !this.c.questObjs.has(o) && this.c.config('obj', o)?.stackable?.[0] !== 'yes',
        );
    }

    /**
     * Where the items wanted come from, and the quest items those ways need in turn; then the same for the objs the
     * steps hand about (handledBy). A group is read through before the next: what a trigger too much for the walker
     * leaves out depends on the order (tooMuch).
     */
    sources(...groups: Iterable<string>[]): Record<string, Source[]> {
        const out: Record<string, Source[]> = {};
        const todo = new Set<string>();
        const done = new Set<string>();
        const want = (items: Iterable<string>) => {
            for (const o of items) if (this.c.questObjs.has(o)) todo.add(o);
        };
        // A Set grown while it is walked is walked to its new end.
        const pending = function* () {
            for (const obj of todo) if (!done.has(obj) && done.add(obj)) yield obj;
        };
        const { handed } = this;
        const queue = function* () {
            for (const group of groups) {
                want(group);
                yield* pending();
            }
            for (const o of handed) todo.add(o);
            yield* pending();
        };
        for (const obj of queue()) {
            const is = (e: Expr | undefined) => e !== undefined && show(e) === obj;
            const gives = (name: string, a: readonly Expr[]) =>
                (name === 'inv_add' && show(a[0]!) === 'inv' && is(a[1])) ||
                (name === 'inv_setslot' && show(a[0]!) === 'inv' && is(a[2])) ||
                (/^obj_add(?:all)?$/.test(name) && is(a[1]));
            const merged = new Map<string, Source>();
            for (const w of this.aside({ hint: obj, call: gives }, 'source', () => this.values)) {
                const { args, at: then } = w.path.hit!;
                const ground = args.length > 0 && show(args[0]!) !== 'inv';
                const n = args[args.length === 3 || ground ? 2 : 3];
                const { takes } = effectsOf(w.path);
                const s: Source = {
                    from: [w.from],
                    act: actOf(this.c, w.unit, w.path),
                    ...sayOf(then),
                    needs: needsOf(this.c, then),
                    n: n?.t === 'num' ? n.n : null,
                    ...(takes ? { takes } : {}),
                    ...(ground ? { ground: args[0]!.t === 'coord' ? { at: args[0]!.tile } : {} } : {}),
                    src: w.path.hits.at(-1)!,
                };
                const { from: _f, ...rest } = s;
                const key = JSON.stringify(rest);
                const seen = merged.get(key);
                if (seen) seen.from = [...new Set([...seen.from, w.from])].sort((a, b) => a - b);
                else merged.set(key, s);
            }
            // The obj of no quest's own comes from all over (a goblin's drop): MAX_SOURCES must not lose the errand's way.
            // There a way that asks another quest's state or an empty slot is no plainer than one that asks neither.
            const errand = handed.includes(obj);
            const away = (s: Source) => (errand && !this.own.has(fileOf(s.src)) ? 1 : 0);
            const cost = (s: Source) => weight(s) + (errand ? extras(s.needs) : 0);
            const best = pick(
                [...merged.values()].sort((a, b) => away(a) - away(b) || cost(a) - cost(b) || cmp(a.src, b.src)),
            );
            if (best.length) out[obj] = best;
            for (const s of best) want(itemsOf(s));
        }
        return Object.fromEntries(Object.entries(out).sort(([a], [b]) => cmp(a, b)));
    }

    /**
     * `sources` for what its ways ask, ahead of the flags: it leaves the reader as it was, so that neither the flags
     * nor the final sources are read any differently for it.
     */
    scout(wanted: Iterable<string>): Record<string, Source[]> {
        const [notRead, tooMuch] = [[...this.notRead], new Set(this.tooMuch)];
        const out = this.sources(wanted);
        this.notRead.clear();
        for (const [k, n] of notRead) this.notRead.set(k, n);
        this.tooMuch.clear();
        for (const u of tooMuch) this.tooMuch.add(u);
        return out;
    }

    /** Every line that sets a var, outside debug scripts. */
    private writes(name: string): { src: string; text: string }[] {
        const out: { src: string; text: string }[] = [];
        for (const u of this.c.scripts.units.values()) {
            if (u.kind === 'debugproc' || !u.body.includes(name)) continue;
            if ('error' in u.script) {
                if (new RegExp(`${name}\\s*=[^;]*;`).test(u.body))
                    out.push({ src: `${u.file}:${u.line}`, text: u.header });
                continue;
            }
            for (const s of statements(u.script.body))
                // A flag bit beside the stage's is no write of the stage.
                if (
                    s.t === 'set' &&
                    s.name === name &&
                    !(this.track.bits && isBit(s.value) && !this.movesStage(s.value))
                )
                    out.push({ src: `${u.file}:${s.line}`, text: s.text });
        }
        return out;
    }

    private looped: Set<string> | null = null;
    /** The lines inside a `while` that set the stage or another var. */
    private get loops(): ReadonlySet<string> {
        if (this.looped) return this.looped;
        this.looped = new Set();
        for (const u of this.c.scripts.units.values()) {
            if ('error' in u.script || !u.body.includes('while')) continue;
            for (const s of statements(u.script.body))
                if (s.t === 'while') for (const x of statements(s.body)) this.looped.add(`${u.file}:${x.line}`);
        }
        return this.looped;
    }

    private movesStage(value: Expr): boolean {
        if (value.t !== 'name' || !value.args) return true;
        if (value.name === 'setbit_range_toint') return true;
        const b = value.args[1];
        const at = b?.t === 'name' && b.name.startsWith('^') ? constant(b.name, this.c.names) : b;
        const [lo, hi] = this.track.bits!;
        return !!at && at.t === 'num' && value.args.length === 2 && at.n >= lo && at.n <= hi;
    }

    private nameStages(): void {
        for (const v of [...this.values].sort((a, b) => a - b)) {
            const by = [...(this.nameOf.get(v) ?? [])].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
            let name = by.find(([n]) => !(n.slice(1) in this.stages))?.[0].slice(1) ?? `stage_${v}`;
            if (/^(?:true|false|null)$/.test(name)) name = `stage_${v}`;
            this.stages[name] = v;
        }
    }

    /** The walks' paths as steps, those another makes needless left out. `flags`: the stage need not move. */
    private collect(found: ReturnType<QuestReader['ways']>, flags = false): Step[] {
        const by = new Map<string, { step: Step; path: Path }[]>();
        for (const { unit, from, path } of found) {
            // A flag's step has no stage to reach.
            const to = flags ? -1 : path.stage;
            if (to === from || (!flags && !this.values.has(to))) continue;
            const act = actOf(this.c, unit, path);
            const does = effectsOf(path);
            const after = path.after.slice(0, path.afterNeeded);
            const step: Step = {
                from: [from],
                to,
                act,
                ...sayOf(path),
                ...(after.length ? { after } : {}),
                needs: needsOf(this.c, path),
                does,
                ...(this.loops.has(path.hits.at(-1)!) ? { repeats: true as const } : {}),
                ...(path.chance ? { chance: true as const } : {}),
                ...(path.hit!.later ? { later: true as const } : {}),
                src: path.hits.at(-1)!,
                trigger: `${unit.header} ${unit.file}:${unit.line}`,
                digest: '',
                confirmed: 0,
            };
            // Ways that differ only in what they assume or in the answers: those another makes needless are left out.
            const key = JSON.stringify([to, act, does, step.chance ?? false, from]);
            const group = by.get(key) ?? [];
            const mine = { step, path };
            if (group.some(g => worse(mine, g))) continue;
            by.set(key, [...group.filter(g => !worse(g, mine)), mine]);
        }
        // Either item can be used on the other: one of the two orders is enough.
        const uses = new Set<string>();
        for (const [k, group] of by) {
            const a = group[0]!.step.act;
            if (a.k !== 'use' || a.items?.length !== 1 || !('obj' in a.on)) continue;
            const tail = JSON.stringify([group[0]!.step.to, group[0]!.step.from, group[0]!.step.src]);
            if (uses.has(`${a.on.obj} ${a.items[0]} ${tail}`)) by.delete(k);
            uses.add(`${a.items[0]} ${a.on.obj} ${tail}`);
        }
        // The same way at several stages is one step.
        const merged = new Map<string, Step>();
        for (const { step } of [...by.values()].flat()) {
            // Two triggers with one act (a door's two leaves) are one step.
            const { from, trigger: _trigger, ...rest } = step;
            const key = JSON.stringify(rest);
            const seen = merged.get(key);
            if (seen) seen.from = [...new Set([...seen.from, ...from])].sort((a, b) => a - b);
            else merged.set(key, step);
        }
        return [...merged.values()];
    }

    private build(found: ReturnType<QuestReader['ways']>): Record<string, Step> {
        const sorted = common(this.collect(found)).sort(
            (a, b) =>
                a.to - b.to ||
                a.from[0]! - b.from[0]! ||
                cmp(target(a.act), target(b.act)) ||
                weight(a) - weight(b) ||
                cmp(JSON.stringify(a), JSON.stringify(b)),
        );
        const names = new Map(Object.entries(this.stages).map(([n, v]) => [v, n]));
        const out: Record<string, Step> = {};
        for (const s of sorted) {
            const id = `${names.get(s.to) ?? `stage_${s.to}`}/${target(s.act)}`;
            let key = id;
            for (let n = 2; key in out; n++) key = `${id}#${n}`;
            out[key] = s;
        }
        return out;
    }

    /** Says of each step's npc whether the world places it, and which acts add it. */
    private raise(steps: readonly Step[]): void {
        const wanted = new Map<string, Step[]>();
        for (const s of steps) {
            const npc = npcOf(s.act);
            if (npc) push(wanted, npc, s);
        }
        for (const [npc, of] of wanted) {
            const placed = npc.startsWith('_') || this.c.placed.has(npc);
            const adds = (name: string, args: readonly Expr[]) =>
                name === 'npc_add' && args[1] !== undefined && show(args[1]) === npc;
            const raises: Raise[] = [];
            const merged = new Map<string, Raise>();
            for (const w of this.aside({ hint: npc, call: adds }, 'spawn', () => this.values)) {
                const [at, , ticks] = w.path.hit!.args;
                const act = actOf(this.c, w.unit, w.path);
                // The npc's own scripts adding another of it (a respawn) bring nobody the first time.
                if (npcOf(act) === npc) continue;
                const r: Raise = {
                    from: [w.from],
                    act,
                    ...sayOf(w.path),
                    needs: needsOf(this.c, w.path.hit!.at),
                    ...(at?.t === 'coord' ? { at: at.tile } : {}),
                    ...(ticks?.t === 'num' ? { ticks: ticks.n } : {}),
                    src: w.path.hits.at(-1)!,
                };
                const key = JSON.stringify([r.act, r.say, r.needs, r.at, r.src]);
                const seen = merged.get(key);
                if (seen) seen.from = [...new Set([...seen.from, w.from])].sort((a, b) => a - b);
                else merged.set(key, r);
            }
            raises.push(...merged.values());
            for (const s of of) {
                const mine = raises.filter(r => r.from.some(f => s.from.includes(f)));
                s.npc = {
                    placed,
                    ...(mine.length
                        ? { raisedBy: mine.sort((a, b) => weight(a) - weight(b)).slice(0, MAX_RAISES) }
                        : {}),
                };
            }
        }
    }
}

/** Whether `a` asks for all that `b` does and no fewer answers. */
const worse = (a: { step: Step; path: Path }, b: { step: Step; path: Path }): boolean =>
    assumesNoMore(b.path, a.path) && b.step.say.length <= a.step.say.length;

/** A path's answers as a step lists them. */
function sayOf(p: Path): Pick<Step, 'say' | 'or'> {
    const or = p.say.flatMap((a, i) => (a.or.length ? [[i, [...a.or].sort(cmp)] as const] : []));
    return { say: p.say.map(a => a.text), ...(or.length ? { or: Object.fromEntries(or) } : {}) };
}

/** The most steps one act may have to one stage before they are told by what they have in common. */
const MAX_WAYS = 6;

/** Steps of one act to one stage, past MAX_WAYS of them, as one step with what all have in common. */
function common(steps: Step[]): Step[] {
    const by = new Map<string, Step[]>();
    for (const s of steps) push(by, JSON.stringify([s.to, s.act.k, target(s.act), s.src]), s);
    return [...by.values()].flatMap(group => {
        if (group.length <= MAX_WAYS) return group;
        const least = group.reduce((a, b) => (b.say.length < a.say.length ? b : a));
        const { npc: _n, ...first } = least;
        const needs = shared(group.map(s => s.needs)) as Needs;
        const does = shared(group.map(s => s.does)) as Effects;
        // What only some ways need or take is not in `shared`: say so, or the step reads as needing nothing.
        const held = differing(group.map(s => s.needs.held));
        if (held) needs.other = [...(needs.other ?? []), `held differs between the ways: ${held}`];
        const takes = differing(group.map(s => s.does.takes));
        if (takes) does.other = [...(does.other ?? []), `takes differs between the ways: ${takes}`];
        return [
            {
                ...first,
                from: [...new Set(group.flatMap(s => s.from))].sort((a, b) => a - b),
                needs,
                does,
                ways: group.length,
            },
        ];
    });
}

/** A bag as it compares, whatever its order. */
const bagKey = (b: Bag | undefined) => JSON.stringify(Object.entries(b ?? {}).sort(([x], [y]) => cmp(x, y)));

/** The objs of some bags that are not all alike; null when they are. */
function differing(bags: readonly (Bag | undefined)[]): string | null {
    if (new Set(bags.map(bagKey)).size < 2) return null;
    return uniq(bags.flatMap(b => Object.keys(b ?? {}))).join(', ');
}

/** What every one of some plain values has: a list's entries, an object's fields, a number's least. */
function shared(xs: readonly unknown[]): unknown {
    const [first, ...rest] = xs;
    if (Array.isArray(first)) {
        const others = rest.map(r => new Set(((r as unknown[] | undefined) ?? []).map(x => JSON.stringify(x))));
        const both = first.filter(x => others.every(o => o.has(JSON.stringify(x))));
        return both.length ? both : undefined;
    }
    if (typeof first === 'number')
        return rest.every(r => typeof r === 'number') ? Math.min(...(xs as number[])) : undefined;
    if (first === null || typeof first !== 'object') return rest.every(r => r === first) ? first : undefined;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(first)) {
        const all = xs.map(x => (x as Record<string, unknown> | undefined)?.[k]);
        if (all.some(a => a === undefined)) continue;
        const v = shared(all);
        if (v !== undefined && !(typeof v === 'object' && v !== null && !Object.keys(v).length)) out[k] = v;
    }
    return out;
}

/** The ways to add one npc a step lists at most, the plainest first. */
const MAX_RAISES = 4;

const weight = (s: { say: string[]; needs: Needs }) =>
    s.say.length + 3 * (s.needs.other?.length ?? 0) + Object.keys(s.needs.held ?? {}).length;

const fileOf = (src: string): string => src.slice(0, src.lastIndexOf(':'));

/** What `weight` does not count of a way's needs. */
const extras = (n: Needs) => 3 * (n.reqs?.length ?? 0) + (n.lacks?.held?.length ?? 0) + (n.lacks?.worn?.length ?? 0);

/** The ways to one item listed at most, the plainest first. */
const MAX_SOURCES = 5;

/**
 * MAX_SOURCES of the ways, plainest first as given: one of every act and line before a second of any, so that a
 * way of its own is not crowded out by the variants of a plainer one.
 */
function pick(ways: readonly Source[]): Source[] {
    const kinds = new Set<string>();
    const firsts = ways.filter(s => {
        const kind = JSON.stringify([s.act, s.src]);
        return !kinds.has(kind) && !!kinds.add(kind);
    });
    const taken = new Set([...firsts, ...ways.filter(s => !firsts.includes(s))].slice(0, MAX_SOURCES));
    return ways.filter(s => taken.has(s));
}

/** The items an act and its conditions name. */
export function itemsOf(s: { act: Act; needs: Needs }): string[] {
    const { act } = s;
    return [
        ...Object.keys(s.needs.held ?? {}),
        ...(s.needs.worn ?? []),
        ...(act.k === 'use' ? (act.items ?? []) : []),
        ...(act.k === 'item' || act.k === 'ground' ? [act.obj] : []),
        ...(act.k === 'use' && 'obj' in act.on ? [act.on.obj] : []),
    ];
}

export const digest = (s: Step | FlagStep): string => {
    const { digest: _d, confirmed: _c, ...rest } = s;
    return createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 10);
};

export const npcOf = (a: Act): string | null =>
    a.k === 'npc' || a.k === 'kill' ? a.npc : (a.k === 'use' || a.k === 'cast') && 'npc' in a.on ? a.on.npc : null;

/** What an act is done on, for its step's id. */
export function target(a: Act): string {
    switch (a.k) {
        case 'npc':
            return a.npc;
        case 'kill':
            return `kill_${a.npc}`;
        case 'loc':
            return a.loc;
        case 'item':
        case 'ground':
            return a.obj;
        case 'use':
        case 'cast':
            return `${a.k === 'use' ? 'use' : 'cast'}_on_${Object.values(a.on)[0] as string}`;
        case 'button':
            return a.component;
        case 'zone':
            return `zone_${a.zone}`;
        case 'event':
            return a.trigger.replace(/[[\]]/g, '').replace(',', '_');
    }
}

/** What a trigger's header pins of the run-time words. */
function bindsOf(u: Unit): ReadonlyMap<string, readonly Expr[]> {
    if (u.subject.startsWith('_') || !/^[a-z0-9_]+$/.test(u.subject)) return new Map();
    const type = /^(?:op|ap)npc|^ai_/.test(u.kind)
        ? 'npc_type'
        : /^(?:op|ap)loc/.test(u.kind)
          ? 'loc_type'
          : u.kind.startsWith('opobj')
            ? 'obj_type'
            : u.kind.startsWith('opheld')
              ? 'last_item'
              : null;
    return type ? new Map([[type, [word(u.subject)]]]) : new Map();
}

function actOf(c: Content, u: Unit, p: Path): Act {
    const { kind, subject } = u;
    const bound = (name: string) => p.binds.get(name)?.map(e => show(e));
    const one = (name: string) => (bound(name)?.length === 1 ? bound(name)![0]! : undefined);
    const m = kind.match(/^(?:op|ap)(npc|loc|obj|held)([1-5ut])$/);
    const locAt = (): { at?: Tile } => {
        const at = p.binds.get('loc_coord');
        return at?.length === 1 && at[0]!.t === 'coord' ? { at: at[0]!.tile } : {};
    };
    if (m) {
        const [, on, op] = m as unknown as [string, 'npc' | 'loc' | 'obj' | 'held', string];
        const type = { npc: 'npc_type', loc: 'loc_type', obj: 'obj_type', held: 'last_item' }[on];
        const name = one(type) ?? subject;
        if (op === 'u' || op === 't') {
            const what =
                on === 'npc'
                    ? { npc: name }
                    : on === 'loc'
                      ? { loc: name, ...locAt() }
                      : on === 'obj'
                        ? { ground: name }
                        : { obj: name };
            if (op === 't') {
                const [spell, thing] = subject.split(/,\s*/);
                return {
                    k: 'cast',
                    spell: spell!,
                    on:
                        on === 'npc'
                            ? { npc: thing ?? name }
                            : on === 'loc'
                              ? { loc: thing ?? name }
                              : on === 'obj'
                                ? { ground: thing ?? name }
                                : { obj: thing ?? name },
                };
            }
            const items = bound('last_useitem');
            return { k: 'use', ...(items ? { items } : {}), on: what };
        }
        const n = Number(op);
        const cfg = c.config(on === 'held' ? 'obj' : on, name);
        const text = cfg?.[`${on === 'held' ? 'iop' : 'op'}${n}`]?.[0];
        const opName = text ? { opName: text } : {};
        if (on === 'npc') return { k: 'npc', npc: name, op: n, ...opName };
        if (on === 'loc') return { k: 'loc', loc: name, op: n, ...opName, ...locAt() };
        return { k: on === 'held' ? 'item' : 'ground', obj: name, op: n, ...opName };
    }
    if (kind === 'ai_queue3') return { k: 'kill', npc: one('npc_type') ?? subject };
    if (kind === 'if_button') return { k: 'button', component: subject };
    if (/^(?:map)?zone(?:exit)?$/.test(kind))
        return { k: 'zone', zone: subject, way: kind.endsWith('exit') ? 'leave' : 'enter' };
    return { k: 'event', trigger: u.header };
}

function effectsOf(p: Path): Effects {
    const out: Effects = {};
    const add = (bag: 'gives' | 'takes', o: string, n: number) => {
        const b = (out[bag] ??= {});
        b[o] = (b[o] ?? 0) + n;
    };
    for (const e of p.effects) {
        if (e.k === 'give' && e.n === null) (out.other ??= []).push(`gives ${e.name}`);
        else if (e.k === 'give') add('gives', e.name, e.n!);
        else if (e.k === 'take') add('takes', e.name, e.n!);
        else if (e.k === 'drop') (out.drops ??= []).push({ obj: e.name, n: e.n, ...(e.at ? { at: e.at } : {}) });
        else if (e.k === 'spawn')
            (out.spawns ??= []).push({
                npc: e.name,
                ...(e.at ? { at: e.at } : {}),
                ...(e.n === null ? {} : { ticks: e.n }),
            });
        else if (e.k === 'land') {
            if (e.at) out.lands = e.at;
            else delete out.lands;
        } else if (e.k === 'xp') {
            if (e.n !== null) (out.xp ??= {})[e.name] = (out.xp[e.name] ?? 0) + e.n / 10;
        } else if (e.k === 'set') (out.sets ??= {})[e.name] = e.value!;
        else (out.other ??= []).push(e.name);
    }
    return out;
}

const uniq = (xs: string[]) => [...new Set(xs)].sort(cmp);

export function needsOf(c: Content, p: Path): Needs {
    const held: Record<string, number> = {};
    const worn: string[] = [];
    const lacks = { held: [] as string[], worn: [] as string[] };
    const reqs: string[] = [];
    const anyOf: string[][] = [];
    const other: string[] = [];
    let free = 0;
    for (const [key, { lo, hi }] of p.bounds) {
        const [kind, name] = key.split(':') as [string, string | undefined];
        const top = Number.isFinite(hi);
        if (kind === 'inv' || kind === 'worn') {
            if (lo > 0 && kind === 'inv') held[name!] = lo;
            if (lo > 0 && kind === 'worn') worn.push(name!);
            if (hi === 0) lacks[kind === 'inv' ? 'held' : 'worn'].push(name!);
            else if (top) other.push(`inv_total(${kind}, ${name}) <= ${hi}`);
        } else if (kind === 'invcat' || kind === 'worncat') {
            const where = kind === 'invcat' ? 'inv' : 'worn';
            if (lo > 0)
                reqs.push(
                    formatRequirement({ kind: 'category', category: name!, how: where === 'inv' ? 'held' : 'worn' }),
                );
            if (lo > 1) other.push(`inv_totalcat(${where}, ${name}) >= ${lo}`);
            if (hi === 0) lacks[where === 'inv' ? 'held' : 'worn'].push(`_${name}`);
            else if (top) other.push(`inv_totalcat(${where}, ${name}) <= ${hi}`);
        } else if (kind === 'stat') {
            if (lo > 1) reqs.push(formatRequirement({ kind: 'skill', skill: name!, level: lo }));
            if (top) other.push(`stat(${name}) <= ${hi}`);
        } else if (kind === 'free') {
            free = lo;
            if (top) other.push(`inv_freespace(inv) <= ${hi}`);
        } else if (key === '%qp') {
            if (lo > 0) reqs.push(formatRequirement({ kind: 'questpoints', n: lo }));
            if (top) other.push(`%qp <= ${hi}`);
        } else {
            const q = c.quests.find(x => (!x.bits || x.varbit ? key === `%${x.varbit ?? x.varp}` : false));
            if (q) {
                if (lo > 0)
                    reqs.push(
                        formatRequirement({ kind: 'quest', quest: q.id, ...(lo >= q.complete ? {} : { stage: lo }) }),
                    );
                if (top && hi < q.complete) other.push(`${key} <= ${hi}`);
            } else if (lo === hi) other.push(`${key} = ${lo}`);
            else {
                if (lo > 0) other.push(`${key} >= ${lo}`);
                if (top) other.push(`${key} <= ${hi}`);
            }
        }
    }
    for (const k of p.known.values()) {
        const { cond, holds } = k;
        // What the act's own npc, loc or item is not says nothing once the act names it.
        if (!holds && cond.t === 'bin' && cond.op === '=' && p.binds.has(show(cond.l))) continue;
        const [l, r] = cond.t === 'bin' && cond.op === '=' ? [cond.l, cond.r] : [cond, null];
        const checker = l.t === 'name' ? c.tools.get(l.name) : undefined;
        if (checker && r && show(r) === 'null' && !holds) {
            anyOf.push(uniq(checker.flatMap(x => [`category:${x}:held`, `category:${x}:worn`])));
            continue;
        }
        const loadout = l.t === 'name' ? Object.entries(c.loadoutProcs).find(([, x]) => x.call === l.name) : undefined;
        if (loadout && !l.text.includes(' ')) {
            const isTrue = r === null || show(r) === 'true' ? holds : !holds;
            if ((loadout[1].trueWhen === 'clear') === isTrue) {
                reqs.push(`loadout:${loadout[0]}`);
                continue;
            }
        }
        // `inv_getobj(worn, ^wearpos_hat) = ghostspeak_amulet`: worn.
        if (
            l.t === 'name' &&
            l.name === 'inv_getobj' &&
            l.args &&
            show(l.args[0]!) === 'worn' &&
            r &&
            holds &&
            show(r) !== 'null'
        ) {
            worn.push(show(r));
            continue;
        }
        if (l.t === 'name' && l.name === 'inv_itemspace' && l.args && show(l.args[0]!) === 'inv') {
            const isTrue = r === null || show(r) === 'true' ? holds : !holds;
            if (isTrue) {
                free = Math.max(free, 1);
                continue;
            }
        }
        // `~is_ready` and `x = true` read as `x = false` when they do not hold.
        if (!holds && (r === null || show(r) === 'true')) {
            other.push(`${show(l)} = false`);
            continue;
        }
        other.push(
            holds ? k.text : cond.t === 'bin' ? show({ ...cond, op: NOT[cond.op] ?? cond.op }) : `${k.text} is false`,
        );
    }
    return {
        ...(Object.keys(held).length
            ? { held: Object.fromEntries(Object.entries(held).sort(([a], [b]) => cmp(a, b))) }
            : {}),
        ...(worn.length ? { worn: uniq(worn) } : {}),
        ...(lacks.held.length || lacks.worn.length
            ? {
                  lacks: {
                      ...(lacks.held.length ? { held: uniq(lacks.held) } : {}),
                      ...(lacks.worn.length ? { worn: uniq(lacks.worn) } : {}),
                  },
              }
            : {}),
        ...(free ? { free } : {}),
        ...(reqs.length ? { reqs: uniq(reqs) } : {}),
        ...(anyOf.length ? { anyOf } : {}),
        ...(other.length ? { other: uniq(other) } : {}),
    };
}
const NOT: Readonly<Record<string, string>> = { '=': '!', '<': '>=', '>': '<=', '<=': '>', '>=': '<' };
