// Prince Ali Rescue (server/content/scripts/quests/quest_prince, areas/area_draynor/scripts/{ned,aggie,lady_keli,joe_guard,
// leela,prince_ali}.rs2, area_alkharid/scripts/{hassan,osman}.rs2; quest id prince, varp princequest).
// Route: Hassan (Al Kharid palace) starts it; Osman (instructions, "Okay, I better go find some things" sets stage 2);
// onions (Lumbridge field), a redberry (SE Varrock ground spawn), a pink skirt (Thessalia, 2 gp); Draynor: Ned makes a wig
// from 3 balls of wool and sells rope (15 gp), Aggie makes yellow dye (2 onions, 5 gp; used on the wig = blonde wig) and
// skin paste (redberries, pot of flour, bucket of water, ashes); Lady Keli shows her key and lets the bot touch it (soft
// clay -> Key print, only at stage 2); beers from the Port Sarim Rusty Anchor bartender; Osman takes the print and a bronze
// bar; Leela (Draynor) hands over the key and, with wig, skirt and paste held, sets the guard stage; three beers at once
// make Joe drunk (one "fancy one?" talk); rope used on Lady Keli; the key used on the Prison Door (3123,3243) teleports
// the bot in; the wig, skirt, paste and key handed to Prince Ali; Hassan pays.
// Start save lib:prince-ali-rescue-start carries what has no cheap source: 3 balls of wool, pot of flour, ashes, bucket of
// water, soft clay, bronze bar; plus 250 coins, 5 swordfish. The plan gathers onions, a redberry, the skirt, rope, beers.
// Both wigs are named "Wig" (plain id 2421, blonde id 2419). The Draynor jail guards (level 26) attack through the fence.
import type { PlanView } from '@conductor/lib/plan';
import { one } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    buy,
    type Cond,
    fight,
    give,
    go,
    inv,
    not,
    posX,
    posZ,
    questSteps,
    ran,
    stage,
    started,
    talk,
    task,
    use,
    who,
    get,
} from '@conductor/plans/lib/quest-steps';
import { hasId, nearSpot } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';
import pick from '@conductor/tasks/pick';

const ID = 'prince';
const PLAIN_WIG = 2421;
const BLONDE_WIG = 2419;
const coins = inv('Coins');
const beer = inv('Beer');
const rope = inv('Rope');
const key = inv('Bronze key');
const print = inv('Key print');
const paste = inv('Paste');
const dye = inv('Yellow dye');
const plain: Cond = v => hasId(v, PLAIN_WIG);
const blonde: Cond = v => hasId(v, BLONDE_WIG);
const near =
    (c: { x: number; z: number }, r: number): Cond =>
    v =>
        nearSpot(v, c, r, 0);
const progressed = (v: PlanView) =>
    ['Wig', 'Paste', 'Pink skirt', 'Key print', 'Bronze key', 'Rope', 'Yellow dye'].some(n => v.inv(n) > 0);
const spoken = all(started(ID), any(ran('osman1').some, progressed));
const HASSAN_AT = { x: 3302, z: 3163 };
const OSMAN_AT = { x: 3286, z: 3180 };
const LEELA_AT = { x: 3113, z: 3263 };
const JAIL_AT = { x: 3126, z: 3245 };
const endReady = all(ran('prince').some, paste.none);
/** Blonde wig, skirt and paste held: the disguise. */
const disguise = all(blonde, 'Pink skirt', 'Paste');
/** The disguise and the key. */
const kit = all(disguise, 'Bronze key');
const osman2Ready = all(print.some, beer.ge(3), disguise, 'Bronze bar', ran('osman2').lt(3));
const leelaReady = all(disguise, key.none, print.none, inv('Bronze bar').none, ran('leela').lt(3));
/** Draynor errands start once the Varrock shopping is in the pack (or already used up). */
const shopped = all(spoken, 'Pink skirt', any('Redberries', 'Paste'));
const needYellow = all(inv('Onion').lt(2), dye.none, not(blonde), paste.none);
const guardsNear: Cond = v =>
    v.state.nearbyNpcs.some(n => /^Jail guard$/i.test(n.name) && n.reachable !== false && n.distance <= 12);
const jailReady = all(kit, 'Paste');
const keliReady = all(spoken, 'Soft clay', print.none, disguise, ran('keli-print').lt(4));
const doorRuns = ran('door');
const princeRuns = ran('prince');

const hassan = who('Hassan', [3302, 3163, 3, 0]);
const osman = who('Osman', [3286, 3180, 3, 0]);
const ned = who('Ned', [3100, 3258, 3, 0]);
const aggie = who('Aggie', [3086, 3259, 3, 0]);
const keli = who('Lady Keli', [3128, 3244, 2, 0]);

