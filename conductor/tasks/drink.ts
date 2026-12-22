import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { EAT_ATTEMPT_TICKS, eat } from '../actions/eat';
import { log } from '../core/op';
import { failStreak } from '../lib/streak';
import { defineTask } from '../lib/task';

const FAIL_LIMIT = 4;
/** One drink that did nothing. A potion has no eat delay and takes none from the next swing (consume.rs2 `_potion`), so a try waits no longer than an eat's; the next dose waits for it (eatDelayLeft). */
const DRINK_FAILS = failStreak({
    name: 'drinkFails',
    limit: FAIL_LIMIT,
    worstTicks: EAT_ATTEMPT_TICKS,
    what: 'drinks',
});

const Params = z.object({
    potions: z
        .array(z.string().trim().min(1))
        .min(1)
        .describe(
            'Potions to drink one dose of each, by name without the doses, case-insensitive, not a regex (e.g. ["Super strength", "Super attack"]). One that is not held is skipped.',
        ),
});

/** The held potion of that name with the fewest doses (an opened one is finished first, which frees its slot sooner). */
export const heldPotion = (s: BotWorldState, name: string): InventoryItem | undefined => {
    const doses = (i: InventoryItem) => {
        const m = /^(.*)\((\d)\)$/.exec(i.name);
        return m && m[1]!.toLowerCase() === name.toLowerCase() ? Number(m[2]) : undefined;
    };
    return s.inventory
        .filter(i => doses(i) !== undefined)
        .sort((a, b) => doses(a)! - doses(b)!)
        .at(0);
};

export default defineTask({
    name: 'drink',
    description:
        'Drinks one dose of each potion named that the pack holds, the one with the fewest doses first, and is done. ' +
        'Works in a fight. A plan times it on the boost left (`state.skills` level over baseLevel): a boost falls by 1 about every 100 ticks.',
    rules: ['At least one of `potions` is in the inventory, with any number of doses.'],
    params: Params,
    memory: () => ({ tried: 0, drunk: [] as string[] }),
    silent: [DRINK_FAILS],
    // A dose is one click that takes nothing from the fight: the plan hands the fight straight back.
    startInCombat: () => true,
    // A poisoned bot's antidote: its hits keep the combat flag up, so the low-HP guard would fail a foodless run before the dose.
    keepGoingWithoutFood: () => true,
    handsOver: () => true,

    preflight(ctx) {
        return ctx.params.potions.some(p => heldPotion(ctx.state(), p))
            ? null
            : `none of ${ctx.params.potions.join(', ')} in the inventory`;
    },

    steps: [
        {
            name: 'drink',
            when: () => true,
            *run(ctx) {
                const { potions } = ctx.params;
                const name = potions[ctx.memory.tried];
                if (name === undefined) return { done: `drank ${ctx.memory.drunk.join(', ')}` };
                const potion = heldPotion(ctx.state(), name);
                if (potion) {
                    const r = yield* eat(ctx, potion, EAT_ATTEMPT_TICKS);
                    if (!r.ok) return DRINK_FAILS.missWith(ctx, r.message);
                    DRINK_FAILS.clear(ctx);
                    yield* log(`drank a dose of ${potion.name}`);
                    ctx.memory.drunk.push(name);
                }
                ctx.memory.tried += 1;
            },
        },
    ],
});
