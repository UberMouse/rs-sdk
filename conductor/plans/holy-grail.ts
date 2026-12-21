// Holy Grail (quest id grail; wiki/quests/holy-grail.md, learnings/ships.md): Arthur, Merlin, Entrana (High Priest ->
// Crone), Galahad (napkin), gear from the Seers bank, Draynor Manor whistles, ship to Karamja, the six heads, whistle
// into the blighted Fisher Realm, Black Knight Titan (Excalibur worn, Protect from Melee), Fisherman -> Grail bell,
// ring -> castle, Fisher King, whistle out, ship back, Percival in the Goblin Village sacks (takes a whistle), ship
// to Karamja again, whistle into the restored realm, Holy grail, whistle out, ship to Ardougne, Arthur.
// The quest tab shows none/started/done only, so progress rides on markers that survive a restart:
//   * Holy table napkin held = Galahad done; Excalibur (pack or worn) = gear fetched; Magic whistles held (2, then 1
//     once Percival has taken one); a Holy grail held; Grail bell held.
//   * Coins count the fares paid (start with 290-300, a fare is 30): the sailing out leaves 270 and the customs fare
//     back 240, so "two whistles and coins >= 260" = the first trip is still to come (or under way) and "two whistles,
//     fewer coins" = Percival is next. The
//     blow-in at the heads is told apart from the blow-out return by the Fisher King dialog in the history.
//   * Entrana and the Fisher Realm are told apart by place; the quay at Port Sarim (3048,3234) is where the Entrana
//     boat returns (Galahad next). The 10-page dialog history tells the talk steps apart inside one run; after a restart
//     those steps are repeated, which is harmless.
// Needs: Merlin's Crystal done with Excalibur banked (Seers Village) with rune armour (chainbody: the platebody needs Dragon Slayer) + boots + 20 lobsters, Attack
// 70+, Prayer 43+ (Protect from Melee), 290-300 coins and nothing else in the pack (the Entrana boat refuses gear).
import { phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import {
    at,
    bankAt,
    dialog,
    itemOp,
    locOp,
    one,
    openLoc,
    stairs,
    talkTo,
    tile,
    upTo,
    walk,
    wear,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import {
    box,
    dialogOpen as dlg,
    lvl,
    px,
    pz,
    saidLine as seen,
    started as questStarted,
    wears,
} from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import pickup from '@conductor/tasks/pickup';

const ID = 'grail';

const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const napkin = (v: PlanView) => v.inv('Holy table napkin');
const whistles = (v: PlanView) => v.inv('Magic whistle');
const bell = (v: PlanView) => v.inv('Grail bell');
const grail = (v: PlanView) => v.inv('Holy grail');
const coins = (v: PlanView) => v.inv('Coins');
const excTotal = (v: PlanView) =>
    v.inv('Excalibur') + v.state.equipment.filter(i => /^excalibur$/i.test(i.name)).length;
const excWorn = (v: PlanView) => wears(v, /^excalibur$/i);

const merlinSeen = (v: PlanView) => seen(v, /Holy Grail is likely to reside|powerful artefact indeed/i);
const croneSeen = (v: PlanView) => seen(v, /six heads face|Good luck with that/i);
const fishSeen = (v: PlanView) => seen(v, /Just ring one of the bells|ALWAYS bells/i);
const ringSeen = (v: PlanView) => seen(v, /Somehow you are now inside|Welcome to the Grail castle/i);
const fkSeen = (v: PlanView) => seen(v, /knight of the round table|waiting for my son/i);

// Places.
const realm = (v: PlanView) => pz(v) > 4600 && px(v) >= 2600 && px(v) <= 2850;
const blighted = (v: PlanView) => realm(v) && px(v) >= 2730;
const restored = (v: PlanView) => realm(v) && px(v) < 2730;
const west = (v: PlanView) => px(v) < 2791;
const island = (v: PlanView) => box(v, 2815, 2870, 3320, 3365, 0);
const karamja = (v: PlanView) => box(v, 2700, 2990, 3100, 3265, 0);
const atHeads = (v: PlanView) => box(v, 2740, 2743, 3234, 3237, 0);
const mainland = (v: PlanView) => !realm(v) && !karamja(v) && !island(v);
const quayEntrana = (v: PlanView) => box(v, 3046, 3050, 3233, 3235, 0);
const nearSacks = (v: PlanView) => box(v, 2950, 2970, 3498, 3516, 0);
const topManor = (v: PlanView) => box(v, 3095, 3115, 3350, 3375, 2);

// The first trip is still to come: two whistles and the fares unpaid (or no fare yet seen), or a single whistle (Percival
// has taken one) and the grail not yet taken.
const firstTrip = (v: PlanView) => whistles(v) >= 2 && coins(v) >= 260;
const secondTrip = (v: PlanView) => whistles(v) === 1 && grail(v) === 0;
const wantIn = (v: PlanView) => firstTrip(v) || secondTrip(v);
const prayerPoints = (v: PlanView) => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0;
const titanReady = (v: PlanView) => blighted(v) && bell(v) === 0 && !west(v) && !fishSeen(v) && excWorn(v);
const hasGear = (v: PlanView) => excWorn(v) && v.state.equipment.length >= 2;

const M3 = { maxFails: 3 };
const M4 = { maxFails: 4 };
const arthur = { npc: '^King Arthur$', at: at(2764, 3515, 3) };
// Step off a ship's deck (level 1) by its gangplank.
const gang = (name: string, x: number, z: number, when: Predicate) =>
    locOp(name, '^Gangplank$', 'Cross', undefined, when, M4, { tile: tile(x, z, 1) });
const customs = (name: string, x: number, z: number, when: Predicate) =>
    talkTo(name, { npc: '^Customs officer$', at: at(x, z, 3) }, when, M4, {
        choices: ['Can I journey', 'Search away', '^Ok'],
        travels: true,
    });
const blow = (name: string, when: Predicate) => itemOp(name, '^Magic whistle$', '^Blow$', when, M4);
const titan = {
    target: 'Black Knight Titan',
    area: { x: 2791, z: 4722, radius: 6 },
    weapon: 'Excalibur',
    food: ['Swordfish', 'Lobster'],
    maxLevelGap: 40,
    skill: 'Strength' as const,
    allowMaxed: true,
};

export default questPlan(ID, {
    name: 'holy-grail',
    description:
        'Holy Grail to done: Arthur, Merlin, Entrana High Priest, Galahad napkin, Seers gear, Draynor Manor whistles, ships to Karamja, six heads, Black Knight Titan, Fisherman bell, Fisher King, Percival, restored realm grail, Arthur.',
    requires: {
        'coins for the four fares (120+) unless the quest is far on': v => coins(v) >= 30 || done(v) || grail(v) > 0,
    },
    // The quest tab, the story markers and the key items held; walking and fighting cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['merlin', merlinSeen],
            ['crone', croneSeen],
            ['fisher', fishSeen],
            ['castle', ringSeen],
            ['knight', fkSeen],
            ['excalibur', w => excTotal(w) > 0],
            ['whistle', w => whistles(w) > 0],
            ['napkin', w => napkin(w) > 0],
            ['bell', w => bell(w) > 0],
            ['grail', w => grail(w) > 0],
        ]),
    phases: [
        // The whistle room (south of the door) has no walk out: pass back through the door, which swings the player north.
        openLoc(
            'leave-whistle-room',
            '^Door$',
            undefined,
            v => topManor(v) && pz(v) <= 3360 && whistles(v) >= 2,
            M3,
            tile(3106, 3361, 2),
        ),
        // The walk down from the manor's top floor is not planned: take the stairs by hand.
        stairs(
            'manor-down',
            '^Staircase$',
            '^Climb-down$',
            at(3106, 3363, 2, 2),
            v => topManor(v) && pz(v) >= 3361 && whistles(v) >= 2,
            M3,
        ),
        stairs(
            'manor-down-1',
            '^Staircase$',
            '^Walk-down$',
            at(3108, 3365, 2, 1),
            v => box(v, 3095, 3125, 3352, 3377, 1) && whistles(v) >= 2,
            M3,
        ),
        // The workshop door only lets the walk out with the quest token (talk's own walk does not carry it).
        walk('leave-workshop', { x: 2760, z: 3512, level: 0 }, v => box(v, 2762, 2772, 3494, 3503, 1), M3, {
            met: ['quest:grail>=1'],
            tolerance: 3,
        }),
        // --- decks: step off the ship ---
        gang('off-entrana-deck', 2834, 3333, v => box(v, 2830, 2840, 3327, 3335, 1)),
        gang('off-sarim-deck-a', 3048, 3232, v => box(v, 3044, 3052, 3228, 3234, 1)),
        gang('off-sarim-deck-b', 3031, 3217, v => box(v, 3030, 3036, 3213, 3220, 1)),
        gang('off-musa-deck', 2956, 3144, v => box(v, 2950, 2960, 3138, 3146, 1)),
        gang('off-brimhaven-deck', 2774, 3234, v => box(v, 2770, 2780, 3230, 3238, 1)),
        gang('off-ardougne-deck', 2683, 3269, v => box(v, 2679, 2688, 3264, 3272, 1)),

        // --- finish: the grail to Arthur ---
        talkTo('arthur-finish', arthur, v => grail(v) > 0 && mainland(v), M4),
        customs('ship-ardougne', 2772, 3228, v => grail(v) > 0 && karamja(v)),
        blow('blow-out-grail', v => grail(v) > 0 && restored(v)),

        // --- the restored realm: the grail on the castle's top floor ---
        phase(
            pickup,
            { area: { x: 2649, z: 4684, level: 2, radius: 2 }, items: [{ item: 'Holy grail', count: 1 }] },
            { name: 'take-grail', when: v => restored(v) && grail(v) === 0 && lvl(v) === 2, ...M4 },
        ),
        walk('to-grail', { x: 2650, z: 4684, level: 2 }, v => restored(v) && grail(v) === 0 && lvl(v) !== 2, M4, {
            tolerance: 1,
        }),

        // --- the blighted realm ---
        blow('blow-out-realm', v => blighted(v) && fkSeen(v) && ringSeen(v)),
        talkTo(
            'fisher-king',
            { npc: '^The Fisher King$', at: at(2762, 4687, 2, 1) },
            v => blighted(v) && bell(v) > 0 && ringSeen(v) && !fkSeen(v),
            M4,
            { choices: ["You don't look too well"] },
        ),
        itemOp('ring', '^Grail bell$', '^Ring$', v => blighted(v) && bell(v) > 0 && !ringSeen(v), M4, {
            at: at(2762, 4694, 2),
            expect: 'inside the castle|Welcome to the Grail castle',
        }),
        phase(
            pickup,
            { area: { x: 2762, z: 4694, radius: 2 }, items: [{ item: 'Grail bell', count: 1 }] },
            { name: 'bell', when: v => blighted(v) && bell(v) === 0 && fishSeen(v), ...M3 },
        ),
        talkTo(
            'fisherman',
            { npc: '^Fisherman$', at: at(2802, 4706, 2) },
            v =>
                blighted(v) &&
                bell(v) === 0 &&
                west(v) &&
                (!fishSeen(v) || (v.last?.phase === 'bell' && v.last.status !== 'done')),
            M4,
            { choices: ['get into the castle'] },
        ),
        // Protect from Melee while the Prayer points last (43 points last about 100 s), then plain melee with food.
        phase(
            combat,
            { ...titan, prayers: ['Protect from Melee'] },
            {
                name: 'titan',
                when: v => titanReady(v) && prayerPoints(v) > 0,
                until: v => blighted(v) && west(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(combat, titan, {
            name: 'titan-melee',
            when: v => titanReady(v),
            until: v => blighted(v) && west(v),
            maxFails: 3,
        }),

        // --- the heads on Karamja ---
        blow('blow-in', v => atHeads(v) && wantIn(v) && !fkSeen(v)),
        walk(
            'to-heads',
            { x: 2741, z: 3235 },
            v => karamja(v) && !atHeads(v) && wantIn(v) && !fkSeen(v) && hasGear(v),
            M4,
            { tolerance: 1 },
        ),
        // Back from the realm with two whistles: ship to Port Sarim from Musa Point, then Percival.
        customs('ship-musa-back', 2954, 3147, v => karamja(v) && grail(v) === 0 && whistles(v) >= 2 && fkSeen(v)),

        // --- Percival in the Goblin Village sacks ---
        dialog('percival', v => dlg(v) && nearSacks(v), M4, { choices: ['Your father wishes to speak to you'] }),
        openLoc(
            'sacks',
            '^Sacks$',
            at(2960, 3509, 2),
            v => mainland(v) && !dlg(v) && whistles(v) >= 2 && coins(v) < 260 && napkin(v) > 0,
            M4,
        ),

        // --- ships out from Port Sarim ---
        talkTo(
            'ship-karamja',
            { npc: '^Captain Tobias$', at: at(3028, 3216, 3) },
            v => mainland(v) && hasGear(v) && wantIn(v) && coins(v) >= 30,
            M4,
            { choices: ['Yes please'], travels: true },
        ),

        // --- whistles from Draynor Manor ---
        phase(
            pickup,
            { area: { x: 3107, z: 3359, level: 2, radius: 2 }, items: [{ item: 'Magic whistle', count: 2 }] },
            {
                name: 'whistle-pickup',
                when: v => topManor(v) && whistles(v) < 2 && napkin(v) > 0,
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        openLoc(
            'whistle-door',
            '^Door$',
            at(3106, 3361, 1, 2),
            v =>
                napkin(v) > 0 &&
                whistles(v) === 0 &&
                hasGear(v) &&
                (!topManor(v) || v.last?.phase === 'whistle-pickup'),
            M4,
            tile(3106, 3361, 2),
        ),

        // --- gear from the Seers bank, then wear it ---
        wear('wear', ['Excalibur', 'Mithril platebody', 'Mithril platelegs'], v => v.inv('Excalibur') > 0, M3),
        bankAt(
            'gear',
            { x: 2726, z: 3492, radius: 5 },
            { take: [...one('Excalibur', 'Mithril platebody', 'Mithril platelegs'), upTo('Swordfish', 10)] },
            v => napkin(v) > 0 && excTotal(v) === 0 && mainland(v),
            M3,
        ),

        // --- Entrana: High Priest (Crone), then back and Galahad ---
        talkTo(
            'galahad',
            { npc: 'Galahad', at: at(2612, 3474, 2) },
            v => started(v) && napkin(v) === 0 && mainland(v) && excTotal(v) === 0 && (croneSeen(v) || quayEntrana(v)),
            M4,
            { choices: ['I seek an item from the realm'] },
        ),
        talkTo(
            'entrana-back',
            { npc: '^Monk of Entrana$', at: at(2835, 3336, 2) },
            v => island(v) && croneSeen(v),
            M4,
            { choices: ["Yes, I'm ready"], travels: true },
        ),
        talkTo('high-priest', { npc: '^High Priest$', at: at(2851, 3349, 2) }, v => island(v) && !croneSeen(v), M4, {
            choices: ['Ok, I will go searching'],
        }),
        talkTo(
            'entrana-out',
            { npc: '^Monk of Entrana$', at: at(3047, 3236, 2) },
            v =>
                started(v) &&
                napkin(v) === 0 &&
                mainland(v) &&
                merlinSeen(v) &&
                !croneSeen(v) &&
                !quayEntrana(v) &&
                excTotal(v) === 0,
            M4,
            { choices: ['Yes, okay'], travels: true },
        ),

        // --- start: Arthur, Merlin ---
        talkTo(
            'merlin',
            { npc: '^Merlin$', at: at(2767, 3500, 2, 1) },
            v =>
                started(v) &&
                napkin(v) === 0 &&
                mainland(v) &&
                !merlinSeen(v) &&
                !croneSeen(v) &&
                !quayEntrana(v) &&
                excTotal(v) === 0,
            M4,
            { choices: ['Thank you for the advice'] },
        ),
        talkTo('arthur-start', arthur, v => v.quest(ID) === 'none', M4, {
            choices: ['Tell me of this quest', "I'd enjoy trying that"],
        }),
    ],
});