export default questSteps(ID, {
    name: 'prince-ali-rescue',
    description:
        'Prince Ali Rescue: Hassan, Osman, onions, redberry, pink skirt, Ned wig and rope, Aggie dye and paste, Keli key print, beers, Osman, Leela key, Joe beers, rope on Keli, door, Prince Ali, Hassan.',
    fails: { skip: 4 },
    // The quest tab and the disguise and key as they come together; the coins and the errand ingredients are not progress.
    flags: {
        spoken,
        wig: blonde,
        skirt: 'Pink skirt',
        paste: 'Paste',
        print: 'Key print',
        key: 'Bronze key',
        leela: ran('leela').some,
        prince: princeRuns.some,
    },
    steps: [
        // The talk task's own walk fails at the Al Kharid toll gate (its dialog guard is off, the guard's continue pages
        // stay open), so every crossing is a travel phase first.
        go('to-hassan', { ...HASSAN_AT, level: 0 }, [endReady, not(near(HASSAN_AT, 10))], { tol: 3 }),
        go('to-leela', { ...LEELA_AT, level: 0 }, [leelaReady, not(near(LEELA_AT, 15))], { tol: 4 }),
        go('to-osman', { ...OSMAN_AT, level: 0 }, [osman2Ready, not(near(OSMAN_AT, 10))], { tol: 3 }),
        // --- the end ---
        stage(
            endReady,
            talk('hassan-end', hassan, ran('hassan-end').none),
            talk('hassan-end-b', hassan, ran('hassan-end').some),
        ),
        stage(
            kit,
            talk('prince', who('Prince Ali', [3123, 3242, 2, 0]), [
                rope.none,
                v => doorRuns(v) > princeRuns(v),
                princeRuns.lt(4),
            ]),
            use(
                'door',
                'Bronze key',
                'Prison Door',
                [3123, 3244, 1, 0],
                [rope.none, beer.none, v => doorRuns(v) <= princeRuns(v), doorRuns.lt(4)],
                { on: [3123, 3243] },
            ),
            give('rope-keli', 'Lady Keli', 'Rope', [3128, 3244, 2, 0], [rope.some, beer.none, ran('rope-keli').lt(4)]),
        ),
        // The two jail guards inside attack the bot and a hit closes Joe's dialog (and the rope's message box): kill them first.
        fight(
            'guards',
            'Jail guard',
            [3124, 3244, 10],
            [any(keliReady, jailReady), near(JAIL_AT, 30), guardsNear, ran('guards').lt(10)],
            {
                skip: 4,
                p: { skill: 'Attack', allowMaxed: true, weapon: 'Rune scimitar', food: ['Swordfish'], eatBelow: 0.5 },
                until: not(guardsNear),
            },
        ),
        go(
            'to-jail',
            { ...JAIL_AT, level: 0 },
            [any(keliReady, all(jailReady, beer.ge(3), rope.some)), not(near(JAIL_AT, 6)), ran('to-jail').lt(8)],
            { tol: 1 },
        ),
        talk('joe', who('Joe', [3125, 3245, 2, 0]), [kit, rope.some, beer.ge(3), ran('joe').lt(4)], {
            ch: ['some beer'],
        }),
        talk('leela', who('Leela', [3113, 3263, 4, 0]), leelaReady),
        talk('osman2', osman, osman2Ready, { ch: ['Thank you'] }),
        // --- Draynor / Port Sarim ---
        talk(
            'beers',
            who('Bartender', [3045, 3257, 3, 0]),
            [
                disguise,
                coins.ge(2),
                ran('beers').lt(12),
                beer.lt(3),
                any(all(print.some, key.none), all(key.some, beer.some)),
            ],
            { ch: ['buy a beer'] },
        ),
        talk('keli-print', keli, keliReady, {
            ch: ['famous in RuneScape', 'latest plan', 'not try to get him out', 'see the key', 'touch the key'],
        }),
        // A task, not `mix`: both wigs are named Wig, so the product is pinned by id ({ name, id }); `mix`'s product is a name only.
        task(
            'blonde',
            items,
            {
                combine: {
                    use: { name: '^Yellow dye$' },
                    on: { name: '^Wig$', id: PLAIN_WIG },
                    product: { name: '^Wig$', id: BLONDE_WIG },
                },
            },
            [dye.some, plain],
        ),
        stage(
            shopped,
            talk(
                'paste',
                aggie,
                ['Redberries', 'Pot of flour', 'Ashes', 'Bucket of water', paste.none, ran('paste').lt(3)],
                { ch: ['skin paste', 'Mix me some'] },
            ),
            talk('yellow', aggie, [inv('Onion').ge(2), dye.none, not(blonde), coins.ge(5), ran('yellow').lt(3)], {
                ch: ['dyes for me', 'make yellow dye', 'make me some yellow dye'],
            }),
            talk('rope', ned, [rope.none, coins.ge(15), ran('rope').lt(3)], {
                ch: ['like some rope', 'sell me some rope'],
            }),
            talk('wig', ned, [inv('Ball of wool').ge(3), not(plain), not(blonde), ran('wig').lt(3)], {
                ch: ['other things from wool', 'sort of wig', 'make me a wig'],
            }),
        ),
        // --- the shopping leg ---
        go(
            'to-draynor',
            { x: 3092, z: 3268, level: 0 },
            [shopped, any(posZ.gt(3300), posX.gt(3140)), key.none, not(near(OSMAN_AT, 30))],
            { tol: 6 },
        ),
        stage(
            spoken,
            buy('skirt', 'Thessalia', { x: 3204, z: 3417 }, one('Pink skirt'), [
                '!Pink skirt',
                any('Redberries', 'Paste'),
                not(needYellow),
                coins.ge(2),
                ran('skirt').lt(3),
            ]),
            stage(
                ['!Redberries', '!Paste', not(needYellow)],
                get('berries', [3272, 3370, 10], [{ item: 'Redberries', count: 1 }], near({ x: 3272, z: 3370 }, 14), {
                    bare: true,
                }),
                go('to-berries', { x: 3268, z: 3364, level: 0 }, not(near({ x: 3272, z: 3370 }, 14)), {
                    bare: true,
                    tol: 4,
                    p: { waypoints: [{ x: 3260, z: 3335 }] },
                }),
            ),
            task(
                'onions',
                pick,
                { loc: 'Onion', item: 'Onion', count: 2, area: { x: 3190, z: 3267, radius: 8 } },
                needYellow,
                { bare: true },
            ),
        ),
        talk('osman1', osman, [started(ID), ran('osman1').none, not(progressed)], {
            ch: ['first thing', 'better go find'],
        }),
        talk('hassan-start', hassan, [not(begun(ID)), ran('hassan-start').lt(3)], { ch: ['Can I help you'] }),
    ],
});
