// Every leg of the Iron Man route from the places another leg can leave the bot, for the test and the tool of that name
// (routes-ironman-anywhere.test.ts, tools/leg-starts.ts). The accounts are a real run's (routes-chain.ts): place, pack, gear and
// quests are what the other leg left, the leg's own quest still to do. The first phases are picked as a run picks them, each one's
// preflight is run, and its target is looked for in the world index at the end of a walk over the graph. A start counts as
// wrong only when the same account starts well from Lumbridge, so it is the place that is wrong and not the pack.
// No walk of this model casts a spell, sails or opens a door the graph does not know; fights and dialogs end the look.
import { collisionPaths } from '../actions/paths';
import { TELEPORTS } from '../actions/teleport';
import { type Account as Who, accountOf } from '../lib/account';
import { nearestBank } from '../lib/banks';
import { CONNECTORS, MAX_HOPS, UNDERGROUND_Z } from '../lib/connectors';
import { isIntent, toWield } from '../lib/intents';
import type { Phase, PlanDef, PlanView } from '../lib/plan';
import type { Leg, LegSpec, RouteDef } from '../lib/route';
import { taskLegPlan } from '../lib/route';
import { chebyshev } from '../lib/util';
import { nearestWay } from '../lib/walk-graph';
import { isInWilderness } from '../lib/wilderness';
import { WORLD } from '../lib/world-index';
import { type At, locName, locs, npcName, optionsOf, placed } from '../rehearse/data';
import { apply, type Held, type Params, refusal, type Stack } from './leg-walk';
import { type Account, chainAccounts, type Slot, stacksAs, stateOf, viewOf } from './routes-chain';

type Place = Account['at'];
/** Its place in ChainAccount.xp. */
const AGILITY = 16;
const LUMBRIDGE: Place = [3221, 3218, 0];
const HUB: At = { x: 3222, z: 3218, level: 0 };
/** An account that meets nothing: a way it finds is open to all. */
const NOBODY: Who = { levels: {}, coins: 0 };

/** Where a stop, a kill or a leg put off can leave the bot besides the recorded run's own places, and by which leg. */
export const STOPS: [leg: string, ...at: Place][] = [
    ['waterfall-rush', 2511, 3463, 0],
    ['agility-99', 2996, 3913, 0],
    ['jungle-potion', 2956, 3143, 1],
    ['jungle-potion', 2830, 9520, 0],
    ['merlins-crystal', 3241, 3607, 0],
    ['merlins-crystal', 2778, 9839, 0],
    ['knights-sword', 3048, 9566, 0],
    ['holy-grail', 2834, 3331, 1],
    ['holy-grail', 2834, 3335, 0],
    ['holy-grail', 3048, 3231, 1],
    ['holy-grail', 2775, 3234, 1],
    ['holy-grail', 2683, 3268, 1],
    ['holy-grail', 2806, 4715, 0],
    ['plague-city', 2533, 3272, 0],
    ['plague-city', 2537, 9671, 0],
    ['fight-arena', 2600, 3141, 0],
    ['elemental-workshop', 3046, 9763, 0],
    ['lost-city', 2822, 9774, 0],
    ['lost-city', 3250, 3772, 0],
    ['troll-stronghold', 2837, 10_090, 2],
];

/** Places no account gets to with the leg's quest still to do. */
const BEYOND: Record<string, (at: Place) => boolean> = {
    'priest-in-peril': ([x]) => x >= 3400,
    'nature-spirit': ([x, z]) => x >= 3400 && (z < 3450 || (z > 9700 && z < 9800)),
    'rune-mysteries': ([, z]) => z > 4800 && z < 4900,
};

// ---- walks ----

const around = (t: At, r: number): At[] =>
    Array.from({ length: (2 * r + 1) ** 2 }, (_, i) => ({
        x: t.x - r + (i % (2 * r + 1)),
        z: t.z - r + Math.floor(i / (2 * r + 1)),
        level: t.level,
    }));
/** The quests some way in the world asks for. */
const GATING = new Set(
    JSON.stringify([WORLD.gates, WORLD.crossings, WORLD.connectors]).match(/(?<=quest:)[a-z_0-9]+/g) ?? [],
);
const keyOf = (a: Account, met: readonly string[]) =>
    [...a.done.filter(q => GATING.has(q)), ...a.begun.filter(q => GATING.has(q)).map(q => `${q}?`), ...met]
        .sort()
        .join();
