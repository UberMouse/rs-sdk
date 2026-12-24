// Combat loot: the ground watch that tells the bot's own drops (Iron Man safety), the wanted items, bones.
import { type BotWorldState, type GroundItem, type InventoryItem, type NearbyNpc } from '../../../sdk/types';
import { configuredFood } from '../../lib/eat-step';
import { leastBite } from '../../lib/food';
import { mayTake } from '../../lib/ground-owner';
import { heldCount } from '../../lib/items';
import { stacks } from '../../lib/packs';
import { chebyshev, exactName, INVENTORY_SLOTS } from '../../lib/util';
import {
    type CombatParams,
    type Ctx,
    finisherFor,
    type GroundWatch,
    KILL_LOOT_WINDOW_TICKS,
    LOOT_NEAR_TILES,
    LOOT_RADIUS,
    LOOT_SKIP_TICKS,
    type Site,
    sameNpc,
} from './params';
import { fighting, inRange, npcDead, targetEnded } from './targets';

export const BURY_OPTION = /^bury$/i;
/** The bones the run buries: none without `buryBones`. */
export const buriedBones = (p: Pick<CombatParams, 'buryBones' | 'bones'>) => (p.buryBones ? p.bones : []);
export const isBones = (p: CombatParams, i: { name: string }) => buriedBones(p).some(n => exactName(n).test(i.name));
export const countBones = (p: CombatParams, s: BotWorldState) => s.inventory.filter(i => isBones(p, i)).length;

/** Ticks an arrow's shot may precede its pile showing on the ground: a fired arrow is counted against a pile for this long. */
const ARROW_FLIGHT_TICKS = 6;

/** Ticks an item key stays remembered after leaving view: a pile that comes back within it is not new. */
const SEEN_GRACE_TICKS = 200;

/**
 * A kill is waited out until its drop shows: for `loot` and bones, not for `lootNear`. The wait is mostly inside the weapon's
 * cooldown: going on at once and turning back for the drop lost as much (Dwarves with coins, 3.9 ticks a kill against 3.5), and
 * won nothing in long fights with the next target within 3 tiles (Kurasks, Basilisks, Fire giants, three runs each, 2026-12-23).
 * `lootInGap` (./gap.ts) goes on and does not turn back: the drop is taken between two swings of the next fight.
 */
export const waitsForDrops = (p: CombatParams) => p.loot.length > 0 || p.buryBones;

/** Ammunition left, worn plus carried (a stack counts as its size). */
export const ammoLeft = (s: BotWorldState, name: string) => heldCount(s, exactName(name));

export const lootKey = (i: { id: number; x: number; z: number }) => `${i.id}@${i.x},${i.z}`;

/** The wanted names: `loot`, plus the bones when `buryBones` is set and `bones` is not turned off. */
export const lootNames = (p: CombatParams, bones = true) => [
    ...p.loot,
    ...p.lootNear,
    ...(bones ? buriedBones(p) : []),
];

/** NPC drops spawn on its route tile (`tileX`/`tileZ`; `x`/`z` is the render position); a bigger NPC's drop may be a little off it. */
const npcSpot = (n: NearbyNpc) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z, radius: Math.max(1, n.size ?? 1) });

/** The sites an item first seen now would count as the bot's: recent kills, and the NPC being fought (a pure read). */
function currentSites(w: GroundWatch, state: BotWorldState): Site[] {
    const sites = w.sites.filter(s => state.tick - s.tick <= KILL_LOOT_WINDOW_TICKS);
    const e = w.engaged;
    if (!e) return sites;
    // Gone or at 0 HP: it died where it last stood, and its drop shows now.
    if (targetEnded(state, e)) return [...sites, { ...e, tick: state.tick }];
    const npc = state.nearbyNpcs.find(n => sameNpc(n, e))!;
    return [...sites, { ...npcSpot(npc), tick: state.tick }];
}

