// A quest played on paper: a plan's phases chosen by its own conditions on the view the runner builds (test/view.ts), and
// what each changes in the game, told by the quest's scripts. A sweep takes every state a plain run comes through and
// plays on from it: restarted there, cut off in a fight there, dead there, or one item short.
// What the plan could have wrong with its author is read from server/content, not written here: names, options, where who and
// what stands (`misplaced`; paper-content.ts by the states of a run), and where a ladder or a portal comes out (`landing`).
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { MAPS } from '../../../wiki/world/paths';
import { readConfigs } from '../../../wiki/world/sources/configs';
import { readConstants } from '../../../wiki/world/sources/constants';
import { type MapPlacements, parseMapSquare } from '../../../wiki/world/sources/maps';
import { coordTile } from '../../../wiki/world/sources/runescript';
import { blocks, readScripts } from '../../../wiki/world/sources/triggers';
import { prayerIndex } from '../../actions/prayer';
import { PREFLIGHT_REASON } from '../../lib/engine/end';
import { foodHeal, FOODS } from '../../lib/food';
import { type Intent, isIntent, type ItemSpec, pattern, toKeep } from '../../lib/intents';
import { configId, configName, objInfo } from '../../lib/packs';
import type { NamedParams, PlanDef } from '../../lib/plan';
import { isInWilderness } from '../../lib/wilderness';
import itemsTask from '../../tasks/items';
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
    /** Something hits the bot: no journal opens and no plain walk starts until it is `MOVED_OFF` tiles or a floor away. */
    attacked?: Tile;
    /** The prayers that are on, by name. */
    praying?: string[];
    /** What this run of the plan remembers. */
    run: {
        done: Record<string, number>;
        failed: Record<string, number>;
        /** Failures of a phase since it last ended done. */
        inARow: Record<string, number>;
        last: { phase: string; status: 'done' | 'failed'; reason?: string; code?: string } | null;
        heard: { line: string; tick: number }[];
        journal: string | undefined;
        tick: number;
        /** What the bank has shown that it holds without end; read once a visit has seen it. */
        stock: Record<string, number>;
        bankSeen?: boolean;
    };
    /** What lies in the bank besides what it has without end: what was put there. */
    bank: string[];
    /** The one kind of food the bank has, without end. Undefined: the one asked for by name, a Lobster where any will do. */
    larder?: string;
    /** How many of it there are, where the bank has an end. */
    left?: number;
    /** The Prayer points; 70 without. */
    points?: number;
    /** A phase its task refuses before it begins, and why. */
    refuses?: readonly [phase: string, why: string];
}
type Params = Record<string, unknown>;
export type Act<B> = (w: Paper<B>, params: Params) => void;
export interface Npc {
    /** Its config name; the name it shows is the content's. */
    npc: string;
    maxHp?: number;
    /** Where it stands; beside the bot without it. */
    at?: Tile;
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
    /** What stands in view that the plan reads: a gate, by the option it shows. Beside the bot where no tile is given. */
    locs?(w: Paper<B>): { name: string; at?: Tile; options: string[] }[];
    dialogOpen?(w: Paper<B>): boolean;
    /** Dialog lines the client still has: it keeps 40 pages, of which a talk on paper is one or two. */
    remembers?: number;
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
/** An NPC lets go of who is this far from where it attacked. */
const MOVED_OFF = 12;
const LUMBRIDGE: Tile = [3222, 3218];
const newRun = (): Paper<never>['run'] => ({
    done: {},
    failed: {},
    inARow: {},
    last: null,
    heard: [],
    stock: {},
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
/** An item a script hands over without looking for room: with a full pack the talk goes on and nothing is given. */
export const hand = <B>(w: Paper<B>, ...list: string[]) => {
    for (const i of list)
        if (w.pack.length < SLOTS || (objInfo(nameOf(i))!.stackable && has(w, nameOf(i)))) w.pack.push(i);
};
export const swap = <B>(w: Paper<B>, from: string | string[], to: string | string[]) => {
    take(w, ...[from].flat());
    gain(w, ...[to].flat());
};
export const hear = <B>(w: Paper<B>, ...lines: string[]) => {
    w.run.heard.push(...lines.map(line => ({ line, tick: w.run.tick })));
};

/** Pack and bank together (~obj_gettotal): of most quest items no second one is given. */
export const owns = <B>(w: Paper<B>, item: string) => has(w, item) || w.bank.some(e => nameOf(e) === item);

export const display = (entry: string) => objInfo(nameOf(entry))!.name;
/** The first food of the pack: what a script's or a plan's "any food" takes. */
export const foodIn = <B>(w: Paper<B>): string => {
    const found = w.pack.find(e => FOODS.includes(display(e)));
    if (!found) throw new Error('no food held');
    return found;
};
/** A bank visit by its params: the bank has whatever is asked, under the config name `objs` gives a name or intent. */
export const bankBy =
    <B>(objs: (asked: string) => string[]): Act<B> =>
    (w, params) => {
        const { depositAllExcept: keep, withdraw = [] } = params as {
            depositAllExcept?: (string | Intent)[];
            withdraw?: ({ item?: string; count?: number; upTo?: boolean; fillTo?: unknown } & Params)[];
        };
        // of an intent the best kind held stays, however many there are of it
        const stock = {
            level: () => 99,
            questDone: () => true,
            worn: (n: string) => w.worn.filter(e => display(e) === n).length,
            held: (n: string) => [...w.worn, ...w.pack].filter(e => display(e) === n).length,
            bank: () => 0,
        };
        const names = keep?.map(k => (isIntent(k) ? toKeep(k, stock) : k));
        const stays = (e: string) => !names || names.some(k => k === display(e));
        for (const e of w.pack.filter(i => !stays(i)))
            if (w.left !== undefined && e === w.larder) w.left++;
            else w.bank.push(e);
        w.pack = w.pack.filter(stays);
        for (const ask of withdraw) {
            const { fill } = ask as { fill?: { best?: string; where?: { heals?: { min?: number } } } };
            const feeds = (name: string) =>
                fill ? fill.best === 'food' && foodHeal(name) >= (fill.where?.heals?.min ?? 1) : name === ask.item;
            const larder = w.larder ?? (fill?.best === 'food' ? 'lobster' : undefined);
            if (larder) w.run.stock[display(larder)] = w.left ?? 100;
            if (larder && (fill?.best === 'food' || foodHeal(ask.item ?? '') > 0)) {
                const held = () => w.pack.filter(e => feeds(display(e))).length;
                const most = ask.fillTo || fill ? (ask.count ?? 1) : held() + (ask.count ?? 1);
                if (feeds(display(larder)))
                    while (held() < most && w.pack.length < SLOTS && w.left !== 0) {
                        w.pack.push(larder);
                        if (w.left !== undefined) w.run.stock[display(larder)] = --w.left;
                    }
                const another = () => w.bank.findIndex(e => feeds(display(e)));
                if (fill)
                    while (held() < most && w.pack.length < SLOTS && another() >= 0)
                        w.pack.push(...w.bank.splice(another(), 1));
                if (held() >= most || w.pack.length === SLOTS || fill || !w.bank.some(e => feeds(display(e)))) {
                    if (!fill && !ask.upTo && held() === 0) throw new Error(`the bank has no ${ask.item}`);
                    continue;
                }
            }
            // what an earlier visit left there comes first: it is what it is, whatever shares its name
            const { ids } = ask as { ids?: number[] };
            const lies = () =>
                w.bank.findIndex(e => display(e) === ask.item && (!ids || ids.includes(configId('obj', nameOf(e))!)));
            if (lies() >= 0 && !objInfo(nameOf(w.bank[lies()]!))!.stackable) {
                const total = (ask.fillTo as { items: string[] } | undefined)?.items ?? [ask.item];
                const holds = () => w.pack.filter(e => total.includes(display(e))).length;
                for (let left = ask.count ?? 1; left > 0 && lies() >= 0 && w.pack.length < SLOTS; left--)
                    if (!ask.fillTo || holds() < (ask.count ?? 1)) w.pack.push(...w.bank.splice(lies(), 1));
                if (!ask.fillTo) continue;
            }
            const [obj, n = 1] = [objs(ask.item ?? JSON.stringify(ask))[0], ask.count];
            if (!obj && ask.upTo) continue;
            if (!obj) throw new Error(`the bank has no ${JSON.stringify(ask)}`);
            if (ask.item) w.run.stock[ask.item] = 100;
            if (objInfo(obj)!.stackable) {
                const held = count(w, obj);
                if (held) take(w, obj);
                w.pack.push(`${obj}:${ask.fillTo ? Math.max(held, n) : held + n}`);
            } else for (let i = ask.fillTo ? count(w, obj) : 0; i < n && w.pack.length < SLOTS; i++) w.pack.push(obj);
        }
        // the client reads the whole bank, asked for or not
        w.run.stock[display(w.larder ?? 'lobster')] = w.left ?? 100;
        w.run.bankSeen = true;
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

/** What a client keeps: dialog pages (dialog-transcript.ts) and game messages (StateCollector.ts). */
const DIALOG_HISTORY_MAX = 40;
const GAME_MESSAGES_MAX = 50;

export function viewAt<B>(q: PaperQuest<B>, w: Paper<B>) {
    const [x, z, level = 0] = w.at;
    const { run } = w;
    const body = q.body?.(w) ?? {};
    const tab = q.tab(w.bits);
    let base = world()
        .tick(run.tick)
        .levels(q.levels ?? {}, 70)
        .quests({ ...q.others?.(w), ...(tab !== 'none' && { [q.id]: tab }) });
    base = base.player({
        at: { x, z, level },
        hp: body.hp ?? 70,
        maxHp: body.maxHp ?? 70,
        ...(w.attacked && { inCombat: true, lastDamageTick: run.tick - 1 }),
    });
    if (w.attacked) base = base.npc('Attacker', x, z + 1, { attacking: true });
    for (const { npc, maxHp, at, attacks } of q.npcs?.(w) ?? []) {
        base = base.npc(shownName('npc', npc), at?.[0] ?? x + 1, at?.[1] ?? z, {
            id: configId('npc', npc),
            maxHp,
            attacking: attacks,
        });
        if (attacks) base = base.player({ inCombat: true, lastDamageTick: run.tick });
    }
    for (const { name, at, options } of q.locs?.(w) ?? [])
        base = base.loc(name, at?.[0] ?? x, at?.[1] ?? z + 1, { options });
    if (q.attacked?.(w))
        base = base
            .npc('Attacker', x, z + 1, { attacking: true })
            .player({ at: { x, z, level }, inCombat: true, lastDamageTick: run.tick });
    if (q.dialogOpen?.(w)) base = base.dialog({ text: 'go on', options: [] });
    const state = base.build();
    state.inventory = items(w.pack) as typeof state.inventory;
    state.equipment = items(w.worn) as unknown as typeof state.equipment;
    state.recentDialogs = run.heard
        .slice(-(q.remembers ?? DIALOG_HISTORY_MAX))
        .map(({ line, tick }) => ({ text: [line], tick, interfaceId: -1 }));
    state.gameMessages = run.heard.slice(-GAME_MESSAGES_MAX).map(({ line, tick }) => ({
        type: 0,
        text: line,
        sender: '',
        tick,
        fromSelf: false,
    }));
    state.prayers = { ...state.prayers, prayerPoints: body.prayer ?? w.points ?? 70, prayerLevel: 70 };
    state.prayers.activePrayers = state.prayers.activePrayers.slice();
    for (const p of [...(w.praying ?? []), ...(body.praying ?? [])])
        state.prayers.activePrayers[prayerIndex(p)!] = true;
    const view = viewOf(q.plan, state, {
        ran: run.done,
        failed: run.failed,
        last: run.last && { reason: '', ...run.last },
        journal: run.journal,
        bank: run.bankSeen ? tallied(w.bank, { ...run.stock }) : null,
    });
    if (!q.bank) return view;
    // a pattern or an intent counts each kind there that serves it, as the runner's view does
    const lies = (item: ItemSpec): number | undefined => {
        if (typeof item === 'string') return q.bank!(w, item);
        const kinds = [...new Set(w.bank.map(display))].filter(k => pattern(item).test(k));
        // of nothing: 0 of a bank that was seen
        const counts = [' ', ...kinds].map(k => q.bank!(w, k));
        return counts.includes(undefined) ? undefined : counts.reduce<number>((n, c) => n + c!, 0);
    };
    return { ...view, bank: lies };
}

const tallied = (entries: readonly string[], n: Record<string, number>) => {
    for (const e of entries) n[display(e)] = (n[display(e)] ?? 0) + Number(e.split(':')[1] ?? 1);
    return n;
};

const pray = <B>(w: Paper<B>, { on = [], off = [] }: Params) =>
    void (w.praying = [...new Set([...(w.praying ?? []), ...(on as string[])])].filter(
        p => !(off as string[]).includes(p),
    ));
const MOST_PHASES = 400;
/** The same phase on the same world, this often, is a loop. */
const MOST_REPEATS = 4;
export interface Played<B> {
    /** Why it stopped short; undefined when the quest was done. */
    stuck?: string;
    path: string[];
    /** The world before each phase. */
    states: { phase: string; world: Paper<B> }[];
    /** The world it ended in. */
    end: Paper<B>;
}
/** `keep` false leaves `states` empty: a sweep plays thousands and asks each only whether it ended. */
export function play<B>(q: PaperQuest<B>, from: Paper<B>, keep = true): Played<B> {
    const w = structuredClone(from);
    const path: string[] = [];
    const states: Played<B>['states'] = [];
    const seen = new Map<string, number>();
    const end = (stuck?: string): Played<B> => ({ path, states, end: w, ...(stuck && { stuck }) });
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
        const key = JSON.stringify([name, w.at, w.bits, w.pack.toSorted(), w.worn, w.praying, [...new Set(w.bank)]]);
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (seen.get(key)! > MOST_REPEATS) return end(`${name} again and again ${where}`);
        if (
            run.last?.phase === name &&
            run.last.status === 'done' &&
            phase.task?.observes !== true &&
            seen.get(key)! > 1
        )
            return end(`${name} done twice in a row without effect ${where}`);
        if (keep) states.push({ phase: name, world: structuredClone(w) });
        path.push(name);
        // every shelf on paper is full: a shop phase is asked what it wants, not which counter in the world has it
        const { params: given } = phase;
        const params = (
            typeof given === 'function' ? ((given as NamedParams<unknown>).asked ?? given)(v) : given
        ) as Params;
        const act: Act<B> | undefined =
            q.acts[name] ??
            (phase.task?.name === 'journal'
                ? x => {
                      if (isInWilderness(x.at[2] ?? 0, x.at[0], x.at[1]))
                          throw new Error('no journal is read in the Wilderness');
                      x.run.journal = q.journal(x);
                  }
                : undefined) ??
            (phase.task?.name === 'prayer' ? pray : undefined) ??
            (phase.task?.name === 'travel' ? (x, p) => walk(q, x, p.to as never) : undefined);
        if (!act) return end(`${name} has no act on paper`);
        try {
            if (w.refuses?.[0] === name) throw new Error(`${PREFLIGHT_REASON}${w.refuses[1]}`);
            if (w.attacked && !phase.task?.startInCombat?.(params as never, v.state)) throw new Error('under attack');
            const spot = (params.at ?? params.tile) as { x: number; z: number; level?: number } | undefined;
            const inWild = () => isInWilderness(w.at[2] ?? 0, w.at[0], w.at[1]);
            // the engine ends any run there that did not ask for it, before its first step
            const refuse = () => {
                if (phase.task && inWild() && !phase.task.allowWilderness?.(params as never))
                    throw new Error(`${phase.task.name} does not run in the Wilderness`);
            };
            refuse();
            if (spot && phase.task?.name !== 'travel') walk(q, w, spot);
            refuse();
            // a name for two different things in the pack
            if (phase.task?.name === itemsTask.name && params.combine) {
                const { state } = viewAt(q, w);
                const why = itemsTask.preflight!({ params, state: () => state } as never);
                if (why) throw new Error(`${PREFLIGHT_REASON}${why}`);
            }
            act(w, params);
            if (w.attacked && away(w.attacked, w.at)) delete w.attacked;
            run.done[name] = (run.done[name] ?? 0) + 1;
            run.inARow[name] = 0;
            run.last = { phase: name, status: 'done' };
        } catch (e) {
            run.failed[name] = (run.failed[name] ?? 0) + 1;
            const n = (run.inARow[name] = (run.inARow[name] ?? 0) + 1);
            const { message } = e as Error;
            const refusal = message.startsWith(PREFLIGHT_REASON);
            run.last = { phase: name, status: 'failed', reason: message, ...(refusal && { code: 'preflight' }) };
            // rails.ts: the second in a row is the end, whatever `onFail` says
            if (refusal && n >= 2) return end(`${name} refused twice: ${message} ${where}`);
            const onFail = phase.onFail ?? q.plan.defaults?.onFail ?? 'fail';
            const most = onFail === 'fail' ? 1 : (phase.maxFails ?? q.plan.defaults?.maxFails ?? 3);
            if (n >= most) return end(`${name}: ${message} ${where}`);
        }
        run.tick += 11;
    }
    return end(`${MOST_PHASES} phases and not done; last ${path.slice(-8).join(' ')}`);
}
const away = (from: Tile, to: Tile) =>
    (from[2] ?? 0) !== (to[2] ?? 0) || Math.max(Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])) > MOVED_OFF;
function walk<B>(q: PaperQuest<B>, w: Paper<B>, to: { x: number; z: number; level?: number }) {
    // a walk that names no floor goes to that tile of the floor it starts on
    if (to.level === undefined && w.at[2])
        throw new Error(`a walk to (${to.x},${to.z}) from floor ${w.at[2]} names none`);
    const tile: Tile = [to.x, to.z, to.level ?? w.at[2] ?? 0];
    q.way?.(w, tile);
    w.at = tile;
}

// ---- the sweep ----

export const restarted = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next = { ...structuredClone(w), run: newRun() };
    delete next.praying;
    q.logOut?.(next);
    return next;
};
/** The process killed with something hitting the bot, and started again there. */
export const restartedInFight = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => ({
    ...restarted(q, w),
    attacked: w.at,
});
/** The process killed (kill -9) and begun again at once: the client stayed in the game, and so did what fights the bot. */
export const killed = <B>(w: Paper<B>): Paper<B> => {
    const { run, ...rest } = structuredClone(w);
    // what the chat and the dialogs said is the client's to keep
    return { ...rest, run: { ...newRun(), heard: run.heard, tick: run.tick } };
};
/** Restarted with the pack filled up with what the quest has no use for. */
export const packFull = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next = restarted(q, w);
    while (next.pack.length < SLOTS) next.pack.push('ashes');
    return next;
};
/**
 * Every count of food a leg before may have left in the pack, the rest of the slots full of junk: of `own`, the kind the plan is
 * written for, and some counts of each of `others` with the bank without any but that. And none in the pack, all of it in the bank.
 */
