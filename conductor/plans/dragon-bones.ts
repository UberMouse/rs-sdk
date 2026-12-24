// One adult blue dragon of the Taverley Dungeon for its Dragon bones, which Toban wants (Watchtower), and out by the gate again.
// With the Dragonfire shield worn a breath takes at most 5, and Protect from Melee stops every bite: no food was eaten in the
// measured fights. The Dusty key comes from the plan `dusty-key`; the shield from Dragon Slayer.
import { FOODS } from '@conductor/lib/food';
import { retryUnhurt } from '@conductor/lib/on-fail';
import { definePlan, levelAtLeast, phase } from '@conductor/lib/plan';
import { wear, walk } from '@conductor/plans/lib/phases';
import { against } from '@conductor/plans/lib/weapon';
import combat from '@conductor/tasks/combat';

const WEAPON = against('blue_dragon', { rested: true });
const SHIELD = 'Dragonfire shield';
const BONES = 'Dragon bones';
const PROTECT = 'Protect from Melee';
/** The far side of the Dusty key's gate (2924,9803), where no dragon comes. */
const GATE = { x: 2927, z: 9803 };

export default definePlan({
    name: 'dragon-bones',
    description: 'one adult blue dragon behind the Dusty key gate for its Dragon bones, and out again',
    until: v => v.inv(BONES) > 0 && v.state.player!.worldX > 2925,
    needs: [{ item: 'Dusty key' }, { item: SHIELD }, { item: WEAPON }],
    // held already, the bot only leaves
    needsUnless: v => v.inv(BONES) > 0,
    requires: { ...levelAtLeast('prayer', 43) },
    phases: [
        walk('out', GATE, v => v.inv(BONES) > 0, { onFail: 'retry', maxFails: 6 }, { tolerance: 1 }),
        wear('shield', [SHIELD], v => v.worn(SHIELD) === 0, { onFail: 'retry', maxFails: 3 }),
        walk(
            'to-gate',
            GATE,
            v => v.state.player!.worldZ < 9000 || v.state.player!.worldX > 2935,
            { onFail: 'retry', maxFails: 4 },
            { tolerance: 3 },
        ),
        phase(
            combat,
            {
                target: 'Blue dragon',
                skill: 'Strength',
                allowMaxed: true,
                weapon: WEAPON,
                special: true,
                prayers: [PROTECT, 'Ultimate Strength'],
                flick: PROTECT,
                food: [...FOODS],
                foodless: true,
                loot: [BONES],
                area: { x: 2902, z: 9801, radius: 9 },
                maxLevelGap: 60,
            },
            { name: 'dragon', until: v => v.inv(BONES) > 0, onFail: retryUnhurt, maxFails: 2 },
        ),
    ],
});
