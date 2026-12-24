// Holy Grail (quest id grail; wiki/quests/holy-grail.md, learnings/ships.md): Arthur, Merlin, Entrana (High Priest ->
// Crone), Galahad (napkin), gear from the Seers bank, Draynor Manor whistles, ship to Karamja, the six heads, whistle
// into the blighted Fisher Realm, Black Knight Titan (Excalibur worn, Protect from Melee), Fisherman -> Grail bell,
// ring -> castle (with a Grail Maiden close by), Fisher King, whistle out, ship back, Percival in the Goblin Village sacks (takes a whistle), ship
// to Karamja again, whistle into the restored realm, Holy grail, whistle out, ship to Ardougne, Arthur.
// Where the quest stands is its stage, read from the journal (lib/quest-stage.ts) when the plan starts and after each
// step that moves it. Items say only what is in the pack: the napkin (Galahad), Excalibur, the whistles, the bell, the
// grail. Entrana and the Fisher Realm are told apart by place. Inside the blighted realm the Fisherman and the bell
// move no stage, so those two still read the dialog history; repeating them is harmless.
// Needs: Merlin's Crystal done with Excalibur banked (Seers Village) with rune armour (chainbody: the platebody needs Dragon Slayer) + boots + 20 lobsters, Attack
// 70+, Prayer 43+ (Protect from Melee), 290-300 coins and nothing else in the pack but teleport runes (the Entrana boat refuses gear).
import { fishHealing, foodOf, PLAIN_FOOD } from '@conductor/lib/food';
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { phase, type PlanView } from '@conductor/lib/plan';
import { stageIn, stageIs, stageStale, stagesSeen } from '@conductor/lib/quest-stage';
import { noPestle, PESTLE } from '@conductor/plans/lib/ironman';
import { locOp, one, tile, unequipAll } from '@conductor/plans/lib/phases';
import {
    type O,
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    type If,
    cont,
    dialogOpen,
    fight,
    floor,
    get,
    go,
    inBox,
    inCombat,
    inv,
    item,
    not,
    op,
    open,
    posX,
    posZ,
    questSteps,
    did,
    ran,
    raw,
    saidLine,
    stage,
    staged,
    started,
    stairs,
    tally,
    talk,
    task,
    upTo,
    wear,
    who,
    worn,
} from '@conductor/plans/lib/quest-steps';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';
import { EXCALIBUR, SWORDFISH } from '@conductor/plans/lib/named';

const ID = 'grail';

const napkin = inv('Holy table napkin');
const whistles = inv('Magic whistle');
const bell = inv('Grail bell');
const grail = inv('Holy grail');
const coins = inv('Coins');
const excTotal = tally(v => v.inv(EXCALIBUR) + v.state.equipment.filter(i => /^excalibur$/i.test(i.name)).length);
const excWorn = worn(/^excalibur$/i);

// The phases that can move the quest's stage: the journal is read again after each.
export const MOVERS = [
    'arthur-start',
    'merlin',
    'high-priest',
    'titan',
    'titan-melee',
    'fisher-king',
    'sacks',
    'percival',
];
const toMerlin = stageIs(ID, 'grail_started');
const toCrone = stageIs(ID, 'grail_spoken_merlin');
// From the Crone's directions to the Fisher King's errand: the first trip to the realm.
const toKing = stageIn(ID, 'grail_spoken_crone', 'grail_failed_defeat_titan');
const toPercival = stageIs(ID, 'grail_finding_percival');
const percivalSent = stageIs(ID, 'grail_given_whistle');
/** Past the Fisher King: no Titan any more, so no sword is needed. */
const errand = any(toPercival, percivalSent);
const swordReady = any(excWorn, all(errand, excTotal.none));
// The journal was never read and cannot be yet: a restart found a dialog, a modal or a fight.
const journalUnread: Cond = v => v.journalAge(ID) === undefined;
const journalBlocked = any(v => journalReadBlocker(v.state) !== null, inCombat);
const fishSeen = saidLine(/Just ring one of the bells|ALWAYS bells/i);
const ringSeen = saidLine(/Somehow you are now inside|Welcome to the Grail castle/i);

