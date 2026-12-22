// Eadgar's Ruse (server/content/scripts/quests/quest_eadgar; id eadgar, varp eadgar_quest 10..100, 110 done).
// Start: Death Plateau and Troll Stronghold done with Mad Eadgar freed (the troll-stronghold plan frees him), Herblore 31.
// Iron Man safe: the pineapple, vodka and vial are bought, the grain picked, the chickens and the Ranarr herb dropped by
// kills, the logs, pestle and food banked.
// The story, read from the quest journal (the quest tab shows only red, yellow, green), in order: Sanfew; Burntmeat in the
// Stronghold kitchen (level 1) and Eadgar in his cave (level 2 under the plateau) send the player to each other; the Drunk
// parrot (Ardougne zoo: Parroty Pete's talk, pineapple chunks + vodka at the aviary hatch) hidden under the prison Rack;
// logs, 5 raw chickens, 10 grain and Tegid's Dirty robe (Taverley, only once Eadgar has asked); the Troll potion (thistle
// dried on a fire, ground, mixed into the Ranarr unfinished potion); the parrot back from the Rack, which Eadgar makes the
// Fake man; Burntmeat's Burnt meat; the Storeroom key from the kitchen drawers; the Storeroom door and a Goutweed Crate (a
// guard knocks the player out to (2865,10088)); Sanfew takes the goutweed.
// Routes: Burthorpe hut, stile and secret path to the rocks (2857,3612) (the walker's own way crosses the Thrower Trolls'
// line at z 3600), the Secret Door (2827,3647) into the prison, or the pass cave and the ridge to the cave entrance
// (2892,3672) with Protect from Missiles on.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { QUEST_TAB_REQUIRED } from '@conductor/lib/quests';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import firemaking from '@conductor/tasks/firemaking';
import herblore from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pick from '@conductor/tasks/pick';
import prayer from '@conductor/tasks/prayer';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import shop from '@conductor/tasks/shop';
import talk from '@conductor/tasks/talk';
import travel from '@conductor/tasks/travel';
import { inCombat } from '@conductor/plans/lib/view';
import { journalReadBlocker } from '@conductor/lib/journal-memory';

const ID = 'eadgar';
const px = (v: PlanView) => v.state.player?.worldX ?? 0;
const pz = (v: PlanView) => v.state.player?.worldZ ?? 0;
const lvl = (v: PlanView) => v.state.player?.level ?? 0;
const prayerPoints = (v: PlanView) => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0;
const FOOD = ['Swordfish', 'Tuna'];
const foodHeld = (v: PlanView) => v.inv(/^(Swordfish|Tuna)$/);

