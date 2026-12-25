// knights-sword on the Ardougne stall's cakes: its kit asks for fish, which routes/skill-smithing.ts never holds. The cakes
// brought along are spent by the first death or a long wait at the rock, and nothing on this side of the water sells them, so
// before each descent it sees to its food itself: what a bank holds, else kebabs, which the seller at Al Kharid never runs out
// of, with coins from the nearest Man.
//
// An Ice warrior at the rock costs 7 Hitpoints in ten ticks, and a way in or out up to 16 (TURN_BACK in plans/knights-sword.ts). So it
// goes down at 12 under its full Hitpoints or better with DIVE_FOOD.
import { KEBAB } from '@conductor/lib/food';
import { exact, PICKAXE } from '@conductor/lib/intents';
import { definePlan, phase, type Phase, type PlanView } from '@conductor/lib/plan';
import knightsSword, { BARS, fills } from '@conductor/plans/knights-sword';
import { nearestMan } from '@conductor/plans/leg-coins';
import { STALL_FOOD, TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { eat, upTo } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import kebabs from '@conductor/tasks/kebabs';
import thieving from '@conductor/tasks/thieving';

/** Hitpoints of food a descent starts with: the least five pieces from the stall hold (plans/back-east.ts brings so many). */
export const DIVE_FOOD = 20;
/** Enough for a descent from few Hitpoints, twice over from full ones. */
const KEBABS = 12;
/** The toll gate both ways. */
const TOLLS = 20;
const SARDINE = exact('Sardine', 'what plans/sword-pie.ts cooked for its level and left over');
/** What the bank may hold: the stall's food, the sardines of plans/sword-pie.ts, kebabs. The most in a slot first. */
const KINDS = [KEBAB, ...STALL_FOOD, SARDINE].toSorted((a, b) => fills(b) - fills(a));
const FOOD = `^(${KINDS.join('|')})$`;

/** Hitpoints of food held. */
export const foodHp = (v: PlanView) => KINDS.reduce((hp, kind) => hp + v.inv(kind) * fills(kind), 0);

const own = (name: string) => knightsSword.phases.find(p => p.name === name)!;
/** The next step of the quest is down the ladder. */
const descends = own('enter-dungeon').when!;
/** Eaten before the descent. */
const hurt = (v: PlanView) => Math.max(0, v.hp.max - 12 - v.hp.current);
/** Of any of it. */
const BITE = 4;
/** Hitpoints of food still to get before the descent, past what is eaten there. */
const lacking = (v: PlanView) =>
    descends(v) ? Math.max(0, DIVE_FOOD + Math.ceil(hurt(v) / BITE) * BITE - foodHp(v)) : 0;

/** Of the bank's food what makes up `hp`, in the slots there are. */
const fromBank = (v: PlanView, hp: number) => {
    let [left, free] = [hp, v.free];
    return KINDS.flatMap(kind => {
        const count = Math.min(v.bank(kind) ?? 0, free, Math.max(0, Math.ceil(left / fills(kind))));
        left -= count * fills(kind);
        free -= count;
        return count > 0 ? [upTo(kind, count)] : [];
    });
};
/** At the bank for more than the least: one trip. */
const BANK_HP = 2 * DIVE_FOOD;
const banked = (v: PlanView) => KINDS.reduce((hp, kind) => hp + (v.bank(kind) ?? 0) * fills(kind), 0);

const inAlKharid = (v: PlanView) => v.x >= 3268 && v.z >= 3120 && v.z <= 3230;
/** What the kebabs still to buy and the gate cost. */
const purse = (v: PlanView) => KEBABS - v.inv(KEBAB) + (inAlKharid(v) ? TOLLS / 2 : TOLLS);

const supplies: Phase[] = [
    phase(bank, v => ({ withdraw: fromBank(v, BANK_HP + hurt(v)) }), {
        name: 'food-bank',
        when: v => lacking(v) > 0 && banked(v) >= lacking(v) && v.free > 0,
        onFail: 'continue',
        maxFails: 3,
    }),
    // a pack begun is filled: the coins were counted for it
    phase(
        kebabs,
        {},
        {
            name: 'food-kebabs',
            when: v =>
                (lacking(v) > 0 || (descends(v) && inAlKharid(v) && v.inv(KEBAB) < KEBABS)) && v.coins >= purse(v),
            until: v => v.inv(KEBAB) >= KEBABS,
            onFail: 'retry',
            maxFails: 5,
        },
    ),
    phase(thieving, v => ({ npc: 'Man', area: { ...nearestMan(v), level: 0 }, food: TUTORIAL_FOOD }), {
        name: 'food-coins',
        when: v => lacking(v) > 0,
        until: v => v.coins >= purse(v),
        onFail: 'retry',
        maxFails: 5,
    }),
];

export default definePlan({
    ...knightsSword,
    phases: knightsSword.phases.flatMap((p): Phase[] => {
        // its own supplies stand in for the bank's fish
        if (p.name === 'dive-food') return [];
        if (p.name === 'eat-before-descent')
            return [
                ...supplies,
                eat(p.name, FOOD, v => descends(v) && hurt(v) > 0 && foodHp(v) > 0, { onFail: 'continue' }),
            ];
        return [p];
    }),
    name: 'knights-sword-stall',
    description: "The Knight's Sword on stolen cakes, from 40 Hitpoints, and on kebabs once those are gone",
    kit: [{ item: PICKAXE }],
    bankNeeds: [BARS],
});
