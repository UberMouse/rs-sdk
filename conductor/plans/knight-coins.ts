// Pickpocket Knights of Ardougne with swordfish/tuna from the bank; coins and food at Ardougne South.
import { definePlan, phase } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import thieving from '@conductor/tasks/thieving';
import interact from '@conductor/tasks/interact';
import talk from '@conductor/tasks/talk';
import type { PlanView } from '@conductor/lib/plan';

const area = { x: 2659, z: 3308, radius: 20 };
const bankArea = { x: 2657, z: 3285, radius: 4 };
const food = /^(swordfish|tuna|salmon|trout)$/i;
const px = (v: PlanView): number => v.state.player?.worldX ?? 0;
const nearArdougne = (v: PlanView): boolean => px(v) < 2720 && v.floor === 0;
// A success pays into the Coins stack or a free slot; a full pack with no Coins stack loses every payout.
const coinsLost = (v: PlanView): boolean => v.inv('Coins') === 0 && v.state.inventory.length >= 28;
const bankFood = (v: PlanView): number =>
    (v.bank('Swordfish') ?? 0) + (v.bank('Tuna') ?? 0) + (v.bank('Salmon') ?? 0) + (v.bank('Trout') ?? 0);

const banked = (v: PlanView): number => v.bank('Coins') ?? 0;
// Banked plus carried: the banked count only changes when a bank phase opens the bank, so a thieving phase
// that waited for it would run on to its next restock (5 loops, +165k for a 100k goal).
const total = (v: PlanView): number => banked(v) + v.inv('Coins');

// The plan ends once `target` coins are in the bank. A run asks for another target from a draft plan file:
// `import { knightCoins } from '@conductor/plans/knight-coins'; export default knightCoins(190_000);`
export const knightCoins = (target: number) =>
    definePlan({
        name: 'knight-coins',
        method: 'knight-ardougne-pickpocket',
        description: 'Knights of Ardougne with banked swordfish/tuna; coins banked at Ardougne South',
        until: v => banked(v) >= target,
        requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
        phases: [
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: ['Swordfish', 'Tuna', 'Salmon', 'Trout'] },
                {
                    name: 'bank-coins',
                    when: v => nearArdougne(v) && banked(v) < target && total(v) >= target && v.inv('Coins') > 0,
                },
            ),
            phase(
                bank,
                { area: bankArea, deposit: [], depositAllExcept: ['Swordfish', 'Tuna', 'Salmon', 'Trout'] },
                { name: 'clear-pack', when: v => nearArdougne(v) && coinsLost(v) },
            ),
            phase(
                thieving,
                { npc: 'Knight of Ardougne', area, food: ['Swordfish', 'Tuna', 'Salmon', 'Trout'], eatBelow: 0.6 },
                {
                    when: v => v.inv(food) > 0 && nearArdougne(v) && total(v) < target,
                    until: v => v.inv(food) === 0 || total(v) >= target,
                },
            ),
            phase(
                bank,
                {
                    area: bankArea,
                    deposit: [],
                    depositAllExcept: [],
                    withdraw: [
                        { item: 'Swordfish', count: 16, upTo: true },
                        { item: 'Tuna', count: 8, upTo: true },
                    ],
                },
                {
                    name: 'restock',
                    when: v =>
                        nearArdougne(v) && v.inv(food) === 0 && (v.bank('Swordfish') === undefined || bankFood(v) > 0),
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
                { name: 'sail-to-ardougne', when: v => px(v) >= 2720, maxFails: 3 },
            ),
        ],
    });

export default knightCoins(100_000);
