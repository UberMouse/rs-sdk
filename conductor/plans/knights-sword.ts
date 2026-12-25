// The Knight's Sword (quest id squire; server/content/scripts/quests/quest_squire/scripts/quest_squire.rs2).
// Chain: Squire (start) -> Reldo (Imcando) -> Thurgo (redberry pie) -> blurite ore (Asgarnian Ice Dungeon, ladder at
// Mudskipper Point) -> Thurgo (asks for a picture) -> Squire (stage 5) -> Sir Vyvin's cupboard (portrait; refused while
// Vyvin stands within 1 tile) -> Thurgo (portrait) -> Thurgo (blurite + 2 iron bars: sword) -> Squire (takes the sword).
// Which of these is next is the quest's stage (`stageOf`): what the journal said in a run that goes on with the quest, and the
// talks this run has had. Items and place cannot tell it: once the ore has been in a bank, "ore in hand, no portrait" is
// Thurgo not asked, the Squire not told or the cupboard not searched. The iron bars are banked until the portrait is in hand,
// as a death in the dungeon would take them. A leg put off has its pack banked by the next one, so the quest's things come
// out of the bank first (`quest-things`). What a death takes is got again: the pie is baked (plans/lib/pie.ts), the bars smelted, a
// pickaxe bought (plans/lib/again.ts), kebabs where the bank has no fish; ore, portrait and sword where the first ones came from.
// Start: 2 iron bars and a redberry pie in the pack or the bank, a pickaxe, Mining 10.
import { bankHp, fishPattern, foodHeal, gameFoods, KEBAB, packHp, PLAIN_FOOD, PLAIN_FOODS } from '@conductor/lib/food';
import { PICKAXE, pattern } from '@conductor/lib/intents';
import { isAttacked } from '@conductor/lib/interrupts';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import type { PlanNeed, PlanView } from '@conductor/lib/plan';
import { stagesSeen } from '@conductor/lib/quest-stage';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { topUp } from '@conductor/plans/lib/phases';
import { seesLoc } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    begun,
    type Cond,
    did,
    down,
    eat,
    finished,
    flee,
    floor,
    go,
    inCombat,
    inv,
    mayBank,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    raw,
    ran,
    search,
    stage,
    staged,
    started,
    talk,
    task,
    toCond,
    up,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { nearSpot } from '@conductor/plans/lib/view';
import { pickaxeAgain, smeltBars, smelts } from '@conductor/plans/lib/again';
import { kebabRun } from '@conductor/plans/lib/kebabs';
import bankTask from '@conductor/tasks/bank';
import journal from '@conductor/tasks/journal';
import wait from '@conductor/tasks/wait';
import { REDBERRY_PIE } from '@conductor/plans/lib/named';
import { bakePie, PIE_DISHES, PIE_PARTS, pieStops } from '@conductor/plans/lib/pie';

const ID = 'squire';
const squire = who('Squire', [2977, 3342, 3, 0]);
const reldo = who('Reldo', [3210, 3494, 3, 0]);
const thurgo = who('Thurgo', [3001, 3144, 2, 0]);
const FALADOR_BANK = { x: 3013, z: 3355, radius: 4, level: 0 };
const FOOD = fishPattern();

// posX/posZ read 0 with no player, so no player is not in the dungeon.
const inDungeon = all(posZ.gt(9000), posX.ge(2980), posX.le(3090));
const atSquire: Cond = v => nearSpot(v, { x: 2977, z: 3342 }, 8, 0) || nearSpot(v, { x: 2984, z: 3336 }, 8, 2);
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
/** Nothing to mine with. */
const pickless: Cond = v => v.held(PICKAXE) === 0;
const spent: Cond = v => v.state.inventory.reduce((hp, i) => hp + fills(i.name) * i.count, v.hp.current) < TURN_BACK;
/** The food of a dive, and the least one begins with: what the way there ate is no reason for a trip to a bank. */
const DIVE_FOOD = 10;
const LEAST_FOOD = 6;
const food = inv(PLAIN_FOOD);
/** What of LEAST_FOOD Swordfish and 20 Hitpoints is left to live on: one eaten on the way, or at the bank, is not lost. */
const LEAST_HP = LEAST_FOOD * 14 + 20;
/** Hitpoints short of that. */
const lacks = (v: PlanView) => LEAST_HP - v.hp.current - packHp(v, PLAIN_FOODS) - v.inv(KEBAB) * KEBAB_HP;
/** Too little to dive with. */
const lean: Cond = v => lacks(v) > 0 && food(v) < DIVE_FOOD;

