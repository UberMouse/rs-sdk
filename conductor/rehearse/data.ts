// The game data a rehearsal reads, each table once: configs, what the maps place where, the drop tables and the
// moves of the world index that an act on an npc or a loc makes (a ladder with a question, a gangplank, a ship).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readGameData } from '../../wiki/world/model/families/index';
import { MAPS } from '../../wiki/world/paths';
import { readConfigs } from '../../wiki/world/sources/configs';
import { readDropTables } from '../../wiki/world/sources/droptables';
import { parseMapSquare } from '../../wiki/world/sources/maps';
import { configName, objInfo } from '../lib/packs';
import { WORLD } from '../lib/world-index';

export interface At {
    x: number;
    z: number;
    level: number;
}
type Configs = ReturnType<typeof readConfigs>;
type Config = Record<string, string[]> | undefined;

export const npcs: Configs = readConfigs('npc');
export const locs: Configs = readConfigs('loc');
export const objs: Configs = readConfigs('obj');

export const near = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const OPS = [1, 2, 3, 4, 5];
/** The options a config shows, `op` for npcs and locs, `iop` for held items. */
export const optionsOf = (c: Config, key: 'op' | 'iop' = 'op') =>
    OPS.flatMap(i => {
        const text = c?.[`${key}${i}`]?.[0];
        return text && text !== 'hidden' ? [{ text, opIndex: i }] : [];
    });
export const objName = (o: string) => objInfo(o)?.name ?? o;
export const npcName = (n: string) => npcs.get(n)?.name?.[0] ?? n;
/** One without a name of its own that can be acted on (the cabbage plant) shows its config name (LocConfig.ts). */
export const locName = (l: string) => locs.get(l)?.name?.[0] ?? (optionsOf(locs.get(l)).length ? l : '');
export const npcLevel = (n: string) => Number(npcs.get(n)?.vislevel?.[0] ?? 1);
export const isFood = (o: string) => optionsOf(objs.get(o), 'iop').some(i => i.text === 'Eat');

let byName: Map<string, string> | undefined;
/** The obj of a display name (the first in the packs that is no bank note), in any case. */
export function objNamed(name: string): string | undefined {
    if (!byName) {
        byName = new Map();
        for (const [o, c] of objs) {
            const shown = objName(o).toLowerCase();
            if (!c.certlink && !byName.has(shown)) byName.set(shown, o);
        }
    }
    return byName.get(name.toLowerCase());
}

// ---- the maps ----
interface Placed {
    locs: { name: string; at: At }[];
    objs: { name: string; at: At }[];
}
const squares = new Map<string, Placed>();
function square(mx: number, mz: number): Placed {
    const key = `${mx}_${mz}`;
    let found = squares.get(key);
    if (!found) {
        const file = join(MAPS, `m${key}.jm2`);
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        found = {
            locs: (text ? parseMapSquare(mx, mz, text).locs : []).flatMap(l => {
                const name = configName('loc', l.id);
                return name ? [{ name, at: l.tile }] : [];
            }),
            // `==== OBJ ====`, one `level x z: id count` a line; the world build has no use for them.
            objs: [
                ...(text.split('==== OBJ ====')[1] ?? '').split('====')[0]!.matchAll(/(\d) (\d+) (\d+): (\d+)/g),
            ].flatMap(([, level, x, z, id]) => {
                const name = configName('obj', Number(id));
                return name
                    ? [{ name, at: { x: mx * 64 + Number(x), z: mz * 64 + Number(z), level: Number(level) } }]
                    : [];
            }),
        };
        squares.set(key, found);
    }
    return found;
}
/** What the maps place within `r` (at most 64) tiles of a tile, on its level, nearest first. */
export function placed(kind: keyof Placed, at: At, r: number): { name: string; at: At }[] {
    const keys = new Set([-r, r].flatMap(dx => [-r, r].map(dz => `${(at.x + dx) >> 6} ${(at.z + dz) >> 6}`)));
    return [...keys]
        .flatMap(k => {
            const [mx, mz] = k.split(' ').map(Number);
            return square(mx!, mz!)[kind].filter(p => p.at.level === at.level && near(p.at, at) <= r);
        })
        .sort((a, b) => near(a.at, at) - near(b.at, at));
}