// Places.
const realm = all(posZ.gt(4600), posX.ge(2600), posX.le(2850));
const blighted = all(realm, posX.ge(2730));
const restored = all(realm, posX.lt(2730));
const west = posX.lt(2791);
const island = inBox(2800, 2870, 3320, 3365, 0); // from Frincos' shop in the west
const karamja = inBox(2700, 2990, 3100, 3265, 0);
const atHeads = inBox(2740, 2743, 3234, 3237, 0);
const mainland = all(not(realm), not(karamja), not(island));
const nearSacks = inBox(2950, 2970, 3498, 3516, 0);
const topManor = inBox(3095, 3115, 3350, 3375, 2);

// The first trip needs both whistles (Percival takes one), the second the one left.
const firstTrip = all(toKing, whistles.ge(2));
const secondTrip = all(percivalSent, whistles.some, grail.none);
const wantIn = any(firstTrip, secondTrip);
const prayerPoints = tally(v => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0);
const titanReady = all(blighted, bell.none, not(west), not(fishSeen), excWorn);
// The Entrana boat refuses arms and armour, worn or carried: all but the fare goes back to the bank.
const armed = all(
    toCrone,
    mainland,
    any(
        v => v.state.equipment.length > 0,
        v => v.state.inventory.some(i => i.name !== 'Coins' && !isTeleportRune(i.name)),
    ),
);

/** The bank has been looked in for the sword the Titan falls to, and it was not there. */
const swordLost = all(toKing, napkin.some, excTotal.none, did('gear').some);
/** Short of the next fare, or of the sword's price and the fares after it. */
const short = all(any(toCrone, toKing, toPercival, percivalSent), any(coins.lt(30), all(swordLost, coins.lt(620))));

const ARTHUR = who('King Arthur', [2764, 3515, 3]);
// Step off a ship's deck (level 1) by its gangplank.
const gang = (name: string, x: number, z: number, when: Cond) =>
    raw(
        locOp(name, '^Gangplank$', 'Cross', undefined, when, { onFail: 'retry', maxFails: 3 }, { tile: tile(x, z, 1) }),
    );
const customs = (name: string, x: number, z: number, when: If) =>
    talk(name, who('Customs officer', [x, z, 3]), when, {
        ch: ['Can I journey', 'Search away', '^Ok'],
        p: { travels: true },
    });
const blow = (name: string, when: If) => item(name, 'Magic whistle', 'Blow', when);
// Take `count` of `it` lying within 2 of (x, z) on the top floor (level 2).
const upstairs = (
    name: string,
    [x, z]: readonly [number, number],
    it: string,
    count: number,
    when: If,
    o?: Pick<O, 'skip' | 'retry'>,
) => task(name, pickup, { area: { x, z, level: 2, radius: 2 }, items: [{ item: it, count }] }, when, o);
// What the Titan fight starts with. Flicked, the prayers cost no points but need one to switch on: a few spare. Without
// them plain melee eats through 10 swordfish (seen: a low-HP failure at 27% of the Titan).
const TITAN_PRAYER = 10;
const TITAN_FOOD = 5;
/** Below TITAN_PRAYER points with more to get back: an altar restores only to the base level. */
const prayerSpent: Cond = v => {
    const prayer = v.state.skills.find(k => k.name === 'Prayer');
    return !!prayer && prayer.level < Math.min(TITAN_PRAYER, prayer.baseLevel);
};
const food = inv(foodOf(12));
// Still to fight him, and on the way there: the second trip (one whistle) does not.
const titanAhead = all(napkin.some, bell.none, grail.none, excWorn, not(errand), any(whistles.none, firstTrip));

