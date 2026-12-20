import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    bankAt,
    F,
    flee,
    ladderDown,
    ladderUp,
    locOp,
    openLoc,
    search,
    stairs,
    talkTo,
    talkUse,
    tile,
    upTo,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    has,
    inCombat as fighting,
    px,
    pz,
    started as questStarted,
    wears as worn,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';

const ID = 'ikov';
const FOOD = ['Swordfish'];
const done = (v: PlanView) => v.questDone(ID);
const started = (v: PlanView) => questStarted(v, ID);
// Unlike lib/view's nearNpc, only an NPC in combat within 3 tiles: the one fighting the bot.
const nearNpc = (v: PlanView, re: RegExp) =>
    v.state.nearbyNpcs.some(n => re.test(n.name) && n.inCombat && n.distance <= 3);

const underground = (v: PlanView) => pz(v) > 5000;
const startRoom = (v: PlanView) => underground(v) && pz(v) >= 9780;
const southCave = (v: PlanView) => underground(v) && pz(v) < 9780;
const bootsOn = (v: PlanView) => worn(v, /^boots of lightness$/i);
const bootsHeld = (v: PlanView) => has(v, 'Boots of lightness');

const webClosed = (v: PlanView) =>
    v.state.nearbyLocs.some(
        l => /^web$/i.test(l.name) && l.x === 2654 && l.z === 9766 && l.options.some(o => /slash/i.test(o)),
    );

const nearWeb = (v: PlanView) => Math.abs(px(v) - 2654) + Math.abs(pz(v) - 9765) <= 3;

const ARROWS = 30;
const ice = (v: PlanView) =>
    v.inv('Ice arrows') + v.state.equipment.filter(i => /^ice arrows$/i.test(i.name)).reduce((a, i) => a + i.count, 0);
const lever = (v: PlanView) => v.inv('Lever');
// Standing at the bracket with no lever and no mended lever left: it was fitted and pulled (the client keeps no trace of
// it), and the way east to the chests is open.
const atBracket = (v: PlanView) => Math.abs(px(v) - 2671) + Math.abs(pz(v) - 9805) <= 8;
const fish = (v: PlanView) => v.inv('Swordfish');
// The lava bridge before the lever room needs weight below zero (about five swordfish with the boots), so the first
// trip is made light; the ice spiders at the chests then eat a lot, so the fish are restocked once the lever is pulled.
const leverDone = (v: PlanView) =>
    underground(v) && needFish(v) && atBracket(v) && px(v) <= 2690 && lever(v) === 0 && !mendedLever(v);
const lowFoodEast = (v: PlanView) => underground(v) && bootsOn(v) && ice(v) < ARROWS && fish(v) < 2 && px(v) > 2690;
const needFish = (v: PlanView) =>
    bootsOn(v) && ice(v) < ARROWS && fish(v) < 10 && v.inv('Limpwurt root') < 20 && !hasArmadyl(v);
const needRoots = (v: PlanView) => ice(v) >= ARROWS && v.inv('Limpwurt root') < 20;
const soft = F(25);
// The six chests (the arrows sit in one at a time), in the order of a short loop; the stand tile is north of each.
const CHESTS = [
    { x: 2710, z: 9850 },
    { x: 2719, z: 9838 },
    { x: 2738, z: 9835 },
    { x: 2745, z: 9821 },
    { x: 2747, z: 9848 },
    { x: 2729, z: 9850 },
];
const chestOf = (k: number) => CHESTS[k] ?? { x: 0, z: 0 };
const chestAt = (v: PlanView, k: number, name: RegExp) =>
    v.state.nearbyLocs.some(l => name.test(l.name) && l.x === chestOf(k).x && l.z === chestOf(k).z);
const nearChestK = (v: PlanView, k: number) => Math.abs(px(v) - chestOf(k).x) + Math.abs(pz(v) - chestOf(k).z) <= 3;
const nearAnyChest = (v: PlanView) => CHESTS.some((_, k) => nearChestK(v, k));
// The chests stand in gaps of the cave walls; the walk to within 3 tiles lands on whichever side is reachable and the server walks the rest.
const stand = (k: number) => ({ x: chestOf(k).x, z: chestOf(k).z, tolerance: 3 });

