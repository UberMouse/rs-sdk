// Fresh Iron Man, part 8: Slayer 1 to 99 from Chaeldar (Turael for the tasks she cannot be fought), which also ends any
// melee level still under 99. Chaeldar takes combat 70 and Lost City; the parts before give combat 126.
import { defineRoute } from '@conductor/lib/route';
import { MIN_TRIP_FISH } from '@conductor/lib/slayer/rules';
import { fishOwned, owned, ROPES, SLAYER_LAWS, slayerDone, slayerFish } from '@conductor/plans/lib/ironman';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';

const WEAPON = 'Dragon longsword';

export default defineRoute({
    name: 'ironman-8-slayer',
    legs: [
        {
            name: 'slayer-food',
            plan: 'slayer-food',
            // Once the block is under way it restocks itself: a resume fishes again only with less than a trip's fish.
            until: v => slayerDone(v) || fishOwned(v) >= (v.level('Slayer') >= 2 ? MIN_TRIP_FISH : slayerFish(v)),
            maxTicks: 30_000,
        },
        {
            name: 'slayer-supplies',
            plan: 'slayer-supplies',
            // past level 1 the block has begun and Kalphite trips use them up: a resume buys again only once one is out
            until: v =>
                slayerDone(v) ||
                (v.level('Slayer') >= 2
                    ? owned(v, 'Rope') >= 1 && owned(v, 'Shantay pass') >= 1
                    : owned(v, 'Rope') >= ROPES &&
                      owned(v, 'Shantay pass') >= ROPES &&
                      owned(v, 'Law rune') >= SLAYER_LAWS),
            maxTicks: 4_000,
        },
        {
            name: 'slayer-99',
            plan: 'slayer-chaeldar',
            requires: {
                [`${SLAYER_LAWS} Law runes banked for teleports`]: v =>
                    v.level('Slayer') >= 2 || owned(v, 'Law rune') >= SLAYER_LAWS,
            },
            // the Magic and Herblore parts leave a staff wielded and the sword banked
            prep: [
                {
                    name: 'fetch-weapon',
                    task: bank,
                    params: { depositAllExcept: ['Coins'], kit: [{ item: `^${WEAPON}$` }] },
                    until: v => v.held(WEAPON) > 0,
                    maxTicks: 3_000,
                },
                {
                    name: 'wield-weapon',
                    task: items,
                    params: { equip: [`^${WEAPON}$`] },
                    until: v => v.worn(WEAPON) > 0 || v.inv(WEAPON) === 0,
                    maxTicks: 100,
                },
            ],
            until: slayerDone,
            maxTicks: 250_000, // model about 100,000 (conductor/docs/slayer-rate.md)
        },
    ],
});
