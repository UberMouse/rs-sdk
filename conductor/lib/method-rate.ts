// The measured XP/h of a training method (wiki/world/methods.ts), for the run watchdog's `lowrate` signal
// (lib/run-rate.ts). Reads the world index, so only the tools that already load it import this.
import { WORLD } from './world-index';
import type { MethodRate } from './run-rate';

/** The best `measured` figure of method `id` in its own skill, or undefined (no such method, or none measured). */
export function methodRateOf(id: string | undefined): MethodRate | undefined {
    if (!id) return undefined;
    const def = WORLD.methods.find(m => m.id === id);
    if (!def) return undefined;
    const rates = (def.measured ?? []).map(m => m.xpPerHour[def.skill] ?? 0).filter(r => r > 0);
    if (rates.length === 0) return undefined;
    return { method: id, skill: def.skill.charAt(0).toUpperCase() + def.skill.slice(1), xpPerHour: Math.max(...rates) };
}
