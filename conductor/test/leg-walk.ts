// A leg's first phases from a given account, as a run would pick them: each one's preflight, and what bank, unequip and
// equip phases move. Shared by the tests that start the Iron Man route's legs.
import { type Able, type Fill, type Intent, isIntent, pattern, toFill, toTake } from '../lib/intents';
import { routeView } from '../lib/route-view';
import type { PlanDef, PlanView, Phase } from '../lib/plan';
import type { BotWorldState } from '../../sdk/types';
import { countOf } from './stock';
import { world } from './world';

/** `stacks`: held as one slot (the save had more than one in a slot). */
export type Stack = [name: string, count: number, id: number, stacks?: boolean];
export interface Start {
    at: [number, number, number];
    hp: number;
    prayer: number;
    levels: Record<string, number>;
    pack: Stack[];
    worn: Stack[];
    bank: Stack[];
}
export const SKILLS = (
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking ' +
    'Crafting Smithing Mining Herblore Agility Thieving Slayer Farming Runecraft'
).split(' ');
/** The account as the walk changes it: bank, unequip and equip phases move items about. */
export interface Held {
    pack: Stack[];
    worn: Stack[];
    bank: Stack[];
    at: Start['at'];
}

export const slots = (pack: Stack[]) => pack.reduce((n, p) => n + (p[3] ? 1 : p[1]), 0);

export function build(s: Start, h: Held, quests: readonly string[], begun: readonly string[] = []): BotWorldState {
    let w = world()
        .player({ at: { x: h.at[0], z: h.at[1], level: h.at[2] }, hp: s.hp, maxHp: s.levels.Hitpoints })
        .quests({
            ...Object.fromEntries(begun.map(q => [q, 'started' as const])),
            ...Object.fromEntries(quests.map(q => [q, 'done' as const])),
        })
        .equipment(...h.worn.map(([name, count, id]) => ({ name, count, id })));
    for (const skill of SKILLS) w = w.skill(skill, s.levels[skill] ?? 1);
    if (slots(h.pack) > 28) throw new Error(`the pack needs ${slots(h.pack)} slots`);
    const state = w.build();
    state.prayers = { ...state.prayers, prayerPoints: s.prayer, prayerLevel: s.levels.Prayer ?? 1 };
    state.inventory = h.pack
        .flatMap(([name, count, id, stacks]) => {
            const item = world().inv(name, 1, { id }).build().inventory[0]!;
            return stacks ? [{ ...item, count }] : Array.from({ length: count }, () => item);
        })
        .map((item, slot) => ({ ...item, slot }));
    return state;
}

export const view = (state: BotWorldState, h: Held, purse?: PlanView['purse']) =>
    routeView(state, new Map(h.bank.map(([n, c]) => [n, c])), purse);

const matches = (spec: unknown, name: string) =>
    spec instanceof RegExp ? spec.test(name) : new RegExp(String(spec), 'i').test(name);
