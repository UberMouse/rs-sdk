// What a fight does about its prayers, as pure functions of the state: turn them on, drink for points, fight on
// without them or stop. The target choice is `attackingTarget` in targets.ts.
import type { BotWorldState, InventoryItem } from '../../../sdk/types';
import { prayerActive, prayerIndex } from '../../actions/prayer';
import { npcMaxHit } from '../../lib/combat-data';
import { foodHeal } from '../../lib/food';
import { attackers } from '../../lib/interrupts';
import { flickInFlight } from '../../lib/prayer-flick';
import { LOW_HP_FRACTION } from '../../lib/threat';
import { exactName, findSkill } from '../../lib/util';
import { type CombatParams } from './params';

/** The held items that are configured `food`. */
const heldFood = (s: BotWorldState, p: CombatParams) =>
    s.inventory.filter(i => p.food.some(f => exactName(f).test(i.name)));

/** The names whose hits the fight may take: the target and whatever attacks the bot. */
const threats = (s: BotWorldState, p: CombatParams) => [p.target, ...attackers(s).map(n => n.name)];

/**
 * The fight can go on without its protection prayer: none of its monsters can take the bot from the low-HP line to
 * death in one hit (only a melee hit is known), and the food held heals a full HP bar. It judges melee hits only: a
 * metal dragon's breath, which no prayer blocks, is not counted.
 */
export function safeUnprotected(s: BotWorldState, p: CombatParams): boolean {
    const me = s.player;
    if (!me) return false;
    const healing = heldFood(s, p).reduce((n, i) => n + foodHeal(i.name) * i.count, 0);
    return healing >= me.maxHp && threats(s, p).every(n => (npcMaxHit(n) ?? Infinity) < me.maxHp * LOW_HP_FRACTION);
}

export type PrayerChoice =
    /** Every prayer is on, or the fight goes on without them. */
    | { kind: 'none' }
    | { kind: 'turn-on'; names: string[] }
    | { kind: 'drink'; item: InventoryItem }
    /** No prayer points, no restore, and the unprotected hits are not survivable. */
    | { kind: 'stop' };

const PRAYER_POTION = /^prayer potion\((\d)\)$/i;

/** A protection prayer (`Protect from ...`; Protect Item is not one): what an unsafe fight cannot go without. */
export const isProtection = (name: string) => /^protect from/i.test(name.trim());

/** The configured prayers that are off. */
export const prayersOff = (s: BotWorldState, p: CombatParams) =>
    p.prayers.filter(
        n =>
            !prayerActive(s, prayerIndex(n) ?? -1) &&
            // A flicked prayer (with `flick`, all of `prayers`) reads off while its flick's on is in flight, not when it needs turning on.
            !(p.flick !== undefined && flickInFlight(p, s.tick)),
    );

/** What to do about the configured prayers in this state. */
export function prayerChoice(s: BotWorldState, p: CombatParams): PrayerChoice {
    if (p.prayers.length === 0) return { kind: 'none' };
    if (s.prayers.prayerPoints > 0) {
        const names = prayersOff(s, p);
        return names.length > 0 ? { kind: 'turn-on', names } : { kind: 'none' };
    }
    // The fewest doses first: an opened potion frees its slot sooner.
    const [potion] = s.inventory
        .filter(i => PRAYER_POTION.test(i.name))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    if (potion && (findSkill(s, 'Prayer')?.level ?? 0) < (findSkill(s, 'Prayer')?.baseLevel ?? 0))
        return { kind: 'drink', item: potion };
    const protects = p.prayers.some(isProtection);
    return !protects || safeUnprotected(s, p) ? { kind: 'none' } : { kind: 'stop' };
}