const mendedLever = (v: PlanView) =>
    v.state.nearbyLocs.some(
        l => /^lever$/i.test(l.name) && l.x === 2671 && l.z === 9804 && l.options.some(o => /^pull$/i.test(o)),
    );
const sweeping = (v: PlanView) =>
    ice(v) < ARROWS &&
    v.inv('Limpwurt root') < 20 &&
    !inTemple(v) &&
    underground(v) &&
    bootsOn(v) &&
    lever(v) === 0 &&
    !leverDone(v) &&
    fish(v) > 0 &&
    !mendedLever(v) &&
    (px(v) > 2690 || atBracket(v) || fish(v) > 6);

const leverFetch = (v: PlanView) =>
    bootsOn(v) &&
    lever(v) === 0 &&
    underground(v) &&
    ice(v) < ARROWS &&
    px(v) < 2690 &&
    !atBracket(v) &&
    !mendedLever(v) &&
    fish(v) <= 6 &&
    v.inv('Limpwurt root') < 20 &&
    !inTemple(v);
// The lever room is entered from the start room's west side; from the far side of the fear gate it reads unreachable.
const leverCutOff = (v: PlanView) => v.state.groundItems.some(i => /^lever$/i.test(i.name) && i.reachable === false);

const anyNpc = (v: PlanView, re: RegExp, dist: number) =>
    v.state.nearbyNpcs.some(n => re.test(n.name) && n.distance <= dist);
const roots = (v: PlanView) => v.inv('Limpwurt root');
// After the chests: the roots are in the pack and the ice arrows held.
const armed = (v: PlanView) => roots(v) >= 20;
// The corridor south of the Fire Warrior's door, and the rooms north of it.
const corridor = (v: PlanView) => underground(v) && box(v, 2636, 2656, 9857, 9869);
const northRooms = (v: PlanView) => underground(v) && px(v) >= 2620 && px(v) <= 2700 && pz(v) >= 9871;
const onLever = (v: PlanView) => Math.abs(px(v) - 2665) <= 1 && Math.abs(pz(v) - 9855) <= 1;
const nearLever = (v: PlanView) => Math.abs(px(v) - 2665) + Math.abs(pz(v) - 9853) <= 5;
const trapStage = (v: PlanView) => armed(v) && underground(v) && !corridor(v) && !northRooms(v);
const ground = (v: PlanView, re: RegExp) => v.state.groundItems.some(i => re.test(i.name));
const lowHp = (v: PlanView) => (v.state.player?.hp ?? 99) < (v.state.player?.maxHp ?? 99) * 0.45 && fish(v) === 0;
// The temple proper, past the Fire Warrior's door and Winelda's teleport.
const inTemple = (v: PlanView) => underground(v) && pz(v) >= 9857 && !(px(v) >= 2640 && px(v) <= 2660 && pz(v) <= 9869);
const hasArmadyl = (v: PlanView) => has(v, 'Armadyl pendant') || worn(v, /^armadyl pendant$/i);
const guardiansNear = (v: PlanView) =>
    v.state.nearbyNpcs.some(n => /^Guardian of Armadyl$/i.test(n.name) && n.distance <= 8 && n.reachable === true);
const hasKey = (v: PlanView) => has(v, 'Shiny key');
const warriorRe = /^Fire Warrior of Lesarkus$/i;

const defend = (name: string) =>
    phase(
        combat,
        {
            target: name,
            skill: 'Ranged',
            weapon: 'Yew shortbow',
            ammo: 'Rune arrow',
            area: { x: 2660, z: 9815, radius: 70 },
            food: FOOD,
            loot: ['Rune arrow'],
            prayers: name === 'Ice spider' ? [] : ['Protect from Melee'],
            maxLevelGap: 80,
        },
        {
            name: `defend-${name.toLowerCase().replace(/ /g, '-')}`,
            when: v => !done(v) && fighting(v) && nearNpc(v, new RegExp(`^${name}$`, 'i')) && has(v, 'Swordfish'),
            until: v => !fighting(v),
            onFail: 'continue',
            maxFails: 10,
        },
    );

