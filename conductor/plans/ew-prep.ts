// Elemental Workshop prep: the tools its start checks for. Hammer at the Rimmington general store, needle and thread at
// Rommik's crafting shop next door, then coal at the Seers' Village coal rocks (Mining 30), where the quest starts: the quest's 4, and 6 more for the Adamantite
// bar of the Iron Man route's Adamant axe (plans/yew-kit.ts), mined here while the bot is at the rocks.
// The key to the workshop is cut with the wielded weapon in the quest plan, so no knife is bought.
import { retryStocked, retryUnhurt } from '@conductor/lib/on-fail';
import { PLAIN_FOOD } from '@conductor/lib/food';
import { PICKAXE, tiers } from '@conductor/lib/intents';
import { place } from '@conductor/lib/places';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { bankAt, buy, one, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import { BLADE, SLASHES } from '@conductor/plans/lib/weapon';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import mining from '@conductor/tasks/mining';
import { AXE_COAL } from '@conductor/plans/lib/ironman';
import { SWORDFISH } from '@conductor/plans/lib/named';

/** The quest's 4 and the axe's bar. */
const COAL_WANTED = 4 + AXE_COAL;
const COAL = { x: 2582, z: 3480, radius: 13 };
const seersBank = place('bank:seers-village-bank').area(3);
// The pack the quest starts with keeps room for the book, the weapon taken off for the cut and the key.
const SPARE = 3;
/** Food the quest is started with when the pack is crowded: what the elemental-workshop kit asks. */
const CROWDED_FOOD = 8;
/** What the way to the coal needs: the junk, and the Earth, Fire and Water runes, give way to it (Camelot takes Air and Law). */
const PACK = [
    'Coins',
    'Hammer',
    'Needle',
    'Thread',
    'Coal',
    'Law rune',
    'Air rune',
    // a blade not wielded: the quest cuts the key with one and no phase of it fetches one
    'Knife',
    ...tiers({ best: 'weapon', where: SLASHES }),
    ...tiers(PICKAXE),
];
const crowded = (v: PlanView) =>
    v.inv('Hammer') > 0 && v.inv('Needle') > 0 && v.inv('Thread') > 0 && v.free < COAL_WANTED - v.inv('Coal') + SPARE;
/** A deposit of an item not held fails, so only the food held is named. */
const FOODS = tiers(PLAIN_FOOD);
/** The bank has something to take out of the pack; with nothing, a second visit would change nothing and end the plan. */
const slimmable = (v: PlanView) =>
    v.inv(PLAIN_FOOD) > CROWDED_FOOD ||
    v.state.inventory.some(i => !FOODS.includes(i.name) && !PACK.some(p => p.toLowerCase() === i.name.toLowerCase()));
/** What the last quest leaves and the `drop-` phases put down, with how many of it stay. */
const DROPPED: Record<string, number> = { Jug: 0, Pot: 0, [SWORDFISH]: 10, Bucket: 0 };
/** The coal does not fit with all of that put down: the three things a death leaves lie in the pack, armour that nothing here wears. */
const cramped = (v: PlanView) => {
    const freed = Object.entries(DROPPED).reduce((n, [item, stay]) => n + Math.max(0, v.inv(item) - stay), 0);
    return v.inv('Coal') + v.free + freed < COAL_WANTED;
};
const atCoal = (v: PlanView) => nearSpot(v, COAL, COAL.radius + 8, 0);

const TOOLS = ['Hammer', 'Needle', 'Thread'];
const sewing = (v: PlanView) => ['Needle', 'Thread'].filter(item => v.inv(item) === 0);
/** A tool the pack lacks is banked. */
const toolBanked = (v: PlanView) => TOOLS.some(t => v.inv(t) === 0 && (v.bank(t) ?? 0) > 0);

export const ewPrepDone = (v: PlanView) =>
    v.inv('Hammer') > 0 && v.inv('Needle') > 0 && v.inv('Thread') > 0 && v.inv('Coal') >= COAL_WANTED;

export default definePlan({
    name: 'ew-prep',
    description: `Elemental Workshop prep: hammer, needle, thread and ${COAL_WANTED} coal`,
    until: ewPrepDone,
    progress: v => [v.inv('Hammer'), v.inv('Needle'), v.inv('Thread'), v.inv('Coal')].join('|'),
    // The pickaxe mines the coal (Mining 30); the coins pay the three shop items; the food is for the walk to Seers' Village,
    // which crosses the White Wolf Mountain pass (Ice warriors, wolves).
    kit: [{ item: PICKAXE }, { item: 'Coins', count: 20 }, { item: PLAIN_FOOD, count: 10 }],
    phases: [
        // A death takes the weapon that cuts the key. Any that slashes is as good, where one is banked.
        bankAt(
            'blade',
            undefined,
            { keep: undefined, take: [{ best: 'weapon', where: SLASHES }] },
            v => v.quest('elemental_workshop') === 'started' && v.runs('blade') === 0 && v.held(BLADE) === 0,
        ),
        // shantay-shopping's Hammer, and what ks-prep bought beside Rimmington's store; the last quest's empties stay there
        bankAt(
            'fetch-tools',
            undefined,
            { keep: [...PACK, ...TELEPORT_KIT, ...FOODS], take: TOOLS.map(t => upTo(t, 1)) },
            toolBanked,
            { onFail: 'retry', maxFails: 2, optionalItems: TOOLS },
        ),
        buy('shop-hammer', 'Shop keeper', { x: 2947, z: 3217 }, one('Hammer'), v => v.inv('Hammer') === 0, {
            onFail: retryStocked,
            maxFails: 3,
        }),
        buy(
            'shop-needle-thread',
            'Rommik',
            { x: 2946, z: 3205 },
            v => one(...sewing(v)),
            v => sewing(v).length > 0,
            { onFail: retryStocked, maxFails: 3, obtains: ['Needle', 'Thread'] },
        ),
        // The food is deposited by name (the kit is otherwise kept) and drawn again, fewer.
        phase(
            bank,
            (v: PlanView) => ({
                area: seersBank,
                depositAllExcept: PACK,
                deposit: FOODS.filter(item => v.inv(item) > 0).map(item => ({ item })),
                withdraw: [{ fill: PLAIN_FOOD, count: CROWDED_FOOD }],
            }),
            {
                name: 'make-room',
                // the teleport runes crowd this far; without them the drops below are enough, but after a death
                when: v =>
                    v.inv('Coal') < COAL_WANTED &&
                    crowded(v) &&
                    (TELEPORT_KIT.some(rune => v.inv(rune) > 0) || cramped(v)) &&
                    slimmable(v),
            },
        ),
        // The last quest leaves its empties and up to 13 fish: a pack one slot short of the coal ends the prep, and the route.
        // The Bucket goes last: merlins-prep wants one, and takes it from the bank or a shop.
        ...Object.entries(DROPPED).map(([item, stay]) =>
            phase(
                items,
                { drop: [{ item: `^${item}$`, count: 1 }] },
                {
                    name: `drop-${item.toLowerCase()}`,
                    when: v => v.inv(item) > stay && v.inv('Coal') + v.free < COAL_WANTED,
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
        ),
        // A travel outwalks what attacks on the way; the mining task fails the run on an attack.
        walk(
            'to-coal',
            { x: COAL.x, z: COAL.z, level: 0 },
            v => v.inv('Coal') < COAL_WANTED && !atCoal(v),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 6 },
        ),
        phase(
            mining,
            { rock: 'coal', onFull: 'stop', area: COAL },
            {
                name: 'mine-coal',
                when: v => v.inv('Coal') < COAL_WANTED,
                until: v => v.inv('Coal') >= COAL_WANTED,
                // bare rocks are given up after 300 ticks
                onFail: retryUnhurt,
                maxFails: 2,
            },
        ),
    ],
});