/** On the way to him with nothing to eat. */
const unfed = all(titanAhead, food.none, not(fishSeen));
// Out of food by him, with no prayer to stop his hits or hurt already: out by the whistle and back with food. The low-HP
// guard would end the plan there, and a restart start in the same spot. Not by the stage: a restart has not read the
// journal, and cannot in the fight. Two whistles are the first trip.
const beaten = all(
    blighted,
    not(west),
    bell.none,
    whistles.ge(2),
    food.none,
    any(prayerPoints.is(0), v => v.hp.current <= v.hp.max * 0.6),
);

const TITAN = {
    weapon: EXCALIBUR,
    food: fishHealing(12),
    // he is level 120, the Iron Man about 76 here
    maxLevelGap: 60,
    skill: 'Strength' as const,
    allowMaxed: true,
};
const TITAN_AT = [2791, 4722, 6] as const;
// Both flicked: Protect from Melee stops all his hits, Ultimate Strength shortens a fight that runs near the 90 s cap.
const TITAN_PRAYERS = {
    prayers: ['Protect from Melee', 'Ultimate Strength'],
    flick: 'Protect from Melee' as const,
};

// The bell only takes the bot in with a maiden this close (quest_grail.rs2 [opheld1,grail_bell]:
// `npc_find(coord, grail_maiden, 4, 0)`: Chebyshev tiles on the bot's floor, walls ignored). They wander.
const MAIDEN_REACH = 4;
const nearestMaiden = (v: PlanView): { x: number; z: number; far: number } | undefined =>
    v.state.nearbyNpcs
        .filter(n => n.name === 'Grail Maiden')
        .map(n => ({ x: n.x, z: n.z, far: Math.max(Math.abs(n.x - v.x), Math.abs(n.z - v.z)) }))
        .sort((a, b) => a.far - b.far)[0];
export const maidenNear: Cond = v => (nearestMaiden(v)?.far ?? Infinity) <= MAIDEN_REACH;
// They wander behind a wall (no path to them), so the bot stands on the row outside it and waits for one to come by.
const ROW = { z: 4693, from: 2763, to: 2773 };
const RING_SPOT = { x: 2764, z: ROW.z };
const farFrom = (v: PlanView, t: { x: number; z: number }) => Math.max(Math.abs(t.x - v.x), Math.abs(t.z - v.z));
/** The tile to walk to for the next ring: the row beside the nearest maiden in reach of it, else onto the row. */
const standFor = (v: PlanView): { x: number; z: number } | undefined => {
    const [beside] = v.state.nearbyNpcs
        .filter(n => n.name === 'Grail Maiden' && Math.abs(ROW.z - n.z) <= MAIDEN_REACH)
        .map(n => ({ x: Math.min(ROW.to, Math.max(ROW.from, n.x)), z: ROW.z, off: n.x }))
        .filter(t => Math.abs(t.x - t.off) <= MAIDEN_REACH)
        .sort((a, b) => farFrom(v, a) - farFrom(v, b));
    if (beside) return { x: beside.x, z: beside.z };
    const onRow = v.z === ROW.z && v.x >= ROW.from && v.x <= ROW.to;
    return onRow ? undefined : RING_SPOT;
};
export const walkToMaiden: Cond = v => !maidenNear(v) && standFor(v) !== undefined;

