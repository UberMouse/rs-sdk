// Jungle Potion (quest id junglepotion; wiki/quests/jungle-potion.md): Port Sarim -> Karamja (Captain Tobias, 30 gp),
// Trufitus in Tai Bwo Wannai (start), then five herbs in turn: Snake weed (vines SW), Ardrigal (palm NE), Sito foil
// (scorched earth S), Volencia moss (rock SE), Rogues purse (cave wall in the pothole dungeon N). Each herb is searched
// unidentified, identified (Herblore 3), and handed to Trufitus, who then names the next one.
// Needs Druidic Ritual done, Herblore 3, 60+ coins (the ferry there and back) and some food. The quest tab shows none/started/done only, so the
// herb being fetched is read from Trufitus' clue text in the dialog history; after a restart (or with the history
// rolled over) the "Not yet, what's the clue again?" talk puts it back. The server lets only the current stage's loc
// give a counted herb, so each search phase is gated on its clue. Only the herb that clue asks for counts: an earlier
// one left over (a search can give two) is ignored by Trufitus and by the plan.
import { PLAIN_FOOD } from '@conductor/lib/food';
import { foodCount } from '@conductor/lib/interrupts';
import { phase, type PlanView } from '@conductor/lib/plan';
import { owned } from '@conductor/plans/lib/ironman';
import shop from '@conductor/tasks/shop';
import { FARE } from '@conductor/plans/lib/view';
import {
    all,
    any,
    begun,
    go,
    inBox,
    inv,
    item,
    not,
    op,
    questSteps,
    ran,
    refit,
    search,
    staged,
    started,
    talk,
    tally,
    who,
} from '@conductor/plans/lib/quest-steps';

const ID = 'junglepotion';
const on = started(ID);
const notStarted = not(begun(ID));

// The caves under Karamja; any other dungeon is the mainland's.
const underground = inBox(2690, 2880, 9450, 9660);
// By its box: Yanille and Port Khazard lie as far south.
const karamja = inBox(2720, 2990, 2870, 3189, 0);
const portSarim = inBox(2990, 3060, 3190, 3519);
const onDeck = inBox(2940, 2975, 3130, 3160, 1);
/** Where a leg before this one, or a death, leaves the bot, with the quest still to do. */
const mainland = all(not(karamja), not(underground), not(onDeck), v => !v.questDone(ID));

// the herb of each stage, in quest order
const HERB_NAMES = ['Snake weed', 'Ardrigal', 'Sito foil', 'Volencia moss', 'Rogues purse'];
const unidentified = inv(/^Unidentified herb$/i);
// one clue phrase per herb, in quest order (Trufitus' hand-in and clue dialogs)
const CLUES = [/kisses/i, /profusion/i, /blackened/i, /clings to rocks/i, /darkness/i];
/** 0..4 = the herb Trufitus last asked for, -1 = none seen */
const asked = tally(v => {
    const pages = [...v.state.recentDialogs].sort((a, b) => b.tick - a.tick).map(p => p.text.join(' '));
    return CLUES.findIndex(c => c.test(pages.find(t => CLUES.some(k => k.test(t))) ?? ''));
});
/** The herb Trufitus last asked for is in the pack; false with no clue in the history (the `clue` talk gets one). */
const holds = (v: PlanView) => {
    const k = asked(v);
    return k >= 0 && v.inv(HERB_NAMES[k]!) > 0;
};
const noHerb = all(on, not(holds), unidentified.none);
/** The clue stage of the fifth herb, Rogues purse, found in the pothole cave. */
const CAVE_HERB_STAGE = 4;
const needCaveHerb = all(noHerb, asked.is(CAVE_HERB_STAGE));
/** Fit to search among the Jogres: food to eat, or over half HP without it. */
const fit = (v: PlanView) => foodCount(v.state) > 0 || v.hp.current > v.hp.max / 2;

/**
 * Antipoison(3) for the Cave crawler tasks of Slayer 1 to 99: two a task (a dose lasts some 185 ticks, lib/slayer/potions.ts), 2.0 tasks
 * a block. The crawlers' own Unicorn horn dust is brewed first (`cureBrewable`), but it comes only with the crawlers. Of the 10.5 doses
 * a block wants, 6.1, 3.5, 1.4, 0.7 and 0.2 stay open with 0 to 4 bought (40,000 modelled blocks). A dose saves some 66 ticks
 * of food and trips (an 84-kill task with three vials against one, 2026-12-23), a vial costs 25 of coins: the third pays, the fourth only
 * just gets its price back. So the route earns the coins for three; a purse that has more over buys up to five, as a walk poisoned
 * without a cure costs some 31 Hitpoints (33 walks, 2026-12-24). No other shop sells it, and nothing waits for the shelf.
 */
export const CURES = 5;
const CURES_EARNED = 3;
// Jiminua charges floor(value * (1500 + 20 * missing) / 1000). Budget at zero stock.
const CURE_PRICE = 489;
const VIAL_PRICE = 5;
/**
 * Vials of water for Herblore's first batches, should its own shelves be bare by then (plans/goutweed-potions.ts): a tick or two
 * for what the pack has room for, less two slots for the legs up to the next bank. c6fresh2 stood here with 11 free.
 */