export const eachFood = <B>(q: PaperQuest<B>, w: Paper<B>, own: string, others: readonly string[]): Paper<B>[] => {
    const rest = w.pack.filter(i => i !== own);
    return [own, ...others].flatMap(larder => {
        const next = (pack: string[]): Paper<B> => ({ ...restarted(q, w), pack, larder });
        const most = SLOTS - rest.length;
        const every = Array.from({ length: most + 1 }, (_, n) => n);
        // of the others the counts where something turns: none, few, half, nearly and quite full
        const counts = larder === own ? every : every.filter(n => n < 4 || n === most >> 1 || n > most - 2);
        return [
            next([...rest]),
            ...counts.map(n =>
                next([
                    ...rest,
                    ...Array<string>(n).fill(larder),
                    ...Array<string>(SLOTS - rest.length - n).fill('ashes'),
                ]),
            ),
        ];
    });
};
/** A bank that runs dry: so many pieces of the poorest food left in it, or in the pack and none in the bank. */
export const lean = <B>(q: PaperQuest<B>, w: Paper<B>, most = 14): Paper<B>[] => {
    const rest = w.pack.filter(i => !FOODS.includes(display(i)));
    const room = Math.min(most, SLOTS - rest.length);
    return Array.from({ length: room + 1 }, (_, n) => n).flatMap(n => [
        { ...restarted(q, w), pack: [...rest], larder: 'trout', left: n },
        { ...restarted(q, w), pack: [...rest, ...Array<string>(n).fill('trout')], larder: 'trout', left: 0 },
    ]);
};
/** What a sweep of `lean` found but for the end that says how much food is wanting. */
export const unnamed = (stuck: string[]) => stuck.filter(s => !/plan needs food that heals \d+ Hitpoints more/.test(s));
/** The ordinary thing of a name: one that may be traded, not the quest's own of the same name, and not a stack. */
let ordinary: Map<string, string> | undefined;
const ordinaryOf = (name: string): string | undefined => {
    if (!ordinary) {
        ordinary = new Map();
        for (let id = 0, config = configName('obj', id); config !== undefined; config = configName('obj', ++id)) {
            const info = objInfo(config);
            if (info?.tradeable && !info.stackable && !ordinary.has(info.name)) ordinary.set(info.name, config);
        }
    }
    return ordinary.get(name);
};
/** What the bank visits of a run keep by name and an account can hold slots and slots of. */
export const keptThings = <B>(q: PaperQuest<B>, states: Played<B>['states']): string[] => {
    const names = states.flatMap(({ phase, world: w }) => {
        const { params, task } = q.plan.phases.find(p => p.name === phase)!;
        if (task?.name !== 'bank') return [];
        const { depositAllExcept: keep = [] } = (
            typeof params === 'function' ? params(viewAt(q, w)) : (params ?? {})
        ) as { depositAllExcept?: (string | Intent)[] };
        return keep.filter(k => typeof k === 'string');
    });
    return [...new Set(names)].flatMap(n => ordinaryOf(n) ?? []);
};
/** The bank of the Gnome Stronghold's south, up a ladder: the nearest of all from the Khazard side and the west coast. */
const UPSTAIRS: Tile = [2445, 3424, 1];
/** Restarted up there. */
export const stoppedUpstairs = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next: Paper<B> = { ...restarted(q, w), at: UPSTAIRS };
    delete next.attacked;
    return next;
};
/** The quest where every bank visit without an area of its own ends upstairs, and what follows has to come down from there. */
export const banksUpstairs = <B>(q: PaperQuest<B>): PaperQuest<B> => {
    const acts = { ...q.acts };
    for (const { name, task } of q.plan.phases) {
        const act = acts[name];
        if (task?.name === 'bank' && act)
            acts[name] = (w, params) => {
                act(w, params);
                if (params.area) return;
                w.at = UPSTAIRS;
                delete w.attacked;
            };
    }
    return { ...q, acts };
};
/** Restarted with every free slot full of one thing: a leg before left it, and the plan's own keep lists name it. */
export const filledWith = <B>(q: PaperQuest<B>, w: Paper<B>, thing: string): Paper<B> => {
    const next = restarted(q, w);
    while (next.pack.length < SLOTS) next.pack.push(thing);
    return next;
};
export const dead = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next: Paper<B> = { ...restarted(q, w), at: LUMBRIDGE, pack: [], worn: [] };
    delete next.attacked;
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
    next.bank = [...lying, ...w.bank];
    return next;
};
/** A leg put off here and its pack banked by the next: each thing `which` names in the bank, and all of them. */
export const eachBanked = <B>(q: PaperQuest<B>, w: Paper<B>, which: RegExp): Paper<B>[] => {
    const held = [...new Set(w.pack.filter(i => which.test(i)))];
    return held.length ? [...held.map(i => banking(q, w, [i])), banking(q, w, held)] : [];
};
const COLLECT_EVERY = 40;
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
            const { stuck } = play(q, w, false);
            // Left alone, what each play threw away piles up to gigabytes before the next collection.
            if (tried.size % COLLECT_EVERY === 0) Bun.gc(true);
            const lost = s.world.pack.filter(i => !w.pack.includes(i));
            return stuck ? [`before ${s.phase}${lost.length === 1 ? ` without ${lost[0]}` : ''}: ${stuck}`] : [];
        }),
    );
};

