// The special attack of the weapon in hand, used whenever its energy is back. The bar is a toggle (specwep.rs2 `toggle_sa`): switched on,
// the next swing is the special and switches it off. Unlike a prayer click it leaves the fight alone, so it costs one packet and no
// attack after it. It stays off the tick of a flick, whose clicks and attack are the 5 packets the server takes a tick (lib/prayer-flick.ts).
// Energy comes back 10% every 50 ticks: a Dragon dagger's or longsword's 25% is one special every 125.
import { type Op, log, send } from '../core/op';
import type { BotWorldState } from '../../sdk/types';
import { ownFight, type TaskGuard } from './interrupts';
import { exactName } from './util';
import { flickedOn } from './prayer-flick';

/** Percent of the energy a special takes, by weapon (`sa_energy`, skill_combat/configs). */
const SPECIAL_ENERGY: Readonly<Record<string, number>> = {
    'Dragon dagger': 25,
    'Dragon dagger(p)': 25,
    'Dragon longsword': 25,
    'Dragon mace': 25,
};
/** A target with fewer hitpoints would die to a plain swing about as soon: the energy is kept for the next one. */
export const SPECIAL_MIN_HP = 25;
/** Ticks for a click to show in the state: a second one before that would switch the special off again. */
export const SPECIAL_SETTLE_TICKS = 3;

/** The special's cost for the weapon in hand, or undefined for one without. */
export function specialCost(s: BotWorldState): number | undefined {
    const name = Object.keys(SPECIAL_ENERGY).find(n => s.equipment.some(i => exactName(n).test(i.name)));
    return name === undefined ? undefined : SPECIAL_ENERGY[name];
}

/** A guard that switches the special on in a fight with energy for it. `key` is the run's params, as for its flick. */
export function specialGuard(key: object): TaskGuard {
    let clicked = -Infinity;
    return {
        name: 'special',
        policy: 'suspend',
        episode: () => ({}),
        when: s => {
            const cost = specialCost(s);
            if (cost === undefined || s.specialActive || (s.specialEnergy ?? 0) < cost) return false;
            if (s.tick - clicked < SPECIAL_SETTLE_TICKS || flickedOn(key, s.tick) || !ownFight(s)) return false;
            const target = s.nearbyNpcs.find(n => n.index === s.player?.combat.targetIndex);
            return target !== undefined && (target.hp === null || target.hp >= SPECIAL_MIN_HP);
        },
        *run(s): Op<void> {
            clicked = s.tick;
            const r = yield* send({ type: 'setSpecialAttack', on: true, reason: 'special attack' });
            if (!r.success) yield* log(`special attack: ${r.message}`);
        },
    };
}
