// Merlin's Crystal (quest id arthur; wiki/quests/merlins-crystal.md): Arthur, Gawain, Lancelot, the Catherby crate to
// Keep Le Faye, Mordred -> Morgan, crate back, Chaos altar words (Wilderness, opted in for that step only), wax from a
// beehive -> black candle -> lit, bat bones, Lady of the Lake + beggar (bread) for Excalibur, bones dropped on the
// Camelot magic symbol (Thrantax chant), Excalibur on the Giant crystal, Arthur.
// The quest tab shows none/started/done only, so phases ride on markers:
//   * Insect repellent held, Bucket of wax, Black candle, Lit black candle or Excalibur = stage 4+ (the repellent is
//     picked right after Morgan's talk, so it is the "Morgan done" marker; it is never used up).
//   * Lit candle + Excalibur + no Bat bones = the summon is done (the bones are dropped on the floor away from the
//     symbol after the chant, so the "bones held" state means not yet bound).
//   * Dialog history (10 pages) and, after a restart, the quest journal tell the talk-only stages and the altar words
//     apart. Gawain and Lancelot offer what the plan asks only once, so those talks cannot be repeated; asking the Candle
//     maker and the Lady of the Lake again can.
// Needs: melee gear (combat ~50), lobsters (the Wilderness altar phases need 3, via minFood), a Bread, a Tinderbox, a Bucket, a crush weapon.
import { PLAIN_FOODS } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { at, locOp } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    type Cond,
    cont,
    dialogOpen,
    fight,
    finished,
    flee,
    floor,
    get,
    go,
    inBox,
    inCombat,
    inv,
    mix,
    not,
    op,
    posX,
    posZ,
    questSteps,
    did,
    readJournal,
    raw,
    saidLine,
    stage,
    tally,
    talk,
    task,
    total,
    useEach,
    who,
    written,
} from '@conductor/plans/lib/quest-steps';
import { lvl } from '@conductor/plans/lib/view';
import items from '@conductor/tasks/items';
import { BREAD, EXCALIBUR } from '@conductor/plans/lib/named';

const ID = 'arthur';
const FOOD = [...PLAIN_FOODS];

const started = begun(ID);
const repel = inv('Insect repellent');
const bucket = inv('Bucket');
const wax = inv('Bucket of wax');
const candle = inv('Black candle');
const lit = inv('Lit black candle');
const bones = inv('Bat bones');
const exc = inv(EXCALIBUR);
const level = tally(lvl);

