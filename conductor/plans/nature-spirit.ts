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
import { FOODS, PLAIN_FOOD } from '@conductor/lib/food';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    cont,
    dialogOpen,
    did,
    drop,
    fight,
    finished,
    floor,
    get,
    give,
    go,
    inBox,
    type If,
    inv,
    item,
    just,
    lastDone,
    nearLoc,
    not,
    one,
    op,
    posZ,
    questSteps,
    ran,
    readJournal,
    refit,
    saidLine,
    search,
    stage,
    started,
    talk,
    task,
    total,
    use,
    who,
    wear,
    wieldBest,
    worn,
    within,
    written,
} from '@conductor/plans/lib/quest-steps';
import { BARRIER, DUNGEON_MET } from '@conductor/lib/slayer/spots';
import { west } from '@conductor/plans/ghast-prayer';
import { against } from '@conductor/plans/lib/weapon';
import type { PlanView } from '@conductor/lib/plan';
import { attackable } from '@conductor/lib/threat';
import { fightsBot, nearNpc } from '@conductor/plans/lib/view';
import { POUCH_ID } from '@conductor/tasks/ghasts';
import wait from '@conductor/tasks/wait';
import { exact } from '@conductor/lib/intents';
import { GHOSTSPEAK } from '@conductor/plans/lib/named';

const ID = 'druidspirit';
const PP = ['quest:priestperil>=4', 'quest:priestperil>=5', 'quest:priestperil>=6', 'quest:priestperil>=8'];
const SWAMP = ['quest:druidspirit>=1'];
const MET = [...PP, ...SWAMP];
const WEAPON = against('ghast_vis');
/** Drezel's pies too: nothing asks for them. */
const FOOD = [...FOODS, ...exact(['Meat pie', 'Apple pie'], "Drezel's: nothing asks for them")];

const dungeon = posZ.gt(9800); // Drezel's mausoleum dungeon
const inGrotto = inBox(3425, 3460, 9728, 9765);
const onIsland = inBox(3434, 3446, 3330, 3344, 0);
const southBank = inBox(3430, 3452, 3316, 3329, 0);
const atLogs = within(3440, 3349, 5, 0);

// A choice menu (as against continue pages) is open.
const menuOpen: Cond = v =>
    v.state.dialog.isOpen && v.state.dialog.options.some(o => !/click here to continue/i.test(o.text));
const on = started(ID);
const messages =
    (re: RegExp): Cond =>
    v =>
        v.state.gameMessages.some(m => re.test(m.text));
const filliman: Cond = v => nearNpc(v, /^Filliman Tarlock$/);

const sickle = inv('Silver sickle');
const blessed = inv('Silver sickle(b)');
const anySickle = total(sickle, blessed);
/** No sickle, plain or blessed: a death took it, once the quest is begun with one (`start` needs it held). */
const sickleLost = all(anySickle.none, inv('Sickle mould').none);
const noAmulet = all(inv(GHOSTSPEAK).none, not(worn(/ghostspeak/i)));
const mirror = inv('Mirror');
const journal = inv('Journal');
const spell = inv('Druidic spell');
const used = inv('A used spell');
const fungi = inv('Mort myre fungi');
/**
 * What the quest hands out or has made, and how much of it to fetch. The bank stop of a leg played while this one is put
 * off banks it. What stays in the bank sends a later start back there once the pack has none (`kitBanked`).
 */
const KIT: Record<string, number> = {
    Mirror: 1,
    Journal: 1,
    'Druidic spell': 1,
    'A used spell': 1,
    'Mort myre fungi': 3,
    'Silver sickle': 1,
    'Silver sickle(b)': 1,
    // a filled one is a stack of its charges, up to 9 a fill
    'Druid pouch': 90,
};
const banked =
    (name: string): Cond =>
    v =>
        (v.bank(name) ?? 0) > 0;
