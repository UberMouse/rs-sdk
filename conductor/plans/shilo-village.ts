// Shilo Village (quest id zombiequeen; server/content/scripts/quests/quest_zombiequeen, areas/area_karamja/scripts/trufitus.rs2),
// start to done. Jungle Potion must be done (varp 175 = 12 in the start save).
// Stages: 1 Trufitus (Wampum belt on him); 4 dig the Mound of earth at (2921,2999) with a spade; 5 lit candle on the fissure; 6 rope on
// it; 7 crawl in (Agility 32); 8 leave the temple (waterfall path, either outcome puts the bot outside); 9 Cairn island rocks
// (2762,2990) after the tattered scroll was READ (Agility 32); 10 bone key on the hidden doors (2917,3090); 11 gate with the Beads of the
// Dead worn; 12 three Bones on the tomb doors; Nazastarool in three forms at the dolmen (2892,9487); 14 corpse; 15 corpse on the dolmen
// in Bervirius' tomb (2766,9364).
// Temple (underground x 2880-2950): the 146 half (z>=9344) holds the rubble to the 145 half (z<9344) with the gallows (Zadimus corpse),
// the sacks (crumpled scroll) and the loose rocks (tattered scroll). The raft table is never touched (one failed roll kills it).
import { chebyshev } from '@conductor/lib/util';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    type Count,
    dialogOpen,
    did,
    fight,
    give,
    go,
    inv,
    item,
    just,
    lastDone,
    mix,
    nearLoc,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    ran,
    saidLine,
    stage,
    started,
    talk,
    tally,
    task,
    total,
    use,
    wear,
    who,
    within,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { nearNpc, px, pz } from '@conductor/plans/lib/view';
import type combat from '@conductor/tasks/combat';
import prayer from '@conductor/tasks/prayer';
import type { z } from 'zod/v4';

const ID = 'zombiequeen';
const on = started(ID);
const surface = posZ.lt(6000);
const temple = all(posX.gt(2870), posX.lt(2960), posZ.ge(9270), posZ.lt(9420));
const temple146 = all(temple, posZ.ge(9344));
const temple145 = all(temple, posZ.lt(9344));
const berv = all(posX.lt(2830), posZ.ge(9340), posZ.lt(9420));
const rash = all(posX.gt(2870), posX.lt(2960), posZ.ge(9440), posZ.lt(9560));
const onIsle = all(posX.le(2776), posZ.le(2992), posZ.ge(2960));
const wornBeads = worn(/^beads of the dead$/i);
const undeadClose: Cond = v =>
    v.state.nearbyNpcs.some(n => /^Undead One$/i.test(n.name) && chebyshev(n, { x: px(v), z: pz(v) }) <= 7);
const nazastarool: Cond = v => nearNpc(v, /^Nazastarool$/i);

const corpse = inv('Rashiliya corpse');
const key = inv('Bone key');
const shard = inv('Bone shard');
const zbones = inv('Zadimus corpse');
const tatt = inv('Tattered scroll');
const crum = inv('Crumpled scroll');
const pommel = inv('Sword pommel');
const bbeads = inv('Bone beads');
const beadsHeld = tally(v => v.inv('Beads of the dead') + (wornBeads(v) ? 1 : 0));
// the Bervirius tomb was visited once the pommel (or what it became) is held
const bervDone = total(pommel, bbeads, beadsHeld).some;
const keyOrShard = total(key, shard, zbones);

// On the mainland with the crawl into Bervirius' tomb still to do: the rocks at (2794,2979) are climbed west (Agility 15, a fall
// puts the bot back east), then the log bridge (2776-2781,2979) leads to Cairn Isle; the crawl rocks stand at (2762,2990) on its north edge.
const needCrawl = all(
    surface,
    tatt.some,
    crum.some,
    any(all(not(bervDone), keyOrShard.some, corpse.none), corpse.some),
);
const MOUND = [2921, 2999, 2] as const;
const carved = nearLoc(/^Carved doors$/);
const fissure = nearLoc(/^Fissure$/);
const made = saidLine(/made out of bone/i);
// Read to the end once: an eat in between closes the scroll, and the wire goes on the beads only after the crumpled one.
const readOnce = (name: string, scroll: string, has: Count) =>
    item(name, scroll, 'Read', [has.some, not(temple), did(name).none, ran('leave-bank').some], {
        skip: 3,
        ch: ['Yes please'],
    });
