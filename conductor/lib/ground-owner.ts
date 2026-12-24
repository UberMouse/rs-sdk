// Whose a ground item is: taking one another player dropped, or carried when he died, ends an Iron Man account's status
// for good (learnings/ironman.md), and the server says so in one game message after the fact. The client tells apart
// what the server sends differently (GroundItem.origin, server/webclient/src/bot/GroundOrigins.ts); this decides on it.
//
// The strict side is taken: what cannot be told is left. What stays uncovered is another player's item on the map spawn
// tile of the same item: dropped there before the bot came and lying alone while the spawn is taken, it is sent to the
// client exactly as the spawn is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState, GroundItem } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { configId, configName, objInfo } from './packs';

/** Quest items the server lets an Iron Man take from anyone (IRONMAN_PARTNER_QUEST_ITEMS, engine/entity/Ironman.ts). */
const PARTNER_ITEMS: ReadonlySet<string> = new Set([
    'phoenixkey2',
    'arravshield1',
    'arravshield2',
    'arravcertificate',
    'misc_key',
    'grip_keys',
    'petecandlestick',
]);

type Tile = Pick<GroundItem, 'id' | 'x' | 'z'>;

/**
 * Map spawns of items that can be traded and that no shop has, by config name: one is taken off these tiles only, and only
 * once it is proven the map's (./spawn-proof.ts).
 */
const PROVEN_ONLY: Readonly<Record<string, readonly { x: number; z: number; level: number }[]>> = {
    // Grew's island in the Feldip Hills, one for the ogre potion of Watchtower
    jangerberries: [
        { x: 2510, z: 3090, level: 0 },
        { x: 2512, z: 3080, level: 0 },
        { x: 2516, z: 3086, level: 0 },
        { x: 2517, z: 3082, level: 0 },
    ],
    // Lumbridge Swamp, for the sled's wax of Troll Romance and the lighthouse's torch of Horror from the Deep
    swamp_tar: [
        { x: 3164, z: 3169, level: 0 },
        { x: 3164, z: 3180, level: 0 },
        { x: 3164, z: 3187, level: 0 },
        { x: 3170, z: 3167, level: 0 },
        { x: 3171, z: 3177, level: 0 },
        { x: 3171, z: 3191, level: 0 },
        { x: 3173, z: 3166, level: 0 },
        { x: 3173, z: 3178, level: 0 },
        { x: 3179, z: 3190, level: 0 },
        { x: 3181, z: 3193, level: 0 },
        { x: 3182, z: 3165, level: 0 },
        { x: 3183, z: 3180, level: 0 },
        { x: 3185, z: 3161, level: 0 },
        { x: 3189, z: 3163, level: 0 },
        { x: 3191, z: 3162, level: 0 },
        { x: 3193, z: 3181, level: 0 },
        { x: 3194, z: 3168, level: 0 },
    ],
};
let proofTiles: (Tile & { level: number })[] | undefined;
/** The tiles of a floor whose item is watched for the proof. */
export const provenTiles = (level: number): readonly Tile[] =>
    (proofTiles ??= Object.entries(PROVEN_ONLY).flatMap(([config, tiles]) =>
        tiles.map(t => ({ ...t, id: configId('obj', config)! })),
    )).filter(t => t.level === level);

/**
 * A ground item as the conductor's states hold it. `hidden`: another player's drop on its tile, which nobody is shown yet,
 * may open within the ticks a take needs to reach the server (./hidden-drops.ts): one was `made` there at the right time,
 * or the tile was `unwatched` then.
 */
export interface WatchedItem extends GroundItem {
    hidden?: 'made' | 'unwatched';
    /** The map laid it (./spawn-proof.ts). */
    proven?: true;
}

const itemConfig = (id: number) => configName('obj', id)?.replace(/^cert_/, '');
const anyones = (config: string | undefined) => !!config && PARTNER_ITEMS.has(config);
/** What cannot be traded is never shown to anyone but its owner. */
const untradeable = (config: string | undefined) => !!config && objInfo(config)?.tradeable === false;
/** Another player's item of `id` never costs the bot anything: it is never shown to it, or it may be taken. */
export const staysHidden = (id: number): boolean => anyones(itemConfig(id)) || untradeable(itemConfig(id));

