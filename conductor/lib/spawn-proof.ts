// The proof that the map laid an item: another player's lying alone on the item's own spawn tile looks exactly like the
// spawn (./ground-owner.ts), and one take of it ends an Iron Man account's status for good. An item that has to come
// off the ground and can be traded (PROVEN_ONLY there) is taken only with one of the two:
//
// - It has lain there alone for PROVEN_TICKS in one unbroken watch. What a hand drops is gone after 300 ticks (drop.rs2)
//   and what a death leaves after 200 (death.rs2); only a table keeps one for 1,000 (tables.rs2), and no tile of the list
//   has one.
// - It came up on the tile while the bot watched it empty, put down for everyone and not opened as a drop is, with no other
//   player in view and no bones on the tile (who dies to a monster leaves what he had for everyone).
//
// The watch is broken, and starts again, by a tick without a state, another login's clock, another floor, the item out of
// what the client is sent, a second one or a stack on the tile, bones there, and the build area moving, which sends every
// zone anew. It runs with every state of the process, so a talk beside the tile counts towards it.
import type { BotWorldState } from '../../sdk/types';
import { provenTiles, type WatchedItem } from './ground-owner';
import { chebyshev } from './util';

/** The longest a hand's drop lies there, and ten for the ticks a client may be late. */
export const PROVEN_TICKS = 310;
/** The client is sent ground items within 15 tiles. */
const SEEN_TILES = 14;

interface Watch {
    /** The first tick of the unbroken watch of the lone item; null while the tile is empty. */
    since: number | null;
    /** It came up before the bot's eyes. */
    born: boolean;
}

/** The floor and the build area's first tile. */
const areaOf = (s: BotWorldState) => {
    const p = s.player!;
    return `${p.level},${p.worldX - (p.x >> 7)},${p.worldZ - (p.z >> 7)}`;
};

/** Marks the ground items of one bot's states, fed in order, that are proven the map's. Where it marks nothing it returns the state as it is. */
export function spawnProof(): (s: BotWorldState) => BotWorldState {
    const watches = new Map<string, Watch>();
    let last: BotWorldState | null = null;
    let marked: BotWorldState | null = null;

    return s => {
        if (s === last) return marked!;
        if (!s.player) {
            watches.clear();
            last = null;
            return s;
        }
        const passed = last ? s.tick - last.tick : Infinity;
        const alone = s.nearbyPlayers.length === 0 && last?.nearbyPlayers.length === 0;
        if (!s.tickEnd || passed < 0 || passed > 1 || areaOf(s) !== areaOf(last!)) watches.clear();
        last = s;
        marked = s;
        const proven = new Set<WatchedItem>();
        const me = { x: s.player.worldX, z: s.player.worldZ };
        for (const t of provenTiles(s.player.level)) {
            const key = `${t.id}@${t.x},${t.z}`;
            const on = s.groundItems.filter(g => g.x === t.x && g.z === t.z);
            const lying = on.filter(g => g.id === t.id);
            const item = lying[0];
            if (!s.tickEnd || chebyshev(me, t) > SEEN_TILES || on.some(g => g.name === 'Bones')) {
                watches.delete(key);
                continue;
            }
            if (!item) {
                watches.set(key, { since: null, born: false });
                continue;
            }
            if (lying.length > 1 || item.count !== 1 || item.origin === undefined || item.origin === 'revealed') {
                watches.delete(key);
                continue;
            }
            let w = watches.get(key);
            if (!w || w.since === null) {
                w = { since: s.tick, born: w !== undefined && item.origin === 'public' && alone };
                watches.set(key, w);
            }
            if (w.born || s.tick - w.since! >= PROVEN_TICKS) proven.add(item);
        }
        if (proven.size)
            marked = {
                ...s,
                groundItems: s.groundItems.map((g): WatchedItem => (proven.has(g) ? { ...g, proven: true } : g)),
            };
        return marked;
    };
}
