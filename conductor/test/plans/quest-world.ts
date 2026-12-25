// A quest played on paper: a plan's phases chosen as it would choose them, and what each changes in the game, told by the
// quest's scripts. For sweeps over every state a run comes through: restarted there, dead there, or an item short.
import { objInfo } from '../../lib/packs';
import { locName, locs, optionsOf, placed } from '../../rehearse/data';
import type { PlanDef, PlanView } from '../../lib/plan';
import { type QuestCase, questView, type Spot } from './quest-next';

/** What the server knows, and what the run remembers of itself. */
export interface PaperWorld {
    at: Spot;
    stage: number;
    /** Bits of the quest beside its stage. */
    bits: Set<string>;
    pack: string[];
    worn: string[];
    /** Skill levels other than 60. */
    levels?: Record<string, number>;
    run: {
        done: string[];
        tried: string[];
        heard: string[];
        last: string | undefined;
        /** The last one failed, and how often each has in a row. */
        lastFailed: boolean;
        fails: Record<string, number>;
        read: { stage: number; also: string[]; age: number } | null;
        tick: number;
        /** Something hits the bot, until a phase other than a read has run. */
        attacked: boolean;
    };
}
export type Act = (w: PaperWorld, params: Record<string, unknown>) => void;
export interface PaperQuest {
    plan: PlanDef;
    id: string;
    complete: number;
    acts: Record<string, Act>;
    /** The journal's lines beside its stage's own. */
    also(w: PaperWorld): string[];
    npcs?(w: PaperWorld): string[];
    /** Locs a script puts there, by name: no map has them. */
    made?: readonly string[];
}

const LUMBRIDGE: Spot = [3222, 3218];
const SLOTS = 28;
const FISH = 'swordfish';
export const newRun = (): PaperWorld['run'] => ({
    done: [],
    tried: [],
    heard: [],
    last: undefined,
    lastFailed: false,
    fails: {},
    read: null,
    tick: 100,
    attacked: false,
});
export const copy = (w: PaperWorld): PaperWorld => structuredClone(w);
export const restarted = (w: PaperWorld): PaperWorld => ({ ...copy(w), run: newRun() });
export const attacked = (w: PaperWorld): PaperWorld => {
    const next = restarted(w);
    next.run.attacked = true;
    return next;
};
export const dead = (w: PaperWorld): PaperWorld => ({ ...restarted(w), at: LUMBRIDGE, pack: [], worn: [] });
const without = (w: PaperWorld, item: string): PaperWorld => {
    const next = restarted(w);
    next.pack.splice(next.pack.indexOf(item), 1);
    return next;
};

// ---- what acts are made of ----

