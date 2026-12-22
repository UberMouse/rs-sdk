import { z } from 'zod/v4';
import { wait } from '../core/op';
import { COMBAT_FLAG_TICKS } from '../lib/combat-flag';
import { epilogue, EPILOGUE_GRACE_TICKS, EPILOGUE_TICKS } from '../lib/epilogue';
import { findFood, isAttacked, lowForAttackers } from '../lib/interrupts';
import { defineTask } from '../lib/task';
import { stuckWindowMs } from '../lib/watchdog';

/** The epilogue's budget and grace, then the wait for the combat flag. */
const STEP_TICKS = EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS + COMBAT_FLAG_TICKS;

const Point = z.object({
    x: z.number().describe('World tile x coordinate.'),
    z: z.number().describe('World tile z coordinate (north).'),
    level: z.number().int().describe('The floor.'),
});

const Params = z.object({
    safe: Point.optional().describe(
        'Where the bot last stood out of combat: walked toward when it lies away from the attacker.',
    ),
    poisonedAt: z
        .number()
        .int()
        .optional()
        .describe('The tick of the last poisoning seen, which the latest messages may no longer show.'),
});

// No shared low-hp guard: the epilogue eats, teleports and walks by HP itself, and the guard would cut it off (with no
// food in a fight, by failing the run).
export default defineTask({
    name: 'disengage',
    description:
        'Gets the bot out of a fight it did not choose: the safety step every run ends with, as a task. It eats at low HP, ' +
        'stands and fights its own target only if never low and not outlevelled, else walks away (never deeper into the Wilderness), ' +
        'prays protection against what hits it, makes for the nearest bank when it cannot shake it, ' +
        'teleports when low with no food, and cures or restocks a poisoned bot. It may start in combat. Done once nothing attacks it; failed if ' +
        `still attacked or poisoned after about ${EPILOGUE_TICKS} ticks. The plan runner runs it when a phase is refused ` +
        'under attack; a plan needs no phase of its own for that.',
    params: Params,
    silent: [STEP_TICKS],
    stepTimeoutMs: stuckWindowMs(STEP_TICKS),
    startInCombat: () => true,
    allow: ['low-hp'],
    allowWilderness: () => true,
    outcomes: {
        'still-attacked': 'Still under attack when the time ran out, or attacked again as it ended.',
        poisoned: 'Out of combat but still poisoned: no antipoison was drunk.',
    },
    steps: [
        {
            name: 'disengage',
            when: () => true,
            *run(ctx) {
                const { safe = null, poisonedAt } = ctx.params;
                const r = yield* epilogue(ctx, safe, undefined, EPILOGUE_TICKS, undefined, poisonedAt, undefined, true);
                if (!r) return { done: 'not under attack' };
                const what = `${r.actions.join(', ') || 'waited'}; hp ${r.hpAfter}/${r.maxHp}`;
                if (r.ended === 'safe') {
                    // The combat flag outlasts the fight, and the low-hp guard fails a run at low HP with no food while
                    // it is up: the next run must find it down, to rest instead.
                    const s = ctx.state();
                    if (lowForAttackers(s) && !findFood(s))
                        yield* wait('combat flag down', x => !x.player?.combat.inCombat, COMBAT_FLAG_TICKS);
                    if (isAttacked(ctx.state())) return { fail: `attacked again: ${what}`, code: 'still-attacked' };
                    return { done: `out of the fight: ${what}` };
                }
                if (r.ended === 'poisoned') return { fail: `still poisoned: ${what}`, code: 'poisoned' };
                if (r.ended === 'timeout') return { fail: `still under attack: ${what}`, code: 'still-attacked' };
                return { fail: `disengage ended ${r.ended}: ${what}` };
            },
        },
    ],
});
