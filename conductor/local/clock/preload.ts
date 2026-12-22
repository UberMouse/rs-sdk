// `bun --preload <this file> <script>` runs the script on a fast stack's virtual clock: FAST_CLOCK is its file (clock.ts
// makes it), CLOCK_ROLE what the process is in the stack. Does nothing without them, or in a worker thread.
import { join } from './join';
import { type Role, ROLES } from './lockstep';

const { FAST_CLOCK, CLOCK_ROLE } = process.env;
if (Bun.isMainThread && FAST_CLOCK) {
    if (!ROLES.includes(CLOCK_ROLE as Role)) throw new Error(`CLOCK_ROLE must be one of ${ROLES.join(', ')}`);
    await join(FAST_CLOCK, CLOCK_ROLE as Role);
}