export const EARLY_VIALS = 20;
const SLOTS_LEFT = 2;
export const FERRIES = 2 * FARE;
export const JUNGLE_COINS = CURES_EARNED * CURE_PRICE + VIAL_PRICE + FERRIES;
const cures = inv(/^Antipoison\(3\)$/i);
const shopping = (v: PlanView) => {
    const spend = v.inv('Coins') - FARE;
    const vial = owned(v, 'Vial of water') === 0 && spend >= VIAL_PRICE;
    const paid = Math.floor((spend - (vial ? VIAL_PRICE : 0)) / CURE_PRICE);
    const cure = cures.none(v) ? Math.max(0, Math.min(CURES, paid, v.free - (vial ? 1 : 0))) : 0;
    const coins = spend - cure * CURE_PRICE;
    const room = v.free - cure - SLOTS_LEFT;
    const vials = Math.max(1, Math.min(EARLY_VIALS, room, Math.floor(coins / VIAL_PRICE)));
    const buy = [];
    // First: the cures can fill the pack, and a cure over its price ends the visit.
    if (vial) buy.push({ item: 'Vial of water', count: vials, minCount: 0, maxUnitPrice: VIAL_PRICE });
    if (cure) buy.push({ item: 'Antipoison(3)', count: cure, minCount: 0, maxUnitPrice: CURE_PRICE });
    return { npc: 'Jiminua', at: { x: 2767, z: 3122 }, buy };
};

const TRUFITUS = who('Trufitus', [2809, 3086, 3]);
const herb = (name: string, n: number, x: number, z: number, loc: string) =>
    // One another player searched has nothing for 100 ticks (its Search option is gone); two or three stand in view.
    search(name, loc, [x, z, 4], [noHerb, asked.is(n), karamja], { lone: true });

export default questSteps(ID, {
    name: 'jungle-potion',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description: 'Jungle Potion: boat to Karamja, Trufitus, five herbs searched, identified and handed in one by one.',
    fails: { retryUnhurt: 3 },
    // The clue stage Trufitus reached and whether its herb is held; the herb searches do not count.
    progress: v => [v.quest(ID), asked(v), holds(v), unidentified.some(v)].join('|'),
    steps: [
        // A death drops the fare and the food and leaves the bot in Lumbridge, with the quest wherever it was. The coins pay
        // for the way back over too, and for the ferry home after it.
        refit(
            { x: 3092, z: 3243, radius: 5 },
            [
                ['Coins', 300],
                [PLAIN_FOOD, 10],
            ],
            [mainland, inv('Coins').lt(FERRIES)],
        ),
        // Anywhere else on the mainland: walk to Captain Tobias at the Port Sarim quay first.
        go('to-port-sarim', { x: 3028, z: 3216, level: 0 }, [mainland, not(portSarim)], { tol: 3 }),
        // Jogres hit in the pothole dungeon and Identify refuses to start in combat: identify outside.
        item('identify', 'Unidentified herb', 'Identify', [unidentified.some, not(underground)]),
        // Out as soon as there is nothing to search for down there (a herb held, or no clue to go by after a restart)
        // or the bot is not fit to stay among the Jogres. An escape, so it starts under attack.
        op('cave-out', 'Hand holds', 'Climb', [2830, 9522, 2, 0], [underground, any(not(needCaveHerb), not(fit))], {
            escape: true,
            retry: 4,
        }),
        // Even the vial alone is worth this detour from the cave: Aemad can be sold out for hours.
        c => [
            phase(shop, shopping, {
                name: 'cures',
                when: staged(c, karamja, inv('Rogues purse').some, ran('cures').none, v => shopping(v).buy.length > 0),
                onFail: 'continue',
            }),
        ],
        talk('hand-in', TRUFITUS, [on, holds, not(underground)], { ch: ['Of course'] }),
        // --- the herbs ---
        herb('vine', 0, 2761, 3016, 'Marshy jungle vine'),
        herb('palm', 1, 2874, 3120, 'Palm tree'),
        herb('scorched', 2, 2790, 3048, 'Scorched earth'),
        herb('rock', 3, 2851, 3035, 'Rock'),
        // An escape too: a Jogre may be attacking when it starts.
        op(
            'cave-herb',
            'Fungus covered Cavern wall',
            '^Search$',
            [2866, 9517, 4, 0],
            [needCaveHerb, underground, fit],
            {
                escape: true,
                // Only the find counts: a Jogre hit animates the player (the block) before the search does anything.
                expect: 'You find a herb|no place to store',
                retry: 4,
                lone: true,
            },
        ),
        op('cave-in', 'Rocks', 'Search', [2824, 3117, 3], [needCaveHerb, karamja, fit], { ch: ['enter the cave'] }),
        // --- the clue, when none is in the history ---
        talk('clue', TRUFITUS, [noHerb, asked.lt(0), karamja], { ch: ['Not yet'] }),
        talk('start', TRUFITUS, [notStarted, karamja], {
            ch: ['where is everyone', 'Me\\? How can I help', 'just the challenge'],
        }),
        // --- the boat ---
        op('disembark', 'Gangplank', /Cross/, undefined, onDeck, { on: [2956, 3144, 1] }),
        talk(
            'ship',
            who('Captain Tobias', [3028, 3216, 3]),
            [portSarim, inv('Coins').ge(FERRIES), v => !v.questDone(ID)],
            {
                ch: ['Yes please'],
                p: { travels: true },
            },
        ),
    ],
});
