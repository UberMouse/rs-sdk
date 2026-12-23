// Al Kharid: withdraw coins -> buy a pack of kebabs from the Kebab seller -> bank them, until N are banked.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt, upTo } from '@conductor/plans/lib/phases';
import kebabs from '@conductor/tasks/kebabs';
import { KEBAB } from '@conductor/lib/food';

const bankArea = place('bank:al-kharid-bank').area(3);
/** A full pack: 27 kebabs beside the coins, and the last coin frees its slot for a 28th. */
export const KEBAB_PACK = 28;

const coins = (v: PlanView) => v.inv('Coins');
/** Coins to spend and a slot for the kebab (the last coin frees its own). */
const canBuy = (v: PlanView) => coins(v) > 0 && (!v.full || coins(v) === 1);

/** Coins for the kebabs not yet banked or in the pack; a bank never seen counts as enough. */
const coinsLeft = (v: PlanView, target: number) => {
    const banked = v.bank('Coins');
    return banked === undefined || coins(v) + banked >= Math.max(0, target - (v.bank(KEBAB) ?? 0) - v.inv(KEBAB));
};
const goal = (v: PlanView, target: number | ((v: PlanView) => number)) =>
    typeof target === 'number' ? target : target(v);

// A run asks for another count from a draft plan file:
// `import { kebabStock } from '@conductor/plans/kebab-stock'; export default kebabStock(600);`
export const kebabStock = (target: number | ((v: PlanView) => number), name = 'kebab-stock') =>
    definePlan({
        name,
        description:
            'Al Kharid: withdraw coins -> buy kebabs from the Kebab seller -> bank them, until enough are banked',
        until: v => {
            const banked = v.bank(KEBAB);
            return banked !== undefined && banked >= goal(v, target) && v.inv(KEBAB) === 0;
        },
        requires: { 'coins for the kebabs left': v => coinsLeft(v, goal(v, target)) },
        // No XP and the same two places every trip: the banked count is what tells the idle rail it is getting somewhere.
        progress: v => v.bank(KEBAB) ?? 0,
        phases: [
            // banks the pack's kebabs, and leaves it holding exactly a pack's coins
            bankAt('bank', bankArea, { keep: [], take: [upTo('Coins', KEBAB_PACK)] }, v => !canBuy(v)),
            phase(kebabs, {}, { name: 'buy', when: canBuy }),
        ],
    });

export const KEBAB_TARGET = 500;
export default kebabStock(KEBAB_TARGET);
