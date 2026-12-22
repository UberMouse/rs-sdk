// Herblore secondaries the Iron Man account can gather near Falador: Snape grass, from the two ground spawns west of the
// Crafting Guild (Prayer and Fishing potions from Ranarr and Avantoe: 2,200-2,800 XP each, 35-50 ticks apiece), and the
// Limpwurt roots the Hobgoblins beside them drop while the grass respawns (Strength and Super strength potions). A leg kills
// Hobgoblins for a root, then takes the two grass that respawned; the bank at Falador West holds the stock. Ends once
// Snape grass is banked. Alongside herblore-edgeville-full (the Edgeville plan that brews what this one stocks), and unrelated
// to herblore-edgeville.ts, which it does not replace.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import pickup from '@conductor/tasks/pickup';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import travel from '@conductor/tasks/travel';

const hobgoblins = { x: 2908, z: 3288, radius: 22 };
const snapeSpawns = { x: 2906, z: 3296, radius: 4 };
const faladorBank = place('bank:falador-west-bank').area(4);
const FOOD = 'Swordfish';
/** Hobgoblins take a 99-hp bot to about 48 hp every ~60 s: 5 Swordfish last a leg or two. */
const MIN_FOOD = 5;
const PACK_FREE = 28 - MIN_FOOD;
const SNAPE = 100;
/**
 * A leg: this many roots (a kill or two's wait), then this much grass. The two spawns respawn in 30 ticks (respawnrate in
 * potions_additives.obj); the ~95 ticks per grass measured came from the kill loop between takes, about 3 grass per root's kills.
 */
const ROOTS_PER_LEG = 1;
const GRASS_PER_LEG = 3;

const food = (v: PlanView) => v.inv(FOOD);
const roots = (v: PlanView) => v.inv('Limpwurt root');
const grass = (v: PlanView) => v.inv('Snape grass');
const grassBanked = (v: PlanView) => v.bank('Snape grass') ?? 0;
const atBank = (v: PlanView) => v.within(faladorBank);
const atHobgoblins = (v: PlanView) => v.within(hobgoblins);
const packFull = (v: PlanView) => v.free <= 1;
/**
 * The roots held reach what the grass held plus one more leg's grass calls for: time to take the grass. After a grass run
 * that failed (the spawns were taken by others, or the wait ran out) one more root's kills come first, so the fight runs
 * instead of the plan ending with no phase to apply; the grass is then tried again (the phase's failures are bounded by maxFails).
 */
const legDone = (v: PlanView) =>
    roots(v) * GRASS_PER_LEG >=
    (grass(v) + GRASS_PER_LEG) * ROOTS_PER_LEG + (v.lastFailed('grass') ? GRASS_PER_LEG : 0);

export default definePlan({
    name: 'herblore-supplies',
    description:
        'Herblore secondaries: Snape grass from the ground spawns west of the Crafting Guild and the Limpwurt roots the Hobgoblins beside them drop, banked at Falador West',
    until: v => grassBanked(v) + grass(v) >= SNAPE,
    bankNeeds: [{ item: FOOD, count: MIN_FOOD }],
    requires: { 'combat level 40+': v => (v.state.player?.combatLevel ?? 0) >= 40 },
    phases: [
        phase(
            bank,
            {
                area: faladorBank,
                depositAllExcept: [FOOD],
                withdraw: [{ item: FOOD, count: MIN_FOOD, upTo: true, fillTo: { items: [FOOD], count: MIN_FOOD } }],
            },
            {
                name: 'bank',
                when: v =>
                    atBank(v) &&
                    (v.free + Math.max(0, food(v) - MIN_FOOD) < PACK_FREE ||
                        (food(v) < MIN_FOOD && (v.bank(FOOD) ?? 1) > 0) ||
                        v.runs('bank') === 0),
            },
        ),
        phase(
            travel,
            { to: { x: hobgoblins.x, z: hobgoblins.z }, tolerance: 6 },
            { name: 'to-hobgoblins', when: v => atBank(v) && food(v) >= MIN_FOOD },
        ),
        phase(
            pickup,
            v => ({
                area: snapeSpawns,
                items: [{ item: 'Snape grass', tiles: ITEM_SPAWNS['Snape grass'], count: grass(v) + GRASS_PER_LEG }],
                maxWaitTicks: 150,
                ignoreAttackers: true,
            }),
            {
                name: 'grass',
                when: v => atHobgoblins(v) && legDone(v) && !packFull(v),
                onFail: 'continue',
            },
        ),
        phase(
            combat,
            {
                target: 'Hobgoblin',
                skill: 'Strength',
                allowMaxed: true,
                food: [FOOD],
                eatBelow: 0.5,
                area: hobgoblins,
                loot: ['Limpwurt root'],
                onFull: 'stop',
            },
            {
                name: 'fight',
                when: v => atHobgoblins(v) && food(v) >= 1 && !packFull(v),
                until: legDone,
                // A fight that fails with the food gone (the guard ate the last) goes on to the bank trip, not the end of the plan.
                onFail: 'continue',
            },
        ),
        phase(
            travel,
            { to: { x: faladorBank.x, z: faladorBank.z }, tolerance: 4 },
            { name: 'to-bank', when: v => !atBank(v) && (!atHobgoblins(v) || packFull(v) || food(v) < 1) },
        ),
    ],
});
