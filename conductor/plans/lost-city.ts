// Lost City (server/content/scripts/quests/quest_zanaris, areas/area_lumbridge/scripts/warrior_zanaris.rs2, areas/area_entrana,
// quest id zanaris, varp zanaris 0-6), start to done.
// Stages: 1 started (Warrior at the Lumbridge Swamp camp); 2 Shamus (chop the leprechaun tree, 'Tree' with a 'Chop' option)
// told the way; 3 Tree Spirit dead; 4 Dramen branch cut; 5 staff carved; 6 done (the shed door at (3202,3169) with the staff WORN).
// The Entrana monk refuses any carried or worn axe, staff, weapon or armour, so the bronze axe is banked after Shamus and a
// new one comes from the Entrana zombies (50/128) in the dungeon. The dungeon ladder is one way (and drains 95% Prayer): the
// way out is the dungeon's Magic door at (2874,9750) (areas/area_entrana/scripts/entrana_dungeon.rs2), which puts the bot at
// (3250,3772), Wilderness level 32 (no teleport works there), then a run south to the shed. No Magic level or runes needed.
// Death up there costs nothing: an unskulled death keeps the three most valuable items (player/scripts/death.rs2), so the bot
// carries the knife, the staffs and one food through the door (everything else is dropped first; running and
// auto-retaliating never skulls), and respawns at Lumbridge.
// Needs: Woodcutting 36, Crafting 31, melee able to kill the Tree Spirit (Att 90 Def 80 Str 95 HP 85), food in separate slots,
// a bronze axe and a knife, nothing worn.
// From the route (an Iron Man with rune gear worn, a rune axe and everything else banked): `kit` fetches the knife; a
// `fetch-axe` bank run takes any axe for the leprechaun tree. After Shamus the plan banks the axe and every worn item at Draynor
// (the Entrana monk refuses them), fills the pack with food and boards bare; the quest ends with the staff worn, the gear stays
// banked. The kit holds no food: a plan resumed in the dungeon or the Wilderness must not be sent to a bank.
// The dungeon's Greater demons (L92, hunt range 3, they hunt every player) took 22 sharks from an unarmed combat-108 bot in two
// minutes and one run died: the zombies are fought in a small area and the tree is reached by the west side, clear of them.
import { exactName } from '@conductor/lib/util';
import { FOODS, fishHealing, fishPattern, foodOf, packHp } from '@conductor/lib/food';
import { exact, AXE } from '@conductor/lib/intents';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { attackers } from '@conductor/lib/interrupts';
import { isInWilderness } from '@conductor/lib/wilderness';
import { phase, type PlanView } from '@conductor/lib/plan';
import { F, locOp, roomToUndress, unequipAll } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    readJournal,
    written,
    bank,
    type Cond,
    eat,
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
    questSteps,
    raw,
    saidLine,
    stage,
    type Step,
    started,
    staged,
    talk,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { near, nearNpc } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';

const ID = 'zanaris';

const hasAxe = held(AXE);
const wornStaff = worn(/^dramen staff$/i);
export const STAFF = 'Dramen staff';
const BRANCH = 'Dramen branch';
/**
 * Dramen staffs to leave the tree with: Slayer carries one for its 100,000 ticks, a death drops it (it is worth less than
 * the gear), and a new one is a whole trip to Entrana. A spare is one more chop and carve, and waits in the bank.
 */
const STAVES = 3;

// Taverley Dungeon goes on north and east of it.
const inDungeon = inBox(2818, 2878, 9728, 9783, 0);
const onEntrana = inBox(2816, 2885, 3328, 3412);
const onDeck = inBox(2816, 2840, 3328, 3336, 1);
export const inWild = (v: PlanView) => isInWilderness(v.floor, v.x, v.z);
/** Wherever a walk finds its way from: other dungeons, Zanaris and Morytania too. */
export const mainland = all(not(inDungeon), not(onEntrana), not(inWild));

