// Big Chompy Bird Hunting (server scripts: quests/quest_chompybird/scripts/*.rs2, skill_fletching/scripts/ogre_arrows.rs2),
// start to done. Stages read from held items, position, nearby npcs/locs and the dialog and message history:
//   Rantz (2630,2981) starts it (5). Bugs in the cave sells a knife and a chisel (10 gp). Achey logs + knife -> ogre arrow
//   shafts, feathers -> flighted arrows, wolf bones + chisel -> arrow tips, flighted + tips -> ogre arrows. Rantz takes six
//   (10) and "How do we make the chompys come" (15) lets the Locked Ogre chest in the cave be unlocked (strength roll),
//   then searched for the Ogre bellows. Bellows on the Swamp bubbles (3 loads), then on Swamp toads -> Bloated toads (max
//   3). A toad shown to Rantz (25) is placed (op1 "Drop") inside x2631-2639 z2962-2971; a chompy may spawn (about 59% a
//   toad) and Rantz misses (40); he lends the Ogre bow (45). A later chompy is shot with the bow and ogre arrows, plucked
//   (Raw chompy), shown to Rantz (55), Fycie and Bugs name their seasoning (Rantz: potato or onion), the three seasonings
//   are gathered, the Raw chompy goes on the Ogre spit-roast (Cooking roll) and the Seasoned chompy goes to Rantz.
// Start save: lib:big-chompy-start (60 feathers, bronze axe, 10 swordfish, 300 gp; knife and chisel are bought).
import type { PlanView } from '@conductor/lib/plan';
import { at } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    type Cond,
    flee,
    fight,
    get,
    give,
    go,
    inCombat,
    inv,
    just,
    lastDone,
    mix,
    nearLoc,
    not,
    op,
    posX,
    posZ,
    questSteps,
    said,
    saidPage,
    search,
    stage,
    started,
    talk,
    tally,
    task,
    total,
    unsaid,
    use,
    wear,
    who,
} from '@conductor/plans/lib/quest-steps';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';

const ID = 'chompybird';
const on = started(ID);
const equipped = (v: PlanView, re: RegExp) =>
    v.state.equipment.filter(e => re.test(e.name)).reduce((s, e) => s + (e.count ?? 1), 0);
const pageText = (v: PlanView) => v.state.recentDialogs.map(d => d.text.join(' '));
const npcsNamed = (v: PlanView, re: RegExp) => v.state.nearbyNpcs.filter(x => re.test(x.name));
const slots = (re: RegExp) => tally(v => v.state.inventory.filter(i => re.test(i.name)).length);
// The pack's count plus what is worn.
const held2 = (name: string, re: RegExp) => tally(v => v.inv(name) + equipped(v, re));

const feathers = inv('Feather');
const logs = inv('Achey tree logs');
const shafts = inv('Ogre arrow shaft');
const flights = inv('Flighted ogre arrow');
const bones = inv('Wolf bones');
const tips = inv('Wolfbone arrowtips');
const arrows = held2('Ogre arrow', /^Ogre arrow$/i);
const bellows = slots(/^Ogre bellows/i);
const emptyBellows = inv('Ogre bellows');
const loaded = slots(/^Ogre bellows \(\d\)$/i);
const toads = inv('Bloated toad');
const bow = held2('Ogre bow', /^Ogre bow$/i);
const rawChompy = inv('Raw chompy');
const seasoned = inv('Seasoned chompy');

// Rantz has taken the six arrows ("goodly, goodly" ends that talk).
const gave = saidPage(/goodly, goodly/i);
const early = all(on, bellows.none, bow.none, not(gave));
const mayMake = any(early, all(on, bow.some, rawChompy.none, total(arrows, flights).lt(10)));
const shaftSide = total(shafts, flights, arrows);
const shown = saidPage(/good fatsy toady|put da toadies over/i);
const missed = said(/keeps missing the chompy/i);
const toldCook = saidPage(/needs to cook da chompy/i);
const nearBait: Cond = v => npcsNamed(v, /^bloated toad$/i).some(x => x.distance <= 14);
const alive: Cond = v => npcsNamed(v, /^chompy bird$/i).some(x => x.options.some(o => /^attack$/i.test(o)));
const dead: Cond = v => npcsNamed(v, /^chompy bird$/i).some(x => x.options.some(o => /^pluck$/i.test(o)));
const placedNow = lastDone('place-toad');
const hunting = all(on, bellows.some, rawChompy.none, seasoned.none, not(just('cook')));

