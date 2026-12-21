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
import { phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import {
    at,
    combine,
    dialog,
    F,
    flee,
    interactUse,
    itemOp,
    locOp,
    search,
    talkTo,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    dialogOpen,
    heardPage as heard,
    inCombat,
    lastDone,
    lastIs,
    nearLoc,
    px,
    pz,
    saidPage as said,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';
import pickup from '@conductor/tasks/pickup';

const ID = 'chompybird';
const n = (v: PlanView, name: string) => v.inv(name);
const equipped = (v: PlanView, re: RegExp) =>
    v.state.equipment.filter(e => re.test(e.name)).reduce((s, e) => s + (e.count ?? 1), 0);
const pageText = (v: PlanView) => v.state.recentDialogs.map(d => d.text.join(' '));
const started = (v: PlanView) => questStarted(v, ID);
const npcsNamed = (v: PlanView, re: RegExp) => v.state.nearbyNpcs.filter(x => re.test(x.name));

const feathers = (v: PlanView) => n(v, 'Feather');
const logs = (v: PlanView) => n(v, 'Achey tree logs');
const shafts = (v: PlanView) => n(v, 'Ogre arrow shaft');
const flights = (v: PlanView) => n(v, 'Flighted ogre arrow');
const bones = (v: PlanView) => n(v, 'Wolf bones');
const tips = (v: PlanView) => n(v, 'Wolfbone arrowtips');
const arrows = (v: PlanView) => n(v, 'Ogre arrow') + equipped(v, /^Ogre arrow$/i);
const bellows = (v: PlanView) => v.state.inventory.filter(i => /^Ogre bellows/i.test(i.name)).length;
const emptyBellows = (v: PlanView) => n(v, 'Ogre bellows');
const loaded = (v: PlanView) => v.state.inventory.filter(i => /^Ogre bellows \(\d\)$/i.test(i.name)).length;
const toads = (v: PlanView) => n(v, 'Bloated toad');
const bow = (v: PlanView) => n(v, 'Ogre bow') + equipped(v, /^Ogre bow$/i);
const raw = (v: PlanView) => n(v, 'Raw chompy');
const seasoned = (v: PlanView) => n(v, 'Seasoned chompy');

// Rantz has taken the six arrows ("goodly, goodly" ends that talk).
const gave = (v: PlanView) => said(v, /goodly, goodly/i);
const early = (v: PlanView) => started(v) && bellows(v) === 0 && bow(v) === 0 && !gave(v);
const mayMake = (v: PlanView) => early(v) || (started(v) && bow(v) > 0 && raw(v) === 0 && arrows(v) + flights(v) < 10);
const shaftSide = (v: PlanView) => shafts(v) + flights(v) + arrows(v);
const shown = (v: PlanView) => said(v, /good fatsy toady|put da toadies over/i);
const missed = (v: PlanView) => heard(v, /keeps missing the chompy/i);
const toldCook = (v: PlanView) => said(v, /needs to cook da chompy/i);
const bait = (v: PlanView) => npcsNamed(v, /^bloated toad$/i).filter(x => x.distance <= 14);
const aliveChompy = (v: PlanView) =>
    npcsNamed(v, /^chompy bird$/i).filter(x => x.options.some(o => /^attack$/i.test(o)));
const deadChompy = (v: PlanView) => npcsNamed(v, /^chompy bird$/i).filter(x => x.options.some(o => /^pluck$/i.test(o)));
const placedNow = (v: PlanView) => lastDone(v, 'place-toad');
const hunting = (v: PlanView) =>
    started(v) && bellows(v) > 0 && raw(v) === 0 && seasoned(v) === 0 && v.last?.phase !== 'cook';

// Seasonings the family wants, from the dialog pages that name them.
const wantRantz = (v: PlanView): 'Potato' | 'Onion' | null => {
    const t = pageText(v).find(p => /particular about our chompy/i.test(p));
    return t === undefined ? null : /onion/i.test(t) ? 'Onion' : 'Potato';
};
const wantBugs = (v: PlanView): 'Equa leaves' | 'Cabbage' | null => {
    const t = pageText(v).find(p => /making da chompy for us/i.test(p));
    return t === undefined ? null : /equa/i.test(t) ? 'Equa leaves' : 'Cabbage';
};
const wantFycie = (v: PlanView): 'Tomato' | 'Doogle leaves' | null => {
    const t = pageText(v).find(p => /roastling da chompy/i.test(p));
    return t === undefined ? null : /doogle/i.test(t) ? 'Doogle leaves' : 'Tomato';
};
const flavoursKnown = (v: PlanView) => wantRantz(v) !== null && wantBugs(v) !== null && wantFycie(v) !== null;
const needVeg = (v: PlanView, name: string | null) => name !== null && n(v, name) === 0;
const sixVeg = (v: PlanView) =>
    ['Potato', 'Onion', 'Cabbage', 'Equa leaves', 'Tomato', 'Doogle leaves'].every(w => n(v, w) > 0);
const haveAllVeg = (v: PlanView) =>
    flavoursKnown(v) && [wantRantz(v), wantBugs(v), wantFycie(v)].every(w => w !== null && n(v, w) > 0);

const chestStage = (v: PlanView) => started(v) && gave(v) && bellows(v) === 0;
const lockedNear = (v: PlanView) => nearLoc(v, /^Locked Ogre chest$/i);
const searchReady = (v: PlanView) =>
    v.state.nearbyLocs.some(l => /^Unlocked Ogre chest$/i.test(l.name) && l.options.some(o => /^search$/i.test(o)));
const lastLift = (v: PlanView) =>
    v.state.gameMessages.filter(m => /manage to lift|strain to lift/i.test(m.text)).at(-1)?.text ?? '';
const strained = (v: PlanView) => /strain to lift/i.test(lastLift(v));
const liftedLast = (v: PlanView) => /manage to lift/i.test(lastLift(v));
const RANTZ = at(2630, 2979, 3);
const BUGS = at(2640, 9390, 3);
const FYCIE = at(2649, 9392, 3);
const CHEST = at(2637, 9396, 3);
const rantz = (name: string, when: Predicate, choices?: string[]) =>
    talkTo(
        name,
        { npc: '^Rantz$', at: RANTZ },
        when,
        { maxFails: 3 },
        { option: '^talk', ...(choices && { choices }) },
    );
// Only the seasoning the family member named is gathered.
type Want = (v: PlanView) => string | null;
const vegWhen = (want: Want, item: string) => (v: PlanView) =>
    raw(v) > 0 && toldCook(v) && needVeg(v, want(v)) && want(v) === item;
const pickVeg = (name: string, item: string, want: Want, area: { x: number; z: number; radius: number }) =>
    phase(pick, { loc: item, item, count: 1, area }, { name, when: vegWhen(want, item), maxFails: 3 });
const groundVeg = (name: string, item: string, want: Want, area: { x: number; z: number; radius: number }) =>
    phase(
        pickup,
        { area, items: [{ item, count: 1 }], maxWaitTicks: 100 },
        { name, when: vegWhen(want, item), maxFails: 3 },
    );
// A wait in the area: a pickup of a Cannonball (none lies there) stands up to `ticks`, then fails and hands the turn on.
const idle = (name: string, x: number, z: number, radius: number, ticks: number, when: Predicate) =>
    phase(
        pickup,
        { area: { x, z, radius }, items: [{ item: 'Cannonball', count: 1 }], maxWaitTicks: ticks },
        { name, when, ...F(60) },
    );

export default questPlan(ID, {
    name: 'big-chompy-bird-hunting',
    description:
        'Big Chompy Bird Hunting: Rantz, knife and chisel from Bugs, ogre arrows (achey logs, wolf bones, feathers), the chest bellows, bloated toads as bait, the ogre bow, a chompy shot and cooked with the family seasonings.',
    // The quest tab and the stage items reached; hunting and bellows cycles repeat, so only these milestones count.
    progress: v =>
        progressFlags(v, ID, [
            ['bellows', w => bellows(w) > 0],
            ['bow', w => bow(w) > 0],
            ['gave', gave],
            ['flavours', flavoursKnown],
            ['raw', w => raw(w) > 0],
            ['seasoned', w => seasoned(w) > 0],
        ]),
    phases: [
        dialog('dialog', dialogOpen, { onFail: 'continue' }),
        // wolves and ogres around the swamp attack: walk out of the fight to the bait zone
        flee('retreat', { x: 2634, z: 2967 }, v => inCombat(v) && aliveChompy(v).length === 0, F(3), { tolerance: 2 }),
        // the bow shoots whatever attacks: back to the sword away from the bait so the arrows are kept
        wear(
            'wield-sword',
            ['Mithril scimitar'],
            v =>
                equipped(v, /^Ogre bow$/i) > 0 &&
                n(v, 'Mithril scimitar') > 0 &&
                bait(v).length === 0 &&
                aliveChompy(v).length === 0 &&
                deadChompy(v).length === 0 &&
                !lastIs(v, 'shoot', 'pluck'),
            F(2),
        ),
        // --- the finish ---
        rantz('deliver', v => started(v) && seasoned(v) > 0),
        interactUse(
            'cook',
            '^Raw chompy$',
            '^Ogre spit-roast$',
            at(2630, 2988, 2),
            v =>
                started(v) &&
                raw(v) > 0 &&
                toldCook(v) &&
                wantRantz(v) !== null &&
                wantFycie(v) !== null &&
                (wantBugs(v) !== null || lastIs(v, 'bugs-flavour')) &&
                (haveAllVeg(v) || sixVeg(v)),
            { maxFails: 4 },
        ),
        // seasonings, only the three named
        pickVeg('veg-potato', 'Potato', wantRantz, { x: 2641, z: 2958, radius: 6 }),
        pickVeg('veg-onion', 'Onion', wantRantz, { x: 2583, z: 2966, radius: 8 }),
        pickVeg('veg-cabbage', 'Cabbage', wantBugs, { x: 2645, z: 2958, radius: 5 }),
        groundVeg('veg-equa', 'Equa leaves', wantBugs, { x: 2646, z: 2959, radius: 14 }),
        groundVeg('veg-tomato', 'Tomato', wantFycie, { x: 2584, z: 2966, radius: 6 }),
        groundVeg('veg-doogle', 'Doogle leaves', wantFycie, { x: 2562, z: 2972, radius: 6 }),
        talkTo(
            'fycie-flavour',
            { npc: '^Fycie$', at: FYCIE },
            v => raw(v) > 0 && toldCook(v) && wantFycie(v) === null && !lastIs(v, 'fycie-flavour'),
            { maxFails: 3 },
            { option: '^talk' },
        ),
        talkTo(
            'bugs-flavour',
            { npc: '^Bugs$', at: BUGS },
            v =>
                raw(v) > 0 &&
                toldCook(v) &&
                wantBugs(v) === null &&
                wantFycie(v) !== null &&
                !lastIs(v, 'bugs-flavour'),
            { maxFails: 3 },
            { option: '^talk' },
        ),
        rantz('show-chompy', v => started(v) && raw(v) > 0 && !toldCook(v)),
        // --- the hunt ---
        // plucking leaves the Raw chompy on the ground
        phase(
            pickup,
            { area: { x: 2630, z: 2964, radius: 16 }, items: [{ item: 'Raw chompy', count: 1 }], maxWaitTicks: 50 },
            {
                name: 'take-chompy',
                when: v => started(v) && raw(v) === 0 && v.state.groundItems.some(g => /^raw chompy$/i.test(g.name)),
                ...F(3),
            },
        ),
        phase(
            interact,
            { target: 'npc', name: '^Chompy bird$', option: '^Pluck$' },
            { name: 'pluck', when: v => started(v) && raw(v) === 0 && deadChompy(v).length > 0, ...F(3) },
        ),
        // the view lags a few seconds behind the kill: let the corpse show before leaving
        idle(
            'settle-shoot',
            2630,
            2966,
            8,
            13,
            v => lastIs(v, 'shoot') && aliveChompy(v).length === 0 && deadChompy(v).length === 0,
        ),
        phase(
            combat,
            {
                target: 'Chompy bird',
                skill: 'Ranged',
                weapon: 'Ogre bow',
                ammo: 'Ogre arrow',
                loot: ['Ogre arrow'],
                area: { x: 2635, z: 2966, radius: 10 },
                food: ['Swordfish'],
                respawnWaitTicks: 120,
            },
            {
                name: 'shoot',
                when: v =>
                    hunting(v) &&
                    bow(v) > 0 &&
                    arrows(v) > 0 &&
                    (aliveChompy(v).length > 0 || bait(v).length > 0 || placedNow(v)),
                until: v => deadChompy(v).length > 0,
                ...F(8),
            },
        ),
        rantz('get-bow', v => hunting(v) && bow(v) === 0 && missed(v), [
            '^Come on, let me have a go',
            '^I.m actually quite strong',
        ]),
        itemOp(
            'place-toad',
            '^Bloated toad$',
            '^Drop$',
            v =>
                hunting(v) &&
                toads(v) > 0 &&
                bait(v).length === 0 &&
                !lastIs(v, 'place-toad') &&
                ((bow(v) > 0 && arrows(v) > 0) || (shown(v) && !missed(v))),
            F(4),
            {
                opIndex: 1,
                allowDestructiveOption: true,
                expect: 'carefully place the bloated toad',
                at: at(2634, 2967, 2),
            },
        ),
        // before the bow: the placed bait needs time for a chompy, and for Rantz to miss it
        idle(
            'wait-bait',
            2635,
            2966,
            6,
            100,
            v => hunting(v) && bow(v) === 0 && !missed(v) && (bait(v).length > 0 || placedNow(v)),
        ),
        rantz('show-toad', v => hunting(v) && toads(v) > 0 && !shown(v) && bow(v) === 0),
        // toads and bellows
        phase(
            interact,
            {
                target: 'npc',
                name: '^Swamp toad$',
                use: { item: '^Ogre bellows \\(\\d\\)$' },
                at: at(2596, 2966, 2),
            },
            {
                name: 'catch-toad',
                when: v => hunting(v) && loaded(v) > 0 && toads(v) < 3 && bait(v).length === 0,
                ...F(4),
            },
        ),
        interactUse(
            'fill-bellows',
            '^Ogre bellows$',
            '^Swamp bubbles$',
            at(2597, 2965, 2),
            v => hunting(v) && emptyBellows(v) > 0 && loaded(v) === 0 && toads(v) === 0 && bait(v).length === 0,
            F(4),
            { expect: 'collect some gas' },
        ),
        // --- the chest in the cave ---
        rantz(
            'ask-kids',
            v => started(v) && gave(v) && bellows(v) === 0 && heard(v, /ask permission before opening/i),
            ['^How do we make the chompys come', '^Ok, thanks'],
        ),
        search(
            'search-chest',
            '^Unlocked Ogre chest$',
            undefined,
            CHEST,
            undefined,
            v => chestStage(v) && searchReady(v) && !lastIs(v, 'search-chest'),
            F(4),
        ),
        // the opened chest lists Search a few seconds late
        idle(
            'wait-chest',
            2637,
            9396,
            3,
            20,
            v =>
                chestStage(v) &&
                (!searchReady(v) || lastIs(v, 'search-chest')) &&
                !strained(v) &&
                ((liftedLast(v) && !lockedNear(v)) || lastIs(v, 'unlock-chest') || lastIs(v, 'search-chest')),
        ),
        // a failed lift changes nothing the idle rail sees: step aside before the next try
        walk(
            'nudge-chest',
            { x: 2640, z: 9395 },
            v =>
                chestStage(v) &&
                lockedNear(v) &&
                strained(v) &&
                !lastIs(v, 'nudge-chest', 'nudge-chest-b') &&
                px(v) <= 2638,
            F(3),
            { tolerance: 1 },
        ),
        walk(
            'nudge-chest-b',
            { x: 2635, z: 9396 },
            v =>
                chestStage(v) &&
                lockedNear(v) &&
                strained(v) &&
                !lastIs(v, 'nudge-chest', 'nudge-chest-b') &&
                px(v) > 2638,
            F(3),
            { tolerance: 1 },
        ),
        locOp(
            'unlock-chest',
            '^Locked Ogre chest$',
            '^Unlock$',
            CHEST,
            v =>
                chestStage(v) &&
                (lockedNear(v) || pz(v) < 9000) &&
                !heard(v, /ask permission before opening/i) &&
                !lastIs(v, 'unlock-chest') &&
                (!strained(v) || lastIs(v, 'nudge-chest', 'nudge-chest-b')),
            F(8),
        ),
        rantz('give-arrows', v => early(v) && arrows(v) >= 12, ['^How do we make the chompys come', '^Ok, thanks']),
        // --- the arrows ---
        combine(
            'make-arrows',
            { use: '^Wolfbone arrowtips$', on: '^Flighted ogre arrow$', product: '^Ogre arrow$' },
            v => mayMake(v) && flights(v) > 0 && tips(v) > 0,
            { maxFails: 3 },
        ),
        combine(
            'feather-shafts',
            { use: '^Feather$', on: '^Ogre arrow shaft$', product: '^Flighted ogre arrow$' },
            v => mayMake(v) && shafts(v) > 0 && feathers(v) >= 4,
            { maxFails: 3 },
        ),
        combine(
            'chisel-bones',
            { use: '^Chisel$', on: '^Wolf bones$', product: '^Wolfbone arrowtips$' },
            v => early(v) && bones(v) > 0 && n(v, 'Chisel') > 0,
            { maxFails: 3 },
        ),
        combine(
            'cut-logs',
            { use: '^Knife$', on: '^Achey tree logs$', product: '^Ogre arrow shaft$' },
            v => mayMake(v) && logs(v) > 0 && n(v, 'Knife') > 0,
            { maxFails: 3 },
        ),
        locOp(
            'chop-achey',
            '^Achey Tree$',
            '^Chop',
            at(2626, 2974, 4),
            v =>
                (early(v) || (bow(v) > 0 && raw(v) === 0 && arrows(v) < 6)) &&
                logs(v) === 0 &&
                shaftSide(v) < (early(v) ? 12 : 8) &&
                n(v, 'Knife') > 0,
            F(4),
            { expect: 'you get some' },
        ),
        talkTo(
            'bugs-tools',
            { npc: '^Bugs$', at: BUGS },
            v => early(v) && (n(v, 'Knife') === 0 || n(v, 'Chisel') === 0),
            { maxFails: 3 },
            { option: '^talk', choices: ['^Ok, I.ll give you 10'] },
        ),
        rantz('start', v => v.quest(ID) === 'none', ['^Ok, I.ll make you some']),
    ],
});
