// Merlin's Crystal (quest id arthur; wiki/quests/merlins-crystal.md): Arthur, Gawain, Lancelot, the Catherby crate to
// Keep Le Faye, Mordred -> Morgan, crate back, Chaos altar words (Wilderness, opted in for that step only), wax from a
// beehive -> black candle -> lit, bat bones, Lady of the Lake + beggar (bread) for Excalibur, bones dropped on the
// Camelot magic symbol (Thrantax chant), Excalibur on the Giant crystal, Arthur.
// The quest tab shows none/started/done only, so phases ride on markers:
//   * Insect repellent held, Bucket of wax, Black candle, Lit black candle or Excalibur = stage 4+ (the repellent is
//     picked right after Morgan's talk, so it is the "Morgan done" marker; it is never used up).
//   * Lit candle + Excalibur + no Bat bones = the summon is done (the bones are dropped on the floor away from the
//     symbol after the chant, so the "bones held" state means not yet bound).
//   * Dialog history (10 pages) tells the talk-only stages and the altar words apart inside one run; after a restart
//     those steps are repeated, which is harmless.
// Needs: melee gear (combat ~50), lobsters (the Wilderness altar phases need 3, via minFood), a Bread, a Tinderbox, a Bucket, a crush weapon.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, combine, dialog, F, flee, locOp, talkTo, talkUse, walk } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { begun, box, dialogOpen, inCombat, lvl, px, pz, saidLine } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';

const ID = 'arthur';
const FOOD = ['Swordfish', 'Lobster'];

