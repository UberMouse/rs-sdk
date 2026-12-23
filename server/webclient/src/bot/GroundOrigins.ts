// Where each ground item came from, as far as the server's zone messages tell: an Iron Man account loses its status
// for good by taking an item another player dropped, and nothing in the item itself says whose it is.
//
// - A private item (the bot's own drop or loot) is sent alone, as an OBJ_ADD behind UPDATE_ZONE_PARTIAL_FOLLOWS.
// - An item for everyone is an OBJ_ADD inside UPDATE_ZONE_PARTIAL_ENCLOSED: a map spawn that respawns, the ashes of a
//   fire, and what a player who died to a monster had on him (no receiver, so no OBJ_REVEAL ever comes for it).
// - Another player's drop is sent to everyone 100 ticks after it was made, as OBJ_REVEAL.
// - A zone that comes into range is reset (UPDATE_ZONE_FULL_FOLLOWS) and all that lies in it is sent as private items
//   are, whoever's it is. What was known of an item from before the reset is kept for as long as it must still hold.
//
// - The bot's own drop is opened to everyone after 100 ticks too (an OBJ_REVEAL naming the bot). From then on the server
//   merges into it what a player who dies there had of the same item, and it is no longer the bot's alone: all the client
//   sees of that is the stack growing (OBJ_COUNT). While it is private only the bot's own drops merge into it.
//
// The server takes the OLDEST visible item of an id on a tile, so one of another player's makes every item of that id
// there his: both are marked.
//
// Shared by the browser client and the lite client; StateCollector publishes it as GroundItem.origin.
import type LinkList from '#/datastruct/LinkList.js';
import type ClientObj from '#/dash3d/ClientObj.js';

/**
 * `own`: sent to this player alone. `public`: put down for everyone while in view. `revealed`: another player's drop, or
 * on one of its tile and id. `unseen`: it lay there when its zone came into range.
 */
export type GroundOrigin = 'own' | 'public' | 'revealed' | 'unseen';

/** A drop is private for this long: before it is over nobody else can have swapped it (Obj.REVEAL). */
const PRIVATE_TICKS = 100;
/** Nothing dropped lies longer than this (drop.rs2). */
const LONGEST_TICKS = 300;

interface Known {
    origin: GroundOrigin;
    count: number;
    /** The tick it was added or revealed. */
    since: number;
    /** The bot's own, open to everyone by now. */
    open?: true;
}

export class GroundOrigins {
    private tick = 0;
    /** The zone (its first tile) reset this tick: what is sent for it is what already lay there. */
    private loading: string | null = null;
    private known = new Map<string, Known>();

    /** PLAYER_INFO: once a tick, before the tick's zone messages. */
    nextTick(): void {
        this.tick++;
        this.loading = null;
        if (this.tick % PRIVATE_TICKS === 0) {
            for (const [key, k] of this.known) {
                if (this.tick - k.since > LONGEST_TICKS) this.known.delete(key);
            }
        }
    }

    /** A new login: ticks passed unseen, so nothing known still holds. */
    clear(): void {
        this.known.clear();
        this.loading = null;
    }

    /** UPDATE_ZONE_FULL_FOLLOWS of the zone whose first tile is (x, z) in the world. */
    zoneReset(level: number, x: number, z: number): void {
        this.loading = zoneKey(level, x, z);
    }

    /** OBJ_ADD of `obj` at world (x, z), before it joins `stack`; `enclosed` inside UPDATE_ZONE_PARTIAL_ENCLOSED. */
    added(obj: ClientObj, level: number, x: number, z: number, enclosed: boolean, stack: LinkList<ClientObj> | null): void {
        const same = sameId(stack, obj.id);
        const key = itemKey(obj.id, level, x, z);
        if (same.some(o => o.origin === 'revealed')) obj.origin = 'revealed';
        else if (enclosed) obj.origin = 'public';
        else if (this.loading !== zoneKey(level, x, z)) obj.origin = 'own';
        else {
            const from = same.length === 0 ? this.recall(key, obj.count) : null;
            obj.origin = from?.origin ?? 'unseen';
            if (from) {
                // still the old item, with its old age; its reveal may have gone by unseen
                if (this.tick - from.since >= PRIVATE_TICKS) from.open = true;
                return;
            }
        }
        // an older one of the bot's on the tile stays open
        const open = same.length > 0 && this.known.get(key)?.open;
        this.known.set(key, { origin: obj.origin, count: obj.count, since: this.tick, ...(open && { open }) });
    }

    /** OBJ_REVEAL of another player's `obj`, before it joins `stack`. */
    revealed(obj: ClientObj, level: number, x: number, z: number, stack: LinkList<ClientObj> | null): void {
        for (const o of [obj, ...sameId(stack, obj.id)]) o.origin = 'revealed';
        this.known.set(itemKey(obj.id, level, x, z), { origin: 'revealed', count: obj.count, since: this.tick });
    }

    /** OBJ_REVEAL of the bot's own drop of `id`: it lies there for everyone now. */
    opened(id: number, level: number, x: number, z: number): void {
        const k = this.known.get(itemKey(id, level, x, z));
        if (k?.origin === 'own') k.open = true;
    }

    /** OBJ_COUNT: the stack grew where it lies. */
    counted(obj: ClientObj, level: number, x: number, z: number, stack: LinkList<ClientObj> | null): void {
        const k = this.known.get(itemKey(obj.id, level, x, z));
        if (k?.open) this.revealed(obj, level, x, z, stack);
        else if (k) k.count = obj.count;
    }

    /** OBJ_DEL, with `stack` as it is after it. */
    removed(id: number, level: number, x: number, z: number, stack: LinkList<ClientObj> | null): void {
        if (sameId(stack, id).length === 0) this.known.delete(itemKey(id, level, x, z));
    }

    /** What was known of the one item of `key` before its zone was reset, if it must still be that item. */
    private recall(key: string, count: number): Known | null {
        const k = this.known.get(key);
        if (!k) return null;
        const age = this.tick - k.since;
        if (k.origin === 'revealed') return age <= LONGEST_TICKS ? k : null;
        if (k.count !== count) return null;
        // Past the private time another player may have taken it and lost one of his there; the same stack size is
        // proof enough, a lone item is not.
        return age < PRIVATE_TICKS || (k.origin === 'own' && count > 1 && age <= LONGEST_TICKS) ? k : null;
    }
}

const zoneKey = (level: number, x: number, z: number) => `${level},${x >> 3},${z >> 3}`;
const itemKey = (id: number, level: number, x: number, z: number) => `${id}@${level},${x},${z}`;

function sameId(stack: LinkList<ClientObj> | null, id: number): ClientObj[] {
    const out: ClientObj[] = [];
    if (stack) for (let o = stack.head(); o !== null; o = stack.next()) if (o.id === id) out.push(o);
    return out;
}
