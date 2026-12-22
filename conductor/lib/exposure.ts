// Why a bot with nothing driving it may not be left where it stands: in the Wilderness, within reach of an NPC that
// would attack it, or near where something attacked it uninvited during the run. The end-of-run epilogue
// (lib/epilogue.ts) logs such a bot out. Aggression is the server content's own: an NPC whose `huntmode` is a hunt
// for players (the .hunt and .npc configs; `check_nottoostrong=outside_wilderness` spares a player of more than twice
// its level).
import type { BotWorldState } from '../../sdk/types';
import { first, readConfigs } from '../../wiki/world/sources/configs';
import { readPack } from '../../wiki/world/sources/packs';
import { wildernessLevel } from './wilderness';

/** A hit is one the bot asked for when it targeted the source at most this many ticks before. */
export const TARGETED_MEMORY_TICKS = 10;

/** A remembered attack within this many tiles (same level) of the bot makes the spot unsafe. */
export const ATTACK_MEMORY_TILES = 20;

export interface Hunter {
    /** Spares a player of more than twice its combat level (outside the Wilderness). */
    spares: boolean;
    /** Tiles from where it now stands that it could come to attack from. */
    reach: number;
}

/** The hunter an npc type id is, or null for one that never starts a fight. */
export type Hunters = (npcId: number) => Hunter | null;

/** Read from the content once; `unknown` (no data) answers for every NPC as a level-limited hunter. */
let cached: Hunters | null = null;
const unknown: Hunters = () => ({ spares: true, reach: 15 });

export function contentHunters(): Hunters {
    if (cached) return cached;
    try {
        const npcs = readConfigs('npc');
        const hunts = readConfigs('hunt');
        const pack = readPack('npc');
        cached = id => {
            const config = npcs.get(pack.name.get(id) ?? '');
            const hunt = hunts.get(first(config, 'huntmode') ?? '');
            if (first(hunt, 'type') !== 'player' || !/^(op|ap)player/.test(first(hunt, 'find_newmode') ?? ''))
                return null;
            const range = (key: string, fallback: number) => Number(first(config, key) ?? fallback);
            // the engine hunts nothing with no hunt range (Npc.ts)
            const huntrange = range('huntrange', 0);
            if (huntrange < 1) return null;
            return {
                // off unless the config says otherwise (HuntType.ts)
                spares: first(hunt, 'check_nottoostrong') === 'outside_wilderness',
                // it wanders up to `wanderrange` from its spawn either way, then hunts from where it is
                reach: huntrange + 2 * range('wanderrange', 5) + range('size', 1),
            };
        };
    } catch (e) {
        console.error(`exposure: no NPC data (${String(e)}); treating every attackable NPC as aggressive`);
        cached = unknown;
    }
    return cached;
}

/** A hit the bot did not ask for: where it stood, and by what. */
export interface Attack {
    x: number;
    z: number;
    level: number;
    by: string;
}

/**
 * Remembers the hits the run did not ask for, from the states it is fed: damage from an NPC the bot did not target in an
 * earlier state within TARGETED_MEMORY_TICKS (a facing can flicker to none), or from one that hunts this player (which would do it again). A fight the bot started with anything
 * else (cows, chickens, a hunter that spares its level) is not remembered, nor damage no attackable NPC dealt. One entry
 * per place and attacker.
 */
export function attackWatch(hunters: () => Hunters = contentHunters) {
    const attacks = new Map<string, Attack>();
    let prev: BotWorldState | null = null;
    // The NPCs the bot targeted, by index, and when last. Never from the state that shows the hit: the hit's source is
    // read from that same facing.
    const targeted = new Map<number, number>();
    return {
        observe(s: BotWorldState): void {
            const before = prev;
            prev = s;
            const p = s.player;
            if (!p || !before?.player) return;
            const { targetType, targetIndex } = before.player.combat;
            if (targetType === 'npc') targeted.set(targetIndex, before.tick);
            for (const e of s.combatEvents) {
                if (e.type !== 'damage_taken' || e.sourceType !== 'npc') continue;
                // The list is cumulative: only the hits the state before did not have.
                if (before.combatEvents.some(b => b.tick === e.tick && b.sourceIndex === e.sourceIndex)) continue;
                const npc = [...s.nearbyNpcs, ...before.nearbyNpcs].find(n => n.index === e.sourceIndex);
                // The client names the source by whom the bot faces: none for poison, a fall or a trap.
                if (!npc?.options.includes('Attack')) continue;
                const at = targeted.get(e.sourceIndex);
                const invited = at !== undefined && e.tick - at <= TARGETED_MEMORY_TICKS;
                if (invited) {
                    const h = hunters()(npc.id);
                    const spared =
                        h?.spares &&
                        before.player.combatLevel > 2 * npc.combatLevel &&
                        wildernessLevel(p.level, p.worldX, p.worldZ) === 0;
                    if (!h || spared) continue;
                }
                const spot = { x: p.worldX, z: p.worldZ, level: p.level, by: npc.name };
                attacks.set(`${p.level},${p.worldX >> 3},${p.worldZ >> 3},${npc.name}`, spot);
            }
        },
        attacks: (): Attack[] => [...attacks.values()],
    };
}

/** Why the bot cannot be left standing here with nothing driving it; null when nothing says it cannot. */
export function exposedBy(
    s: BotWorldState,
    attacks: readonly Attack[] = [],
    hunters: Hunters = contentHunters(),
): string | null {
    const p = s.player;
    if (!p) return null;
    const inWilderness = wildernessLevel(p.level, p.worldX, p.worldZ) > 0;
    if (inWilderness) return 'in the Wilderness';
    for (const n of s.nearbyNpcs) {
        if (!n.options.some(o => o === 'Attack')) continue;
        const h = hunters(n.id);
        if (!h || (h.spares && p.combatLevel > 2 * n.combatLevel) || n.distance > h.reach) continue;
        return `${n.name} (level ${n.combatLevel}) ${n.distance} tiles away attacks on sight`;
    }
    const near = attacks.find(
        a => a.level === p.level && Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ)) <= ATTACK_MEMORY_TILES,
    );
    return near ? `${near.by} attacked near (${near.x},${near.z}) during this run` : null;
}
