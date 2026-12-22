// Fresh Iron Man, part 7: Herblore 99 on goutweed herbs (plans/goutweed-potions.ts). That needs Eadgar's Ruse (so Death
// Plateau and Troll Stronghold), Magic 61, Hitpoints 85, Defence 85 and Prayer 37, all of which the parts before give.
import { defineRoute } from '@conductor/lib/route';
import { begun } from '@conductor/plans/lib/view';
import { goutweedFish, herbloreDone, owned } from '@conductor/plans/lib/ironman';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import shop from '@conductor/tasks/shop';

const PESTLE = 'Pestle and mortar';
/** goutweed-potions buys and fills Vials by the dozen (Eadgar's Ruse buys one): the potions block is under way. */
const potionsBegun = (v: PlanView) => owned(v, 'Vial of water') + owned(v, 'Vial') > 1;
/** The Swordfish goutweed-potions needs to start a trip (its bankNeeds). */
const TRIP_SWORDFISH = 6;

export default defineRoute({
    name: 'ironman-7-herblore',
    legs: [
        {
            name: 'death-plateau',
            plan: 'death-plateau',
            prep: [
                {
                    name: 'clear-pack',
                    task: bank,
                    // The plan needs the whole pack (it fills 27 slots), and reads its dice stage off the coins held: it starts
                    // with at most its own 5,000 and nothing else.
                    params: { depositAllExcept: [] },
                    until: v =>
                        begun(v, 'death') ||
                        (v.state.inventory.every(i => i.name === 'Coins') && v.inv('Coins') <= 5_000),
                    maxTicks: 3_000,
                },
            ],
            until: v => v.questDone('death'),
            maxTicks: 10_000,
        },
        {
            name: 'troll-stronghold',
            plan: 'troll-stronghold',
            prep: [
                {
                    name: 'troll-food',
                    // The plan's own supplies take 15 Tuna, which the account may be short of: with 23 fish held it takes
                    // none, so they are all drawn here, Swordfish first and Tuna for what they lack.
                    task: bank,
                    params: {
                        depositAllExcept: ['Coins', 'Swordfish', 'Tuna', 'Climbing boots'],
                        withdraw: [
                            { item: 'Coins', count: 100, upTo: true },
                            {
                                item: 'Swordfish',
                                count: 23,
                                upTo: true,
                                fillTo: { items: ['Swordfish', 'Tuna'], count: 23 },
                            },
                            {
                                item: 'Tuna',
                                count: 23,
                                upTo: true,
                                fillTo: { items: ['Swordfish', 'Tuna'], count: 23 },
                            },
                        ],
                    },
                    // room for the Climbing boots it buys on the way
                    until: v => begun(v, 'troll') || (v.inv(/^(Swordfish|Tuna)$/) >= 23 && v.free >= 3),
                    maxTicks: 3_000,
                },
            ],
            until: v => v.questDone('troll'),
            maxTicks: 10_000,
        },
        {
            name: 'buy-pestle',
            task: shop,
            params: { npc: 'Jatix', at: { x: 2899, z: 3427 }, buy: [{ item: PESTLE, count: 1 }] },
            prep: [
                {
                    name: 'pestle-coins',
                    task: bank,
                    params: { depositAllExcept: ['Coins'], withdraw: [{ item: 'Coins', count: 1000, upTo: true }] },
                    until: v => v.coins >= 100 || owned(v, PESTLE) > 0,
                    maxTicks: 3_000,
                },
            ],
            until: v => owned(v, PESTLE) > 0,
            maxTicks: 2_000,
        },
        { name: 'eadgars-ruse', plan: 'eadgars-ruse', until: v => v.questDone('eadgar'), maxTicks: 22_000 }, // measured 10,550
        // after the quests, which eat fish of their own
        {
            name: 'goutweed-food',
            plan: 'goutweed-food',
            // once the block is under way, a resume fishes again only with less than a trip's Swordfish
            until: v => owned(v, 'Swordfish') >= (potionsBegun(v) ? TRIP_SWORDFISH : goutweedFish(v)),
            maxTicks: 20_000,
        },
        // Its runes, Staff of air, Dusty key and coins are in the bank from the parts before (guild-runes, ranged).
        { name: 'herblore-99', plan: 'goutweed-potions', until: herbloreDone, maxTicks: 120_000 },
    ],
});