const kitBanked = any(...Object.keys(KIT).map(name => all(banked(name), inv(name).none)));
const plants = total(fungi, inv('Mort myre stem'), inv('Mort myre pear'));
const pouch = inv('Druid pouch');
// A filled pouch holds one charge per point (3-9); an empty one is a single item of the same name and another id.
const pouchFilled: Cond = v => v.state.inventory.some(i => i.id === POUCH_ID);
// Ghasts walk unseen: listed by name without a level or an Attack option until the pouch makes one visible.
/** `ghast_invis`: the pouch does nothing to one that another player has made visible. */
const UNSEEN_GHAST = 1052;
const ghastNear: Cond = v => v.state.nearbyNpcs.some(n => n.id === UNSEEN_GHAST && n.reachable !== false);
// One that fights another player is not the bot's.
const ghastVisible: Cond = v =>
    v.state.nearbyNpcs.some(n => n.name === 'Ghast' && attackable(n) && (!n.inCombat || fightsBot(v, /^Ghast$/)));
/**
 * The game refuses every attack on a Ghast, visible or not, until a pouch has been filled once (`druidspirit_added_pouch`).
 * That outlasts the charges: this run's fill or use of the pouch, or after a restart the journal, tells it.
 */
const pouchMade = any(pouchFilled, did('fill').some, ran('reveal').some, written(ID, /put them into a druid pouch/));
const allThree = messages(/all three Ghasts/i);
const lastCast = (v: PlanView) =>
    v.state.gameMessages.filter(m => /cast the spell in the swamp|no suitable material/i.test(m.text)).at(-1);
/** The bloom lasts 25 ticks: after them a cast is behind, and another player had the fungus if the bot has none. */
const BLOOM_TICKS = 30;
// The latest spell message says the bloom took ("There is no suitable material" means nothing grew and the spell is kept).
const castOk: Cond = v => {
    const m = lastCast(v);
    return !!m && /cast the spell/i.test(m.text) && v.state.tick - m.tick <= BLOOM_TICKS;
};
/** Another player's bloom: the logs grow nothing new under it, and a pick counts only after a cast of the bot's own. */
const inBloom = nearLoc(/^Fungi on log$/);
/** The bot's cast is behind and it has no fungus of it: Filliman has another scroll. */
const bloomLost = all(
    // A restart has no cast of its own to go by. On the island the fungus may lie on its stone already.
    any(ran('cast-spell').some, ran('jump-in').some, all(not(onIsland), not(inBloom))),
    not(castOk),
    used.some,
    spell.none,
    fungi.none,
    blessed.none,
    v => !v.state.gameMessages.some(m => /absorb the fungus/i.test(m.text)),
);
const settling = all(castOk, atLogs, total(spell, used).some, fungi.none, not(nearLoc(/^Fungi on log$/)), blessed.none);
// After a Cast Bloom with the sickle the plants are listed 1-2 ticks later: walk, do not cast again on that view.
const sickleSettle = all(lastDone('cast-sickle'), atLogs);
const blessEv = saidLine(
    /prepare yourself for the blessings|you.re now blessed|since you got blessed|something of the faith about you/i,
);
// Filliman's ghost talk, the mirror and the journal leave these lines in the dialog history.
const ev1 = saidLine(/Don.t be silly|preposterous|pull one over|reflects the truth/i);
const ev2 = saidLine(/most peculiar thing|dysfunctional|where did I put my journal/i);
const ritualEv = saidLine(
    /everything seems to be in place|come through now into the grotto|come down into the grotto/i,
);
// No journal, spell, used spell or fungus: before the journal is found or after the stones are set.
const noQuestItems = total(journal, spell, used, fungi).none;
// Both stones set (fungus and spell gone), the journal handed over, the sickle held: only the ritual talk is left.
const stonesDone = all(noQuestItems, mirror.some, sickle.some, blessed.none, not(ritualEv));

// Where the bot has to be: on Filliman's island, or out in the swamp / at Drezel.
const needIsland = all(
    on,
    any(
        all(blessed.some, allThree),
        all(
            blessed.none,
            any(mirror.none, journal.some, all(noQuestItems, mirror.some), all(fungi.some, used.some), bloomLost),
        ),
    ),
);
const needOut = all(on, not(needIsland));
// In the swamp: off the island, out of the grotto, the ghasts not yet all dealt with.
const roam = all(not(allThree), not(onIsland), not(inGrotto));