const chestPhases = CHESTS.flatMap((c, k) => [
    locOp(
        `chest-open-${k}`,
        '^Closed chest$',
        '^Open$',
        stand(k),
        v => sweeping(v) && nearChestK(v, k) && chestAt(v, k, /^closed chest$/i),
        soft,
        { tile: c, unreachable: true },
    ),
    search(
        `chest-search-${k}`,
        '^Open chest$',
        c,
        stand(k),
        'found',
        v => sweeping(v) && nearChestK(v, k) && chestAt(v, k, /^open chest$/i),
        F(300),
    ),
    walk(
        `chest-next-${k}`,
        stand((k + 1) % CHESTS.length),
        v => sweeping(v) && nearChestK(v, k) && chestAt(v, k, /^open chest$/i),
        soft,
        { tolerance: 3 },
    ),
]);

// A fight breaks the loop: walk on from the chest nearest to where the bot stands.
const nearestChest = (v: PlanView) =>
    CHESTS.map((c, k) => ({ k, d: Math.abs(px(v) - c.x) + Math.abs(pz(v) - c.z) })).sort((a, b) => a.d - b.d)[0]?.k ??
    0;
const chestApproach = CHESTS.map((_, k) =>
    walk(`to-chest-${k}`, stand(k), v => sweeping(v) && !nearAnyChest(v) && nearestChest(v) === k, soft, {
        tolerance: 3,
    }),
);
const BANK = { x: 2655, z: 3283, radius: 10 };

