// Nature Spirit (server scripts: quests/quest_druidspirit/scripts/*.rs2, areas/area_mausoleum/scripts/drezel.rs2,
// skill_crafting/scripts/jewellery/jewellery.rs2). Needs Priest in Peril at stage 61 (one more Drezel talk after the
// quest), the Wolfbane dagger held, a Ghostspeak amulet worn, Crafting 18, a Silver bar, ~10 gp and melee gear + food.
//   * Al Kharid: Sickle mould (Dommik, 10 gp), Silver bar on the furnace -> Silver sickle.
//   * Drezel (Paterdomus dungeon): "anything else interesting" starts it (stage 5; 3 meat + 3 apple pies).
//   * Holy barrier -> Mort Myre gate (3443,3458, open once started) -> south bank (3441,3328) -> the stepping stones
//     "Bridge" Jump onto Filliman's island (agility roll, a failure drops into the water for 2-7 HP and back).
//   * Island (3440,3337 grotto door): Washing bowl (3437,3337) -> Mirror, Search the Grotto tree -> Journal, the door
//     summons Filliman (ghost talk -> 20, Mirror -> 25, Journal -> 30, "How can I help" -> Druidic spell, 35).
//   * Drezel blesses (40) -> cast the spell beside rotting logs (3439,3348) -> Pick the Fungi on log (50, the bloom lasts
//     25 ticks) -> back on the island: fungi on the nature Stone (3439,3336), the used spell on the spirit Stone
//     (3441,3336), stand on the faith Stone (3440,3335) and tell Filliman "I've solved the puzzle" (60).
//   * Grotto door Enter -> underground grotto (3441,9740): Filliman becomes the Nature Spirit (70), the sickle is
//     blessed (75) and a Druid pouch given. Cast Bloom with the blessed sickle in the swamp, pick 3 plants, Fill the
//     pouch; an invisible Ghast that attacks uses a charge and turns visible; kill 3 (the ghast-3 line), then the
//     Nature Spirit again for the reward.
// Stages are read from held items, position, nearby locs/NPCs and dialog/message history (the quest tab shows only
// none/started/done). Walk tokens: priestperil >= 4/5/6/8 for the temple, druidspirit >= 1 for the Mort Myre gate.
import { phase, type Predicate, type PlanView } from '@conductor/lib/plan';
import {
    at,
    buy,
    dialog,
    F,
    interactUse,
    itemOp,
    locOp,
    one,
    search,
    talkTo,
    tile,
    walk,
    type Opts,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    dialogOpen,
    has,
    lastDone,
    lastIs,
    lvl,
    near,
    nearLoc as locNear,
    nearNpc,
    pz,
    saidLine as dialogs,
    started as questStarted,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';

const ID = 'druidspirit';
const PP = ['quest:priestperil>=4', 'quest:priestperil>=5', 'quest:priestperil>=6', 'quest:priestperil>=8'];
const SWAMP = ['quest:druidspirit>=1'];
const MET = [...PP, ...SWAMP];
const FOOD = ['Swordfish', 'Meat pie', 'Apple pie'];

const dungeon = (v: PlanView) => pz(v) > 9800; // Drezel's mausoleum dungeon
const inGrotto = (v: PlanView) => box(v, 3425, 3460, 9728, 9765);
const onIsland = (v: PlanView) => box(v, 3434, 3446, 3330, 3344, 0);
const southBank = (v: PlanView) => box(v, 3430, 3452, 3316, 3329, 0);
const atLogs = (v: PlanView) => near(v, 3440, 3349, 5, 0);

// A choice menu (as against continue pages) is open.
const menuOpen = (v: PlanView) =>
    v.state.dialog.isOpen && v.state.dialog.options.some(o => !/click here to continue/i.test(o.text));
const started = (v: PlanView) => questStarted(v, ID);
const none = (v: PlanView) => v.quest(ID) === 'none';
const messages = (v: PlanView, re: RegExp) => v.state.gameMessages.some(m => re.test(m.text));
const filliman = (v: PlanView) => nearNpc(v, /^Filliman Tarlock$/);

const sickle = (v: PlanView) => v.inv('Silver sickle');
const blessed = (v: PlanView) => v.inv('Silver sickle(b)');
const anySickle = (v: PlanView) => sickle(v) + blessed(v);
const mirror = (v: PlanView) => v.inv('Mirror');
const journal = (v: PlanView) => v.inv('Journal');
const spell = (v: PlanView) => v.inv('Druidic spell');
const used = (v: PlanView) => v.inv('A used spell');
const fungi = (v: PlanView) => v.inv('Mort myre fungi');
const plants = (v: PlanView) => fungi(v) + v.inv('Mort myre stem') + v.inv('Mort myre pear');
const pouch = (v: PlanView) => v.inv('Druid pouch');
// A filled pouch holds one charge per point (3-9); an empty one is a single item of the same name.
const pouchFilled = (v: PlanView) => pouch(v) >= 2 || (pouch(v) === 1 && messages(v, /two Ghasts/i));
// Ghasts walk unseen: listed by name without a level or an Attack option until the pouch makes one visible.
const ghastNear = (v: PlanView) => v.state.nearbyNpcs.some(n => n.name === 'Ghast' && n.reachable !== false);
const ghastVisible = (v: PlanView) =>
    v.state.nearbyNpcs.some(n => n.name === 'Ghast' && n.options.some(o => /^attack$/i.test(o)));
const allThree = (v: PlanView) => messages(v, /all three Ghasts/i);
// The latest spell message says the bloom took ("There is no suitable material" means nothing grew and the spell is kept).
const castOk = (v: PlanView) =>
    /cast the spell in the swamp/i.test(
        v.state.gameMessages.filter(m => /cast the spell in the swamp|no suitable material/i.test(m.text)).at(-1)
            ?.text ?? '',
    );
const settling = (v: PlanView) =>
    castOk(v) &&
    atLogs(v) &&
    spell(v) + used(v) > 0 &&
    fungi(v) === 0 &&
    !locNear(v, /^Fungi on log$/) &&
    blessed(v) === 0;
// After a Cast Bloom with the sickle the plants are listed 1-2 ticks later: walk, do not cast again on that view.
const sickleSettle = (v: PlanView) => lastDone(v, 'cast-sickle') && atLogs(v);
const blessEv = (v: PlanView) =>
    dialogs(
        v,
        /prepare yourself for the blessings|you.re now blessed|since you got blessed|something of the faith about you/i,
    );
// Filliman's ghost talk, the mirror and the journal leave these lines in the dialog history.
const ev1 = (v: PlanView) => dialogs(v, /Don.t be silly|preposterous|pull one over|reflects the truth/i);
const ev2 = (v: PlanView) => dialogs(v, /most peculiar thing|dysfunctional|where did I put my journal/i);
const ritualEv = (v: PlanView) =>
    dialogs(v, /everything seems to be in place|come through now into the grotto|come down into the grotto/i);
// No journal, spell, used spell or fungus: before the journal is found or after the stones are set.
const bare = (v: PlanView) => journal(v) + spell(v) + used(v) + fungi(v) === 0;

// Where the bot has to be: on Filliman's island, or out in the swamp / at Drezel.
const needIsland = (v: PlanView) =>
    started(v) &&
    (blessed(v) > 0
        ? allThree(v)
        : mirror(v) === 0 || journal(v) > 0 || (bare(v) && mirror(v) > 0) || (fungi(v) > 0 && used(v) > 0));
const needOut = (v: PlanView) => started(v) && !needIsland(v);

const C = { onFail: 'continue' } as const;
const drezel = { npc: '^Drezel$', at: { x: 3438, z: 9895, tolerance: 3, met: MET } };
// The island's Grotto door: Enter summons Filliman (with his talk's choices) or leads below.
const door = (name: string, when: Predicate, choices?: string[]) =>
    locOp(name, '^Grotto$', '^Enter$', at(3440, 3336), when, C, choices && { choices });
const stone = (name: string, x: number, z: number, item: string, when: Predicate) =>
    interactUse(name, item, '^Stone$', at(3440, 3334, 2), when, C, { tile: tile(x, z) });
const grotto = (name: string, when: Predicate, opts: Opts, choices?: string[]) =>
    locOp(name, '^Grotto$', '^Search$', at(3441, 9738, 2, 0), when, opts, choices && { choices });
const drop = (name: string, item: string, when: Predicate) => phase(items, { drop: [{ item }] }, { name, when, ...C });
const pick = (name: string, loc: string, option: string) =>
    locOp(name, loc, option, undefined, v => blessed(v) > 0 && plants(v) < 3 && locNear(v, new RegExp(loc)), C);
// Two identical phases: a second pickup try under its own name.
const mirrorPickup = (name: string) =>
    phase(
        pickup,
        { area: { x: 3437, z: 3337, radius: 3 }, items: [{ item: 'Washing bowl' }, { item: 'Mirror' }] },
        { name, when: v => onIsland(v) && started(v) && mirror(v) === 0 && blessed(v) === 0, ...C },
    );

export default questPlan(ID, {
    name: 'nature-spirit',
    description:
        'Nature Spirit to done: sickle (Al Kharid mould + furnace), Drezel, Mort Myre, Filliman (mirror, journal, spell), blessing, fungus ritual, grotto, blessed sickle, pouch, 3 ghasts.',
    requires: {
        'Priest in Peril done (Wolfbane held)': v =>
            v.questDone('priestperil') &&
            v.inv('Wolfbane') + v.state.equipment.filter(e => /wolfbane/i.test(e.name)).length > 0,
        'Ghostspeak amulet worn': v => v.state.equipment.some(e => /ghostspeak/i.test(e.name)),
    },
    phases: [
        // A menu the guard declined stays open (the Nature Spirit's sickle questions): "Ok thanks" closes it.
        dialog('menu', v => menuOpen(v), C, { choices: ['^Ok,? thanks'] }),
        dialog('dialog', v => dialogOpen(v) && !menuOpen(v), C),
        // Inventory slots run short: the bowl (the Mirror is under it), emptied pie dishes and rotten food are junk.
        drop('junk-bowl', '^Washing bowl$', v => has(v, 'Washing bowl') && mirror(v) > 0),
        drop('junk-dish', '^Pie dish$', v => has(v, 'Pie dish')),
        drop('junk-rot', '^Rotten food$', v => has(v, 'Rotten food')),
        // ---- the grotto (underground): the Nature Spirit ----
        // The first talk (the transformation) ends in a menu of sickle questions: answer it with "Ok thanks"; the second
        // (the sickle) and the last (the reward) are plain conversations, so a failed first try falls through to them.
        grotto(
            'grotto-talk-menu',
            v => inGrotto(v) && blessed(v) === 0 && !allThree(v) && !dialogs(v, /transformation is complete/i),
            C,
            ['^Ok,? thanks'],
        ),
        grotto('grotto-talk', v => inGrotto(v) && (blessed(v) === 0 || allThree(v)) && !lastIs(v, 'grotto-talk'), F(4)),
        // The talk's pages (the blessing, the pouch, the reward) are still being clicked through when the interact ends.
        dialog('after-talk', v => inGrotto(v) && lastIs(v, 'grotto-talk'), C),
        locOp(
            'grotto-exit',
            '^Grotto$',
            '^Exit$',
            at(3442, 9734, 1, 0),
            v => inGrotto(v) && blessed(v) > 0 && !allThree(v),
            C,
        ),
        // ---- the ghasts: a filled pouch makes the one that attacks visible ----
        phase(
            combat,
            {
                target: 'Ghast',
                level: 30,
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 3436, z: 3350, radius: 16 },
                food: FOOD,
                eatBelow: 0.5,
                maxLevelGap: 20,
                respawnWaitTicks: 60,
            },
            {
                name: 'ghasts',
                when: v => blessed(v) > 0 && ghastVisible(v) && !allThree(v) && !onIsland(v) && !inGrotto(v),
                until: v => allThree(v),
                onFail: 'continue',
                maxFails: 6,
            },
        ),
        // Using the filled pouch on an unseen Ghast turns it visible and binds it to the bot.
        phase(
            interact,
            { target: 'npc', name: '^Ghast$', use: { item: '^Druid pouch$' } },
            {
                name: 'reveal',
                when: v =>
                    blessed(v) > 0 &&
                    pouchFilled(v) &&
                    !ghastVisible(v) &&
                    ghastNear(v) &&
                    !allThree(v) &&
                    !onIsland(v) &&
                    !inGrotto(v),
                onFail: 'continue',
                maxFails: 8,
            },
        ),
        itemOp(
            'fill',
            '^Druid pouch$',
            '^Fill$',
            v => blessed(v) > 0 && pouch(v) >= 1 && !pouchFilled(v) && plants(v) >= 3,
            C,
            { expect: 'natures harvests' },
        ),
        pick('pick-fungi', '^Fungi on log$', '^Pick$'),
        pick('pick-stem', '^Budding branch$', '^Take-cutting$'),
        pick('pick-pear', '^A golden pear bush$', '^Pick$'),
        itemOp(
            'cast-sickle',
            '^Silver sickle\\(b\\)$',
            '^Cast Bloom$',
            v =>
                blessed(v) > 0 &&
                pouch(v) >= 1 &&
                !pouchFilled(v) &&
                plants(v) < 3 &&
                atLogs(v) &&
                !allThree(v) &&
                !sickleSettle(v),
            F(6),
        ),
        walk(
            'to-logs-2',
            { x: 3440, z: 3349 },
            v => blessed(v) > 0 && !allThree(v) && !atLogs(v) && !onIsland(v) && !inGrotto(v),
            undefined,
            { tolerance: 2, met: MET },
        ),
        // ---- the ritual and the grotto entrance (on the island) ----
        door('finish-enter', v => onIsland(v) && allThree(v)),
        door(
            'grotto-enter',
            v => onIsland(v) && (ritualEv(v) || lastDone(v, 'puzzle')) && blessed(v) === 0 && sickle(v) > 0,
        ),
        search(
            'search-tree',
            '^Grotto tree$',
            undefined,
            at(3438, 3340, 2),
            'tome|journal|knot',
            v =>
                onIsland(v) &&
                mirror(v) > 0 &&
                journal(v) === 0 &&
                bare(v) &&
                !ritualEv(v) &&
                blessed(v) === 0 &&
                !dialogs(v, /My journal! That should help|It.s all coming back/i) &&
                !messages(v, /seems to absorb the/i),
            F(2),
        ),
        talkTo(
            'puzzle',
            { npc: '^Filliman Tarlock$', at: at(3440, 3335) },
            v => stonesDone(v) && filliman(v) && !lastIs(v, 'puzzle'),
            C,
            { choices: ['solved the puzzle'] },
        ),
        door('summon-ritual', v => stonesDone(v) && !filliman(v), ['^Ok, thanks']),
        stone(
            'spirit-stone',
            3441,
            3336,
            '^A used spell$',
            v => onIsland(v) && fungi(v) === 0 && used(v) > 0 && mirror(v) > 0 && journal(v) === 0,
        ),
        stone('nature-stone', 3439, 3336, '^Mort myre fungi$', v => onIsland(v) && fungi(v) > 0 && mirror(v) > 0),
        // ---- Filliman: mirror, journal, the spell ----
        phase(
            interact,
            { target: 'npc', name: '^Filliman Tarlock$', use: { item: '^Journal$' }, choices: ['How can I help'] },
            {
                name: 'journal',
                when: v => onIsland(v) && filliman(v) && journal(v) > 0 && mirror(v) > 0 && ev2(v),
                onFail: 'continue',
            },
        ),
        phase(
            interact,
            { target: 'npc', name: '^Filliman Tarlock$', use: { item: '^Mirror$' } },
            {
                name: 'mirror',
                when: v => onIsland(v) && filliman(v) && journal(v) > 0 && mirror(v) > 0 && ev1(v) && !ev2(v),
                onFail: 'continue',
            },
        ),
        door('ghost-talk', v => onIsland(v) && journal(v) > 0 && mirror(v) > 0 && !ev1(v) && !ev2(v), [
            'wearing an amulet',
            '^Ok, thanks',
        ]),
        door('summon', v => onIsland(v) && !filliman(v) && journal(v) > 0 && (ev1(v) || ev2(v)), []),
        mirrorPickup('mirror-pickup'),
        mirrorPickup('mirror-pickup-2'),
        // ---- crossing the stones ----
        // After a jump the view of the position lags: walk on from wherever the jump left the bot (a failed jump is
        // jumped again, the walk failing with no path across the water).
        walk('after-jump-in', { x: 3440, z: 3336 }, v => lastIs(v, 'jump-in') && needIsland(v), C, {
            tolerance: 3,
            met: MET,
        }),
        walk('after-jump-out', { x: 3441, z: 3327 }, v => lastIs(v, 'jump-out') && needOut(v), C, {
            tolerance: 1,
            met: MET,
        }),
        locOp('jump-in', '^Bridge$', '^Jump$', at(3441, 3328), v => needIsland(v) && southBank(v), F(12)),
        locOp('jump-out', '^Bridge$', '^Jump$', at(3440, 3332), v => needOut(v) && onIsland(v), F(12)),
        walk(
            'to-bank',
            { x: 3441, z: 3327 },
            v => needIsland(v) && !onIsland(v) && !southBank(v) && !inGrotto(v) && !dungeon(v) && lvl(v) === 0,
            undefined,
            { tolerance: 1, met: MET },
        ),
        // ---- Drezel's blessing, then the logs ----
        itemOp(
            'cast-spell',
            '^Druidic spell$',
            '^Cast$',
            v => spell(v) > 0 && blessEv(v) && atLogs(v) && !castOk(v),
            F(4),
            { expect: 'cast the spell' },
        ),
        locOp(
            'pick-first',
            '^Fungi on log$',
            '^Pick$',
            undefined,
            v => blessed(v) === 0 && fungi(v) === 0 && locNear(v, /^Fungi on log$/),
            C,
        ),
        // The client shows the bloom (and the new inventory) 3 ticks after the cast and the bloom lasts 25: walk between
        // two tiles beside the logs instead of re-casting on the stale inventory, until the Fungi on log is listed.
        walk('settle-a', { x: 3440, z: 3352 }, v => (settling(v) || sickleSettle(v)) && pz(v) <= 3350, undefined, {
            tolerance: 1,
            met: MET,
        }),
        walk('settle-b', { x: 3440, z: 3349 }, v => (settling(v) || sickleSettle(v)) && pz(v) >= 3351, undefined, {
            tolerance: 1,
            met: MET,
        }),
        walk(
            'to-logs',
            { x: 3440, z: 3349 },
            v => spell(v) > 0 && blessEv(v) && !atLogs(v) && !onIsland(v) && !dungeon(v),
            undefined,
            { tolerance: 2, met: MET },
        ),
        talkTo('bless', drezel, v => spell(v) > 0 && !blessEv(v) && !onIsland(v), F(4)),
        // ---- the sickle errand (Al Kharid) ----
        interactUse(
            'craft-sickle',
            '^Silver bar$',
            '^Furnace$',
            at(3274, 3184, 3),
            v => anySickle(v) === 0 && has(v, 'Silver bar') && has(v, 'Sickle mould'),
            { maxFails: 3 },
            { choices: ['Silver sickle'] },
        ),
        buy(
            'mould',
            'Dommik',
            { x: 3322, z: 3194 },
            one('Sickle mould'),
            v => anySickle(v) === 0 && v.inv('Sickle mould') === 0,
        ),
        // ---- Drezel, the barrier, the swamp ----
        locOp(
            'pass',
            '^Holy barrier$',
            '^Pass-through$',
            at(3440, 9889, 2),
            v => started(v) && dungeon(v) && !inGrotto(v) && anySickle(v) > 0,
            F(4),
            { expect: 'pass through the holy barrier' },
        ),
        talkTo(
            'start',
            drezel,
            v => none(v) && anySickle(v) > 0,
            { maxFails: 3 },
            {
                choices: ['anything else interesting', 'what is it', 'go and look for him', "I'm sure"],
            },
        ),
    ],
    // The quest tab and the key items and events of the quest in order; the food and the fungi picked are not progress.
    progress: v =>
        [
            v.quest(ID),
            mirror(v) > 0 ? 'mirror' : '',
            journal(v) > 0 ? 'journal' : '',
            spell(v) + used(v) > 0 ? 'spell' : '',
            anySickle(v) > 0 ? (blessed(v) > 0 ? 'blessed-sickle' : 'sickle') : '',
            pouchFilled(v) ? 'pouch' : '',
            allThree(v) ? 'ghasts' : '',
            inGrotto(v) ? 'grotto' : '',
        ].join('|'),
});

// Both stones set (fungus and spell gone), the journal handed over, the sickle held: only the ritual talk is left.
function stonesDone(v: PlanView): boolean {
    return onIsland(v) && bare(v) && mirror(v) > 0 && sickle(v) > 0 && blessed(v) === 0 && !ritualEv(v);
}
