// A quest played on paper: a plan's phases chosen by its own conditions on the view the runner builds (test/view.ts), and
// what each changes in the game, told by the quest's scripts. A sweep takes every state a plain run comes through and
// plays on from it: restarted there, cut off in a fight there, dead there, or one item short.
// What the plan could have wrong with its author is read from server/content, not written here: names, options, where who and
// what stands (`misplaced`), and where a ladder or a portal comes out (`landing`).
import { readConfigs } from '../../../wiki/world/sources/configs';
import { readConstants } from '../../../wiki/world/sources/constants';
import { type MapPlacements, readAllMapSquares } from '../../../wiki/world/sources/maps';
import { coordTile } from '../../../wiki/world/sources/runescript';
import { blocks, readScripts } from '../../../wiki/world/sources/triggers';
import { prayerIndex } from '../../actions/prayer';
import { configId, configName, objInfo } from '../../lib/packs';
import type { PlanDef } from '../../lib/plan';
import { viewOf } from '../view';
import { world } from '../world';

export type Tile = readonly [x: number, z: number, level?: number];
export interface Paper<B> {
    at: Tile;
    /** What the server keeps for the player. */
    bits: B;
    /** Obj config names, one a slot; `name:n` for a stack. */
    pack: string[];
    worn: string[];
    /** Quest items of `pack`'s kind that lie in the bank; what the acts fetch else is there always. */
    bank: string[];
    /** What this run of the plan remembers. */
    run: {
        done: Record<string, number>;
        failed: Record<string, number>;
        /** Failures of a phase since it last ended done. */
        inARow: Record<string, number>;
        last: { phase: string; status: 'done' | 'failed' } | null;
        heard: { line: string; tick: number }[];
        journal: string | undefined;
        bankSeen?: boolean;
        tick: number;
    };
}
type Params = Record<string, unknown>;
export type Act<B> = (w: Paper<B>, params: Params) => void;
export interface Npc {
    /** Its config name; the name it shows is the content's. */
    npc: string;
    maxHp?: number;
    /** It fights the bot: no journal opens. */
    attacks?: boolean;
}
export interface PaperQuest<B> {
    plan: PlanDef;
    id: string;
    tab(b: B): 'none' | 'started' | 'done';
    journal(w: Paper<B>): string;
    /** By phase name; `-go` walks and the journal are played by the harness. */
    acts: Record<string, Act<B>>;
    npcs?(w: Paper<B>): Npc[];
    /** Beside the bot, as it shows them now. */
    locs?(w: Paper<B>): { name: string; options: string[] }[];
    dialogOpen?(w: Paper<B>): boolean;
    /** Something fights the bot: no journal opens, and only what may run under attack does. */
    attacked?(w: Paper<B>): boolean;
    /** What lies in the bank by display name, as the plan last saw it; undefined before a visit. */
    bank?(w: Paper<B>, item: string): number | undefined;
    body?(w: Paper<B>): { hp?: number; maxHp?: number; prayer?: number; praying?: string[] };
    /** Throws where the walk from `w.at` to `to` has no way. */
    way?(w: Paper<B>, to: Tile): void;
    /** What a log-out takes away: npcs, timers. */
    logOut?(w: Paper<B>): void;
    /** What a death does besides taking the pack and the way to Lumbridge. */
    died?(w: Paper<B>): void;
    levels?: Record<string, number>;
    /** The other quests that are done. */
    others?(w: Paper<B>): Record<string, 'started' | 'done'>;
}

const SLOTS = 28;
const LUMBRIDGE: Tile = [3222, 3218];
const newRun = (): Paper<never>['run'] => ({
    done: {},
    failed: {},
    inARow: {},
    last: null,
    heard: [],
    journal: undefined,
    tick: 1000,
});
export const start = <B>(at: Tile, bits: B, pack: string[], worn: string[]): Paper<B> => ({
    at,
    bits,
    pack,
    worn,
    bank: [],
    run: newRun(),
});

const nameOf = (entry: string) => entry.split(':')[0]!;
export const count = <B>(w: Paper<B>, item: string) =>
    w.pack.reduce((n, e) => n + (nameOf(e) === item ? Number(e.split(':')[1] ?? 1) : 0), 0);