// ---- drops ----
let table: ReturnType<typeof readDropTables> | undefined;
/** The tables ask of a few quests, as for a mould only the Observatory Quest's end brings: read as for an account with none,
 * above ground. */
const NEW_ACCOUNT = {
    varps: new Proxy<Record<string, number>>({}, { get: () => 0 }),
    coord: { level: 0, x: 3200, z: 3200 },
};
/** The chance that a kill of `npc` drops one of `wanted`. Reading the tables takes a second, so on first use. */
export function dropChance(npc: string, wanted: readonly string[]): number {
    table ??= readDropTables(readGameData());
    return 1 - table(npc, NEW_ACCOUNT).pNone(new Set(wanted));
}
/** One of `wanted` as a kill of `npc` that drops any drops it: each as often as the tables have it. `roll` is 0 to 1. */
export function dropOf(npc: string, wanted: readonly string[], roll: number): string | undefined {
    const chances = wanted.map(o => dropChance(npc, [o]));
    let left = roll * chances.reduce((a, b) => a + b, 0);
    return wanted.find((_, i) => (left -= chances[i]!) < 0) ?? wanted[0];
}

// ---- moves ----
/** An act that puts the player elsewhere, from the world index. */
export interface Move {
    /** An option on an npc or a loc, or an item used on a loc. */
    act: { npc: string; op: number } | { loc: string; op: number } | { loc: string; item: string | null };
    at: At;
    lands: At;
    /** Requirement sets, any one of which does. */
    requires: readonly (readonly string[])[];
    /** The answers the move asks for; undefined when the index does not say. */
    say?: readonly string[];
}
let moves: Move[] | undefined;
export function allMoves(): Move[] {
    if (moves) return moves;
    moves = [];
    for (const c of WORLD.connectors) {
        const { config } = WORLD.features[c.feature]!;
        moves.push({ act: { loc: config, op: c.op }, at: c.loc, lands: c.landing, requires: [[]] });
    }
    for (const t of WORLD.transports) {
        const act = t.npc ? { npc: t.npc, op: 1 } : { loc: t.loc!, op: 1 };
        moves.push({ act, at: t.from, lands: t.to, requires: [t.requires] });
    }
    for (const g of WORLD.gates) {
        const lands = g.to ?? g.landings?.[0]?.landing;
        const op = /^[oa]ploc(\d|u)/.exec(g.trigger)?.[1];
        if (!lands || !op) continue;
        const act = op === 'u' ? { loc: g.loc, item: null } : { loc: g.loc, op: Number(op) };
        moves.push({ act, at: g.tile, lands, requires: g.requires });
    }
    for (const { act: a, at, landings, requires } of WORLD.crossings) {
        const base = { at, lands: landings[0]!.tile, requires };
        if (a.kind === 'loc-op') moves.push({ ...base, act: { loc: a.loc, op: a.op }, say: a.choices ?? [] });
        if (a.kind === 'npc-op') moves.push({ ...base, act: { npc: a.npc, op: a.op }, say: a.choices ?? [] });
        if (a.kind === 'item-on-loc') moves.push({ ...base, act: { loc: a.loc, item: 'obj' in a ? a.obj : null } });
    }
    return moves;
}

/** Whether a loadout rule (Entrana's monks) turns away a player who carries (`held`) or wears the obj. */
export function forbidden(rule: string, obj: string, how: 'held' | 'worn'): boolean {
    const by = WORLD.loadoutRules[rule]?.forbidCategories[objInfo(obj)?.category ?? ''];
    return by === 'both' || by === (how === 'held' ? 'carried' : 'worn');
}