const MELEE = {
    skill: 'Strength',
    weapon: 'Dragon longsword',
    allowMaxed: true,
    food: ['Swordfish'],
    eatBelow: 0.5,
    maxLevelGap: 80,
} satisfies Partial<z.input<typeof combat.params>>;

export default questSteps(ID, {
    name: 'shilo-village',
    description:
        'Shilo Village to done: Trufitus, mound and fissure, Ah Za Rhoon (gallows, sacks, loose rocks), Bervirius tomb, beads and bone key, hidden tomb doors, three Nazastarool forms, corpse to Bervirius dolmen.',
    requires: {
        'Agility 32, Crafting 20': v => v.level('Agility') >= 32 && v.level('Crafting') >= 20,
    },
    // Tools and the melee weapon come from the bank. The Lit candle, the Bronze wire (smithed at an anvil, which no phase
    // does) and the three Bones for the tomb doors have no source in this plan: a pack without them is refused up front.
    kit: [{ item: 'Spade' }, { item: 'Rope' }, { item: 'Chisel' }, { item: 'Dragon longsword' }],
    needs: [{ item: 'Lit candle' }, { item: 'Bronze wire' }, { item: 'Bones', count: 3 }],
    needsUnless: begun(ID),
    fails: { skip: 3 },
    // The quest tab, the scrolls, bones and keys of the quest in order, and the place under Shilo; the coins and food are not progress.
    flags: {
        tattered: tatt.some,
        crumpled: crum.some,
        zadimus: zbones.some,
        shard: shard.some,
        key: key.some,
        corpse: corpse.some,
        pommel: pommel.some,
        'bone-beads': bbeads.some,
        beads: beadsHeld.some,
        berv: bervDone,
        temple,
        'berv-cave': berv,
        tomb: rash,
        isle: onIsle,
    },
    steps: [
        // Rashiliyia's undead roam the temple and attack on sight: finish them before any dialog is needed.
        fight('undead', 'Undead One', [2915, 9330, 45], [temple, undeadClose, ran('undead').lt(8)], {
            skip: 6,
            until: not(undeadClose),
            p: { ...MELEE, respawnWaitTicks: 3 },
        }),
        readOnce('read-crumpled', 'Crumpled scroll', crum),
        readOnce('read-tattered', 'Tattered scroll', tatt),
        // The waterfall puts the bot on a stepping-stone bank at (2928,2947) the walker cannot route from; the mound side it can.
        go('leave-bank', [2921, 2997], any(all(surface, posX.gt(2900), posZ.lt(2960)), lastDone('waterfall')), {
            skip: 6,
            tol: 3,
        }),
        stage(
            needCrawl,
            stage(
                posX.ge(2795),
                op('rocks-cross', 'Rocks', 'Climb', [2796, 2979], { on: [2794, 2979], skip: 10 }),
                go('rocks-wait', [2797, 2979], { retry: 4, tol: 2 }),
            ),
            stage(
                [not(onIsle), posX.lt(2795)],
                go('to-isle', [2774, 2979], { skip: 8, tol: 1 }),
                // a fall from the bridge lands on a river bank with no route to the isle: back east to the rocks
                go('bank-back', [2797, 2979], { retry: 6, tol: 2 }),
            ),
        ),
        // --- the end: the corpse on the Bervirius dolmen ---
        stage(
            corpse.some,
            use('lay-to-rest', 'Rashiliya corpse', 'Tomb dolmen', [2766, 9364, 2], berv),
            op('corpse-crawl', 'Well stacked rocks', 'Search', [2762, 2988, 2], surface, {
                skip: 8,
                ch: ['Yes Please'],
            }),
            // --- the Rashiliyia tomb, out with the corpse ---
            stage(
                rash,
                use('tomb-exit', 'Bone key', 'Tomb exit', [2928, 9525, 2], posZ.gt(9516)),
                open('gate-out', 'Ancient metal gate', [2929, 9514], [posZ.le(9516), posZ.gt(9512)]),
                op('rocks-up', 'Rocks', 'Climb', [2928, 9510], posZ.le(9512), { skip: 4 }),
            ),
        ),
        // --- the Nazastarool fights (the dolmen raises the next undefeated form; after the third it gives the corpse) ---
        stage(
            rash,
            fight('nazastarool', 'Nazastarool', [2892, 9487, 10], nazastarool, {
                skip: 4,
                p: { ...MELEE, prayers: ['Protect from Melee'], keepPrayersOn: true, respawnWaitTicks: 20 },
            }),
            task(
                'prayer-off',
                prayer,
                { off: ['Protect from Melee'] },
                [corpse.some, ran('nazastarool').some, ran('prayer-off').none],
                { bare: true },
            ),
            stage(
                corpse.none,
                // Nazastarool rises five to eight ticks after the page: the game holds the bot that long, so this step ends once he is up.
                go('dolmen-back', [2892, 9483], [just('dolmen'), not(nazastarool), posZ.gt(9480), posZ.le(9512)], {
                    tol: 0,
                    skip: 4,
                }),
                op(
                    'dolmen',
                    'Tomb dolmen',
                    'Search',
                    [2892, 9485, 2],
                    [inv(/^Bones$/).none, not(nazastarool), posZ.gt(9480), posZ.le(9512)],
                    { skip: 4 },
                ),
                use('bones-door', 'Bones', 'Tomb doors', [2892, 9478, 2], [inv(/^Bones$/).some, posZ.le(9512)], {
                    on: [2892, 9480],
                    skip: 4,
                }),
                op('rocks-down', 'Rocks', 'Climb', [2928, 9516], [posX.gt(2920), posZ.gt(9512), posZ.le(9516)], {
                    on: [2928, 9515],
                    skip: 4,
                }),
                open('gate-in', 'Ancient metal gate', [2929, 9518], [posZ.gt(9516), wornBeads]),
            ),
            // fallback after a stale-position failure in the tomb: stand at the foot of the rocks
            go('rash-wait', [2928, 9511], [posX.gt(2920), posZ.le(9516)], { retry: 4, tol: 3 }),
        ),
        // --- the hidden doors on the surface ---
        stage(
            [surface, key.some, wornBeads],
            op('enter-tomb', 'Hillside entrance', 'Enter', [2916, 3094, 2], nearLoc(/^Hillside entrance$/)),
            use('unlock', 'Bone key', 'Carved doors', [2916, 3094, 2], carved),
            op('reveal-key', 'Palm tree', 'Search', [2915, 3095], not(nearLoc(/^(Carved doors|Hillside entrance)$/)), {
                on: [2915, 3092],
            }),
        ),
        // --- crafting on the surface ---
        wear('wear-beads', ['Beads of the dead'], 'Beads of the dead', { skip: 2 }),
        mix('craft-key', 'Chisel', 'Bone shard', /Bone key/, [shard.some, key.none, made], { skip: 2 }),
        stage(
            [surface, shard.some, key.none, bervDone, not(made)],
            op('search-door', 'Carved doors', 'Search', [2916, 3094, 2], carved),
            op('reveal-look', 'Palm tree', 'Search', [2915, 3095], not(carved), { on: [2915, 3092] }),
        ),
        mix('craft-beads', 'Bronze wire', 'Bone beads', /Beads of the dead/, [bbeads.some, 'Bronze wire'], {
            skip: 2,
            obtains: ['Beads of the dead'],
        }),
        mix('craft-pommel', 'Chisel', 'Sword pommel', /Bone beads/, pommel.some, { skip: 2 }),
        item(
            'bury',
            'Zadimus corpse',
            'Bury',
            [zbones.some, surface, bervDone, not(dialogOpen), not(just('bury', 'bury-continue'))],
            {
                skip: 3,
                at: [2796, 3088],
                expect: 'released me|torture|apparition',
            },
        ),
        // Zadimus' ghost speaks a few pages after the bury; the dialog is cleared before anything else is chosen.
        cont('bury-continue', just('bury'), { skip: 4 }),
        // --- Bervirius' tomb ---
        op('berv-out', 'Climbing rocks', 'Climb', [2765, 9375, 2], [berv, bervDone, posZ.gt(9000)], {
            skip: 10,
            expect: 'manage to climb back out|You fall',
        }),
        op('berv-dolmen', 'Tomb dolmen', 'Search', [2766, 9362, 2], [berv, not(bervDone)]),
        op(
            'berv-crawl',
            'Well stacked rocks',
            'Search',
            [2762, 2988, 2],
            [surface, tatt.some, crum.some, not(bervDone), corpse.none, keyOrShard.some],
            {
                skip: 8,
                ch: ['Yes Please'],
            },
        ),
        // --- the temple ---
        stage(
            [crum.some, tatt.some, keyOrShard.some],
            op('waterfall', 'Waterfall rocks', 'Search', [2938, 9349, 2], [temple146, not(just('waterfall'))], {
                skip: 6,
                ch: ['follow the path'],
            }),
            op('rubble-back', 'Cave in', 'Search', [2886, 9285, 2], temple145, { ch: ['wriggle'] }),
        ),
        stage(
            temple145,
            op('loose-rocks', 'Loose rocks', 'Search', [2885, 9319, 2], tatt.none, { skip: 8, ch: ['quite sure'] }),
            op('sacks', 'Old sacks', 'Search', [2939, 9287, 2], crum.none),
            // An undead's hit or a bite of food closes the question; with nothing else to do there it is asked again.
            op('gallows', 'Ancient gallows', 'Search', [2934, 9327, 2], keyOrShard.none, {
                retry: 5,
                ch: ['may find something'],
            }),
        ),
        op('rubble-in', 'Cave in', 'Search', [2887, 9371, 2], [temple146, any(keyOrShard.none, crum.none, tatt.none)], {
            ch: ['wriggle'],
        }),
        // --- the mound and the fissure ---
        stage(
            [surface, on],
            op(
                'enter-fissure',
                'Fissure',
                'Search',
                MOUND,
                ['!Lit candle', '!Rope', within(2921, 2999, 19), keyOrShard.none],
                {
                    retry: 4,
                    ch: ['give it a go'],
                },
            ),
            use('rope', 'Rope', 'Fissure', MOUND, ['!Lit candle', 'Rope'], { retry: 3 }),
            use('light', 'Lit candle', 'Fissure', MOUND, ['Lit candle', any(fissure, just('dig'))], { skip: 6 }),
        ),
        // the fissure appears a few ticks after the dig starts: wait at the mound, then the light is tried again
        go('dig-wait', [2921, 2997], ['Lit candle', just('light', 'dig-wait')], { retry: 3, tol: 3 }),
        use('dig', 'Spade', 'Mound of earth', MOUND, [surface, on, 'Lit candle', not(fissure), not(just('dig'))], {
            retry: 3,
        }),
        // fallbacks so a `continue` failure of a retried crawl or climb is followed by a retry, not by "no phase applies"
        go('isle-wait', [2763, 2988], [surface, onIsle], { retry: 3, tol: 2 }),
        go('berv-wait', [2765, 9374], berv, { retry: 3, tol: 1 }),
        // Mosol Rei (the jungle camp) gives the belt: who he is, the Rashiliyia talk, the Shaman, "I'm sure".
        talk('belt', who('Mosol Rei', [2883, 2951, 3]), [not(begun(ID)), inv('Wampum belt').none], {
            retry: 3,
            ch: ['Why do I need to run', 'Who is she', 'What can we do', 'go to see the Shaman', "Yes, I'm sure"],
        }),
        give('start', 'Trufitus', 'Wampum belt', [2809, 3086, 3], [not(begun(ID)), 'Wampum belt'], {
            retry: 3,
            ch: ['legend', 'Why was it called', 'going to search', 'seriously'],
        }),
    ],
});
