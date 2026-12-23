// What a phase's failure means where one more try is right for some failures and wrong for others (`Phase.onFail`).
import type { OnFail } from './plan';

/** The low-HP guard gave the run up (lib/interrupts.ts): out of food, or eating did not keep up. */
const HURT: ReadonlySet<string> = new Set(['low-hp', 'losing-fight']);

/** Tried again, unless the last try ended low on Hitpoints: the next would start with the same pack and less HP. */
export const retryUnhurt: OnFail = r => (r.code !== undefined && HURT.has(r.code) ? 'fail' : 'retry');

/** Tried again, unless the shelf was empty: it still is, and what the coins are for is the route's to put off. */
export const retryStocked: OnFail = r => (r.code === 'sold-out' ? 'fail' : 'retry');