// Seasonings the family wants, from the dialog pages that name them.
type Want = (v: PlanView) => string | null;
const wantOf =
    (page: RegExp, alt: RegExp, ifAlt: string, other: string): Want =>
    v => {
        const t = pageText(v).find(p => page.test(p));
        return t === undefined ? null : alt.test(t) ? ifAlt : other;
    };
const wantRantz = wantOf(/particular about our chompy/i, /onion/i, 'Onion', 'Potato');
const wantBugs = wantOf(/making da chompy for us/i, /equa/i, 'Equa leaves', 'Cabbage');
const wantFycie = wantOf(/roastling da chompy/i, /doogle/i, 'Doogle leaves', 'Tomato');
const knows =
    (...ws: Want[]): Cond =>
    v =>
        ws.every(w => w(v) !== null);
const flavoursKnown = knows(wantRantz, wantBugs, wantFycie);
const sixVeg = all('Potato', 'Onion', 'Cabbage', 'Equa leaves', 'Tomato', 'Doogle leaves');
const haveAllVeg: Cond = v =>
    flavoursKnown(v) && [wantRantz(v), wantBugs(v), wantFycie(v)].every(w => w !== null && v.inv(w) > 0);

const lockedNear = nearLoc(/^Locked Ogre chest$/i);
const searchReady: Cond = v =>
    v.state.nearbyLocs.some(l => /^Unlocked Ogre chest$/i.test(l.name) && l.options.some(o => /^search$/i.test(o)));
const lastLift = (v: PlanView) =>
    v.state.gameMessages.filter(m => /manage to lift|strain to lift/i.test(m.text)).at(-1)?.text ?? '';
const strained: Cond = v => /strain to lift/i.test(lastLift(v));
const liftedLast: Cond = v => /manage to lift/i.test(lastLift(v));

const RANTZ = who('Rantz', [2630, 2979, 3], { option: '^talk' });
const BUGS = who('Bugs', [2640, 9390, 3], { option: '^talk' });
const FYCIE = who('Fycie', [2649, 9392, 3], { option: '^talk' });
const CHEST = [2637, 9396, 3] as const;
const rantz = (name: string, when: Parameters<typeof talk>[2], ch?: string[]) => talk(name, RANTZ, when, { ch });
// Only the seasoning the family member named is gathered.
const wants =
    (want: Want, name: string): Cond =>
    v =>
        want(v) === name;
const pickVeg = (name: string, crop: string, want: Want, area: { x: number; z: number; radius: number }) =>
    task(name, pick, { loc: crop, item: crop, count: 1, area }, [wants(want, crop), `!${crop}`]);
const groundVeg = (name: string, crop: string, want: Want, area: readonly [number, number, number]) =>
    get(name, area, [{ item: crop, count: 1 }], [wants(want, crop), `!${crop}`], { wait: 100 });
// A wait in the area: a pickup of a Cannonball (none lies there) stands up to `ticks`, then fails and hands the turn on.
const idle = (name: string, x: number, z: number, radius: number, ticks: number, when: Parameters<typeof get>[3]) =>
    get(name, [x, z, radius], [{ item: 'Cannonball', count: 1 }], when, { wait: ticks, skip: 60 });