const says = (re: RegExp) => written(ID, re);
const gawainDone = any(saidLine(/guarded by some renegade knights/i), says(/Gawain (think|told me)/));
const lancelotDone = any(saidLine(/deliveries by boat|sea entrance/i), says(/Fortress is not completely impenetrable/));
const morganSeen = any(
    saidLine(/Setting him free won't be easy|will go do all that/i),
    says(/Morgan Le Faye told me how I could break the spell/),
);
const altarSeen = any(
    saidLine(/small inscription|It reads: 'Snarthon/i),
    says(/magic words from the Chaos Altar memorised/),
);
/** The tick of the newest dialog page with that line. */
const saidAt = (v: PlanView, re: RegExp) =>
    Math.max(-1, ...v.state.recentDialogs.filter(d => d.text.some(t => re.test(t))).map(d => d.tick));
/** He was asked and has handed no candle over since, which he forgets the asking with; the client keeps the old lines over a death. */
const askedSeen: Cond = v =>
    saidAt(v, /bad luck to make black candles|FULL of wax|Nope, not yet|any wax yet/i) >
    saidAt(v, /You exchange the wax/i);
const LADYS_TEST = /set a test for you|upstairs room of the jeweller/i;
/** Her test is set and not passed yet. A sword lost since is asked for anew: the client keeps her old lines over a death. */
const ladySeen: Cond = v => saidAt(v, LADYS_TEST) > saidAt(v, /Here is Excalibur, guard it well/i);
const boundSeen = any(saidLine(/The deed is done/i), says(/forced him to aid me/));
const freedSeen = any(saidLine(/set Merlin free|already freed Merlin/i), says(/I freed Merlin by shattering/));
/** Thrantax is summoned: of all that he needed only Excalibur is, for the crystal. */
const swordLost = all(boundSeen, exc.none, not(freedSeen));

const s4 = any(total(repel, wax, candle, lit, exc).some, morganSeen);
const inKeep = inBox(2763, 2790, 3395, 3412);
const atCatherbyCrate = inBox(2795, 2810, 3436, 3446);
const atJeweller = inBox(3008, 3024, 3238, 3252);
const inWild = all(posZ.ge(3520), posX.ge(2944));
const nearAltar = inBox(3230, 3250, 3598, 3615);

// Catherby side: the repellent is known stage 4+, the wax chain has not produced a candle yet.
const waxChain = all(repel.some, total(wax, candle, lit, exc).none, not(boundSeen));
const needAltar = all(waxChain, askedSeen, not(altarSeen));
const summonReady = all(lit.some, bones.some, exc.some);
/** Started and not yet at stage 4: the Camelot talks and the crate. */
const camelot = all(started, not(s4));

const ARTHUR = who('King Arthur', [2764, 3515, 3, 0]);
const CANDLE_MAKER = who('Candle maker', [2800, 3439, 2]);
const KEEP_EXIT = { x: 2802, z: 3440, level: 0 };
const WILD = { wilderness: true, minFood: 3 };

export default questSteps(ID, {
    name: 'merlins-crystal',
    description:
        "Merlin's Crystal: Arthur, Gawain, Lancelot, crate to Keep Le Faye, Mordred/Morgan, crate back, Chaos altar words, wax -> black candle, bat bones, Excalibur via the Lady and the beggar, Thrantax chant, crystal, Arthur.",
    requires: {
        'Bread, Tinderbox and Bucket unless Excalibur or the candle chain is under way': any(
            finished(ID),
            total(exc, lit, candle, wax).some,
            all(BREAD, 'Tinderbox', bucket.some),
        ),
    },
    fails: { retry: 3 },
    // The quest tab, the story markers and the quest items held; the walking and fetching cycles do not count.
    flags: {
        gawain: gawainDone,
        lancelot: lancelotDone,
        morgan: morganSeen,
        lady: saidLine(LADYS_TEST),
        altar: altarSeen,
        bound: boundSeen,
        freed: freedSeen,
        repellent: repel.some,
        wax: wax.some,
        candle: total(candle, lit).some,
        excalibur: exc.some,
    },
    steps: [
        readJournal(ID, 'arthur-start'),
        // --- open dialogs left by interact / combat, answered first ---
        stage(
            dialogOpen,
            cont('hive-dialog', inBox(2750, 2766, 3436, 3450)),
            cont('crate-dialog', any(atCatherbyCrate, all(inKeep, level.lt(2))), { ch: ['^Yes\\.$', '^Yes\\.$'] }),
            cont('morgan', [inKeep, floor(2)], { ch: ['untrap Merlin', 'OK I will go do all that'] }),
            cont('beggar-talk', atJeweller, { ch: ['Yes certainly'] }),
        ),

        // --- finish ---
        talk('arthur-finish', ARTHUR, [started, freedSeen]),
        useEach(
            'crystal',
            [EXCALIBUR],
            'Giant crystal',
            [2766, 3491, 1, 2],
            [any(lit.some, boundSeen), exc.some, bones.none, not(freedSeen)],
            // Broken by another player, it is back 50 ticks later (quest_arthur.rs2).
            { lone: true },
        ),
        stage(
            summonReady,
            task('bones-away', items, { drop: [{ item: '^Bat bones$' }], at: at(2772, 3511) }, boundSeen),
            task(
                'summon',
                items,
                { drop: [{ item: '^Bat bones$' }], at: at(2780, 3515), choices: ['^Snarthon Candtrick Termanto$'] },
                not(boundSeen),
            ),
        ),

        // --- Excalibur ---
        stage(
            any(all(lit.some, bones.some, exc.none), swordLost),
            op('beggar-door', 'Door', 'Open', [3017, 3246], [ladySeen, not(dialogOpen)], {
                skip: 4,
                ch: ['Yes certainly'],
            }),
            talk('lady', who(/Lady of the Lake/, [2924, 3405, 3]), not(ladySeen), {
                ch: ['I seek the sword Excalibur'],
            }),
        ),
        fight('bats', 'Giant bat', [2752, 3403, 8], [lit.some, bones.none, exc.none, not(boundSeen)], {
            p: {
                loot: ['Bat bones'],
                food: FOOD,
                respawnWaitTicks: 100,
                skill: 'Strength',
                allowMaxed: true,
            },
            until: bones.some,
            once: true,
        }),

        // --- candle chain ---
        mix('light', 'Tinderbox', 'Black candle', 'Lit black candle', [candle.some, lit.none, not(boundSeen)]),
        // He forgets that he was asked once he has handed a candle over, so a candle lost to a death is asked for again.
        // When he still remembers he takes the wax at once and offers no choice: the talk fails with the candle in hand.
        talk('candle-again', CANDLE_MAKER, [wax.some, did('candle-ask').none, not(askedSeen)], {
            skip: true,
            ch: ['black candles'],
        }),
        talk('candle-wax', CANDLE_MAKER, wax.some),
        useEach(
            'hive',
            ['Insect repellent', 'Bucket'],
            'Beehive',
            [2758, 3444, 2],
            [waxChain, bucket.some, altarSeen, not(inWild)],
            {
                skip: 4,
            },
        ),

        // --- Chaos altar words (Wilderness, opted in for this step only) ---
        go('altar-leave', [3213, 3475], [inWild, any(altarSeen, not(needAltar))], { tol: 3, p: WILD }),
        raw(
            locOp(
                'altar-check',
                '^Chaos altar$',
                '^Check$',
                at(3239, 3606, 2),
                all(needAltar, nearAltar),
                { onFail: 'retry', maxFails: 3 },
                WILD,
            ),
        ),
        go('altar-go', [3239, 3606], [needAltar, not(nearAltar)], { retry: 3, tol: 2, p: WILD }),
        talk('candle-ask', CANDLE_MAKER, [waxChain, not(askedSeen)], { ch: ['black candles'] }),

        // --- Catherby: repellent, right after Morgan (the stage 4 marker) ---
        get(
            'repellent',
            [2807, 3450, 2],
            [{ item: 'Insect repellent', count: 1 }],
            [started, repel.none, total(wax, candle, lit, exc).none, not(inKeep), morganSeen, not(boundSeen)],
            { retry: 2 },
        ),

        // --- Keep Le Faye ---
        stage(
            [inKeep, morganSeen, not(dialogOpen)],
            // Mordred (healed, still hostile) and the knights keep hitting after Morgan's talk: leave under attack.
            flee('keep-flee', KEEP_EXIT, inCombat, { tol: 3 }),
            // The exit crate sits on a bridge tile the client lists no locs for; the front door opens from inside.
            go('keep-out', KEEP_EXIT, { tol: 3 }),
        ),
        fight('mordred', 'Sir Mordred', [2769, 3403, 3, 2], [inKeep, not(morganSeen), not(s4)], {
            p: {
                food: FOOD,
                stopOnDialog: true,
                // Eat early: a low-HP meal when the scene opens closes Morgan's choice dialog.
                eatBelow: 0.85,
                respawnWaitTicks: 100,
                skill: 'Strength',
                allowMaxed: true,
            },
            lone: true,
            once: true,
        }),

        // --- Camelot: Arthur, Gawain, Lancelot, then the crate ---
        stage(
            camelot,
            // A walk planned from Lancelot's floor finds no route to Catherby: step down to the courtyard first.
            go('leave-floor', { x: 2762, z: 3508, level: 0 }, [lancelotDone, level.gt(0), not(inKeep)], { tol: 2 }),
            op(
                'crate-in',
                'Crate',
                'Hide-in',
                { x: 2801, z: 3443, level: 0 },
                [lancelotDone, not(inKeep), not(dialogOpen)],
                { once: true },
            ),
            talk('lancelot', who('Sir Lancelot', [2759, 3515, 2, 1]), [gawainDone, not(lancelotDone)], {
                ch: ['get into Morgan Le Faye'],
            }),
            talk('gawain', who('Sir Gawain', [2763, 3506, 2]), [not(gawainDone), not(lancelotDone)], {
                ch: ['how Merlin got trapped', 'Thank you for the information'],
            }),
        ),
        talk('arthur-start', ARTHUR, not(started), { ch: ['Knight of the Round Table'] }),
    ],
});