const known = new Map<string, At | null>();
/** `key` stands for `who`: the account's quests that open a way and the tokens the phase brings (keyOf). */
function search(from: At, to: At, tolerance: number, who: Who, key: string): At | null {
    const r = Math.min(3, Math.max(1, tolerance));
    const k = `${key}|${from.x},${from.z},${from.level}|${to.x},${to.z},${to.level}|${r}`;
    let found = known.get(k);
    if (found === undefined) {
        const targets = around(to, r);
        const way = nearestWay(from, targets, { account: who, connectors: CONNECTORS, maxHops: MAX_HOPS });
        found = way ? targets[way.target]! : null;
        known.set(k, found);
    }
    return found;
}
function bankFrom(from: At, who: Who, key: string): At | null {
    const k = `${key}|${from.x},${from.z},${from.level}|bank`;
    let found = known.get(k);
    if (found === undefined) known.set(k, (found = nearestBank(from, who)?.stand ?? null));
    return found;
}
/** Where a walk to `to` ends, or null. By Lumbridge first: a search from each place and one to each target answer most. */
function wayTo(from: At, to: At, tolerance: number, who: Who, key: string): At | null {
    if (![from, to].some(p => isInWilderness(p.level, p.x, p.z))) {
        const out = search(from, HUB, 3, NOBODY, '') ?? search(from, HUB, 3, who, key);
        const end = out && (search(HUB, to, tolerance, NOBODY, '') ?? search(HUB, to, tolerance, who, key));
        if (end) return end;
    }
    return search(from, to, tolerance, who, key) ?? onFoot(from, to, tolerance);
}
/** On one floor, through doors the graph asks something for and the walk just opens. */
function onFoot(from: At, to: At, tolerance: number): At | null {
    if (from.level !== to.level || chebyshev(from, to) > 60) return null;
    const path = collisionPaths.findPath(from, to, []);
    const end = path.success ? path.waypoints.at(-1) : undefined;
    return end && chebyshev(end, to) <= tolerance ? { ...end, level: from.level } : null;
}
/** The floor of a target given without one, as actions/walk.ts settles it. */
function floorOf(from: At, to: { x: number; z: number; level?: number }, tolerance: number, who: Who, key: string) {
    if (to.level !== undefined) return to.level;
    if (from.level === 0 || to.z >= UNDERGROUND_Z !== from.z >= UNDERGROUND_Z) return 0;
    if (onFoot(from, { ...to, level: from.level }, tolerance)) return from.level;
    return wayTo(from, { ...to, level: 0 }, tolerance, who, key) ? 0 : from.level;
}

// ---- what is there ----

const like = (name: unknown) => new RegExp(String(name), 'i');
const npcAt = (name: string, at: At) =>
    WORLD.npcSpawns.some(
        s => s.centre.level === at.level && chebyshev(s.centre, at) <= 24 && like(name).test(npcName(s.config)),
    );
const locAt = (want: { name: string; tile?: { x: number; z: number }; option?: string }, at: At) =>
    placed('locs', at, 18).some(
        l =>
            like(want.name).test(locName(l.name)) &&
            (!want.tile || chebyshev(l.at, want.tile) === 0) &&
            (!want.option || optionsOf(locs.get(l.name)!).some(o => like(want.option).test(o.text))),
    );

// ---- a plan's first phases ----

interface TaskParams extends Params {
    to?: { x: number; z: number; level?: number };
    at?: { x: number; z: number; level?: number; tolerance?: number };
    area?: { x: number; z: number; level?: number; radius: number };
    tolerance?: number;
    met?: string[];
    npc?: string;
    target?: string;
    name?: string;
    option?: string;
    tile?: { x: number; z: number };
    use?: { onLoc?: string; tile?: { x: number; z: number } };
    continue?: boolean;
    onlyAttackers?: boolean;
    spell?: keyof typeof TELEPORTS;
    equip?: unknown[];
}
const stacks = (list: Slot[]): Stack[] => {
    const all = new Map<number, Stack>();
    for (const { name, count, id } of list) {
        const s = all.get(id);
        if (s) s[1] += count;
        else all.set(id, [name, count, id, stacksAs(id) || undefined]);
    }
    return [...all.values()];
};
const slotted = (list: Stack[]): Slot[] =>
    list.flatMap(([name, count, id, one]) =>
        one ? [{ name, count, id }] : Array.from({ length: count }, () => ({ name, count: 1, id })),
    );