const beside = (s: { x: number; z: number; radius: number }, i: { x: number; z: number }) =>
    chebyshev(s, i) <= s.radius;

/**
 * Every item of `i`'s kind on its tile is a single one the server sent to the bot alone: its own, whatever lay there before.
 * Another player's drop comes as a reveal, which marks them all, and what a zone brings when it comes into range (after a
 * reconnect too) is `own` only if the bot's drop was known there under 100 ticks ago, before anyone else could have had it.
 * Not so a stack (`count` over 1): it is known again by its size for 300 ticks, and another player's may have the same.
 */
const surelyOwn = (state: BotWorldState, i: GroundItem) =>
    state.groundItems.every(g => lootKey(g) !== lootKey(i) || (g.origin === 'own' && g.count === 1));

/**
 * The item is the bot's own: beside a fight or a recent kill and either `surelyOwn` or not in view before it, and nothing the
 * client knows to be another player's (his drop shows 100 ticks after he made it, beside a fight as anywhere). A pure read.
 */
function ownedItem(w: GroundWatch, sites: Site[], i: GroundItem, ammoName: string | null, state: BotWorldState) {
    if (!mayTake(state, i)) return false;
    const key = lootKey(i);
    const owned = w.owned.get(key);
    if (owned !== undefined) return i.count <= owned.count;
    // Ranged ammo is ours only by `observeGround`'s strict rules, never by this fallback (a state newer than the last look).
    if (ammoName && exactName(ammoName).test(i.name)) return false;
    return (!w.seen.has(key) || surelyOwn(state, i)) && sites.some(s => beside(s, i));
}

/** Ground items within this many tiles of the player are certainly in the client's scan (radius 15): out of view means gone. */
const SCAN_SURE_TILES = 10;

/** Ticks after a cast's xp within which its hit shows. */
const SPELL_FLIGHT_TICKS = 5;

/** At 0 HP and dying: a monster that only its item kills (`finisher`) shows 0, heals and fights on; it is dead once it is gone. */
const killed = (n: NearbyNpc) => npcDead(n) && !finisherFor(n.name);

/** Adds a kill site, first dropping the ones past the kill window. */
function addSite(w: GroundWatch, state: BotWorldState, site: Omit<Site, 'tick'>) {
    w.sites = w.sites.filter(s => state.tick - s.tick <= KILL_LOOT_WINDOW_TICKS);
    w.sites.push({ ...site, tick: state.tick });
}

/**
 * Brings the ground watch up to date with `state`: records the kill of the NPC being fought once it is gone or at 0
 * HP, follows the NPC now being fought, and files each item newly in view as owned or not. Call it at every look
 * (step starts and each tick of a fight's waits); `ownedItem` reads the result. An item out of view stops being
 * ours at once but stays "seen" for SEEN_GRACE_TICKS, so a pile that returns is never new; a stack that grows after
 * it became ours is no longer ours; neither holds for single items that are `surelyOwn`; a fight that breaks off with
 * its NPC alive leaves a kill-window site, not a standing one.
 *
 * Ranged ammo is owned strictly, because the server owns a stack by who dropped it and stacks merge: another
 * player's arrows joining ours make the pile shared, and picking it up ends an Iron Man account for good. A pile of
 * the fired ammo is ours only when it first shows beside a site with no other player in view and no bigger than
 * the arrows fired in the last ARROW_FLIGHT_TICKS ticks and not yet seen landing, and grows only by arrows fired, beside a site, with no player in view now or
 * at any look since. What remains is a player outside the client's ~15-tile player list firing at the target by the
 * pile within the lost-arrow slack, or a player who appears and leaves between two looks, or a pile another player fired and left over 100 ticks earlier, which the server reveals to all and which is then first seen in the arrow-flight window beside the site within the count budget.
 */
