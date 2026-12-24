// The Knight's Sword (quest id squire; server/content/scripts/quests/quest_squire/scripts/quest_squire.rs2).
// Chain: Squire (start) -> Reldo (Imcando) -> Thurgo (redberry pie) -> blurite ore (Asgarnian Ice Dungeon, ladder at
// Mudskipper Point) -> Thurgo (asks for a picture) -> Squire (stage 5) -> Sir Vyvin's cupboard (portrait; refused while
// Vyvin stands within 1 tile) -> Thurgo (portrait) -> Thurgo (blurite + 2 iron bars: sword) -> Squire (takes the sword).
// The quest tab shows no stage, so the stage rides on items and place. Talks that change no item (Thurgo's "what sword?",
// the Squire's report) are told apart by place (nearLadder = arrived from the dungeon, not yet in the hut) and by the
// iron bars: they are banked until the portrait is in hand, so "blurite, bars held, no portrait" means the portrait was
// handed over and Thurgo is next. Start: 2 iron bars and a redberry pie in the pack or the bank, a pickaxe, Mining 10.
import { fishPattern, foodHeal, gameFoods, KEBAB, PLAIN_FOOD } from '@conductor/lib/food';
import { PICKAXE } from '@conductor/lib/intents';
import { seesLoc } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    down,
    eat,
    finished,
    flee,
    floor,
    go,
    inCombat,
    inv,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    search,
    stage,
    started,
    talk,
    task,
    up,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { nearSpot } from '@conductor/plans/lib/view';
import bankTask from '@conductor/tasks/bank';
import wait from '@conductor/tasks/wait';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';

const ID = 'squire';
const squire = who('Squire', [2977, 3342, 3, 0]);
const reldo = who('Reldo', [3210, 3494, 3]);
const thurgo = who('Thurgo', [3001, 3144, 2, 0]);
const FALADOR_BANK = { x: 3013, z: 3355, radius: 4 };
const FOOD = fishPattern();

// posX/posZ read 0 with no player, so no player is not in the dungeon.
const inDungeon = all(posZ.gt(9000), posX.ge(2980), posX.le(3090));
const nearReldo: Cond = v => nearSpot(v, { x: 3209, z: 3495 }, 14, 0);
const atSquire: Cond = v => nearSpot(v, { x: 2977, z: 3342 }, 8, 0) || nearSpot(v, { x: 2984, z: 3336 }, 8, 2);
// Arrived from the dungeon ladder (3009,3150), east of the hut (walls x 2999..3002).
const nearLadder: Cond = v => {
    const p = v.state.player;
    return !!p && p.level === 0 && p.worldX >= 3005 && p.worldX <= 3016 && p.worldZ >= 3145 && p.worldZ <= 3156;
};
const bars = inv('Iron bar');
// Sir Vyvin within 1 tile of the searching bot refuses the search ("further away from his cupboard"). The pocket east of
// the cupboard opens only through (2984,3335), where one stands to search: the bot waits outside his room's door
// (STAND_BACK) until he is more than a tile from that tile.
const SEARCH_TILE = { x: 2984, z: 3335 };
const VYVIN_DISTANCE = 1;
/** Ends early when he moves off; long enough for a few of them to outlast the engine sending a stuck NPC home (500). */
const VYVIN_WAIT_TICKS = 200;
// Every tile within 1 of it is north of the room's wall.
const STAND_BACK = { x: 2982, z: 3338 };
// The search tile exactly: from across the wall (STAND_BACK) the op is not sent with the door shut, so the walk must run.
const AT_CUPBOARD = [SEARCH_TILE.x, SEARCH_TILE.z, 0, 2] as const;
const vyvinNear: Cond = v =>
    v.state.nearbyNpcs.some(
        n =>
            /^sir vyvin$/i.test(n.name) &&
            Math.max(Math.abs(n.x - SEARCH_TILE.x), Math.abs(n.z - SEARCH_TILE.z)) <= VYVIN_DISTANCE,
    );