export const has = <B>(w: Paper<B>, item: string) => count(w, item) > 0;
/** Pack and bank together (~obj_gettotal): of most quest items no second one is given. */
export const owns = <B>(w: Paper<B>, item: string) => has(w, item) || w.bank.includes(item);
export const need = <B>(w: Paper<B>, ...list: string[]) => {
    for (const i of list) if (!has(w, i)) throw new Error(`no ${i} held`);
};
export const take = <B>(w: Paper<B>, ...list: string[]) => {
    for (const i of list) {
        need(w, i);
        w.pack.splice(
            w.pack.findIndex(e => nameOf(e) === i),
            1,
        );
    }
};
export const pay = <B>(w: Paper<B>, coins: number) => {
    const left = count(w, 'coins') - coins;
    if (left < 0) throw new Error(`fewer than ${coins} coins`);
    take(w, 'coins');
    if (left) w.pack.push(`coins:${left}`);
};
export const gain = <B>(w: Paper<B>, ...list: string[]) => {
    if (w.pack.length + list.length > SLOTS) throw new Error(`no room for ${list.join(', ')}`);
    w.pack.push(...list);
};
export const swap = <B>(w: Paper<B>, from: string | string[], to: string | string[]) => {
    take(w, ...[from].flat());
    gain(w, ...[to].flat());
};
export const hear = <B>(w: Paper<B>, ...lines: string[]) => {
    w.run.heard.push(...lines.map(line => ({ line, tick: w.run.tick })));
};

const display = (entry: string) => objInfo(nameOf(entry))!.name;
/** A bank visit by its params: the bank has whatever is asked, under the config name `objs` gives a name or intent. */
export const bankBy =
    <B>(objs: (asked: string) => string[]): Act<B> =>
    (w, params) => {
        const { depositAllExcept: keep, withdraw = [] } = params as {
            depositAllExcept?: (string | { source: string })[];
            withdraw?: ({ item?: string; count?: number; upTo?: boolean; fillTo?: unknown } & Params)[];
        };
        if (keep) w.pack = w.pack.filter(e => keep.some(k => k === display(e)));
        w.run.bankSeen = true;
        for (const ask of withdraw) {
            const lying = w.bank.filter(e => display(e) === ask.item).slice(0, ask.count);
            if (lying.length) {
                gain(w, ...lying);
                w.bank = w.bank.filter(e => !lying.includes(e));
                continue;
            }
            const [obj, n = 1] = [objs(ask.item ?? JSON.stringify(ask))[0], ask.count];
            if (!obj && ask.upTo) continue;
            if (!obj) throw new Error(`the bank has no ${JSON.stringify(ask)}`);
            if (objInfo(obj)!.stackable) {
                const held = count(w, obj);
                if (held) take(w, obj);
                w.pack.push(`${obj}:${ask.fillTo ? Math.max(held, n) : held + n}`);
            } else for (let i = ask.fillTo ? count(w, obj) : 0; i < n && w.pack.length < SLOTS; i++) w.pack.push(obj);
        }
    };

const items = (names: readonly string[]) =>
    names.map((entry, slot) => {
        const info = objInfo(nameOf(entry));
        if (!info) throw new Error(`no obj ${entry}`);
        return {
            slot,
            id: configId('obj', nameOf(entry))!,
            name: info.name,
            count: Number(entry.split(':')[1] ?? 1),
            optionsWithIndex: [],
        };
    });

export function viewAt<B>(q: PaperQuest<B>, w: Paper<B>) {
    const [x, z, level = 0] = w.at;
    const { run } = w;
    const body = q.body?.(w) ?? {};
    const tab = q.tab(w.bits);
    let base = world()
        .tick(run.tick)
        .levels(q.levels ?? {}, 70)
        .quests({ ...q.others?.(w), ...(tab !== 'none' && { [q.id]: tab }) });
    base = base.player({ at: { x, z, level }, hp: body.hp ?? 70, maxHp: body.maxHp ?? 70 });
    for (const { npc, maxHp, attacks } of q.npcs?.(w) ?? []) {
        base = base.npc(shownName('npc', npc), x + 1, z, { id: configId('npc', npc), maxHp, attacking: attacks });
        if (attacks) base = base.player({ inCombat: true, lastDamageTick: run.tick });
    }
    for (const { name, options } of q.locs?.(w) ?? []) base = base.loc(name, x, z + 1, { options });
    if (q.attacked?.(w))
        base = base
            .npc('Attacker', x, z + 1, { attacking: true })
            .player({ at: { x, z, level }, inCombat: true, lastDamageTick: run.tick });
    if (q.dialogOpen?.(w)) base = base.dialog({ text: 'go on', options: [] });
    const state = base.build();
    state.inventory = items(w.pack) as typeof state.inventory;
    state.equipment = items(w.worn) as unknown as typeof state.equipment;
    state.recentDialogs = run.heard.map(({ line, tick }) => ({ text: [line], tick, interfaceId: -1 }));
    state.prayers = { ...state.prayers, prayerPoints: body.prayer ?? 70, prayerLevel: 70 };
    for (const name of body.praying ?? []) state.prayers.activePrayers[prayerIndex(name)!] = true;
    const view = viewOf(q.plan, state, {
        ran: run.done,
        failed: run.failed,
        last: run.last && { ...run.last, reason: '' },
        journal: run.journal,
        bank: run.bankSeen ? Object.fromEntries(w.bank.map(e => [display(e), 1])) : null,
    });
    return q.bank ? { ...view, bank: (item: unknown) => q.bank!(w, String(item)) } : view;
}