const nameOf = (entry: string) => entry.split(':')[0]!;
export const has = (w: PaperWorld, item: string) => w.pack.some(e => nameOf(e) === item);
/** Takes `n` off a stack. */
export const spend = (w: PaperWorld, item: string, n: number) => {
    const i = w.pack.findIndex(e => nameOf(e) === item);
    const left = i < 0 ? -1 : Number(w.pack[i]!.split(':')[1] ?? 1) - n;
    if (left < 0) throw new Error(`fewer than ${n} ${item} held`);
    w.pack.splice(i, 1, ...(left ? [`${item}:${left}`] : []));
};
export const need = (w: PaperWorld, ...items: string[]) => {
    for (const i of items) if (!has(w, i)) throw new Error(`no ${i} held`);
};
export const take = (w: PaperWorld, ...items: string[]) => {
    need(w, ...items);
    for (const i of items)
        w.pack.splice(
            w.pack.findIndex(e => nameOf(e) === i),
            1,
        );
};
export const gain = (w: PaperWorld, ...items: string[]) => {
    // the runner eats for room (lib/plan/room.ts)
    while (w.pack.length + items.length > SLOTS && has(w, FISH)) take(w, FISH);
    w.pack.push(...items);
    if (w.pack.length > SLOTS) throw new Error(`no room for ${items.join(', ')}`);
};
/** A script's gift (`inv_add`): what finds no slot falls to the floor, and nothing here picks it up again. */
export const give = (w: PaperWorld, ...items: string[]) => {
    for (const i of items) if (w.pack.length < SLOTS) w.pack.push(i);
};
/** The same from a script that looks for a slot first. */
export const giveIfRoom = (w: PaperWorld, item: string) => {
    if (w.pack.length >= SLOTS) throw new Error(`no slot for ${item}`);
    w.pack.push(item);
};
/** Every slot left taken by food. */
export const filled = (w: PaperWorld): PaperWorld => {
    const next = copy(w);
    while (next.pack.length < SLOTS) next.pack.push(FISH);
    return next;
};
/** The `items` task's `drop`: each entry's `count` slots of what its pattern names, which must be held. */
export const dropped: Act = (w, params) => {
    for (const { item, count = 1 } of (params as { drop: { item: string; count?: number }[] }).drop)
        for (let n = 0; n < count; n++) {
            const i = w.pack.findIndex(e => new RegExp(item, 'i').test(objInfo(nameOf(e))!.name));
            if (i < 0) throw new Error(`no ${item} to drop`);
            w.pack.splice(i, 1);
        }
};
/** A bank stop's `depositAllExcept`. */
export const bankBut: Act = (w, params) => {
    const { depositAllExcept: keep } = params as { depositAllExcept: string[] };
    w.pack = w.pack.filter(entry => keep.includes(objInfo(nameOf(entry))!.name));
};
/** The bank has enough of everything: `kit` up to the entries given, then food into `food` slots at the most. */
export const fetch = (w: PaperWorld, kit: string[], food: number) => {
    for (const entry of kit) {
        const name = nameOf(entry);
        const want = kit.filter(e => nameOf(e) === name).length;
        if (entry.includes(':')) w.pack = w.pack.filter(e => nameOf(e) !== name);
        if (w.pack.filter(e => nameOf(e) === name).length < want && w.pack.length < SLOTS) w.pack.push(entry);
    }
    while (w.pack.filter(e => e === FISH).length < food && w.pack.length < SLOTS) w.pack.push(FISH);
};
export const atStage = (w: PaperWorld, ...stages: number[]) => {
    if (!stages.includes(w.stage)) throw new Error(`at stage ${w.stage}, not ${stages.join(' or ')}`);
};

// ---- a click ----

/** How far from a phase's spot, or from the bot when it has none, a loc may stand: as far as the client looks (StateCollector.ts). */
const SIGHT = 15;
interface Click {
    target?: string;
    name?: string;
    option?: string;
    tile?: { x: number; z: number; level?: number };
    at?: { x: number; z: number; level?: number };
}
/** What was found before: a sweep asks the same few hundred clicks over and over. */
const clicks: Record<string, boolean> = {};
/**
 * The loc a phase clicks is on the game's maps, by that name, with that option, on that tile, and near enough. `made`: names a
 * script puts there.
 */
export function clickable(w: PaperWorld, params: Click, made: readonly string[] = []): void {
    const { target, name, option, tile, at } = params;
    if (target !== 'loc' || !name) return;
    const [x, z, level = 0] = w.at;
    const from = at ? { x: at.x, z: at.z, level: at.level ?? 0 } : { x, z, level };
    const [isName, isOption] = [new RegExp(name, 'i'), option === undefined ? undefined : new RegExp(option, 'i')];
    if (made.some(m => isName.test(m))) return;
    const key = JSON.stringify([from, name, option, tile]);
    const found = (clicks[key] ??= placed('locs', from, SIGHT).some(
        l =>
            isName.test(locName(l.name)) &&
            (!isOption || optionsOf(locs.get(l.name)).some(o => isOption.test(o.text))) &&
            (!tile || (l.at.x === tile.x && l.at.z === tile.z)),
    ));
    if (!found)
        throw new Error(`no loc ${name}${option ? ` with ${option}` : ''}${tile ? ` at (${tile.x},${tile.z})` : ''}`);
}

// ---- a run ----

const MOST_PHASES = 260;
/** The same phase on the same world, this often, is a loop. */
const MOST_REPEATS = 5;

