// Fishing 1 to 85 by 3-tick fly fishing on the Lumbridge river, each load cooked on the fire beside it, then
// harpoon-99 finishes both skills on fish that also feed the goutweed trips. Cooked here: what gets Cooking to 60 and
// the trout and salmon banked for quests; the rest of the catch is dropped. Starts in Ardougne with the opening's coins,
// net and axe; what is missing of the last two is bought. A beat
// costs 3 ticks a roll and a cook 3 ticks a fish; neither can run during the other (learnings/fishing.md).
// Gerrant alone sells the rod before the quests. With none to be had the net goes on to where harpoon-99 can begin.
import { exact, AXE } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { xpForLevel } from '@conductor/lib/xp';
import { xpOf } from '@conductor/plans/lib/ironman';
import { bankAt, buy, one, upTo, walk } from '@conductor/plans/lib/phases';
import { BEAT_KEEP, getKnife } from '@conductor/plans/lib/tick3';
import { beatLogs, hasAxe } from '@conductor/plans/lib/tick3-logs';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import items from '@conductor/tasks/items';
import { shopping } from '@conductor/plans/lib/shelves';
import wait from '@conductor/tasks/wait';
import woodcutting from '@conductor/tasks/woodcutting';
import { seesShelf } from '@conductor/plans/lib/view';
import { FLY_FISH, STALL_FOOD } from '@conductor/plans/lib/named';

/** Where harpoon-99 takes over: its fish from here reach Fishing 99. */
const HARPOON_FROM = 85;
/** Fish caught from Fishing 20 to HARPOON_FROM are about 420; one feather each, and some spare. */
const FEATHERS = 500;
/** Cooked trout and salmon banked for the quests. */
const QUEST_FISH = 100;
/** Cooking here: enough to cook tuna and swordfish with few burnt, and then the quest fish are kept. */
const COOK_TO = 60;
/** Shrimps that reach Cooking 15 from 1 even with half of them burnt. */
const SHRIMPS = 8;
/** Catherby has no plain trees: harpoon-99's beats cut about one log in 250 ticks, over some 4,000. */
const HARPOON_LOGS = 15;
/** Without a rod: the levels harpoon-99 catches and cooks its first tuna at. */
const HARPOON_LEVEL = 35;
const TUNA_COOKING = 30;
/** Without a Harpoon either: Catherby's lobsters. */
const CAGE_LEVEL = 40;
/** Shrimps and anchovies for Cooking 30: ten that are not burnt. */
const TUNA_SHRIMPS = 16;
const river = { x: 3239, z: 3248, radius: 10 };
const fire = { x: 3245, z: 3246, radius: 3 };
/** The fire stands in a house: with its door shut behind a cook, no spot is reachable and the fishing only waits. */
const inHouse = (v: PlanView) => v.x >= 3243 && v.x <= 3248 && v.z >= 3244 && v.z <= 3248;
const draynorNet = { x: 3086, z: 3227, radius: 5 };
const NET = 'Small fishing net';
const keep = ['Fly fishing rod', 'Feather', 'Coins', NET, 'Harpoon', ...BEAT_KEEP, AXE];
/**
 * The stall food the opening leaves in the pack. The walk from Ardougne to Port Sarim crosses White Wolf Mountain, whose
 * wolves hit a 31 hp account with no Defence: it goes along (learnings/hazards.md).
 */
const NET_FISH = exact(['Shrimps', 'Anchovies'], 'what the net catches');
/** East of this the mountain is behind a walk from Ardougne. */
const MOUNTAIN_EAST = 2900;
/** More than the rod, the net, an axe and FEATHERS cost (500 feathers were 3,205: the price rises as the shelf empties). */
const SHOPPING = 4000;
/** A shelf others have run short gives what it has, from this many; the feathers are bought again when they run out. */
const FEATHERS_MIN = 100;

/** Gerrant had no rod for this run. A later one asks him again. */
const noRod = (v: PlanView) => v.count('buy-rod') > 0 && v.inv('Fly fishing rod') === 0;

/**
 * Fishing under 20 cannot lure, and Cooking under 15 cannot cook a trout: shrimps give both, also to an account that
 * starts here at Fishing 74 (Sea Slug).
 */
function needsNet(v: PlanView): boolean {
    const [fishTo, cookTo, shrimps] = noRod(v)
        ? [v.inv('Harpoon') > 0 ? HARPOON_LEVEL : CAGE_LEVEL, TUNA_COOKING, TUNA_SHRIMPS]
        : [20, 15, SHRIMPS];
    return (
        v.level('Fishing') < fishTo || (v.level('Cooking') < cookTo && v.inv(/^raw (shrimps|anchovies)$/i) < shrimps)
    );
}
const fishingDone = (v: PlanView) => v.level('Fishing') >= HARPOON_FROM;
const banked = (v: PlanView) => FLY_FISH.reduce((n, f) => n + (v.bank(f) ?? 0), 0);
const raw = (v: PlanView) => v.inv(/^raw (shrimps|anchovies|trout|salmon)$/i);
const cooked = (v: PlanView) => v.inv(/^(trout|salmon)$/i);
const wantBank = (v: PlanView) => v.level('Cooking') >= COOK_TO && banked(v) < QUEST_FISH;
const cookingDone = (v: PlanView) => v.level('Cooking') >= COOK_TO && banked(v) >= QUEST_FISH;
/** Fishing XP of a salmon, the most a feather brings: the feathers still needed are no fewer than by it. */
const FISH_XP = 1_750;
/** The fish still to catch, for the level or for the cooking. */
const toCatch = (v: PlanView) =>
    fishingDone(v)
        ? QUEST_FISH - banked(v) - cooked(v) - raw(v)
        : (xpForLevel(HARPOON_FROM) - xpOf(v, 'Fishing')) / FISH_XP;
