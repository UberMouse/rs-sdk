// Whose a ground item is: taking one another player dropped, or carried when he died, ends an Iron Man account's status
// for good (learnings/ironman.md), and the server says so in one game message after the fact. The client tells apart
// what the server sends differently (GroundItem.origin, server/webclient/src/bot/GroundOrigins.ts); this decides on it.
//
// The strict side is taken: what cannot be told is left. What stays uncovered is another player's item on the map spawn
// tile of the same item: dropped there before the bot came and lying alone while the spawn is taken, it is sent to the
// client exactly as the spawn is. For a Bucket and a Tinderbox that is covered too (`needsProof`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState, GroundItem } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { configName, objInfo } from './packs';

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
 * A ground item as the conductor's states hold it. `hidden`: another player's drop on its tile, which nobody is shown yet,
 * may open within the ticks a take needs to reach the server (./hidden-drops.ts): one was `made` there at the right time,
 * or the tile was `unwatched` then.
 */
export interface WatchedItem extends GroundItem {
    hidden?: 'made' | 'unwatched';
    /** One of `WATCHED` that is the map's own for certain, with nobody near who could put another in its place (./hidden-drops.ts). */
    proven?: true;
}

/**
 * What a map spawn is taken of only once it is proven to be the spawn (./hidden-drops.ts), and never on its looks: the
 * containers and tools everybody drops, picked up where the shops have none (plans/lib/off-ground.ts).
 */
const WATCHED: ReadonlySet<string> = new Set(['bucket_empty', 'tinderbox']);
export const needsProof = (id: number): boolean => WATCHED.has(itemConfig(id) ?? '');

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
    const spawned = mapSpawn(level, at);
    if (spawned !== undefined) {
        if (there.length === 1 && there[0]!.count === spawned)
            return needsProof(at.id) && !(there[0] as WatchedItem).proven
                ? `${what} is not known to be the map's own yet: watched until it has lain there longer than a drop can`
                : null;
        return `${what}: more lies there than the map spawns, so some of it is another player's`;
    }
    // a fire that burns out leaves its ashes to everyone
    if (there[0]!.name === 'Ashes' && there.every(g => g.origin !== 'unseen')) return null;
    return `${what} may be another player's: it was not dropped for the bot, and the map spawns none there`;
}

/** The bot may take the item: no other player's, as far as can be told. */
export const mayTake = (s: BotWorldState, at: Tile): boolean => takeRefusal(s, at) === null;