const heldBy = (a: Account): Held => ({
    pack: stacks(a.pack),
    worn: stacks(a.worn),
    bank: stacks(a.bank),
    at: a.at,
});
/** What a bank, a strip or a wear leaves of the account; undefined where the look ends. */
function after(phase: Phase, raw: Params, p: TaskParams, a: Account, v: PlanView): Account | undefined {
    const task = phase.task.name;
    if (task === 'bank') {
        const h = apply(phase, raw, heldBy(a), v);
        const bank = h?.bank.map(([name, count, id]) => ({ name, count, id }));
        return h ? { ...a, pack: slotted(h.pack), bank: bank! } : a;
    }
    if (task === 'items' && p.unequip) return { ...a, pack: [...a.pack, ...a.worn], worn: [] };
    if (task === 'items' && p.equip) {
        const names = p.equip.map(e => (isIntent(e) ? toWield(e, v) : e)).filter(e => typeof e === 'string');
        const on = a.pack.filter(s => names.some(n => like(n).test(s.name)));
        return { ...a, pack: a.pack.filter(s => !on.includes(s)), worn: [...a.worn, ...on] };
    }
    return ['travel', 'teleport', 'journal', 'wait', 'prayer', 'eat'].includes(task) ? a : undefined;
}

interface Start {
    trail: string[];
    wrong?: string;
    /** The account as the phases looked at leave it. */
    end: Account;
}
function first(plan: PlanDef, until: LegSpec['until'], from: Account): Start {
    let a = from;
    const trail: string[] = [];
    let last: PlanView['last'] = null;
    for (;;) {
        const seen = viewOf(a);
        // the fixture has no combat level: a fighter's, as a leg that asks for one waits for its training
        const state = { ...stateOf(a) };
        state.player = { ...state.player!, combatLevel: 100 };
        const v: PlanView = {
            ...seen,
            combatLevel: 100,
            state,
            last,
            runs: n => trail.filter(t => t === n).length,
            timesDone: n => trail.filter(t => t === n).length,
            lastDone: (...names) => last !== null && (!names.length || names.includes(last.phase)),
            lastFailed: () => false,
        };
        const wrong = (why: string): Start => ({ trail, wrong: why, end: a });
        if (plan.until?.(v) || until(v)) return { trail, end: a };
        const unmet = trail.length ? undefined : Object.entries(plan.requires ?? {}).find(([, met]) => !met(v));
        if (unmet) return wrong(`requires ${unmet[0]}`);
        const phase = plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v));
        if (!phase) return wrong('no phase applies');
        if (trail.includes(phase.name)) return { trail, end: a };
        const raw = (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Params;
        trail.push(phase.name);
        last = { phase: phase.name, status: 'done', reason: '' } as PlanView['last'];
        const no = refusal(phase, raw, state, v);
        if (no) return wrong(`${phase.name}: ${no}`);

        const p = phase.task.params.parse(raw) as TaskParams;
        const task = phase.task.name;
        const here: At = { x: a.at[0], z: a.at[1], level: a.at[2] };
        if (isInWilderness(here.level, here.x, here.z) && !phase.task.allowWilderness?.(p))
            return wrong(`${phase.name}: ${task} in the Wilderness`);
        const own = accountOf(state);
        const who = { ...own, met: new Set([...(own.met ?? []), ...(p.met ?? [])]) };
        const key = keyOf(a, p.met ?? []);
        const to =
            (task === 'travel' && { ...p.to!, tolerance: p.tolerance ?? 3 }) ||
            (p.at && { ...p.at, tolerance: p.at.tolerance ?? 3 }) ||
            (p.area && { ...p.area, tolerance: p.area.radius });
        let at = here;
        if (task === 'teleport') at = TELEPORTS[p.spell!].dest;
        else if (task === 'bank' && !p.area) {
            const bank = bankFrom(here, who, key);
            if (!bank) return wrong(`${phase.name}: no bank to walk to`);
            at = bank;
        } else if (to && !p.onlyAttackers) {
            const { tolerance } = to;
            if (chebyshev(here, to) > tolerance || (to.level ?? here.level) !== here.level) {
                const level = floorOf(here, to, tolerance, who, key);
                const end = wayTo(here, { x: to.x, z: to.z, level }, tolerance, who, key);
                if (!end) return wrong(`${phase.name}: no way to ${to.x},${to.z},${level}`);
                at = end;
            }
        }
        const npc =
            (((task === 'talk' && !p.continue) || task === 'shop' || task === 'thieving') && p.npc) ||
            (task === 'interact' && p.target === 'npc' && p.name) ||
            (task === 'combat' && to && !p.onlyAttackers && typeof p.target === 'string' && p.target);
        if (npc && !npcAt(npc, at)) return wrong(`${phase.name}: no ${npc} on floor ${at.level} there`);
        const loc =
            (task === 'talk' && p.use?.onLoc && { name: p.use.onLoc, tile: p.use.tile }) ||
            (task === 'interact' && p.target === 'loc' && { name: p.name!, tile: p.tile, option: p.option });
        if (loc && !locAt(loc, at)) return wrong(`${phase.name}: no ${loc.name} on floor ${at.level} there`);
        const next = after(phase, raw, p, { ...a, at: [at.x, at.z, at.level] }, v);
        if (!next) return { trail, end: a };
        a = next;
    }
}

