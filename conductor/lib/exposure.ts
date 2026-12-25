// Why a bot with nothing driving it may not be left where it stands: in the Wilderness, within reach of an NPC that
// would attack it, with a foe still after it, or near where something attacked it uninvited during the run. The
// end-of-run epilogue (lib/epilogue.ts) logs such a bot out. Aggression is the server content's own: an NPC whose
// `huntmode` is a hunt for players (the .hunt and .npc configs; `check_nottoostrong=outside_wilderness` spares a player
// of more than twice its level).
import type { BotWorldState } from '../../sdk/types';
import { first, readConfigs } from '../../wiki/world/sources/configs';
import { readPack } from '../../wiki/world/sources/packs';
import { COMBAT_FLAG_TICKS } from './combat-flag';
import { inFight } from './interrupts';
import { attackable, facesListedPlayer, facingPlayer } from './threat';
import { wildernessLevel } from './wilderness';

/** Tiles a tick a run covers: a position that moved further was put there (a teleport, a ladder, a ride). */
const RUN_TILES_PER_TICK = 2;
/** Ticks after such a jump a hit may still be one from where the bot left. */
const JUMP_HIT_TICKS = 1;
/** Tiles the client shows NPCs from. A shorter jump (knocked back, over a stile) leaves a foe behind it no worse off. */
const VIEW_TILES = 15;

/** Whether the bot was put `beyond` more tiles away than it could run, or on another level. */
const jumped = (from: BotWorldState, to: BotWorldState, beyond = 0): boolean => {
    const a = from.player!;
    const b = to.player!;
    const tiles = Math.max(Math.abs(a.worldX - b.worldX), Math.abs(a.worldZ - b.worldZ));
    return tiles > beyond + RUN_TILES_PER_TICK * Math.max(1, to.tick - from.tick) || a.level !== b.level;
};

/** A hit is one the bot asked for when it targeted the source at most this many ticks before. */
export const TARGETED_MEMORY_TICKS = 10;

/** A remembered attack within this many tiles (same level) of the bot makes the spot unsafe. */
export const ATTACK_MEMORY_TILES = 20;

interface Hunter {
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
    /** No hit, but a foe that is after the bot, wherever that stands (foeWatch); the place is the bot's. */
    after?: true;
}

/**
 * Ticks a foe that was after the bot still counts as after it with no hit taken and none of them seen to face it. The server gives
 * a chase no end in time, only in tiles from the NPC's spawn.
 */
export const FOLLOW_MEMORY_TICKS = 50;

/** Ticks in view without facing the bot after which a foe has given up: one with a target faces it, but for a flicker. */
export const GIVEN_UP_TICKS = 10;

/**
 * The foes after the bot, by index (one that changes its form keeps it): an attackable NPC that has faced it with a health
 * bar up, which a hit on it leaves for a while, or with the bot hit lately; one only talked to faces it as well. Whoever began the
 * fight, it goes on, in view or not (a bot that runs is only ahead of a slower one), until the NPC is shown dead or to have
 * given up, the bot is put somewhere else, or FOLLOW_MEMORY_TICKS have passed.
 */
function foeWatch() {
    /** `turned`: since when it has been in view without facing the bot. */
    const foes = new Map<number, { name: string; turned: number | null }>();
    let last = -Infinity;
    return {
        observe(s: BotWorldState, carriedOff: boolean): void {
            const hitAt = s.player?.combat.lastDamageTick ?? -1;
            if (carriedOff || s.tick - Math.max(last, hitAt) > FOLLOW_MEMORY_TICKS) foes.clear();
            // The list may still be that of the place it left.
            if (carriedOff) return;
            const hit = hitAt >= 0 && s.tick - hitAt <= COMBAT_FLAG_TICKS;
            const facing = new Set(facingPlayer(s));
            const inView = new Map(s.nearbyNpcs.map(n => [n.index, n]));
            for (const [index, foe] of foes) {
                const n = inView.get(index);
                foe.turned = n && !facing.has(n) ? (foe.turned ?? s.tick) : null;
                const dead = n?.healthPercent === 0 || n?.hp === 0;
                if (dead || (foe.turned !== null && s.tick - foe.turned >= GIVEN_UP_TICKS)) foes.delete(index);
            }
            for (const n of facing) {
                if (!attackable(n) || facesListedPlayer(s, n) || n.healthPercent === 0 || n.hp === 0) continue;
                if (!hit && n.healthPercent === null && !foes.has(n.index)) continue;
                foes.set(n.index, { name: n.name, turned: null });
                last = s.tick;
            }
        },
        foes: (): string[] => [...foes.values()].map(f => f.name),
    };
}

/**
 * Remembers the hits the run did not ask for, from the states it is fed: damage from an NPC the bot did not target in an
 * earlier state within TARGETED_MEMORY_TICKS (a facing can flicker to none), or from one that hunts this player (which would do it again). A fight the bot started with anything
 * else (cows, chickens, a hunter that spares its level) is not remembered, nor damage no attackable NPC dealt. A hit
 * that shows as the bot lands from a jump, by an NPC that is not where it landed, is filed where it left. One entry
 * per place and attacker.
 */