/** The feathers to come from the shops with: a handful off a shelf others emptied is no start. */
const feathersMin = (v: PlanView) => Math.min(FEATHERS_MIN, Math.max(1, Math.ceil(toCatch(v))));
/** Between Draynor and the desert: the river, its trees and Al Kharid's bank, and neither Gerrant nor Shantay. */
const riverSide = (v: PlanView) => v.x >= 3150 && v.z >= 3150;
/** By the river what is held is used up first: under the least at once, each fish would cost a trip. */
export const feathered = (v: PlanView) => v.inv('Feather') >= (riverSide(v) ? 1 : feathersMin(v));
/** The rod and enough feathers to go to the river with. */
const equipped = (v: PlanView) => v.inv('Fly fishing rod') > 0 && feathered(v);
/** All there is to do here without a rod is done, but for the logs. */
const toHarpoon = (v: PlanView) => noRod(v) && !needsNet(v) && raw(v) === 0;
const wantLogs = (v: PlanView) => (fishingDone(v) && cookingDone(v)) || (toHarpoon(v) && (v.bank('Logs') ?? 0) < 10);

const cook = (name: string, food: string, level: number) =>
    phase(
        cooking,
        { food, area: fire, dropBurnt: true },
        { name, when: v => !cookingDone(v) && v.level('Cooking') >= level && v.inv(food) > 0, onFail: 'continue' },
    );
const dropOf = (name: string, item: string, when: (v: PlanView) => boolean) =>
    phase(items, v => ({ drop: [{ item: `^${item}$`, count: Math.max(1, v.inv(item)) }] }), {
        name,
        when: v => v.inv(item) > 0 && when(v),
        onFail: 'continue',
    });