const MOST_PHASES = 400;
/** The same phase on the same world, this often, is a loop. */
const MOST_REPEATS = 4;
export interface Played<B> {
    /** Why it stopped short; undefined when the quest was done. */
    stuck?: string;
    path: string[];
    /** The world before each phase. */
    states: { phase: string; world: Paper<B> }[];
}
export function play<B>(q: PaperQuest<B>, from: Paper<B>): Played<B> {
    const w = structuredClone(from);
    const path: string[] = [];
    const states: Played<B>['states'] = [];
    const seen = new Map<string, number>();
    const end = (stuck?: string): Played<B> => ({ path, states, ...(stuck && { stuck }) });
    while (path.length < MOST_PHASES) {
        const v = viewAt(q, w);
        if (q.plan.until!(v)) return end();
        const { run } = w;
        // as the runner does before every phase, the first one included
        const lacks = q.plan.lacks?.(v) ?? [];
        if (lacks.length)
            return end(`plan needs ${lacks.join(', ')} at (${w.at.join(',')}) with ${JSON.stringify(w.bits)}`);
        const where = `at (${w.at.join(',')}) with ${JSON.stringify(w.bits)} holding ${w.pack.join(' ')}; last ${path.slice(-6).join(' ')}`;
        const optOf = (name: string) => q.plan.phases.find(p => p.name === name)!;
        // a failed phase that is not to be tried again at once sits one selection out
        const sits =
            run.last?.status === 'failed' &&
            (optOf(run.last.phase).onFail ?? q.plan.defaults?.onFail) === 'continue' &&
            run.last.phase;
        const phase = q.plan.phases.find(p => p.name !== sits && (!p.when || p.when(v)) && !p.until?.(v));
        if (!phase) return end(`no phase applies ${where}`);
        const { name } = phase;
        const key = JSON.stringify([name, w.at, w.bits, w.pack.toSorted(), w.worn, w.bank]);
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (seen.get(key)! > MOST_REPEATS) return end(`${name} again and again ${where}`);
        if (
            run.last?.phase === name &&
            run.last.status === 'done' &&
            phase.task?.observes !== true &&
            seen.get(key)! > 1
        )
            return end(`${name} done twice in a row without effect ${where}`);
        states.push({ phase: name, world: structuredClone(w) });
        path.push(name);
        const params = (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Params;
        const act: Act<B> | undefined =
            q.acts[name] ??
            (phase.task?.name === 'journal' ? x => void (x.run.journal = q.journal(x)) : undefined) ??
            (phase.task?.name === 'travel' ? (x, p) => walk(q, x, p.to as never) : undefined);
        if (!act) return end(`${name} has no act on paper`);
        try {
            const spot = (params.at ?? params.tile) as { x: number; z: number; level?: number } | undefined;
            if (spot && phase.task?.name !== 'travel') walk(q, w, spot);
            act(w, params);
            run.done[name] = (run.done[name] ?? 0) + 1;
            run.inARow[name] = 0;
            run.last = { phase: name, status: 'done' };
        } catch (e) {
            run.failed[name] = (run.failed[name] ?? 0) + 1;
            const n = (run.inARow[name] = (run.inARow[name] ?? 0) + 1);
            run.last = { phase: name, status: 'failed' };
            const onFail = phase.onFail ?? q.plan.defaults?.onFail ?? 'fail';
            const most = onFail === 'fail' ? 1 : (phase.maxFails ?? q.plan.defaults?.maxFails ?? 3);
            if (n >= most) return end(`${name}: ${(e as Error).message} ${where}`);
        }
        run.tick += 11;
    }
    return end(`${MOST_PHASES} phases and not done; last ${path.slice(-8).join(' ')}`);
}
function walk<B>(q: PaperQuest<B>, w: Paper<B>, to: { x: number; z: number; level?: number }) {
    const tile: Tile = [to.x, to.z, to.level ?? w.at[2] ?? 0];
    q.way?.(w, tile);
    w.at = tile;
}

// ---- the sweep ----

export const restarted = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next = { ...structuredClone(w), run: newRun() };
    q.logOut?.(next);
    return next;
};
/** The process killed (kill -9) and begun again at once: the client stayed in the game, and so did what fights the bot. */
export const killed = <B>(w: Paper<B>): Paper<B> => ({ ...structuredClone(w), run: newRun() });
export const dead = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next: Paper<B> = { ...restarted(q, w), at: LUMBRIDGE, pack: [], worn: [] };
    q.died?.(next);
    return next;
};
export const eachLost = <B>(q: PaperQuest<B>, w: Paper<B>, spared: RegExp): Paper<B>[] =>
    [...new Set(w.pack)]
        .filter(i => !spared.test(i))
        .map(i => {
            const next = restarted(q, w);
            next.pack.splice(next.pack.indexOf(i), 1);
            return next;
        });