export function observeGround(ctx: LootWatcher, state: BotWorldState) {
    const w = ctx.memory.ground;
    const e = w.engaged;
    if (e && !state.nearbyNpcs.some(n => sameNpc(n, e) && !killed(n))) {
        addSite(w, state, e);
        w.lastKill = { ...e, tick: state.tick };
        w.engaged = null;
    }
    // A fight that broke off with the NPC alive: its tile counts for the usual window, then no longer.
    if (w.engaged && !fighting(state)) {
        const eng = w.engaged;
        const npc = state.nearbyNpcs.find(n => sameNpc(n, eng));
        if (npc && eng.castTick !== undefined && state.tick - eng.castTick <= SPELL_FLIGHT_TICKS) {
            w.engaged = { ...eng, ...npcSpot(npc) };
        } else {
            if (npc) addSite(w, state, npcSpot(npc));
            w.engaged = null;
        }
    }
    // An NPC only just engaged stands over nothing of the bot's yet: items already there were there before the fight.
    const sites = currentSites(w, state);
    const p = state.player;
    if (p && fighting(state) && p.combat.targetType === 'npc') {
        const npc = state.nearbyNpcs.find(n => n.index === p.combat.targetIndex);
        if (npc && !killed(npc)) {
            // a cast shows as a fight for a tick, and its spell is still to land after that
            const castTick = w.engaged && sameNpc(npc, w.engaged) ? w.engaged.castTick : undefined;
            w.engaged = { index: npc.index, name: npc.name, ...npcSpot(npc), castTick };
        }
    }
    const entries = new Map<string, { count: number; entries: number }>();
    for (const i of state.groundItems) {
        const key = lootKey(i);
        const listed = entries.get(key);
        if (listed) {
            listed.entries++;
            listed.count = Math.max(listed.count, i.count);
        } else entries.set(key, { count: i.count, entries: 1 });
    }
    // Arrows fired since the last look, the most a pile of the bot's own ammo can have grown by (shared out below).
    const ammoName = firedAmmo(ctx.params);
    const ammoNow = ammoName ? ammoLeft(state, ammoName) : null;
    const left = w.ammo !== null && ammoNow !== null ? Math.max(0, w.ammo - ammoNow) : 0;
    w.ammo = ammoNow;
    w.shots = w.shots.filter(s => state.tick - s.tick <= ARROW_FLIGHT_TICKS);
    if (left > 0) w.shots.push({ tick: state.tick, count: left });
    const crowded = state.nearbyPlayers.length > 0;
    if (crowded) for (const key of w.owned.keys()) w.tainted.add(key);
    for (const [key, now] of entries) {
        const first = !w.seen.has(key);
        w.seen.set(key, state.tick);
        const owned = w.owned.get(key);
        const at = state.groundItems.find(i => lootKey(i) === key)!;
        const isAmmo = !!ammoName && exactName(ammoName).test(at.name);
        if (!isAmmo && surelyOwn(state, at)) {
            if (owned || sites.some(s => beside(s, at))) w.owned.set(key, now);
        } else if (first) {
            if (!sites.some(s => beside(s, at))) continue;
            if (!isAmmo) w.owned.set(key, now);
            else if (!crowded && now.entries === 1 && landed(w, now.count)) w.owned.set(key, now);
        } else if (owned && (now.count > owned.count || now.entries > owned.entries)) {
            // A stack that grew, or another item that joined it, after it became ours may be someone else's, except the
            // bot's own ammo (see the ownership note on `observeGround`): its shots land on the target's tile, so its pile grows by its own hand.
            const grew = now.count - owned.count;
            const lone = now.entries === owned.entries && !crowded && !w.tainted.has(key);
            if (isAmmo && lone && sites.some(s => beside(s, at)) && landed(w, Math.max(0, grew))) {
                w.owned.set(key, { count: now.count, entries: now.entries });
            } else w.owned.delete(key);
        }
    }
    for (const [key, last] of w.seen)
        if (!entries.has(key)) {
            // An item of ours that left view beside the player was picked up or despawned, not carried off by a
            // walk away: the next drop with its id on that tile is new. Others stay seen for the grace.
            w.tainted.delete(key);
            if (w.owned.delete(key) && nearPlayer(state, key)) w.seen.delete(key);
            else if (state.tick - last > SEEN_GRACE_TICKS) w.seen.delete(key);
        }
}

