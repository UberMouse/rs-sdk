// What one cure has learnt so far (wake.ts).
export interface WakeMemory {
    /** A cure is under way: it goes on off its ground and over the line it began under. */
    curing: boolean;
    /** Nothing helped: the bot is the plan's until its Hitpoints are back over the line. */
    givenUp: boolean;
    /** Steps that failed or changed nothing, left out from then on. */
    failed: Set<string>;
    steps: number;
}
export const wakeMemory = (): WakeMemory => ({ curing: false, givenUp: false, failed: new Set(), steps: 0 });