const started = (v: PlanView) => begun(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const repel = (v: PlanView) => v.inv('Insect repellent');
const bucket = (v: PlanView) => v.inv('Bucket');
const wax = (v: PlanView) => v.inv('Bucket of wax');
const candle = (v: PlanView) => v.inv('Black candle');
const lit = (v: PlanView) => v.inv('Lit black candle');
const bones = (v: PlanView) => v.inv('Bat bones');
const exc = (v: PlanView) => v.inv('Excalibur');

const gawainDone = (v: PlanView) => saidLine(v, /guarded by some renegade knights/i);
const lancelotDone = (v: PlanView) => saidLine(v, /deliveries by boat|sea entrance/i);
const morganSeen = (v: PlanView) => saidLine(v, /Setting him free won't be easy|will go do all that/i);
const altarSeen = (v: PlanView) => saidLine(v, /small inscription|It reads: 'Snarthon/i);
const askedSeen = (v: PlanView) => saidLine(v, /bad luck to make black candles|FULL of wax|Nope, not yet|any wax yet/i);
const ladySeen = (v: PlanView) => saidLine(v, /set a test for you|upstairs room of the jeweller/i);
const boundSeen = (v: PlanView) => saidLine(v, /The deed is done/i);
const freedSeen = (v: PlanView) => saidLine(v, /set Merlin free|already freed Merlin/i);

const s4 = (v: PlanView) => repel(v) + wax(v) + candle(v) + lit(v) + exc(v) > 0 || morganSeen(v);
const inKeep = (v: PlanView) => box(v, 2763, 2790, 3395, 3412);
const atCatherbyCrate = (v: PlanView) => box(v, 2795, 2810, 3436, 3446);
const atJeweller = (v: PlanView) => box(v, 3008, 3024, 3238, 3252);
const inWild = (v: PlanView) => pz(v) >= 3520 && px(v) >= 2944;
const nearAltar = (v: PlanView) => box(v, 3230, 3250, 3598, 3615);

// Catherby side: the repellent is known stage 4+, the wax chain has not produced a candle yet.
const waxChain = (v: PlanView) => repel(v) > 0 && wax(v) + candle(v) + lit(v) + exc(v) === 0;
const needAltar = (v: PlanView) => waxChain(v) && askedSeen(v) && !altarSeen(v);
const summonReady = (v: PlanView) => lit(v) > 0 && bones(v) > 0 && exc(v) > 0;
/** Started and not yet at stage 4: the Camelot talks and the crate. */
const camelot = (v: PlanView) => started(v) && !s4(v);

const arthur = { npc: '^King Arthur$', at: at(2764, 3515, 3, 0) };
const candleMaker = { npc: '^Candle maker$', at: at(2800, 3439, 2) };
const symbol = at(2780, 3515);
const KEEP_EXIT = { x: 2802, z: 3440, level: 0 };
const WILD = { wilderness: true, minFood: 3 };

export default questPlan(ID, {
    name: 'merlins-crystal',
    description:
        "Merlin's Crystal: Arthur, Gawain, Lancelot, crate to Keep Le Faye, Mordred/Morgan, crate back, Chaos altar words, wax -> black candle, bat bones, Excalibur via the Lady and the beggar, Thrantax chant, crystal, Arthur.",
    requires: {
        'Bread, Tinderbox and Bucket unless Excalibur or the candle chain is under way': v =>
            done(v) ||
            exc(v) + lit(v) + candle(v) + wax(v) > 0 ||
            (v.inv('Bread') > 0 && v.inv('Tinderbox') > 0 && bucket(v) > 0),
    },
    // The quest tab, the story markers and the quest items held; the walking and fetching cycles do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['gawain', gawainDone],
            ['lancelot', lancelotDone],
            ['morgan', morganSeen],
            ['lady', ladySeen],
            ['altar', altarSeen],
            ['bound', boundSeen],
            ['freed', freedSeen],
            ['repellent', w => repel(w) > 0],
            ['wax', w => wax(w) > 0],
            ['candle', w => candle(w) + lit(w) > 0],
            ['excalibur', w => exc(w) > 0],
        ]),
    phases: [
        // --- open dialogs left by interact / combat, answered first ---
        dialog('hive-dialog', v => dialogOpen(v) && box(v, 2750, 2766, 3436, 3450), { maxFails: 4 }),
        dialog(
            'crate-dialog',
            v => dialogOpen(v) && (atCatherbyCrate(v) || (inKeep(v) && lvl(v) < 2)),
            { maxFails: 4 },
            {
                choices: ['^Yes\\.$', '^Yes\\.$'],
            },
        ),
        dialog(
            'morgan',
            v => dialogOpen(v) && inKeep(v) && lvl(v) === 2,
            { maxFails: 4 },
            {
                choices: ['untrap Merlin', 'OK I will go do all that'],
            },
        ),
        dialog('beggar-talk', v => dialogOpen(v) && atJeweller(v), { maxFails: 4 }, { choices: ['Yes certainly'] }),

        // --- finish ---
        talkTo('arthur-finish', arthur, v => started(v) && freedSeen(v), { maxFails: 4 }),
        talkUse(
            'crystal',
            ['^Excalibur$'],
            '^Giant crystal$',
            undefined,
            at(2766, 3491, 1, 2),
            v => lit(v) > 0 && exc(v) > 0 && bones(v) === 0 && !freedSeen(v),
            { maxFails: 4 },
        ),
        phase(
            items,
            { drop: [{ item: '^Bat bones$' }], at: at(2772, 3511) },
            { name: 'bones-away', when: v => summonReady(v) && boundSeen(v), maxFails: 4 },
        ),
        phase(
            items,
            { drop: [{ item: '^Bat bones$' }], at: symbol, choices: ['^Snarthon Candtrick Termanto$'] },
            { name: 'summon', when: v => summonReady(v) && !boundSeen(v), maxFails: 4 },
        ),

        // --- Excalibur ---
        locOp(
            'beggar-door',
            '^Door$',
            '^Open$',
            at(3017, 3246),
            v => lit(v) > 0 && bones(v) > 0 && exc(v) === 0 && ladySeen(v) && !dialogOpen(v),
            F(4),
            { choices: ['Yes certainly'] },
        ),
        talkTo(
            'lady',
            { npc: 'Lady of the Lake', at: at(2924, 3405, 3) },
            v => lit(v) > 0 && bones(v) > 0 && exc(v) === 0 && !ladySeen(v),
            { maxFails: 4 },
            { choices: ['I seek the sword Excalibur'] },
        ),
        phase(
            combat,
            {
                target: 'Giant bat',
                area: { x: 2752, z: 3403, radius: 8 },
                loot: ['Bat bones'],
                food: FOOD,
                respawnWaitTicks: 100,
                skill: 'Strength',
                allowMaxed: true,
            },
            {
                name: 'bats',
                when: v => lit(v) > 0 && bones(v) === 0 && exc(v) === 0,
                until: v => bones(v) > 0,
                maxFails: 6,
            },
        ),

        // --- candle chain ---
        combine(
            'light',
            { use: '^Tinderbox$', on: '^Black candle$', product: '^Lit black candle$' },
            v => candle(v) > 0 && lit(v) === 0,
            { maxFails: 4 },
        ),
        talkTo('candle-wax', candleMaker, v => wax(v) > 0, { maxFails: 4 }),
        talkUse(
            'hive',
            ['^Insect repellent$', '^Bucket$'],
            '^Beehive$',
            undefined,
            at(2758, 3444, 2),
            v => waxChain(v) && bucket(v) > 0 && altarSeen(v) && !inWild(v),
            F(4),
        ),

        // --- Chaos altar words (Wilderness, opted in for this step only) ---
        walk(
            'altar-leave',
            { x: 3213, z: 3475 },
            v => inWild(v) && (altarSeen(v) || !needAltar(v)),
            { maxFails: 4 },
            {
                tolerance: 3,
                ...WILD,
            },
        ),
        locOp(
            'altar-check',
            '^Chaos altar$',
            '^Check$',
            at(3239, 3606, 2),
            v => needAltar(v) && nearAltar(v),
            {
                maxFails: 3,
            },
            WILD,
        ),
        walk(
            'altar-go',
            { x: 3239, z: 3606 },
            v => needAltar(v) && !nearAltar(v),
            { maxFails: 3 },
            {
                tolerance: 2,
                ...WILD,
            },
        ),
        talkTo(
            'candle-ask',
            candleMaker,
            v => waxChain(v) && !askedSeen(v),
            { maxFails: 4 },
            {
                choices: ['black candles'],
            },
        ),

        // --- Catherby: repellent, right after Morgan (the stage 4 marker) ---
        phase(
            pickup,
            { area: { x: 2807, z: 3450, radius: 2 }, items: [{ item: 'Insect repellent', count: 1 }] },
            {
                name: 'repellent',
                when: v =>
                    started(v) &&
                    repel(v) === 0 &&
                    wax(v) + candle(v) + lit(v) + exc(v) === 0 &&
                    !inKeep(v) &&
                    morganSeen(v),
                maxFails: 4,
            },
        ),

        // --- Keep Le Faye ---
        // Mordred (healed, still hostile) and the knights keep hitting after Morgan's talk: leave under attack.
        flee(
            'keep-flee',
            KEEP_EXIT,
            v => inKeep(v) && morganSeen(v) && !dialogOpen(v) && inCombat(v),
            { maxFails: 4 },
            {
                tolerance: 3,
            },
        ),
        // The exit crate sits on a bridge tile the client lists no locs for; the front door opens from inside.
        walk(
            'keep-out',
            KEEP_EXIT,
            v => inKeep(v) && morganSeen(v) && !dialogOpen(v),
            { maxFails: 4 },
            { tolerance: 3 },
        ),
        phase(
            combat,
            {
                target: 'Sir Mordred',
                area: { x: 2769, z: 3403, level: 2, radius: 3 },
                food: FOOD,
                stopOnDialog: true,
                // Eat early: a low-HP meal when the scene opens closes Morgan's choice dialog.
                eatBelow: 0.85,
                respawnWaitTicks: 100,
                skill: 'Strength',
                allowMaxed: true,
            },
            { name: 'mordred', when: v => inKeep(v) && !morganSeen(v) && !s4(v), maxFails: 4 },
        ),

        // --- Camelot: Arthur, Gawain, Lancelot, then the crate ---
        // A walk planned from Lancelot's floor finds no route to Catherby: step down to the courtyard first.
        walk(
            'leave-floor',
            { x: 2762, z: 3508, level: 0 },
            v => camelot(v) && lancelotDone(v) && lvl(v) > 0 && !inKeep(v),
            { maxFails: 4 },
            { tolerance: 2 },
        ),
        locOp(
            'crate-in',
            '^Crate$',
            '^Hide-in$',
            { x: 2801, z: 3443, level: 0 },
            v => camelot(v) && lancelotDone(v) && !inKeep(v) && !dialogOpen(v),
            { maxFails: 4 },
        ),
        talkTo(
            'lancelot',
            { npc: '^Sir Lancelot$', at: at(2759, 3515, 2, 1) },
            v => camelot(v) && gawainDone(v) && !lancelotDone(v),
            { maxFails: 4 },
            { choices: ['get into Morgan Le Faye'] },
        ),
        talkTo(
            'gawain',
            { npc: '^Sir Gawain$', at: at(2763, 3506, 2) },
            v => camelot(v) && !gawainDone(v) && !lancelotDone(v),
            { maxFails: 4 },
            { choices: ['how Merlin got trapped', 'Thank you for the information'] },
        ),
        talkTo('arthur-start', arthur, v => !started(v), { maxFails: 4 }, { choices: ['Knight of the Round Table'] }),
    ],
});
