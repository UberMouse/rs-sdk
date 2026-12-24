// Another player's drop lies hidden for 99 ticks and then opens to everyone (Obj.turn, server/engine). The server gives a
// take the oldest open item of its id on the tile, so a take sent for the bot's own bones on the last look before older
// ones open, and read after it, takes those: the end of an Iron Man's status. Nothing shows the drop before that, but what
// made it shows: a monster that leaves the list drops on its south-west tile in that same tick, and a player drops where he
// stands. On the public server 131 of 144 openings seen on 2026-12-23 had one of the two on their tile exactly 99 ticks
// before (13 had none in the recording, which misses ticks between tasks).
//
// `dropWatch` keeps those tiles, and marks a ground item (`hidden`) while a drop on its tile may be about to open.
// takeRefusal (./ground-owner.ts) refuses a marked one: a bot's own drop is private for as long, so it is taken later.
//
// A death or a player seen on the tile always counts, with nobody else ever in view as well: who did the most damage to
// what the bot finished may have left before it came. What was not seen counts only once there is a sign of anybody: a tick
// the tile was out of view, on another floor, before the bot came or its process began, or that no state came for. Ticks
// the process knows nothing of (before its start, another login's clock, more than GAP_TICKS without a state) are such a
// sign themselves: whoever was there is not known to have been. That leaves one gap: a player who killed or dropped there
// and left before the bot came, less than 99 ticks ago, while its process watched elsewhere.
//
// A map spawn is the oldest of its id on its tile whenever it lies there: the world puts it in its zone at the start, and
// one that is taken stays in its place in the list, only inactive, so back again it goes before every drop (Zone.removeObj
// unlinks drops alone, Zone.addObj adds none but them). While it is gone a take gets the oldest open drop. Others take it as
// they like, so a death on its tile counts for it as for any item. A player who stood there does not, nor what was not
// seen: he comes for the spawn, and a contested one would never be taken.
//
// For a Bucket or a Tinderbox (ground-owner.ts needsProof) that is not enough: one another player lost on the spawn's tile
// while the spawn is taken looks just like it. Two things prove the spawn, and the tile is watched for them, on every tick,
// from within WATCH_TILES:
// - It has lain there for longer than any drop does. From the hand that is 300 ticks (drop.rs2; on the public server 299, as
//   often as it was seen), a kill's or a dead player's 200. Only what is used on a table lies 1,000 (tables.rs2), and none of the
//   spawns the plans go to (plans/lib/off-ground.ts) is on one. The two do not stack, so no later drop makes an older one last.
// - It came up on the empty tile for everyone at once with no other player in view. Only a dead player's things do so
//   too, and he has lain dying on that tile for the 4 ticks before (death.rs2).
// Neither goes by the client's `origin` alone: that is worked out anew when a zone is sent again. And it is taken only with nobody
// within RIVAL_TILES and nobody seen on its tile for as long as a drop of his would still be hidden: were the spawn taken
// under the bot's click, nothing else could be there for the server to give, however late it reads the click.
import type { BotWorldState, GroundItem, NearbyNpc } from '../../sdk/types';
import { mapSpawn, needsProof, staysHidden, type WatchedItem } from './ground-owner';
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
/** Between states further apart than this, what left the list may have done anything. */
const GAP_TICKS = 5;
/** The bot fought a monster it had as its target this recently: a dying one drops the target a few ticks before it goes. */
const FOUGHT_TICKS = 10;

/** What a bow or a throw leaves on the ground, wherever the target stood. The Knife that cuts logs is none. */
const isAmmo = (g: { name: string }) => /arrow|bolt|dart|knife|javelin|thrownaxe/i.test(g.name) && g.name !== 'Knife';

interface Look {
    x: number;
    z: number;
    level: number;
    /** The state of the tick before was seen as well, so a death on this one shows. */
    whole: boolean;
    /** A sign of another player: one in view, something of his on the ground, or a monster gone that the bot did not kill. */
    company: boolean;
    /** Tiles another player's drop may have been made on. */
    drops: Set<string>;
}

const tileKey = (t: { x: number; z: number }) => `${t.x},${t.z}`;
/** The longest a drop lies there: one from the hand (drop.rs2). */
const LIES_TICKS = 300;
/** Lying for this long under the bot's eyes, an item was not dropped. */
export const PROOF_TICKS = LIES_TICKS + 10;
/** With no other player in view for this long, nobody died where an item comes up: he lies there for 4. */
export const ALONE_TICKS = 6;
/** Who is further off than this cannot take the spawn and die on its tile before the server has read a click. */
const RIVAL_TILES = 5;
/** What a kill leaves lies there for less (^lootdrop_duration). */
const LOOT_LIES_TICKS = 200;
const itemKey = (level: number, g: GroundItem) => `${g.id}@${level},${tileKey(g)}`;
/** What the server calls the NPC's coordinate, where it drops. */
const npcTile = (n: NearbyNpc) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
/** The bot's own items on a tile, but for its arrows: one may land there as another player's kill dies. */
const ownOn = (s: BotWorldState, key: string) =>
    s.groundItems.reduce((n, g) => n + (g.origin === 'own' && !isAmmo(g) && tileKey(g) === key ? g.count : 0), 0);