// --- the stage ---
const ORE = 'Blurite ore';
const PORTRAIT = 'Portrait';
const SWORD = 'Blurite sword';
/** The stages of the quest's scripts (quest_squire.constant), by what was done last. */
const [STARTED, RELDO, FED, ASKED, TOLD, SHOWN, DONE] = [1, 2, 3, 4, 5, 6, 7] as const;
const BEGIN = 'squire-start';
/** The talks that move it, and where to; an item still held was not handed over. */
const TALKS: readonly (readonly [phase: string, stage: number, given?: string])[] = [
    [BEGIN, STARTED],
    ['reldo', RELDO],
    ['thurgo-pie', FED, REDBERRY_PIE],
    ['thurgo-ask', ASKED],
    ['squire-report', TOLD],
    ['thurgo-portrait', SHOWN, PORTRAIT],
];
/** Held, or known to lie in the bank. */
const owns = (v: PlanView, item: string) => v.held(item) > 0 || (v.bank(item) ?? 0) > 0;
/**
 * For a client that publishes no journal text: the lowest stage the quest's things allow. Asked, told and sent for the portrait
 * again, everybody says the same once more, so too low a guess costs walks, too high a one the quest.
 */
const leastStage = (v: PlanView): number => {
    if (owns(v, SWORD)) return SHOWN;
    if (owns(v, PORTRAIT)) return TOLD;
    // the bars are fetched once the portrait is; a Thurgo who then takes neither was not shown it
    if (v.held(ORE) > 0 && v.inv('Iron bar') >= 2 && v.timesDone('thurgo-sword') === 0) return SHOWN;
    if (!owns(v, REDBERRY_PIE)) return FED;
    // Reldo says nothing more of the dwarves once he was asked, and the talk fails
    return v.lastFailed('reldo') ? RELDO : STARTED;
};
/** The journal's word right after it was read; from then on that, or what the talks since have made of it. */
const stageOf = (v: PlanView): number => {
    const tab = v.quest(ID);
    if (tab !== 'started') return tab === 'done' ? DONE : 0;
    const read = stagesSeen(v, ID)?.[0];
    if (read !== undefined && v.journalAge(ID) === 0) return read;
    const talked = TALKS.filter(([name, , given]) => v.timesDone(name) > 0 && !(given && v.inv(given))).map(t => t[1]);
    return Math.max(read ?? (v.timesDone(BEGIN) ? STARTED : leastStage(v)), ...talked);
};
const at =
    (...stages: number[]): Cond =>
    v =>
        stages.includes(stageOf(v));
const from =
    (least: number): Cond =>
    v =>
        started(ID)(v) && stageOf(v) >= least;

// --- the quest's things, wherever they are ---
const THINGS: readonly (readonly [item: string, wanted: Cond])[] = [
    [REDBERRY_PIE, v => stageOf(v) < FED],
    [ORE, v => stageOf(v) >= FED && !owns(v, SWORD)],
    [PORTRAIT, at(TOLD)],
    [SWORD, at(SHOWN)],
];
/**
 * What the bank is asked for: a thing the stage needs, not held and known to be there; while the bank was not seen, one that
 * a leg put off may have left there, or without which there is no quest at all.
 */
const toFetch = (v: PlanView): string[] =>
    THINGS.filter(([item, wanted]) => {
        const unseen = item === REDBERRY_PIE || v.timesDone(BEGIN) === 0 ? 1 : 0;
        return v.held(item) === 0 && (v.bank(item) ?? unseen) > 0 && wanted(v);
    }).map(([item]) => item);