// Dialog markers.
// Shamus' last page, the only one that shows after the server has saved that he told the way.
const spoken = saidLine(/leprechaun magically disappears/i);
// A restart has lost the line, and the journal still knows.
const spiritDead = any(
    saidLine(/Tree Spirit defeated|now chop the tree/i),
    written(ID, /Spirit defeated|I cut a branch/i),
);
const spiritNear = (v: PlanView) => nearNpc(v, /^Tree spirit$/i);
const shamusNear = (v: PlanView) => nearNpc(v, /^Shamus$/i);

// What the pack may hold on the boat: the knife and food. Anything else (an axe, unequipped gear, the teleport runes) is
// banked first: the way out runs south through the Wilderness, where a death would keep a Law rune over the staff.
const HEALS = 10;
const FOOD = fishHealing(HEALS);
const KIT_NAMES = ['Knife', ...FOOD];
const STOCK_FOOD = 22;
// The least to board with: the Tree spirit took 11 to 13 swordfish (a 12-fish pack was marginal), one goes through the Magic
// door, and the dungeon's ladder is one way.
const MIN_FOOD = 15;
const MIN_HP = MIN_FOOD * 14;
const geared = (v: PlanView) => v.state.equipment.length > 0;
// Short of STOCK_FOOD after a run, the bank has no more: board from MIN_HP. Below it `stock` stays chosen, changes nothing
// and ends the plan as idle, on the mainland.
const stocked =
    (leastHp: number, heals: number): Cond =>
    v => {
        const food = v.inv(foodOf(heals));
        return food >= STOCK_FOOD || (v.timesDone('stock') > 0 && packHp(v, fishHealing(heals)) >= leastHp);
    };
const demonOnMe = (v: PlanView) => attackers(v.state).some(n => /^(Greater|Black) demon$/i.test(n.name));
/**
 * A Tree spirit in the bot's way to its first branch, raised by it or by another player (quest_zanaris.rs2 raises none
 * beside another). Past the quest it is somebody else's.
 */
const spiritToFight = all(spiritNear, not(finished(ID)), not(spiritDead), `!${BRANCH}`, `!${STAFF}`);
const fightsSpirit = (v: PlanView) =>
    v.state.nearbyNpcs.some(n => /^Tree spirit$/i.test(n.name) && n.index === v.state.player?.combat.targetIndex);
const DRAYNOR_BANK = { x: 3092, z: 3243, radius: 3 };

// What goes through the Magic door: the knife, the staffs and one food: a death keeps three of them, a staff at the least. The rest (the axe,
// spare food, anything picked up) is dropped where the bot stands.
const EXIT_FOOD = 1;
const extras = (v: PlanView): { item: string; count: number }[] => {
    const slots = new Map<string, number>();
    for (const i of v.state.inventory)
        if (!/^(Knife|Dramen staff)$/i.test(i.name) && !isTeleportRune(i.name))
            slots.set(i.name, (slots.get(i.name) ?? 0) + 1);
    let spare = EXIT_FOOD;
    const out: { item: string; count: number }[] = [];
    for (const [name, count] of slots) {
        const keep = FOODS.includes(name) ? Math.min(spare, count) : 0;
        spare -= keep;
        if (count > keep) out.push({ item: exactName(name).source, count: count - keep });
    }
    return out;
};
// Below this share of Hitpoints a spare food is eaten rather than dropped: the run south meets rats and skeletons.
const EXIT_EAT_BELOW = 0.7;
const hurt = (v: PlanView) => v.hp.current < v.hp.max * EXIT_EAT_BELOW;
const DOOR = { x: 2874, z: 9750 };
const DOOR_STAND = { x: 2873, z: 9750 };
const SHED_STAND = { x: 3202, z: 3171 };

const TREE = { x: 2860, z: 9738 };
const SWAMP = { x: 3148, z: 3203 };
/** A staff held, at the tree with the axe: the spares are cut now or not at all. */
const cutsSpare = (v: PlanView) =>
    v.inv(STAFF) > 0 &&
    v.inv(STAFF) < STAVES &&
    hasAxe(v) &&
    near(v, TREE.x, TREE.z, 6) &&
    v.runs('chop-dramen') < 2 * STAVES &&
    !demonOnMe(v);

export const outOfWild: Step[] = [
    // --- out of the Wilderness: nothing else runs there (every other task ends at the Wilderness guard) ---
    flee('wild-out', [SHED_STAND.x, SHED_STAND.z], inWild, { tol: 2, p: { wilderness: true } }),
];

