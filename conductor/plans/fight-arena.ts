// Fight Arena (quest id arena; wiki/quests/fight-arena.md; script server/content/scripts/quests/quest_arena): Lady Servil
// (2566,3199) -> Khazard armour from the chest (2613,3189) -> wear it, talk to the drunk guard (~2615,3141) -> Khali brew
// from the Khazard barman (2566,3140) -> brew to the guard for the cell keys -> keys on Jeremy's cell door (2617,3167)
// -> the arena: Khazard Ogre, then General Khazard sends you to the cells (Hengrad's talk) -> Khazard Scorpion ->
// Bouncer -> General Khazard himself -> out by the arena door -> Lady Servil.
// The quest tab shows none/started/done only, so the stage rides on items (armour, brew, keys), position and the dialog
// history. Start: lib:fight-arena-start.
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    fight,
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
    questSteps,
    saidPage as seen,
    search,
    stage,
    started,
    talk,
    use,
    who,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';

const ID = 'arena';

const near =
    (name: string, d = 14): Cond =>
    v =>
        v.state.nearbyNpcs.some(n => n.name === name && n.distance <= d);
const chestOpt =
    (o: string): Cond =>
    v =>
        v.state.nearbyLocs.some(l => l.name === 'Chest' && l.x === 2613 && l.z === 3189 && l.options.includes(o));
const worn = (v: PlanView, name: string) => v.state.equipment.some(i => i.name === name);

const armourWorn: Cond = v => worn(v, 'Khazard armour') && worn(v, 'Khazard helmet');
const brew = inv('Khali brew');
const keys = inv('Khazard cell keys');
// The arena floor (quest_arena.constant arena_lower/upper_coord), and the cells under the guard house.
const inArena = inBox(2581, 2607, 3152, 3171);
const inJail = inBox(2584, 2606, 3138, 3145);

// The cell block's west door (2585,3141) is a scripted one: the walk cannot open it, an Open does (guard 1 outside lets
// a Khazard-armoured player in) and the script walks the player through. Inside is east of it, south of the arena.
const inBlock = (v: PlanView) => px(v) >= 2585 && pz(v) >= 3141 && pz(v) <= 3150;
const sawDrunk = seen(/decent drink/i);
const ogreDown = seen(/saved my life|well done, well done/i);
const jailed = seen(/liking to you|take him to the cells/i);
const scorpionDown = seen(/tougher challenge|your puppy|Bring on Bouncer/i);
const bouncerDown = seen(/only friend|Nooooo/i);

/** The General turned on the bot, from across the arena too: his target is all that shows before his first hit. */
const generalOnMe: Cond = v => v.state.nearbyNpcs.some(n => n.name === 'General Khazard' && n.inCombat);

// Protect from Melee lasts about 6 ticks a point: only the Bouncer and the General need it
const PROTECT = ['Protect from Melee'];
const beast = (name: string, target: string, when: If, prayers: string[] = []) =>
    fight(name, target, [2595, 3161, 20], when, {
        p: {
            skill: 'Strength',
            allowMaxed: true,
            food: ['Swordfish'],
            eatBelow: 0.5,
            prayers,
            maxLevelGap: 100,
            stopOnDialog: true,
        },
        skip: 8,
    });

const servil = who('Lady Servil', [2566, 3199, 3]);
const guard = who('Khazard Guard', [2615, 3141, 4]);
const CHEST = [2613, 3189] as const;
const AT_CHEST = [2613, 3190] as const;

export default questSteps(ID, {
    name: 'fight-arena',
    description:
        'Fight Arena: armour from the chest, Khali brew for the drunk guard, Jeremy, then the ogre, scorpion, Bouncer and General Khazard.',
    fails: { skip: 6 },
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
        cont('dismiss', v => v.state.dialog?.isOpen === true, { skip: true }),
        // --- the end ---
        talk('finish', servil, [started(ID), bouncerDown, not(inArena)]),
        // The General turns on the player once the Bouncer is dead (the quest is then at its last stage); the door out
        // of the arena cannot be used under attack.
        stage(
            [bouncerDown, inArena],
            beast('khazard', 'General Khazard', any(inCombat, generalOnMe)),
            open('arena-exit', 'Door', [2604, 3153], not(just('arena-exit')), { max: 4, on: [2606, 3152] }),
        ),
        beast('bouncer', 'Bouncer', [inArena, scorpionDown, not(bouncerDown), near('Bouncer')], PROTECT),
        beast('scorpion', 'Khazard Scorpion', [inArena, jailed, not(scorpionDown), near('Khazard Scorpion')]),
        stage(
            [jailed, not(scorpionDown)],
            talk('hengrad', who('Hengrad', [2598, 3142, 2]), [inJail, not(just('hengrad'))], { until: not(inJail) }),
            // Hengrad's talk ends before the guard has walked the player to the arena (a forced move of about 10 ticks)
            go('cell-settle', { x: 2603, z: 3155, level: 0 }, [not(inArena), just('hengrad', 'cell-settle')], {
                skip: 4,
                tol: 1,
            }),
        ),
        // The cutscene that frees the next beast runs when Jeremy (in the arena) is talked to, in every stage up to the Bouncer
        talk('nudge', who('Jeremy Servil', [2602, 3154, 2]), [
            inArena,
            not(bouncerDown),
            not(just('nudge')),
            any(
                all(not(ogreDown), not(near('Khazard Ogre'))),
                all(jailed, not(scorpionDown), not(near('Khazard Scorpion'))),
                all(scorpionDown, not(near('Bouncer'))),
            ),
        ]),
        beast('ogre', 'Khazard Ogre', [inArena, near('Khazard Ogre'), not(ogreDown)]),
        // --- Jeremy ---
        use(
            'free-jeremy',
            /Khazard cell keys/,
            'Prison Door',
            [2615, 3167, 2],
            [keys.some, not(inArena), not(inJail), not(ogreDown)],
            {
                max: 4,
                on: [2617, 3167],
            },
        ),
        // --- the keys ---
        stage(
            [started(ID), keys.none],
            open(
                'block-door',
                'Door',
                [2584, 3141],
                [armourWorn, not(inBlock), not(inArena), any(brew.some, not(sawDrunk))],
                {
                    max: 4,
                    on: [2585, 3141],
                },
            ),
            talk('give-brew', guard, [armourWorn, brew.some]),
            talk('buy-brew', who('Khazard barman', [2566, 3140, 3]), [sawDrunk, brew.none], { ch: ['Khali brew'] }),
            talk('drunk-guard', guard, [armourWorn, not(sawDrunk), brew.none]),
        ),
        // --- the armour ---
        item('wear-armour', 'Khazard armour', 'Wear', 'Khazard armour', { max: 3 }),
        item('wear-helmet', 'Khazard helmet', 'Wear', 'Khazard helmet', { max: 3 }),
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
        talk('start', servil, not(begun(ID)), { ch: ['Can I help you'] }),
    ],
});
