// Combat loot: the ground watch that tells the bot's own drops (Iron Man safety), the wanted items, bones.
import { type BotWorldState, type GroundItem, type NearbyNpc } from '../../../sdk/types';
import { attackers } from '../../lib/interrupts';
import { exactName } from '../../lib/util';
import {
    BONE_NAMES,
    type CombatParams,
    type Ctx,
    type GroundWatch,
    KILL_LOOT_WINDOW_TICKS,
    LOOT_RADIUS,
    type Site,
} from './params';
import { fighting, inRange, npcDead, targetEnded } from './targets';

export const BURY_OPTION = /^bury$/i;
export const isBones = (i: { name: string }) => BONE_NAMES.some(n => exactName(n).test(i.name));
export const countBones = (s: BotWorldState) => s.inventory.filter(isBones).length;

/** Ticks an item key stays remembered after leaving view: a pile that comes back within it is not new. */
const SEEN_GRACE_TICKS = 200;

export const lootKey = (i: { id: number; x: number; z: number }) => `${i.id}@${i.x},${i.z}`;

const lootNames = (p: CombatParams) => (p.buryBones ? [...p.loot, ...BONE_NAMES] : p.loot);

/** NPC drops spawn on its route tile (`tileX`/`tileZ`; `x`/`z` is the render position); a bigger NPC's drop may be a little off it. */
const npcSpot = (n: NearbyNpc) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z, radius: Math.max(1, n.size ?? 1) });

/** The sites an item first seen now would count as the bot's: recent kills, and the NPC being fought (a pure read). */
function currentSites(w: GroundWatch, state: BotWorldState): Site[] {
    const sites = w.sites.filter(s => state.tick - s.tick <= KILL_LOOT_WINDOW_TICKS);
    const e = w.engaged;
    if (!e) return sites;
    // Gone or at 0 HP: it died where it last stood, and its drop shows now.
    if (targetEnded(state, e)) return [...sites, { ...e, tick: state.tick }];
    const npc = state.nearbyNpcs.find(n => n.index === e.index && n.name === e.name)!;
    return [...sites, { ...npcSpot(npc), tick: state.tick }];
}

const beside = (s: { x: number; z: number; radius: number }, i: { x: number; z: number }) =>
    Math.max(Math.abs(s.x - i.x), Math.abs(s.z - i.z)) <= s.radius;

/** The item is the bot's own: first seen beside a fight or a recent kill, never one in view before it. A pure read. */
function ownedItem(w: GroundWatch, sites: Site[], i: GroundItem) {
    const key = lootKey(i);
    const owned = w.owned.get(key);
    if (owned !== undefined) return i.count <= owned.count;
    return !w.seen.has(key) && sites.some(s => beside(s, i));
}

/** Ground items within this many tiles of the player are certainly in the client's scan (radius 15): out of view means gone. */
const SCAN_SURE_TILES = 10;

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
 * it became ours is no longer ours; a fight that breaks off with its NPC alive leaves a kill-window site, not a
 * standing one.
 */
export function observeGround(ctx: Ctx, state: BotWorldState) {
    const w = ctx.memory.ground;
    const e = w.engaged;
    if (e && !state.nearbyNpcs.some(n => n.index === e.index && n.name === e.name && !npcDead(n))) {
        addSite(w, state, e);
        w.engaged = null;
    }
    // A fight that broke off with the NPC alive: its tile counts for the usual window, then no longer.
    if (w.engaged && !fighting(state)) {
        const eng = w.engaged;
        const npc = state.nearbyNpcs.find(n => n.index === eng.index && n.name === eng.name);
        if (npc) addSite(w, state, npcSpot(npc));
        w.engaged = null;
    }
    // An NPC only just engaged stands over nothing of the bot's yet: items already there were there before the fight.
    const sites = currentSites(w, state);
    const p = state.player;
    if (p && fighting(state) && p.combat.targetType === 'npc') {
        const npc = state.nearbyNpcs.find(n => n.index === p.combat.targetIndex);
        if (npc && !npcDead(npc)) w.engaged = { index: npc.index, name: npc.name, ...npcSpot(npc) };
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
    for (const [key, now] of entries) {
        const first = !w.seen.has(key);
        w.seen.set(key, state.tick);
        const owned = w.owned.get(key);
        if (first) {
            const at = state.groundItems.find(i => lootKey(i) === key)!;
            if (sites.some(s => beside(s, at))) w.owned.set(key, now);
        } else if (owned && (now.count > owned.count || now.entries > owned.entries)) {
            // A stack that grew, or another item that joined it, after it became ours may be someone else's.
            w.owned.delete(key);
        }
    }
    for (const [key, last] of w.seen)
        if (!entries.has(key)) {
            // An item of ours that left view beside the player was picked up or despawned, not carried off by a
            // walk away: the next drop with its id on that tile is new. Others stay seen for the grace.
            if (w.owned.delete(key) && nearPlayer(state, key)) w.seen.delete(key);
            else if (state.tick - last > SEEN_GRACE_TICKS) w.seen.delete(key);
        }
}

/** The tile of an item key is well inside the ground scan around the player. */
function nearPlayer(state: BotWorldState, key: string) {
    const p = state.player;
    const [tx = NaN, tz = NaN] = key
        .slice(key.indexOf('@') + 1)
        .split(',')
        .map(Number);
    return !!p && Math.max(Math.abs(p.worldX - tx), Math.abs(p.worldZ - tz)) <= SCAN_SURE_TILES;
}

/** `observeGround` as a wait's predicate sees it: the state back, for the predicate to read. */
export function observed(ctx: Ctx, state: BotWorldState) {
    observeGround(ctx, state);
    return state;
}

/** Reachable wanted ground items near the fight spot, nearest first (none while the pack is full). */
export function wantedGroundItems(ctx: Ctx) {
    if (ctx.inventoryFull()) return [];
    return lootItems(ctx);
}

/** Wanted ground items in reach whatever the pack holds, nearest first. */
export function lootItems(ctx: Ctx) {
    const names = lootNames(ctx.params);
    if (names.length === 0) return [];
    const state = ctx.state();
    const sites = currentSites(ctx.memory.ground, state);
    return state.groundItems
        .filter(i => names.some(n => exactName(n).test(i.name)))
        .filter(i => i.reachable !== false && i.distance <= LOOT_RADIUS && inRange(state, ctx.params, i))
        .filter(i => (ctx.memory.lootSkipped.get(lootKey(i)) ?? -Infinity) <= state.tick)
        .filter(i => ownedItem(ctx.memory.ground, sites, i))
        .sort((a, b) => a.distance - b.distance);
}

/** Nothing is fighting the bot and it is fighting nothing: the moment to loot or to end for a full pack. */
export const nothingFighting = (ctx: Ctx) => !fighting(ctx.state()) && attackers(ctx.state()).length === 0;

/** `loot` is set, a wanted item lies in reach and the pack is full: the pickup is skipped for want of a slot. */
export const packBlocksLoot = (ctx: Ctx) => ctx.inventoryFull() && lootItems(ctx).length > 0;

/** Brings `fullPackTicks` up to date: the ticks since the last look that also found the pack blocking loot. */
export function notePackFull(ctx: Ctx) {
    const now = ctx.state().tick;
    if (!packBlocksLoot(ctx)) {
        ctx.memory.fullPackNotedAt = null;
        return;
    }
    for (const i of lootItems(ctx)) ctx.memory.skippedLoot.set(lootKey(i), i.name);
    ctx.memory.fullPackTicks += now - (ctx.memory.fullPackNotedAt ?? now);
    ctx.memory.fullPackNotedAt = now;
}