/** The altar above Drezel's dungeon. */
const ALTAR = { x: 3415, z: 3488, level: 0 };
const atAltar = within(ALTAR.x, ALTAR.z, 4, ALTAR.level);
const BLOOM_POINTS = 80;
const prayDue = all(
    not(begun(ID)),
    anySickle.some,
    v => v.state.prayers.prayerPoints < Math.min(BLOOM_POINTS, v.level('Prayer')),
);

const drezel = who('Drezel', { x: 3438, z: 9895, tolerance: 3, met: MET });
// The island's Grotto door: Enter summons Filliman (with his talk's choices) or leads below.
const door = (name: string, when: If, ch?: string[]) => op(name, 'Grotto', 'Enter', [3440, 3336], when, { ch });
/**
 * The pouch refused, as no plant was picked after a cast of the bot's own that grew something (three from another player's
 * bloom are held): it takes one more cast and one more pick.
 */
const untold: Cond = v => {
    const refused = v.state.recentDialogs.filter(d => /not been told how/i.test(d.text.join(' '))).at(-1);
    const picked = v.state.gameMessages.filter(m => /You (pick a|take a cutting)/i.test(m.text)).at(-1);
    return !!refused && (!picked || picked.tick <= refused.tick);
};
const full: Cond = v => v.free === 0;
const PICKS = ['pick-fungi', 'pick-stem', 'pick-pear'];
/** The bloom is the bot's own: nothing but its pick has run since the cast. */
const ownBloom = just('cast-sickle', 'settle-a', 'settle-b', ...PICKS);
const pick = (name: string, loc: string, option: string) =>
    op(name, loc, option, undefined, [
        blessed.some,
        ran('cast-sickle').some,
        any(plants.lt(3), all(untold, ownBloom)),
        nearLoc(new RegExp(`^${loc}$`)),
    ]);

/**
 * The pouch is given once, as the sickle is blessed, and a death never keeps it: without it no ghast can be made visible
 * and the quest cannot be finished. The journal, read as the plan starts, tells a blessing that is behind.
 */
const pouchLost = all(on, pouch.none, not(banked('Druid pouch')), written(ID, /has blessed the silver sickle/));

