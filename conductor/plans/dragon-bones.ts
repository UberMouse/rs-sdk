// One adult blue dragon of the Taverley Dungeon for its Dragon bones, which Toban wants (Watchtower), and up to the surface again:
// lesser demons stand by the gate and attack whoever stops there.
// With the Dragonfire shield worn a breath takes at most 5, and Protect from Melee stops every bite: no food was eaten in the
// measured fights. A route plays `dusty-key` for the key and visits Duke Horacio for the shield (Dragon Slayer) before this plan,
// and again after a death: it refuses to start without both.
import { FOODS } from '@conductor/lib/food';
import { retryUnhurt } from '@conductor/lib/on-fail';
import { definePlan, levelAtLeast, phase } from '@conductor/lib/plan';
import { wear, walk } from '@conductor/plans/lib/phases';
import { against } from '@conductor/plans/lib/weapon';
import combat from '@conductor/tasks/combat';

const WEAPON = against('blue_dragon', { rested: true });
const SHIELD = 'Dragonfire shield';
const BONES = 'Dragon bones';
/** Above the dungeon's ladder. */
const SURFACE = { x: 2884, z: 3396 };
const PROTECT = 'Protect from Melee';
/** The far side of the Dusty key's gate (2924,9803): no dragon comes there, but the lesser demons do. */
const GATE = { x: 2927, z: 9803 };

export default definePlan({
    name: 'dragon-bones',
    description: 'one adult blue dragon behind the Dusty key gate for its Dragon bones, and up to the surface',
    until: v => v.inv(BONES) > 0 && v.state.player!.worldZ < 9000,
    needs: [{ item: 'Dusty key' }, { item: SHIELD }, { item: WEAPON }],
    // held already, the bot only leaves
    needsUnless: v => v.inv(BONES) > 0,
    requires: { ...levelAtLeast('prayer', 43) },
    phases: [
        walk('out', SURFACE, v => v.inv(BONES) > 0, { onFail: 'retry', maxFails: 6 }, { tolerance: 3 }),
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