/**
 * A cast on `npc` paid its xp: the NPC counts as fought until the spell lands. One cast leaves no fight in the state, so an
 * NPC it killed was no kill of ours to `takeDrop`, and its drop stayed (Monkey corpses, Tai Bwo Wannai Trio, 2026-12-25).
 */
export function noteCast(ctx: LootWatcher, state: BotWorldState, npc: { index: number; name: string }) {
    const now = state.nearbyNpcs.find(n => sameNpc(n, npc));
    if (!now) return;
    ctx.memory.ground.engaged = { index: now.index, name: now.name, ...npcSpot(now), castTick: state.tick };
    observeGround(ctx, state);
}

/** What the ground watch reads of a task's context: any task that fights may keep one. */
export type LootWatcher = { memory: { ground: GroundWatch }; params: { skill: string; ammo?: string } };

/** The ammunition the run fires, whose piles are owned by the strict rules; null for another style. */
const firedAmmo = ({ skill, ammo }: LootWatcher['params']) => (skill === 'Ranged' && ammo ? ammo : null);

/** The ground items that are the bot's own, by what `observeGround` has seen (a pure read). */
export function ownGroundItems(ctx: LootWatcher, state: BotWorldState) {
    const sites = currentSites(ctx.memory.ground, state);
    const ammoName = firedAmmo(ctx.params);
    return state.groundItems.filter(i => ownedItem(ctx.memory.ground, sites, i, ammoName, state));
}

/** Takes `n` arrows from those fired and not yet seen landing; false (taking none) when fewer were fired. */
function landed(w: GroundWatch, n: number) {
    if (w.shots.reduce((t, s) => t + s.count, 0) < n) return false;
    for (let left = n; left > 0;) {
        const s = w.shots[0]!;
        const take = Math.min(left, s.count);
        s.count -= take;
        left -= take;
        if (s.count === 0) w.shots.shift();
    }
    return true;
}

/** The tile of an item key is well inside the ground scan around the player. */
function nearPlayer(state: BotWorldState, key: string) {
    const p = state.player;
    const [tx = NaN, tz = NaN] = key
        .slice(key.indexOf('@') + 1)
        .split(',')
        .map(Number);
    return !!p && chebyshev({ x: p.worldX, z: p.worldZ }, { x: tx, z: tz }) <= SCAN_SURE_TILES;
}

/** `observeGround` as a wait's predicate sees it: the state back, for the predicate to read. */
export function observed(ctx: Ctx, state: BotWorldState) {
    observeGround(ctx, state);
    return state;
}

/** The ground item adds to a stack the pack holds, so it needs no free slot. */
const addsToStack = (ctx: Ctx, i: { id: number }) => stacks(i.id) && ctx.state().inventory.some(h => h.id === i.id);

const freeSlots = (state: BotWorldState) => INVENTORY_SLOTS - state.inventory.length;
/** The free slots loot leaves: with `boneSlot` the last one, for the next bone. A bone held is buried next, so its slot counts as free. */
const slotsKept = (ctx: Ctx, state: BotWorldState) =>
    ctx.params.buryBones && ctx.params.boneSlot && countBones(ctx.params, state) === 0 ? 1 : 0;
/** The pack takes the ground item: onto a held stack, or into a free slot it need not leave. */
const fits = (ctx: Ctx, i: GroundItem, state: BotWorldState) =>
    addsToStack(ctx, i) || freeSlots(state) > (isBones(ctx.params, i) ? 0 : slotsKept(ctx, state));