const banking = <B>(q: PaperQuest<B>, w: Paper<B>, lying: string[]): Paper<B> => {
    const next = restarted(q, w);
    next.pack = next.pack.filter(i => !lying.includes(i));
    next.bank = lying;
    return next;
};
/** A leg put off here and its pack banked by the next: each quest item in the bank, and all of them. */
export const eachBanked = <B>(q: PaperQuest<B>, w: Paper<B>, quest: RegExp): Paper<B>[] => {
    const held = w.pack.filter(i => quest.test(i));
    return held.length ? [...held.map(i => banking(q, w, [i])), banking(q, w, held)] : [];
};
/** Plays on from what `of` makes of each state; why each that does not end the quest does not. */
export const stuckFrom = <B>(
    q: PaperQuest<B>,
    states: Played<B>['states'],
    of: (w: Paper<B>, phase: string) => Paper<B>[],
): string[] => {
    const tried = new Set<string>();
    return states.flatMap(s =>
        of(s.world, s.phase).flatMap(w => {
            const key = JSON.stringify({ ...w, run: 0 });
            if (tried.has(key)) return [];
            tried.add(key);
            const { stuck } = play(q, w);
            const lost = s.world.pack.filter(i => !w.pack.includes(i));
            return stuck ? [`before ${s.phase}${lost.length === 1 ? ` without ${lost[0]}` : ''}: ${stuck}`] : [];
        }),
    );
};

// ---- what the content says ----

let maps: MapPlacements | undefined;
const placements = () => (maps ??= readAllMapSquares());
type Kind = 'npc' | 'loc';
const read = new Map<Kind, ReturnType<typeof readConfigs>>();
const configs = (kind: Kind) => {
    let found = read.get(kind);
    if (!found) read.set(kind, (found = readConfigs(kind)));
    return found;
};
const shownName = (kind: Kind, config: string): string => {
    const name = configs(kind).get(config)?.name?.[0];
    if (!name) throw new Error(`no ${kind} ${config}`);
    return name;
};
let bodies: Map<string, string> | undefined;
const allScripts = () =>
    (bodies ??= new Map(readScripts().flatMap(([f, text]) => blocks(f, text).map(b => [b.header, b.body] as const))));
