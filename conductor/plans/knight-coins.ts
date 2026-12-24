// Pickpocket Knights of Ardougne with banked fish, the weakest first (the strong ones are for the fights); coins and food
// at Ardougne South. Banked Yew longbows and Iron platebodies come along as notes and are High Alched one in each stun,
// where it costs no ticks (learnings/thieving.md), as far as the Nature runes go: with Magic 55 and a Staff of fire.
import { CUSTOMS_ANSWERS } from '@conductor/lib/customs';
import { LAW_TRIPS, MELEE_WEAPON, owned } from '@conductor/plans/lib/ironman';
import { definePlan, phase } from '@conductor/lib/plan';
import { bankHp, FOODS, fishPattern, takeFish } from '@conductor/lib/food';
import bank from '@conductor/tasks/bank';
import thieving from '@conductor/tasks/thieving';
import { bakerAsked, bakerStop, LOAF_GP } from '@conductor/plans/lib/baker';
import { KNIGHT_AREA } from '@conductor/plans/lib/knights';
import { locOp, talkTo, upTo, walk } from '@conductor/plans/lib/phases';
import { onKaramja } from '@conductor/plans/lib/view';
import type { PlanView } from '@conductor/lib/plan';
import { BREAD, IRON_PLATEBODY, YEW_LONGBOW } from '@conductor/plans/lib/named';

const bankArea = { x: 2657, z: 3285, radius: 4 };
const FOOD: string[] = [...FOODS];
const NATURE = 'Nature rune';
const STAFF = 'Staff of fire';
/** What the stuns alch, by the banked item's obj id (an unstrung Yew longbow has the same name) and its note's. */
const ALCHS = [
    { item: YEW_LONGBOW, id: 855, note: 856 },
    { item: IRON_PLATEBODY, id: 1115, note: 1116 },
];
const ALCH_NOTES = ALCHS.map(a => a.note);
/** What stays in the pack at a bank visit besides food. */
const ALCH_KIT = [...ALCHS.map(a => a.item), NATURE];
const alchsHeld = (v: PlanView): boolean => v.state.inventory.some(i => ALCH_NOTES.includes(i.id));
const alchsBanked = (v: PlanView): number => ALCHS.reduce((n, a) => n + (v.bank(a.item) ?? 0), 0);
/** Slots a restock leaves for the notes and the Nature runes. */
const alchSlots = (v: PlanView): number =>
    alchsHeld(v) ? new Set(v.state.inventory.filter(i => ALCH_KIT.includes(i.name)).map(i => i.id)).size : 0;
const food = fishPattern();
const px = (v: PlanView): number => v.state.player?.worldX ?? 0;
const nearArdougne = (v: PlanView): boolean => px(v) < 2720 && v.floor === 0;
/** The deck of the ship from Brimhaven, moored at Ardougne; any other upper floor (the rune shop in Yanille) is a building's. */
const onDeck = (v: PlanView): boolean =>
    v.floor === 1 && Math.abs(px(v) - 2683) <= 6 && Math.abs((v.state.player?.worldZ ?? 0) - 3268) <= 6;
// A success pays into the Coins stack or a free slot; a full pack with no Coins stack loses every payout.
const coinsLost = (v: PlanView): boolean => v.inv('Coins') === 0 && v.state.inventory.length >= 28;

const canAlch = (v: PlanView): boolean =>
    v.level('Magic') >= 55 &&
    alchsBanked(v) > 0 &&
    v.inv(NATURE) + (v.bank(NATURE) ?? 0) > 0 &&
    v.inv(STAFF) + v.worn(STAFF) + (v.bank(STAFF) ?? 0) > 0;

const banked = (v: PlanView): number => v.bank('Coins') ?? 0;
// Banked plus carried: the banked count only changes when a bank phase opens the bank, so a thieving phase
// that waited for it would run on to its next restock (5 loops, +165k for a 100k goal).
const total = (v: PlanView): number => banked(v) + v.inv('Coins');

