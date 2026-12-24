// What was done, to what, and whether that is the act a quest fact names; items and locs as a task or a script names them.
import type { Act } from '../../wiki/world/quest-facts/types';
import { configId } from '../lib/packs';
import { type At, locName, locs, near, npcs, objName, objs, optionsOf } from './data';

export interface Live {
    npc: string;
    at: At;
    /** Game time it is gone at. */
    until: number;
    /** On the bot. */
    fights: boolean;
}
/** What the player did, to what. */
export type Did =
    | { k: 'npc'; npc: string; op: number; at: At }
    | { k: 'loc'; loc: string; op: number; at: At }
    | { k: 'item'; obj: string; op: number }
    | { k: 'ground'; obj: string }
    | { k: 'kill'; npc: string }
    | { k: 'use'; item: string; on: { npc: string } | { loc: string; at: At } | { obj: string } };

export const VIEW = 14;
/** Game time a killed npc of the map is gone for. */
export const RESPAWN = 60;

export const re = (s: unknown) => new RegExp(String(s), 'i');
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const countIn = (bag: ReadonlyMap<string, number>, name: string) =>
    [...bag].reduce((n, [o, k]) => n + (same(objName(o), name) ? k : 0), 0);
/** An item as a task names it: an exact name, a pattern, or an id. */
export const pat = (i: string | { name?: string; id?: number }) => {
    const name = typeof i === 'string' ? i : i.name;
    return (o: string) =>
        name === undefined ? configId('obj', o) === (i as { id: number }).id : re(name).test(objName(o));
};
/** A config a fact names: itself, or (`_x`) one of its category. */
export const isOf = (configs: typeof npcs, fact: string, name: string) =>
    fact.startsWith('_') ? configs.get(name)?.category?.[0] === fact.slice(1) : fact === name;

/** The op of an npc's option a task names by its text; 0 for one it does not have. */
export const opOf = (n: Live, option: unknown) =>
    optionsOf(npcs.get(n.npc)).find(o => re(option ?? '^Talk').test(o.text))?.opIndex ?? 0;

/** A script may name the tile a door opens onto (Baxtorian's second door): a loc of the same config a tile off is it. */
export const beside = (a: At, b: At) => a.level === b.level && near(a, b) <= 1;

/** Whether what was done is the act a fact names. */
export function fits(a: Act, d: Did): boolean {
    if (a.k !== d.k) return false;
    if (a.k === 'npc' && d.k === 'npc') return isOf(npcs, a.npc, d.npc) && a.op === d.op;
    if (a.k === 'kill' && d.k === 'kill') return isOf(npcs, a.npc, d.npc);
    if (a.k === 'loc' && d.k === 'loc')
        return isOf(locs, a.loc, d.loc) && a.op === d.op && (!a.at || beside(a.at, d.at));
    if (a.k === 'item' && d.k === 'item') return isOf(objs, a.obj, d.obj) && a.op === d.op;
    if (a.k === 'ground' && d.k === 'ground') return a.obj === d.obj;
    if (a.k !== 'use' || d.k !== 'use' || (a.items && !a.items.includes(d.item))) return false;
    if ('npc' in a.on) return 'npc' in d.on && isOf(npcs, a.on.npc, d.on.npc);
    if ('loc' in a.on) return 'loc' in d.on && isOf(locs, a.on.loc, d.on.loc) && (!a.on.at || beside(a.on.at, d.on.at));
    return 'obj' in a.on && 'obj' in d.on && a.on.obj === d.on.obj;
}
/** Whether the act of a fact is on the same target, whatever the option. */
export const about = (a: Act, d: Did): boolean =>
    (d.k !== 'npc' && d.k !== 'loc' && fits(a, d)) ||
    (d.k === 'npc' && a.k === 'npc' && isOf(npcs, a.npc, d.npc)) ||
    (d.k === 'loc' && a.k === 'loc' && isOf(locs, a.loc, d.loc));

/** The open form of a closed cupboard, chest, drawer or manhole: as its config names it, or as they are named. */
export const otherOf = (loc: string): string | undefined => {
    // A door is gone through, not looked into (see wentThrough).
    if (/^(door|gate)$/i.test(locName(loc))) return undefined;
    if (locs.has(`${loc}_open`)) return `${loc}_open`;
    if (!/closed|shut/.test(`${loc} ${locs.get(loc)?.category?.[0] ?? ''}`)) return undefined;
    const named = locs.get(loc)?.param?.flatMap(p => /_other,(\w+)$/.exec(p)?.[1] ?? [])[0];
    const guess = loc.replace(/closed|shut/, 'open');
    return named ?? (guess !== loc && locs.has(guess) ? guess : undefined);
};
export const slot = (o: string) => objs.get(o)?.wearpos?.[0];
/** The worn slot of an obj, by the config's name for it. */
const SLOTS: Record<string, number> = {
    hat: 0,
    back: 1,
    front: 2,
    righthand: 3,
    torso: 4,
    lefthand: 5,
    legs: 7,
    hands: 9,
    feet: 10,
    ring: 12,
    quiver: 13,
};
export const slotOf = (o: string) => SLOTS[slot(o) ?? ''];
