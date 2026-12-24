// Fresh Iron Man, part 5 (speedrun-route.md legs 33-36): Ranged 40, Nature Spirit, Crafting 99 on the temple of Mort'ton (Entrana glass is its fallback) and Ranged 99 on the ghasts (Prayer 89
// with them; the rest comes after Slayer, part 8). It starts in Zanaris, with part 4's
// Dragon dagger, bow and coins. maxTicks about 1.5-2x the measured or estimated figure.
import { PLAIN_FOOD } from '@conductor/lib/food';
import { armourAt } from '@conductor/lib/intents';
import { against, STRONG, wearPreps, wieldPrep } from '@conductor/plans/lib/weapon';
import type { PlanView } from '@conductor/lib/plan';
import { COINS_PREP, defineRoute } from '@conductor/lib/route';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { LEAST_BUCKETS } from '@conductor/plans/entrana-glass';
import { bucketsOwned, owned } from '@conductor/plans/lib/ironman';
import { arrowCoins } from '@conductor/plans/lib/arrow-trip';
import { ghastArrowsOwned } from '@conductor/plans/ghast-arrows';
import { ironmanGlassDone } from '@conductor/plans/entrana-glass-ironman';
import { MORTTON_COINS, MORTTON_DEAD_ENDS } from '@conductor/plans/mortton-temple';
import { diaryRead } from '@conductor/plans/serum-diary';
import bank from '@conductor/tasks/bank';
import { inEntranaBounds } from '@conductor/tasks/crafting/glass';
import travel from '@conductor/tasks/travel';
import { GHOSTSPEAK, STARTER_BOW } from '@conductor/plans/lib/named';

const GHAST_WEAPON = against('ghast_vis', { where: STRONG });
const HELM = armourAt('head', 'ghast_vis');
const onEntrana = (v: PlanView) => inEntranaBounds(v.x, v.z);
/** The foot of the ladder up to the Lumbridge Swamp. */
const ZANARIS_LADDER = { x: 3222, z: 9586, level: 0 };
const bankOf = (v: PlanView, item: string) => v.bank(item) ?? 0;

/** The sickle mould's 10 and room to spare, which the kit may be short of. */
const MOULD_COINS = 100;
const natureBegun = (v: PlanView) => v.quest('druidspirit') !== 'none';
/**
 * Nature Spirit begun and no Druid pouch: read only where the quest's plan has ended, so a death took it after the
 * blessing. Nobody gives another, so there are no more ghasts; part 8 trains Ranged on dragons, after Slayer.
 */
const pouchGone = (v: PlanView) => natureBegun(v) && v.inv('Druid pouch') === 0 && v.bank('Druid pouch') === 0;
export const sickleGot = (v: PlanView) =>
    natureBegun(v) || owned(v, 'Silver sickle') + owned(v, 'Silver sickle(b)') > 0;
/** The bar, or the sickle made of it, in the pack: the quest's plan asks for one of the two there. */
const sickleKit = (v: PlanView) => v.inv('Silver bar') > 0 || v.inv('Silver sickle') > 0;

