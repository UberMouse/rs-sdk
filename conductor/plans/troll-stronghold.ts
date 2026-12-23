// Troll Stronghold (server/content/scripts/quests/quest_troll; id troll, varp troll_quest 0/10/20/30/40/50).
// Start save: lib:troll-stronghold-start (Burthorpe, Death Plateau done). The plan also frees Mad Eadgar (Berry's Cell key 2,
// the cell beside Godric's): Eadgar's Ruse starts from that, and the cave north of the ridge is closed to anyone who has not.
import { against, STRONG } from '@conductor/plans/lib/weapon';
import { fishHealing, fishPattern, foodOf } from '@conductor/lib/food';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { isAttacked } from '@conductor/lib/interrupts';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import {
    did,
    all,
    any,
    type Cond,
    cont,
    dialogOpen,
    fight,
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
    raw,
    said,
    started,
    talk,
    task,
    wieldBest,
    who,
} from '@conductor/plans/lib/quest-steps';
import { fightsBot } from '@conductor/plans/lib/view';
import { boots, bootsAtHut, toHut, climbed, northSide, pathNorth, pathSouth } from '@conductor/plans/lib/troll-path';
import bankTask from '@conductor/tasks/bank';
import eat from '@conductor/tasks/eat';
import interact from '@conductor/tasks/interact';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import prayer from '@conductor/tasks/prayer';
import { CLIMBING_BOOTS } from '@conductor/plans/lib/named';

const ID = 'troll';
/** Dad is the first fight and the hardest. */
const WEAPON = against('troll_champion', { rested: true, where: STRONG });
const FOOD = fishHealing(10);
const FOOD_ITEM = fishPattern(FOOD);
const MELEE = 'Protect from Melee' as const;
const MISSILES = 'Protect from Missiles' as const;
const TROLL = /^Mountain Troll$|^Thrower Troll$/;

// --- what is behind: the quest journal's lines outlive a restart, the dialog and message history does not ---
const written =
    (re: RegExp): Cond =>
    v =>
        v.journalSays(ID, re) === true;
const on = started(ID);
const notStarted: Cond = v => v.quest(ID) === 'none';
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
const noKeyYet = all('!Prison key', not(unlocked), v => !v.state.groundItems.some(g => /^Prison key$/i.test(g.name)));
const wayDown = all(any('Prison key', unlocked), not(all(freedGodric, freedEadgar)));
const food = inv(FOOD_ITEM);
/** Fish the quest is not started without. */
const START_FISH = 20;
/** Fish the pack has slots for beside the coins, the boots, the way home and a weapon not yet in hand. */
const MOST_FISH = 22;
/**
 * One Falador Teleport, for a leg that has to leave the trolls' side before the end (plans/way-out.ts). It takes three slots, so
 * three fish fewer are carried: finished runs ate 0 to 4.
 */
const HOME_RUNES = { 'Law rune': 1, 'Air rune': 3, 'Water rune': 1 };
const HOME = Object.keys(HOME_RUNES);
// `fillTo`: the ones held count
const HOME_KIT = Object.entries(HOME_RUNES).map(([rune, count]) => ({
    item: rune,
    count,
    upTo: true,
    fillTo: { items: [rune], count },
}));
/** A rune of it is missing, and the bank has it or was not seen yet. */
const homeShort: Cond = v =>
    Object.entries(HOME_RUNES).some(([rune, count]) => v.inv(rune) < count && (v.bank(rune) ?? 1) > 0);
// Asked only before the quest: a started run has eaten some and goes on. Right after `supplies` only the pack counts
// (the bank as last seen may still list what was just taken); at any other time the bank counts too, once seen.
const fedToStart: Cond = v => {
    if (!notStarted(v) || food(v) >= START_FISH) return true;
    // one that failed took nothing, and is made again
    if (v.last?.phase === 'supplies' && v.last.status === 'done') return false;
    return v.bank('Coins') === undefined || food(v) + (v.bank(foodOf(10)) ?? 0) >= START_FISH;
};

// --- places ---
const surface = floor(0);
const arena = inBox(2897, 2920, 3596, 3628, 0);
const dungeon = inBox(2800, 2900, 10000, Infinity);
const prison = all(surface, dungeon);
const generals = inBox(2818, 2840, 10065, 10110, 2);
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
const FIGHT = {
    skill: 'Strength',
    allowMaxed: true,
    special: true,
    food: FOOD,
    eatBelow: 0.6,
    maxLevelGap: 30,
} as const;
const PRAY = { prayers: [MELEE], flick: MELEE };
const prayerPoints = (v: PlanView) => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0;
/** Prayer points under which the Mountain Trolls are fought without: the Generals' hall is to have them. */
const HALL_POINTS = 40;
const canPray: Cond = v => v.level('Prayer') >= 43 && prayerPoints(v) >= HALL_POINTS;
/**
 * Not waited out: the next troll would come in the wait, where nothing prays and only the shared guard eats. It is fought
 * by the next run, or left behind by the walk.
 */
