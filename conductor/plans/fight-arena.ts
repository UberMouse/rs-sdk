// Fight Arena (quest id arena; wiki/quests/fight-arena.md; script server/content/scripts/quests/quest_arena): Lady Servil
// (2566,3199) -> Khazard armour from the chest (2613,3189) -> wear it, talk to the drunk guard (~2615,3141) -> Khali brew
// from the Khazard barman (2566,3140) -> brew to the guard for the cell keys -> keys on Jeremy's cell door (2617,3167)
// -> the arena: Khazard Ogre, then General Khazard sends you to the cells (Hengrad's talk) -> Khazard Scorpion ->
// Bouncer -> General Khazard himself -> out by the arena door -> Lady Servil.
// The quest tab shows none/started/done only, so the stage rides on items (armour, brew, keys), position, the dialog
// history and, after a restart, the quest journal. Start: lib:fight-arena-start.
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    fight,
    finished,
    go,
    type If,
    inBox,
    inCombat,
    inv,
    item,
    just,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    readJournal,
    saidPage as seen,
    search,
    stage,
    started,
    talk,
    task,
    use,
    who,
    written,
} from '@conductor/plans/lib/quest-steps';
import interact from '@conductor/tasks/interact';
import prayer from '@conductor/tasks/prayer';
import thieving from '@conductor/tasks/thieving';
import wait from '@conductor/tasks/wait';
import { fightsBot, px, pz } from '@conductor/plans/lib/view';
import { exact } from '@conductor/lib/intents';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';

const ID = 'arena';

/** The arena floor's east edge; the cages with the three beasts in them, always in view, are beyond it. */
const RING_EAST = 2606;
/** An NPC of `name` in sight, no further east than `east`. */
const near =
    (name: string, east = Infinity): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => n.name === name && n.distance <= 14 && n.x <= east);
const chestOpt =
    (o: string): Cond =>
    v =>
        v.state.nearbyLocs.some(l => l.name === 'Chest' && l.x === 2613 && l.z === 3189 && l.options.includes(o));
const worn = (v: PlanView, name: string) => v.state.equipment.some(i => i.name === name);

const armourWorn: Cond = v => worn(v, 'Khazard armour') && worn(v, 'Khazard helmet');
const praying =
    (index: number): Cond =>
    v =>
        v.state.prayers.activePrayers[index] === true;
const strengthOn = praying(10);
const protectOn = praying(14);
const lowPrayer: Cond = v => v.state.prayers.prayerPoints < 20;
const brew = inv('Khali brew');
const keys = inv('Khazard cell keys');
// The arena floor (quest_arena.constant arena_lower/upper_coord), and the cells under the guard house.
const inArena = inBox(2581, 2607, 3152, 3171);
const inJail = inBox(2584, 2606, 3138, 3145);

