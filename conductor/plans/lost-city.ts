// Lost City (server/content/scripts/quests/quest_zanaris, areas/area_lumbridge/scripts/warrior_zanaris.rs2, areas/area_entrana,
// quest id zanaris, varp zanaris 0-6), start to done.
// Stages: 1 started (Warrior at the Lumbridge Swamp camp); 2 Shamus (chop the leprechaun tree, 'Tree' with a 'Chop' option)
// told the way; 3 Tree Spirit dead; 4 Dramen branch cut; 5 staff carved; 6 done (the shed door at (3202,3169) with the staff WORN).
// The Entrana monk refuses any carried or worn axe, staff, weapon or armour, so the bronze axe is dropped after Shamus and a
// new one comes from the Entrana zombies (50/128) in the dungeon. The dungeon ladder is one way (and drains 95% Prayer): the
// way out is Lumbridge Teleport (3 air, 1 earth, 1 law, Magic 31) cast with the staff in the pack.
// Needs: Woodcutting 36, Crafting 31, Magic 31 with the runes, melee able to kill the Tree Spirit (Att 90 Def 80 Str 95 HP 85),
// swordfish in separate slots, a bronze axe and a knife, nothing worn.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, combine, F, locOp, openLoc, talkTo, tile, wear } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { box, has, lvl, nearNpc, px, pz, saidLine as said, started as questStarted } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import items from '@conductor/tasks/items';
import teleport from '@conductor/tasks/teleport';

const ID = 'zanaris';

const AXE = /^(bronze|iron|steel|black|mithril|adamant|rune) axe$/i;
const hasAxe = (v: PlanView) => has(v, AXE);
const wornStaff = (v: PlanView) => v.state.equipment.some(i => /^dramen staff$/i.test(i.name));
const hasStaff = (v: PlanView) => has(v, 'Dramen staff');
const hasBranch = (v: PlanView) => has(v, 'Dramen branch');
const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);

const inDungeon = (v: PlanView) => pz(v) >= 9700 && pz(v) < 9900 && px(v) >= 2800 && px(v) <= 2900;
const onEntrana = (v: PlanView) => box(v, 2816, 2885, 3328, 3412);
const onDeck = (v: PlanView) => onEntrana(v) && lvl(v) === 1 && px(v) <= 2840 && pz(v) <= 3336;
const mainland = (v: PlanView) => !inDungeon(v) && !onEntrana(v) && px(v) < 3300 && pz(v) < 3600;

// Dialog markers.
const spoken = (v: PlanView) =>
    said(v, /Dramenwood staffs|ship from Port Sarim|magically disappears|ending up in the shed/i);
const spiritDead = (v: PlanView) => said(v, /Tree Spirit defeated|now chop the tree/i);
const spiritNear = (v: PlanView) => nearNpc(v, /^Tree spirit$/i);

const TREE = { x: 2860, z: 9738 };
const SWAMP = { x: 3148, z: 3203 };
const M2 = { maxFails: 2 };
const M3 = { maxFails: 3 };

