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
import { locOp, tile } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    type If,
    cont,
    dialogOpen,
    fight,
    finished,
    floor,
    get,
    go,
    inBox,
    inv,
    item,
    not,
    one,
    op,
    open,
    posX,
    posZ,
    questSteps,
    raw,
    saidLine,
    stage,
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
import pickup from '@conductor/tasks/pickup';

const ID = 'grail';

const napkin = inv('Holy table napkin');
const whistles = inv('Magic whistle');
const bell = inv('Grail bell');
const grail = inv('Holy grail');
const coins = inv('Coins');
const excTotal = tally(v => v.inv('Excalibur') + v.state.equipment.filter(i => /^excalibur$/i.test(i.name)).length);
const excWorn = worn(/^excalibur$/i);

const merlinSeen = saidLine(/Holy Grail is likely to reside|powerful artefact indeed/i);
const croneSeen = saidLine(/six heads face|Good luck with that/i);
const fishSeen = saidLine(/Just ring one of the bells|ALWAYS bells/i);
const ringSeen = saidLine(/Somehow you are now inside|Welcome to the Grail castle/i);
const fkSeen = saidLine(/knight of the round table|waiting for my son/i);

// Places.
const realm = all(posZ.gt(4600), posX.ge(2600), posX.le(2850));
const blighted = all(realm, posX.ge(2730));
const restored = all(realm, posX.lt(2730));
const west = posX.lt(2791);
const island = inBox(2815, 2870, 3320, 3365, 0);
const karamja = inBox(2700, 2990, 3100, 3265, 0);
const atHeads = inBox(2740, 2743, 3234, 3237, 0);
const mainland = all(not(realm), not(karamja), not(island));
const quayEntrana = inBox(3046, 3050, 3233, 3235, 0);
const nearSacks = inBox(2950, 2970, 3498, 3516, 0);
const topManor = inBox(3095, 3115, 3350, 3375, 2);

// The first trip is still to come: two whistles and the fares unpaid (or no fare yet seen), or a single whistle (Percival
// has taken one) and the grail not yet taken.
const firstTrip = all(whistles.ge(2), coins.ge(260));
const secondTrip = all(whistles.is(1), grail.none);
const wantIn = any(firstTrip, secondTrip);
const prayerPoints = tally(v => v.state.skills.find(k => k.name === 'Prayer')?.level ?? 0);
const titanReady = all(blighted, bell.none, not(west), not(fishSeen), excWorn);
const hasGear = all(excWorn, v => v.state.equipment.length >= 2);
// Galahad, Entrana and Merlin: started, no napkin, no Excalibur yet, on the mainland.
const early = all(started(ID), napkin.none, mainland, excTotal.none);

const ARTHUR = who('King Arthur', [2764, 3515, 3]);
// Step off a ship's deck (level 1) by its gangplank.
const gang = (name: string, x: number, z: number, when: Cond) =>
    raw(locOp(name, '^Gangplank$', 'Cross', undefined, when, { maxFails: 4 }, { tile: tile(x, z, 1) }));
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
    o?: { skip: number },
) => task(name, pickup, { area: { x, z, level: 2, radius: 2 }, items: [{ item: it, count }] }, when, o);
// What the Titan fight starts with: Protect from Melee lasts about 5 ticks a point, and plain melee without it eats
// through 10 swordfish. A leg hands over neither (seen: 4 of 59 points and a low-HP failure at 27% of the Titan).
const TITAN_PRAYER = 40;
const TITAN_FOOD = 5;
/** Below TITAN_PRAYER points with more to get back: an altar restores only to the base level. */
const prayerSpent: Cond = v => {
    const prayer = v.state.skills.find(k => k.name === 'Prayer');
    return !!prayer && prayer.level < Math.min(TITAN_PRAYER, prayer.baseLevel);
};
const food = tally(v => v.inv('Swordfish') + v.inv('Lobster'));
// Still to fight him, and on the way there: the second trip (one whistle) does not.
const titanAhead = all(napkin.some, bell.none, grail.none, hasGear, any(whistles.none, firstTrip));

const TITAN = {
    weapon: 'Excalibur',
    food: ['Swordfish', 'Lobster'],
    maxLevelGap: 40,
    skill: 'Strength' as const,
    allowMaxed: true,
};
const TITAN_AT = [2791, 4722, 6] as const;