export default questSteps(ID, {
    name: 'big-chompy-bird-hunting',
    description:
        'Big Chompy Bird Hunting: Rantz, knife and chisel from Bugs, ogre arrows (achey logs, wolf bones, feathers), the chest bellows, bloated toads as bait, the ogre bow, a chompy shot and cooked with the family seasonings.',
    fails: { retry: 3 },
    dialog: true,
    // The quest tab and the stage items reached; hunting and bellows cycles repeat, so only these milestones count.
    flags: {
        bellows: bellows.some,
        bow: bow.some,
        gave,
        flavours: flavoursKnown,
        raw: rawChompy.some,
        seasoned: seasoned.some,
    },
    steps: [
        // wolves and ogres around the swamp attack: walk out of the fight to the bait zone
        flee('retreat', [2634, 2967], [inCombat, not(alive)], { skip: 3, tol: 2 }),
        // the bow shoots whatever attacks: back to the sword away from the bait so the arrows are kept
        wear(
            'wield-sword',
            ['Mithril scimitar'],
            [
                tally(v => equipped(v, /^Ogre bow$/i)).some,
                'Mithril scimitar',
                not(nearBait),
                not(alive),
                not(dead),
                not(just('shoot', 'pluck')),
            ],
            { skip: 2 },
        ),
        // --- the finish ---
        stage(
            on,
            rantz('deliver', seasoned.some),
            use(
                'cook',
                'Raw chompy',
                'Ogre spit-roast',
                [2630, 2988, 2],
                [
                    rawChompy.some,
                    toldCook,
                    knows(wantRantz, wantFycie),
                    any(knows(wantBugs), just('bugs-flavour')),
                    any(haveAllVeg, sixVeg),
                ],
                { retry: 4 },
            ),
        ),
        // seasonings, only the three named
        stage(
            [rawChompy.some, toldCook],
            pickVeg('veg-potato', 'Potato', wantRantz, { x: 2641, z: 2958, radius: 6 }),
            pickVeg('veg-onion', 'Onion', wantRantz, { x: 2583, z: 2966, radius: 8 }),
            pickVeg('veg-cabbage', 'Cabbage', wantBugs, { x: 2645, z: 2958, radius: 5 }),
            groundVeg('veg-equa', 'Equa leaves', wantBugs, [2646, 2959, 14]),
            groundVeg('veg-tomato', 'Tomato', wantFycie, [2584, 2966, 6]),
            groundVeg('veg-doogle', 'Doogle leaves', wantFycie, [2562, 2972, 6]),
            talk('fycie-flavour', FYCIE, [not(knows(wantFycie)), not(just('fycie-flavour'))]),
            talk('bugs-flavour', BUGS, [not(knows(wantBugs)), knows(wantFycie), not(just('bugs-flavour'))]),
        ),
        stage(
            on,
            rantz('show-chompy', [rawChompy.some, not(toldCook)]),
            // --- the hunt ---
            // plucking leaves the Raw chompy on the ground
            get(
                'take-chompy',
                [2630, 2964, 16],
                [{ item: 'Raw chompy', count: 1 }],
                [rawChompy.none, v => v.state.groundItems.some(g => /^raw chompy$/i.test(g.name))],
                { wait: 50, skip: 3 },
            ),
            task(
                'pluck',
                interact,
                { target: 'npc', name: '^Chompy bird$', option: '^Pluck$' },
                [rawChompy.none, dead],
                {
                    skip: 3,
                },
            ),
        ),
        // the view lags a few seconds behind the kill: let the corpse show before leaving
        idle('settle-shoot', 2630, 2966, 8, 13, [just('shoot'), not(alive), not(dead)]),
        stage(
            hunting,
            fight('shoot', 'Chompy bird', [2635, 2966, 10], [bow.some, arrows.some, any(alive, nearBait, placedNow)], {
                p: {
                    skill: 'Ranged',
                    weapon: 'Ogre bow',
                    ammo: 'Ogre arrow',
                    loot: ['Ogre arrow'],
                    food: ['Swordfish'],
                    respawnWaitTicks: 120,
                },
                until: dead,
                skip: 8,
            }),
            rantz('get-bow', [bow.none, missed], ['^Come on, let me have a go', '^I.m actually quite strong']),
            task(
                'place-toad',
                interact,
                {
                    target: 'item',
                    name: '^Bloated toad$',
                    option: '^Drop$',
                    opIndex: 1,
                    allowDestructiveOption: true,
                    expect: 'carefully place the bloated toad',
                    at: at(2634, 2967, 2),
                },
                [
                    toads.some,
                    not(nearBait),
                    not(just('place-toad')),
                    any(all(bow.some, arrows.some), all(shown, not(missed))),
                ],
                { skip: 4 },
            ),
            // before the bow: the placed bait needs time for a chompy, and for Rantz to miss it
            idle('wait-bait', 2635, 2966, 6, 100, [bow.none, not(missed), any(nearBait, placedNow)]),
            rantz('show-toad', [toads.some, not(shown), bow.none]),
            // toads and bellows
            give(
                'catch-toad',
                'Swamp toad',
                '^Ogre bellows \\(\\d\\)$',
                [2596, 2966, 2],
                [loaded.some, toads.lt(3), not(nearBait)],
                {
                    skip: 4,
                },
            ),
            use(
                'fill-bellows',
                'Ogre bellows',
                'Swamp bubbles',
                [2597, 2965, 2],
                [emptyBellows.some, loaded.none, toads.none, not(nearBait)],
                { expect: 'collect some gas', skip: 4 },
            ),
        ),
        // --- the chest in the cave ---
        stage(
            [on, gave, bellows.none],
            rantz('ask-kids', said(/ask permission before opening/i), [
                '^How do we make the chompys come',
                '^Ok, thanks',
            ]),
            search('search-chest', 'Unlocked Ogre chest', CHEST, [searchReady, not(just('search-chest'))], { skip: 4 }),
            // the opened chest lists Search a few seconds late
            idle('wait-chest', 2637, 9396, 3, 20, [
                any(not(searchReady), just('search-chest')),
                not(strained),
                any(all(liftedLast, not(lockedNear)), just('unlock-chest'), just('search-chest')),
            ]),
            // a failed lift changes nothing the idle rail sees: step aside before the next try
            go(
                'nudge-chest',
                [2640, 9395],
                [lockedNear, strained, not(just('nudge-chest', 'nudge-chest-b')), posX.le(2638)],
                {
                    tol: 1,
                    skip: 3,
                },
            ),
            go(
                'nudge-chest-b',
                [2635, 9396],
                [lockedNear, strained, not(just('nudge-chest', 'nudge-chest-b')), posX.gt(2638)],
                {
                    tol: 1,
                    skip: 3,
                },
            ),
            op(
                'unlock-chest',
                'Locked Ogre chest',
                'Unlock',
                CHEST,
                [
                    any(lockedNear, posZ.lt(9000)),
                    unsaid(/ask permission before opening/i),
                    not(just('unlock-chest')),
                    any(not(strained), just('nudge-chest', 'nudge-chest-b')),
                ],
                { skip: 8 },
            ),
        ),
        rantz('give-arrows', [early, arrows.ge(12)], ['^How do we make the chompys come', '^Ok, thanks']),
        // --- the arrows ---
        mix('make-arrows', 'Wolfbone arrowtips', 'Flighted ogre arrow', 'Ogre arrow', [
            mayMake,
            flights.some,
            tips.some,
        ]),
        mix('feather-shafts', 'Feather', 'Ogre arrow shaft', 'Flighted ogre arrow', [
            mayMake,
            shafts.some,
            feathers.ge(4),
        ]),
        mix('chisel-bones', 'Chisel', 'Wolf bones', 'Wolfbone arrowtips', [early, bones.some, 'Chisel']),
        mix('cut-logs', 'Knife', 'Achey tree logs', 'Ogre arrow shaft', [mayMake, logs.some, 'Knife']),
        op(
            'chop-achey',
            'Achey Tree',
            '^Chop',
            [2626, 2974, 4],
            [
                any(early, all(bow.some, rawChompy.none, arrows.lt(6))),
                logs.none,
                any(all(early, shaftSide.lt(12)), all(not(early), shaftSide.lt(8))),
                'Knife',
            ],
            { expect: 'you get some', skip: 4 },
        ),
        talk('bugs-tools', BUGS, [early, any('!Knife', '!Chisel')], { ch: ['^Ok, I.ll give you 10'] }),
        rantz('start', not(begun(ID)), ['^Ok, I.ll make you some']),
    ],
});