const defend = (
    name: string,
    area: [number, number, number, number?],
    where: Cond,
    skip: number | true,
    keepPrayersOn = false,
) =>
    [true, false].map(prayed =>
        fight(
            prayed ? name : `${name}-bare`,
            'Mountain Troll',
            area,
            [where, trollOnMe, not(dialogOpen), prayed ? canPray : not(canPray)],
            {
                p: { ...FIGHT, handOver: true, maxTicks: 600, ...(prayed && { ...PRAY, keepPrayersOn }) },
                until: not(trollOnMe),
                skip,
            },
        ),
    );
// The Generals never stop: a fight with one ends as its key drops and is not waited out (`handOver` needs the `maxTicks`).
const fightGeneral = { ...FIGHT, ...PRAY, keepPrayersOn: true, handOver: true, maxTicks: 600 };

// --- Dad's end-of-fight choice ---
// Open after a restart that lost the fight's history.
const dadMenu = all(arena, dialogOpen, v => v.state.dialog.options.some(o => /going now/i.test(o.text)));
const dadChoice = any(dadWon, all(dadBeaten, arena), dadMenu);

// The journal is read when the plan starts and again after each step that changes what it says.
const wantJournal: Cond = v => {
    const age = v.journalAge(ID);
    // Dad's last words are lost when the dialog shuts on its own or a settle runs after the fight: the journal says it.
    const dadUnsure = arena(v) && v.runs('dad') > 0 && !dadBeaten(v);
    return (
        age === undefined ||
        (age >= 1 && (dadUnsure || just('dad', 'dad-end', 'prison-door', 'cell-godric', 'cell-eadgar')(v)))
    );
};
const missilesOn: Cond = v => prayerActive(v.state, prayerIndex(MISSILES) ?? -1);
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
        '20 fish healing 10 or more (Shark, Swordfish, Lobster, Tuna) to start': fedToStart,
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
        { item: WEAPON, label: 'a melee weapon of Attack 60' },
    ],
    needsUnless: v => v.quest(ID) !== 'none',
    steps: [
        // One-shot: bank the superheat leftovers (runes, hammer, claws, ore) so slots are free for boots, and take the
        // melee weapon (the fights need it; the pack arrives with the Staff of fire worn) and the way home.
        task(
            'prep',
            bankTask,
            {
                // all the fish in and as many out again as leave the runes, the boots and the weapon their slots
                depositAllExcept: ['Coins', ...HOME, WEAPON, CLIMBING_BOOTS],
                withdraw: [...HOME_KIT, { fill: foodOf(10), count: MOST_FISH }],
                kit: [{ item: WEAPON, count: 1 }],
            },
            [did('prep').none, any(v => v.held(WEAPON) === 0, all(notStarted, homeShort))],
            { optionalItems: HOME },
        ),
        wieldBest('wield-weapon', WEAPON),
        task(
            'journal-read',
            journal,
            { quest: ID },
            [on, v => journalReadBlocker(v.state) === null, not(any(underAttack, trollOnMe, generalOnMe)), wantJournal],
            { skip: 6 },
        ),
        task('prayer-off', prayer, { off: [MELEE] }, [v => v.floor <= 1, dungeon, did('prayer-off').none]),
        // Dad's fight leaves the prayer on, which would drain the points the Generals' fight needs on the long way round.
        task(
            'prayer-off-dad',
            prayer,
            { off: [MELEE] },
            [arena, not(dialogOpen), dadBeaten, v => prayerActive(v.state, prayerIndex(MELEE) ?? -1)],
            { skip: 3 },
        ),
        task(
            'missiles-off',
            prayer,
            { off: [MISSILES], handOver: true },
            [inBox(2830, 2852, 3650, 3700, 0), missilesOn],
            { skip: 3 },
        ),
        // The Troll Generals hit up to 36 and are walked past: nothing sets off near them, or in the Stronghold, under
        // GENERAL_HP_FLOOR.
        raw(
            phase(
                eat,
                v => ({ food: FOOD.find(f => v.inv(f) > 0)!, to: Math.min(1, (GENERAL_HP_FLOOR + 8) / v.hp.max) }),
                {
                    name: 'eat-up',
                    when: v =>
                        v.quest(ID) === 'started' &&
                        stronghold(v) &&
                        !underAttack(v) &&
                        v.hp.current < Math.min(GENERAL_HP_FLOOR, v.hp.max) &&
                        food(v) > 0,
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        ),
        cont('dad-end', { if: [dialogOpen, dadChoice], ch: ['going now'], skip: true }),
        ...defend('troll-defend', [2916, 3632, 8], all(surface, posX.gt(2890)), true),
        // The trolls round the Stronghold door refuse the Enter click while they are on the bot: fight them off first.
        ...defend('troll-defend-door', [2846, 3688, 10], all(surface, posX.le(2890), posZ.ge(3640)), 6),
        ...defend('troll-defend-room', [2835, 10091, 6, 2], all(floor(2), noKeyYet), true, true),
        cont('dialog', [dialogOpen, not(dadChoice)], { skip: true }),
        fight('dad', 'Dad', [2910, 3614, 10], [on, arena, not(dadBeaten)], {
            p: { ...FIGHT, ...PRAY, stopOnDialog: true },
            // the prayer flick can miss the dialog that ends the fight; Dad's refusal to fight again says the same
            until: dadBeaten,
            skip: 2,
            lone: true,
        }),

        // --- Godric is free: home to his father ---
        talk('dunstan', who('Dunstan', [2919, 3573, 2]), [on, freedGodric, surface, posX.ge(2878), posZ.lt(3600)]),
        ...pathSouth(all(on, freedGodric)),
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
        task('prayer-hall', prayer, { on: [MELEE], handOver: true }, [
            dungeon,
            floor(2),
            v => !prayerActive(v.state, prayerIndex(MELEE) ?? -1),
            v => v.level('Prayer') >= 43 && prayerPoints(v) > 0,
        ]),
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
                until: any(not(generalOnMe), not(noKeyYet)),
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
        go('to-generals', { x: 2831, z: 10088, level: 2 }, [generals, posX.gt(2834), noKeyYet], { tol: 3 }),
        // A General that is busy or between respawns (100 ticks) is waited for, not a failed plan.
        fight('general', 'Troll General', [2831, 10090, 12, 2], [generals, noKeyYet], {
            p: fightGeneral,
            until: not(noKeyYet),
            retry: 4,
        }),

        // --- from the arena to the Stronghold's door ---
        item(
            'eat',
            FOOD_ITEM.source,
            'Eat',
            [
                any(v => v.hp.current < 48, all(just('to-door', 'to-door-bare'), food.gt(18))),
                not(just('eat')),
                food.some,
                not(dialogOpen),
            ],
            { skip: true },
        ),
        op('pass-through', 'Cave Exit', 'Exit', [2906, 10034, 1], inBox(2900, 2925, 10010, 10040, 0), {
            on: [2906, 10036],
        }),
        op('pass-in', 'Cave Entrance', 'Enter', undefined, [on, passMouth], { on: [2903, 3644] }),
        // Entered from west of the door: from (2846,3688) the client walks round east by (2858,3691) and the step loops.
        op('stronghold-door', 'Stronghold', 'Enter', [2841, 3690, 1], [on, inBox(2830, 2852, 3650, 3700, 0)], {
            on: [2839, 3689],
        }),
        // Six Thrower Trolls line the ridge at z 3696-3702: 29 and 40 HP a crossing, all stopped by the prayer.
        task(
            'missiles-on',
            prayer,
            { on: [MISSILES], handOver: true },
            [toDoor, not(missilesOn), v => v.level('Prayer') >= 40 && prayerPoints(v) > 0],
            { skip: 3 },
        ),
        go('to-door', { x: 2841, z: 3690 }, [toDoor, missilesOn], { tol: 1, p: { flick: MISSILES } }),
        // no points left to pray with
        go('to-door-bare', { x: 2841, z: 3690 }, toDoor, { tol: 1 }),
        op('arena-exit', 'Arena Exit', 'Open', [2916, 3627, 1], [on, dadBeaten, arena], { on: [2916, 3629] }),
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

        // --- the secret path; the rocks beyond it need Climbing boots worn, which Tenzing sells in his hut ---
        ...pathNorth(all(on, not(freedGodric)), {
            rocks: all(on, boots),
            stile: on,
            toStile: all(on, boots),
            atHut: bootsAtHut(on),
        }),
        // A death takes the boots, the coins and the fish, and leaves the bot in Lumbridge: once a run, what the climb and
        // the fights need again. The bank may be short of fish by now; the climb goes on with what there is.
        task(
            'refit',
            bankTask,
            {
                depositAllExcept: ['Coins', ...HOME, ...FOOD, WEAPON, 'Prison key', 'Cell key 1', 'Cell key 2'],
                withdraw: [
                    { item: 'Coins', count: 300, upTo: true },
                    { fill: foodOf(10), count: START_FISH - 1 },
                    ...HOME_KIT,
                ],
            },
            [on, not(freedGodric), not(boots), surface, posZ.lt(3500), v => v.timesDone('refit') === 0],
            { optionalItems: ['Coins', ...HOME, ...FOOD] },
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
                depositAllExcept: ['Coins', ...HOME, ...FOOD, WEAPON, CLIMBING_BOOTS],
                withdraw: [{ fill: foodOf(10), count: START_FISH }, ...HOME_KIT],
                kit: [{ item: '^Coins$', count: 12 }],
            },
            [notStarted, food.lt(START_FISH)],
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