const scriptOf = (header: string): string => {
    const body = allScripts().get(header);
    if (body === undefined) throw new Error(`no script ${header}`);
    return body;
};
const constants = new Map<string, string>();
const constant = (name: string): string => {
    if (!constants.size) for (const [k, c] of readConstants()) constants.set(k.replace(/^\^/, ''), String(c.value));
    const value = constants.get(name);
    if (value === undefined) throw new Error(`no constant ^${name}`);
    return value.trim();
};
/** A coord as the scripts write it: a literal, a constant, or either (or where the player stands) moved by x, level and z. */
function placeOf(text: string, from: Tile): Tile {
    const moved = /^movecoord\((.+), (-?\d+), (-?\d+), (-?\d+)\)$/.exec(text);
    if (moved) {
        const [x, z, level = 0] = placeOf(moved[1]!, from);
        return [x + Number(moved[2]), z + Number(moved[4]), level + Number(moved[3])];
    }
    if (text === 'coord') return from;
    const { x, z, level } = coordTile(text.startsWith('^') ? constant(text.slice(1)) : text);
    return [x, z, level];
}
const PLACE = '((?:movecoord\\([^()]*\\))|\\^\\w+|\\d+(?:_\\d+){4})';
const MOVE = new RegExp(`(?:p_teleport|p_telejump|~climb_ladder)\\(${PLACE}`, 'g');
const WALKS_ON = new RegExp(`^[^\\n]*\\n\\s*p_delay\\(0\\);\\n\\s*p_walk\\(${PLACE}\\)`);
/** Where the script sends a player who stands on `from`: the `nth` move in it, and the walk that follows at once. */
export function landing(header: string, from: Tile = [0, 0], nth = 0): Tile {
    const body = scriptOf(header);
    const move = [...body.matchAll(MOVE)][nth];
    if (!move) throw new Error(`${header} moves nobody`);
    return placeOf(WALKS_ON.exec(body.slice(move.index))?.[1] ?? move[1]!, from);
}
const scripts = new Map<string, string>();
/** The script of an option (its first) of the loc that stands on a tile. */
export function locScript([x, z, level = 0]: Tile, op = 1): string {
    const key = `${x},${z},${level},${op}`;
    let found = scripts.get(key);
    if (found) return found;
    const names = placements()
        .locs.filter(l => l.tile.x === x && l.tile.z === z && l.tile.level === level)
        .map(l => `[oploc${op},${configName('loc', l.id)}]`);
    found = names.find(n => allScripts().has(n));
    if (!found) throw new Error(`no loc with a script at ${key}: ${names.join(' ')}`);
    scripts.set(key, found);
    return found;
}

interface Target {
    kind: Kind;
    name: string;
    option?: string;
    at?: { x: number; z: number; level?: number; tolerance?: number };
    tile?: { x: number; z: number; level?: number };
}
/** How far from where the plan talks to somebody he may be put on the map: he walks about. */
const WANDERS = 8;
function targetOf({ params }: PlanDef['phases'][number]): Target | undefined {
    if (typeof params !== 'object' || params === null) return undefined;
    const p = params as Params & Omit<Target, 'kind'>;
    if (typeof p.npc === 'string') return { ...p, kind: 'npc', name: p.npc, option: p.option ?? '^Talk-to$' };
    if ((p.target === 'npc' || p.target === 'loc') && typeof p.name === 'string') return { ...p, kind: p.target };
    if (typeof p.target === 'string' && 'skill' in p) return { kind: 'npc', name: `^${p.target}$`, option: '^Attack$' };
    return undefined;
}
/**
 * What the plan names that the content does not have: a name no config bears, an option none of that name offers, one that
 * stands nowhere near. Who a script brings (`spawned`, by name) is on no map.
 */
export function misplaced(plan: PlanDef, spawned: RegExp): string[] {
    return plan.phases.flatMap(phase => {
        const t = targetOf(phase);
        if (!t) return [];
        const [name, option] = [new RegExp(t.name, 'i'), new RegExp(t.option ?? '', 'i')];
        const named = [...configs(t.kind)].filter(([, c]) => name.test(c.name?.[0] ?? ''));
        const what = `${phase.name}: ${t.kind} ${t.name}`;
        if (!named.length) return [`${what} is no name`];
        if (t.option && !named.some(([, c]) => [1, 2, 3, 4, 5].some(i => option.test(c[`op${i}`]?.[0] ?? '\0'))))
            return [`${what} offers no ${t.option}`];
        const spot = t.tile ?? t.at;
        if (!spot || named.some(([, c]) => spawned.test(c.name![0]!))) return [];
        const reach = t.tile ? 0 : (t.at?.tolerance ?? 0) + (t.kind === 'npc' ? WANDERS : 3);
        const ids = new Set(named.map(([c]) => configId(t.kind, c)));
        const near = placements()[t.kind === 'npc' ? 'npcs' : 'locs'].some(
            m =>
                ids.has(m.id) &&
                m.tile.level === (spot.level ?? 0) &&
                Math.max(Math.abs(m.tile.x - spot.x), Math.abs(m.tile.z - spot.z)) <= reach,
        );
        return near ? [] : [`${what} is not at ${spot.x},${spot.z},${spot.level ?? 0}`];
    });
}