export interface Played {
    /** Why it stopped short; undefined when the quest was done. */
    stuck?: string;
    path: string[];
}
/** Plays from `start` to the quest's end; `each` sees every state a phase is chosen in. */
export function play(q: PaperQuest, start: PaperWorld, each?: (w: PaperWorld, phase: string) => void): Played {
    const viewOf = questView(q.id, q.complete);
    const w = copy(start);
    const path: string[] = [];
    const seen = new Map<string, number>();
    while (path.length < MOST_PHASES) {
        if (w.stage >= q.complete) return { path };
        const { run } = w;
        const c: QuestCase = {
            at: w.at,
            stage: w.stage,
            also: q.also(w),
            pack: w.pack,
            worn: w.worn,
            ...(w.levels && { levels: w.levels }),
            done: run.done,
            tried: run.tried,
            heard: run.heard,
            tick: run.tick,
            attacked: run.attacked,
            read: run.read,
            npcs: q.npcs?.(w) ?? [],
            lastFailed: run.lastFailed,
            ...(run.last && { last: run.last }),
        };
        const view: PlanView = viewOf(c);
        const chosen = q.plan.phases.find(p => !p.until?.(view) && (p.when?.(view) ?? true));
        const where = `at (${w.at.join(',')}) stage ${w.stage} holding ${[...new Set(w.pack.map(nameOf))].join(' ')}`;
        const name = chosen?.name;
        if (!chosen || !name) return { path, stuck: `no phase applies ${where}` };
        const key = JSON.stringify([name, w.at, w.stage, [...w.bits], w.pack.toSorted(), w.worn]);
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (seen.get(key)! > MOST_REPEATS) return { path, stuck: `${name} again and again ${where}` };
        each?.(w, name);
        path.push(name);
        run.tried.push(name);
        run.last = name;
        if (run.read) run.read.age++;
        const params = typeof chosen.params === 'function' ? chosen.params(view) : chosen.params;
        const act = q.acts[name];
        if (!act) return { path, stuck: `${name} has no act on paper` };
        const blind = view.questStarted(q.id) && view.journalText(q.id) === undefined;
        if (blind && !name.startsWith('journal-')) return { path, stuck: `${name} by a guessed stage ${where}` };
        if (chosen.task.name !== 'journal') run.attacked = false;
        else if (run.attacked && !(params as { inFight?: boolean }).inFight)
            return { path, stuck: `${name} is refused under attack ${where}` };
        try {
            if (chosen.task.name === 'interact') clickable(w, params as Click, q.made);
            // the runner frees a slot for what a phase obtains (lib/plan/room.ts, needsSlot)
            const { use } = params as { use?: unknown };
            const wants = chosen.obtains?.some(o => typeof o === 'string' && view.inv(o) === 0);
            if (wants && use === undefined && w.pack.length >= SLOTS && has(w, FISH)) take(w, FISH);
            act(w, params as Record<string, unknown>);
            run.done.push(name);
            run.lastFailed = false;
            run.fails[name] = 0;
        } catch (e) {
            run.lastFailed = true;
            const fails = (run.fails[name] = (run.fails[name] ?? 0) + 1);
            const onFail = chosen.onFail ?? q.plan.defaults?.onFail ?? 'fail';
            const most = onFail === 'fail' ? 1 : (chosen.maxFails ?? q.plan.defaults?.maxFails ?? Infinity);
            if (fails >= most) return { path, stuck: `${name}: ${(e as Error).message} ${where}` };
        }
        run.tick += 5;
    }
    return { path, stuck: `${MOST_PHASES} phases and not done` };
}

export interface State {
    /** The phase chosen there in the plain run. */
    phase: string;
    world: PaperWorld;
}
/** The plain run from `start`, and every state it comes through. */
export function plainRun(q: PaperQuest, start: PaperWorld): Played & { states: State[] } {
    const states: State[] = [];
    return { ...play(q, start, (w, phase) => states.push({ phase, world: copy(w) })), states };
}
/** Plays on from what `of` makes of each state; why each that does not end the quest does not. */
export const stuckFrom = (q: PaperQuest, states: readonly State[], of: (w: PaperWorld) => PaperWorld[]): string[] =>
    states.flatMap(s =>
        of(s.world).flatMap(w => {
            const { stuck } = play(q, w);
            return stuck ? [`before ${s.phase}: ${stuck}`] : [];
        }),
    );
/** Each kind of item that matches `items` lost, in the first and the last state it is held in: just won, and about to be used. */
export const stuckLosing = (q: PaperQuest, states: readonly State[], items: RegExp): string[] =>
    [...new Set(states.flatMap(s => s.world.pack.filter(i => items.test(i))))].flatMap(item => {
        const held = states.filter(s => s.world.pack.includes(item));
        return stuckFrom(q, [...new Set([held[0]!, held.at(-1)!])], w => [without(w, item)]);
    });
export const lacking = (w: PaperWorld, ...bits: string[]): PaperWorld => {
    const next = copy(w);
    for (const b of bits) next.bits.delete(b);
    return next;
};
