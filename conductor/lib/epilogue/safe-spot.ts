// What the epilogue takes from the states of the run before it: where the bot last stood out of combat, the last poisoning,
// and what attacked it where.
import type { BotWorldState } from '../../../sdk/types';
import { clientSince } from '../client-clock';
import { settleCombatFlags } from '../combat-flag';
import { type Attack, attackWatch } from '../exposure';
import { inFight } from '../interrupts';
import {
    FRESH_HIT_TICKS,
    POISON_HIT_SLACK_TICKS,
    POISON_HIT_TICKS,
    poisonedAt,
    poisonPin,
    withoutLoginPoison,
} from '../poison';
import { facingFoes } from '../threat';

export type SafeSpot = { x: number; z: number; level: number };

/** What the epilogue takes from the run's state updates. */
export interface SafeTracker {
    spot(): SafeSpot | null;
    poisonedAt?(): number | null;
    attacks?(): Attack[];
}

/**
 * Remembers where the bot last stood out of combat, from the states it is fed (`sdk.onStateUpdate`): the place to
 * run back to. Null until it has seen one. It also carries the last evidence of a poison (poisonedAt) across states,
 * and renews a seen poisoning from its rhythm: two fresh hits with nothing facing a player that could have dealt them
 * (facingFoes), POISON_HIT_TICKS apart. A
 * lone such hit (a monster's last blow before it died) does not. A poison no message announced is proven by its hits
 * as for the drivers (poisonPin), but is kept here after they drop it: the safer side for leaving. Not one only a login
 * speaks for, nor anything from before a new client, nor any from a client that marks a poison's hits: that ends with the pin.
 */
export function safeSpotTracker(): SafeTracker & { observe(s: BotWorldState): void } {
    let spot: SafeSpot | null = null;
    let poisoned: number | null = null;
    /** The same with what a login says now. */
    let shown: number | null = null;
    let last = { tick: -1, since: 0 };
    // The last fresh hit taken with none of facingFoes about, since the poisoning.
    let unfaced: number | null = null;
    /** The client marks the poison's hits, so the pin knows when it is over. */
    let marks = false;
    const watch = attackWatch();
    let pin = poisonPin();
    return {
        observe(raw) {
            const since = clientSince(raw);
            // On one clock over several clients (lib/client-clock.ts) the pin cannot see a new one; the states' own carries on.
            if (since !== last.since) pin = poisonPin();
            if (raw.tick < last.tick || since !== last.since) poisoned = unfaced = null;
            last = { tick: raw.tick, since };
            // out of combat as the run's own states say it (lib/combat-flag.ts)
            const s = pin(settleCombatFlags(raw));
            watch.observe(s);
            marks ||= s.combatEvents.some(e => e.poison === true);
            poisoned = poisonedAt(withoutLoginPoison(s), marks ? null : poisoned);
            const hit = s.player?.combat.lastDamageTick ?? -1;
            if (poisoned === null) unfaced = null;
            else if (hit >= 0 && hit !== unfaced && s.tick - hit <= FRESH_HIT_TICKS && facingFoes(s).length === 0) {
                if (unfaced !== null && Math.abs(hit - unfaced - POISON_HIT_TICKS) <= POISON_HIT_SLACK_TICKS)
                    poisoned = Math.max(poisoned, hit);
                unfaced = hit;
            }
            shown = poisonedAt(s, poisoned);
            const p = s.player;
            if (p && !p.combat.inCombat && !inFight(s)) spot = { x: p.worldX, z: p.worldZ, level: p.level };
        },
        spot: () => spot,
        poisonedAt: () => shown,
        attacks: watch.attacks,
    };
}

/** What `trackSafeSpot` needs of the SDK. */
interface StateSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (state: BotWorldState) => void): () => void;
}

/** A safe-spot tracker fed by `sdk`'s state updates from now on; `stop` unsubscribes. */
export function trackSafeSpot(sdk: StateSource): SafeTracker & { stop(): void } {
    const tracker = safeSpotTracker();
    const first = sdk.getState();
    if (first) tracker.observe(first);
    const { spot, poisonedAt: poisoning, attacks } = tracker;
    return { spot, poisonedAt: poisoning, attacks, stop: sdk.onStateUpdate(s => tracker.observe(s)) };
}
