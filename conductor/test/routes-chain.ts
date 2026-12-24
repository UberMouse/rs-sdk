// The accounts of one real route run (fixtures/routes/ironman-chain.json.gz, c6fresh2 of 2026-12-23) as route views, and what
// can befall them between two phases: a restart, a death, a thing worn, banked or lost.
import { readFileSync } from 'node:fs';
import { routeView } from '../lib/route-view';
import type { PlanView } from '../lib/plan';
import { levelForXp } from '../lib/xp';
import type { BotWorldState } from '../../sdk/types';
import { configName, objInfo } from '../lib/packs';
import { world } from './world';

/** An item (its place in Chain.items) and how many, one entry a slot. */
export type Packed = [item: number, count: number];
export interface ChainAccount<Item = Packed> {
    when: string;
    /** The plan that was about to run its next phase: the leg's, or a prep's. */
    plan: string;
    at: [x: number, z: number, level: number];
    hp: number;
    prayer: number;
    /** By SKILLS. */
    xp: number[];
    pack: Item[];
    worn: Item[];
    bank: Item[];
    done: string[];
    begun: string[];
}
export interface Chain {
    from: string;
    items: string[];
    ids: number[];
    legs: { leg: string; accounts: ChainAccount[] }[];
}
const SKILLS = (
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking ' +
    'Crafting Smithing Mining Herblore Agility Thieving Slayer Stat19 Runecraft'
).split(' ');

export interface Slot {
    name: string;
    id: number;
    count: number;
}
export type Account = ChainAccount<Slot> & { leg: string };

/** Every account of the run in order, by leg. */
export function chainAccounts(): Account[] {
    const file = readFileSync(new URL('./fixtures/routes/ironman-chain.json.gz', import.meta.url));
    const chain = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(file))) as Chain;
    const slots = (list: Packed[]) =>
        list.map(([item, count]) => ({
            name: chain.items[item]!,
            id: chain.ids[item] || idByName(chain.items[item]!),
            count,
        }));
    return chain.legs.flatMap(({ leg, accounts }) =>
        accounts.map(a => ({ ...a, leg, pack: slots(a.pack), worn: slots(a.worn), bank: slots(a.bank) })),
    );
}

const objOf = (id: number) => objInfo(configName('obj', id) ?? '');
let byName: Map<string, number> | undefined;
/** The id of an item only ever seen banked: the first obj of that name. */
export function idByName(name: string): number {
    if (!byName) {
        byName = new Map();
        for (let id = 0; id < 6_000; id++) {
            const obj = configName('obj', id);
            const shown = obj && !obj.startsWith('cert_') ? objInfo(obj)?.name.toLowerCase() : undefined;
            if (shown && !byName.has(shown)) byName.set(shown, id);
        }
    }
    return byName.get(name.toLowerCase()) ?? 0;
}
const optionsOf = (id: number) => objOf(id)?.options ?? [];
export const stacksAs = (id: number) => objOf(id)?.stackable === true;
export const wearable = (item: Slot): boolean => optionsOf(item.id).some(o => /wield|wear/i.test(o.text));

const cost = (s: Slot) => objOf(s.id)?.cost ?? 1;

/** The account after a death: Lumbridge, full Hitpoints, the three dearest things of pack and gear, and the bank. */
export function dead(a: Account): Account {
    const each = [...a.pack, ...a.worn].flatMap(s =>
        Array.from({ length: Math.min(3, s.count) }, () => ({ ...s, count: 1 })),
    );
    const kept = each.toSorted((x, y) => cost(y) - cost(x)).slice(0, 3);
    return { ...a, when: `${a.when}, died`, at: [3221, 3218, 0], hp: levelForXp(a.xp[3]!), pack: kept, worn: [] };
}

export type Place = 'pack' | 'worn' | 'bank' | 'gone';
/** The account with all it has of `name` in one place, or nowhere; undefined where that cannot be. */
export function moved(a: Account, name: string, to: Place): Account | undefined {
    const is = (s: Slot) => s.name.toLowerCase() === name.toLowerCase();
    const all = [...a.pack, ...a.worn, ...a.bank].filter(is);
    const count = all.reduce((n, s) => n + s.count, 0);
    if (!count) return undefined;
    const id = all[0]!.id;
    const without = (list: Slot[]) => list.filter(s => !is(s));
    const next = {
        ...a,
        when: `${a.when}, ${name} ${to}`,
        pack: without(a.pack),
        worn: without(a.worn),
        bank: without(a.bank),
    };
    const item = { name: all[0]!.name, id, count };
    if (to === 'gone') return next;
    if (to === 'bank') return { ...next, bank: [...next.bank, item] };
    if (to === 'worn') return count === 1 && wearable(item) ? { ...next, worn: [...next.worn, item] } : undefined;
    const slots = stacksAs(id) ? [item] : Array.from({ length: count }, () => ({ ...item, count: 1 }));
    return next.pack.length + slots.length <= 28 ? { ...next, pack: [...next.pack, ...slots] } : undefined;
}
export const withCoins = (a: Account, more: number): Account =>
    more > 0 ? { ...a, bank: [...a.bank, { name: 'Coins', id: 995, count: more }] } : a;

const blank = world().inv('Coins', 1).build().inventory[0]!;
const built = new Map<string, BotWorldState>();
/** The state of the account without its things and Prayer points: a walk through a plan asks for it at every phase. */
function bodyOf({ at: [x, z, level], hp, xp, begun, done }: Account): BotWorldState {
    const key = JSON.stringify([x, z, level, hp, xp, begun, done]);
    const known = built.get(key);
    if (known) return known;
    let w = world()
        .tick(100)
        .player({ at: { x, z, level }, hp, maxHp: levelForXp(xp[SKILLS.indexOf('Hitpoints')]!) })
        .quests({
            ...Object.fromEntries(begun.map(q => [q, 'started' as const])),
            ...Object.fromEntries(done.map(q => [q, 'done' as const])),
        });
    SKILLS.forEach((skill, i) => (w = w.skill(skill, levelForXp(xp[i]!), xp[i])));
    const state = w.build();
    built.set(key, state);
    return state;
}

export function stateOf(a: Account): BotWorldState {
    const state = bodyOf(a);
    return {
        ...state,
        equipment: world()
            .equipment(...a.worn)
            .build().equipment,
        inventory: a.pack.map((item, slot) => ({ ...blank, ...item, slot, optionsWithIndex: optionsOf(item.id) })),
        prayers: {
            ...state.prayers,
            prayerPoints: a.prayer,
            prayerLevel: levelForXp(a.xp[SKILLS.indexOf('Prayer')]!),
        },
    };
}

export const viewOf = (a: Account, purse?: PlanView['purse']): PlanView => {
    const bank = new Map<string, number>();
    for (const { name, count } of a.bank) bank.set(name, (bank.get(name) ?? 0) + count);
    return routeView(stateOf(a), bank, purse);
};
