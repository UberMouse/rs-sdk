// What a run's result reports of the world it changed, for a task run (engine.ts) and a plan (plan.ts) alike:
// the skills and inventory at its start, what it gained since, where the bot ended, and the tick-rate event.
import type { BotWorldState } from '../../sdk/types';
import { type TickRateSource, tickRateFields } from './tick-rate';
import { xpGainedSince } from './util';

/** Item name -> count held, a stack counted as its size. */
export function inventoryCounts(s: BotWorldState): Record<string, number> {
    const out: Record<string, number> = {};
    for (const i of s.inventory) out[i.name] = (out[i.name] ?? 0) + i.count;
    return out;
}

/** after - before, per item, leaving out the unchanged. */
export function countsDelta(before: Record<string, number>, after: Record<string, number>): Record<string, number> {
    const delta: Record<string, number> = {};
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const d = (after[name] ?? 0) - (before[name] ?? 0);
        if (d !== 0) delta[name] = d;
    }
    return delta;
}

/** A run's baseline: skill name -> XP and base level, and item name -> count, at its start. */
export interface RunLedger {
    xpBefore: Record<string, number>;
    levelBefore: Record<string, number>;
    /** Replaceable: a plan rebases it onto the state after its kit. */
    invBefore: Record<string, number>;
}

export function runLedger(first: BotWorldState): RunLedger {
    const xpBefore: Record<string, number> = {};
    const levelBefore: Record<string, number> = {};
    for (const k of first.skills) {
        xpBefore[k.name] = k.experience;
        levelBefore[k.name] = k.baseLevel;
    }
    return { xpBefore, levelBefore, invBefore: inventoryCounts(first) };
}

export interface RunGains {
    xpGained: Record<string, number>;
    levelsGained: Record<string, { from: number; to: number }>;
    inventoryDelta: Record<string, number>;
}

/** What the run gained from its baseline to `s`; nothing for no state. */
export function gainsSince(ledger: RunLedger, s: BotWorldState | null): RunGains {
    if (!s) return { xpGained: {}, levelsGained: {}, inventoryDelta: {} };
    const levelsGained: Record<string, { from: number; to: number }> = {};
    for (const k of s.skills) {
        const from = ledger.levelBefore[k.name] ?? k.baseLevel;
        if (k.baseLevel > from) levelsGained[k.name] = { from, to: k.baseLevel };
    }
    return {
        xpGained: xpGainedSince(s, ledger.xpBefore),
        levelsGained,
        inventoryDelta: countsDelta(ledger.invBefore, inventoryCounts(s)),
    };
}

/** Where and how the bot ended: nulls with no state or no player. */
export function endWorld(s: BotWorldState | null): {
    finalPos: { x: number; z: number; level: number } | null;
    hp: { current: number; max: number } | null;
    inCombat: boolean | null;
} {
    const p = s?.player;
    return {
        finalPos: p ? { x: p.worldX, z: p.worldZ, level: p.level } : null,
        hp: p ? { current: p.hp, max: p.maxHp } : null,
        inCombat: p ? p.combat.inCombat : null,
    };
}

/**
 * Logs the tick rate once: `started()` after the start event records whether that carried it, `note()` emits a
 * `tick-rate` event the first time it is measured if it did not.
 */
export function tickRateLog(source: TickRateSource | undefined, emit: (event: Record<string, unknown>) => void) {
    let logged = false;
    return {
        started(): void {
            logged = source?.get() !== undefined;
        },
        note(): void {
            const rate = source?.get();
            if (!rate || logged) return;
            logged = true;
            emit({ type: 'tick-rate', ...tickRateFields(rate) });
        },
    };
}