/** In the Entrana dungeon and on its island: the axe, the tree, the staffs, and out by the Magic door. */
export const caveSteps: Step[] = [
    mix('carve', 'Knife', BRANCH, /Dramen staff/, BRANCH, { obtains: [STAFF], retry: 2 }),
    stage(
        [inDungeon, held(STAFF), not(cutsSpare)],
        // Out by the Magic door: run clear of a demon, eat or drop what the door would not be safe with, open it.
        flee('door-run', [DOOR_STAND.x, DOOR_STAND.z], demonOnMe, { tol: 1, skip: 4 }),
        eat('door-eat', fishPattern(FOODS).source, [
            hurt,
            v => extras(v).some(e => FOODS.includes(e.item.slice(1, -1))),
        ]),
        raw(c =>
            phase(items, v => ({ drop: extras(v) }), {
                name: 'door-trim',
                when: staged(c, v => extras(v).length > 0),
            }),
        ),
        // Opted into the Wilderness: the door lands there while the phase still runs.
        raw(c =>
            locOp(
                'magic-door',
                '^Magic door$',
                '^Open$',
                { ...DOOR },
                staged(c, v => extras(v).length === 0),
                // The walk up to it may open it: the bot is out, and the run fails for the way back in.
                F(3),
                // `escape`: the only way out, so it starts with no food left and under attack.
                { wilderness: true, escape: true },
            ),
        ),
    ),
    stage(
        inDungeon,
        // A Greater demon on the bot: running outpaces it, and fighting one unarmed costs a pack of food. The approaches keep clear
        // of their spawns; this is the rescue.
        flee('dodge-demon', [2834, 9768], demonOnMe, { tol: 3, skip: 4 }),
        // --- the tree: fight the spirit it raises, then cut the branch ---
        // Another player's is waited for: dead by him, the next chop raises the bot's own. A demon may come for a bot that waits.
        fight('spirit', 'Tree spirit', [TREE.x, TREE.z, 8], spiritToFight, {
            p: { skill: 'Strength', allowMaxed: true, food: FOOD, eatBelow: 0.5, maxLevelGap: 60 },
            until: any(not(spiritToFight), all(demonOnMe, not(fightsSpirit))),
            once: true,
            lone: true,
        }),
        // Straight from the zombies to the tree passes the Greater demons (spawns (2861,9747), (2862,9751), wander 6): go round
        // them on the west side. The Black demons stand north of the zombies.
        go('to-tree', [2858, 9736], [hasAxe, `!${BRANCH}`, `!${STAFF}`, (v: PlanView) => !near(v, TREE.x, TREE.z, 6)], {
            tol: 2,
            skip: 2,
            p: {
                waypoints: [
                    { x: 2848, z: 9752 },
                    { x: 2850, z: 9743 },
                ],
            },
        }),
        op(
            'chop-dramen',
            'Dramen tree',
            '^Chop',
            [TREE.x, TREE.z, 2],
            [hasAxe, `!${BRANCH}`, any(`!${STAFF}`, cutsSpare)],
            {
                skip: 6,
                lone: true,
                // Raised, or another player's: either way the fight is next.
                until: spiritToFight,
            },
        ),
        // The axe comes off the Entrana zombies.
        fight('get-axe', 'Zombie', [2847, 9761, 8], [not(hasAxe), `!${BRANCH}`, `!${STAFF}`], {
            p: {
                skill: 'Strength',
                allowMaxed: true,
                food: [...FOODS],
                loot: exact(['Bronze axe', 'Iron axe'], 'what the Entrana zombies drop'),
                maxLevelGap: 60,
            },
            until: hasAxe,
            once: true,
        }),
    ),
    // --- Entrana surface: the cave monk's ladder (one way) ---
    talk('ladder', who('Cave monk', [2822, 3374, 2]), [onEntrana, floor(0), `!${STAFF}`, `!${BRANCH}`], {
        ch: ['risk'],
        retry: 2,
    }),
    op('off-deck', 'Gangplank', /Cross/, undefined, onDeck, { on: [2834, 3333, 1] }),
];

