// Lost City (server/content/scripts/quests/quest_zanaris, areas/area_lumbridge/scripts/warrior_zanaris.rs2, areas/area_entrana,
// quest id zanaris, varp zanaris 0-6), start to done.
// Stages: 1 started (Warrior at the Lumbridge Swamp camp); 2 Shamus (chop the leprechaun tree, 'Tree' with a 'Chop' option)
// told the way; 3 Tree Spirit dead; 4 Dramen branch cut; 5 staff carved; 6 done (the shed door at (3202,3169) with the staff WORN).
// The Entrana monk refuses any carried or worn axe, staff, weapon or armour, so the bronze axe is dropped after Shamus and a
// new one comes from the Entrana zombies (50/128) in the dungeon. The dungeon ladder is one way (and drains 95% Prayer): the
// way out is Lumbridge Teleport (3 air, 1 earth, 1 law, Magic 31) cast with the staff in the pack.
// Needs: Woodcutting 36, Crafting 31, Magic 31 with the runes, melee able to kill the Tree Spirit (Att 90 Def 80 Str 95 HP 85),
// food in separate slots, a bronze axe and a knife, nothing worn.
// From the route (an Iron Man with rune gear worn, a rune axe and everything else banked): `kit` fetches the knife, the food and
// the runes (3 air, 1 earth, 1 law: `lost-city-law-rune` runs first and leaves them); a `fetch-axe` bank run takes any axe for the
// leprechaun tree. After Shamus the plan banks the axe and every worn item at Draynor (the Entrana monk refuses them), fills the
// pack with food and boards bare; the quest ends with the staff worn, the gear stays banked.
// The dungeon's Greater demons (L92, hunt range 3, they hunt every player) took 22 sharks from an unarmed combat-108 bot in two
// minutes and one run died: the zombies are fought in a small area and the tree is reached by the west side, clear of them.
import { attackers } from '@conductor/lib/interrupts';
import { type PlanView } from '@conductor/lib/plan';
import { unequipAll } from '@conductor/plans/lib/phases';
import {
    all,
    bank,
    fight,
    finished,
    flee,
    floor,
    go,
    held,
    inBox,
    mix,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    raw,
    saidLine,
    stage,
    started,
    staged,
    talk,
    task,
    upTo,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { near, nearNpc } from '@conductor/plans/lib/view';
import teleport from '@conductor/tasks/teleport';

const ID = 'zanaris';

const AXE = /^(bronze|iron|steel|black|mithril|adamant|rune) axe$/i;
const hasAxe = held(AXE);
const wornStaff = worn(/^dramen staff$/i);
const STAFF = 'Dramen staff';
const BRANCH = 'Dramen branch';

const inDungeon = all(posZ.ge(9700), posZ.lt(9900), posX.ge(2800), posX.le(2900));
const onEntrana = inBox(2816, 2885, 3328, 3412);
const onDeck = all(onEntrana, floor(1), posX.le(2840), posZ.le(3336));
const mainland = all(not(inDungeon), not(onEntrana), posX.lt(3300), posZ.lt(3600));

// Dialog markers.
const spoken = saidLine(/Dramenwood staffs|ship from Port Sarim|magically disappears|ending up in the shed/i);
const spiritDead = saidLine(/Tree Spirit defeated|now chop the tree/i);
const spiritNear = (v: PlanView) => nearNpc(v, /^Tree spirit$/i);
const shamusNear = (v: PlanView) => nearNpc(v, /^Shamus$/i);

// What the pack may hold on the boat: the knife, food and runes. Anything else (an axe, unequipped gear) is banked first.
const KIT_ITEM = /^(Knife|Shark|Swordfish|Air rune|Earth rune|Law rune)$/i;
const KIT_NAMES = ['Knife', 'Shark', 'Swordfish', 'Air rune', 'Earth rune', 'Law rune'];
const FOOD = ['Shark', 'Swordfish'];
const STOCK_FOOD = 22;
const AXES = ['Bronze axe', 'Iron axe', 'Steel axe', 'Black axe', 'Mithril axe', 'Adamant axe', 'Rune axe'] as const;
const junk = (v: PlanView) => v.state.inventory.some(i => !KIT_ITEM.test(i.name));
const geared = (v: PlanView) => v.state.equipment.length > 0;
const foodHeld = (v: PlanView) => v.inv('Shark') + v.inv('Swordfish');
const stocked = (v: PlanView) => foodHeld(v) >= STOCK_FOOD || v.runs('stock') >= 2;
const demonOnMe = (v: PlanView) => attackers(v.state).some(n => /^(Greater|Black) demon$/i.test(n.name));
const DRAYNOR_BANK = { x: 3092, z: 3243, radius: 3 };

const TREE = { x: 2860, z: 9738 };
const SWAMP = { x: 3148, z: 3203 };

export default questSteps(ID, {
    name: 'c5-lost-city',
    description:
        'Lost City to done: Warrior at the swamp camp, leprechaun tree, Shamus, bank the axe and gear, ship to Entrana, cave monk ladder, zombie axe, Dramen tree and Tree Spirit, branch, staff, Lumbridge Teleport, wear the staff, shed door.',
    requires: {
        'Woodcutting 36, Crafting 31, Magic 31': v =>
            v.level('Woodcutting') >= 36 && v.level('Crafting') >= 31 && v.level('Magic') >= 31,
    },
    fails: { max: 3 },
    kit: [
        { item: /^knife$/i, label: 'Knife' },
        { item: /^(shark|swordfish)$/i, label: 'Shark or Swordfish', count: 10 },
        { item: /^air rune$/i, label: 'Air rune', count: 3 },
        { item: /^earth rune$/i, label: 'Earth rune' },
        { item: /^law rune$/i, label: 'Law rune' },
    ],
    // The quest tab, the story markers and the Dramen items; chopping and walking cycles do not count.
    progress: v =>
        [
            v.quest(ID),
            spoken(v) ? 'spoken' : '',
            inDungeon(v) ? 'dungeon' : '',
            spiritDead(v) ? 'spirit' : '',
            held(BRANCH)(v) ? 'branch' : '',
            held(STAFF)(v) || wornStaff(v) ? 'staff' : '',
        ].join('|'),
    steps: [
        // --- the end: staff on, through the shed door ---
        open('enter-shed', 'Door', [3202, 3171], [wornStaff, mainland], { on: [3202, 3169] }),
        wear('wear-staff', [STAFF], [STAFF, not(wornStaff), mainland], { max: 2 }),
        // The only way out of the dungeon. A cast sent in the tick after the carve was once dropped with nothing spent; the next try
        // is allowed while a law rune is held (the cast moves the bot out of the dungeon, so a success is never repeated).
        task('tele-out', teleport, { spell: 'lumbridge' }, [inDungeon, STAFF, 'Law rune'], { skip: 3 }),
        mix('carve', 'Knife', BRANCH, /Dramen staff/, BRANCH, { obtains: [STAFF], max: 2 }),
        stage(
            inDungeon,
            // A Greater demon on the bot: running outpaces it, and fighting one unarmed costs a pack of food. The approaches keep clear
            // of their spawns; this is the rescue.
            flee('dodge-demon', [2834, 9768], demonOnMe, { tol: 3, skip: 4 }),
            // --- the tree: fight the spirit it raises, then cut the branch ---
            fight('spirit', 'Tree spirit', [TREE.x, TREE.z, 8], [spiritNear, not(spiritDead)], {
                p: { skill: 'Strength', allowMaxed: true, food: FOOD, eatBelow: 0.5, maxLevelGap: 60 },
                until: spiritDead,
                max: 2,
            }),
            // Straight from the zombies to the tree passes the Greater demons (spawns (2861,9747), (2862,9751), wander 6): go round
            // them on the west side. The Black demons stand north of the zombies.
            go(
                'to-tree',
                [2858, 9736],
                [hasAxe, `!${BRANCH}`, `!${STAFF}`, (v: PlanView) => !near(v, TREE.x, TREE.z, 6)],
                {
                    tol: 2,
                    skip: 2,
                    p: {
                        waypoints: [
                            { x: 2848, z: 9752 },
                            { x: 2850, z: 9741 },
                        ],
                    },
                },
            ),
            op('chop-dramen', 'Dramen tree', '^Chop', [TREE.x, TREE.z, 2], [hasAxe, `!${BRANCH}`, `!${STAFF}`], {
                skip: 6,
            }),
            // The axe comes off the Entrana zombies.
            fight('get-axe', 'Zombie', [2847, 9761, 8], [not(hasAxe), `!${BRANCH}`, `!${STAFF}`], {
                p: {
                    skill: 'Strength',
                    allowMaxed: true,
                    food: FOOD,
                    loot: ['Bronze axe', 'Iron axe'],
                    lootMakeRoom: 'eat',
                    maxLevelGap: 60,
                },
                until: hasAxe,
            }),
        ),
        // --- Entrana surface: the cave monk's ladder (one way) ---
        talk('ladder', who('Cave monk', [2822, 3374, 2]), [onEntrana, floor(0), `!${STAFF}`, `!${BRANCH}`], {
            ch: ['risk'],
            max: 2,
        }),
        op('off-deck', 'Gangplank', /Cross/, undefined, onDeck, { on: [2834, 3333, 1] }),
        stage(
            mainland,
            // --- the mainland: ship out once Shamus has spoken, bare of axe and gear ---
            stage(
                [started(ID), spoken, `!${STAFF}`, `!${BRANCH}`],
                // The axe and the worn gear stay in the Draynor bank: the monk refuses them, and a dropped rune axe would be lost.
                bank('stash', DRAYNOR_BANK, { keep: KIT_NAMES }, junk, { max: 2 }),
                raw(c => unequipAll('strip', staged(c, not(junk), geared), { maxFails: 2 })),
                // Bare, the pack has room for the Tree spirit fight (11 to 13 sharks unarmed) and a margin: fill it with food.
                bank(
                    'stock',
                    DRAYNOR_BANK,
                    {
                        keep: KIT_NAMES,
                        take: FOOD.map(f => ({
                            ...upTo(f, STOCK_FOOD),
                            fillTo: { items: [...FOOD], count: STOCK_FOOD },
                        })),
                    },
                    [not(junk), not(geared), not(stocked)],
                    { max: 2 },
                ),
                talk('board', who(/Monk of Entrana/, [3047, 3236, 2]), [not(junk), not(geared), stocked], {
                    ch: ['Yes, okay'],
                    p: { travels: true },
                }),
            ),
            // --- the swamp: Warrior, the leprechaun tree, Shamus ---
            stage(
                [started(ID), not(spoken)],
                talk('shamus', { npc: '^Shamus$' }, shamusNear, { ch: ['How does it fit'] }),
                // Any axe cuts the leprechaun tree; the stash banks it again before the boat. It is no `kit` item: the kit stays in the pack.
                bank(
                    'fetch-axe',
                    undefined,
                    {
                        keep: KIT_NAMES,
                        take: AXES.map(a => ({ ...upTo(a, 1), fillTo: { items: [...AXES], count: 1 } })),
                    },
                    [not(hasAxe), not(shamusNear)],
                    { max: 2, obtains: [...AXES] },
                ),
                op('chop-leprechaun', 'Tree', '^Chop$', [SWAMP.x, SWAMP.z, 12], [hasAxe, not(shamusNear)], {
                    skip: 3,
                    // Shamus appearing is the chop's only effect and he leaves again: end the phase the tick he shows.
                    until: shamusNear,
                }),
            ),
            talk('start', who('Warrior', [SWAMP.x, SWAMP.z, 6]), [not(started(ID)), not(finished(ID))], {
                ch: ['What are you camped here for', "Who's Zanaris", "If it's hidden", "Looks like you don't know"],
            }),
        ),
    ],
});