export default questSteps(ID, {
    name: 'holy-grail',
    description:
        'Holy Grail to done: Arthur, Merlin, Entrana High Priest, Galahad napkin, Seers gear, Draynor Manor whistles, ships to Karamja, six heads, Black Knight Titan, Fisherman bell, Fisher King, Percival, restored realm grail, Arthur.',
    requires: {
        'coins for the four fares (120+) unless the quest is far on': any(coins.ge(30), finished(ID), grail.some),
    },
    // The gear the `gear` bank run withdraws before the Titan.
    bankNeeds: [{ item: 'Excalibur' }, { item: 'Mithril platebody' }, { item: 'Mithril platelegs' }],
    fails: { max: 4 },
    // The quest tab, the story markers and the key items held; walking and fighting cycles do not count.
    flags: {
        merlin: merlinSeen,
        crone: croneSeen,
        fisher: fishSeen,
        castle: ringSeen,
        knight: fkSeen,
        excalibur: excTotal.some,
        whistle: whistles.some,
        napkin: napkin.some,
        bell: bell.some,
        grail: grail.some,
    },
    steps: [
        stage(
            whistles.ge(2),
            // The whistle room (south of the door) has no walk out: pass back through the door, which swings the player north.
            open('leave-whistle-room', 'Door', undefined, [topManor, posZ.le(3360)], { max: 3, on: [3106, 3361, 2] }),
            // The walk down from the manor's top floor is not planned: take the stairs by hand.
            stairs('manor-down', 'Staircase', 'Climb-down', [3106, 3363, 2, 2], [topManor, posZ.ge(3361)], { max: 3 }),
            stairs('manor-down-1', 'Staircase', 'Walk-down', [3108, 3365, 2, 1], inBox(3095, 3125, 3352, 3377, 1), {
                max: 3,
            }),
        ),
        // The workshop door only lets the walk out with the quest token (talk's own walk does not carry it).
        go('leave-workshop', { x: 2760, z: 3512, level: 0 }, inBox(2762, 2772, 3494, 3503, 1), {
            max: 3,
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
            upstairs('take-grail', [2649, 4684], 'Holy grail', 1, floor(2)),
            go('to-grail', { x: 2650, z: 4684, level: 2 }, not(floor(2)), { tol: 1 }),
        ),

        // --- the blighted realm ---
        stage(
            blighted,
            blow('blow-out-realm', [fkSeen, ringSeen]),
            talk('fisher-king', who('The Fisher King', [2762, 4687, 2, 1]), [bell.some, ringSeen, not(fkSeen)], {
                ch: ["You don't look too well"],
            }),
            item('ring', 'Grail bell', 'Ring', [bell.some, not(ringSeen)], {
                at: [2762, 4694, 2],
                expect: 'inside the castle|Welcome to the Grail castle',
            }),
            get('bell', [2762, 4694, 2], [{ item: 'Grail bell', count: 1 }], [bell.none, fishSeen], { max: 3 }),
            talk(
                'fisherman',
                who('Fisherman', [2802, 4706, 2]),
                [bell.none, west, any(not(fishSeen), v => v.last?.phase === 'bell' && v.last.status !== 'done')],
                { ch: ['get into the castle'] },
            ),
        ),
        // Protect from Melee while the Prayer points last (43 points last about 100 s), then plain melee with food.
        fight('titan', 'Black Knight Titan', TITAN_AT, [titanReady, prayerPoints.gt(0)], {
            p: { ...TITAN, prayers: ['Protect from Melee'] },
            until: all(blighted, west),
            skip: 3,
        }),
        fight('titan-melee', 'Black Knight Titan', TITAN_AT, titanReady, {
            p: TITAN,
            until: all(blighted, west),
            max: 3,
        }),

        // --- the heads on Karamja ---
        stage(
            [wantIn, not(fkSeen)],
            blow('blow-in', atHeads),
            go('to-heads', [2741, 3235], [karamja, not(atHeads), hasGear], { tol: 1 }),
        ),
        // Back from the realm with two whistles: ship to Port Sarim from Musa Point, then Percival.
        customs('ship-musa-back', 2954, 3147, [karamja, grail.none, whistles.ge(2), fkSeen]),

        // --- Percival in the Goblin Village sacks ---
        cont('percival', [dialogOpen, nearSacks], { ch: ['Your father wishes to speak to you'] }),
        open(
            'sacks',
            'Sacks',
            [2960, 3509, 2],
            [mainland, not(dialogOpen), whistles.ge(2), coins.lt(260), napkin.some],
        ),

        // --- before the realm: food and Prayer points, neither of which can be had past Port Sarim ---
        bank(
            'titan-food',
            { x: 2726, z: 3492, radius: 5 },
            // not `upTo`: a short bank fails naming the shortage instead of being chosen again
            { take: [{ item: 'Swordfish', count: TITAN_FOOD }] },
            [mainland, titanAhead, not(topManor), food.lt(TITAN_FOOD)],
            { max: 3 },
        ),
        op('titan-altar', 'Altar', 'Pray-at', [2694, 3462, 2, 0], [mainland, titanAhead, not(topManor), prayerSpent]),

        // --- ships out from Port Sarim ---
        talk('ship-karamja', who('Captain Tobias', [3028, 3216, 3]), [mainland, hasGear, wantIn, coins.ge(30)], {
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
            [napkin.some, whistles.none, hasGear, any(not(topManor), v => v.last?.phase === 'whistle-pickup')],
            { on: [3106, 3361, 2] },
        ),

        // --- gear from the Seers bank, then wear it ---
        wear('wear', ['Excalibur', 'Mithril platebody', 'Mithril platelegs'], 'Excalibur', { max: 3 }),
        bank(
            'gear',
            { x: 2726, z: 3492, radius: 5 },
            { take: [...one('Excalibur', 'Mithril platebody', 'Mithril platelegs'), upTo('Swordfish', 10)] },
            [napkin.some, excTotal.none, mainland],
            { max: 3 },
        ),

        // --- Entrana: High Priest (Crone), then back and Galahad ---
        talk('galahad', who(/Galahad/, [2612, 3474, 2]), [early, any(croneSeen, quayEntrana)], {
            ch: ['I seek an item from the realm'],
        }),
        stage(
            island,
            talk('entrana-back', who('Monk of Entrana', [2835, 3336, 2]), croneSeen, {
                ch: ["Yes, I'm ready"],
                p: { travels: true },
            }),
            talk('high-priest', who('High Priest', [2851, 3349, 2]), not(croneSeen), {
                ch: ['Ok, I will go searching'],
            }),
        ),
        stage(
            [early, not(croneSeen), not(quayEntrana)],
            talk('entrana-out', who('Monk of Entrana', [3047, 3236, 2]), merlinSeen, {
                ch: ['Yes, okay'],
                p: { travels: true },
            }),
            // --- start: Arthur, Merlin ---
            talk('merlin', who('Merlin', [2767, 3500, 2, 1]), not(merlinSeen), { ch: ['Thank you for the advice'] }),
        ),
        talk('arthur-start', ARTHUR, not(begun(ID)), { ch: ['Tell me of this quest', "I'd enjoy trying that"] }),
    ],
});
