import { parseArgs, type ParseArgsConfig } from 'node:util';
import { redactCredentials } from '../../sdk/redact';
import type { BotWorldState } from '../../sdk/types';
import type { Counter } from './task';

type Skill = BotWorldState['skills'][number];

/**
 * Milliseconds per game tick on the local server (400, not the classic 600).
 * See learnings/local-server.md; set by NODE_TICKRATE in server/engine/src/util/Environment.ts.
 */
export const TICK_MS = 400;

/** Game ticks as whole seconds at the local tick length, for messages and descriptions. */
export const ticksToSeconds = (ticks: number): number => Math.round((ticks * TICK_MS) / 1000);

/** JSON with sorted keys, so equal values always give the same string (params grouping, command matching). */
export function canonical(v: unknown): string {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (v && typeof v === 'object') {
        const obj = v as Record<string, unknown>;
        return `{${Object.keys(obj)
            .sort()
            .map(k => `${JSON.stringify(k)}:${canonical(obj[k])}`)
            .join(',')}}`;
    }
    return JSON.stringify(v);
}

/** What an error says, for a log or a person: a failed page load or request names its address, and a client's holds the password. */
export function errMessage(e: unknown): string {
    return redactCredentials(e instanceof Error ? e.message : String(e));
}

/** An error's stack for a log; it repeats the message. */
export const errStack = (e: unknown): string | undefined =>
    e instanceof Error && e.stack !== undefined ? redactCredentials(e.stack) : undefined;

/** CLI tools: print the message to stderr and exit (1: failed, 2: usage). */
export function fail(message: string, code = 1): never {
    console.error(redactCredentials(message));
    process.exit(code);
}

/** parseArgs for CLI tools: an unknown or malformed flag is a usage error (exit 2), not a stack trace. */
export function parseCli<T extends ParseArgsConfig['options']>(options: T, usage: string) {
    try {
        return parseArgs({ args: process.argv.slice(2), allowPositionals: true, options });
    } catch (e) {
        fail(`${errMessage(e)}\n${usage}`, 2);
    }
}

/** Skill by name, ignoring case (`--until level:woodcutting:15` vs the game's "Woodcutting"). */
export function findSkill(state: BotWorldState, name: string): Skill | undefined {
    const lower = name.toLowerCase();
    // Most callers write the game's own spelling, and the plan lint asks this millions of times.
    return state.skills.find(k => k.name === name) ?? state.skills.find(k => k.name.toLowerCase() === lower);
}

/** XP over every skill. */
export const totalXp = (state: BotWorldState): number => state.skills.reduce((n, k) => n + k.experience, 0);

/** XP a skill has gained since `xpBefore` (skill name -> XP at the start of the run). */
export function skillXpGained(skill: Skill, xpBefore: Record<string, number>): number {
    return skill.experience - (xpBefore[skill.name] ?? skill.experience);
}

/** Skill name -> XP gained since `xpBefore`, only for skills that gained. */
export function xpGainedSince(state: BotWorldState, xpBefore: Record<string, number>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const k of state.skills) {
        const d = skillXpGained(k, xpBefore);
        if (d > 0) out[k.name] = d;
    }
    return out;
}

export const INVENTORY_SLOTS = 28;

export { countItemId, countItems, exactName } from './items';

/** The distance in tiles (Chebyshev) between two points. */
export const chebyshev = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** Straight-line distance in tiles between two world points. */
export function distance(a: { x: number; z: number }, b: { x: number; z: number }): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
}

/** The counter stored in `counts` under `key`; absent reads as 0. */
export function mapCounter(counts: Map<string, number>, key: string): Counter {
    return {
        add(by = 1) {
            const next = (counts.get(key) ?? 0) + by;
            counts.set(key, next);
            return next;
        },
        reset() {
            counts.delete(key);
        },
    };
}

// The stamp format lives in its own module so the plan viewer's page can bundle it without Node.
export { FILE_STAMP_PREFIX, fileStamp } from './stamp';