/** Never banked to make room: the quest's own, and what the legs after it use (needle and thread from ks-prep). */
const KEPT = new Set(['Iron bar', 'Coins', 'Needle', 'Thread', ...TELEPORT_KIT, ...THINGS.map(([item]) => item)]);
/** Lost before Thurgo had it, and not in the bank either (`quest-things` looks): another is baked. */
const pieDue: Cond = v => stageOf(v) < FED && v.inv(REDBERRY_PIE) === 0 && v.bank(REDBERRY_PIE) === 0;
const bakes = all(not(finished(ID)), not(inDungeon), pieDue);
const isPickaxe = (name: string) => pattern(PICKAXE).test(name);
/** The deposits that leave `slots` free: what the quest has no use for, and its food only when that is not enough. */
const roomBy = (v: PlanView, slots: number): { item: string }[] => {
    if (v.free >= slots) return [];
    const other = v.state.inventory.filter(
        i => !KEPT.has(i.name) && !isPickaxe(i.name) && !(PIE_PARTS.includes(i.name) && pieDue(v)),
    );
    const junk = other.filter(i => fills(i.name) === 0);
    const names = (v.free + junk.length >= slots ? junk : other).map(i => i.name);
    return [...new Set(names)].map(item => ({ item }));
};
/** All that the quest has no use for, but the food. */
const idle = (v: PlanView) => roomBy(v, v.free + 1).filter(d => fills(d.item) === 0);
/** A bank visit for `items`, the pack cleared for them where it has to be. */
const fetching = (v: PlanView, items: readonly (readonly [item: string, count: number])[]) => ({
    deposit: roomBy(
        v,
        items.reduce((n, [item, count]) => n + Math.max(0, count - v.inv(item)), 0),
    ),
    withdraw: items.map(([item, count]) => topUp(item, count)),
});

// --- the legs ---
const oreHeld = toCond(ORE);
/** Not one in the bank either: that one is fetched. */
const noOre: Cond = v => !owns(v, ORE) && !owns(v, SWORD);
/** Down the ladder is next. With the portrait in hand Thurgo gets it first, and the bars stay out of the dungeon. */
const descends = all(from(FED), noOre, `!${PORTRAIT}`, bars.lt(2), not(inDungeon));
/** Too little to dive with, and the bank has not enough fish to make it up: kebabs. */
const fishless: Cond = v =>
    descends(v) && lean(v) && v.bank(PLAIN_FOOD) !== undefined && bankHp(v, PLAIN_FOODS) < lacks(v);
/** Three over the least, as some heal nothing and one may be eaten on the way. */
const kebabsFor = (v: PlanView) => v.inv(KEBAB) + Math.ceil(lacks(v) / KEBAB_HP) + 3;
/** A full pack with no bite in it to spare for the ore. */
const crammed: Cond = v => v.free === 0 && v.state.inventory.filter(i => fills(i.name) > 0).length < 2;
const searches = all(at(TOLD), oreHeld, v => !owns(v, PORTRAIT));
/**
 * Thurgo takes two bars (ks-prep makes them); once the sword is made they are spent. Lost with the quest begun they are made
 * again (`bars-*`), by one that can.
 */
export const BARS: PlanNeed = {
    item: 'Iron bar',
    count: 2,
    when: v => !finished(ID)(v) && !owns(v, SWORD) && !(begun(ID)(v) && smelts(v)),
};
/** Neither held nor in the bank, as far as it was seen. */
const barsLost: Cond = v =>
    !finished(ID)(v) && !owns(v, SWORD) && smelts(v) && v.bank('Iron bar') !== undefined && ownedBars(v) < 2;
const ownedBars = (v: PlanView) => bars(v) + (v.bank('Iron bar') ?? 0);
/** With the ore in hand they are on the way: Rimmington and Falador's furnace lie between Thurgo and the Squire. */
const barsDue = all(barsLost, oreHeld, from(ASKED), not(inDungeon));

