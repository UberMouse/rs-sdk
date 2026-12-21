// Lost City (server/content/scripts/quests/quest_zanaris, areas/area_lumbridge/scripts/warrior_zanaris.rs2, areas/area_entrana,
// quest id zanaris, varp zanaris 0-6), start to done.
// Stages: 1 started (Warrior at the Lumbridge Swamp camp); 2 Shamus (chop the leprechaun tree, 'Tree' with a 'Chop' option)
// told the way; 3 Tree Spirit dead; 4 Dramen branch cut; 5 staff carved; 6 done (the shed door at (3202,3169) with the staff WORN).
// The Entrana monk refuses any carried or worn axe, staff, weapon or armour, so the bronze axe is dropped after Shamus and a
// new one comes from the Entrana zombies (50/128) in the dungeon. The dungeon ladder is one way (and drains 95% Prayer): the
// way out is Lumbridge Teleport (3 air, 1 earth, 1 law, Magic 31) cast with the staff in the pack.
// Needs: Woodcutting 36, Crafting 31, Magic 31 with the runes, melee able to kill the Tree Spirit (Att 90 Def 80 Str 95 HP 85),
// swordfish in separate slots, a bronze axe and a knife, nothing worn.
import { type PlanView } from '@conductor/lib/plan';
import {
    all,
    drop,
    fight,
    finished,
    floor,
    held,
    inBox,
    mix,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    saidLine,
    stage,
    started,
    talk,
    task,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { nearNpc } from '@conductor/plans/lib/view';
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

const TREE = { x: 2860, z: 9738 };
const SWAMP = { x: 3148, z: 3203 };

export default questSteps(ID, {
    name: 'lost-city',
    description:
        'Lost City to done: Warrior at the swamp camp, leprechaun tree, Shamus, drop the axe, ship to Entrana, cave monk ladder, zombie axe, Dramen tree and Tree Spirit, branch, staff, Lumbridge Teleport, wear the staff, shed door.',
    requires: {
        'Woodcutting 36, Crafting 31, Magic 31': v =>
            v.level('Woodcutting') >= 36 && v.level('Crafting') >= 31 && v.level('Magic') >= 31,
    },
    fails: { max: 3 },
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
            // --- the tree: fight the spirit it raises, then cut the branch ---
            fight('spirit', 'Tree spirit', [TREE.x, TREE.z, 8], [spiritNear, not(spiritDead)], {
                p: { skill: 'Strength', allowMaxed: true, food: ['Swordfish'], eatBelow: 0.5, maxLevelGap: 60 },
                until: spiritDead,
                max: 2,
            }),
            op('chop-dramen', 'Dramen tree', '^Chop', [TREE.x, TREE.z, 2], [hasAxe, `!${BRANCH}`, `!${STAFF}`], {
                skip: 6,
            }),
            // The axe comes off the Entrana zombies.
            fight('get-axe', 'Zombie', [2845, 9761, 14], [not(hasAxe), `!${BRANCH}`, `!${STAFF}`], {
                p: {
                    skill: 'Strength',
                    allowMaxed: true,
                    food: ['Swordfish'],
                    loot: ['Bronze axe', 'Iron axe'],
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
            // --- the mainland: ship out once Shamus has spoken and the axe is gone ---
            stage(
                [started(ID), spoken],
                talk('board', who(/Monk of Entrana/, [3047, 3236, 2]), [not(hasAxe), `!${STAFF}`, `!${BRANCH}`], {
                    ch: ['Yes, okay'],
                    p: { travels: true },
                }),
                drop('drop-axe', [{ item: 'Bronze axe', count: 1 }], 'Bronze axe', { max: 2 }),
            ),
            // --- the swamp: Warrior, the leprechaun tree, Shamus ---
            stage(
                [started(ID), not(spoken)],
                talk('shamus', { npc: '^Shamus$' }, shamusNear, { ch: ['How does it fit'] }),
                op('chop-leprechaun', 'Tree', '^Chop$', [SWAMP.x, SWAMP.z, 12], [hasAxe, not(shamusNear)], {
                    skip: 3,
                }),
            ),
            talk('start', who('Warrior', [SWAMP.x, SWAMP.z, 6]), [not(started(ID)), not(finished(ID))], {
                ch: ['What are you camped here for', "Who's Zanaris", "If it's hidden", "Looks like you don't know"],
            }),
        ),
    ],
});
