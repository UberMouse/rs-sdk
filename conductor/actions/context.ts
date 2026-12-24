// What an op reads besides its arguments, and the result types ops share (`Failure`,
// `ReasonOf`). A task step passes its TaskContext; a test or an integration test passes its driver.
import type { BotWorldState } from '../../sdk/types';
import type { WalkWorld } from '../lib/walk-graph';
import type { HeldQueue } from './held-queue';
import type { Pathfinder } from './paths';

/** An op's failure: `reason` is one of the values the op names in its result type, `message` says what happened. */
export type Failure<R extends string> = { ok: false; reason: R; message: string };
/** The reasons an op's result type `T` can fail with. */
export type ReasonOf<T> = Extract<T, Failure<string>>['reason'];

/**
 * `moving`: moves are about to be sent, and until the next note nobody can say what the bank holds. Then its whole
 * contents (name -> count) as the op worked them out, `sure` unless it ended with moves it had not seen land.
 */
export type BankNote = 'moving' | { counts: ReadonlyMap<string, number>; sure: boolean };

/** The leave a route gives its walks to cast. */
export interface WalkSpells {
    /** Runes (name -> count) that must still be held or banked after a cast: a later leg casts them. */
    keep: Readonly<Record<string, number>>;
}

/** A walk's own word on casting: `true` freely, `{ leaves }` only a cast after which the pack still holds these runes (name -> count). */
export type CastRule = boolean | { leaves: Readonly<Record<string, number>> };

export interface ActionContext {
    /** The latest state. Ops read the game through it, never through the SDK. */
    state(): BotWorldState;
    /** Where walkTo gets its routes; omitted, the SDK's collision data (`collisionPaths`). Tests pass their own. */
    readonly pathfinder?: Pathfinder;
    /** Where walkTo plans its way (lib/walk-graph.ts); omitted, the world index's. Tests pass their own. */
    readonly walkWorld?: WalkWorld;
    /**
     * Ticks the running step has left before the engine ends the run for overrunning its budget
     * (`stepTimeoutMs` as ticks): waiting this many more is still within it, one more is not. Undefined
     * outside a generator step, and where there is no engine (`OP_ALONE`).
     */
    stepTicksLeft(): number | undefined;
    /**
     * The bank's count of an item (by name, as the bank names it) as last seen open: the plan's record before this
     * run (lib/plan.ts PlanView.bank), then what the run itself has seen (lib/bank-memory.ts); 0 for an item the
     * record does not list. Absent when no bank record exists. walkTo plans a bank detour on it.
     */
    bank?(item: string): number;
    /** Set, every walkTo of the run may cast a teleport, whatever its WalkOptions.spells (the route's rule, lib/plan.ts PlanDef.spells). */
    readonly walkSpells?: WalkSpells;
    /**
     * Tells of an op's moves what an open bank may not show, as a transfer can close the bank behind itself (BankNote).
     * A no-op where nothing keeps a bank record.
     */
    noteBank(note: BankNote): void;
    /** Clicks an earlier run sent on this prayer (its index) may still be landing (lib/owed-prayers.ts): the state may not show what it will be. */
    prayerLanding?(index: number): boolean;
    /** Anything in this run has clicked prayer `index` a moment ago (lib/owed-prayers.ts): the state may not show it yet, and one more click would undo it. */
    prayerClicked?(index: number): boolean;
    /**
     * This market owner still knows the account stole from his stall (lib/theft-memory.ts): spoken to he sets the guards on
     * it, so openShop does not open his shop. Null: not known, nothing keeps the thefts here.
     */
    robbed(owner: string): boolean | null;
    /**
     * Item actions the run does on the way: walkTo steps the queue on every tick of its legs, and the bank task works
     * what is left before it opens the bank. Absent when the run carries none (a plan phase's `carry`).
     */
    readonly carry?: HeldQueue;
}

/** The context of an op run without the engine (a test, a tool): no step budget, no bank record, no thefts known. */
export const OP_ALONE: Pick<ActionContext, 'stepTicksLeft' | 'noteBank' | 'robbed'> = {
    stepTicksLeft: () => undefined,
    noteBank: () => {},
    robbed: () => null,
};