export default questSteps(ID, {
    name: 'nature-spirit',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        'Nature Spirit to done: sickle (Al Kharid mould + furnace), Drezel, Mort Myre, Filliman (mirror, journal, spell), blessing, fungus ritual, grotto, blessed sickle, pouch, 3 ghasts.',
    requires: {
        'Priest in Peril done': v => v.questDone('priestperil'),
    },
    // The sickle needs a Silver bar and 10 gp for the mould. The amulet is in the bank unless a death took it (`amulet`).
    kit: [
        { item: 'Coins', count: 10 },
        { item: GHOSTSPEAK, optional: true },
    ],
    needs: [{ item: 'Silver bar' }],
    // begun, or the sickle already made (a restart after the furnace)
    needsUnless: v => v.quest(ID) !== 'none' || anySickle.ge(1)(v),
    // `bare: true` steps carry no fail options at all (no `onFail`, no failure limit), unlike this default.
    fails: { skip: true },
    until: any(finished(ID), pouchLost),
    steps: [
        readJournal(ID, 'start'),
        wear('wear-amulet', [GHOSTSPEAK], [GHOSTSPEAK, not(worn(/ghostspeak/i))], { retry: 2 }),
        // ---- after a death, here or in an earlier quest, or a put-off try: what is missing, then the way back over the Salve ----
        refit(
            undefined,
            [['Coins', 400], ['Silver bar', 1], ...Object.entries(KIT), [PLAIN_FOOD, 10]],
            [begun(ID), any(all(west, sickleLost), kitBanked)],
            [...Object.keys(KIT), 'Sickle mould', 'Silver bar', GHOSTSPEAK],
        ),
        bank('arm', undefined, { take: [WEAPON] }, [
            begun(ID),
            west,
            v => v.held(WEAPON) === 0,
            v => v.runs('arm') === 0,
        ]),
        talk('amulet', who('Father Urhney', { x: 3235, z: 3153, tolerance: 2 }), [west, noAmulet], {
            ch: ["I've lost the amulet"],
        }),
        buy(
            'bar',
            'Silver merchant',
            { x: 2658, z: 3316 },
            [{ item: 'Silver bar', count: 1, maxUnitPrice: 200 }],
            [begun(ID), west, sickleLost, '!Silver bar'],
            undefined,
            // one on the shelf, one back in 1,000 ticks
            { patience: 1_050 },
        ),
        go('back-to-barrier', BARRIER.at, [on, west, anySickle.some], {
            tol: 2,
            p: { met: DUNGEON_MET },
            // nothing else is open to it on this side of the river
            retry: 3,
        }),
        // A menu the guard declined stays open (the Nature Spirit's sickle questions): "Ok thanks" closes it.
        cont('menu', menuOpen, { ch: ['^Ok,? thanks'] }),
        cont('dialog', [dialogOpen, not(menuOpen)]),
        // Inventory slots run short: the bowl (the Mirror is under it), emptied pie dishes and rotten food are junk.
        drop('junk-bowl', ['Washing bowl'], ['Washing bowl', mirror.some]),
        drop('junk-dish', ['Pie dish'], 'Pie dish'),
        drop('junk-rot', ['Rotten food'], 'Rotten food'),
        // ---- the grotto (underground): the Nature Spirit ----
        // The first talk (the transformation) ends in a menu of sickle questions: answer it with "Ok thanks"; the second
        // (the sickle) and the last (the reward) are plain conversations, so a failed first try falls through to them.
        stage(
            inGrotto,
            op(
                'grotto-talk-menu',
                'Grotto',
                'Search',
                [3441, 9738, 2, 0],
                [blessed.none, not(allThree), not(saidLine(/transformation is complete/i))],
                { ch: ['^Ok,? thanks'] },
            ),
            op(
                'grotto-talk',
                'Grotto',
                'Search',
                [3441, 9738, 2, 0],
                [any(blessed.none, allThree), not(just('grotto-talk'))],
                { skip: 4 },
            ),
            // The interact ends in a gap of the talk (the blessing, the pouch, the reward): its next page is a few ticks off.
            task('after-talk', wait, { ticks: 10 }, just('grotto-talk'), { until: dialogOpen }),
            op('grotto-exit', 'Grotto', 'Exit', [3442, 9734, 1, 0], [blessed.some, not(allThree)]),
        ),
        // ---- the ghasts: a filled pouch makes the one that attacks visible ----
        // At the logs each of cast, fill, `reveal` and the fight is all there is to do: tried again, as a skip would end the plan.
        stage(
            blessed.some,
            // `reveal` starts the fight, which the bot answers with what it wields
            wieldBest('wield', WEAPON, undefined, { retry: 2 }),
            // as far as `reveal` follows one: outside its area the fight walks off, and the ghast heals and is unseen again
            fight('ghasts', 'Ghast', [3436, 3350, 40], [ghastVisible, pouchMade, roam], {
                p: {
                    level: 30,
                    skill: 'Strength',
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    maxLevelGap: 20,
                    respawnWaitTicks: 60,
                },
                pray: true,
                // the next one is unseen until the pouch is used on it: nothing to wait for
                until: any(allThree, not(ghastVisible)),
                retryUnhurt: 6,
            }),
            // Using the filled pouch on an unseen Ghast turns it visible and binds it to the bot.
            give('reveal', 'Ghast', 'Druid pouch', undefined, [pouchFilled, not(ghastVisible), ghastNear, roam], {
                // the ghast may walk on before the bot is there
                retry: 8,
                npcId: UNSEEN_GHAST,
            }),
            item('fill', 'Druid pouch', 'Fill', [pouch.some, not(pouchFilled), plants.ge(3), not(untold)], {
                expect: 'natures harvests',
                retry: 6,
            }),
            // The pick after the refused pouch needs a slot; the plants it is for are held already.
            ...['fungi', 'stem', 'pear'].map(plant =>
                drop(
                    `spare-${plant}`,
                    [{ item: `Mort myre ${plant}`, count: 1 }],
                    [untold, full, inv(`Mort myre ${plant}`).some],
                ),
            ),
            pick('pick-fungi', 'Fungi on log', 'Pick'),
            pick('pick-stem', 'Budding branch', 'Take-cutting'),
            pick('pick-pear', 'A golden pear bush', 'Pick'),
            item(
                'cast-sickle',
                'Silver sickle(b)',
                'Cast Bloom',
                [
                    pouch.some,
                    not(pouchFilled),
                    any(plants.lt(3), untold),
                    atLogs,
                    not(inBloom),
                    not(allThree),
                    not(sickleSettle),
                ],
                { retry: 6 },
            ),
            go(
                'to-logs-2',
                [3440, 3349],
                [not(allThree), not(atLogs), not(onIsland), not(inGrotto), not(dungeon), not(west)],
                {
                    tol: 2,
                    p: { met: MET },
                    bare: true,
                },
            ),
            // Ghasts come by and attack; the ticks end a wait where none does.
            task('next-ghast', wait, { ticks: 200 }, [pouchFilled, atLogs, not(ghastVisible), not(ghastNear), roam], {
                until: any(ghastNear, ghastVisible),
            }),
        ),
        // ---- the ritual and the grotto entrance (on the island) ----
        stage(
            onIsland,
            door('finish-enter', allThree),
            door('grotto-enter', [any(ritualEv, lastDone('puzzle')), blessed.none, sickle.some]),
            search(
                'search-tree',
                'Grotto tree',
                [3438, 3340, 2],
                [
                    mirror.some,
                    journal.none,
                    noQuestItems,
                    not(ritualEv),
                    blessed.none,
                    not(saidLine(/My journal! That should help|It.s all coming back/i)),
                    not(messages(/seems to absorb the/i)),
                ],
                { expect: 'tome|journal|knot', skip: 2 },
            ),
            talk('puzzle', who('Filliman Tarlock', [3440, 3335]), [stonesDone, filliman, not(just('puzzle'))], {
                ch: ['solved the puzzle'],
            }),
            door('summon-ritual', [stonesDone, not(filliman)], ['^Ok, thanks']),
            talk('spell-again', who('Filliman Tarlock', [3440, 3335]), [bloomLost, filliman], {
                ch: ['another bloom scroll'],
            }),
            door('summon-spell', [bloomLost, not(filliman)], ['another bloom scroll']),
            use(
                'spirit-stone',
                'A used spell',
                'Stone',
                [3440, 3334, 2],
                [fungi.none, used.some, mirror.some, journal.none],
                { on: [3441, 3336] },
            ),
            use('nature-stone', 'Mort myre fungi', 'Stone', [3440, 3334, 2], [fungi.some, mirror.some], {
                on: [3439, 3336],
            }),
            // ---- Filliman: mirror, journal, the spell ----
            stage(
                [journal.some, mirror.some],
                give('journal', 'Filliman Tarlock', 'Journal', undefined, [filliman, ev2], { ch: ['How can I help'] }),
                give('mirror', 'Filliman Tarlock', 'Mirror', undefined, [filliman, ev1, not(ev2)]),
                door('ghost-talk', [not(ev1), not(ev2)], ['wearing an amulet', '^Ok, thanks']),
            ),
            door('summon', [not(filliman), journal.some, any(ev1, ev2)], []),
            ...['mirror-pickup', 'mirror-pickup-2'].map(name =>
                get(
                    name,
                    [3437, 3337, 3],
                    [{ item: 'Washing bowl' }, { item: 'Mirror' }],
                    [on, mirror.none, blessed.none],
                ),
            ),
        ),
        // ---- crossing the stones ----
        // After a jump the view of the position lags: walk on from wherever the jump left the bot (a failed jump is
        // jumped again, the walk failing with no path across the water).
        go('after-jump-in', [3440, 3336], [just('jump-in'), needIsland], { tol: 3, p: { met: MET } }),
        go('after-jump-out', [3441, 3327], [just('jump-out'), needOut], { tol: 1, p: { met: MET } }),
        op('jump-in', 'Bridge', 'Jump', [3441, 3328], [needIsland, southBank], { skip: 12 }),
        op('jump-out', 'Bridge', 'Jump', [3440, 3332], [needOut, onIsland], { skip: 12 }),
        go(
            'to-bank',
            [3441, 3327],
            [needIsland, not(west), not(onIsland), not(southBank), not(inGrotto), not(dungeon), floor(0)],
            { tol: 1, p: { met: MET }, bare: true },
        ),
        // ---- Drezel's blessing, then the logs ----
        item('cast-spell', 'Druidic spell', 'Cast', [spell.some, blessEv, atLogs, not(castOk), not(inBloom)], {
            expect: 'cast the spell',
            skip: 4,
        }),
        op('pick-first', 'Fungi on log', 'Pick', undefined, [blessed.none, fungi.none, used.some, inBloom]),
        task(
            'bloom-over',
            wait,
            { ticks: BLOOM_TICKS },
            [any(spell.some, blessed.some), atLogs, inBloom, not(allThree)],
            {
                until: not(inBloom),
            },
        ),
        // The client shows the bloom (and the new inventory) 3 ticks after the cast and the bloom lasts 25: walk between
        // two tiles beside the logs instead of re-casting on the stale inventory, until the Fungi on log is listed.
        go('settle-a', [3440, 3352], [any(settling, sickleSettle), posZ.le(3350)], {
            tol: 1,
            p: { met: MET },
            bare: true,
        }),
        go('settle-b', [3440, 3349], [any(settling, sickleSettle), posZ.ge(3351)], {
            tol: 1,
            p: { met: MET },
            bare: true,
        }),
        go('to-logs', [3440, 3349], [spell.some, blessEv, not(atLogs), not(onIsland), not(dungeon), not(west)], {
            tol: 2,
            p: { met: MET },
            bare: true,
        }),
        talk('bless', drezel, [spell.some, not(blessEv), not(onIsland)], { skip: 4 }),
        // ---- the sickle errand (Al Kharid) ----
        use('craft-sickle', 'Silver bar', 'Furnace', [3274, 3184, 3], [anySickle.none, 'Silver bar', 'Sickle mould'], {
            ch: ['Silver sickle'],
            retry: 3,
        }),
        buy(
            'mould',
            'Dommik',
            { x: 3322, z: 3194 },
            one('Sickle mould'),
            [anySickle.none, 'Silver bar', '!Sickle mould'],
            {
                bare: true,
            },
        ),
        // ---- Drezel, the barrier, the swamp ----
        op('pass', 'Holy barrier', 'Pass-through', [3440, 9889, 2], [on, dungeon, not(inGrotto), anySickle.some], {
            expect: 'pass through the holy barrier',
            skip: 4,
        }),
        // Bloom, cast with the blessed sickle, costs prayer points: a top-up on the way, once the sickle is made.
        op('pray', 'Altar', 'Pray-at', undefined, [prayDue, atAltar], { skip: 2 }),
        go('to-altar', ALTAR, [prayDue, not(atAltar)], { tol: 2, p: { met: PP }, skip: 2 }),
        talk('start', drezel, [not(begun(ID)), anySickle.some], {
            ch: ['anything else interesting', 'what is it', 'go and look for him', "I'm sure"],
            retry: 3,
        }),
    ],
    // The quest tab and the key items and events of the quest in order; the food and the fungi picked are not progress.
    progress: v =>
        [
            v.quest(ID),
            mirror.some(v) ? 'mirror' : '',
            journal.some(v) ? 'journal' : '',
            total(spell, used).some(v) ? 'spell' : '',
            anySickle.some(v) ? (blessed.some(v) ? 'blessed-sickle' : 'sickle') : '',
            pouchFilled(v) ? 'pouch' : '',
            allThree(v) ? 'ghasts' : '',
            // A cast of the sickle changes only the prayer points: without them a few that grow nothing end the plan as idle.
            all(blessed.some, not(pouchFilled), not(allThree), atLogs)(v) ? `cast ${v.state.prayers.prayerPoints}` : '',
            inGrotto(v) ? 'grotto' : '',
        ].join('|'),
});