export default defineRoute({
    name: 'ironman-5-ranged-prayer',
    spells: true,
    legs: [
        {
            name: 'ranged-prep',
            plan: 'ranged-prep',
            // only without the bow fletch-arrows bought, worn or not
            coins: v => (v.held(STARTER_BOW) + (v.bank(STARTER_BOW) ?? 0) > 0 ? 0 : 3_100),
            prep: [
                // Jakut's side of the Sturdy door: a walk to another floor sees no way through it, one to the ladder opens it
                {
                    name: 'to-ladder',
                    task: travel,
                    params: { to: ZANARIS_LADDER, tolerance: 3 },
                    until: v => !inZanaris(v) || v.within({ ...ZANARIS_LADDER, radius: 5 }),
                    maxTicks: 500,
                },
                {
                    name: 'leave-zanaris',
                    task: travel,
                    params: { to: { x: 3222, z: 3218, level: 0 }, tolerance: 6 },
                    until: v => v.z < 9000 || v.level('Ranged') >= 40,
                    maxTicks: 2_000,
                },
                COINS_PREP,
            ],
            until: v => v.level('Ranged') >= 40,
            maxTicks: 3_000, // est 995
        },
        // fletch-arrows (part 4) made the Steel and bought the Iron for ranged-prep and this: Lowe's, on the way to the barrier, for
        // what they left short. Before Nature Spirit, whose prep banks the coins; the hunt fetches its own when it runs out.
        {
            name: 'ghast-arrows',
            plan: 'ghast-arrows',
            spends: 46_000,
            // not once the quest has begun: the stock plan banks the pack, the quest's items with it
            until: v => natureBegun(v) || ghastArrowsOwned(v),
            // Lowe sold short: the hunt goes on with what there is
            enough: () => true,
            maxTicks: 3_000,
        },
        {
            name: 'nature-spirit',
            plan: 'nature-spirit',
            doesWithout: ['Logs'], // the temple's, which fetches them itself else
            coins: 20,
            prep: [
                {
                    name: 'quest-gear',
                    task: bank,
                    params: {
                        // the route's other coins stay behind: a death in Mort Myre would drop them
                        depositAllExcept: [],
                        withdraw: [
                            { item: 'Coins', count: MORTTON_COINS, upTo: true },
                            // the rite of mortton-temple, which else fetches them at Canifis; without Ashes two of the Logs are burnt
                            { item: 'Ashes', count: 2, upTo: true },
                            { item: 'Tinderbox', count: 1, upTo: true },
                            {
                                item: 'Logs',
                                count: 3,
                                upTo: true,
                                fillTo: { items: ['Ashes', 'Logs'], count: 3 },
                            },
                            GHAST_WEAPON,
                            HELM,
                            { item: GHOSTSPEAK, count: 1, upTo: true },
                            { item: 'Silver bar', count: 1, upTo: true },
                            // a rerun after the furnace and before the quest began
                            { item: 'Silver sickle', count: 1, upTo: true },
                            // 4 eaten (c5time5), and Drezel gives six pies: the temple needs the slots
                            { fill: PLAIN_FOOD, count: 6 },
                        ],
                    },
                    until: v =>
                        natureBegun(v) ||
                        (v.inv('Coins') <= MORTTON_COINS &&
                            (v.inv('Coins') >= MORTTON_COINS - MOULD_COINS || bankOf(v, 'Coins') === 0) &&
                            v.held(GHAST_WEAPON) > 0 &&
                            v.inv(PLAIN_FOOD) > 0 &&
                            sickleKit(v)),
                    maxTicks: 3_000,
                },
                wieldPrep(GHAST_WEAPON),
                ...wearPreps([HELM]),
            ],
            until: v => v.questDone('druidspirit'),
            // the plan ends when the quest cannot be finished
            enough: pouchGone,
            maxTicks: 6_000, // measured 868 for the quest, 237 for the sickle
        },
        // Mort'ton is 115 ticks from the quest's end: the diary there makes Serum 207 of part 7's Tarromin.
        { name: 'serum-diary', plan: 'serum-diary', until: diaryRead, maxTicks: 2_000 }, // est 260, the way back included
        // The diary ends in Mort'ton, and Nature Spirit's bank stop packed the coins and the rite's things.
        {
            name: 'mortton-temple',
            plan: 'mortton-temple',
            spends: 80_000,
            until: v => v.level('Crafting') >= 99,
            // entrana-glass finishes Crafting then
            deadEnds: Object.keys(MORTTON_DEAD_ENDS),
            standIn: 'entrana-glass',
            restartsOnDeath: 2,
            maxTicks: 16_000, // measured 7,771 from Crafting 82 and no Ashes
        },
        // Ranged 40 to 99 on the ghasts (8,690 ticks measured). Where other players have the Bone Yard, part 8 comes back to
        // the ghasts for the rest of Prayer (leg ghast-prayer).
        {
            name: 'ghast-ranged',
            plan: 'ghast-ranged',
            trains: ['Ranged', 'Prayer'],
            spends: arrowCoins,
            until: v => v.level('Ranged') >= 99 || v.level('Prayer') >= 99 || pouchGone(v),
            maxTicks: 20_000,
        },
        // The fallback for Crafting 99: the temple of Shades of Mort'ton pays more, and stands met by it. The account leaves
        // Morytania for part 6 here, so the island is about 190 ticks out of the way; it cannot wait for Slayer, whose
        // Amulet of power asks Crafting 70.
        {
            name: 'entrana-glass',
            plan: 'entrana-glass-ironman',
            spends: 100, // the buckets
            prep: [
                {
                    // the plan starts by taking everything off: not among the ghasts
                    name: 'leave-morytania',
                    task: travel,
                    params: { to: { x: 3093, z: 3243, level: 0 }, tolerance: 4, flee: true },
                    until: v => ironmanGlassDone(v) || (v.z < 6400 && v.x < 3380),
                    maxTicks: 1_500,
                },
                {
                    // bought at Catherby in part 2; only an account without them walks back there
                    name: 'entrana-buckets',
                    plan: 'entrana-buckets',
                    until: v => v.level('Crafting') >= 99 || bucketsOwned(v) >= LEAST_BUCKETS || onEntrana(v),
                    maxTicks: 3_000,
                },
            ],
            // ashore again: a resume on the island or the boat's deck at 99 runs the rest of the plan's way home
            until: ironmanGlassDone,
            maxTicks: 22_000, // measured 64.7 XP a tick, about 9,400 from Crafting 80
        },
    ],
});
