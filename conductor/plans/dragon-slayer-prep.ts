// Dragon Slayer prep for an Iron Man (nothing bought that a shop does not stock, nothing sold): everything
// conductor/plans/dragon-slayer.ts holds at its start (wiki/quests/dragon-slayer.md "Items"), ending at the bank with
// exactly 12000 coins (the Wormbrain and Klarense gates read the coin count) and a few swordfish.
//   unfired bowl: Clay mined near Varrock, Bucket of water (Lumbridge fountain), soft clay on the Barbarian Village wheel
//   silk: Thessalia (30 gp)        3 planks: ground spawns at the Barbarian Outpost
//   12 nails: 6 steel bars smithed (6 iron ore + 12 coal mined in the Dwarven Mine, smelted at the Falador furnace)
//   lobster pot: Gerrant           wizard's mind bomb: Tostig
// Restart-safe except for the one-off banking: `bank-start`, `surface` and `bank-mid` run once per plan run (a counter), and
// the mining phases wait for `bank-mid`, so a restart mid-way banks again before it mines; the rest comes from what is held.
// Food: a few swordfish ride along (the routes cross Death Plateau trolls, White Wolf Mountain and the Dwarven Mine's
// scorpions); bank-final swaps them for the 16 of the end state.
// Needs a Hammer, Bucket and Adamant pickaxe in the bank, and the 12000 coins plus the shop budget.
import { definePlan, phase } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import crafting from '@conductor/tasks/crafting';
import fill from '@conductor/tasks/fill';
import mining from '@conductor/tasks/mining';
import pickup from '@conductor/tasks/pickup';
import shop from '@conductor/tasks/shop';
import smithing from '@conductor/tasks/smithing';
import travel from '@conductor/tasks/travel';

const BANK = place('bank:draynor-bank').area(3);
// The mid bank is Falador's: the Dwarven Mine trapdoor is one walk from it (from Edgeville the route runs through the Wilderness).
const MID_BANK = place('bank:falador-east-bank').area(4);
const FALADOR_FURNACE = { x: 2975, z: 3368, radius: 5 };
const DWARVEN = { x: 3046, z: 9772, radius: 20 };
const KEEP = [
    'Hammer',
    'Coins',
    'Plank',
    'Silk',
    'Unfired bowl',
    'Bucket',
    'Adamant pickaxe',
    'Air rune',
    'Earth rune',
    'Law rune',
    'Swordfish',
];
// The pickaxe and bucket stay behind: the quest needs a free slot for the Maze key, and every swordfish is a slot.
// Swordfish carried while the prep runs (each its own slot): the mine trip is 8 slots below + these 2 + 18 for the
// 6 iron ore and 12 coal = 28, so no more fit; a third would leave the coal short and `mine-coal` repeating.
const TRIP_FOOD = 2;
// What the Dwarven Mine trip carries: the bucket and the runes stay in the bank.
const MID_KEEP = ['Hammer', 'Coins', 'Plank', 'Silk', 'Unfired bowl', 'Adamant pickaxe', 'Swordfish'];
// Coins taken out for the shops (silk, bucket, pot, mind bomb); the unspent rest goes back at the end.
const SHOP_BUDGET = 600;
const FINAL_KEEP = ['Hammer', 'Coins', 'Plank', 'Silk', 'Unfired bowl', 'Nails', 'Lobster pot', "Wizard's mind bomb"];