/** The mainland while `due` and with no staff: ship out bare of axe and gear, with food for `leastHp` at the least, each sure to heal `heals`. */
export const boatOut = (due: Cond[], leastHp = MIN_HP, heals = HEALS): Step => {
    const keep = ['Knife', ...fishHealing(heals)];
    const junk = (v: PlanView) => v.state.inventory.some(i => !keep.includes(i.name));
    return stage(
        [...due, `!${STAFF}`, `!${BRANCH}`],
        // The axe and the worn gear stay in the Draynor bank: the monk refuses them, and a dropped rune axe would be lost.
        bank('stash', DRAYNOR_BANK, { keep }, junk, { retry: 2 }),
        raw(c =>
            roomToUndress('strip-room', () => ({ area: DRAYNOR_BANK, keep: ['Knife'] }), staged(c, not(junk)), F(2)),
        ),
        raw(c => unequipAll('strip', staged(c, not(junk), geared), { onFail: 'retry', maxFails: 2 })),
        // Bare, the pack has room for the Tree spirit fight (11 to 13 sharks unarmed) and a margin: fill it with food.
        bank(
            'stock',
            DRAYNOR_BANK,
            {
                keep,
                take: [{ fill: foodOf(heals), count: STOCK_FOOD }],
            },
            [not(junk), not(geared), not(stocked(leastHp, heals))],
            { retry: 2 },
        ),
        talk('board', who(/Monk of Entrana/, [3047, 3236, 2]), [not(junk), not(geared), stocked(leastHp, heals)], {
            ch: ['Yes, okay'],
            p: { travels: true },
        }),
    );
};

export default questSteps(ID, {
    name: 'lost-city',
    description:
        'Lost City to done: Warrior at the swamp camp, leprechaun tree, Shamus, bank the axe and gear, ship to Entrana, cave monk ladder, zombie axe, Dramen tree and Tree Spirit, branch, staff, out by the Magic door and south through the Wilderness, wear the staff, shed door.',
    requires: {
        'Woodcutting 36, Crafting 31': v => v.level('Woodcutting') >= 36 && v.level('Crafting') >= 31,
    },
    fails: { retry: 3 },
    healAtBank: healsAfterDeath([fishLeft(HEALS, MIN_FOOD)]),
    kit: [{ item: /^knife$/i, label: 'Knife' }],
    // The quest tab, the story markers and the Dramen items; chopping and walking cycles do not count.
    progress: v =>
        [
            v.quest(ID),
            spoken(v) ? 'spoken' : '',
            inDungeon(v) ? 'dungeon' : '',
            spiritDead(v) ? 'spirit' : '',
            held(BRANCH)(v) ? 'branch' : '',
            `staff ${v.inv(STAFF)}${wornStaff(v) ? ' worn' : ''}`,
        ].join('|'),
    steps: [
        ...outOfWild,
        raw(toHeal),
        // --- the end: staff on, through the shed door ---
        open('enter-shed', 'Door', [3202, 3171], [wornStaff, mainland], { on: [3202, 3169] }),
        wear('wear-staff', [STAFF], [STAFF, not(wornStaff), mainland], { retry: 2 }),
        readJournal(ID, 'start'),
        ...caveSteps,
        stage(
            mainland,
            boatOut([started(ID), spoken]),
            // --- the swamp: Warrior, the leprechaun tree, Shamus ---
            stage(
                [started(ID), not(spoken)],
                talk('shamus', { npc: '^Shamus$' }, shamusNear, {
                    // The second is what he offers once he has told the way (a restart that lost his dialog asks again).
                    ch: ['How does it fit|How do I get to Zanaris again'],
                    // One another player's chop called answers the bot's with a page of his own, which the talk takes for its
                    // dialog, and he leaves with whoever is done first: talk again, or chop again.
                    lone: true,
                }),
                // Any axe cuts the leprechaun tree; the stash banks it again before the boat. It is no `kit` item: the kit stays in the pack.
                bank(
                    'fetch-axe',
                    undefined,
                    {
                        keep: [...KIT_NAMES, ...TELEPORT_KIT],
                        take: [AXE],
                    },
                    [not(hasAxe), not(shamusNear)],
                    { retry: 2 },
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
