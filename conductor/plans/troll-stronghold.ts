// Troll Stronghold (server/content/scripts/quests/quest_troll; id troll, varp troll_quest 0/10/20/30/40/50).
// Start save: lib:troll-stronghold-start (Burthorpe, Death Plateau done). The plan also frees Mad Eadgar (Berry's Cell key 2,
// the cell beside Godric's): Eadgar's Ruse starts from that, and the cave north of the ridge is closed to anyone who has not.
import { against, STRONG, STRONG_WEAPON } from '@conductor/plans/lib/weapon';
import { fishHealing, fishPattern, foodOf, gameFoods } from '@conductor/lib/food';
import { isAttacked } from '@conductor/lib/interrupts';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { topUp } from '@conductor/plans/lib/phases';
import { lies, prayerPoints, praying } from '@conductor/plans/lib/quest-facts';
import { eatUp, makeRoom, prayOff, prayOn } from '@conductor/plans/lib/quest-moves';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    did,
    fight,
    fightOff,
    floor,
    go,
    inBox,
    inCombat,
    inv,
    item,
    just,
    lastDone,
    not,
    op,
    posX,
    posZ,
    questSteps,
    said,
    started,
    talk,
    task,
    who,
    wieldBest,
} from '@conductor/plans/lib/quest-steps';
import { fightsBot } from '@conductor/plans/lib/view';
import {
    boots,
    BOOTS_COST,
    bootsAtHut,
    noCoinsForBoots,
    onPath,
    toHut,
    climbed,
    northSide,
    pathNorth,
    pathSouth,
} from '@conductor/plans/lib/troll-path';
import bankTask from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import prayer from '@conductor/tasks/prayer';
import { CLIMBING_BOOTS, STALL_FOOD } from '@conductor/plans/lib/named';
import {
    byTeleport,
    DOWN,
    inLane,
    inPass,
    LANE_REST,
    pastTrolls,
    rests,
    ridge,
    TROLL_WALK,
    trollsOut,
} from '@conductor/plans/lib/trolls-out';
import { stranded } from '@conductor/plans/lib/way-out';
import { type Intent, toTake } from '@conductor/lib/intents';
import teleport from '@conductor/tasks/teleport';

const ID = 'troll';
/** Dad is the first fight and the hardest. */
const WEAPON = against('troll_champion', { rested: true });
/** What a bank leaves in the pack: a weaker one goes in, and comes out again if it is the best there is, so no two take a slot each. */
const KEPT_WEAPON = against('troll_champion', { rested: true, where: STRONG });
const FISH = fishHealing(10);
/** Eaten in its order: the strong fish, then what a weaker account brings, the Ardougne baker's cakes too. */
const FOOD = [...new Set([...FISH, ...fishHealing(), ...STALL_FOOD])];
const FOOD_ITEM = fishPattern(FOOD);
const FISH_ITEM = fishPattern(FISH);
const MELEE = 'Protect from Melee' as const;
const MISSILES = 'Protect from Missiles' as const;
const TROLL = /^Mountain Troll$|^Thrower Troll$/;

// --- what is behind: the quest journal's lines outlive a restart, the dialog and message history does not ---
const written =
    (re: RegExp): Cond =>
    v =>
        v.journalSays(ID, re) === true;
const on = started(ID);
const notStarted = not(begun(ID));
// The fight's own last words: its dialog can shut before anything reads it.
const dadWon: Cond = v =>
    v.last?.phase === 'dad' && v.last.code === 'dialog' && /Not hurt Dad|You win/i.test(v.last.reason);
