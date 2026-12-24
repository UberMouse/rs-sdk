// The run watchdog's `resting` signal: the low-HP guard holds the bot still until its HP is back. With no food in the pack that
// takes thousands of ticks (a point a minute), and all it shows elsewhere is a walk that gets nowhere. Pure, but for `bankedMeals`.
import { readFileSync } from 'node:fs';
import type { DangerSample } from './danger-watch';
import { FOODS, reservedFood } from './food';
import type { LogEvent } from './run-logs';
import type { Finding } from './run-watchdog';

/** Standing on the guard this long is a finding: a guard that eats or walks away from a fight is done in a few ticks. */
export const RESTING_TICKS = 200;
const GUARD_STEP = 'interrupt:low-hp';

const stepsOf = (e: LogEvent) => (e.stepRuns ?? {}) as Record<string, number>;
/** Between these two reports the phase run did nothing but stand on the guard. */
function restedBetween(a: LogEvent, b: LogEvent): boolean {
    const [was, is] = [stepsOf(a), stepsOf(b)];
    const ran = Object.keys(is).filter(k => is[k] !== (was[k] ?? 0));
    return (
        ran.length === 1 &&
        ran[0] === GUARD_STEP &&
        String(a.gained ?? '') === String(b.gained ?? '') &&
        // nothing eaten
        (a.inventory === undefined || JSON.stringify(a.inventory) === JSON.stringify(b.inventory))
    );
}

export interface RestInput {
    plan: string;
    phase: string;
    running: LogEvent;
    phaseEvents: readonly LogEvent[];
    /** The phase run's HP and combat per tick, where it is recorded (lib/danger-watch.ts). */
    samples?: readonly DangerSample[] | undefined;
    /** The food in the bank, where that is known. */
    bankFood?: number | undefined;
    now: number;
}

/** The bot has stood on the low-HP guard for RESTING_TICKS up to its last report, out of any fight. */
export function restingFinding(i: RestInput): Finding | null {
    const reports = i.phaseEvents.filter(e => e.type === 'progress' && typeof e.tick === 'number');
    const last = reports.at(-1);
    if (!last) return null;
    const all = typeof i.running.tick === 'number' ? [i.running, ...reports] : reports;
    let from = all.length - 1;
    while (from > 0 && restedBetween(all[from - 1]!, all[from]!)) from--;
    const [begin, end] = [Number(all[from]!.tick), Number(last.tick)];
    if (end - begin < RESTING_TICKS) return null;
    const seen = (i.samples ?? []).filter(s => s.t <= i.now && s.tick >= begin);
    if (seen.filter(s => s.inCombat).length > seen.length / 2) return null;
    const at = seen.at(-1);
    const hp = at ? `${at.hp} of ${at.maxHp} HP` : 'low HP';
    return {
        signal: 'resting',
        plan: i.plan,
        key: `resting:${String(i.running.runId)}:${begin}`,
        evidence: `${i.phase} has stood still for ${end - begin} ticks, resting at ${hp}; food in the bank: ${i.bankFood ?? 'not known'}`,
        detail: {
            phase: i.phase,
            ticks: end - begin,
            ...(at && { hp: at.hp, maxHp: at.maxHp }),
            ...(i.bankFood !== undefined && { bankFood: i.bankFood }),
        },
    };
}

/**
 * The food in the bank as the bot's bank record (lib/bank-record.ts) in `file` has it, in doubt or not, less what a quest still to be
 * done keeps; undefined without one.
 */
export function bankedMeals(file: string, questDone: (id: string) => boolean): number | undefined {
    try {
        const { counts } = JSON.parse(readFileSync(file, 'utf8')) as { counts: [string, number][] };
        return counts.reduce(
            (n, [name, count]) =>
                FOODS.includes(name) ? n + Math.max(0, count - reservedFood({ questDone }, name)) : n,
            0,
        );
    } catch {
        return undefined;
    }
}
