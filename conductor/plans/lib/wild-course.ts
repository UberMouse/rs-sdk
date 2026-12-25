// The Wilderness agility course as plans/agility-99.ts and agility-wilderness.ts run it: where it is, and what a player's
// attack there does to the plan. Out first, eat up and restock at Edgeville, then back; the laps go on after.
import { WILDERNESS } from '@conductor/actions/courses';
import type { PlanView } from '@conductor/lib/plan';
import type { EndedRun } from '@conductor/lib/task';

export const DOOR = { x: 2998, z: 3915 };
export const EDGEVILLE = { x: 3094, z: 3492 };
/** Eaten up to this share of the maximum before the walk in. */
export const REST_HP = 0.9;

/** Inside the course's compound, or in its pit cave (whose ladder leads back into it). */
export const inCompound = (v: PlanView) => {
    const p = v.state.player;
    return !!p && !!WILDERNESS.closed?.holds({ x: p.worldX, z: p.worldZ, level: p.level });
};

/** Runs a player's attack ended, and the visits to the bank that answered them. */
const ATTACKED = 'attacked';
const RESTED = 'rested';
export const noteAttack = (r: EndedRun) => (r.code === 'attacked' ? [ATTACKED] : []);
/** The bank visit's counts: every attack so far is answered. */
export const noteRest = (r: EndedRun, v: PlanView) =>
    r.status === 'done' ? Array(v.count(ATTACKED) - v.count(RESTED)).fill(RESTED) : [];
/** Each player's attack is something new to the idle rail: it is the phases' `maxFails` that gives up on them. */
export const attacks = (v: PlanView) => v.count(ATTACKED);
/** A player attacked since the last visit to the bank. */
export const chased = (v: PlanView) => v.count(ATTACKED) > v.count(RESTED);
/**
 * Started in the Wilderness (`wild`, the plan's own test of it) or the pit cave, with none of `runs` made: what the process
 * before met there is not known, so it leads out first.
 */
export const strayed = (v: PlanView, wild: boolean, runs: readonly string[]) =>
    (wild || inCompound(v)) && runs.every(name => v.runs(name) === 0);

const GOES_ON: ReadonlySet<string> = new Set(['losing-fight', 'low-hp', 'attacked']);
/** A lost fight or a refused eat under attack, in the compound or on the laps: standing still is worse than going on. */
export const retryInside = (r: EndedRun) => (GOES_ON.has(r.code ?? '') ? 'retry' : 'fail');
export const retryAttacked = (r: EndedRun) => (r.code === 'attacked' ? 'retry' : 'fail');