export default questPlan(ID, {
    name: 'lost-city',
    description:
        'Lost City to done: Warrior at the swamp camp, leprechaun tree, Shamus, drop the axe, ship to Entrana, cave monk ladder, zombie axe, Dramen tree and Tree Spirit, branch, staff, Lumbridge Teleport, wear the staff, shed door.',
    requires: {
        'Woodcutting 36, Crafting 31, Magic 31': v =>
            v.level('Woodcutting') >= 36 && v.level('Crafting') >= 31 && v.level('Magic') >= 31,
    },
    // The quest tab, the story markers and the Dramen items; chopping and walking cycles do not count.
    progress: v =>
        [
            v.quest(ID),
            spoken(v) ? 'spoken' : '',
            inDungeon(v) ? 'dungeon' : '',
            spiritDead(v) ? 'spirit' : '',
            hasBranch(v) ? 'branch' : '',
            hasStaff(v) || wornStaff(v) ? 'staff' : '',
        ].join('|'),
    phases: [
        // --- the end: staff on, through the shed door ---
        openLoc('enter-shed', '^Door$', at(3202, 3171), v => wornStaff(v) && mainland(v), M3, tile(3202, 3169)),
        wear('wear-staff', ['Dramen staff'], v => hasStaff(v) && !wornStaff(v) && mainland(v), M2),
        // The only way out of the dungeon. A cast sent in the tick after the carve was once dropped with nothing spent; the next try
        // is allowed while a law rune is held (the cast moves the bot out of the dungeon, so a success is never repeated).
        phase(
            teleport,
            { spell: 'lumbridge' },
            { name: 'tele-out', when: v => inDungeon(v) && hasStaff(v) && has(v, 'Law rune'), ...F(3) },
        ),
        combine('carve', { use: '^Knife$', on: '^Dramen branch$', product: 'Dramen staff' }, v => hasBranch(v), {
            obtains: ['Dramen staff'],
            ...M2,
        }),
        // --- the tree: fight the spirit it raises, then cut the branch ---
        phase(
            combat,
            {
                target: 'Tree spirit',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: TREE.x, z: TREE.z, radius: 8 },
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 60,
            },
            {
                name: 'spirit',
                when: v => inDungeon(v) && spiritNear(v) && !spiritDead(v),
                until: v => spiritDead(v),
                ...M2,
            },
        ),
        locOp(
            'chop-dramen',
            '^Dramen tree$',
            '^Chop',
            at(TREE.x, TREE.z, 2),
            v => inDungeon(v) && hasAxe(v) && !hasBranch(v) && !hasStaff(v),
            F(6),
        ),
        // The axe comes off the Entrana zombies.
        phase(
            combat,
            {
                target: 'Zombie',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2845, z: 9761, radius: 14 },
                food: ['Swordfish'],
                loot: ['Bronze axe', 'Iron axe'],
                maxLevelGap: 60,
            },
            {
                name: 'get-axe',
                when: v => inDungeon(v) && !hasAxe(v) && !hasBranch(v) && !hasStaff(v),
                until: v => hasAxe(v),
                ...M3,
            },
        ),
        // --- Entrana surface: the cave monk's ladder (one way) ---
        talkTo(
            'ladder',
            { npc: '^Cave monk$', at: at(2822, 3374, 2) },
            v => onEntrana(v) && lvl(v) === 0 && !hasStaff(v) && !hasBranch(v),
            M2,
            { choices: ['risk'] },
        ),
        locOp('off-deck', '^Gangplank$', 'Cross', undefined, v => onDeck(v), M3, { tile: tile(2834, 3333, 1) }),
        // --- the mainland: ship out once Shamus has spoken and the axe is gone ---
        talkTo(
            'board',
            { npc: 'Monk of Entrana', at: at(3047, 3236, 2) },
            v => mainland(v) && started(v) && spoken(v) && !hasAxe(v) && !hasStaff(v) && !hasBranch(v),
            M3,
            { choices: ['Yes, okay'], travels: true },
        ),
        phase(
            items,
            { drop: [{ item: '^Bronze axe$', count: 1 }] },
            { name: 'drop-axe', when: v => mainland(v) && started(v) && spoken(v) && has(v, 'Bronze axe'), ...M2 },
        ),
        // --- the swamp: Warrior, the leprechaun tree, Shamus ---
        talkTo(
            'shamus',
            { npc: '^Shamus$' },
            v => mainland(v) && started(v) && !spoken(v) && nearNpc(v, /^Shamus$/i),
            M3,
            { choices: ['How does it fit'] },
        ),
        locOp(
            'chop-leprechaun',
            '^Tree$',
            '^Chop$',
            at(SWAMP.x, SWAMP.z, 12),
            v => mainland(v) && started(v) && !spoken(v) && hasAxe(v) && !nearNpc(v, /^Shamus$/i),
            F(3),
        ),
        talkTo(
            'start',
            { npc: '^Warrior$', at: at(SWAMP.x, SWAMP.z, 6) },
            v => mainland(v) && !started(v) && !done(v),
            M3,
            {
                choices: [
                    'What are you camped here for',
                    "Who's Zanaris",
                    "If it's hidden",
                    "Looks like you don't know",
                ],
            },
        ),
    ],
});
