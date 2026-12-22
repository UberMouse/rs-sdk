// Pickpocket Knights of Ardougne with banked fish, the weakest first (the strong ones are for the fights); coins and food
// at Ardougne South.
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { definePlan, phase } from '@conductor/lib/plan';
import { bankHp, FOODS, fishPattern, takeFish } from '@conductor/lib/food';
import bank from '@conductor/tasks/bank';
import thieving from '@conductor/tasks/thieving';
import interact from '@conductor/tasks/interact';
import talk from '@conductor/tasks/talk';
import { walk } from '@conductor/plans/lib/phases';
import { onKaramja } from '@conductor/plans/lib/view';
import type { PlanView } from '@conductor/lib/plan';

const area = { x: 2659, z: 3308, radius: 21 };
const bankArea = { x: 2657, z: 3285, radius: 4 };
const FOOD: string[] = [...FOODS];
const food = fishPattern();
const px = (v: PlanView): number => v.state.player?.worldX ?? 0;
const nearArdougne = (v: PlanView): boolean => px(v) < 2720 && v.floor === 0;
// A success pays into the Coins stack or a free slot; a full pack with no Coins stack loses every payout.
const coinsLost = (v: PlanView): boolean => v.inv('Coins') === 0 && v.state.inventory.length >= 28;

const banked = (v: PlanView): number => v.bank('Coins') ?? 0;
// Banked plus carried: the banked count only changes when a bank phase opens the bank, so a thieving phase
// that waited for it would run on to its next restock (5 loops, +165k for a 100k goal).
const total = (v: PlanView): number => banked(v) + v.inv('Coins');

// The plan ends once `target` coins are in the bank. A run asks for another target from a draft plan file:
// `import { knightCoins } from '@conductor/plans/knight-coins'; export default knightCoins(100_000);`
export const knightCoins = (target: number, name = 'knight-coins') =>
    definePlan({
        name,
        ...(name === 'knight-coins' && { method: 'knight-ardougne-pickpocket' }),
        description: 'Knights of Ardougne with banked fish, the weakest first; coins banked at Ardougne South',
        until: v => banked(v) >= target,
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
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: FOOD },
                {
                    name: 'bank-coins',
                    when: v => nearArdougne(v) && banked(v) < target && total(v) >= target && v.inv('Coins') > 0,
                },
            ),
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: FOOD },
                { name: 'clear-pack', when: v => nearArdougne(v) && coinsLost(v) },
            ),
            phase(
                thieving,
                { npc: 'Knight of Ardougne', area, food: FOOD, eatBelow: 0.6 },
                {
                    when: v => v.inv(food) > 0 && nearArdougne(v) && total(v) < target,
                    until: v => v.inv(food) === 0 || total(v) >= target,
                },
            ),
            phase(
                bank,
                v => ({
                    area: bankArea,
                    deposit: [],
                    depositAllExcept: [],
                    withdraw: takeFish(v, 27, { first: 'weak' }),
                }),
                {
                    name: 'restock',
                    when: v =>
                        nearArdougne(v) && v.inv(food) === 0 && (v.bank('Swordfish') === undefined || bankHp(v) > 0),
                },
            ),
            phase(
                interact,
                { target: 'loc', name: '^Gangplank$', option: 'Cross', tile: { x: 2683, z: 3269, level: 1 } },
                { name: 'disembark', when: v => v.floor === 1 && px(v) < 2720, maxFails: 3 },
            ),
            phase(
                talk,
                {
                    npc: 'Customs officer',
                    at: { x: 2772, z: 3228, tolerance: 3 },
                    choices: ['Can I journey', 'Search away', '^Ok'],
                    travels: true,
                },
                { name: 'sail-to-ardougne', when: v => onKaramja(v), maxFails: 3 },
            ),
            walk(
                'to-ardougne',
                { x: 2657, z: 3285 },
                v => px(v) >= 2720 && !onKaramja(v),
                { maxFails: 3 },
                { tolerance: 4 },
            ),
        ],
    });

// The fresh Iron Man's part 5 target: what the yews (part 4, about 245k held after them) do not cover of the weapon, the
// arrows, the pickaxe, the runes of parts 6 to 9 and the herblore supplies, less the platebodies' alching, with under 20k
// over. test/routes-ironman-ledger.test.ts holds the sum, from c5time5's real purchases.
export const IRONMAN_COINS = 260_000 + MELEE_WEAPON.price;
export default knightCoins(IRONMAN_COINS);