const dadBeaten = any(
    dadWon,
    said(/Not hurt Dad|You win|don't need to fight him again/i),
    written(/defeated the Troll Champion/),
);
// Godric's thanks as his cell opens (Eadgar's cell gives the same "You unlock the cell door" message, so not that).
const freedGodric = any(said(/Thank you, my friend/i), written(/rescued Godric/));
const freedEadgar = any(said(/off back home/i), written(/Mad Eadgar/));
// The prison door has been unlocked: it opens without the key from then on, and no General drops another.
const unlocked = written(/found my way into the prison/);
const noKeyYet = all('!Prison key', not(unlocked), not(lies('Prison key')));
const wayDown = all(any('Prison key', unlocked), not(all(freedGodric, freedEadgar)));
const food = inv(FOOD_ITEM);
/** Strong fish the quest starts with. */
const START_FISH = 20;
/** Hitpoints the food of the pack must heal at the start, whatever it is: 20 fish of 10. */
const START_HP = 200;
/** Fish the pack has slots for beside the coins, the boots, the way home and a weapon not yet in hand. */
const MOST_FISH = 22;
/** The same of weaker food, which is taken once the weapon is worn: 200 Hitpoints are 23 Salmon or 17 Cakes. */
const MOST_FOOD = 23;
/** What fills a slot well enough to be drawn for it: Salmon is the least. */
const PACKED: Intent = { best: 'food', where: { fills: { min: 9 } } };
const fills = (name: string) => gameFoods().get(name.toLowerCase())?.fills ?? 0;
const foodHp = (v: PlanView) => FOOD.reduce((hp, f) => hp + v.inv(f) * fills(f), 0);
const bankFoodHp = (v: PlanView) => FOOD.reduce((hp, f) => hp + (fills(f) >= 9 ? (v.bank(f) ?? 0) * fills(f) : 0), 0);
/** The strong fish of pack and bank do not make the start: whatever else heals comes along. Not known before a bank was open. */
const weakFood = (v: PlanView) =>
    v.bank('Coins') !== undefined && v.inv(FISH_ITEM) + (v.bank(foodOf(10)) ?? 0) < START_FISH;
/**
 * One Falador Teleport, for a leg that has to leave the trolls' side before the end (plans/way-out.ts). It takes three slots, so
 * three fish fewer are carried: finished runs ate 0 to 4.
 */
const HOME_RUNES = { 'Law rune': 1, 'Air rune': 3, 'Water rune': 1 };
const HOME = Object.keys(HOME_RUNES);
const HOME_KIT = Object.entries(HOME_RUNES).map(([rune, count]) => topUp(rune, count));
/** A rune of it is missing, and the bank has it or was not seen yet. */
const homeShort: Cond = v =>
    Object.entries(HOME_RUNES).some(([rune, count]) => v.inv(rune) < count && (v.bank(rune) ?? 1) > 0);
/** The bank has a better weapon than the one in hand, or may have before the quest: with one of Attack 60 held nobody looks. */
const weaponLeft: Cond = v =>
    v.held(WEAPON) === 0 ||
    (v.held(STRONG_WEAPON) === 0 &&
        !freedGodric(v) &&
        (v.bank('Coins') === undefined ? notStarted(v) : any(notStarted, south)(v) && toTake(WEAPON, v) !== undefined));
// Asked only before the quest: a started run has eaten some and goes on. Right after `supplies` only the pack counts
// (the bank as last seen may still list what was just taken); at any other time the bank counts too, once seen.
const fedToStart: Cond = v => {
    if (!notStarted(v) || foodHp(v) >= START_HP) return true;
    // one that failed took nothing, and is made again
    if (v.last?.status === 'done' && (v.last.phase === 'other-food' || (v.last.phase === 'supplies' && !weakFood(v))))
        return false;
    return v.bank('Coins') === undefined || foodHp(v) + bankFoodHp(v) >= START_HP;
};

// --- places ---
const surface = floor(0);
const arena = inBox(2897, 2920, 3596, 3628, 0);
const dungeon = inBox(2800, 2900, 10000, Infinity);
const prison = all(surface, dungeon);
const generals = inBox(2818, 2840, 10065, 10110, 2);
/** The hall and the passage east of it, which a bot that ran from a troll can end up in. */
const upstairs = all(dungeon, floor(2));
const passMouth = inBox(2895, 2912, 3636, 3646, 0);

/** The Stronghold inside, and the ground outside its door. */
const stronghold = any(dungeon, inBox(2830, 2870, 3650, 3700, 0));
const GENERAL_HP_FLOOR = 72;

// --- fights ---
// A troll that is on the bot: in a fight that is not another player's, or at arm's length while the bot's own flag is
// up (the flag lingers after a kill, so alone it does not count).
const trollOnMe = (v: PlanView) =>
    fightsBot(v, TROLL) || (inCombat(v) && v.state.nearbyNpcs.some(n => TROLL.test(n.name) && n.distance <= 2));
// Waits (the journal, the eating) are held off by an attacker or a fresh hit, never by the bare combat flag: it stays up
// well after a fight, and nothing else may be left to run.
const underAttack: Cond = v => isAttacked(v.state);
const generalOnMe: Cond = v => fightsBot(v, /^Troll General$/);
/** The Troll Generals' level and the most one hits: the prayer stops all of it, so an account far below them may fight. */
const GENERAL_LEVEL = 113;
const GENERAL_HIT = 38;
/** Of few Hitpoints more are kept, so that a blow past the prayer never finds the bot where it kills. */
const eatBelow = (v: PlanView) => Math.max(0.6, Math.min(0.8, (GENERAL_HIT + 1) / v.hp.max));
const fightAs = (v: PlanView) =>
    ({
        skill: 'Strength',
        allowMaxed: true,
        special: true,
        food: FOOD,
        eatBelow: eatBelow(v),
        maxLevelGap: Math.max(30, GENERAL_LEVEL - v.combatLevel),
    }) as const;
const PRAY = { prayers: [MELEE], flick: MELEE };
/** Two blows of a General can kill it: it goes in with the prayer on. */
const frail: Cond = v => v.hp.max <= 2 * GENERAL_HIT;
/** Between Dad's arena and the cave of the pass, where Mountain Trolls stand. */
const passFront = inBox(2896, Infinity, 3629, 3646, 0);
/** It runs past them behind the prayer: to fight each took 150 ticks, and the walks between them 16 points unflicked. */
const runsPast = all(on, frail, dadBeaten, passFront, not(freedGodric));
/** Outside the Stronghold's door. */
const atDoor = inBox(2830, 2852, 3650, 3700, 0);
/**
 * Prayer points the Generals' hall is to have: with fewer the bot turns back before it. From the arena to the prison's stairs 12 to
 * 19 went, played four times at Prayer 47; what goes does not grow with the level.
 */
const hallPoints = (v: PlanView) => Math.min(19, Math.ceil(0.4 * v.level('Prayer')));
/**
 * In the hall, a tile or a few from its Exit: what the way back past the Thrower Trolls and the pass takes, and the clicks. Turned
 * round at 9, a login's took 2 and the ridge was crossed without: 37 Hitpoints of 50.
 */
const HALL_LEAST = 12;
/** Of the hall's points, what the way over the ridge may take: past the pass the bot does not turn round for them. */
const RIDGE_SPENDS = 4;
/** An account that no two blows kill fights on with what it has: played, turning back for more cost it 350 and 545 ticks. With none it is refused. */
const STRONG_LEAST = 1;
const noFood: Cond = v => foodHp(v) === 0;
const hungry: Cond = v => noFood(v) && v.hp.current < eatBelow(v) * v.hp.max;
const lacking =
    (short: Cond): Cond =>
    v => {
        if (!on(v) || freedGodric(v)) return false;
        const least = (points: number) => (frail(v) ? points : STRONG_LEAST);
        if (dungeon(v)) return v.floor === 2 && noKeyYet(v) && (short(v) || prayerPoints(v) < least(HALL_LEAST));
        return short(v) || prayerPoints(v) < least(hallPoints(v) - (ridge(v) ? RIDGE_SPENDS : 0));
    };
/**
 * Too little prayer or no food, before Godric's key. Nothing there is fought without the prayer (two such fights cost 198
 * Hitpoints), and with no food the combat task refuses the Generals. The bot goes out, to the altar and a bank, and comes back. With
 * the key, on is the shorter way.
 */
const low = lacking(noFood);
/** The same in a fight, which the last fish eaten does not end. */
const spent = lacking(hungry);
const amongTrolls: Cond = v => stranded(v) === 'trolls';
const lowThere = all(low, amongTrolls);
/** Past the Thrower Trolls, the Mountain Trolls of the pass ahead: their blows are melee. Healing for them by waiting took 100 ticks a point. */
const passPrayed: Cond = v =>
    lowThere(v) && !byTeleport(v) && prayerPoints(v) >= 2 && ((inLane(v) && v.z <= 3668) || inPass(v));
/**
 * Before the ridge on the way out, as the pass past it is prayed through here: that took nothing in 8 crossings, the ridge up to 16
 * and one blow of a Mountain Troll past the prayer about as much again. A point is 100 ticks.
 */
const OUT_HP = 35;
const restsOut = (v: PlanView) => rests(v, OUT_HP);
const lastRun = all(lowThere, ridge, not(any(pastTrolls, restsOut)));
const south = all(surface, posZ.lt(3563));
/** In his hut or the yard before it. */
const atHut = inBox(2815, 2828, 3550, 3560, 0);
const bankSeen: Cond = v => v.bank('Coins') !== undefined;
/** `refit` fetches it, or has: after it the bank was seen. */
const refitted: Cond = v => v.timesDone('refit') > 0;
/**
 * Back for more: with none, or with less than half at a bank already, `refit`'s or Falador's on the way to the altar. After a death
 * that left the boots, too. `refit` takes strong fish alone: with 2 of them the bot was back for more from the ridge.
 */
const wantsFood: Cond = v =>
    on(v) &&
    !freedGodric(v) &&
    south(v) &&
    (boots(v) || refitted(v)) &&
    ((noFood(v) && (bankFoodHp(v) > 0 || !(bankSeen(v) || refitted(v)))) ||
        (foodHp(v) < START_HP / 2 && bankFoodHp(v) > 0 && any(just('refit'), inBox(2930, 2990, 3355, 3400, 0))(v)));
/** Nothing to eat, and the bank has none: on would be back out again. */
const starved: Cond = v => noFood(v) && on(v) && !freedGodric(v) && south(v) && bankSeen(v) && bankFoodHp(v) === 0;
/**
 * Not waited out: the next troll would come in the wait, where nothing prays and only the shared guard eats. It is fought
 * by the next run, or left behind by the walk.
 */
/** With no points the fight is refused if it asks for the prayer. A strong account keeps its points for the Generals' hall. */
const praysAtTrolls = (v: PlanView) => prayerPoints(v) >= (frail(v) ? 1 : HALL_STOCK);
const HALL_STOCK = 40;
/** One on the bot: a Thrower Troll stands out of reach, and a free one beside the bot is left alone. */
const mountainOnMe = (v: PlanView) => fightsBot(v, /^Mountain Troll$/);
/** Home with Godric free and no prayer: they come one after another, and a pack of cake went in one such fight. It runs. */
const bare: Cond = all(freedGodric, not(prayerPoints.some));
const defend = (
    name: string,
    area: [number, number, number, number?],
    where: Cond,
    skip: number | true,
    keepPrayersOn = false,
) =>
    fightOff(name, 'Mountain Troll', area, [where, mountainOnMe, not(any(low, bare)), not(dialogOpen)], {
        p: v => ({ ...fightAs(v), handOver: true, maxTicks: 600, ...(praysAtTrolls(v) && { ...PRAY, keepPrayersOn }) }),
        until: any(not(mountainOnMe), spent, bare),
        skip,
    });
// The Generals never stop: a fight with one ends as its key drops and is not waited out (`handOver` needs the `maxTicks`).
const fightGeneral = (v: PlanView) => ({
    ...fightAs(v),
    ...PRAY,
    keepPrayersOn: true,
    handOver: true,
    maxTicks: 600,
});

// --- Dad's end-of-fight choice ---
// Open after a restart that lost the fight's history.
const dadMenu = all(arena, dialogOpen, v => v.state.dialog.options.some(o => /going now/i.test(o.text)));
const dadChoice = any(dadWon, all(dadBeaten, arena), dadMenu);

// The journal is read when the plan starts and again after each step that changes what it says.
const wantJournal: Cond = v => {
    const age = v.journalAge(ID);
    // Dad's last words are lost when the dialog shuts on its own or a settle runs after the fight: the journal says it.
    // Not after his first words, which end a run too: read then, in the tick before his first blow, auto-retaliate fought on for
    // 100 ticks and the prayer, unflicked, lost 21 points.
    const dadUnsure = arena(v) && v.runs('dad') > 0 && !dadBeaten(v) && !just('dialog')(v);
    return (
        age === undefined ||
        (age >= 1 && (dadUnsure || just('dad', 'dad-end', 'prison-door', 'cell-godric', 'cell-eadgar')(v)))
    );
};
const missilesOn = praying(MISSILES);
/** From the pass to the Stronghold's side: over the ridge the Thrower Trolls line. */
const toDoor = all(on, inBox(2853, Infinity, 3650, 3700, 0));
const pickpocket = (guard: string, x: number, z: number) =>
    ({
        target: 'npc',
        name: `^${guard}$`,
        option: '^Pickpocket$',
        expect: 'find a key',
        at: { x, z, tolerance: 2 },
    }) as const;
// Another player's unlock keeps the door from anybody for 15 ticks ("already unlocked"), and a guard one of them woke has
// no Pickpocket until he dozes off, or is back 100 ticks after his death: `lone`.
const cellDoor = (z: number) => ({ on: [2832, z] as const, lone: true as const });

export default questSteps(ID, {
    name: 'troll-stronghold',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        'Troll Stronghold: Denulth, the secret path, the rocks, Dad, the stronghold, the keys, Godric, Dunstan.',
    requires: {
        'food healing 200 Hitpoints in all to start (20 Tuna, 23 Salmon, 17 Cakes)': fedToStart,
        // Protect from Melee for Dad and the Generals' hall: nothing in there is safe without it.
        'Prayer 43': v => v.level('Prayer') >= 43,
    },
    fails: { retryUnhurt: 3 },
    // The quest tab, the fights won, the keys and the place in the stronghold; the food and the arena retries are not progress.
    flags: {
        dad: dadBeaten,
        'prison-key': 'Prison key',
        'cell-key': 'Cell key 1',
        'cell-key-2': 'Cell key 2',
        eadgar: freedEadgar,
        freed: freedGodric,
        boots,
        general: generals,
        dungeon: all(dungeon, not(generals)),
        north: northSide,
        arena,
    },
    // The weapon for the fights and the Climbing boots' price; the food is left to the supplies step, which takes any mix
    // of fish.
    bankNeeds: [
        { item: 'Coins', count: 12 },
        { item: WEAPON, label: 'a melee weapon' },
    ],
    needsUnless: begun(ID),
    lacks: noCoinsForBoots,
    deadEnds: { 'no-food': starved },
    steps: [
        // One-shot: bank the superheat leftovers (runes, hammer, claws, ore) so slots are free for boots, and take the
        // melee weapon (the fights need it; the pack arrives with the Staff of fire worn) and the way home.
        task(
            'prep',
            bankTask,
            {
                // all the fish in and as many out again as leave the runes, the boots and the weapon their slots
                depositAllExcept: ['Coins', ...HOME, KEPT_WEAPON, CLIMBING_BOOTS],
                withdraw: [...HOME_KIT, { fill: foodOf(10), count: MOST_FISH }],
                kit: [{ item: WEAPON, count: 1 }],
            },
            [did('prep').none, any(weaponLeft, all(notStarted, homeShort))],
            { optionalItems: HOME },
        ),
        wieldBest('wield-weapon', WEAPON),
        // Started again in the hall, where the login left the prayer off: 13 ticks over the journal at a General's side cost 31
        // Hitpoints of 50.
        prayOn('prayer-first', MELEE, [upstairs, prayerPoints.some, any(v => v.journalAge(ID) === undefined, low)]),
        task(
            'journal-read',
            journal,
            { quest: ID },
            [
                on,
                v => journalReadBlocker(v.state) === null,
                not(any(underAttack, trollOnMe, generalOnMe, all(lowThere, not(arena)))),
                wantJournal,
            ],
            { skip: 6 },
        ),
        task('prayer-off', prayer, { off: [MELEE] }, [v => v.floor <= 1, dungeon, did('prayer-off').none]),
        // Dad's fight leaves the prayer on, which would drain the points the Generals' fight needs on the long way round.
        prayOff('prayer-off-dad', [MELEE], [arena, not(dialogOpen), dadBeaten], { skip: 3 }),
        task('missiles-off', prayer, { off: [MISSILES], handOver: true }, [atDoor, missilesOn, not(low), not(frail)], {
            skip: 3,
        }),
        // A Mountain Troll behind the door holds the click's step for 19 ticks, and no other step prays in them: 52 Hitpoints to 33.
        prayOn('melee-door', MELEE, [on, atDoor, frail, not(low), not(freedGodric), prayerPoints.some]),
        // The Troll Generals hit up to 36 and are walked past: nothing sets off near them, or in the Stronghold, under
        // GENERAL_HP_FLOOR.
        eatUp('eat-up', FOOD, GENERAL_HP_FLOOR, GENERAL_HP_FLOOR + 8, [on, stronghold, not(underAttack)]),
        cont('dad-end', { if: [dialogOpen, dadChoice], ch: ['going now'], skip: true }),
        prayOn('melee-pass', MELEE, [runsPast, not(low), prayerPoints.some]),
        defend('troll-defend', [2916, 3632, 8], all(surface, posX.gt(2890), not(all(runsPast, praying(MELEE)))), true),
        // The trolls round the Stronghold door refuse the Enter click while they are on the bot: fight them off first.
        defend('troll-defend-door', [2846, 3688, 10], all(surface, posX.le(2890), posZ.ge(3640)), 6),
        defend('troll-defend-room', [2835, 10091, 6, 2], all(floor(2), noKeyYet), true, true),
        cont('dialog', [dialogOpen, not(dadChoice)], { skip: true }),

        // --- low on prayer or food: out, and back with more ---
        task(
            'teleport-out',
            teleport,
            { spell: 'falador', escape: true },
            [any(lowThere, all(on, bare, amongTrolls)), byTeleport],
            {
                retry: 3,
            },
        ),
        op('leave-hall', 'Exit', 'Leave', [2837, 10090, 1, 2], [low, upstairs], {
            on: [2838, 10089],
            escape: true,
            flick: MELEE,
        }),
        prayOn('prayer-pass', MELEE, [passPrayed]),
        go('out-pass', DOWN, [passPrayed, praying(MELEE)], {
            p: { ...TROLL_WALK, flick: MELEE },
            // with one still on it the engine would stand there for 100 ticks: 8 points and 120 Hitpoints of food
            until: not(any(inLane, inPass, underAttack, trollOnMe)),
        }),
        prayOff('prayer-off-out', [MELEE], [lowThere, surface]),
        () => trollsOut(lowThere, 'out-', OUT_HP),
        // Too few points for all of the ridge, no food, and no Hitpoints to wait for that would do: on with what there is. A death
        // there costs less than a stop, and 7 points left unused cost 42 Hitpoints of 50.
        prayOn('prayer-last', MISSILES, [lastRun, prayerPoints.some]),
        go('out-run', LANE_REST, [lastRun, missilesOn], { p: { ...TROLL_WALK, tolerance: 1, flick: MISSILES } }),
        go('out-run-bare', LANE_REST, lastRun, { p: { ...TROLL_WALK, tolerance: 1 } }),
        fight('dad', 'Dad', [2910, 3614, 10], [on, arena, not(dadBeaten)], {
            p: v => ({ ...fightAs(v), ...PRAY, stopOnDialog: true }),
            // the prayer flick can miss the dialog that ends the fight; Dad's refusal to fight again says the same
            until: any(dadBeaten, hungry, not(prayerPoints.some)),
            skip: 2,
            lone: true,
        }),

        // --- Godric is free: home to his father ---
        talk('dunstan', who('Dunstan', [2919, 3573, 2]), [on, freedGodric, surface, posX.ge(2878), posZ.lt(3600)]),
        ...pathSouth(
            any(
                all(on, freedGodric),
                // the secret path to the foot of the rocks, which are climbed only in the boots; south of it is the way to Tenzing's
                all(on, not(boots), onPath),
                all(low, not(amongTrolls), inBox(2800, 2890, 3550, 3700, 0)),
            ),
        ),
        // Without prayer not past the trolls again (11 and 12 Hitpoints left of 52, no food): out by the arena's west gate, as it came.
        go('home-west', { x: 2857, z: 3613 }, [on, bare, inBox(2870, Infinity, 3596, 3646, 0)], {
            p: { ...TROLL_WALK, tolerance: 1 },
        }),
        op('leave-stronghold', 'Exit', 'Open', [2824, 10051, 2], [on, freedGodric, freedEadgar, prison], {
            on: [2823, 10048],
        }),

        // --- the prison ---
        op(
            'cell-eadgar',
            'Cell Door',
            'Unlock',
            [2833, 10082, 1],
            [prison, 'Cell key 2', not(freedEadgar)],
            cellDoor(10082),
        ),
        task('berry-key', interact, pickpocket('Berry', 2833, 10081), [prison, '!Cell key 2', not(freedEadgar), on], {
            skip: 4,
            lone: true,
        }),
        op(
            'cell-godric',
            'Cell Door',
            'Unlock',
            [2833, 10078, 1],
            [prison, any('Cell key 1', lastDone('guard-key')), not(freedGodric)],
            cellDoor(10078),
        ),
        task(
            'guard-key',
            interact,
            pickpocket('Twig', 2834, 10080),
            [prison, '!Cell key 1', not(lastDone('guard-key')), not(freedGodric)],
            { lone: true },
        ),
        op('stairs-prison', 'Stone Staircase', 'Climb-down', undefined, inBox(2848, Infinity, 10100, 10112, 1), {
            on: [2852, 10107],
        }),
        op('prison-door', 'Prison Door', 'Unlock', undefined, [floor(1), posX.lt(2848), wayDown], {
            on: [2848, 10107],
        }),

        // --- the Generals' hall ---
        // Protect from Melee stops all of a General's hit, and nothing in the hall is safe without it: on from the moment
        // the bot is in there until it is down the stairs.
        prayOn('prayer-hall', MELEE, [dungeon, floor(2), v => v.level('Prayer') >= 43, prayerPoints.some]),
        // With a General still on the bot: a refused start would disengage, which switches the prayer off.
        op('stairs-down', 'Stone Staircase', 'Climb-down', [2841, 10106, 2, 2], [floor(2), wayDown], {
            on: [2843, 10108],
            retry: 6,
            escape: true,
            flick: MELEE,
        }),
        fight(
            'general-defend',
            'Troll General',
            [2831, 10090, 12, 2],
            [floor(2), generalOnMe, noKeyYet, not(dialogOpen)],
            {
                p: fightGeneral,
                until: any(not(generalOnMe), not(noKeyYet), spent),
                skip: true,
            },
        ),
        ...['key-pickup', 'key-pickup-b'].map(name =>
            task(
                name,
                pickup,
                {
                    area: { x: 2831, z: 10090, radius: 14, level: 2 },
                    items: [{ item: 'Prison key', count: 1 }],
                    // the other Generals are on the bot while it takes the key: `prayer-hall` has Protect from Melee on
                    ignoreAttackers: true,
                    leaveAtOnce: true,
                },
                [generals, '!Prison key', not(noKeyYet)],
                { skip: 6 },
            ),
        ),
        // The Generals stand in the hall's west: `prayer-hall` has Protect from Melee on for the walk there (the first
        // Enter click lands at its east end).
        go('to-generals', { x: 2831, z: 10088, level: 2 }, [upstairs, posX.gt(2834), noKeyYet], {
            tol: 3,
            // `flee` starts in a fight's last ticks: refused there, the bot stood 94 ticks under the unflicked prayer, 19 points
            p: { flick: MELEE, flee: true },
        }),
        // A General that is busy or between respawns (100 ticks) is waited for, not a failed plan.
        fight('general', 'Troll General', [2831, 10090, 12, 2], [upstairs, noKeyYet], {
            p: fightGeneral,
            until: any(not(noKeyYet), spent),
            retry: 4,
        }),

        // --- from the arena to the Stronghold's door ---
        item(
            'eat',
            FOOD_ITEM.source,
            'Eat',
            [
                any(v => v.hp.current < 48, all(just('to-door'), food.gt(18))),
                not(just('eat')),
                food.some,
                not(dialogOpen),
                not(underAttack),
            ],
            { skip: true },
        ),
        op('pass-through', 'Cave Exit', 'Exit', [2906, 10034, 1], inBox(2900, 2925, 10010, 10040, 0), {
            on: [2906, 10036],
            escape: true,
            flick: MELEE,
        }),
        op('pass-in', 'Cave Entrance', 'Enter', undefined, [on, passMouth], {
            on: [2903, 3644],
            escape: true,
            flick: MELEE,
        }),
        // Entered from west of the door: from (2846,3688) the client walks round east by (2858,3691) and the step loops.
        op('stronghold-door', 'Stronghold', 'Enter', [2841, 3690, 1], [on, atDoor], {
            on: [2839, 3689],
        }),
        // Six Thrower Trolls line the ridge at z 3696-3702: 29 and 40 HP a crossing, all stopped by the prayer.
        prayOn('missiles-on', MISSILES, [toDoor, prayerPoints.some]),
        go('to-door', { x: 2841, z: 3690 }, [toDoor, missilesOn], { tol: 1, p: { flick: MISSILES } }),
        op('arena-exit', 'Arena Exit', 'Open', [2916, 3627, 1], [on, dadBeaten, arena], { on: [2916, 3629] }),
        go('past-trolls', { x: 2905, z: 3643 }, [runsPast, praying(MELEE), not(passMouth)], {
            p: { ...TROLL_WALK, tolerance: 2, flick: MELEE },
        }),
        go('after-arena', { x: 2905, z: 3643 }, [on, inBox(2896, Infinity, 3629, 3644, 0)], { tol: 2 }),
        // with Dad beaten, too: after a death the way to the Stronghold is through his arena again
        op(
            'arena-gate',
            'Arena Entrance',
            'Open',
            undefined,
            [on, not(freedGodric), inBox(2890, 2896, 3612, 3625, 0)],
            {
                on: [2897, 3618],
            },
        ),
        go(
            'to-arena',
            { x: 2897, z: 3617 },
            [
                on,
                not(freedGodric),
                surface,
                posX.lt(2895),
                any(posZ.ge(3612), all(posZ.is(3611), climbed('rocks-1'))),
                posZ.lt(3660),
            ],
            { tol: 2 },
        ),

        task(
            'other-food',
            bankTask,
            {
                depositAllExcept: [
                    'Coins',
                    ...HOME,
                    ...FOOD,
                    KEPT_WEAPON,
                    CLIMBING_BOOTS,
                    'Prison key',
                    'Cell key 1',
                    'Cell key 2',
                ],
                withdraw: [{ fill: PACKED, count: MOST_FOOD }, ...HOME_KIT],
            },
            any(
                all(notStarted, weakFood, v => foodHp(v) < START_HP),
                wantsFood,
            ),
            { optionalItems: HOME },
        ),
        op('altar-again', /^Altar/, /^Pray/, place('altar:druids-circle').at({ tolerance: 2 }), [
            on,
            not(freedGodric),
            south,
            v => prayerPoints(v) < hallPoints(v),
        ]),

        // --- the secret path; the rocks beyond it need Climbing boots worn, which Tenzing sells in his hut ---
        ...pathNorth(all(on, not(freedGodric)), {
            rocks: all(on, boots),
            stile: all(on, boots, not(starved)),
            toStile: all(on, boots, not(starved)),
            atHut: [
                ...makeRoom('boots-slot', { food: FOOD, slots: () => 1 }, [
                    on,
                    not(boots),
                    atHut,
                    inv('Coins').ge(BOOTS_COST),
                ]),
                ...bootsAtHut(on),
            ],
        }),
        // A death takes the boots, the coins and the fish, and leaves the bot in Lumbridge: once a run, what the climb and
        // the fights need again. The bank may be short of fish by now; the climb goes on with what there is.
        task(
            'refit',
            bankTask,
            {
                depositAllExcept: ['Coins', ...HOME, ...FISH, KEPT_WEAPON, 'Prison key', 'Cell key 1', 'Cell key 2'],
                withdraw: [
                    { item: 'Coins', count: 300, upTo: true },
                    { fill: foodOf(10), count: START_FISH - 1 },
                    ...HOME_KIT,
                ],
            },
            [
                on,
                not(freedGodric),
                not(boots),
                surface,
                any(
                    all(posZ.lt(3500), v => v.timesDone('refit') === 0),
                    // at Tenzing's without his price: nothing leads on from there
                    all(south, inv('Coins').lt(BOOTS_COST), v => (v.bank('Coins') ?? BOOTS_COST) >= BOOTS_COST),
                ),
            ],
            { optionalItems: ['Coins', ...HOME, ...FISH] },
        ),
        toHut(on),

        // --- before the quest ---
        // Food for the fights and the climb: it is eaten on the way, so a resumed run must not fetch it again. A bank
        // short of it ends the run at the plan's `requires`.
        task(
            'supplies',
            bankTask,
            {
                // Whatever else the pack carries goes: with 23 food a full pack leaves no slot for the Climbing boots.
                depositAllExcept: ['Coins', ...HOME, ...FISH, KEPT_WEAPON, CLIMBING_BOOTS],
                withdraw: [{ fill: foodOf(10), count: START_FISH }, ...HOME_KIT],
                kit: [{ item: '^Coins$', count: 12 }],
            },
            [notStarted, not(weakFood), any(food.lt(START_FISH), v => foodHp(v) < START_HP)],
            { optionalItems: HOME },
        ),
        // On the road by the Taverley altar.
        op('altar', /^Altar/, /^Pray/, place('altar:druids-circle').at({ tolerance: 2 }), [
            inBox(2840, 2960, 3360, 3562, 0),
            v => v.level('Prayer') >= 40 && prayerPoints(v) < v.level('Prayer'),
        ]),
        talk('start', who('Denulth', [2896, 3526, 2]), notStarted, {
            ch: ['fight with the trolls', 'anything I can do', 'get Godric back'],
        }),
    ],
});