export default definePlan({
    name: 'dragon-slayer-prep',
    description:
        "Dragon Slayer prep for an Iron Man: silk, unfired bowl, 3 planks, 12 nails (steel), lobster pot, wizard's mind bomb, then 12000 coins and swordfish from the bank.",
    bankNeeds: [
        { item: 'Hammer' },
        { item: 'Bucket' },
        { item: 'Adamant pickaxe' },
        { item: 'Swordfish', count: 16 },
        { item: 'Coins', count: 12000 + SHOP_BUDGET },
    ],
    phases: [
        // The bank walk needs the surface (a start upstairs in a manor or a dungeon has no bank in view).
        phase(
            travel,
            { to: { x: BANK.x, z: BANK.z, level: 0 } },
            { name: 'surface', when: v => v.floor !== 0 && v.runs('surface') === 0 },
        ),
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: KEEP,
                withdraw: [
                    { item: 'Hammer', count: 1 },
                    { item: 'Bucket', count: 1 },
                    { item: 'Coins', count: SHOP_BUDGET, upTo: true },
                    { item: 'Adamant pickaxe', count: 1 },
                    { item: 'Swordfish', count: TRIP_FOOD, upTo: true },
                ],
            },
            { name: 'bank-start', when: v => v.runs('bank-start') === 0 && v.inv('Hammer') === 0 },
        ),
        phase(
            bank,
            {
                depositAllExcept: FINAL_KEEP,
                deposit: [{ item: 'Coins' }],
                withdraw: [
                    { item: 'Coins', count: 12000 },
                    { item: 'Swordfish', count: 16 },
                ],
            },
            {
                name: 'bank-final',
                when: v =>
                    v.inv('Nails') >= 12 &&
                    v.inv('Lobster pot') > 0 &&
                    v.inv("Wizard's mind bomb") > 0 &&
                    v.inv('Silk') > 0 &&
                    v.inv('Unfired bowl') > 0 &&
                    v.inv('Plank') >= 3,
            },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: 'steel', product: 'nails', area: { x: 2918, z: 3573, radius: 3 } },
            {
                name: 'nails',
                when: v => v.inv('Steel bar') >= 6 && v.inv('Lobster pot') > 0 && v.inv("Wizard's mind bomb") > 0,
            },
        ),
        phase(
            shop,
            { npc: 'Tostig', at: { x: 2906, z: 3537 }, buy: [{ item: "Wizard's mind bomb", count: 1 }] },
            {
                name: 'bomb',
                when: v => v.inv('Steel bar') >= 6 && v.inv('Lobster pot') > 0 && v.inv("Wizard's mind bomb") === 0,
            },
        ),
        phase(
            shop,
            { npc: 'Gerrant', at: { x: 3013, z: 3225 }, buy: [{ item: 'Lobster pot', count: 1 }] },
            { name: 'pot', when: v => v.inv('Steel bar') >= 6 && v.inv('Lobster pot') === 0 },
        ),
        phase(
            smithing,
            { mode: 'smelt', bar: 'steel', area: FALADOR_FURNACE },
            { name: 'smelt', when: v => v.inv('Iron ore') >= 6 && v.inv('Coal') >= 12 && v.inv('Steel bar') < 6 },
        ),
        phase(
            mining,
            { rock: 'iron', area: DWARVEN, onFull: 'stop' },
            {
                name: 'mine-iron',
                when: v => v.runs('bank-mid') > 0 && v.inv('Iron ore') < 6 && v.inv('Steel bar') < 6,
                until: v => v.inv('Iron ore') >= 6,
            },
        ),
        phase(
            mining,
            { rock: 'coal', area: DWARVEN, onFull: 'stop' },
            {
                name: 'mine-coal',
                when: v => v.runs('bank-mid') > 0 && v.inv('Coal') < 12 && v.inv('Steel bar') < 6,
                until: v => v.inv('Coal') >= 12,
            },
        ),
        phase(
            bank,
            { area: MID_BANK, depositAllExcept: MID_KEEP },
            {
                name: 'bank-mid',
                when: v =>
                    v.runs('bank-mid') === 0 && v.inv('Unfired bowl') > 0 && v.inv('Silk') > 0 && v.inv('Plank') >= 3,
            },
        ),
        phase(
            crafting,
            { product: 'bowl', fire: false, area: { x: 3087, z: 3409, radius: 5 } },
            {
                name: 'bowl',
                when: v =>
                    v.inv('Unfired bowl') === 0 &&
                    (v.inv('Soft clay') > 0 || (v.inv('Clay') > 0 && v.inv('Bucket of water') > 0)),
            },
        ),
        phase(
            shop,
            { npc: 'Thessalia', at: { x: 3204, z: 3417 }, buy: [{ item: 'Silk', count: 1 }] },
            { name: 'silk', when: v => v.inv('Silk') === 0 },
        ),
        phase(
            mining,
            { rock: 'clay', area: { x: 3180, z: 3372, radius: 8 }, onFull: 'stop' },
            {
                name: 'clay',
                when: v => v.inv('Clay') === 0 && v.inv('Soft clay') === 0 && v.inv('Unfired bowl') === 0,
                until: v => v.inv('Clay') >= 1,
            },
        ),
        phase(
            pickup,
            { area: { x: 2554, z: 3574, radius: 5 }, items: [{ item: 'Plank', count: 3 }], maxWaitTicks: 450 },
            { name: 'planks', when: v => v.inv('Plank') < 3 },
        ),
        phase(
            fill,
            { container: 'Bucket', area: { x: 3221, z: 3210, radius: 6 } },
            { name: 'fill', when: v => v.inv('Bucket') > 0 && v.inv('Unfired bowl') === 0 },
        ),
        phase(
            shop,
            { npc: 'Shop keeper', at: { x: 3211, z: 3247 }, buy: [{ item: 'Bucket', count: 1 }] },
            {
                name: 'bucket',
                when: v =>
                    v.inv('Bucket') === 0 &&
                    v.inv('Bucket of water') === 0 &&
                    v.inv('Unfired bowl') === 0 &&
                    v.inv('Soft clay') === 0,
            },
        ),
    ],
    until: v => v.runs('bank-final') > 0,
});
