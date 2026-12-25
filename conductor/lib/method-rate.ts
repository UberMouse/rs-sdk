// The measured XP/h of a training method (wiki/world/methods.ts), for the run watchdog's `lowrate` signal
// (lib/run-rate.ts). Reads the world index, so only the tools that already load it import this.
import { WORLD } from './world-index';
import type { MethodRate, RateStage } from './run-rate';

/** Methods whose plan goes on with other work once their cycle is done. The world index has the cycle alone. */
const STAGES: Readonly<Record<string, readonly RateStage[]>> = {
    // the bars are forged when there are enough of them: 453,125 XP in 1,447 ticks, the walk to Yanille too (UberBot4, 2026-12-25)
    'iron-ardougne-furnace-platebody': [
        {
            phases: ['hammer-coins', 'buy-hammer', 'load-bars', 'to-anvil', 'smith'],
            skill: 'Smithing',
            xpPerHour: 2_800_000,
        },
    ],
};

/**
 * The best `measured` figure of method `id` in `skill` (lower-case; default the method's own skill), or undefined (no such
 * method, or none measured). A method that trains several skills (a melee method's Prayer from buried bones) has a figure
 * per skill, and its own skill (`attack`) is not the one a plan like prayer-99 is held to: pass `skill`.
 */
export function methodRateOf(id: string | undefined, skill?: string): MethodRate | undefined {
    if (!id) return undefined;
    const def = WORLD.methods.find(m => m.id === id);
    if (!def) return undefined;
    const of = (skill ?? def.skill).toLowerCase();
    const rates = (def.measured ?? []).map(m => m.xpPerHour[of as keyof typeof m.xpPerHour] ?? 0).filter(r => r > 0);
    if (rates.length === 0) return undefined;
    return {
        method: id,
        skill: of.charAt(0).toUpperCase() + of.slice(1),
        xpPerHour: Math.max(...rates),
        ...(STAGES[id] && { stages: STAGES[id] }),
    };
}

/** The method rate of a run's `start` event (its `method` and `rateSkill`), for the watchdog's `lowrate` and `crowded` signals. */
export function startRateOf(events: readonly { type: string; [k: string]: unknown }[]): { methodRate?: MethodRate } {
    const start = events.find(e => e.type === 'start');
    const methodRate = methodRateOf(
        String(start?.method ?? '') || undefined,
        String(start?.rateSkill ?? '') || undefined,
    );
    return methodRate ? { methodRate } : {};
}