// ---- the route ----

export interface Wrong {
    /** The leg, or `<leg>/<prep>`. */
    leg: string;
    from: Place;
    left: string;
    why: string;
}
export type Plans = ReadonlyMap<LegSpec, { def: PlanDef }>;

export function anywhere(route: RouteDef, plans: Plans) {
    const chain = chainAccounts();
    const legs = route.legs.filter(l => !l.skip);
    const no = (name: string) => legs.findIndex(l => l.name === name);
    const starts = chain.filter(a => a.when === 'start' && no(a.leg) >= 0);
    const nextStart = (name: string) => starts.find(a => no(a.leg) > no(name));
    const ownStart = (name: string) => starts.find(a => a.leg === name) ?? nextStart(name);
    /** The quests the leg does. */
    const questsOf = (name: string) => {
        const [at, then] = [starts.find(a => a.leg === name), nextStart(name)];
        return at && then ? then.done.filter(q => !at.done.includes(q)) : [];
    };
    /** `leg` as it would start from what `a` holds and where it stands, its own quest undone; undefined when it is met. */
    function accountFor(leg: Leg, a: Account): Account | undefined {
        if (BEYOND[leg.name]?.(a.at)) return undefined;
        const undone = no(leg.name) < no(a.leg) ? questsOf(leg.name) : [];
        const but = (quests: string[]) => [...new Set(quests)].filter(q => !undone.includes(q));
        const left = { ...a, done: but(a.done), begun: but(a.begun) };
        if (!leg.until(viewOf(left))) return left;
        // met by what the later legs gave: its own pack, there
        const own = ownStart(leg.name);
        const there = own && {
            ...own,
            at: a.at,
            // what opens the doors on the way back from the Chalice stays in the pack of the bot there
            pack: [...own.pack, ...a.pack.filter(i => i.name === 'A key' && !own.pack.some(o => o.name === i.name))],
            // the way to the trolls and back is over rocks
            xp: own.xp.map((x, i) => (i === AGILITY && leg.name !== 'agility-99' ? Math.max(x, a.xp[i]!) : x)),
            done: but([...own.done, ...a.done]),
            begun: but([...own.begun, ...a.begun]),
        };
        return there && !leg.until(viewOf(there)) ? there : undefined;
    }
    function play(leg: Leg, from: Account): Start & { spec: string } {
        let a = from;
        for (const spec of leg.prep ?? []) {
            if (spec.until(viewOf(a))) continue;
            const r = first(spec.task ? taskLegPlan(spec) : plans.get(spec)!.def, spec.until, a);
            if (!r.wrong && spec.until(viewOf(r.end))) {
                a = r.end;
                continue;
            }
            return { ...r, spec: `${leg.name}/${spec.name}` };
        }
        return { ...first(leg.task ? taskLegPlan(leg) : plans.get(leg)!.def, leg.until, a), spec: leg.name };
    }
    return {
        legs,
        /** The recorded run's accounts, one a leg and 16 by 16 tiles, then STOPS. */
        accounts(): Account[] {
            const by = new Map<string, Account>();
            const stops = STOPS.flatMap(([leg, ...at]) => {
                const a = chain.findLast(c => c.leg === leg);
                return a ? [{ ...a, at }] : [];
            });
            for (const a of [...chain.filter(c => no(c.leg) > 0), ...stops]) {
                const key = [a.leg, a.at[0] >> 4, a.at[1] >> 4, a.at[2]].join();
                if (!by.has(key)) by.set(key, a);
            }
            return [...by.values()];
        },
        /** What is wrong when `leg` starts where `a` stands: undefined when nothing is, null when it would not be played. */
        start(leg: Leg, a: Account): Wrong | undefined | null {
            const from = leg.name === a.leg ? undefined : accountFor(leg, a);
            if (!from) return null;
            const { wrong, spec } = play(leg, from);
            if (!wrong || play(leg, { ...from, at: LUMBRIDGE }).wrong === wrong) return undefined;
            return { leg: spec, from: a.at, left: a.leg, why: wrong };
        },
    };
}
