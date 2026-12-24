// Nurmof's Adamant pickaxe in the Dwarven Mine under Falador: it mines for the superheat loop from Mining 31.
import { exact } from '@conductor/lib/intents';
import { definePlan } from '@conductor/lib/plan';
import { hasGoodPick } from '@conductor/plans/buy-pickaxe';
import { buy } from '@conductor/plans/lib/phases';

export const ADAMANT_COINS = 3_500;
const ADAMANT = exact('Adamant pickaxe', 'the best one 3,500 coins buy, and the loop wants no less');

export default definePlan({
    name: 'adamant-pickaxe',
    description: "Nurmof's Adamant pickaxe, for 3,200 coins",
    until: hasGoodPick,
    kit: [{ item: 'Coins', count: ADAMANT_COINS }],
    progress: v => `${v.coins}`,
    phases: [
        buy(
            'adamant',
            'Nurmof',
            { x: 2998, z: 9844 },
            [{ item: ADAMANT, count: 1, maxUnitPrice: ADAMANT_COINS }],
            v => !hasGoodPick(v),
            { onFail: 'retry', maxFails: 3 },
            // two, one back in 500 ticks
            { patience: 750 },
        ),
    ],
});
