// Config names and ids: the content packs (server/content/pack/<kind>.pack, one `id=name` line per config; ids are
// the same in every checkout) and the obj configs' display names, categories and stack flag. The world index names
// locs, npcs and objs by config name, the state by id and display name; actions/cross.ts and lib/account.ts read
// between the two through here. Each table is read once, on first use.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readConfigs } from '../../wiki/world/sources/configs';
import { REPO_ROOT } from './env';

/** `interface` names components as `<interface>:<component>`. */
type PackKind = 'obj' | 'loc' | 'npc' | 'interface' | 'varp' | 'seq';

interface Pack {
    names: Map<number, string>;
    ids: Map<string, number>;
}

const packs = new Map<PackKind, Pack>();

/** The content pack of `kind`, which pack() reads (and throws on when it is not there). */
export const packFile = (kind: PackKind): string => join(REPO_ROOT, `server/content/pack/${kind}.pack`);

function pack(kind: PackKind): Pack {
    let p = packs.get(kind);
    if (p) return p;
    p = { names: new Map(), ids: new Map() };
    for (const line of readFileSync(packFile(kind), 'utf8').split('\n')) {
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const [id, name] = [Number(line.slice(0, eq)), line.slice(eq + 1).trim()];
        p.names.set(id, name);
        p.ids.set(name, id);
    }
    packs.set(kind, p);
    return p;
}

/** The config name of an id (`1438` -> `air_talisman`), or undefined for an id the pack does not list. */
export const configName = (kind: PackKind, id: number): string | undefined => pack(kind).names.get(id);

/** The id of a config name, or undefined for a name the pack does not list. */
export const configId = (kind: PackKind, name: string): number | undefined => pack(kind).ids.get(name);

/** What the obj configs say of an obj, by config name. */
export interface ObjInfo {
    /** Its display name, as the state's inventory and bank name it (`Air talisman`). */
    name: string;
    category?: string;
    stackable: boolean;
    /** False for `tradeable=no`: its drops are never shown to another player. */
    tradeable: boolean;
    /** Its base value in coins (shops price from it); 1 when the config names none. */
    cost: number;
    /** Its pack options (`iop2=Wield`), by the index an op names. */
    options: { text: string; opIndex: number }[];
}

let objs: Map<string, ObjInfo> | undefined;

/** The obj config `obj`'s display name, category and stack flag, or undefined for no such config. */
export function objInfo(obj: string): ObjInfo | undefined {
    if (!objs) {
        objs = new Map();
        for (const [name, c] of readConfigs('obj')) {
            const category = c.category?.[0];
            objs.set(name, {
                name: c.name?.[0] ?? name,
                ...(category && { category }),
                stackable: c.stackable?.[0] === 'yes',
                tradeable: c.tradeable?.[0] !== 'no',
                cost: Number(c.cost?.[0] ?? 1),
                options: [1, 2, 3, 4, 5].flatMap(opIndex => {
                    const text = c[`iop${opIndex}`]?.[0];
                    return text ? [{ text, opIndex }] : [];
                }),
            });
        }
    }
    return objs.get(obj);
}

/** Whether the obj configs say an item stacks; false for an id they do not list. */
export function stacks(id: number): boolean {
    const obj = configName('obj', id);
    return obj !== undefined && objInfo(obj)?.stackable === true;
}

let stackNames: Set<string> | undefined;
/** Whether an item of that display name stacks. */
export function stacksNamed(name: string): boolean {
    // any lookup reads the table
    if (!stackNames) {
        objInfo('coins');
        stackNames = new Set([...objs!.values()].filter(o => o.stackable).map(o => o.name.toLowerCase()));
    }
    return stackNames.has(name.toLowerCase());
}

let blockers: Set<number> | undefined;

/**
 * An npc type (NearbyNpc.id) whose config says `blockwalk=all`: players cannot walk through it. The engine's default
 * is `npc` (NpcType.blockwalk), which blocks other npcs only, so a player walks through a cow or a guard.
 */
export function npcBlocksPlayers(id: number): boolean {
    if (!blockers) {
        blockers = new Set();
        for (const [name, c] of readConfigs('npc')) {
            const npcId = c.blockwalk?.[0] === 'all' ? configId('npc', name) : undefined;
            if (npcId !== undefined) blockers.add(npcId);
        }
    }
    return blockers.has(id);
}
