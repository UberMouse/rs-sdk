// Fresh Iron Man, part 5 (speedrun-route.md legs 29-36): food, the Dragon longsword, the Dusty key, Ranged 99 and
// Prayer 99. The yews of part 4 made most of the coins; knights make up the rest first. maxTicks about 1.5-2x the doc estimate.
import { bankHp, FOODS } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { dkReady } from '@conductor/plans/dk-prep';
import { inCell } from '@conductor/plans/dusty-key';
import { MELEE_WEAPON, IRONMAN_HP } from '@conductor/plans/lib/ironman';
import { IRONMAN_COINS } from '@conductor/plans/knight-coins';
import bank from '@conductor/tasks/bank';
import travel from '@conductor/tasks/travel';

const bankOf = (v: PlanView, item: string) => v.bank(item) ?? 0;
const haveDL = (v: PlanView) =>
    v.inv('Dragon longsword') + v.worn('Dragon longsword') + bankOf(v, 'Dragon longsword') > 0;
// `held` skips an unstrung bow, which shares the strung one's name.
const strungMagicBow = (v: PlanView) => v.held(/^magic shortbow$/i) > 0;

export default defineRoute({
    name: 'ironman-5-ranged-prayer',
    legs: [
        {
            name: 'knight-coins',
            plan: 'knight-coins',
            // coins held and banked both count; the weapon's price held with the Dramen staff past Zanaris's sturdy door (z > 9000)
            // shows the sword buy has begun
            until: v =>
                bankOf(v, 'Coins') + v.inv('Coins') >= IRONMAN_COINS ||
                (v.z > 9_000 && v.inv('Coins') >= MELEE_WEAPON.price && v.held('Dramen staff') > 0) ||
                haveDL(v),
            maxTicks: 20_000, // about 10,000: 115k more than the yews made, at 11.5 a tick
        },
        {
            name: 'food-stock',
            plan: 'food-stock',
            // eaten from here on: the Dragon longsword, the Dusty key or Ranged 40 show the later legs began
            until: v =>
                bankHp(v) >= IRONMAN_HP ||
                haveDL(v) ||
                v.inv('Dusty key') + bankOf(v, 'Dusty key') > 0 ||
                v.level('Ranged') >= 40,
            maxTicks: 6_000, // about 30 ticks a fish caught, under 5 a fish only cooked
        },
        {
            name: 'buy-dragon-longsword',
            plan: 'buy-dragon-longsword',
            until: haveDL,
            maxTicks: 4_000, // est 1,500
        },
        {
            name: 'dusty-key',
            plan: 'dusty-key',
            prep: [
                {
                    name: 'dk-prep',
                    plan: 'dk-prep',
                    until: dkReady,
                    maxTicks: 1_000,
                },
            ],
            until: v => v.inv('Dusty key') + bankOf(v, 'Dusty key') > 0 && !inCell(v), // out of Velrak's cell
            maxTicks: 3_500, // est 1,200
        },
        {
            name: 'ranged-prep',
            plan: 'ranged-prep',
            prep: [
                {
                    name: 'leave-taverley',
                    task: travel,
                    params: { to: { x: 3222, z: 3218, level: 0 }, tolerance: 6 },
                    until: v => v.z < 9000 || v.level('Ranged') >= 40,
                    maxTicks: 2_000,
                },
            ],
            until: v => v.level('Ranged') >= 40,
            maxTicks: 3_000, // est 995
        },
        {
            name: 'ranged-bow',
            plan: 'ranged-bow',
            // an unstrung Magic shortbow may be held already: fetch a Bow string so cut-and-string can finish it
            prep: [
                {
                    name: 'bow-string',
                    task: bank,
                    params: {
                        area: { x: 2726, z: 3495, radius: 3 },
                        depositAllExcept: [
                            'Dusty key',
                            'Coins',
                            ...FOODS,
                            'Magic shortbow',
                            'Shortbow',
                            'Iron arrow',
                            'Steel arrow',
                        ],
                        withdraw: [{ item: 'Bow string', count: 2, upTo: true }],
                    },
                    until: v => v.inv('Bow string') > 0 || strungMagicBow(v),
                    maxTicks: 1_500,
                },
            ],
            until: v => v.level('Ranged') >= 99 || strungMagicBow(v),
            maxTicks: 4_000, // est 1,500
        },
        {
            name: 'ranged-dragons',
            plan: 'ranged-dragons',
            until: v => v.level('Ranged') >= 99,
            maxTicks: 30_000, // est 15,000
        },
        {
            name: 'prayer-99',
            plan: 'prayer-99',
            until: v => v.level('Prayer') >= 99,
            maxTicks: 70_000, // est 39,200
        },
    ],
});