const spawnKey = (id: number, level: number, x: number, z: number) => `${id}@${level},${x},${z}`;
/** The item spawns of a map square (its file's OBJ section), item and tile to stack size. A square is read once, when asked for. */
const squares = new Map<string, Map<string, number>>();

function spawnsOf(mx: number, mz: number): Map<string, number> {
    const name = `m${mx}_${mz}`;
    let spawns = squares.get(name);
    if (spawns) return spawns;
    squares.set(name, (spawns = new Map()));
    let text: string;
    try {
        text = readFileSync(join(REPO_ROOT, `server/content/maps/${name}.jm2`), 'latin1');
    } catch {
        // a square with no map has no spawns
        return spawns;
    }
    const at = text.indexOf('==== OBJ ====');
    if (at < 0) return spawns;
    for (const line of text.slice(at).split('\n').slice(1)) {
        if (line.startsWith('====')) break;
        const m = line.match(/^(\d+) (\d+) (\d+): (\d+)(?: (\d+))?/);
        if (!m) continue;
        const [level, lx, lz, id, count] = m.slice(1).map(v => Number(v ?? 1)) as [
            number,
            number,
            number,
            number,
            number,
        ];
        spawns.set(spawnKey(id, level, mx * 64 + lx, mz * 64 + lz), count);
    }
    return spawns;
}

/** How many of the item the map spawns on the tile, or undefined where it spawns none. */
export const mapSpawn = (level: number, i: Tile): number | undefined =>
    spawnsOf(i.x >> 6, i.z >> 6).get(spawnKey(i.id, level, i.x, i.z));

/**
 * Why the bot must not take the item of `at`'s id on its tile, or null when it may. The server takes the oldest one of an
 * id on a tile, whichever is meant, so every one there counts. An item with no `origin` (a client older than the field)
 * is let through here; `strict`, which the live driver asks for, refuses it, and a take of what no longer lies there:
 * another player's may by the time the server reads it.
 */
export function takeRefusal(s: BotWorldState, at: Tile, strict = false): string | null {
    const there = s.groundItems.filter(g => g.id === at.id && g.x === at.x && g.z === at.z);
    if (there.length === 0) return strict ? `nothing of the kind lies at (${at.x},${at.z}) any more` : null;
    const what = `${there[0]!.name} at (${at.x},${at.z})`;
    const hidden = (there as WatchedItem[]).find(g => g.hidden)?.hidden;
    if (hidden) return `${what}: another player's drop may open on its tile now (${hidden})`;
    if (there.every(g => g.origin === 'own')) return null;
    const config = itemConfig(at.id);
    if (anyones(config)) return null;
    if (there.some(g => g.origin === 'revealed')) return `${what} is another player's drop`;
    if (there.some(g => g.origin === undefined))
        return strict ? `${what}: the client does not say whose it is, restart it on this code` : null;
    if (untradeable(config)) return null;
    const level = s.player?.level ?? 0;
    // Who dies leaves bones for everyone, on top of what he carried: a pile with some is no spawn.
    const grave = s.groundItems.some(
        g =>
            g.x === at.x &&
            g.z === at.z &&
            g.name === 'Bones' &&
            g.origin !== 'own' &&
            mapSpawn(level, g) === undefined,
    );
    if (grave) return `${what} lies where a player may have died`;
    const tiles = config === undefined ? undefined : PROVEN_ONLY[config];
    if (tiles) {
        if (!tiles.some(t => t.x === at.x && t.z === at.z && t.level === level))
            return `${what}: taken only off its spawn tiles`;
        if (!(there as WatchedItem[]).every(g => g.proven))
            return `${what}: not proven the map's yet, another player may have dropped it`;
    }
    const spawned = mapSpawn(level, at);
    if (spawned !== undefined) {
        if (there.length === 1 && there[0]!.count === spawned) return null;
        return `${what}: more lies there than the map spawns, so some of it is another player's`;
    }
    // a fire that burns out leaves its ashes to everyone
    if (there[0]!.name === 'Ashes' && there.every(g => g.origin !== 'unseen')) return null;
    return `${what} may be another player's: it was not dropped for the bot, and the map spawns none there`;
}

/** The bot may take the item: no other player's, as far as can be told. */
export const mayTake = (s: BotWorldState, at: Tile): boolean => takeRefusal(s, at) === null;