/** Seen open: it offers Search. Closed (or not yet in sight) it is opened first. */
const cupboardOpen = seesLoc('Cupboard', { offers: 'Search' });
const standingBack: Cond = within(STAND_BACK.x, STAND_BACK.z, 1, 2);
const hurt: Cond = v => v.hp.current < v.hp.max - 12;
/** What two in three kebabs heal at 40 Hitpoints (3 and 7 in a hundred, kebab.rs2); one in four heals double, one in ten nothing. */
const KEBAB_HP = 5;
/** Hitpoints a slot of `food` gives back, all its bites. */
export const fills = (food: string): number =>
    food === KEBAB ? KEBAB_HP : (gameFoods().get(food.toLowerCase())?.fills ?? foodHeal(food));
/**
 * With fewer Hitpoints left, food counted, it leaves the cave without the ore. One attacker hits at a time there: Ice warriors
 * and Hobgoblins up to 6, an Ice giant 7 (server npc stats). In 14 dives at 42 to 45 Hitpoints, Defence 1 and no armour, a
 * way in or out cost 12 at the most, and under a relay of 400 ms one way in 16: this is the dearest half as much again.
 */
export const TURN_BACK = 26;
const spent: Cond = v => v.state.inventory.reduce((hp, i) => hp + fills(i.name) * i.count, v.hp.current) < TURN_BACK;
/** The food of a dive, and the least one begins with: what the way there ate is no reason for a trip to a bank. */
const DIVE_FOOD = 10;
const LEAST_FOOD = 6;
const food = inv(PLAIN_FOOD);
// Mid-quest, blurite ore in hand, portrait not (yet): the Squire/cupboard/Thurgo-ask leg.
const midLeg = all(started(ID), 'Blurite ore', '!Redberry pie', '!Portrait', bars.lt(2));