// The cell block's west door (2585,3141) is a scripted one: the walk cannot open it, an Open does (guard 1 outside lets
// a Khazard-armoured player in) and the script walks the player through. Inside is east of it, south of the arena.
const inBlock = (v: PlanView) => px(v) >= 2585 && pz(v) >= 3141 && pz(v) <= 3150;
const says = (re: RegExp) => written(ID, re);
const sawDrunk = any(seen(/decent drink/i), says(/really likes Khali Brew/));
const ogreDown = any(seen(/saved my life|well done, well done/i), says(/I had to fight a large Ogre/));
const lockedUp = says(/General Khazard had me locked up/);
// The scene he speaks in is over once the plan is begun again: nothing more to wait for
const guardSpoke = any(seen(/taken a liking to you/i), lockedUp);
const jailed = any(seen(/liking to you|take him to the cells/i), lockedUp);
const scorpionDown = any(
    seen(/tougher challenge|your puppy|Bring on Bouncer/i),
    says(/After I'd defeated the Scorpion|defeated a giant Scorpion/),
    // the General, killed by another player, says nothing after the Scorpion: the Bouncer on the bot does
    all(inCombat, v => fightsBot(v, /^Bouncer$/, 2)),
);
const mourned = seen(/only friend|Nooooo|pleasure of killing you|They may go/i);
const bouncerDown = any(mourned, says(/a giant Scorpion and a monstrous dog/));
/** Lady Servil refused: the General has not let the Servils go, whatever pages were seen. */
const sentBack = seen(/go back and help/i);
/**
 * The General has let the Servils go, which the quest counts at the end of his last page: a flick's click can cut the
 * Bouncer's death scene anywhere before it.
 */
const freed = any(
    says(/but I ran away/),
    seen(/interest is in me now/i),
    all(seen(/pleasure of killing you/i), not(sentBack)),
);
/** The Bouncer is dead and the Servils are not free: Jeremy calls the General again. */
const generalDue = all(bouncerDown, not(freed));
/** Begun again under attack, which the journal cannot be opened under: who is there tells the stage. */
const midFight = all(inArena, inCombat, v => v.journalAge(ID) === undefined, not(ogreDown), not(jailed));
/**
 * The beast is the one out. Begun again, the stage is from the journal or from who attacks, so one still in its cage
 * must not count; in one go the story says which comes next, and its fight may wait at the cage for it, once: another
 * player's goes back into its cage when they leave, and stays there until Jeremy is talked to again.
 */
const out =
    (name: string, fought: string): Cond =>
    v =>
        near(name, v.journalAge(ID) !== undefined || midFight(v) || v.runs(fought) > 0 ? RING_EAST : Infinity)(v);
const ogreOut = out('Khazard Ogre', 'ogre');
const scorpionOut = out('Khazard Scorpion', 'scorpion');
const bouncerOut = out('Bouncer', 'bouncer');
const beastNear = any(near('Khazard Ogre', RING_EAST), near('Khazard Scorpion', RING_EAST), near('Bouncer', RING_EAST));

// Every beast hits in melee only, the Bouncer up to 13: the flick costs no points
const PROTECT = 'Protect from Melee';
/** An interact that goes on under attack. */
const RUN = { escape: true, handOver: true } as const;

// ---- after a death: Lumbridge, with the quest's stage and hardly an item ----
const stoleKeys = says(/able to steal his keys/);
/** Jeremy was let out: his cell is empty, and the arena's inner door lets a player in Khazard armour through. */
const wentIn = all(says(/We went to the arena to save him/), not(lockedUp));
const outside = all(not(inArena), not(inJail));
/** The guard at the west door takes a player the General has locked up straight to the arena, whatever they wear. */
const backToRing = all(begun(ID), lockedUp, not(freed), outside);
const atWestDoor = inBox(2578, 2584, 3137, 3145);
const throughBlock = all(wentIn, outside, armourWorn, inBlock);
const farEast = all(begun(ID), not(finished(ID)), posX.ge(2816), posZ.lt(6400));
/** The Khali brew's 5 coins, when it is still to buy. */
const needsBrew = all(not(stoleKeys), keys.none, brew.none);
const beast = (name: string, target: string, when: If) =>
    fight(name, target, [2595, 3161, 20], when, {
        p: {
            skill: 'Strength',
            allowMaxed: true,
            food: exact(['Swordfish', 'Cake', 'Bread', 'Shrimps'], 'what the opening has in the pack'),
            eatBelow: 0.5,
            // Bare hands take 430 ticks over the Bouncer
            fightTicks: 600,
            // no food is owned, and the prayer takes every hit
            foodless: true,
            prayers: [PROTECT, 'Ultimate Strength'],
            flick: PROTECT,
            // General Khazard strikes for 13 in the ticks after a beast falls, before the dialog takes over
            keepPrayersOn: true,
            maxLevelGap: 100,
            stopOnDialog: true,
        },
        skip: 8,
    });

const servil = who('Lady Servil', [2566, 3199, 3]);
/** The drunk guard is arena_guard2 (254); an arena_guard4 of the same name wanders into his range. */
const guard = who('Khazard Guard', [2615, 3141, 4], { npcId: 254 });
const CHEST = [2613, 3189] as const;
const AT_CHEST = [2613, 3190] as const;

export default questSteps(ID, {
    name: 'fight-arena',
    description:
        'Fight Arena: armour from the chest, Khali brew for the drunk guard, Jeremy, then the ogre, scorpion, Bouncer and General Khazard.',
    fails: { skip: 6 },
    // the cells: guard, prayers, Hengrad, walk out, all in one place
    maxIdlePhases: 8,
    // The quest tab and the story markers (the fights fall in order); eating and walking cycles do not count.
    flags: {
        armour: armourWorn,
        drunk: sawDrunk,
        keys: keys.some,
        ogre: ogreDown,
        jailed,
        scorpion: scorpionDown,
        bouncer: bouncerDown,
    },
    steps: [
        cont('dismiss', v => v.state.dialog?.isOpen === true, { skip: true, handOver: true }),
        // On before the cell door: the cutscene behind it takes no clicks, and what it frees may strike first
        task(
            'protect-on',
            prayer,
            { on: [PROTECT], handOver: true },
            [not(protectOn), not(inJail), any(inArena, all(keys.some, not(bouncerDown)))],
            { skip: 4 },
        ),
        // After the prayer: the arena is no place to read in without it
        readJournal(ID, 'start'),
        // --- the end ---
        task(
            'protect-off',
            prayer,
            { off: [PROTECT, 'Ultimate Strength'] },
            [any(protectOn, strengthOn), bouncerDown, not(inArena)],
            { skip: 2 },
        ),
        // refused by Lady Servil: in again by the cell block's door, which takes the player straight to the arena
        open('back-in', 'Door', [2584, 3141], [just('finish'), sentBack, not(inArena)], { retry: 3, on: [2585, 3141] }),
        talk('finish', servil, [started(ID), bouncerDown, not(inArena)]),
        // --- the way back after a death ---
        stage(
            farEast,
            task(
                'again-coins',
                thieving,
                { npc: 'Man', area: { x: 3222, z: 3218, radius: 10 }, food: TUTORIAL_FOOD },
                [needsBrew, inv('Coins').lt(5), posX.gt(3104)],
                { until: inv('Coins').ge(8) },
            ),
            // Draynor's jail guards and the wolves of White Wolf Mountain kill 10 Hitpoints
            task('again-road-on', prayer, { on: [PROTECT], handOver: true }, not(protectOn), { skip: 3 }),
            go('again-road', { x: 2809, z: 3441, level: 0 }, undefined, { p: { flee: true, flick: PROTECT } }),
        ),
        task(
            'again-ring-on',
            prayer,
            { on: [PROTECT], handOver: true },
            [not(protectOn), any(all(backToRing, atWestDoor), throughBlock)],
            { skip: 3 },
        ),
        stage(
            backToRing,
            go('again-door', { x: 2582, z: 3141, level: 0 }, not(atWestDoor), { tol: 1 }),
            open('again-in', 'Door', [2584, 3141], undefined, { retry: 3, on: [2585, 3141] }),
        ),
        open('again-ring', 'Door', [2607, 3151], throughBlock, { retry: 3, on: [2606, 3152] }),
        task(
            'again-road-off',
            prayer,
            { off: [PROTECT] },
            [begun(ID), protectOn, outside, keys.none, not(throughBlock), not(all(backToRing, atWestDoor))],
            { skip: 3 },
        ),
        // The General turns on the player once the Bouncer is dead, and comes back when killed: the quest is at its last
        // stage by then, so out by the arena door, which opens under attack.
        task(
            'arena-exit',
            interact,
            {
                target: 'loc',
                name: '^Door$',
                option: '^Open$',
                at: { x: 2604, z: 3153, tolerance: 2 },
                tile: { x: 2606, z: 3152 },
                escape: true,
                flick: PROTECT,
                handOver: true,
            },
            [inArena, any(all(bouncerDown, not(generalDue)), all(midFight, near('General Khazard'), not(beastNear)))],
            { retry: 3 },
        ),
        beast('bouncer', 'Bouncer', [inArena, any(scorpionDown, midFight), not(bouncerDown), bouncerOut]),
        beast('scorpion', 'Khazard Scorpion', [inArena, any(jailed, midFight), not(scorpionDown), scorpionOut]),
        stage(
            [jailed, not(scorpionDown)],
            // The guard has one more line after the walk in: a talk to Hengrad before it is cut off by it
            task('cell-in', wait, { ticks: 20 }, [inJail, not(guardSpoke)], { until: dialogOpen, retry: 3 }),
            task(
                'cell-prayers',
                prayer,
                { off: [PROTECT, 'Ultimate Strength'] },
                [inJail, any(protectOn, strengthOn)],
                {
                    skip: 2,
                },
            ),
            talk('hengrad', who('Hengrad', [2598, 3142, 2]), [inJail, not(just('hengrad'))], { until: not(inJail) }),
            // Hengrad's talk ends before the guard has walked the player to the arena (a forced move of about 10 ticks)
            task('cell-settle', wait, { ticks: 40 }, [not(inArena), just('hengrad')], { until: inArena, skip: 4 }),
        ),
        // The cutscene that frees the next beast runs when Jeremy (in the arena) is talked to, in every stage up to the Bouncer
        // an interact, not a talk: the General may be on the bot by then
        task('nudge', interact, { target: 'npc', name: '^Jeremy Servil$', option: '^Talk-to$', ...RUN }, [
            inArena,
            any(not(bouncerDown), generalDue),
            not(just('nudge')),
            any(
                all(not(ogreDown), not(ogreOut)),
                // a flick's click closed the ogre's last dialog before the General came into it
                all(ogreDown, not(jailed)),
                all(jailed, not(scorpionDown), not(scorpionOut)),
                all(scorpionDown, not(bouncerOut)),
                generalDue,
            ),
        ]),
        beast('ogre', 'Khazard Ogre', [inArena, ogreOut, not(ogreDown)]),
        // a beast on its way out of its cage, or the General's pages on their way
        task('release-wait', wait, { ticks: 10, inFight: true }, [inArena, any(not(bouncerDown), generalDue)]),
        // --- Jeremy ---
        use(
            'free-jeremy',
            /Khazard cell keys/,
            'Prison Door',
            [2615, 3167, 2],
            [keys.some, not(inArena), not(inJail), not(ogreDown)],
            {
                retry: 3,
                on: [2617, 3167],
                // gone for 100 ticks once another player has let him out
                lone: true,
            },
        ),
        // --- the keys ---
        stage(
            [started(ID), keys.none],
            open(
                'block-door',
                'Door',
                [2584, 3141],
                [armourWorn, not(inBlock), not(inArena), any(brew.some, not(sawDrunk), stoleKeys)],
                {
                    retry: 3,
                    on: [2585, 3141],
                },
            ),
            talk('give-brew', guard, [armourWorn, brew.some]),
            // Yanille's Man, 49 ticks away: the barman sells nothing to fewer than 5 coins and says no more about it
            task(
                'brew-coins',
                thieving,
                { npc: 'Man', area: { x: 2596, z: 3105, radius: 11 }, food: TUTORIAL_FOOD },
                [sawDrunk, needsBrew, inv('Coins').lt(5)],
                { until: inv('Coins').ge(5) },
            ),
            talk('buy-brew', who('Khazard barman', [2566, 3140, 3]), [sawDrunk, brew.none, not(stoleKeys)], {
                ch: ['Khali brew'],
            }),
            // he has a spare set of the keys a death took
            talk('drunk-guard', guard, [armourWorn, any(all(not(sawDrunk), brew.none), all(stoleKeys, not(wentIn)))]),
        ),
        // --- the armour ---
        item('wear-armour', 'Khazard armour', 'Wear', 'Khazard armour', { retry: 3 }),
        item('wear-helmet', 'Khazard helmet', 'Wear', 'Khazard helmet', { retry: 3 }),
        stage(
            [started(ID), not(armourWorn), inv('Khazard armour').none],
            // the chest's loc swap reaches the view a few ticks after the Open message: a Search that finds only "Open" is
            // retried (a phase skipped by onFail comes back after the next one)
            ...['chest-search', 'chest-search2', 'chest-search3'].map((name, i, names) =>
                search(
                    name,
                    'Chest',
                    AT_CHEST,
                    i === 0 ? any(chestOpt('Search'), just('chest-open')) : just(names[i - 1]!),
                    {
                        on: CHEST,
                        skip: 4,
                    },
                ),
            ),
            op('chest-open', 'Chest', 'Open', AT_CHEST, [not(chestOpt('Search')), not(just('chest-open'))], {
                skip: 4,
                expect: 'open the chest',
                on: CHEST,
            }),
        ),
        // The fights need a few points for the flick: the altar on the way (2606,3208)
        op('altar', 'Altar', '^Pray', [2606, 3208], [not(begun(ID)), lowPrayer], { skip: 2 }),
        talk('start', servil, not(begun(ID)), { ch: ['Can I help you'] }),
    ],
});
