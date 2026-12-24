import { z } from 'zod/v4';
import { epilogue, EPILOGUE_GRACE_TICKS, EPILOGUE_TICKS } from '../lib/epilogue';
import { FLICK_PRAYERS } from '../lib/prayer-flick';
import { playerAttack } from '../lib/player-guard';
import { defineTask } from '../lib/task';
import { stuckWindowMs } from '../lib/stuck-window';

/** The epilogue's budget and grace. */
const STEP_TICKS = EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS;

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
    prayed: z
        .array(z.string())
        .optional()
        .describe(
            'Protection prayers the failed run left on: switched off once safe. Any other prayer stays as it is.',
        ),
    landing: z
        .array(
            z.object({
                name: z.string().describe('The prayer, by its name.'),
                at: z.number().int().describe('The tick of the last click on it.'),
            }),
        )
        .optional()
        .describe(
            'Of `prayed`, those the last clicks of the failed run may still switch on, and the tick of the last: not clicked until that shows.',
        ),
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
    holdsPrayers: () => FLICK_PRAYERS,
    allow: ['low-hp'],
    allowWilderness: () => 'leaves',
    outcomes: {
        'still-attacked': 'Still under attack when the time ran out.',
        poisoned: 'Out of combat but still poisoned: no antipoison was drunk.',
    },
    // Before the first look of the player guard, which clicks ahead of the step: one more click would undo one still landing.
    preflight(ctx) {
        const now = ctx.state().tick;
        for (const c of ctx.params.landing ?? []) if (c.at <= now) playerAttack(ctx).clicked(c.at);
        return null;
    },
    steps: [
        {
            name: 'disengage',
            when: () => true,
            *run(ctx) {
                const { safe = null, poisonedAt, prayed, landing } = ctx.params;
                const r = yield* epilogue(
                    ctx,
                    safe,
                    undefined,
                    EPILOGUE_TICKS,
                    undefined,
                    poisonedAt,
                    undefined,
                    true,
                    {
                        prayed,
                        landing,
                    },
                );
                if (!r) return { done: 'not under attack' };
                const what = `${r.actions.join(', ') || 'waited'}; hp ${r.hpAfter}/${r.maxHp}`;
                if (r.ended === 'safe') {
                    return { done: `out of the fight: ${what}` };
                }
                if (r.ended === 'poisoned') return { fail: `still poisoned: ${what}`, code: 'poisoned' };
                if (r.ended === 'timeout') return { fail: `still under attack: ${what}`, code: 'still-attacked' };
                return { fail: `disengage ended ${r.ended}: ${what}` };
            },
        },
    ],
});