// --- the story stage, from the journal as last read (0 before the quest, 110 done) ---
const says = (v: PlanView, re: RegExp) => v.journalSays(ID, re) === true;
const STAGE_MARKS: [number, RegExp][] = [
    [100, /unlocked the storeroom|sneak in and get some goutweed/],
    [90, /Troll Cook told me the key to the storeroom/],
    [87, /got Eadgar's fake man/],
    [86, /fetched the parrot back/],
    [85, /made the Troll potion and gave it to Mad Eadgar/],
    [80, /gave Eadgar everything he needed/],
    [70, /fake human to give the Troll Cook/],
    [60, /hid the parrot under the rack/],
    [50, /got the parrot Eadgar wanted/],
    [30, /Mad Eadgar has a plan/],
    [20, /tasty human/],
];
const stage = (v: PlanView): number => {
    if (v.questDone(ID)) return 110;
    if (v.quest(ID) === 'none') return 0;
    return STAGE_MARKS.find(([, re]) => says(v, re))?.[0] ?? 10;
};

// --- held items ---
const n = (v: PlanView, name: string) => v.inv(name);
const parrotDone = (v: PlanView) => n(v, 'Drunk parrot') > 0 || stage(v) >= 50;
const driedDone = (v: PlanView) =>
    n(v, 'Dried thistle') + n(v, 'Ground thistle') + n(v, 'Troll potion') > 0 || stage(v) >= 85;
const groundDone = (v: PlanView) => n(v, 'Ground thistle') + n(v, 'Troll potion') > 0 || stage(v) >= 85;
const potionDone = (v: PlanView) => n(v, 'Troll potion') > 0 || stage(v) >= 85;
const unfDone = (v: PlanView) => n(v, 'Unfinished potion') > 0 || potionDone(v);

// --- the steps in time order; the next one is the first not passed ---
const STEPS = [
    'supplies',
    'altar',
    'funch',
    'chunks',
    'pete',
    'alco',
    'catch',
    'vial',
    'druids',
    'identify',
    'unf',
    // last of the errands: ten grain and five chickens fill most of the pack
    'wheat',
    'chickens',
    'sanfew-start',
    'burntmeat-1',
    'eadgar-1',
    'eadgar-2',
    'hide-parrot',
    'eadgar-3',
    'thistle',
    'burn',
    'dry',
    'grind',
    'tegid',
    'eadgar-4',
    'mix',
    'eadgar-5',
    'rack-parrot',
    'eadgar-6',
    'burntmeat-2',
    'drawers-open',
    'drawers-search',
    'storeroom-door',
    'crate',
    'sanfew-end',
] as const;
type Step = (typeof STEPS)[number];

// Evidence a step is behind; a quest step is passed by the story stage, an errand by what it gets.
const PASSED: Record<Step, (v: PlanView) => boolean> = {
    supplies: v =>
        stage(v) >= 60 ||
        (n(v, 'Pestle and mortar') > 0 && n(v, 'Tinderbox') > 0 && v.inv(/logs$/i) >= 2 && foodHeld(v) >= 3) ||
        groundDone(v),
    altar: v => stage(v) >= 100 || prayerPoints(v) >= 30,
    funch: v => parrotDone(v) || n(v, 'Pineapple chunks') + n(v, 'Alco-chunks') + n(v, 'Pineapple') > 0,
    chunks: v => parrotDone(v) || n(v, 'Pineapple chunks') + n(v, 'Alco-chunks') > 0,
    pete: v => parrotDone(v) || n(v, 'Alco-chunks') > 0 || (v.runs('pete') > 0 && v.runs('pete-b') > 0),
    alco: v => parrotDone(v) || n(v, 'Alco-chunks') > 0,
    catch: v => parrotDone(v),
    vial: v => unfDone(v) || n(v, 'Vial of water') > 0 || (n(v, 'Ranarr weed') > 0 && false),
    wheat: v => stage(v) >= 70 || n(v, 'Grain') >= 10,
    chickens: v => stage(v) >= 70 || n(v, 'Raw chicken') >= 5,
    druids: v => unfDone(v) || n(v, 'Ranarr weed') > 0 || n(v, 'Herb') > 0,
    identify: v => unfDone(v) || n(v, 'Ranarr weed') > 0 || n(v, 'Herb') === 0,
    unf: v => unfDone(v),
    'sanfew-start': v => stage(v) >= 10,
    'burntmeat-1': v => stage(v) >= 20,
    'eadgar-1': v => stage(v) >= 30,
    'eadgar-2': v => stage(v) >= 50,
    'hide-parrot': v => stage(v) >= 60,
    'eadgar-3': v => stage(v) >= 70,
    thistle: v => n(v, 'Troll thistle') > 0 || driedDone(v),
    burn: v => driedDone(v) || v.runs('burn') > 0,
    dry: v => driedDone(v),
    grind: v => groundDone(v),
    tegid: v => n(v, 'Dirty robe') > 0 || stage(v) >= 80,
    'eadgar-4': v => stage(v) >= 80,
    mix: v => potionDone(v),
    'eadgar-5': v => stage(v) >= 85,
    'rack-parrot': v => stage(v) >= 86,
    'eadgar-6': v => stage(v) >= 87,
    'burntmeat-2': v => stage(v) >= 90,
    // the drawers close again by themselves after 300 ticks, so a second Open would shut them
    'drawers-open': v => n(v, 'Storeroom key') > 0 || stage(v) >= 100 || v.runs('drawers-open') > 0,
    'drawers-search': v => n(v, 'Storeroom key') > 0 || stage(v) >= 100,
    // the door shuts again behind the player: once unlocked it is opened again from the east side
    'storeroom-door': v => stage(v) >= 100 && !(inside(v) && lvl(v) === 0 && px(v) >= 2870 && px(v) <= 2880),
    crate: v => n(v, 'Goutweed') > 0 || v.questDone(ID),
    'sanfew-end': v => v.questDone(ID),
};
const next = (v: PlanView): Step | null => STEPS.find(s => !PASSED[s](v)) ?? null;
const isNext = (v: PlanView, s: Step) => next(v) === s;

type Region = 'south' | 'sh0' | 'sh1' | 'cave' | 'plateau' | 'any';
const REGION: Record<Step, Region> = {
    supplies: 'any',
    altar: 'any',
    funch: 'any',
    chunks: 'any',
    pete: 'any',
    alco: 'any',
    catch: 'any',
    vial: 'any',
    wheat: 'any',
    chickens: 'any',
    druids: 'any',
    identify: 'any',
    unf: 'any',
    'sanfew-start': 'south',
    'burntmeat-1': 'sh1',
    'eadgar-1': 'cave',
    'eadgar-2': 'cave',
    'hide-parrot': 'sh0',
    'eadgar-3': 'cave',
    thistle: 'plateau',
    burn: 'plateau',
    dry: 'plateau',
    grind: 'any',
    tegid: 'south',
    'eadgar-4': 'cave',
    mix: 'any',
    'eadgar-5': 'cave',
    'rack-parrot': 'sh0',
    'eadgar-6': 'cave',
    'burntmeat-2': 'sh1',
    'drawers-open': 'sh1',
    'drawers-search': 'sh1',
    'storeroom-door': 'sh0',
    crate: 'sh0',
    'sanfew-end': 'south',
};
const target = (v: PlanView): Region => {
    const s = next(v);
    return s ? REGION[s] : 'any';
};

// --- where the bot is ---
const lastDone = (v: PlanView, name: string) => v.last?.phase === name && v.last.status === 'done';
const lastRocks = (v: PlanView, prefix: string) =>
    v.last?.phase.startsWith(prefix) === true && v.last.status === 'done';
const missilesOn = (v: PlanView) => prayerActive(v.state, prayerIndex('Protect from Missiles') ?? -1);
const inside = (v: PlanView) => pz(v) >= 10000;
const inCave = (v: PlanView) => inside(v) && lvl(v) === 2 && px(v) >= 2880;
const onPlateau = (v: PlanView) => lvl(v) === 0 && px(v) >= 2878 && pz(v) >= 3660 && pz(v) < 3700 && !inside(v);
const hereSouth = (v: PlanView) => lvl(v) <= 1 && !inside(v) && pz(v) < 3550 && px(v) > 2822;
const northSide = (v: PlanView) => lvl(v) === 0 && px(v) <= 2822 && pz(v) >= 3563 && pz(v) <= 3612;
const onMountain = (v: PlanView) =>
    lvl(v) === 0 &&
    !inside(v) &&
    (pz(v) >= 3612 || lastRocks(v, 'rocks-1')) &&
    !onPlateau(v) &&
    !(px(v) <= 2822 && pz(v) < 3612);
const nearRidgeStart = (v: PlanView) =>
    lvl(v) === 0 && px(v) >= 2904 && px(v) <= 2916 && pz(v) >= 3678 && pz(v) <= 3692;
// Coming back south the Thrower Trolls north of the ridge start keep the bot in combat, and a task cannot start in combat:
// the crossing is one walk on, through the pass cave, with Protect from Missiles on until the bot is out of their reach.
const ridgeBack = (v: PlanView) => lvl(v) === 0 && !inside(v) && px(v) >= 2880 && pz(v) >= 3640;
const goingNorth = (v: PlanView) => ['sh0', 'sh1', 'cave', 'plateau'].includes(target(v));
const goingToCave = (v: PlanView) => target(v) === 'cave' || target(v) === 'plateau';
const goingSouth = (v: PlanView) => target(v) === 'south';
const trollOnMe = (v: PlanView) =>
    v.state.nearbyNpcs.some(m => /^(Mountain|Thrower) Troll$/.test(m.name) && m.inCombat && m.distance <= 8);

const here = (v: PlanView, r: Region) => {
    switch (r) {
        case 'south':
            return hereSouth(v);
        case 'sh0':
            return inside(v) && lvl(v) === 0;
        case 'sh1':
            return inside(v) && lvl(v) === 1;
        case 'cave':
            return inCave(v);
        case 'plateau':
            return onPlateau(v);
        default:
            return true;
    }
};
/** A quest step: runs when it is the next step and the bot is in its region. */
const step = (name: Step, maxFails = 3) => ({
    name,
    when: (v: PlanView) => isNext(v, name) && here(v, REGION[name]),
    maxFails,
});

const SECRET_PATH = [
    { x: 2817, z: 3566 },
    { x: 2817, z: 3578 },
    { x: 2817, z: 3584 },
    { x: 2821, z: 3589 },
    { x: 2827, z: 3591 },
    { x: 2831, z: 3597 },
    { x: 2836, z: 3601 },
    { x: 2842, z: 3605 },
    { x: 2847, z: 3608 },
    { x: 2853, z: 3609 },
    { x: 2857, z: 3609 },
];

const SANFEW = { npc: '^Sanfew$', at: { x: 2897, z: 3426, level: 1, tolerance: 2 } };
const EADGAR = { npc: '^Eadgar$', at: { x: 2890, z: 10086, level: 2, tolerance: 4 } };
const BURNTMEAT = { npc: '^Burntmeat$', at: { x: 2844, z: 10057, level: 1, tolerance: 2 } };
const RACK = {
    target: 'loc' as const,
    name: '^Rack$',
    tile: { x: 2828, z: 10096 },
    at: { x: 2828, z: 10095, tolerance: 2 },
};
const NO_THANKS = ['No thanks'];

const rocks = (
    name: string,
    tile: { x: number; z: number },
    at: { x: number; z: number } | undefined,
    when: (v: PlanView) => boolean,
) =>
    phase(
        interact,
        {
            target: 'loc',
            name: '^Rocks$',
            option: '^Climb$',
            tile,
            ...(at ? { at: { ...at, tolerance: 1 } } : {}),
            expect: 'step down the other side',
        },
        { name, onFail: 'continue', maxFails: 8, when },
    );
const rocks1 = (v: PlanView) =>
    goingNorth(v) && !lastRocks(v, 'rocks-1') && lvl(v) === 0 && pz(v) >= 3606 && pz(v) <= 3611 && px(v) >= 2850;
const rocksBack = (v: PlanView) =>
    goingSouth(v) &&
    lvl(v) === 0 &&
    px(v) >= 2850 &&
    px(v) <= 2862 &&
    pz(v) >= 3612 &&
    pz(v) <= 3614 &&
    !lastRocks(v, 'rocks-back');
const rocksSouth = (v: PlanView) =>
    goingSouth(v) &&
    lvl(v) === 0 &&
    px(v) >= 2826 &&
    px(v) <= 2842 &&
    pz(v) >= 3629 &&
    pz(v) <= 3633 &&
    !lastRocks(v, 'rocks-south');

const wantJournal = (v: PlanView) =>
    v.questStarted(ID) &&
    !inCombat(v) &&
    (v.journalAge(ID) === undefined || (v.journalAge(ID) ?? 0) >= 1) &&
    journalReadBlocker(v.state) === null;

export default definePlan({
    name: 'eadgars-ruse',
    description:
        "Eadgar's Ruse: Sanfew, Burntmeat, Eadgar, the parrot (Ardougne zoo) under the prison rack, the scarecrow items, the Troll potion, the Fake man, the storeroom key and goutweed, Sanfew.",
    requires: { ...QUEST_TAB_REQUIRED, 'Herblore 31': v => v.level('Herblore') >= 31 },
    // The tools the tasks refuse to start without; the consumables come from the `supplies` step, so a resumed run never
    // goes back to a bank for what the quest used up.
    kit: [{ item: 'Pestle and mortar' }, { item: 'Tinderbox' }, { item: 'Knife' }, { item: 'Coins', count: 300 }],
    until: v => v.questDone(ID),
    progress: v => `${stage(v)}|${next(v) ?? ''}`,
    phases: [
        phase(journal, { quest: ID }, { name: 'journal-read', when: wantJournal, onFail: 'continue', maxFails: 6 }),
        phase(talk, { continue: true }, { name: 'dialog', when: v => v.state.dialog.isOpen, onFail: 'continue' }),
        // Trolls that attack the bot are fought off before anything else (the quest clicks are refused in a fight).
        phase(
            interact,
            { target: 'loc', name: '^Altar', option: '^Pray', at: place('altar:east-ardougne').at({ tolerance: 2 }) },
            { name: 'altar', when: v => isNext(v, 'altar'), onFail: 'continue', maxFails: 2 },
        ),
        phase(
            combat,
            {
                target: 'Mountain Troll',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2890, z: 3675, radius: 12 },
                food: FOOD,
                eatBelow: 0.6,
                maxLevelGap: 30,
            },
            {
                name: 'troll-defend',
                when: v => lvl(v) === 0 && pz(v) >= 3600 && trollOnMe(v) && !v.state.dialog.isOpen,
                until: v => !trollOnMe(v),
                onFail: 'continue',
                maxFails: 6,
            },
        ),

        // --- the quest steps, last first ---
        // The Secret Door lands on the prison side; the way to the kitchen goes up the prison stairs and out through the
        // prison door (it opens for anyone past Troll Stronghold's prison stage), then over the generals' hall.
        // ...and back through it, to the east side, on the way out by the Exit.
        phase(
            interact,
            {
                target: 'loc',
                name: '^Prison Door$',
                option: '^Unlock$',
                tile: { x: 2848, z: 10107 },
                at: { x: 2846, z: 10106, level: 1, tolerance: 1 },
            },
            {
                name: 'prison-door-in',
                when: v =>
                    !target(v).startsWith('sh') &&
                    inside(v) &&
                    lvl(v) === 1 &&
                    px(v) <= 2847 &&
                    px(v) >= 2840 &&
                    pz(v) >= 10100 &&
                    pz(v) <= 10112,
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Prison Door$',
                option: '^Unlock$',
                tile: { x: 2848, z: 10107 },
                at: { x: 2850, z: 10106, level: 1, tolerance: 1 },
            },
            {
                name: 'prison-door-out',
                when: v =>
                    target(v) === 'sh1' &&
                    inside(v) &&
                    lvl(v) === 1 &&
                    px(v) >= 2849 &&
                    pz(v) >= 10100 &&
                    pz(v) <= 10112,
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // Between the two floors of the stronghold: the walk takes the stairs (it keeps the bot's floor unless told another).
        phase(
            travel,
            { to: { x: 2844, z: 10056, level: 1 }, tolerance: 2 },
            {
                name: 'stairs-up',
                when: v => target(v) === 'sh1' && inside(v) && lvl(v) === 0,
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        phase(
            travel,
            { to: { x: 2870, z: 10085, level: 0 }, tolerance: 2 },
            {
                name: 'stairs-down',
                when: v => target(v) === 'sh0' && inside(v) && lvl(v) === 1,
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        phase(talk, { ...SANFEW, choices: [] }, step('sanfew-end')),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Goutweed Crate$',
                option: '^Search$',
                tile: { x: 2856, z: 10074 },
                at: { x: 2856, z: 10073, tolerance: 1 },
            },
            step('crate'),
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Storeroom Door$',
                option: '^Open$',
                tile: { x: 2869, z: 10085 },
                at: { x: 2870, z: 10085, tolerance: 1 },
            },
            step('storeroom-door'),
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Kitchen Drawers$',
                option: '^Search$',
                tile: { x: 2852, z: 10049, level: 1 },
                at: { x: 2852, z: 10050, level: 1, tolerance: 1 },
            },
            step('drawers-search'),
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Kitchen Drawers$',
                option: '^Open$',
                tile: { x: 2852, z: 10049, level: 1 },
                at: { x: 2852, z: 10050, level: 1, tolerance: 1 },
            },
            step('drawers-open'),
        ),
        phase(talk, { ...BURNTMEAT, choices: ['where can I get some goutweed'] }, step('burntmeat-2')),
        phase(talk, { ...EADGAR, choices: NO_THANKS }, step('eadgar-6')),
        phase(interact, { ...RACK, option: '^Search$' }, step('rack-parrot')),
        phase(talk, { ...EADGAR, choices: [] }, step('eadgar-5')),
        phase(
            items,
            { combine: { use: '^Ground thistle$', on: '^Unfinished potion$', product: '^Troll potion$' } },
            { name: 'mix', when: v => isNext(v, 'mix') && stage(v) >= 80 },
        ),
        phase(talk, { ...EADGAR, choices: NO_THANKS }, step('eadgar-4')),
        phase(
            talk,
            { npc: '^Tegid$', at: { x: 2913, z: 3417, tolerance: 3 }, choices: ["Sanfew won't"] },
            step('tegid'),
        ),
        phase(
            items,
            { combine: { use: '^Pestle and mortar$', on: '^Dried thistle$', product: '^Ground thistle$' } },
            { name: 'grind', when: v => isNext(v, 'grind') },
        ),
        phase(interact, { target: 'loc', name: '^Fire$', use: { item: '^Troll thistle$' } }, step('dry')),
        phase(firemaking, { logs: 'Willow logs', area: { x: 2892, z: 3680, radius: 8 } }, step('burn', 2)),
        phase(
            interact,
            {
                target: 'npc',
                name: '^Thistle$',
                option: '^Pick$',
                at: { x: 2892, z: 3678, tolerance: 8 },
                expect: 'pick the Troll Thistle',
            },
            step('thistle'),
        ),
        phase(talk, { ...EADGAR, choices: NO_THANKS }, step('eadgar-3')),
        phase(interact, { ...RACK, use: { item: '^Drunk parrot$' }, expect: 'hide the parrot' }, step('hide-parrot')),
        phase(talk, { ...EADGAR, choices: NO_THANKS }, step('eadgar-2')),
        phase(talk, { ...EADGAR, choices: NO_THANKS }, step('eadgar-1')),
        phase(talk, { ...BURNTMEAT, choices: [] }, step('burntmeat-1')),
        phase(talk, { ...SANFEW, choices: ['more work', "I'll do it"] }, step('sanfew-start')),

        // --- the errands (before the story reaches them, near Taverley, Ardougne and the gnomes) ---
        // Back down to the ground floor: a walk keeps the bot's own floor unless told another.
        phase(
            travel,
            { to: { x: 2496, z: 3488, level: 0 }, tolerance: 2 },
            {
                name: 'funch-down',
                when: v =>
                    lvl(v) === 1 &&
                    px(v) >= 2480 &&
                    px(v) <= 2505 &&
                    pz(v) >= 3475 &&
                    pz(v) <= 3500 &&
                    !isNext(v, 'funch'),
                maxFails: 3,
            },
        ),
        phase(herblore, { mode: 'unfinished', herbs: ['ranarr'] }, { name: 'unf', when: v => isNext(v, 'unf') }),
        phase(
            herblore,
            { mode: 'clean' },
            { name: 'identify', when: v => isNext(v, 'identify'), onFail: 'continue', obtains: ['Ranarr weed'] },
        ),
        // The druids' tower door is locked (Thieving 82 picks it); the picked door stays open for a while.
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                option: '^Pick Lock$',
                tile: { x: 2565, z: 3356 },
                at: { x: 2566, z: 3356, tolerance: 1 },
            },
            {
                name: 'druids-door',
                when: v =>
                    isNext(v, 'druids') &&
                    lvl(v) === 0 &&
                    px(v) >= 2552 &&
                    px(v) <= 2575 &&
                    pz(v) >= 3350 &&
                    pz(v) <= 3362 &&
                    v.lastFailed('druids') &&
                    v.last?.phase !== 'druids-door',
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        // Clean junk herbs fill the pack and the loot then fails ("no free reachable druid"): bank them, and take a banked
        // Ranarr weed if an earlier grind left one.
        phase(
            bank,
            {
                depositAllExcept: [
                    'Coins',
                    'Pestle and mortar',
                    'Tinderbox',
                    'Knife',
                    'Willow logs',
                    'Swordfish',
                    'Tuna',
                    'Vial of water',
                    'Drunk parrot',
                    'Ranarr weed',
                    'Herb',
                    'Unfinished potion',
                    'Troll potion',
                    'Grain',
                    'Raw chicken',
                    'Alco-chunks',
                    'Pineapple chunks',
                    'Vodka',
                    'Pineapple',
                ],
                withdraw: [{ item: 'Ranarr weed', count: 1, upTo: true }],
            },
            {
                name: 'junk-herbs',
                when: v =>
                    (isNext(v, 'druids') && (v.free < 4 || v.runs('junk-herbs') === 0)) ||
                    ((isNext(v, 'wheat') || isNext(v, 'chickens')) && v.free < 4 && v.inv('Grain') < 10),
                maxFails: 3,
            },
        ),
        phase(
            combat,
            {
                target: 'Chaos druid',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2562, z: 3357, radius: 13 },
                food: FOOD,
                eatBelow: 0.5,
                loot: ['Herb'],
                maxLevelGap: 30,
            },
            {
                name: 'druids',
                when: v => isNext(v, 'druids'),
                // a clean Ranarr weed, or a herb to identify
                until: v => n(v, 'Herb') > 0 || n(v, 'Ranarr weed') > 0,
                onFail: 'retry',
                maxFails: 6,
            },
        ),
        // The chickens are in the hut's yard, south of the Death Plateau stile; a walk to them stops on its north side.
        phase(
            interact,
            { target: 'loc', name: '^Stile$', option: '^Climb-over$', at: { x: 2817, z: 3564, tolerance: 1 } },
            {
                name: 'chickens-stile',
                when: v =>
                    isNext(v, 'chickens') &&
                    lvl(v) === 0 &&
                    px(v) >= 2810 &&
                    px(v) <= 2825 &&
                    pz(v) >= 3563 &&
                    pz(v) <= 3568,
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // The yard's chickens are behind the hut's back door (2820,3557): open it when the fight finds none reachable.
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                option: '^Open$',
                tile: { x: 2820, z: 3557 },
                at: { x: 2820, z: 3556, tolerance: 1 },
            },
            {
                name: 'chickens-door',
                when: v =>
                    isNext(v, 'chickens') &&
                    v.within({ x: 2820, z: 3556, radius: 5 }) &&
                    v.lastFailed('chickens') &&
                    v.last?.phase !== 'chickens-door',
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        phase(
            combat,
            {
                target: 'Chicken',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2818, z: 3561, radius: 6 },
                loot: ['Raw chicken'],
                respawnWaitTicks: 200,
            },
            {
                name: 'chickens',
                when: v => isNext(v, 'chickens'),
                until: v => n(v, 'Raw chicken') >= 5,
                onFail: 'retry',
                maxFails: 4,
            },
        ),
        // The wheat field is walled (the east side at x 2656 is closed): walk in through the farm's doors first.
        phase(
            travel,
            { to: { x: 2649, z: 3347 }, tolerance: 2 },
            {
                name: 'wheat-in',
                when: v => isNext(v, 'wheat') && !v.within({ x: 2648, z: 3347, radius: 6 }),
                onFail: 'continue',
                maxFails: 2,
            },
        ),
        phase(
            pick,
            { loc: 'Wheat', item: 'Grain', count: 10, area: { x: 2648, z: 3347, radius: 10 } },
            { name: 'wheat', when: v => isNext(v, 'wheat'), onFail: 'retry', maxFails: 4 },
        ),
        phase(
            shop,
            { npc: 'Aemad', at: { x: 2614, z: 3293 }, buy: [{ item: 'Vial of water', count: 1 }] },
            { name: 'vial', when: v => isNext(v, 'vial'), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Aviary Hatch$',
                use: { item: '^Alco-chunks$' },
                tile: { x: 2611, z: 3287 },
                at: { x: 2611, z: 3285, tolerance: 2 },
            },
            { name: 'catch', when: v => isNext(v, 'catch'), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            items,
            { combine: { use: '^Pineapple chunks$', on: '^Vodka$', product: '^Alco-chunks$' } },
            { name: 'alco', when: v => isNext(v, 'alco') },
        ),
        // Each of Pete's two questions sets one dialog bit the Alco-chunks need ("It's very nice" sets neither).
        phase(
            talk,
            { npc: '^Parroty Pete$', at: { x: 2611, z: 3285, tolerance: 3 }, choices: ['When did you add it'] },
            { name: 'pete', when: v => isNext(v, 'pete') && v.runs('pete') === 0, onFail: 'retry', maxFails: 3 },
        ),
        phase(
            talk,
            { npc: '^Parroty Pete$', at: { x: 2611, z: 3285, tolerance: 3 }, choices: ['What do you feed them'] },
            { name: 'pete-b', when: v => isNext(v, 'pete') && v.runs('pete') > 0, onFail: 'retry', maxFails: 3 },
        ),
        phase(
            items,
            { combine: { use: '^Knife$', on: '^Pineapple$', choice: 'Dice', product: '^Pineapple chunks$' } },
            { name: 'chunks', when: v => isNext(v, 'chunks') },
        ),
        // Funch's shop is on the Stronghold's first floor, which the shop task's `at` cannot name (no level).
        phase(
            travel,
            { to: { x: 2493, z: 3488, level: 1 }, tolerance: 3 },
            {
                name: 'funch-walk',
                when: v =>
                    isNext(v, 'funch') && !(lvl(v) === 1 && Math.abs(px(v) - 2493) <= 5 && Math.abs(pz(v) - 3488) <= 5),
                maxFails: 3,
            },
        ),
        phase(
            shop,
            {
                npc: 'Heckel Funch',
                at: { x: 2493, z: 3488 },
                buy: [
                    { item: 'Pineapple', count: 1 },
                    { item: 'Vodka', count: 1 },
                ],
            },
            { name: 'funch', when: v => isNext(v, 'funch'), onFail: 'retry', maxFails: 3 },
        ),
        phase(
            bank,
            {
                // The pack holds the quest's items (grain, chickens, bread, chunks, potion parts): little food, nothing else.
                depositAllExcept: ['Coins', 'Pestle and mortar', 'Tinderbox', 'Knife', 'Willow logs'],
                withdraw: [
                    { item: 'Willow logs', count: 2, upTo: true },
                    { item: 'Swordfish', count: 3, upTo: true },
                    { item: 'Tuna', count: 3, upTo: true, fillTo: { items: ['Swordfish', 'Tuna'], count: 3 } },
                    { item: 'Coins', count: 300, upTo: true },
                ],
            },
            { name: 'supplies', when: v => isNext(v, 'supplies'), maxFails: 3 },
        ),

        // --- the ridge to and from the cave plateau, Protect from Missiles on ---
        phase(
            prayer,
            { off: ['Protect from Missiles'] },
            { name: 'ridge-off', when: v => goingToCave(v) && onPlateau(v) && !nearRidgeStart(v) && missilesOn(v) },
        ),
        phase(
            prayer,
            { off: ['Protect from Missiles'] },
            { name: 'ridge-off-r', when: v => !goingToCave(v) && !ridgeBack(v) && missilesOn(v) },
        ),
        phase(
            travel,
            { to: { x: 2892, z: 3674, level: 0 }, tolerance: 2 },
            {
                name: 'ridge-cross',
                when: v => goingToCave(v) && nearRidgeStart(v) && missilesOn(v),
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        phase(
            prayer,
            { on: ['Protect from Missiles'] },
            { name: 'ridge-on', when: v => goingToCave(v) && nearRidgeStart(v) && !missilesOn(v) },
        ),
        phase(
            travel,
            { to: { x: 2897, z: 3531, level: 0 }, tolerance: 3, flee: true },
            {
                name: 'ridge-cross-r',
                when: v => !goingToCave(v) && ridgeBack(v) && missilesOn(v),
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        phase(
            prayer,
            { on: ['Protect from Missiles'] },
            { name: 'ridge-on-r', when: v => !goingToCave(v) && onPlateau(v) && !missilesOn(v) },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Cave Entrance$',
                option: '^Enter$',
                tile: { x: 2892, z: 3672 },
                at: { x: 2892, z: 3670, tolerance: 2 },
            },
            { name: 'cave-in', when: v => target(v) === 'cave' && onPlateau(v) },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Cave Exit$',
                option: '^Exit$',
                tile: { x: 2892, z: 10072, level: 2 },
                at: { x: 2892, z: 10074, level: 2, tolerance: 2 },
            },
            { name: 'cave-out', when: v => inCave(v) && target(v) !== 'cave' && target(v) !== 'any' },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Exit$',
                option: '^Open$',
                tile: { x: 2823, z: 10048 },
                at: { x: 2824, z: 10051, level: 0, tolerance: 2 },
            },
            {
                name: 'stronghold-out',
                when: v => inside(v) && !inCave(v) && !target(v).startsWith('sh') && target(v) !== 'any',
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Secret Door$',
                option: '^Open$',
                tile: { x: 2827, z: 3647 },
                at: { x: 2827, z: 3645, tolerance: 1 },
            },
            {
                name: 'secret-door',
                when: v => target(v).startsWith('sh') && onMountain(v) && px(v) <= 2840 && pz(v) >= 3640,
            },
        ),
        phase(
            travel,
            { to: { x: 2827, z: 3645, level: 0 }, tolerance: 2 },
            {
                name: 'to-secret-door',
                when: v => target(v).startsWith('sh') && onMountain(v) && !(px(v) <= 2840 && pz(v) >= 3640),
                onFail: 'continue',
                maxFails: 4,
            },
        ),
        phase(
            travel,
            { to: { x: 2910, z: 3683, level: 0 }, tolerance: 2 },
            {
                name: 'to-ridge',
                when: v => goingToCave(v) && onMountain(v) && !nearRidgeStart(v),
                onFail: 'continue',
                maxFails: 4,
            },
        ),

        // --- going north from Burthorpe: hut, stile, secret path, rocks ---
        phase(
            travel,
            { to: { x: 2897, z: 3531, level: 0 }, tolerance: 3 },
            { name: 'to-burthorpe-n', when: v => goingNorth(v) && hereSouth(v) && pz(v) < 3520 },
        ),
        rocks('rocks-1', { x: 2857, z: 3612 }, { x: 2857, z: 3610 }, rocks1),
        rocks('rocks-1-b', { x: 2857, z: 3612 }, { x: 2857, z: 3610 }, rocks1),
        phase(
            travel,
            { to: { x: 2857, z: 3609 }, waypoints: SECRET_PATH.slice(1), tolerance: 1 },
            { name: 'path-forth', when: v => goingNorth(v) && northSide(v) && pz(v) < 3606 },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Stile$', option: '^Climb-over$', at: { x: 2817, z: 3561, tolerance: 1 } },
            { name: 'stile', when: v => goingNorth(v) && lvl(v) === 0 && px(v) < 2830 && pz(v) < 3563 && !inside(v) },
        ),
        phase(
            travel,
            {
                to: { x: 2817, z: 3561 },
                waypoints: [
                    { x: 2857, z: 3576 },
                    { x: 2833, z: 3583 },
                    { x: 2833, z: 3567 },
                ],
                tolerance: 1,
            },
            {
                name: 'to-stile',
                when: v => goingNorth(v) && lvl(v) === 0 && px(v) >= 2830 && pz(v) < 3580 && !inside(v),
            },
        ),

        // --- coming back south (the return of the troll-stronghold plan) ---
        phase(
            travel,
            { to: { x: 2897, z: 3430, level: 0 }, tolerance: 3 },
            {
                name: 'to-taverley',
                when: v => goingSouth(v) && lvl(v) === 0 && px(v) > 2822 && pz(v) < 3566 && !inside(v) && pz(v) > 3440,
            },
        ),
        phase(
            travel,
            {
                to: { x: 2880, z: 3556 },
                waypoints: [
                    { x: 2833, z: 3567 },
                    { x: 2833, z: 3583 },
                    { x: 2857, z: 3576 },
                ],
                tolerance: 2,
            },
            {
                name: 'to-burthorpe',
                when: v =>
                    goingSouth(v) && lvl(v) === 0 && px(v) < 2878 && pz(v) < 3566 && px(v) > 2822 && pz(v) > 3500,
            },
        ),
        phase(
            travel,
            { to: { x: 2825, z: 3555 }, tolerance: 1 },
            {
                name: 'hut-back',
                when: v =>
                    goingSouth(v) &&
                    lvl(v) === 0 &&
                    px(v) <= 2822 &&
                    (pz(v) < 3563 || (lastDone(v, 'stile-back') && pz(v) < 3568)),
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Stile$', option: '^Climb-over$', at: { x: 2817, z: 3564, tolerance: 1 } },
            {
                name: 'stile-back',
                when: v =>
                    !lastDone(v, 'stile-back') &&
                    goingSouth(v) &&
                    lvl(v) === 0 &&
                    px(v) <= 2822 &&
                    pz(v) >= 3563 &&
                    pz(v) < 3568,
            },
        ),
        phase(
            travel,
            { to: { x: 2817, z: 3566 }, waypoints: SECRET_PATH.toReversed().slice(1), tolerance: 1 },
            {
                name: 'path-back',
                when: v =>
                    goingSouth(v) &&
                    lvl(v) === 0 &&
                    px(v) <= 2890 &&
                    pz(v) >= 3568 &&
                    (pz(v) <= 3611 || lastRocks(v, 'rocks-back')),
            },
        ),
        rocks('rocks-back', { x: 2857, z: 3612 }, { x: 2857, z: 3613 }, rocksBack),
        rocks('rocks-back-b', { x: 2857, z: 3612 }, { x: 2857, z: 3613 }, rocksBack),
        rocks('rocks-south', { x: 2834, z: 3628 }, undefined, rocksSouth),
        rocks('rocks-south-b', { x: 2834, z: 3628 }, undefined, rocksSouth),
        phase(
            travel,
            { to: { x: 2834, z: 3629 }, tolerance: 1 },
            {
                name: 'to-rocks-south',
                when: v => goingSouth(v) && lvl(v) === 0 && px(v) < 2850 && pz(v) >= 3634 && pz(v) < 3660 && !inside(v),
            },
        ),
        phase(
            travel,
            { to: { x: 2857, z: 3613 }, tolerance: 1 },
            {
                name: 'to-rocks-back',
                when: v =>
                    goingSouth(v) &&
                    lvl(v) === 0 &&
                    !inside(v) &&
                    ((px(v) < 2870 &&
                        pz(v) >= 3614 &&
                        (pz(v) < 3628 || (lastRocks(v, 'rocks-south') && pz(v) < 3634))) ||
                        (nearRidgeStart(v) && !missilesOn(v)) ||
                        (px(v) >= 2870 && pz(v) >= 3612 && !onPlateau(v) && !nearRidgeStart(v))),
                onFail: 'continue',
                maxFails: 4,
            },
        ),
    ],
});