// ---- what the content says ----

// The whole map at once is gigabytes: only the squares that are asked about are read.
const squares = new Map<string, MapPlacements>();
const NOTHING: MapPlacements = { locs: [], npcs: [], objs: [] };
const square = (mx: number, mz: number): MapPlacements => {
    const file = `m${mx}_${mz}.jm2`;
    let found = squares.get(file);
    if (!found) {
        const path = join(MAPS, file);
        found = existsSync(path) ? parseMapSquare(mx, mz, readFileSync(path, 'utf8')) : NOTHING;
        squares.set(file, found);
    }
    return found;
};
export type Kind = 'npc' | 'loc';
/** What stands within `reach` of a spot, or on its floor alone where that is given. */
export const around = (kind: Kind, { x, z, level }: { x: number; z: number; level?: number }, reach: number) => {
    const out: { id: number; tile: { x: number; z: number; level?: number } }[] = [];
    for (let mx = (x - reach) >> 6; mx <= (x + reach) >> 6; mx++)
        for (let mz = (z - reach) >> 6; mz <= (z + reach) >> 6; mz++)
            for (const m of square(mx, mz)[kind === 'npc' ? 'npcs' : 'locs'])
                if (
                    Math.max(Math.abs(m.tile.x - x), Math.abs(m.tile.z - z)) <= reach &&
                    (level === undefined || m.tile.level === level)
                )
                    out.push(m);
    return out;
};
const read = new Map<Kind, ReturnType<typeof readConfigs>>();
export const configs = (kind: Kind) => {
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
    const names = around('loc', { x, z, level }, 0).map(l => `[oploc${op},${configName('loc', l.id)}]`);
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
        const near = around(t.kind, { ...spot, level: spot.level ?? 0 }, reach).some(m => ids.has(m.id));
        return near ? [] : [`${what} is not at ${spot.x},${spot.z},${spot.level ?? 0}`];
    });
}