export default questSteps(ID, {
    name: 'knights-sword',
    description:
        "The Knight's Sword: Squire, Reldo, Thurgo (pie), blurite ore in the Asgarnian Ice Dungeon, Thurgo, Squire, Sir Vyvin's cupboard portrait, Thurgo (portrait, sword), Squire.",
    // The pickaxe mines the blurite ore; the food is the dungeon's food (the Ice dungeon hits through HP 50).
    kit: [{ item: PICKAXE }, { item: PLAIN_FOOD, count: DIVE_FOOD, least: LEAST_FOOD }],
    // The ore is what both are for. With it in the pack a trip to a bank would also lose the quest: Thurgo is asked on the way
    // from the ladder (nearLadder), and nothing else says that he has not been.
    kitUnless: any(finished(ID), 'Blurite ore', 'Portrait', 'Blurite sword'),
    // Thurgo takes two bars (ks-prep makes them); once the sword is made they are spent.
    bankNeeds: [{ item: 'Iron bar', count: 2 }],
    needsUnless: any(finished(ID), 'Blurite sword'),
    fails: { retry: 3 },
    // The quest tab and the quest items held; mining and smelting cycles do not count.
    flags: {
        pie: REDBERRY_PIE,
        portrait: 'Portrait',
        bars: bars.ge(2),
        blurite: 'Blurite ore',
        sword: 'Blurite sword',
    },
    steps: [
        talk('squire-finish', squire, ['Blurite sword', started(ID)]),
        // The ore in hand: out in the tick it is seen, attacked or not, food or none. An Ice warrior at the rock never lets go:
        // with its fight waited out there first, a bot of 43 Hitpoints lost 59 to 71 of them and 12 pieces of food in 90 to 100
        // ticks, a trained one 20 to 97 ticks (2026-12-24, magread1 and magread2; the recorded runs of the maxing route).
        up('exit-dungeon', [3009, 9550], [inDungeon, 'Blurite ore'], { retry: 3, escape: true, wayOutNext: true }),
        // Without it and with little left to live on: the same way out, and more food before the next descent (dive-food). Ahead of
        // the flee, which has nothing left to do at the ladder's foot.
        up('leave-cave', [3009, 9550], [inDungeon, '!Blurite ore', spent], {
            retry: 5,
            escape: true,
            wayOutNext: true,
        }),
        // Attacked in the dungeon without it: a flee travel may start in combat (no other task does); it only reaches the ladder foot,
        // the climb is the next phase once the fight is over.
        flee('flee-to-ladder', { x: 3009, z: 9551, level: 0 }, [inDungeon, inCombat], { retry: 3, tol: 1 }),
        talk('thurgo-sword', thurgo, [started(ID), 'Blurite ore', bars.ge(2), '!Portrait']),
        talk('thurgo-portrait', thurgo, [started(ID), 'Portrait', bars.ge(2)]),
        go('castle-down', { x: 2977, z: 3342, level: 0 }, [started(ID), 'Portrait', bars.lt(2), not(floor(0))], {
            retry: 3,
            tol: 3,
        }),
        bank(
            'bars-withdraw',
            FALADOR_BANK,
            { take: [{ item: 'Iron bar', count: 2 }] },
            [started(ID), 'Portrait', bars.lt(2)],
            {
                bare: true,
            },
        ),
        stage(
            midLeg,
            // One wait until he is away, not a search per try: the plan ends on three idle runs in a row.
            go('vyvin-stand-back', { ...STAND_BACK, level: 2 }, [atSquire, floor(2), vyvinNear, not(standingBack)], {
                tol: 1,
                retry: 3,
            }),
            task('vyvin-wait', wait, { ticks: VYVIN_WAIT_TICKS }, [atSquire, floor(2), vyvinNear], {
                bare: true,
                until: not(vyvinNear),
            }),
            open('cupboard-open', 'Cupboard', AT_CUPBOARD, [atSquire, not(cupboardOpen)], { skip: 12 }),
            // A refusal is a retried failure: ended done it would count towards the plan's three idle runs.
            search('cupboard-search', 'Cupboard', AT_CUPBOARD, [atSquire, cupboardOpen], {
                expect: 'small portrait',
                retry: 8,
            }),
            talk('thurgo-ask', thurgo, nearLadder),
            talk('squire-report', squire, not(inDungeon)),
        ),
        // The descent for the blurite: started, with no ore and no pie held.
        stage(
            [started(ID), '!Blurite ore', '!Redberry pie'],
            op('mine-blurite', 'Rocks blurite ore', 'Mine', [3049, 9567, 1, 0], [inDungeon, '!Portrait', not(spent)], {
                skip: 10,
                until: spent,
                expect: 'manage to mine',
                wayOutNext: true,
                on: [3049, 9566],
                lone: true,
            }),
            task(
                'dive-food',
                bankTask,
                { kit: [{ item: PLAIN_FOOD, count: DIVE_FOOD, least: LEAST_FOOD }] },
                [not(inDungeon), '!Portrait', bars.lt(2), food.lt(LEAST_FOOD)],
                { retry: 3 },
            ),
            // Only what is over the least: of 6 in all, one eaten here left 5, and dive-food asked an empty bank until the leg failed.
            eat('eat-before-descent', FOOD.source, [not(inDungeon), hurt, inv(FOOD).gt(LEAST_FOOD)], { skip: true }),
            down('enter-dungeon', [3009, 3150, 1, 0], [not(inDungeon), '!Portrait', bars.lt(2)], { retry: 3 }),
        ),
        task(
            'stash-bars',
            bankTask,
            { area: FALADOR_BANK, deposit: [{ item: 'Iron bar' }] },
            [started(ID), bars.ge(2), '!Blurite ore', '!Portrait'],
            { bare: true },
        ),
        talk('thurgo-pie', thurgo, [started(ID), REDBERRY_PIE, nearReldo], { ch: ['redberry pie'] }),
        talk('reldo', reldo, [started(ID), REDBERRY_PIE, not(nearReldo)], { ch: ['Imcando'] }),
        talk('squire-start', squire, not(begun(ID)), {
            bare: true,
            ch: ['life as a squire', 'make a new sword', 'would these dwarves', 'give it a go'],
        }),
    ],
});
