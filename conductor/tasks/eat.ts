import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { EAT_WAIT_TICKS } from '../actions/eat';
import { eatStep } from '../lib/eat-step';
import { failStreak } from '../lib/streak';
import { defineTask } from '../lib/task';
import { exactName } from '../lib/util';

const EAT_FAILS = failStreak({ name: 'eatFails', limit: 3, worstTicks: EAT_WAIT_TICKS, what: 'eats' });

const Params = z.object({
    food: z.string().min(1).describe('The food to eat, by its whole name compared case-insensitively.'),
    to: z.number().min(0.1).max(1).default(0.85).describe('Eat until HP is at least this fraction of the maximum.'),
    beforeGuard: z
        .boolean()
        .default(false)
        .describe(
            'At low HP this food goes before the better one the low-HP guard would pick, while nothing hits the bot and it is not near death.',
        ),
});
type EatParams = z.infer<typeof Params>;

const enough = (s: BotWorldState, p: EatParams) => !!s.player && s.player.hp >= Math.ceil(s.player.maxHp * p.to);
const heldFood = (s: BotWorldState, p: EatParams) => s.inventory.find(i => exactName(p.food).test(i.name));

export default defineTask({
    name: 'eat',
    description:
        'Eats one food from the pack until HP is at least `to` of the maximum, or none is left. ' +
        'For a plan to top HP up before a trip that must not start low: the shared low-HP guard only eats once HP is low.',
    outcomes: {
        'no-food': 'The food ran out with HP still under `to`.',
    },
    params: Params,
    silent: [EAT_FAILS],
    // Out of food the step ends the run; resting for HP to come back is the guard's job, not this one.
    keepGoingWithoutFood: () => true,
    healsItself: (_s, p) => p.beforeGuard,

    steps: [
        {
            name: 'enough',
            when: ctx => enough(ctx.state(), ctx.params),
            run: ctx => ({ done: `hp ${ctx.state().player?.hp}` }),
        },
        eatStep<EatParams>({
            wants: (s, p) => !!heldFood(s, p),
            food: heldFood,
            streak: EAT_FAILS,
            failText: (f, r) => `could not eat ${f.name}: ${r.message}`,
        }),
        {
            name: 'no-food',
            when: () => true,
            run: ctx => ({
                done: `no ${ctx.params.food} left, hp ${ctx.state().player?.hp}`,
                code: 'no-food',
            }),
        },
    ],
});