/** Reachable wanted ground items near the fight spot that the pack takes (`fits`), nearest first. */
export function wantedGroundItems(ctx: Ctx, state: BotWorldState = ctx.state()) {
    return lootItems(ctx, true, state).filter(i => fits(ctx, i, state));
}

/** The wanted items of the last kill's drop: owned, on the tile it died on. */
export function killDropItems(ctx: Ctx, state: BotWorldState = ctx.state()) {
    const kill = ctx.memory.ground.lastKill;
    return kill ? wantedGroundItems(ctx, state).filter(i => beside(kill, i)) : [];
}

/** The NPC is still in the list: its drop spawns the tick it leaves. */
export const stillListed = (s: BotWorldState, e: { index: number; name: string }) =>
    s.nearbyNpcs.some(n => sameNpc(n, e));

/**
 * Wanted items in reach that the pack cannot take (`fits`). The bones `buryBones` adds count only with `bones` (the pack-full
 * stop and the diagnostics) or `boneSlot`: making room for one is worth an item only when the slot then stays the bones'.
 */
export const unlootable = (ctx: Ctx, bones = ctx.params.boneSlot, state: BotWorldState = ctx.state()) => {
    return lootItems(ctx, bones, state).filter(i => !fits(ctx, i, state));
};

/** `lootMakeRoom` gives an item up for it: bones, and what `roomFor` names (unset, all of the loot). */
const paysForRoom = ({ params: p }: Ctx, i: GroundItem) =>
    !p.roomFor || isBones(p, i) || p.roomFor.some(n => exactName(n).test(i.name));
/** Of the loot a full pack leaves (`unlootable`), what an item is given up for. */
export const worthRoom = (ctx: Ctx, state?: BotWorldState) =>
    unlootable(ctx, ctx.params.boneSlot, state).filter(i => paysForRoom(ctx, i));

/** Food items the `eat` make-room mode must keep: `roomFood`, or the last one, or `minFood` of a Wilderness run. */
export const roomFoodReserve = (p: CombatParams) => Math.max(p.roomFood ?? 1, p.wilderness ? p.minFood : 1);

/** The held food items that `food` lists. */
export const listedFood = (s: BotWorldState, p: CombatParams) => configuredFood(s, p).reduce((n, i) => n + i.count, 0);

/** What a make-room mode gives up for a slot: junk, then with `eat` a food above the reserve, a kebab before any fish. */
export function roomGift(s: BotWorldState, p: CombatParams): { item: InventoryItem; how: 'eat' | 'drop' } | undefined {
    const junk = s.inventory.find(i => p.lootJunk.some(n => exactName(n).test(i.name)));
    if (junk) return { item: junk, how: 'drop' };
    if (p.lootMakeRoom !== 'eat' || listedFood(s, p) <= roomFoodReserve(p)) return undefined;
    const bite = leastBite(configuredFood(s, p));
    return bite && { item: bite, how: 'eat' };
}

/** What a full pack gives something up for, the item worth most, while there is something to give. */
export const roomOwed = (ctx: Ctx, s: BotWorldState): GroundItem | undefined =>
    ctx.params.onFull === 'continue' &&
    ['eat', 'drop-junk'].includes(ctx.params.lootMakeRoom) &&
    roomGift(s, ctx.params)
        ? worthRoom(ctx, s)[0]
        : undefined;

/**
 * The tag of every loot skip log line (`[loot-skip]`): a wanted item left on the ground, because the pack has no room
 * for it or because a pickup failed.
 */
export const LOOT_SKIP_TAG = '[loot-skip]';

/** The `[loot-skip]` line for a wanted item the full pack cannot take; `then` says what happens about it. */
export const packFullLine = (i: { name: string; x: number; z: number }, then: string) =>
    `${LOOT_SKIP_TAG} ${i.name} at ${i.x},${i.z}: pack full, ${then}`;