export default definePlan({
    name: 'fly-85',
    description:
        'Buy a fly rod and feathers, net shrimps to Fishing 20, then 3-tick fly fish and cook at Lumbridge to Fishing 85',
    // banked: harpoon-99 takes 3 to a trip, so the rest take no room from its fish
    until: v => fishingDone(v) && cookingDone(v) && (v.runs('bank-logs') > 0 || (v.bank('Logs') ?? 0) >= 10),
    deadEnds: { 'no-rod': toHarpoon },
    bankNeeds: [{ item: 'Coins' }],
    phases: [
        bankAt(
            'bank-start',
            place('bank:ardougne-south-bank').area(3),
            {
                keep: [...keep, ...STALL_FOOD],
                take: [upTo('Coins', 15_000), upTo(NET, 1), AXE],
            },
            // not again for a restart that carries the lot: it would walk back over the mountain
            v =>
                v.runs('bank-start') === 0 &&
                v.inv('Fly fishing rod') === 0 &&
                (v.inv(NET) === 0 || !hasAxe(v) || v.inv('Coins') < SHOPPING),
            { optionalItems: [NET] },
        ),
        // With harpoon-99's Harpoon: the shop by its shore has two, and many who want them.
        buy(
            'buy-rod',
            'Gerrant',
            { x: 3013, z: 3225 },
            [...one('Fly fishing rod'), { item: 'Harpoon', count: 1, minCount: 0 }],
            v => v.inv('Fly fishing rod') === 0 && !noRod(v),
            { onFail: 'retry', maxFails: 3, counts: seesShelf('buy-rod') },
        ),
        shopping(
            // what one shop had is off what the next is asked for
            v => ({
                npc: 'Gerrant',
                at: { x: 3013, z: 3225 },
                buy: [
                    {
                        item: 'Feather',
                        count: Math.max(1, FEATHERS - v.inv('Feather')),
                        minCount: Math.max(1, feathersMin(v) - v.inv('Feather')),
                    },
                ],
            }),
            // also with Fishing done and the cooking not seen to be: a restart has not read the bank
            {
                name: 'buy-feathers',
                when: v => !noRod(v) && (!fishingDone(v) || !cookingDone(v)) && !feathered(v),
                obtains: ['Feather'],
            },
            river,
        ),
        buy('buy-net', 'Gerrant', { x: 3013, z: 3225 }, one(NET), v => needsNet(v) && v.inv(NET) === 0),
        // The walk over the mountain is behind: the stall food would take eight slots of every load. harpoon-99's walk
        // back takes its own food.
        phase(
            items,
            v => ({
                drop: STALL_FOOD.filter(f => v.inv(f) > 0).map(f => ({ item: `^${f}$`, count: v.inv(f) })),
            }),
            {
                name: 'drop-stall-food',
                when: v => equipped(v) && v.x >= MOUNTAIN_EAST && STALL_FOOD.some(f => v.inv(f) > 0),
                onFail: 'continue',
            },
        ),
        phase(
            fishing,
            { method: 'net', onFull: 'stop', area: draynorNet },
            {
                name: 'net',
                when: v => needsNet(v) && !v.full,
                until: v => !needsNet(v),
            },
        ),
        buy(
            'buy-axe',
            'Bob',
            { x: 3232, z: 3203 },
            one(exact('Bronze axe', 'for a few logs, the cheapest Bob sells')),
            v => !needsNet(v) && !fishingDone(v) && !hasAxe(v) && v.runs('buy-axe') < 2,
            { onFail: 'continue' },
        ),
        // For `tick3`: the knife that spawns in Lumbridge, and logs for it.
        getKnife({ x: 3224, z: 3202 }, v => !noRod(v) && !needsNet(v) && !fishingDone(v)),
        beatLogs({ x: 3195, z: 3220, radius: 12, partOf: 'tree:lumbridge-trees:0' }, v => !noRod(v) && !fishingDone(v)),
        cook('cook-shrimps', 'Raw shrimps', 1),
        cook('cook-anchovies', 'Raw anchovies', 1),
        cook('cook-salmon', 'Raw salmon', 25),
        cook('cook-trout', 'Raw trout', 15),
        bankAt(
            'bank-quest-fish',
            place('bank:al-kharid-bank').area(3),
            { keep },
            v => wantBank(v) && raw(v) === 0 && cooked(v) > 0 && (v.full || banked(v) + cooked(v) >= QUEST_FISH),
        ),
        // What is not eaten by a quest: everything cooked once the bank holds enough, and every raw fish no level or
        // fire is left for.
        // the net's work is done, and the Harpoon has its slot
        dropOf('drop-net', NET, v => !needsNet(v) && v.inv('Harpoon') > 0),
        dropOf('drop-shrimps', NET_FISH[0], () => true),
        dropOf('drop-anchovies', NET_FISH[1], () => true),
        dropOf('drop-raw-salmon', 'Raw salmon', v => !cookingDone(v) && v.level('Cooking') < 25),
        dropOf('drop-last-salmon', 'Raw salmon', v => fishingDone(v) && cookingDone(v)),
        dropOf('drop-last-trout', 'Raw trout', v => fishingDone(v) && cookingDone(v)),
        dropOf('drop-trout', FLY_FISH[0], v => !wantBank(v)),
        dropOf('drop-salmon', FLY_FISH[1], v => !wantBank(v)),
        // After the drops: a pack still holding fish would fill with a handful of logs.
        phase(
            woodcutting,
            { tree: 'tree', onFull: 'stop', area: { x: 3195, z: 3220, radius: 12 } },
            {
                name: 'harpoon-logs',
                when: v => wantLogs(v) && !v.full,
                until: v => v.inv('Logs') >= HARPOON_LOGS || v.full,
                obtains: ['Logs'],
                onFail: 'continue',
                leftOut: [
                    { site: 'tree:lumbridge-trees:0', reason: 'a few logs only: the trees on the way are enough' },
                ],
            },
        ),
        bankAt(
            'bank-logs',
            place('bank:al-kharid-bank').area(3),
            { keep: keep.filter(i => i !== 'Logs') },
            v =>
                wantLogs(v) &&
                v.inv('Logs') > 0 &&
                (v.inv('Logs') >= HARPOON_LOGS || v.full || v.runs('harpoon-logs') > 0),
        ),
        // walking out opens the door
        walk(
            'leave-house',
            { x: 3240, z: 3245 },
            v => equipped(v) && inHouse(v) && (!v.full || cookingDone(v)),
            undefined,
            { tolerance: 1 },
        ),
        phase(
            fishing,
            v => ({
                method: 'lure' as const,
                area: river,
                tick3: true,
                // With the cooking done, nothing caught is wanted.
                onFull: cookingDone(v) ? ('drop' as const) : ('stop' as const),
            }),
            // a pack full of raw fish with the cooking done is dropped by the fishing itself
            // in drop mode nothing else ends it before the feathers run out
            {
                name: 'lure',
                when: v => equipped(v) && !fishingDone(v) && (!v.full || cookingDone(v)),
                until: v => fishingDone(v) || !feathered(v),
            },
        ),
        // Fishing is there with the cooking still short: nothing more is dropped.
        phase(
            fishing,
            { method: 'lure', area: river, onFull: 'stop', tick3: true },
            {
                name: 'lure-for-cooking',
                when: v => equipped(v) && fishingDone(v) && !v.full,
                until: v => !feathered(v),
            },
        ),
        // A dead end (`deadEnds`): the rest is the Harpoon's.
        phase(wait, { ticks: 1 }, { name: 'dead-end', when: toHarpoon }),
    ],
});
