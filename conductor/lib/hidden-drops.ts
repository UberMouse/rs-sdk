// Another player's drop lies hidden for 99 ticks and then opens to everyone (Obj.turn, server/engine). The server gives a
// take the oldest open item of its id on the tile, so a take sent for the bot's own bones on the last look before older
// ones open, and read after it, takes those: the end of an Iron Man's status. Nothing shows the drop before that, but what
// made it shows: a monster that leaves the list drops on its south-west tile in that same tick, and a player drops where he
// stands. On the public server 131 of 144 openings seen on 2026-12-23 had one of the two on their tile exactly 99 ticks
// before (13 had none in the recording, which misses ticks between tasks).
//
// `dropWatch` keeps those tiles, and marks a ground item (`hidden`) while a drop on its tile may be about to open.
// takeRefusal (./ground-owner.ts) refuses a marked one: a bot's own drop is private for as long, so it is taken later.
import type { BotWorldState, GroundItem, NearbyNpc } from '../../sdk/types';
import { mapSpawn, staysHidden, type WatchedItem } from './ground-owner';
import { chebyshev } from './util';

/** Ticks from a drop to its opening: Obj.REVEAL is 100, and the tick it is made in counts. */
export const OPENS_AFTER_TICKS = 99;
/** How late the server may read a take: on the public server 1 tick in one of four clicks, never more in 84. */
export const LATE_TICKS = 6;
/** The slack for a tick misread by one or two; an opening that came shows, and is refused for itself. */
const SLACK_TICKS = 2;
/** An arrow lands this long after the shot (inv_dropitem_delayed). */
const FLIGHT_TICKS = 4;
const HISTORY_TICKS = OPENS_AFTER_TICKS + SLACK_TICKS + FLIGHT_TICKS;
/** The client is sent NPCs within 15 tiles; within this many one cannot have left the list by its distance. */
export const WATCH_TILES = 13;
/** States at most this far apart are one watch: what left between them did so on any of those ticks. */
const GAP_TICKS = 5;

const AMMO = /arrow|bolt|dart|knife|javelin|thrownaxe/i;

interface Look {
    x: number;
    z: number;
    level: number;
    /** Another player is in view. */
    company: boolean;
    /** Tiles another player's drop may have been made on. */
    drops: Set<string>;
    /** Tiles of what other players fight: their arrows fall there. */
    shots: Set<string>;
    /** Ids of other players' items lying open, and those that may be. */
    theirs: Set<number>;
    maybeTheirs: Set<number>;
}

const tileKey = (x: number, z: number) => `${x},${z}`;
/** What the server calls the NPC's coordinate, where it drops. */
const npcTile = (n: NearbyNpc) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
const ownOn = (s: BotWorldState, key: string) =>
    s.groundItems.reduce((n, g) => n + (g.origin === 'own' && tileKey(g.x, g.z) === key ? g.count : 0), 0);

/** The tiles a monster died on between two states, but for one whose drop came to the bot. */
function deaths(before: BotWorldState, now: BotWorldState, me: { x: number; z: number }): string[] {
    const listed = new Set(now.nearbyNpcs.map(n => n.index));
    const gone = before.nearbyNpcs
        .filter(n => !listed.has(n.index))
        .map(npcTile)
        .filter(t => chebyshev(me, t) <= WATCH_TILES)
        .map(t => tileKey(t.x, t.z));
    return gone.filter(key => gone.filter(other => other === key).length > 1 || ownOn(now, key) <= ownOn(before, key));
}

/**
 * Marks the ground items of one bot's states, fed in order, that must not be taken now: a drop another player made on the
 * tile is due to open. Where the bot was not watching the tile when it would have been made (it had not arrived, or its
 * process began since), that is taken as so only for an id of which other players' items lie about: they leave it lying.
 * Alone it marks nothing, and returns the state as it is.
 */
export function dropWatch(): (s: BotWorldState) => BotWorldState {
    const looks = new Map<number, Look>();
    let last: BotWorldState | null = null;
    let marked: BotWorldState | null = null;

    const look = (s: BotWorldState): void => {
        const p = s.player!;
        const level = p.level;
        const me = { x: p.worldX, z: p.worldZ };
        // Another login's clock.
        if (last && s.tick < last.tick) {
            looks.clear();
            last = null;
        }
        const joined = last !== null && s.tick - last.tick <= GAP_TICKS && last.player?.level === level;
        const drops = new Set(joined ? deaths(last!, s, me) : []);
        const shots = new Set<string>();
        for (const o of s.nearbyPlayers) {
            drops.add(tileKey(o.x, o.z));
            const foe = o.combatTargetType === 'npc' && s.nearbyNpcs.find(n => n.index === o.combatTargetIndex);
            if (foe) shots.add(tileKey(npcTile(foe).x, npcTile(foe).z));
        }
        const theirs = new Set<number>();
        const maybeTheirs = new Set<number>();
        for (const g of s.groundItems) {
            if (g.origin === 'revealed') theirs.add(g.id);
            else if (g.origin !== 'own' && mapSpawn(level, g) === undefined) maybeTheirs.add(g.id);
        }
        // Published again within the tick: what is new in it joins what the tick had.
        const again = joined && last!.tick === s.tick;
        if (again) for (const key of looks.get(s.tick)?.drops ?? []) drops.add(key);
        // The ticks no state came for are watched as well as this one.
        for (let tick = joined && !again ? last!.tick + 1 : s.tick; tick <= s.tick; tick++)
            looks.set(tick, { ...me, level, company: s.nearbyPlayers.length > 0, drops, shots, theirs, maybeTheirs });
        for (const tick of looks.keys()) if (tick < s.tick - HISTORY_TICKS) looks.delete(tick);
    };

    const due = (s: BotWorldState, g: GroundItem): WatchedItem['hidden'] => {
        const level = s.player!.level;
        // The spawn is the oldest of its id on its tile (Zone.objs), so a take gets it whatever opens.
        if (g.origin !== 'own' && mapSpawn(level, g) !== undefined) return undefined;
        const key = tileKey(g.x, g.z);
        const ammo = AMMO.test(g.name);
        const first = s.tick - OPENS_AFTER_TICKS - SLACK_TICKS;
        let blind = false;
        for (let made = first - (ammo ? FLIGHT_TICKS : 0); made <= s.tick - OPENS_AFTER_TICKS + LATE_TICKS; made++) {
            const l = looks.get(made);
            if (l?.drops.has(key) || (ammo && l?.shots.has(key))) return 'made';
            if (made >= first && (!l || l.level !== level || chebyshev(l, g) > WATCH_TILES)) blind = true;
        }
        if (!blind) return undefined;
        const all = [...looks.values()];
        const company = all.some(l => l.company);
        return all.some(l => l.theirs.has(g.id) || (company && l.maybeTheirs.has(g.id))) ? 'unwatched' : undefined;
    };

    return s => {
        if (s === last) return marked!;
        if (!s.player) return s;
        look(s);
        last = s;
        marked = s;
        const known = [...looks.values()];
        if (!known.some(l => l.company || l.theirs.size > 0)) return s;
        let any = false;
        const groundItems = s.groundItems.map((g): WatchedItem => {
            if (g.origin !== 'own' && g.origin !== 'public') return g;
            const hidden = staysHidden(g.id) ? undefined : due(s, g);
            if (!hidden) return g;
            any = true;
            return { ...g, hidden };
        });
        if (any) marked = { ...s, groundItems };
        return marked;
    };
}
