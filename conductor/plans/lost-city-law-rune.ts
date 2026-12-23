// The runes of one Lumbridge Teleport (3 air, 1 earth, 1 law). No route runs it: `lost-city` leaves by the Magic door.
// No shop below Magic 66 sells a
// Law rune (ice warriors drop them 7/128): Falador bank for food (the gear already worn stays on), Thurgo's ladder down, kill ice
// warriors until one drops a Law rune, climb out, then Aubury's shop for the air and earth runes.
import { fishHealing, foodOf } from '@conductor/lib/food';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { at, bankAt, buy, flee, ladderDown, ladderUp, upTo } from '@conductor/plans/lib/phases';
import { inCombat } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';

const inDungeon = (v: PlanView) => v.z > 9000 && v.x >= 2980 && v.x <= 3090;
const law = (v: PlanView) => v.inv('Law rune');
const FOOD = fishHealing(14);
const food = (v: PlanView) => v.inv(foodOf(14));
const AIR = 3;
const EARTH = 1;
const KIT_FOOD = 14;
// The kit asks for less than the pack is filled to, so a plan resumed in the dungeon is not sent to a bank.
const KIT_FOOD_MIN = 8;
const SUPPLIES = [
    { ...upTo('Knife', 1), fillTo: { items: ['Knife'], count: 1 } },
    { fill: foodOf(14), count: KIT_FOOD },
];
const needKit = (v: PlanView) => v.inv('Knife') === 0 || food(v) < KIT_FOOD;
const needRunes = (v: PlanView) => v.inv('Air rune') < AIR || v.inv('Earth rune') < EARTH;

const HUNT = {
    target: 'Ice warrior',
    skill: 'Strength' as const,
    allowMaxed: true,
    area: { x: 3057, z: 9577, radius: 20 },
    loot: ['Law rune'],
    food: FOOD,
    respawnWaitTicks: 100,
};

export default definePlan({
    name: 'lost-city-law-rune',
    description:
        'Ice warriors in the Asgarnian Ice Dungeon until a Law rune drops, then air and earth runes from Aubury',
    until: v => law(v) > 0 && !needRunes(v) && !needKit(v) && !inDungeon(v),
    kit: [
        { item: /^coins$/i, label: 'Coins', count: 100 },
        { item: foodOf(14), count: KIT_FOOD_MIN },
    ],
    bankNeeds: [{ item: /^knife$/i, label: 'Knife' }],
    progress: v =>
        [law(v), v.inv('Air rune'), v.inv('Earth rune'), inDungeon(v) ? 'dungeon' : '', v.inv('Coins') > 0].join('|'),
    phases: [
        flee(
            'flee',
            { x: 3009, z: 9551, level: 0 },
            v => inDungeon(v) && inCombat(v) && food(v) < 4,
            { onFail: 'retry', maxFails: 5 },
            { tolerance: 1 },
        ),
        // The engine starts no task but a flee in combat, and the warriors come in packs: run to the ladder (the bot outruns them)
        // rather than fight on with the rune already in the pack; the climb itself refuses a bot still under attack.
        flee(
            'run-out',
            { x: 3009, z: 9551, level: 0 },
            v => inDungeon(v) && law(v) > 0 && inCombat(v),
            { onFail: 'retry', maxFails: 4 },
            { tolerance: 1 },
        ),
        ladderUp('exit', at(3009, 9550), v => inDungeon(v) && law(v) > 0 && !inCombat(v), {
            onFail: 'retry',
            maxFails: 5,
        }),
        phase(combat, HUNT, {
            name: 'hunt',
            when: v => inDungeon(v) && food(v) >= 4,
            until: v => law(v) > 0,
            onFail: 'retry',
            maxFails: 6,
        }),
        ladderDown('enter', at(3009, 3150, 1, 0), v => !inDungeon(v) && law(v) === 0 && food(v) >= 12, {
            onFail: 'retry',
            maxFails: 5,
        }),
        buy(
            'runes',
            'Aubury',
            { x: 3253, z: 3402 },
            [
                { item: 'Air rune', count: AIR + 3 },
                { item: 'Earth rune', count: EARTH + 1 },
            ],
            v => !inDungeon(v) && law(v) > 0 && needRunes(v),
            { onFail: 'retry', maxFails: 3 },
        ),
        // Aubury's shop stands beside the Varrock bank, whose booth the bank task sees but cannot reach from inside the shop: the
        // kit for Lost City (knife, food) is taken here, so the next plan finds it held.
        bankAt(
            'restock',
            { x: 3253, z: 3420, radius: 3 },
            { take: SUPPLIES },
            v => !inDungeon(v) && law(v) > 0 && !needRunes(v) && needKit(v),
            { onFail: 'retry', maxFails: 3 },
        ),
        bankAt(
            'gear',
            { x: 3013, z: 3355, radius: 4 },
            {
                take: SUPPLIES,
            },
            v => !inDungeon(v) && law(v) === 0 && food(v) < 12,
        ),
    ],
});