const anchored = (item: unknown, name: string) =>
    typeof item === 'string' && (item.toLowerCase() === name.toLowerCase() || !/[\\^$[(]/.test(item))
        ? item.toLowerCase() === name.toLowerCase()
        : matches(item, name);
const take = (from: Stack[], name: unknown, count: number): [Stack[], Stack[]] => {
    const got = from.filter(s => anchored(name, s[0])).slice(0, 1);
    const n = Math.min(count, got[0]?.[1] ?? 0);
    return [
        from.map((s): Stack => (s === got[0] ? [s[0], s[1] - n, s[2]] : s)).filter(s => s[1] > 0),
        n ? [[got[0]![0], n, got[0]![2], got[0]![3]]] : [],
    ];
};
export const add = (to: Stack[], items: Stack[]): Stack[] =>
    items.reduce<Stack[]>(
        (acc, [name, count, id, stacks]) =>
            acc.some(s => s[2] === id)
                ? acc.map((s): Stack => (s[2] === id ? [s[0], s[1] + count, id, s[3] || stacks] : s))
                : [...acc, [name, count, id, stacks]],
        to,
    );

export type Params = {
    depositAllExcept?: (string | Intent)[];
    withdraw?: (
        | Intent
        | Fill
        | { item: string; count?: number; upTo?: boolean; fillTo?: { items: string[]; count: number } }
    )[];
    unequip?: unknown;
    wear?: string[];
    items?: string[];
};

/** What the phase does to the account, or undefined for a phase the walk cannot follow (it ends there). */
export function apply(phase: Phase, params: Params, h: Held, who: Able): Held | undefined {
    if (phase.task.name === 'bank') {
        const kept = params.depositAllExcept;
        const goes = kept
            ? h.pack.filter(s => !kept.some(k => (isIntent(k) ? pattern(k).test(s[0]) : anchored(k, s[0]))))
            : [];
        let next: Held = { ...h, pack: h.pack.filter(s => !goes.includes(s)), bank: add(h.bank, goes) };
        for (const e of params.withdraw ?? []) {
            const count = (stacks: Stack[]) => countOf(Object.fromEntries(stacks.map(s => [s[0], s[1]])));
            const stock = { ...who, held: count([...next.pack, ...next.worn]), bank: count(next.bank) };
            if ('fill' in e) {
                for (const { item, count: n } of toFill(e, stock)) {
                    const [bank, got] = take(next.bank, item, Math.min(n, 28 - slots(next.pack)));
                    next = { ...next, bank, pack: add(next.pack, got) };
                }
                continue;
            }
            if (isIntent(e)) {
                const best = toTake(e, stock);
                if (best === undefined) continue;
                const worse = next.pack.filter(s => pattern(e).test(s[0]));
                const [bank, got] = take(add(next.bank, worse), best, 1);
                next = {
                    ...next,
                    bank,
                    pack: add(
                        next.pack.filter(s => !worse.includes(s)),
                        got,
                    ),
                };
                continue;
            }
            // an `upTo` withdrawal stops at a full pack; a stack takes one slot
            const room = 28 - slots(next.pack);
            const stack = next.bank.find(b => anchored(e.item, b[0]))?.[3] === true;
            const { fillTo } = e;
            const kinds = fillTo ? next.pack.filter(p => fillTo.items.includes(p[0])).reduce((n, p) => n + p[1], 0) : 0;
            const want = Math.min(e.count ?? 1, fillTo ? Math.max(0, fillTo.count - kinds) : Infinity);
            const [bank, got] = take(
                next.bank,
                e.item,
                e.upTo ? Math.min(want, stack && room > 0 ? Infinity : Math.max(0, room)) : want,
            );
            next = { ...next, bank, pack: add(next.pack, got) };
        }
        return next;
    }
    if (params.unequip !== undefined) return { ...h, worn: [], pack: add(h.pack, h.worn) };
    return undefined;
}

const resolve = (phase: Phase, v: ReturnType<typeof routeView>) =>
    (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Params;

/** Why the phase's task would refuse to start: its preflight alone, where a run of the engine takes 200 ms. */
export function refusal(phase: Phase, params: unknown, state: BotWorldState, v: PlanView): string | null | undefined {
    const { task } = phase;
    return task.preflight?.({
        state: () => state,
        params: task.params.parse(params),
        memory: task.memory?.() ?? {},
        bank: () => v,
        robbed: () => false,
        inventoryFull: () => state.inventory.length >= 28,
    } as unknown as Parameters<NonNullable<typeof task.preflight>>[0]);
}

export function walk(
    def: PlanDef,
    s: Start,
    start: Held,
    quests: readonly string[],
    begun: readonly string[] = [],
    purse?: PlanView['purse'],
): string | undefined {
    let h = start;
    const ran: string[] = [];
    for (let step = 0; step < 10; step++) {
        let w: BotWorldState;
        try {
            w = build(s, h, quests, begun);
        } catch (e) {
            return (e as Error).message;
        }
        // a run just begun: only the phases walked here have run
        const fresh = {
            ...view(w, h, purse),
            runs: (name: string) => ran.filter(n => n === name).length,
            timesDone: (name: string) => ran.filter(n => n === name).length,
            lastDone: () => false,
            lastFailed: () => false,
        };
        if (def.until?.(fresh)) return undefined;
        const phase = def.phases.find(p => !p.when || p.when(fresh));
        if (!phase) return 'no phase applies';
        const params = resolve(phase, fresh);
        const why = refusal(phase, params, w, fresh);
        if (why) return `${phase.name}: preflight: ${why}`;
        ran.push(phase.name);
        const next = apply(phase, params, h, fresh);
        if (!next || JSON.stringify(next) === JSON.stringify(h)) return undefined;
        h = next;
    }
    return undefined;
}
