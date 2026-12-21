// Proven on questw5: a fresh load of lib:shilo-village-start to quest done in one run (about 20 min, 2026-11-01). Random failures
// (temple undead, bridge/rock falls, stale views) are covered by onFail continue and fallback phases; resume from a failed phase.
// Shilo Village (quest id zombiequeen; server/content/scripts/quests/quest_zombiequeen, areas/area_karamja/scripts/trufitus.rs2),
// start to done. Jungle Potion must be done (varp 175 = 12 in the start save).
// Stages: 1 Trufitus (Wampum belt on him); 4 dig the Mound of earth at (2921,2999) with a spade; 5 lit candle on the fissure; 6 rope on
// it; 7 crawl in (Agility 32); 8 leave the temple (waterfall path, either outcome puts the bot outside); 9 Cairn island rocks
// (2762,2990) after the tattered scroll was READ (Agility 32); 10 bone key on the hidden doors (2917,3090); 11 gate with the Beads of the
// Dead worn; 12 three Bones on the tomb doors; Nazastarool in three forms at the dolmen (2892,9487); 14 corpse; 15 corpse on the dolmen
// in Bervirius' tomb (2766,9364).
// Temple (underground x 2880-2950): the 146 half (z>=9344) holds the rubble to the 145 half (z<9344) with the gallows (Zadimus corpse),
// the sacks (crumpled scroll) and the loose rocks (tattered scroll). The raft table is never touched (one failed roll kills it).
import { phase, type PlanView } from '@conductor/lib/plan';
import { chebyshev } from '@conductor/lib/util';
import { at, combine, dialog, F, interactUse, itemOp, locOp, tile, walk, wear } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { near, nearLoc, nearNpc, px, pz, saidLine as said, started, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import prayer from '@conductor/tasks/prayer';

const ID = 'zombiequeen';
const surface = (v: PlanView) => pz(v) < 6000;
const temple = (v: PlanView) => px(v) > 2870 && px(v) < 2960 && pz(v) >= 9270 && pz(v) < 9420;
const temple146 = (v: PlanView) => temple(v) && pz(v) >= 9344;
const temple145 = (v: PlanView) => temple(v) && pz(v) < 9344;
const berv = (v: PlanView) => px(v) < 2830 && pz(v) >= 9340 && pz(v) < 9420;
const rash = (v: PlanView) => px(v) > 2870 && px(v) < 2960 && pz(v) >= 9440 && pz(v) < 9560;
const wornBeads = (v: PlanView) => wears(v, /^beads of the dead$/i);
const undeadClose = (v: PlanView) =>
    v.state.nearbyNpcs.some(n => /^Undead One$/i.test(n.name) && chebyshev(n, { x: px(v), z: pz(v) }) <= 7);

const corpse = (v: PlanView) => v.inv('Rashiliya corpse');
const key = (v: PlanView) => v.inv('Bone key');
const shard = (v: PlanView) => v.inv('Bone shard');
const zbones = (v: PlanView) => v.inv('Zadimus corpse');
const tatt = (v: PlanView) => v.inv('Tattered scroll');
const crum = (v: PlanView) => v.inv('Crumpled scroll');
const pommel = (v: PlanView) => v.inv('Sword pommel');
const bbeads = (v: PlanView) => v.inv('Bone beads');
const beadsHeld = (v: PlanView) => v.inv('Beads of the dead') + (wornBeads(v) ? 1 : 0);
// the Bervirius tomb was visited once the pommel (or what it became) is held
const bervDone = (v: PlanView) => pommel(v) + bbeads(v) + beadsHeld(v) > 0;
const keyOrShard = (v: PlanView) => key(v) + shard(v) + zbones(v);

// On the mainland with the crawl into Bervirius' tomb still to do: the rocks at (2794,2979) are climbed west (Agility 15, a fall
// puts the bot back east), then the log bridge (2776-2781,2979) leads to Cairn Isle; the crawl rocks stand at (2762,2990) on its north edge.
const needCrawl = (v: PlanView) =>
    surface(v) &&
    tatt(v) > 0 &&
    crum(v) > 0 &&
    ((!bervDone(v) && keyOrShard(v) > 0 && corpse(v) === 0) || corpse(v) > 0);
const onIsle = (v: PlanView) => px(v) <= 2776 && pz(v) <= 2992 && pz(v) >= 2960;
const MOUND = { x: 2921, z: 2999 };
const readOnce = (name: string, re: string, has: (v: PlanView) => number) =>
    itemOp(name, re, '^Read$', v => has(v) > 0 && !temple(v) && v.runs(name) === 0 && v.runs('leave-bank') > 0, F(3), {
        choices: ['Yes please'],
    });

export default questPlan(ID, {
    name: 'shilo-village',
    description:
        'Shilo Village to done: Trufitus, mound and fissure, Ah Za Rhoon (gallows, sacks, loose rocks), Bervirius tomb, beads and bone key, hidden tomb doors, three Nazastarool forms, corpse to Bervirius dolmen.',
    requires: {
        'Agility 32, Crafting 20': v => v.level('Agility') >= 32 && v.level('Crafting') >= 20,
    },
    // The quest tab, the scrolls, bones and keys of the quest in order, and the place under Shilo; the coins and food are not progress.
    progress: v =>
        `${progressFlags(v, ID, [
            ['tattered', s => tatt(s) > 0],
            ['crumpled', s => crum(s) > 0],
            ['zadimus', s => zbones(s) > 0],
            ['shard', s => shard(s) > 0],
            ['key', s => key(s) > 0],
            ['corpse', s => corpse(s) > 0],
            ['pommel', s => pommel(s) > 0],
            ['bone-beads', s => bbeads(s) > 0],
            ['beads', s => beadsHeld(s) > 0],
            ['berv', bervDone],
        ])}|${temple(v) ? 'temple' : berv(v) ? 'berv-cave' : rash(v) ? 'tomb' : onIsle(v) ? 'isle' : ''}`,
    phases: [
        // Rashiliyia's undead roam the temple and attack on sight: finish them before any dialog is needed.
        phase(
            combat,
            {
                target: 'Undead One',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2915, z: 9330, radius: 45 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 80,
                respawnWaitTicks: 3,
            },
            {
                name: 'undead',
                when: v => temple(v) && undeadClose(v) && v.runs('undead') < 8,
                until: v => !undeadClose(v),
                ...F(6),
            },
        ),
        readOnce('read-crumpled', '^Crumpled scroll$', crum),
        readOnce('read-tattered', '^Tattered scroll$', tatt),
        // The waterfall puts the bot on a stepping-stone bank at (2928,2947) the walker cannot route from; the mound side it can.
        walk(
            'leave-bank',
            { x: 2921, z: 2997 },
            v =>
                (surface(v) && px(v) > 2900 && pz(v) < 2960) ||
                (v.last?.phase === 'waterfall' && v.last.status === 'done'),
            F(6),
            { tolerance: 3 },
        ),
        locOp('rocks-cross', '^Rocks$', '^Climb$', at(2796, 2979), v => needCrawl(v) && px(v) >= 2795, F(10), {
            tile: tile(2794, 2979),
        }),
        walk('rocks-wait', { x: 2797, z: 2979 }, v => needCrawl(v) && px(v) >= 2795, { maxFails: 4 }, { tolerance: 2 }),
        walk('to-isle', { x: 2774, z: 2979 }, v => needCrawl(v) && !onIsle(v) && px(v) < 2795, F(8), { tolerance: 1 }),
        // a fall from the bridge lands on a river bank with no route to the isle: back east to the rocks
        walk(
            'bank-back',
            { x: 2797, z: 2979 },
            v => needCrawl(v) && !onIsle(v) && px(v) < 2795,
            { maxFails: 6 },
            { tolerance: 2 },
        ),
        // --- the end: the corpse on the Bervirius dolmen ---
        interactUse(
            'lay-to-rest',
            '^Rashiliya corpse$',
            '^Tomb dolmen$',
            at(2766, 9364, 2),
            v => corpse(v) > 0 && berv(v),
            F(3),
        ),
        locOp(
            'corpse-crawl',
            '^Well stacked rocks$',
            '^Search$',
            at(2762, 2988, 2),
            v => corpse(v) > 0 && surface(v),
            F(8),
            {
                choices: ['Yes Please'],
            },
        ),
        // --- the Rashiliyia tomb, out with the corpse ---
        interactUse(
            'tomb-exit',
            '^Bone key$',
            '^Tomb exit$',
            at(2928, 9525, 2),
            v => corpse(v) > 0 && rash(v) && pz(v) > 9516,
            F(3),
        ),
        locOp(
            'gate-out',
            '^Ancient metal gate$',
            '^Open$',
            at(2929, 9514),
            v => corpse(v) > 0 && rash(v) && pz(v) <= 9516 && pz(v) > 9512,
            F(3),
        ),
        locOp('rocks-up', '^Rocks$', '^Climb$', at(2928, 9510), v => corpse(v) > 0 && rash(v) && pz(v) <= 9512, F(4)),
        // --- the Nazastarool fights (the dolmen raises the next undefeated form; after the third it gives the corpse) ---
        phase(
            combat,
            {
                target: 'Nazastarool',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2892, z: 9487, radius: 10 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 80,
                prayers: ['Protect from Melee'],
                keepPrayersOn: true,
                respawnWaitTicks: 20,
            },
            { name: 'nazastarool', when: v => rash(v) && nearNpc(v, /^Nazastarool$/i), ...F(4) },
        ),
        phase(
            prayer,
            { off: ['Protect from Melee'] },
            {
                name: 'prayer-off',
                when: v => rash(v) && corpse(v) > 0 && v.runs('nazastarool') > 0 && v.runs('prayer-off') === 0,
            },
        ),
        locOp(
            'dolmen',
            '^Tomb dolmen$',
            '^Search$',
            at(2892, 9485, 2),
            v =>
                rash(v) &&
                v.inv(/^Bones$/) === 0 &&
                corpse(v) === 0 &&
                !nearNpc(v, /^Nazastarool$/i) &&
                pz(v) > 9480 &&
                pz(v) <= 9512,
            F(4),
        ),
        interactUse(
            'bones-door',
            '^Bones$',
            '^Tomb doors$',
            at(2892, 9478, 2),
            v => rash(v) && v.inv(/^Bones$/) > 0 && corpse(v) === 0 && pz(v) <= 9512,
            F(4),
            { tile: tile(2892, 9480) },
        ),
        locOp(
            'rocks-down',
            '^Rocks$',
            '^Climb$',
            at(2928, 9516),
            v => rash(v) && corpse(v) === 0 && px(v) > 2920 && pz(v) > 9512 && pz(v) <= 9516,
            F(4),
            { tile: tile(2928, 9515) },
        ),
        locOp(
            'gate-in',
            '^Ancient metal gate$',
            '^Open$',
            at(2929, 9518),
            v => rash(v) && corpse(v) === 0 && pz(v) > 9516 && wornBeads(v),
            F(3),
        ),
        // fallback after a stale-position failure in the tomb: stand at the foot of the rocks
        walk(
            'rash-wait',
            { x: 2928, z: 9511 },
            v => rash(v) && px(v) > 2920 && pz(v) <= 9516,
            { maxFails: 4 },
            { tolerance: 3 },
        ),
        // --- the hidden doors on the surface ---
        locOp(
            'enter-tomb',
            '^Hillside entrance$',
            '^Enter$',
            at(2916, 3094, 2),
            v => surface(v) && nearLoc(v, /^Hillside entrance$/) && key(v) > 0 && wornBeads(v),
            F(3),
        ),
        interactUse(
            'unlock',
            '^Bone key$',
            '^Carved doors$',
            at(2916, 3094, 2),
            v => surface(v) && nearLoc(v, /^Carved doors$/) && key(v) > 0 && wornBeads(v),
            F(3),
        ),
        locOp(
            'reveal-key',
            '^Palm tree$',
            '^Search$',
            at(2915, 3095),
            v => surface(v) && key(v) > 0 && wornBeads(v) && !nearLoc(v, /^(Carved doors|Hillside entrance)$/),
            F(3),
            { tile: tile(2915, 3092) },
        ),
        // --- crafting on the surface ---
        wear('wear-beads', ['Beads of the dead'], v => v.inv('Beads of the dead') > 0, F(2)),
        combine(
            'craft-key',
            { use: '^Chisel$', on: '^Bone shard$', product: 'Bone key' },
            v => shard(v) > 0 && key(v) === 0 && said(v, /made out of bone/i),
            F(2),
        ),
        locOp(
            'search-door',
            '^Carved doors$',
            '^Search$',
            at(2916, 3094, 2),
            v =>
                surface(v) &&
                shard(v) > 0 &&
                key(v) === 0 &&
                bervDone(v) &&
                nearLoc(v, /^Carved doors$/) &&
                !said(v, /made out of bone/i),
            F(3),
        ),
        locOp(
            'reveal-look',
            '^Palm tree$',
            '^Search$',
            at(2915, 3095),
            v =>
                surface(v) &&
                shard(v) > 0 &&
                key(v) === 0 &&
                bervDone(v) &&
                !nearLoc(v, /^Carved doors$/) &&
                !said(v, /made out of bone/i),
            F(3),
            { tile: tile(2915, 3092) },
        ),
        combine(
            'craft-beads',
            { use: '^Bronze wire$', on: '^Bone beads$', product: 'Beads of the dead' },
            v => bbeads(v) > 0 && v.inv('Bronze wire') > 0,
            F(2),
        ),
        combine(
            'craft-pommel',
            { use: '^Chisel$', on: '^Sword pommel$', product: 'Bone beads' },
            v => pommel(v) > 0,
            F(2),
        ),
        itemOp(
            'bury',
            '^Zadimus corpse$',
            '^Bury$',
            v =>
                zbones(v) > 0 &&
                surface(v) &&
                bervDone(v) &&
                !v.state.dialog.isOpen &&
                v.last?.phase !== 'bury' &&
                v.last?.phase !== 'bury-continue',
            F(3),
            { at: at(2796, 3088), expect: 'released me|torture|apparition' },
        ),
        // Zadimus' ghost speaks a few pages after the bury; the dialog is cleared before anything else is chosen.
        dialog('bury-continue', v => v.last?.phase === 'bury', F(4)),
        // --- Bervirius' tomb ---
        locOp(
            'berv-out',
            '^Climbing rocks$',
            '^Climb$',
            at(2765, 9375, 2),
            v => berv(v) && bervDone(v) && pz(v) > 9000,
            F(10),
            {
                expect: 'manage to climb back out|You fall',
            },
        ),
        locOp('berv-dolmen', '^Tomb dolmen$', '^Search$', at(2766, 9362, 2), v => berv(v) && !bervDone(v), F(3)),
        locOp(
            'berv-crawl',
            '^Well stacked rocks$',
            '^Search$',
            at(2762, 2988, 2),
            v => surface(v) && tatt(v) > 0 && crum(v) > 0 && !bervDone(v) && corpse(v) === 0 && keyOrShard(v) > 0,
            F(8),
            { choices: ['Yes Please'] },
        ),
        // --- the temple ---
        locOp(
            'waterfall',
            '^Waterfall rocks$',
            '^Search$',
            at(2938, 9349, 2),
            v => temple146(v) && keyOrShard(v) > 0 && crum(v) > 0 && tatt(v) > 0 && v.last?.phase !== 'waterfall',
            F(6),
            { choices: ['follow the path'] },
        ),
        locOp(
            'rubble-back',
            '^Cave in$',
            '^Search$',
            at(2886, 9285, 2),
            v => temple145(v) && keyOrShard(v) > 0 && crum(v) > 0 && tatt(v) > 0,
            F(3),
            { choices: ['wriggle'] },
        ),
        locOp('loose-rocks', '^Loose rocks$', '^Search$', at(2885, 9319, 2), v => temple145(v) && tatt(v) === 0, F(8), {
            choices: ['quite sure'],
        }),
        locOp('sacks', '^Old sacks$', '^Search$', at(2939, 9287, 2), v => temple145(v) && crum(v) === 0, F(3)),
        locOp(
            'gallows',
            '^Ancient gallows$',
            '^Search$',
            at(2934, 9327, 2),
            v => temple145(v) && keyOrShard(v) === 0,
            F(3),
            {
                choices: ['may find something'],
            },
        ),
        locOp(
            'rubble-in',
            '^Cave in$',
            '^Search$',
            at(2887, 9371, 2),
            v => temple146(v) && (keyOrShard(v) === 0 || crum(v) === 0 || tatt(v) === 0),
            F(3),
            { choices: ['wriggle'] },
        ),
        // --- the mound and the fissure ---
        locOp(
            'enter-fissure',
            '^Fissure$',
            '^Search$',
            at(MOUND.x, MOUND.z, 2),
            v =>
                surface(v) &&
                started(v, ID) &&
                v.inv('Lit candle') === 0 &&
                v.inv('Rope') === 0 &&
                near(v, MOUND.x, MOUND.z, 19) &&
                keyOrShard(v) === 0,
            { maxFails: 4 },
            { choices: ['give it a go'] },
        ),
        interactUse(
            'rope',
            '^Rope$',
            '^Fissure$',
            at(MOUND.x, MOUND.z, 2),
            v => surface(v) && started(v, ID) && v.inv('Lit candle') === 0 && v.inv('Rope') > 0,
            { maxFails: 3 },
        ),
        interactUse(
            'light',
            '^Lit candle$',
            '^Fissure$',
            at(MOUND.x, MOUND.z, 2),
            v =>
                surface(v) &&
                started(v, ID) &&
                v.inv('Lit candle') > 0 &&
                (nearLoc(v, /^Fissure$/) || v.last?.phase === 'dig'),
            F(6),
        ),
        // the fissure appears a few ticks after the dig starts: wait at the mound, then the light is tried again
        walk(
            'dig-wait',
            { x: 2921, z: 2997 },
            v => v.inv('Lit candle') > 0 && (v.last?.phase === 'light' || v.last?.phase === 'dig-wait'),
            { maxFails: 3 },
            { tolerance: 3 },
        ),
        interactUse(
            'dig',
            '^Spade$',
            '^Mound of earth$',
            at(MOUND.x, MOUND.z, 2),
            v =>
                surface(v) &&
                started(v, ID) &&
                v.inv('Lit candle') > 0 &&
                !nearLoc(v, /^Fissure$/) &&
                v.last?.phase !== 'dig',
            { maxFails: 3 },
        ),
        // fallbacks so a `continue` failure of a retried crawl or climb is followed by a retry, not by "no phase applies"
        walk('isle-wait', { x: 2763, z: 2988 }, v => surface(v) && onIsle(v), { maxFails: 3 }, { tolerance: 2 }),
        walk('berv-wait', { x: 2765, z: 9374 }, v => berv(v), { maxFails: 3 }, { tolerance: 1 }),
        phase(
            interact,
            {
                target: 'npc',
                name: '^Trufitus$',
                use: { item: '^Wampum belt$' },
                at: at(2809, 3086, 3),
                choices: ['legend', 'Why was it called', 'going to search', 'seriously'],
            },
            { name: 'start', when: v => v.quest(ID) === 'none' && v.inv('Wampum belt') > 0, maxFails: 3 },
        ),
    ],
});