export default questSteps(ID, {
    name: 'knights-sword',
    description:
        "The Knight's Sword: Squire, Reldo, Thurgo (pie), blurite ore in the Asgarnian Ice Dungeon, Thurgo, Squire, Sir Vyvin's cupboard portrait, Thurgo (portrait, sword), Squire.",
    // The pickaxe mines the blurite ore; the food is the dungeon's food (the Ice dungeon hits through HP 50).
    // A quest begun may be past the dive, so whatever food there is will do here: dive-food asks for the least of it.
    // None in the bank, and none to be had there: `pickaxe-buy` sees to it.
    kit: [
        { item: PICKAXE, optional: true },
        { item: PLAIN_FOOD, count: DIVE_FOOD, least: 1, optional: true },
    ],
    // The ore is what both are for.
    kitUnless: any(finished(ID), v => [ORE, PORTRAIT, SWORD].some(item => owns(v, item))),
    // Too little food for the dive is said before the quest is begun.
    bankNeeds: [BARS, { item: PLAIN_FOOD, count: LEAST_FOOD, when: v => !begun(ID)(v) }],
    needsUnless: any(finished(ID), SWORD),
    deadEnds: pieStops(bakes),
    fails: { retry: 3 },
    // The quest tab and the quest items held; mining and smelting cycles do not count.
    flags: {
        pie: REDBERRY_PIE,
        portrait: 'Portrait',
        bars: bars.ge(2),
        blurite: 'Blurite ore',
        sword: SWORD,
        imcando: from(RELDO),
        fed: from(FED),
        asked: from(ASKED),
        told: from(TOLD),
        shown: from(SHOWN),
    },
    steps: [
        talk('squire-finish', squire, [SWORD, started(ID), not(inDungeon)]),
        // The ore in hand: out in the tick it is seen, attacked or not, food or none. An Ice warrior at the rock never lets go:
        // with its fight waited out there first, a bot of 43 Hitpoints lost 59 to 71 of them and 12 pieces of food in 90 to 100
        // ticks, a trained one 20 to 97 ticks (2026-12-24, magread1 and magread2; the recorded runs of the maxing route).
        up('exit-dungeon', [3009, 9550, 1, 0], [inDungeon, oreHeld], { retry: 3, escape: true, wayOutNext: true }),
        // Without it and with little left to live on: the same way out, and more food before the next descent (dive-food). Ahead of
        // the flee, which has nothing left to do at the ladder's foot. Also when the ore is in
        // the bank, or not wanted yet, or has no slot.
        up(
            'leave-cave',
            [3009, 9550, 1, 0],
            [inDungeon, not(oreHeld), any(spent, not(noOre), crammed, pickless, v => stageOf(v) < FED)],
            {
                retry: 5,
                escape: true,
                wayOutNext: true,
            },
        ),
        // Attacked in the dungeon without it: a flee travel may start in combat (no other task does); it only reaches the ladder foot,
        // the climb is the next phase once the fight is over.
        flee('flee-to-ladder', { x: 3009, z: 9551, level: 0 }, [inDungeon, inCombat], { retry: 3, tol: 1 }),
        // Once, in a run that did not begin the quest itself; again after a step that failed, which may have been the wrong one.
        task(
            'journal-read',
            journal,
            { quest: ID },
            [
                started(ID),
                not(inDungeon),
                any(
                    all(did(BEGIN).none, v => v.journalAge(ID) === undefined, ran('journal-read').lt(2)),
                    v => !!v.journalAge(ID) && v.lastFailed('cupboard-search', ...TALKS.map(([name]) => name)),
                ),
                v => journalReadBlocker(v.state) === null && !isAttacked(v.state),
            ],
            { skip: 6 },
        ),
        task(
            'quest-things',
            bankTask,
            v =>
                fetching(
                    v,
                    toFetch(v).map(item => [item, 1] as const),
                ),
            [not(finished(ID)), not(inDungeon), v => toFetch(v).length > 0],
            { skip: 3, keeps: [...KEPT] },
        ),
        // First of what is done above ground: a death leaves the bot beside the shop. For the blurite, and for iron.
        pickaxeAgain(all(begun(ID), not(finished(ID)), not(inDungeon), any(noOre, barsLost)), roomBy),
        smeltBars(barsDue, roomBy),
        talk('thurgo-sword', thurgo, [at(SHOWN), oreHeld, bars.ge(2)]),
        talk('thurgo-portrait', thurgo, [at(TOLD), PORTRAIT, any(bars.ge(2), not(oreHeld)), not(inDungeon)]),
        stage(
            // for the sword: with the portrait it is on the way
            [oreHeld, bars.lt(2), not(barsLost), any(all(at(TOLD), PORTRAIT), at(SHOWN))],
            go('castle-down', { x: 2977, z: 3342, level: 0 }, not(floor(0)), { retry: 3, tol: 3 }),
            task('bars-withdraw', bankTask, v => ({ area: FALADOR_BANK, ...fetching(v, [['Iron bar', 2]]) }), {
                retry: 3,
            }),
        ),
        // The ore and the portrait each want a slot: with none the game drops what it gives.
        task('room', bankTask, v => ({ deposit: roomBy(v, 1) }), [
            any(descends, searches),
            v => v.free === 0 && roomBy(v, 1).length > 0,
        ]),
        stage(
            searches,
            // One wait until he is away, not a search per try: the plan ends on three idle runs in a row.
            go('vyvin-stand-back', { ...STAND_BACK, level: 2 }, [atSquire, floor(2), vyvinNear, not(standingBack)], {
                tol: 1,
                retry: 3,
            }),
            task('vyvin-wait', wait, { ticks: VYVIN_WAIT_TICKS }, [atSquire, floor(2), vyvinNear], {
                bare: true,
                until: not(vyvinNear),
            }),
            open('cupboard-open', 'Cupboard', AT_CUPBOARD, not(cupboardOpen), { skip: 12 }),
            // A refusal is a retried failure: ended done it would count towards the plan's three idle runs.
            search('cupboard-search', 'Cupboard', AT_CUPBOARD, cupboardOpen, {
                expect: 'small portrait',
                retry: 8,
                obtains: [PORTRAIT],
            }),
        ),
        talk('thurgo-ask', thurgo, [at(FED), oreHeld]),
        talk('squire-report', squire, [at(ASKED), oreHeld]),
        // The descent for the blurite.
        stage(
            [from(FED), noOre],
            op('mine-blurite', 'Rocks blurite ore', 'Mine', [3049, 9567, 1, 0], [inDungeon, not(spent)], {
                skip: 10,
                until: spent,
                expect: 'manage to mine',
                obtains: [ORE],
                wayOutNext: true,
                on: [3049, 9566],
                lone: true,
            }),
            task(
                'dive-food',
                bankTask,
                // what Swordfish would do, or it fails for want of them; with enough, whatever there is
                v => ({
                    kit: [
                        lean(v)
                            ? {
                                  item: PLAIN_FOOD,
                                  count: DIVE_FOOD,
                                  least: Math.min(DIVE_FOOD, food(v) + Math.ceil(lacks(v) / 14)),
                              }
                            : { item: PLAIN_FOOD, count: DIVE_FOOD, least: 1, optional: true },
                    ],
                }),
                [
                    descends,
                    not(fishless),
                    any(
                        lean,
                        all(food.lt(LEAST_FOOD), v => mayBank(v, PLAIN_FOOD)),
                    ),
                ],
                { retry: 3 },
            ),
            task('food-room', bankTask, v => ({ deposit: idle(v) }), [
                fishless,
                v => v.free < kebabsFor(v) - v.inv(KEBAB) && idle(v).length > 0,
            ]),
            raw(c => kebabRun(kebabsFor, staged(c, fishless)!, () => false)),
            // Only what is over the least: of the last 6, one eaten here is one less in the cave.
            eat('eat-before-descent', FOOD.source, [descends, hurt, inv(FOOD).gt(LEAST_FOOD)], { skip: true }),
            down('enter-dungeon', [3009, 3150, 1, 0], descends, { retry: 3 }),
        ),
        task(
            'stash-bars',
            bankTask,
            { area: FALADOR_BANK, deposit: [{ item: 'Iron bar' }] },
            [started(ID), bars.ge(2), noOre, `!${PORTRAIT}`, not(inDungeon)],
            { bare: true },
        ),
        // With another pie due, from the wheel: he is 219 ticks more once it is baked (planWay, 2026-12-25).
        talk(
            'reldo',
            reldo,
            [
                at(STARTED),
                any(
                    REDBERRY_PIE,
                    all(pieDue, v => PIE_DISHES.some(d => v.inv(d) > 0)),
                ),
            ],
            { ch: ['Imcando'] },
        ),
        // After the bars are safe: the way for the parts is a long one.
        bakePie(bakes, roomBy),
        talk('thurgo-pie', thurgo, [at(RELDO), REDBERRY_PIE], { ch: ['redberry pie'] }),
        talk(BEGIN, squire, [not(begun(ID)), REDBERRY_PIE], {
            bare: true,
            ch: ['life as a squire', 'make a new sword', 'would these dwarves', 'give it a go'],
        }),
    ],
});