// The plan ends once `target` coins are in the bank. A run asks for another target from a draft plan file:
// `import { knightCoins } from '@conductor/plans/knight-coins'; export default knightCoins(100_000);`
// `loaf`: a Bread for a later quest is bought beside the knights before the last coins are banked, and picked for on top.
// `wanted` may hang on the view: the coins of a leg that lacks only a few.
export const knightCoins = (
    wanted: number | ((v: PlanView) => number),
    name = 'knight-coins',
    { loaf = false } = {},
) => {
    // no more than the leg the route plays this one for lacks
    const target = (v: PlanView) => Math.min(typeof wanted === 'number' ? wanted : wanted(v), v.purse.upTo ?? Infinity);
    const goal = (v: PlanView) => target(v) + (loaf && !bakerAsked(v) && owned(v, BREAD) === 0 ? LOAF_GP : 0);
    return definePlan({
        name,
        healAtBank: true,
        ...(name === 'knight-coins' && { method: 'knight-ardougne-pickpocket' }),
        description:
            'Knights of Ardougne with banked fish, the weakest first; coins banked at Ardougne South. With Magic 55 and a ' +
            'Staff of fire (worn, and left on) it High Alchs banked Yew longbows and Iron platebodies in the stuns, using ' +
            'banked Nature runes',
        until: v => banked(v) >= target(v),
        requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
        phases: [
            // Coins already banked count toward the target only once the bank has been seen: open it before thieving.
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: FOOD },
                {
                    name: 'check-bank',
                    // a bank known from the start (a route's record) still opens to clear the pack of anything but fish
                    when: v =>
                        nearArdougne(v) &&
                        (v.bank('Coins') === undefined ||
                            (v.runs('check-bank') === 0 && v.state.inventory.some(i => !FOOD.includes(i.name)))),
                },
            ),
            ...(loaf ? [bakerStop(1, v => nearArdougne(v) && banked(v) < target(v) && total(v) >= goal(v))] : []),
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: FOOD },
                {
                    name: 'bank-coins',
                    when: v => nearArdougne(v) && banked(v) < target(v) && total(v) >= target(v) && v.inv('Coins') > 0,
                },
            ),
            // The fish go too, or a pack full of them has nothing to deposit; restock takes them back.
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: ALCH_KIT },
                { name: 'clear-pack', when: v => nearArdougne(v) && coinsLost(v) },
            ),
            // Once a run: the staff first, as notes are taken for a whole visit. Both visits bank the fish too, so a
            // pack full of them still has room for the notes, the runes and the coins; restock takes them back.
            phase(
                bank,
                { area: bankArea, depositAllExcept: [], withdraw: [upTo(STAFF, 1)], wear: [STAFF] },
                {
                    name: 'take-staff',
                    optionalItems: [STAFF],
                    when: v =>
                        nearArdougne(v) &&
                        total(v) < target(v) &&
                        canAlch(v) &&
                        v.worn(STAFF) === 0 &&
                        v.runs('take-staff') === 0,
                },
            ),
            phase(
                bank,
                v => ({
                    area: bankArea,
                    depositAllExcept: [],
                    withdraw: [
                        ...ALCHS.map(a => ({ ...upTo(a.item, 10_000), ids: [a.id] })),
                        upTo(NATURE, alchsBanked(v)),
                    ],
                    asNotes: true,
                }),
                {
                    name: 'take-alchs',
                    when: v =>
                        nearArdougne(v) &&
                        total(v) < target(v) &&
                        canAlch(v) &&
                        v.worn(STAFF) > 0 &&
                        v.runs('take-alchs') === 0,
                },
            ),
            phase(
                thieving,
                { npc: 'Knight of Ardougne', area: KNIGHT_AREA, food: FOOD, eatBelow: 0.6, alch: ALCH_NOTES },
                {
                    when: v => v.inv(food) > 0 && nearArdougne(v) && total(v) < target(v),
                    until: v => v.inv(food) === 0 || total(v) >= goal(v),
                },
            ),
            phase(
                bank,
                v => ({
                    area: bankArea,
                    deposit: [],
                    depositAllExcept: alchsHeld(v) ? ALCH_KIT : [],
                    withdraw: takeFish(v, 27 - alchSlots(v), { first: 'weak' }),
                }),
                {
                    name: 'restock',
                    when: v =>
                        nearArdougne(v) && v.inv(food) === 0 && (v.bank(FOOD[0]!) === undefined || bankHp(v) > 0),
                },
            ),
            locOp(
                'disembark',
                '^Gangplank$',
                'Cross',
                undefined,
                onDeck,
                { onFail: 'retry', maxFails: 3 },
                { tile: { x: 2683, z: 3269, level: 1 } },
            ),
            talkTo(
                'sail-to-ardougne',
                { npc: 'Customs officer', at: { x: 2772, z: 3228, tolerance: 3 } },
                v => onKaramja(v),
                { onFail: 'retry', maxFails: 3 },
                { choices: CUSTOMS_ANSWERS, travels: true },
            ),
            walk(
                'to-ardougne',
                { x: 2657, z: 3285 },
                v => (px(v) >= 2720 || v.floor !== 0) && !onKaramja(v) && !onDeck(v),
                { onFail: 'retry', maxFails: 3 },
                { tolerance: 4 },
            ),
        ],
    });
};

// The fresh Iron Man's part 5 target: what the yews (part 4) do not cover of the weapon, the temple of
// Mort'ton, the pickaxe and the runes of parts 6 to 9, with a little over at guild-runes, before the platebodies' alching.
// test/routes-ironman-ledger.test.ts holds the sum, from c5time5's real purchases. The Law altar's trips save the Runecraft runes' coins.
export const IRONMAN_COINS = (LAW_TRIPS ? 143_000 : 213_000) + MELEE_WEAPON.price;
export default knightCoins(IRONMAN_COINS);