/** The `[loot-skip]` lines for wanted items the full pack leaves on the ground, each item once per `LOOT_SKIP_TICKS`. */
export function skippedLootLines(ctx: Ctx): string[] {
    const tick = ctx.state().tick;
    const lines: string[] = [];
    for (const i of unlootable(ctx)) {
        const key = lootKey(i);
        if ((ctx.memory.lootSkipLogged.get(key) ?? -Infinity) > tick) continue;
        ctx.memory.lootSkipLogged.set(key, tick + LOOT_SKIP_TICKS);
        lines.push(packFullLine(i, 'no room'));
    }
    return lines;
}

/** A short account of the pack for a failure text: its slots used, and the biggest groups by name. */
export function packSummary(s: BotWorldState): string {
    const groups = new Map<string, number>();
    for (const i of s.inventory) groups.set(i.name, (groups.get(i.name) ?? 0) + i.count);
    const top = [...groups].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const more = groups.size - top.length;
    return `${s.inventory.length} slots used: ${top.map(([n, c]) => `${n} x${c}`).join(', ')}${more > 0 ? `, ${more} more kinds` : ''}`;
}

/** The least pile of that name worth picking up (`lootLeast`). */
const leastPile = ({ lootLeast }: CombatParams, name: string) =>
    Object.entries(lootLeast ?? {}).find(([n]) => exactName(n).test(name))?.[1] ?? 1;

/** Wanted ground items in reach whatever the pack holds, nearest first (`bones` false: only `loot`, not the bones to bury). */
export function lootItems(ctx: Ctx, bones = true, state: BotWorldState = ctx.state()) {
    const names = lootNames(ctx.params, bones);
    if (names.length === 0) return [];
    const sites = currentSites(ctx.memory.ground, state);
    const ammoName = firedAmmo(ctx.params);
    const isNear = (i: GroundItem) => ctx.params.lootNear.some(n => exactName(n).test(i.name));
    const rank = (i: GroundItem) => (isNear(i) ? 2 : paysForRoom(ctx, i) ? 0 : 1);
    return (
        state.groundItems
            .filter(i => names.some(n => exactName(n).test(i.name)))
            .filter(i => i.count >= leastPile(ctx.params, i.name))
            // `lootNear` is seen only with a slot free for it and close by, so a full pack never makes room for it nor reports it.
            .filter(i => !isNear(i) || (freeSlots(state) > slotsKept(ctx, state) && i.distance <= LOOT_NEAR_TILES))
            .filter(i => i.reachable !== false && i.distance <= LOOT_RADIUS && inRange(state, ctx.params, i))
            .filter(i => (ctx.memory.lootSkipped.get(lootKey(i)) ?? -Infinity) <= state.tick)
            .filter(i => (ctx.memory.lootGivenUp.get(i.name.toLowerCase())?.until ?? -Infinity) <= state.tick)
            .filter(i => ownedItem(ctx.memory.ground, sites, i, ammoName, state))
            // What an item is given up for comes first and `lootNear` last, however close: the slot made is not filled by another.
            .sort((a, b) => rank(a) - rank(b) || a.distance - b.distance)
    );
}

/** A wanted item (bones too) lies in reach and the full pack cannot take it: the pickup is skipped for want of a slot. */
export const packBlocksLoot = (ctx: Ctx) => unlootable(ctx, true).length > 0;

/** Brings `fullPackTicks` up to date: the ticks since the last look that also found the pack blocking loot. */
export function notePackFull(ctx: Ctx) {
    const now = ctx.state().tick;
    if (!packBlocksLoot(ctx)) {
        ctx.memory.fullPackNotedAt = null;
        return;
    }
    for (const i of unlootable(ctx, true)) ctx.memory.skippedLoot.set(lootKey(i), i.name);
    ctx.memory.fullPackTicks += now - (ctx.memory.fullPackNotedAt ?? now);
    ctx.memory.fullPackNotedAt = now;
}