export default questSteps(ID, {
    name: 'holy-grail',
    description:
        'Holy Grail to done: Arthur, Merlin, Entrana High Priest, Galahad napkin, Seers gear, Draynor Manor whistles, ships to Karamja, six heads, Black Knight Titan, Fisherman bell, Fisher King, Percival, restored realm grail, Arthur. Needs the lite client (reads the quest journal).',
    requires: {
        'coins for the four fares (120+) unless the quest is far on': any(
            coins.ge(30),
            // begun, `fares` takes them from the bank
            begun(ID),
            grail.some,
        ),
        'a grail journal text the quest facts know': v => v.journalText(ID) === undefined || stagesSeen(v, ID) !== null,
    },
    // What the `gear` bank run withdraws before the Titan. No armour: Protect from Melee stops all his hits, and the
    // Iron Man's Defence is 1.
    bankNeeds: [{ item: EXCALIBUR }],
    // Begun, a death may have taken the sword: `lady` gives it back.
    needsUnless: begun(ID),
    fails: { retry: 3 },
    // The quest tab, the story markers and the key items held; walking and fighting cycles do not count.
    flags: {
        stage: any(toMerlin, toKing, percivalSent),
        crone: any(toCrone, toKing),
        errand,
        fisher: fishSeen,
        castle: ringSeen,
        excalibur: excTotal.some,
        whistle: whistles.some,
        napkin: napkin.some,
        bell: bell.some,
        grail: grail.some,
    },
    steps: [
        task('journal-read', journal, { quest: ID }, [started(ID), stageStale(ID, MOVERS)], {
            retry: 2,
        }),
        stage(
            whistles.ge(2),
            // The whistle room (south of the door) has no walk out: pass back through the door, which swings the player north.
            open('leave-whistle-room', 'Door', undefined, [topManor, posZ.le(3360)], { retry: 3, on: [3106, 3361, 2] }),
            // The walk down from the manor's top floor is not planned: take the stairs by hand.
            stairs('manor-down', 'Staircase', 'Climb-down', [3106, 3363, 2, 2], [topManor, posZ.ge(3361)], {
                retry: 3,
            }),
            stairs('manor-down-1', 'Staircase', 'Walk-down', [3108, 3365, 2, 1], inBox(3095, 3125, 3352, 3377, 1), {
                retry: 3,
            }),
        ),
        // The workshop door only lets the walk out with the quest token (talk's own walk does not carry it).
        go('leave-workshop', { x: 2760, z: 3512, level: 0 }, inBox(2762, 2772, 3494, 3503, 1), {
            retry: 3,
            tol: 3,
            p: { met: ['quest:grail>=1'] },
        }),
        // --- decks: step off the ship ---
        gang('off-entrana-deck', 2834, 3333, inBox(2830, 2840, 3327, 3335, 1)),
        gang('off-sarim-deck-a', 3048, 3232, inBox(3044, 3052, 3228, 3234, 1)),
        gang('off-sarim-deck-b', 3031, 3217, inBox(3030, 3036, 3213, 3220, 1)),
        gang('off-musa-deck', 2956, 3144, inBox(2950, 2960, 3138, 3146, 1)),
        gang('off-brimhaven-deck', 2774, 3234, inBox(2770, 2780, 3230, 3238, 1)),
        gang('off-ardougne-deck', 2683, 3269, inBox(2679, 2688, 3264, 3272, 1)),

        // --- finish: the grail to Arthur ---
        stage(
            grail.some,
            talk('arthur-finish', ARTHUR, mainland),
            customs('ship-ardougne', 2772, 3228, karamja),
            blow('blow-out-grail', restored),
        ),

        // --- the restored realm: the grail on the castle's top floor ---
        stage(
            [restored, grail.none],
            upstairs('take-grail', [2649, 4684], 'Holy grail', 1, floor(2), { retry: 2 }),
            go('to-grail', { x: 2650, z: 4684, level: 2 }, not(floor(2)), { tol: 1 }),
        ),

        // --- the blighted realm ---
        stage(
            blighted,
            blow('blow-out-realm', errand),
            talk('fisher-king', who('The Fisher King', [2762, 4687, 2, 1]), [ringSeen, toKing], {
                ch: ["You don't look too well"],
            }),
            raw(c =>
                // The tile itself: one short of the row can be one tile out of the maiden's reach.
                phase(travel, v => ({ to: standFor(v) ?? RING_SPOT, tolerance: 0 }), {
                    name: 'near-maiden',
                    when: staged(c, bell.some, not(ringSeen), toKing, walkToMaiden),
                    // nothing else applies until the bot has moved: stepping aside would end the plan
                    onFail: 'retry',
                    maxFails: 4,
                    follows: true,
                }),
            ),
            // Fails naming the maiden rather than leaving the plan with nothing to do.
            task(
                'maiden-wait',
                wait,
                { ticks: 200, orFail: true },
                [bell.some, not(ringSeen), toKing, not(maidenNear)],
                {
                    until: any(maidenNear, walkToMaiden),
                    retry: 3,
                },
            ),
            // She can step away before the ring is judged (after its message box): then "Nothing happens.", ring again.
            item('ring', 'Grail bell', 'Ring', [bell.some, not(ringSeen), toKing, maidenNear], {
                expect: 'inside the castle|Welcome to the Grail castle',
                retry: 8,
            }),
            get('bell', [2762, 4694, 2], [{ item: 'Grail bell', count: 1 }], [bell.none, fishSeen, toKing], {
                retry: 2,
            }),
            talk(
                'fisherman',
                who('Fisherman', [2802, 4706, 2]),
                [
                    bell.none,
                    west,
                    toKing,
                    any(not(fishSeen), v => v.last?.phase === 'bell' && v.last.status !== 'done'),
                ],
                { ch: ['get into the castle'] },
            ),
        ),
        // The whistle works in a fight (quest_grail.rs2 [opheld1,magic_whistle]).
        item('titan-out', 'Magic whistle', 'Blow', beaten, { escape: true, retry: 4 }),
        // A fight over the 90 s cap is taken up again where the Titan stands.
        fight('titan', 'Black Knight Titan', TITAN_AT, [titanReady, prayerPoints.gt(0)], {
            // the last food eaten with HP to spare, the prayer alone sees it through
            p: { ...TITAN, ...TITAN_PRAYERS, foodless: true },
            until: any(all(blighted, west), beaten),
            retry: 3,
            lone: true,
        }),
        // Only with no points to switch a prayer on: plain melee with food.
        fight('titan-melee', 'Black Knight Titan', TITAN_AT, [titanReady, prayerPoints.is(0)], {
            p: TITAN,
            until: any(all(blighted, west), beaten),
            once: true,
            lone: true,
        }),

        // --- the heads on Karamja ---
        stage(
            // HP grown back is no food: only a bot without the fare goes in again unfed
            [wantIn, not(all(unfed, coins.ge(30)))],
            blow('blow-in', atHeads),
            go('to-heads', [2741, 3235], [karamja, not(atHeads), swordReady], { tol: 1 }),
        ),
        // Back from the realm with two whistles, or later with none left, or beaten by the Titan: ship to Port Sarim from Musa Point.
        customs('ship-musa-back', 2954, 3147, [
            karamja,
            any(toPercival, all(percivalSent, whistles.none, grail.none), all(unfed, coins.ge(30))),
        ]),

        // --- Percival in the Goblin Village sacks ---
        cont('percival', [dialogOpen, nearSacks], { ch: ['Your father wishes to speak to you'] }),
        open('sacks', 'Sacks', [2960, 3509, 2], [mainland, not(dialogOpen), toPercival, whistles.some]),

        // --- before the realm: food and Prayer points, neither of which can be had past Port Sarim ---
        bank(
            'titan-food',
            { x: 2726, z: 3492, radius: 5 },
            // not `upTo`: a short bank fails naming the shortage instead of being chosen again
            { take: [{ item: SWORDFISH, count: TITAN_FOOD }] },
            [mainland, titanAhead, not(topManor), food.lt(TITAN_FOOD)],
            { retry: 3 },
        ),
        op('titan-altar', 'Altar', 'Pray-at', [2694, 3462, 2, 0], [mainland, titanAhead, not(topManor), prayerSpent]),

        // --- ships out from Port Sarim ---
        talk('ship-karamja', who('Captain Tobias', [3028, 3216, 3]), [mainland, swordReady, wantIn, coins.ge(30)], {
            ch: ['Yes please'],
            p: { travels: true },
        }),

        // --- whistles from Draynor Manor ---
        upstairs('whistle-pickup', [3107, 3359], 'Magic whistle', 2, [topManor, whistles.lt(2), napkin.some], {
            skip: 3,
        }),
        open(
            'whistle-door',
            'Door',
            [3106, 3361, 1, 2],
            [
                napkin.some,
                // Two for the first trip; later, one when the last was lost or none was left after Percival's.
                any(all(toKing, whistles.lt(2)), all(errand, whistles.none, grail.none)),
                swordReady,
                any(not(topManor), v => v.last?.phase === 'whistle-pickup'),
            ],
            { on: [3106, 3361, 2] },
        ),

        // --- after a death: the coins and the sword are gone, the coins banked are not ---
        bank('fares', undefined, { take: [upTo('Coins', 800)] }, [mainland, not(topManor), short, v => v.free > 0], {
            retry: 2,
        }),
        // She gives back an Excalibur that is neither held nor banked, for 500 coins.
        talk('lady', who(/Lady of the Lake/, [2924, 3405, 3]), [swordLost, mainland, coins.ge(500)], {
            ch: ['I seek the sword Excalibur'],
        }),

        // --- gear from the Seers bank, then wear it ---
        wear('wear', [EXCALIBUR], [EXCALIBUR, stageIn(ID, 'grail_spoken_crone', 'grail_given_whistle')], {
            retry: 3,
        }),
        bank(
            'gear',
            { x: 2726, z: 3492, radius: 5 },
            // up to: the sword a death took is not in the bank (`lady`)
            { take: [upTo(EXCALIBUR, 1), { fill: PLAIN_FOOD, count: 10 }] },
            [napkin.some, excTotal.none, mainland, not(errand)],
            { retry: 3 },
        ),

        // --- Entrana: High Priest (Crone), then back and Galahad ---
        talk('galahad', who(/Galahad/, [2612, 3474, 2]), [toKing, napkin.none, whistles.none, mainland], {
            // he asks another question once the Titan has won a fight
            ch: ['I seek an item from the realm|I have lost the holy table napkin'],
        }),
        // A death after the Fisher King took the cloth: at those stages he lends it when asked why he left.
        talk(
            'galahad-again',
            who(/Galahad/, [2612, 3474, 2]),
            [errand, napkin.none, whistles.none, grail.none, mainland],
            {
                ch: ['on a quest to find the Holy Grail', 'Why did you leave'],
            },
        ),
        stage(
            island,
            // Eadgar's Ruse takes one, and Taverley had none: 25 ticks round by Frincos
            buy(
                'pestle',
                'Frincos',
                { x: 2808, z: 3342 },
                one(PESTLE),
                [toKing, noPestle, ran('pestle').none, v => v.coins >= 10],
                { skip: true },
                { patience: 0 },
            ),
            talk('entrana-back', who('Monk of Entrana', [2835, 3336, 2]), toKing, {
                ch: ["Yes, I'm ready"],
                p: { travels: true },
            }),
            talk('high-priest', who('High Priest', [2851, 3349, 2]), toCrone, {
                ch: ['Ok, I will go searching'],
            }),
        ),
        stage(
            mainland,
            raw(
                unequipAll(
                    'strip',
                    // Only with room for what comes off: else `bank-arms` empties the pack first.
                    all(armed, v => v.state.equipment.length > 0 && v.free >= v.state.equipment.length),
                ),
            ),
            bank('bank-arms', undefined, { keep: ['Coins', ...TELEPORT_KIT] }, armed, { retry: 3 }),
            talk('entrana-out', who('Monk of Entrana', [3047, 3236, 2]), toCrone, {
                ch: ['Yes, okay'],
                p: { travels: true },
            }),
            // --- start: Arthur, Merlin ---
            talk('merlin', who('Merlin', [2767, 3500, 2, 1]), toMerlin, { ch: ['Thank you for the advice'] }),
        ),
        // An open dialog or modal is cleared by the engine and its guards while this waits, then the journal is read.
        task('settle-for-journal', wait, { ticks: 20 }, [started(ID), journalUnread, journalBlocked], {
            until: not(journalBlocked),
        }),
        talk('arthur-start', ARTHUR, not(begun(ID)), { ch: ['Tell me of this quest', "I'd enjoy trying that"] }),
    ],
});
