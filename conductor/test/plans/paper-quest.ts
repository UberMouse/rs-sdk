// A quest played on paper: a plan's phases chosen by its own conditions on the view the runner builds (test/view.ts), and
// what each changes in the game, told by the quest's scripts. A sweep takes every state a plain run comes through and
// plays on from it: restarted there, dead there, or one item short.
import { prayerIndex } from '../../actions/prayer';
import { configId, objInfo } from '../../lib/packs';
import type { NamedParams, PlanDef } from '../../lib/plan';
import { isInWilderness } from '../../lib/wilderness';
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
        last: { phase: string; status: 'done' | 'failed' } | null;
        heard: { line: string; tick: number }[];
        journal: string | undefined;
        tick: number;
        /** What the bank has shown that it holds without end; read once a visit has seen it. */
        stock: Record<string, number>;
        bankSeen?: boolean;
    };
    /** What lies in the bank besides. Undefined: deposits are gone, and the plan is told nothing of the bank. */
    bank?: string[];
}
type Params = Record<string, unknown>;
export type Act<B> = (w: Paper<B>, params: Params) => void;
export interface Npc {
    name: string;
    /** For names several share. */
    id?: number;
    maxHp?: number;
    /** Where it stands; beside the bot without it. */
    at?: Tile;
}
export interface PaperQuest<B> {
    plan: PlanDef;
    id: string;
    tab(b: B): 'none' | 'started' | 'done';
    journal(w: Paper<B>): string;
    /** By phase name; `-go` walks and the journal are played by the harness. */
    acts: Record<string, Act<B>>;
    npcs?(w: Paper<B>): Npc[];
    /** What stands in view that the plan reads: a gate, by the option it shows. */
    locs?(w: Paper<B>): { name: string; at: Tile; options: string[] }[];
    dialogOpen?(w: Paper<B>): boolean;
    /** Dialog lines the client still has: it keeps 40 pages, of which a talk on paper is one or two. */
    remembers?: number;
    body?(w: Paper<B>): { hp?: number; maxHp?: number; prayer?: number };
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

/** In the pack or in the bank: what most scripts ask before they give a second one. */
export const owned = <B>(w: Paper<B>, item: string) => has(w, item) || !!w.bank?.some(e => nameOf(e) === item);

export const display = (entry: string) => objInfo(nameOf(entry))!.name;
/** A bank visit by its params: the bank has whatever is asked, under the config name `objs` gives a name or intent. */
export const bankBy =
    <B>(objs: (asked: string) => string[]): Act<B> =>
    (w, params) => {
        const { depositAllExcept: keep, withdraw = [] } = params as {
            depositAllExcept?: (string | { source: string })[];
            withdraw?: ({ item?: string; count?: number; upTo?: boolean; fillTo?: unknown } & Params)[];
        };
        const stays = (e: string) => !keep || keep.some(k => k === display(e));
        w.bank?.push(...w.pack.filter(e => !stays(e)));
        w.pack = w.pack.filter(stays);
        for (const ask of withdraw) {
            // what an earlier visit left there comes first: it is what it is, whatever shares its name
            const lies = () => w.bank?.findIndex(e => display(e) === ask.item) ?? -1;
            if (w.bank && lies() >= 0 && !objInfo(nameOf(w.bank[lies()]!))!.stackable) {
                const holds = () => w.pack.filter(e => display(e) === ask.item).length;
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
    for (const n of q.npcs?.(w) ?? [])
        base = base.npc(n.name, n.at?.[0] ?? x + 1, n.at?.[1] ?? z, { maxHp: n.maxHp, ...(n.id && { id: n.id }) });
    for (const l of q.locs?.(w) ?? []) base = base.loc(l.name, l.at[0], l.at[1], { options: l.options });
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
    state.prayers = { ...state.prayers, prayerPoints: body.prayer ?? 70, prayerLevel: 70 };
    state.prayers.activePrayers = state.prayers.activePrayers.slice();
    for (const p of w.praying ?? []) state.prayers.activePrayers[prayerIndex(p)!] = true;
    return viewOf(q.plan, state, {
        ran: run.done,
        failed: run.failed,
        last: run.last && { ...run.last, reason: '' },
        journal: run.journal,
        ...(w.bank && run.bankSeen && { bank: { ...run.stock, ...tallied(w.bank) } }),
    });
}

const tallied = (entries: readonly string[]) => {
    const n: Record<string, number> = {};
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
        const key = JSON.stringify([name, w.at, w.bits, w.pack.toSorted(), w.worn, w.praying]);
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
            act(w, params);
            if (w.attacked && away(w.attacked, w.at)) delete w.attacked;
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
const away = (from: Tile, to: Tile) =>
    (from[2] ?? 0) !== (to[2] ?? 0) || Math.max(Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])) > MOVED_OFF;
function walk<B>(q: PaperQuest<B>, w: Paper<B>, to: { x: number; z: number; level?: number }) {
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
/** Restarted with the pack filled up with what the quest has no use for. */
export const packFull = <B>(q: PaperQuest<B>, w: Paper<B>): Paper<B> => {
    const next = restarted(q, w);
    while (next.pack.length < SLOTS) next.pack.push('ashes');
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
/** Started again with one item of the pack in the bank, each in turn: a leg put off halfway banks what it holds. */
export const eachBanked = <B>(q: PaperQuest<B>, w: Paper<B>, spared: RegExp): Paper<B>[] =>
    eachLost(q, w, spared).map(next => ({
        ...next,
        bank: [...w.pack.filter(i => !next.pack.includes(i)), ...(w.bank ?? [])],
    }));
const COLLECT_EVERY = 100;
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