/**
 * Marks the ground items of one bot's states, fed in order, that must not be taken now: a drop another player made on the
 * tile is, or may be, due to open. Where it marks nothing it returns the state as it is.
 */
export function dropWatch(): (s: BotWorldState) => BotWorldState {
    const looks = new Map<number, Look>();
    /** Monsters the bot has fought, by index, and when last. */
    const fought = new Map<number, number>();
    /** Tiles something died on, with their level, and when. */
    const deaths = new Map<string, number[]>();
    /** The bot's own items on the ground, and when last seen: back in range, the client does not know a lone one again. */
    const mine = new Map<string, number>();
    /** Items to prove (needsProof) on their spawn, and since when each has lain there, or that it came up as the spawn does. */
    let lying = new Map<string, { since: number; origin: GroundItem['origin']; respawned: boolean }>();
    /** The first of the ticks up to now, none missed, with no other player in view. */
    let aloneSince = Infinity;
    let last: BotWorldState | null = null;
    let marked: BotWorldState | null = null;

    /** Another player's drop, open; or what lay there when the bot came and may be one. Ashes are most often of the bot's own fires. */
    const anothers = (level: number, g: GroundItem) =>
        g.origin === 'revealed' ||
        (g.origin === 'unseen' &&
            g.name !== 'Ashes' &&
            !mine.has(itemKey(level, g)) &&
            !staysHidden(g.id) &&
            mapSpawn(level, g) === undefined);

    const inCompany = () => looks.values().some(l => l.company);

    /** What an item to prove looks like now, against the tick before; a missed tick, another floor or a tile too far off begins anew. */
    const watchSpawns = (s: BotWorldState): void => {
        const p = s.player!;
        const whole = !!last && last.player?.level === p.level && (s.tick === last.tick + 1 || s.tick === last.tick);
        if (s.nearbyPlayers.length > 0) aloneSince = Infinity;
        else if (!whole || aloneSince === Infinity) aloneSince = s.tick;
        const me = { x: p.worldX, z: p.worldZ };
        const near = (t: { x: number; z: number }) =>
            chebyshev(me, t) <= WATCH_TILES &&
            whole &&
            chebyshev({ x: last!.player!.worldX, z: last!.player!.worldZ }, t) <= WATCH_TILES;
        const now: typeof lying = new Map();
        for (const g of s.groundItems) {
            if (!needsProof(g.id) || g.origin === 'own' || g.origin === 'revealed') continue;
            const there = s.groundItems.filter(o => o.id === g.id && tileKey(o) === tileKey(g));
            if (there.length !== 1 || g.count !== mapSpawn(p.level, g)) continue;
            const key = itemKey(p.level, g);
            const before = near(g) ? lying.get(key) : undefined;
            // on what a dead player had lie his bones: nothing is proven of an item under any
            const grave = s.groundItems.some(
                o => o.name === 'Bones' && o.origin !== 'own' && tileKey(o) === tileKey(g),
            );
            if (before && before.origin === g.origin && !grave) {
                now.set(key, before);
                continue;
            }
            const empty = near(g) && !last!.groundItems.some(o => o.id === g.id && tileKey(o) === tileKey(g));
            const respawned = empty && g.origin === 'public' && !grave && s.tick - aloneSince >= ALONE_TICKS;
            now.set(key, { since: s.tick, origin: g.origin, respawned });
        }
        lying = now;
    };

    /** The item is the map's own, and nothing else can be on its tile for the server to give by the time it reads a click. */
    const proven = (s: BotWorldState, g: GroundItem): boolean => {
        const level = s.player!.level;
        const seen = lying.get(itemKey(level, g));
        if (!seen || !(seen.respawned || s.tick - seen.since >= PROOF_TICKS)) return false;
        if (s.nearbyPlayers.some(o => chebyshev(o, g) <= RIVAL_TILES)) return false;
        for (let tick = s.tick - OPENS_AFTER_TICKS - SLACK_TICKS; tick <= s.tick; tick++) {
            const l = looks.get(tick);
            if (!l?.whole || l.level !== level || chebyshev(l, g) > WATCH_TILES || l.drops.has(tileKey(g)))
                return false;
        }
        return true;
    };

    const look = (s: BotWorldState): void => {
        const p = s.player!;
        const me = { x: p.worldX, z: p.worldZ };
        // Another login's clock.
        if (last && s.tick < last.tick) {
            looks.clear();
            fought.clear();
            mine.clear();
            deaths.clear();
            last = null;
            lying.clear();
        }
        const blind = !last || s.tick - last.tick > GAP_TICKS;
        const before = !blind && last!.player?.level === p.level ? last : null;
        // Published again within the tick: what is new in it joins what the tick had.
        const again = before?.tick === s.tick ? looks.get(s.tick) : undefined;
        const drops = new Set(again?.drops);
        let company =
            blind || !!again?.company || s.nearbyPlayers.length > 0 || s.groundItems.some(g => anothers(p.level, g));

        for (const g of s.groundItems) if (g.origin === 'own') mine.set(itemKey(p.level, g), s.tick);
        for (const [key, tick] of mine) if (s.tick - tick > LIES_TICKS) mine.delete(key);

        const listed = new Set(s.nearbyNpcs.map(n => n.index));
        const died = (before?.nearbyNpcs ?? []).filter(
            n => !listed.has(n.index) && chebyshev(me, npcTile(n)) <= WATCH_TILES,
        );
        // Every death marks its tile, the bot's own too: the drop goes to whoever did the most damage, and he may be out of
        // view. That costs a few ticks for a take on the same tile about 100 ticks later: 73 in a whole run alone.
        // With no state for some ticks it may have died on any of them.
        const unseen = Array.from(
            { length: before ? Math.max(0, s.tick - before.tick - 1) : 0 },
            (_, i) => s.tick - 1 - i,
        );
        const fell = new Set<string>();
        for (const n of died) {
            const key = tileKey(npcTile(n));
            const own =
                s.tick - (fought.get(n.index) ?? -Infinity) <= FOUGHT_TICKS || ownOn(s, key) > ownOn(before!, key);
            fell.add(key);
            const there = `${p.level},${key}`;
            deaths.set(there, [...(deaths.get(there) ?? []), ...unseen, s.tick]);
            // The bot's own kill is no sign of anybody, or one stranger would be remembered for as long as it fights on.
            if (!own) company = true;
        }
        for (const [key, all] of deaths) {
            const recent = all.filter(tick => s.tick - tick <= LOOT_LIES_TICKS + SLACK_TICKS);
            if (recent.length > 0) deaths.set(key, recent);
            else deaths.delete(key);
        }
        for (const o of s.nearbyPlayers) drops.add(tileKey(o));
        if (p.combat.targetType === 'npc') fought.set(p.combat.targetIndex, s.tick);
        for (const [index, tick] of fought) if (s.tick - tick > FOUGHT_TICKS) fought.delete(index);

        const whole = again ? again.whole : before?.tick === s.tick - 1;
        looks.set(s.tick, { ...me, level: p.level, whole, company, drops: drops.union(fell) });
        for (const tick of unseen) looks.set(tick, { ...me, level: p.level, whole: false, company, drops: fell });
        for (const tick of looks.keys()) if (tick < s.tick - HISTORY_TICKS) looks.delete(tick);
    };

    /** A spawn that is taken under the bot's click may leave the drop of a death there. `unseen`, it may be that drop, open by now. */
    const spawnDue = (s: BotWorldState, g: GroundItem): WatchedItem['hidden'] => {
        const until = (g.origin === 'unseen' ? LOOT_LIES_TICKS : OPENS_AFTER_TICKS) + SLACK_TICKS;
        const ages = deaths.get(`${s.player!.level},${tileKey(g)}`)?.map(tick => s.tick - tick) ?? [];
        return ages.some(age => age >= OPENS_AFTER_TICKS - LATE_TICKS && age <= until) ? 'made' : undefined;
    };

    const due = (s: BotWorldState, g: GroundItem): WatchedItem['hidden'] => {
        const level = s.player!.level;
        if (g.origin !== 'own' && mapSpawn(level, g) !== undefined) return spawnDue(s, g);
        // refused for itself (takeRefusal)
        if (g.origin === 'unseen') return undefined;
        const key = tileKey(g);
        // Another player's arrows fall under what he shoots at, and nothing shows what that is until he is hit himself.
        const ammo = isAmmo(g);
        let unwatched = false;
        const from = s.tick - OPENS_AFTER_TICKS - SLACK_TICKS - (ammo ? FLIGHT_TICKS : 0);
        for (let made = from; made <= s.tick - OPENS_AFTER_TICKS + LATE_TICKS; made++) {
            const l = looks.get(made);
            if (l && ((l.level === level && l.drops.has(key)) || (ammo && l.company))) return 'made';
            if (!l?.whole || l.level !== level || chebyshev(l, g) > WATCH_TILES) unwatched = true;
        }
        return unwatched ? 'unwatched' : undefined;
    };

    return s => {
        if (s === last) return marked!;
        if (!s.player) return s;
        look(s);
        watchSpawns(s);
        last = s;
        marked = s;
        const company = inCompany();
        let any = false;
        const groundItems = s.groundItems.map((g): WatchedItem => {
            if (g.origin === undefined || g.origin === 'revealed') return g;
            const hidden = staysHidden(g.id) ? undefined : due(s, g);
            const proof = needsProof(g.id) && proven(s, g);
            if (!proof && (!hidden || (hidden === 'unwatched' && !company))) return g;
            any = true;
            return hidden ? { ...g, hidden } : { ...g, proven: true };
        });
        if (any) marked = { ...s, groundItems };
        return marked;
    };
}