export function attackWatch(hunters: () => Hunters = contentHunters) {
    const attacks = new Map<string, Attack>();
    let prev: BotWorldState | null = null;
    // The NPCs the bot targeted, by index, and when last. Never from the state that shows the hit: the hit's source is
    // read from that same facing.
    const targeted = new Map<number, number>();
    // The last state before the latest jump, and the tick the jump showed.
    let jump: { from: BotWorldState; tick: number } | null = null;
    const after = foeWatch();
    return {
        observe(s: BotWorldState): void {
            const before = prev;
            prev = s;
            const p = s.player;
            if (!p) return;
            const jumps = !!before?.player && jumped(before, s);
            after.observe(s, !!before?.player && jumped(before, s, VIEW_TILES));
            if (!before?.player) return;
            if (jumps) jump = { from: before, tick: s.tick };
            const left = jump && s.tick - jump.tick <= JUMP_HIT_TICKS ? jump.from : null;
            const { targetType, targetIndex } = before.player.combat;
            if (targetType === 'npc') targeted.set(targetIndex, before.tick);
            for (const e of s.combatEvents) {
                if (e.type !== 'damage_taken' || e.sourceType !== 'npc') continue;
                // The list is cumulative: only the hits the state before did not have.
                if (before.combatEvents.some(b => b.tick === e.tick && b.sourceIndex === e.sourceIndex)) continue;
                const here = s.nearbyNpcs.find(n => n.index === e.sourceIndex);
                const behind = left && (!here || here.distance > ATTACK_MEMORY_TILES) ? left : null;
                const npc = [here, ...(behind ?? before).nearbyNpcs, ...before.nearbyNpcs].find(
                    n => n?.index === e.sourceIndex,
                );
                // The client names the source by whom the bot faces: none for poison, a fall or a trap.
                if (!npc?.options.includes('Attack')) continue;
                const struck = (behind ?? s).player!;
                const at = targeted.get(e.sourceIndex);
                const invited = at !== undefined && e.tick - at <= TARGETED_MEMORY_TICKS;
                if (invited) {
                    const h = hunters()(npc.id);
                    const spared =
                        h?.spares &&
                        before.player.combatLevel > 2 * npc.combatLevel &&
                        wildernessLevel(struck.level, struck.worldX, struck.worldZ) === 0;
                    if (!h || spared) continue;
                }
                const spot = { x: struck.worldX, z: struck.worldZ, level: struck.level, by: npc.name };
                attacks.set(`${spot.level},${spot.x >> 3},${spot.z >> 3},${npc.name}`, spot);
            }
        },
        attacks: (): Attack[] => {
            const p = prev?.player;
            const here = p && { x: p.worldX, z: p.worldZ, level: p.level };
            return [
                ...attacks.values(),
                ...(here ? after.foes().map(by => ({ ...here, by, after: true as const })) : []),
            ];
        },
    };
}

/** The bot is in a fight, or stands where it may get into one: its protection is not for a run that ends to switch off. */
export const inPeril = (s: BotWorldState, attacks: readonly Attack[] = []): boolean =>
    inFight(s) || exposedBy(s, attacks) !== null;

/**
 * The NPCs in view that would start a fight with the bot, and how far each could come for it. `spares`: the bot is too
 * strong for this one, which attacks it in the Wilderness only.
 */
export const huntersInView = (
    s: BotWorldState,
    hunters: Hunters = contentHunters(),
): { npc: BotWorldState['nearbyNpcs'][number]; reach: number; spares: boolean }[] =>
    s.nearbyNpcs.flatMap(npc => {
        const h = attackable(npc) ? hunters(npc.id) : null;
        if (!h) return [];
        return [{ npc, reach: h.reach, spares: h.spares && (s.player?.combatLevel ?? 0) > 2 * npc.combatLevel }];
    });

/** One of huntersInView that would come for the bot where it stands, outside the Wilderness. */
export const hunterInReach = (s: BotWorldState, hunters?: Hunters): BotWorldState['nearbyNpcs'][number] | undefined =>
    huntersInView(s, hunters).find(h => !h.spares && h.npc.distance <= h.reach)?.npc;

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
    const hunter = hunterInReach(s, hunters);
    if (hunter) return `${hunter.name} (level ${hunter.combatLevel}) ${hunter.distance} tiles away attacks on sight`;
    // While a fight shows the epilogue may finish it.
    const foe = inFight(s) ? undefined : attacks.find(a => a.after);
    if (foe) return `${foe.by} is still after the bot`;
    const near = attacks.find(
        a =>
            !a.after &&
            a.level === p.level &&
            Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ)) <= ATTACK_MEMORY_TILES,
    );
    return near ? `${near.by} attacked near (${near.x},${near.z}) during this run` : null;
}