export default questPlan(ID, {
    name: 'temple-of-ikov',
    description: 'Temple of Ikov (draft).',
    // The quest tab, the boots, lever, arrows, roots and pendant of the quest in order, and the place; the fish and the
    // arrows and roots gathered are no progress until the full set is held.
    progress: v =>
        [
            v.quest(ID),
            bootsHeld(v) || bootsOn(v) ? 'boots' : '',
            lever(v) > 0 || mendedLever(v) ? 'lever' : '',
            mendedLever(v) ? 'mended' : '',
            ice(v) >= ARROWS ? 'arrows' : '',
            armed(v) ? 'roots' : '',
            hasArmadyl(v) ? 'pendant' : '',
            inTemple(v) ? 'temple' : startRoom(v) ? 'start-room' : southCave(v) ? 'south-cave' : '',
        ].join('|'),
    phases: [
        defend('Skeleton'),
        defend('Giant bat'),
        defend('Scorpion'),
        defend('Ice spider'),
        wear(
            'wear-pendant',
            ['^Pendant of lucien$'],
            v => has(v, 'Pendant of lucien') && !hasArmadyl(v) && !(inTemple(v) && roots(v) < 20),
            soft,
        ),
        wear('wear-boots', ['^Boots of lightness$'], v => bootsHeld(v), soft),
        stairs('stairs-up', '^Stairs$', '^Climb-up$', at(2638, 9763, 2), v => bootsOn(v) && southCave(v), soft),
        walk(
            'to-web',
            { x: 2653, z: 9764 },
            v => !bootsOn(v) && !bootsHeld(v) && southCave(v) && webClosed(v) && !nearWeb(v),
            soft,
            { tolerance: 1 },
        ),
        // A slash cuts the web half the time and a miss changes nothing the idle rail sees, so the knife is used three times in a row.
        talkUse(
            'web',
            ['^Knife$', '^Knife$', '^Knife$'],
            '^Web$',
            tile(2654, 9766),
            undefined,
            v => !bootsOn(v) && !bootsHeld(v) && southCave(v) && webClosed(v),
            soft,
        ),
        phase(
            pickup,
            { area: { x: 2654, z: 9767, radius: 2 }, items: [{ item: 'Boots of lightness', count: 1 }] },
            { name: 'boots', when: v => !bootsOn(v) && !bootsHeld(v) && southCave(v) && !webClosed(v), ...soft },
        ),
        stairs(
            'stairs-down',
            '^Stairs$',
            '^Climb-down$',
            at(2654, 9808),
            v => !bootsOn(v) && !bootsHeld(v) && startRoom(v) && has(v, 'Lit candle'),
            soft,
        ),
        ...chestPhases,
        ...chestApproach,
        locOp(
            'pull',
            '^Lever$',
            '^Pull$',
            at(2671, 9805),
            v => lever(v) === 0 && underground(v) && mendedLever(v),
            soft,
            {
                tile: tile(2671, 9804),
                unreachable: true,
            },
        ),
        talkUse(
            'bracket',
            ['^Lever$'],
            '^Lever bracket$',
            tile(2671, 9804),
            at(2672, 9805),
            v => lever(v) > 0 && underground(v),
            soft,
        ),
        walk('to-lever', { x: 2654, z: 9809 }, v => leverFetch(v) && leverCutOff(v), soft, { tolerance: 2 }),
        phase(
            pickup,
            { area: { x: 2637, z: 9819, radius: 6 }, items: [{ item: 'Lever', count: 1 }] },
            { name: 'lever', when: v => leverFetch(v), ...soft },
        ),
        bankAt(
            'roots',
            BANK,
            { keep: ['Coins', 'Ice arrows'], take: [upTo('Limpwurt root', 20), upTo('Swordfish', 5)] },
            v => !underground(v) && needRoots(v),
            soft,
        ),
        bankAt(
            'restock',
            BANK,
            { keep: ['Coins', 'Swordfish', 'Ice arrows'], take: [upTo('Swordfish', 14)] },
            v => needFish(v) && !underground(v),
            soft,
        ),
        // The dark stairs are done with: dropping the candle is also the change of state the idle rail wants before the climb.
        phase(
            items,
            { drop: [{ item: '^Lit candle$', count: 1 }] },
            { name: 'drop-candle', when: v => leverDone(v) && has(v, 'Lit candle'), ...soft },
        ),
        ladderUp(
            'ladder-up',
            at(2677, 9804),
            v => underground(v) && (needRoots(v) || lowFoodEast(v) || (leverDone(v) && v.inv('Lit candle') === 0)),
            soft,
        ),
        ladderDown(
            'ladder-down',
            at(2677, 3404),
            v => started(v) && !underground(v) && !hasArmadyl(v) && !needFish(v) && !needRoots(v),
            soft,
        ),
        // Out of food and under half health near the warrior: get out of its range (6 tiles) before anything else.
        flee(
            'warrior-retreat',
            { x: 2665, z: 9852 },
            v => underground(v) && anyNpc(v, warriorRe, 14) && lowHp(v),
            soft,
            { tolerance: 2 },
        ),
        // --- the Fire Warrior: the door opens only after the trap lever (searched with Thieving 42, then pulled) ---
        phase(
            combat,
            {
                target: 'Fire Warrior of Lesarkus',
                skill: 'Ranged',
                weapon: 'Yew shortbow',
                ammo: 'Ice arrows',
                area: { x: 2646, z: 9866, radius: 12 },
                food: FOOD,
                eatBelow: 0.5,
                loot: ['Ice arrows'],
                // Its fire blast is a spell: Protect from Magic stops it.
                prayers: ['Protect from Magic'],
                maxLevelGap: 80,
            },
            {
                name: 'fire-warrior',
                when: v => underground(v) && anyNpc(v, warriorRe, 14) && ice(v) > 0 && !lowHp(v),
                ...soft,
            },
        ),
        phase(
            pickup,
            { area: { x: 2646, z: 9866, radius: 5 }, items: [{ item: 'Ice arrows', count: ARROWS }] },
            {
                name: 'ice-pickup',
                when: v =>
                    corridor(v) &&
                    !anyNpc(v, warriorRe, 14) &&
                    ice(v) < ARROWS &&
                    ground(v, /^ice arrows$/i) &&
                    !lowHp(v),
                ...soft,
            },
        ),
        openLoc(
            'fire-door',
            '^Door$',
            at(2646, 9868),
            v => corridor(v) && !anyNpc(v, warriorRe, 14),
            soft,
            tile(2646, 9870),
        ),
        talkTo(
            'winelda-1',
            { npc: '^Winelda$', at: at(2656, 9873, 2) },
            v => northRooms(v) && roots(v) >= 20 && ice(v) >= 0 && px(v) < 2662,
            soft,
            { choices: ['Yes I do'] },
        ),
        talkTo(
            'winelda-2',
            { npc: '^Winelda$', at: at(2656, 9873, 2) },
            v => northRooms(v) && roots(v) >= 20 && px(v) < 2662,
            soft,
        ),
        locOp('trap-pull', '^Lever$', '^Pull$', undefined, v => trapStage(v) && onLever(v), soft, {
            tile: tile(2665, 9855),
            expect: 'never',
        }),
        walk('to-fire-door', { x: 2646, z: 9868 }, v => trapStage(v) && onLever(v), soft, { tolerance: 1 }),
        locOp(
            'trap-search',
            '^Lever$',
            '^Search for traps$',
            at(2665, 9853),
            v => trapStage(v) && nearLever(v) && !onLever(v),
            soft,
            { tile: tile(2665, 9855), unreachable: true, expect: 'disable the trap' },
        ),
        walk('to-trap-lever', { x: 2665, z: 9852 }, v => trapStage(v) && !nearLever(v), soft, { tolerance: 2 }),
        // The key opens the temple's way out (the surface door); the secret wall at (2643,9892) leads to the Guardians.
        // A scuffle with a passing skeleton or demon fails a pickup once; the twin phase tries again.
        ...['key', 'key-again'].map(name =>
            phase(
                pickup,
                { area: { x: 2628, z: 9859, radius: 3 }, items: [{ item: 'Shiny key', count: 1 }] },
                { name, when: v => inTemple(v) && roots(v) < 20 && !hasKey(v) && !hasArmadyl(v), ...soft },
            ),
        ),
        locOp(
            'wall',
            '^Wall$',
            '^Push$',
            at(2644, 9892),
            v => inTemple(v) && roots(v) < 20 && hasKey(v) && !hasArmadyl(v) && !guardiansNear(v),
            soft,
            { tile: tile(2643, 9892) },
        ),
        ladderUp('temple-ladder', at(2659, 9891), v => underground(v) && hasArmadyl(v), soft),
        // --- the Guardians of Armadyl (the Armadyl ending): the Lucien pendant must be off or they attack ---
        wear('wear-armadyl', ['^Armadyl pendant$'], v => has(v, 'Armadyl pendant'), soft),
        talkTo(
            'guardian',
            { npc: '^Guardian of Armadyl$', at: at(2646, 9899, 3) },
            v =>
                inTemple(v) &&
                roots(v) < 20 &&
                !worn(v, /^pendant of lucien$/i) &&
                !hasArmadyl(v) &&
                hasKey(v) &&
                guardiansNear(v),
            soft,
            { choices: ['seek the Staff', 'Lucien will give me', 'yearly bath', "I'll help"] },
        ),
        phase(
            items,
            { unequip: ['^Pendant of lucien$'] },
            {
                name: 'pendant-off',
                when: v => inTemple(v) && roots(v) < 20 && worn(v, /^pendant of lucien$/i),
                ...soft,
            },
        ),
        // --- the Armadyl ending: Lucien (north of Varrock) falls to anyone wearing the Armadyl pendant ---
        phase(
            combat,
            {
                target: 'Lucien',
                skill: 'Ranged',
                weapon: 'Yew shortbow',
                ammo: 'Rune arrow',
                area: { x: 3176, z: 3476, radius: 8 },
                food: FOOD,
                maxLevelGap: 80,
            },
            {
                name: 'lucien-fight',
                when: v =>
                    !underground(v) && px(v) > 3100 && worn(v, /^armadyl pendant$/i) && anyNpc(v, /^Lucien$/i, 12),
                ...soft,
            },
        ),
        // The temple stands inside McGrubor's Wood: its gate is locked from the inside, the loose railing is the way out.
        locOp(
            'wood-railing',
            '^Loose Railing$',
            '^Squeeze-through$',
            at(2661, 3500),
            v => !underground(v) && hasArmadyl(v) && px(v) < 2662 && pz(v) >= 3460 && pz(v) < 3520,
            soft,
            { tile: tile(2662, 3500) },
        ),
        walk(
            'to-lucien',
            { x: 3176, z: 3479 },
            v => !underground(v) && hasArmadyl(v) && !anyNpc(v, /^Lucien$/i, 12),
            soft,
            {
                tolerance: 3,
            },
        ),
        talkTo('lucien', { npc: '^Lucien$', at: at(2573, 3321, 2) }, v => !started(v) && !done(v), soft, {
            choices: ['mighty hero', 'laugh'],
        }),
    ],
});
