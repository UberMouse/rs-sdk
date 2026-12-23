// Generic stop conditions the conductor attaches to any task, so tasks don't
// each re-implement "until level X" / "for N minutes".
import type { BotWorldState } from '../../sdk/types';
import { findSkill, skillXpGained } from './util';

export type StopCondition =
    | { kind: 'level'; skill: string; level: number }
    | { kind: 'xp'; skill: string; amount: number }
    | { kind: 'minutes'; minutes: number }
    | { kind: 'ticks'; ticks: number }
    // the caller's own reason to end the run, asked at every look (a route's XP rate watch); a recording has it without `why`
    | { kind: 'halt'; why?(): string | null };

/**
 * Parse `level:woodcutting:15`, `xp:woodcutting:500`, `minutes:5`, `ticks:750`. Under run-task `minutes` is wall-clock
 * minutes (at a 200 ms tick it is twice the game time it is at 400 ms); `ticks` counts game ticks from the run's
 * start, the stop to use when the run's game time matters (lib/tick-rate.ts): 150 ticks is a game minute at 400 ms.
 */
export function parseStop(spec: string): StopCondition {
    const parts = spec.split(':');
    const n = Number(parts[parts.length - 1]);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`bad --until "${spec}": last part must be a positive number`);
    switch (parts[0]) {
        case 'level':
            if (parts.length !== 3) break;
            return { kind: 'level', skill: parts[1]!, level: n };
        case 'xp':
            if (parts.length !== 3) break;
            return { kind: 'xp', skill: parts[1]!, amount: n };
        case 'minutes':
            if (parts.length !== 2) break;
            return { kind: 'minutes', minutes: n };
        case 'ticks':
            if (parts.length !== 2) break;
            return { kind: 'ticks', ticks: n };
    }
    throw new Error(`bad --until "${spec}": expected level:<skill>:<n>, xp:<skill>:<n>, minutes:<n> or ticks:<n>`);
}

/** A stop as `--until` takes it (the inverse of `parseStop`). */
export function formatStop(c: StopCondition): string {
    switch (c.kind) {
        case 'level':
            return `level:${c.skill}:${c.level}`;
        case 'xp':
            return `xp:${c.skill}:${c.amount}`;
        case 'minutes':
            return `minutes:${c.minutes}`;
        case 'ticks':
            return `ticks:${c.ticks}`;
        case 'halt':
            return 'halt';
    }
}

export function describeStop(c: StopCondition): string {
    switch (c.kind) {
        case 'level':
            return `${c.skill} level ${c.level}`;
        case 'xp':
            return `+${c.amount} ${c.skill} xp`;
        case 'minutes':
            return `${c.minutes} min`;
        case 'ticks':
            return `${c.ticks} ticks`;
        case 'halt':
            return 'a halt';
    }
}

/** Returns a reason when any condition is met, else null. `elapsedMs`: wall time since the run started; `elapsedTicks`: game ticks since it started. */
export function checkStops(
    stops: StopCondition[],
    state: BotWorldState,
    xpBefore: Record<string, number>,
    elapsedMs: number,
    elapsedTicks: number,
): string | null {
    for (const c of stops) {
        if (c.kind === 'halt') {
            const why = c.why?.();
            if (why) return why;
        }
        if (c.kind === 'minutes' && elapsedMs >= c.minutes * 60_000) {
            return `reached ${describeStop(c)}`;
        }
        if (c.kind === 'ticks' && elapsedTicks >= c.ticks) return `reached ${describeStop(c)}`;
        if (c.kind === 'level') {
            const k = findSkill(state, c.skill);
            if (k && k.baseLevel >= c.level) return `reached ${describeStop(c)}`;
        }
        if (c.kind === 'xp') {
            const k = findSkill(state, c.skill);
            if (k && skillXpGained(k, xpBefore) >= c.amount) return `reached ${describeStop(c)}`;
        }
    }
    return null;
}

/** Fail fast on a typo'd skill name rather than running forever. */
export function validateStops(stops: StopCondition[], state: BotWorldState): void {
    for (const c of stops) {
        if ((c.kind === 'level' || c.kind === 'xp') && !findSkill(state, c.skill)) {
            throw new Error(
                `unknown skill "${c.skill}" in --until; skills: ${state.skills.map(s => s.name).join(', ')}`,
            );
        }
    }
}
