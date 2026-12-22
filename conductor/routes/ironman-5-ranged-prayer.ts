// Fresh Iron Man, part 5 (speedrun-route.md legs 29-36): a Magic shortbow, coins, food, the Dragon dagger, Nature
// Spirit, Crafting 99 on the temple of Mort'ton (Entrana glass is its fallback) and Ranged 99 on the ghasts (Prayer 89
// with them; the rest comes after Slayer, part 8). The yews of part 4 made
// most of the coins; knights make up the rest. maxTicks about 1.5-2x the measured or estimated figure.
import { bankHp, FOODS } from '@conductor/lib/food';
import { DRAGON_WEAPON, dragonWeapon, takeDragonWeapon } from '@conductor/lib/melee-weapon';
import type { PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { BUCKET_STOCK, bucketsOwned, MELEE_WEAPON, IRONMAN_HP, owned } from '@conductor/plans/lib/ironman';
import { ghastArrowsOwned } from '@conductor/plans/ghast-arrows';
import { IRONMAN_COINS } from '@conductor/plans/knight-coins';
import { ironmanGlassDone } from '@conductor/plans/entrana-glass-ironman';
import { MORTTON_COINS, MORTTON_DEAD_ENDS } from '@conductor/plans/mortton-temple';
import { diaryRead } from '@conductor/plans/serum-diary';
import bank from '@conductor/tasks/bank';
import { inEntranaBounds } from '@conductor/tasks/crafting';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import travel from '@conductor/tasks/travel';

const onEntrana = (v: PlanView) => inEntranaBounds(v.x, v.z);
const bankOf = (v: PlanView, item: string) => v.bank(item) ?? 0;
const haveWeapon = (v: PlanView) => dragonWeapon(v) !== undefined;
// `held` skips an unstrung bow, which shares the strung one's name.
const strungMagicBow = (v: PlanView) => v.held(/^magic shortbow$/i) > 0;

/** The sickle mould's 10 and room to spare, which the kit may be short of. */
const MOULD_COINS = 100;
const PATERDOMUS = ['quest:priestperil>=4', 'quest:priestperil>=5', 'quest:priestperil>=6', 'quest:priestperil>=8'];
const ALTAR = { x: 3415, z: 3488, level: 0 };
const natureBegun = (v: PlanView) => v.quest('druidspirit') !== 'none';
/**
 * Nature Spirit begun and no Druid pouch: read only where the quest's plan has ended, so a death took it after the
 * blessing. Nobody gives another, so there are no more ghasts; part 8 trains Ranged on dragons, after Slayer.
 */
const pouchGone = (v: PlanView) => natureBegun(v) && v.inv('Druid pouch') === 0 && v.bank('Druid pouch') === 0;
const sickleGot = (v: PlanView) => natureBegun(v) || owned(v, 'Silver sickle') + owned(v, 'Silver sickle(b)') > 0;
/** The bar, or the sickle made of it, in the pack: the quest's plan asks for one of the two there. */
const sickleKit = (v: PlanView) => v.inv('Silver bar') > 0 || v.inv('Silver sickle') > 0;
const prayerPoints = (v: PlanView) => v.state.prayers.prayerPoints;

export default defineRoute({
    name: 'ironman-5-ranged-prayer',
    legs: [
        {
            name: 'ranged-bow',
            plan: 'ranged-bow',
            // an unstrung Magic shortbow may be held already: fetch a Bow string so cut-and-string can finish it
            prep: [
                {
                    // Lost City ends in Zanaris: its ladder asks the Dramen staff worn, as the quest leaves it
                    name: 'leave-zanaris',
                    task: travel,
                    params: { to: { x: 3202, z: 3173, level: 0 }, tolerance: 3 },
                    until: v => v.z < 9000,
                    maxTicks: 500,
                },
                {
                    name: 'bow-string',
                    task: bank,
                    params: {
                        // a Camelot Teleport saves about 330 ticks of the walk from there
                        spells: true,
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
            // banked by the legs after this one, which keep no bow: a restart there makes no second one
            until: v => v.level('Ranged') >= 99 || strungMagicBow(v) || bankOf(v, 'Magic shortbow') > 0,
            maxTicks: 4_000, // est 1,500
        },
        {
            name: 'knight-coins',
            plan: 'knight-coins',
            // coins held and banked both count; the weapon's price held with the Dramen staff past Zanaris's sturdy door (z > 9000)
            // shows the sword buy has begun
            until: v =>
                bankOf(v, 'Coins') + v.inv('Coins') >= IRONMAN_COINS ||
                (v.z > 9_000 && v.inv('Coins') >= MELEE_WEAPON.price && v.held('Dramen staff') > 0) ||
                haveWeapon(v),
            maxTicks: 10_000, // met when the yews made their 183k; 11.5 coins a tick for what they left short
        },
        // Nature Spirit's sickle: a bought bar, so no mining or smelting. The quest's plan makes the sickle of it at Al
        // Kharid.
        {
            name: 'silver-bar',
            plan: 'silver-bar',
            until: v => sickleGot(v) || owned(v, 'Silver bar') > 0,
            maxTicks: 4_000, // the shelf's one bar is back in 1,000
        },
        {
            name: 'food-stock',
            plan: 'food-stock',
            // eaten from here on: the Dragon dagger, the Dusty key or Ranged 40 show the later legs began
            until: v => bankHp(v) >= IRONMAN_HP || haveWeapon(v) || v.level('Ranged') >= 40,
            maxTicks: 6_000, // about 30 ticks a fish caught, under 5 a fish only cooked
        },
        {
            name: 'buy-dragon-dagger',
            plan: 'buy-dragon-dagger',
            until: haveWeapon,
            maxTicks: 4_000, // est 1,500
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
        // fletch-arrows (part 4) made the Steel and ranged-prep leaves some of its Iron: Lowe's, on the way to the barrier, for
        // what they left short. Before Nature Spirit, whose prep banks the coins.
        {
            name: 'ghast-arrows',
            plan: 'ghast-arrows',
            // not once the quest has begun: the stock plan banks the pack, the quest's items with it
            until: v => natureBegun(v) || ghastArrowsOwned(v),
            // Lowe sold short: the hunt goes on with what there is
            enough: () => true,
            maxTicks: 3_000,
        },
        {
            name: 'nature-spirit',
            plan: 'nature-spirit',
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
                            ...takeDragonWeapon(),
                            { item: 'Adamant full helm', count: 1, upTo: true },
                            { item: 'Ghostspeak amulet', count: 1, upTo: true },
                            { item: 'Silver bar', count: 1, upTo: true },
                            // a rerun after the furnace and before the quest began
                            { item: 'Silver sickle', count: 1, upTo: true },
                            // 4 eaten (c5time5), and Drezel gives six pies: the temple needs the slots
                            { item: 'Swordfish', count: 6, upTo: true },
                        ],
                    },
                    until: v =>
                        natureBegun(v) ||
                        (v.inv('Coins') <= MORTTON_COINS &&
                            (v.inv('Coins') >= MORTTON_COINS - MOULD_COINS || bankOf(v, 'Coins') === 0) &&
                            v.held(DRAGON_WEAPON) > 0 &&
                            v.inv('Swordfish') > 0 &&
                            sickleKit(v)),
                    maxTicks: 3_000,
                },
                ...[DRAGON_WEAPON, /^Adamant full helm$/].map((item, i) => ({
                    name: i === 0 ? 'wear-weapon' : 'wear-helm',
                    task: items,
                    params: { equip: [item.source] },
                    until: (v: PlanView) => v.worn(item) > 0 || v.inv(item) === 0,
                    maxTicks: 100,
                })),
                // Bloom, cast with the blessed sickle, costs prayer points: a top-up at the temple on the way
                {
                    name: 'to-altar',
                    task: travel,
                    params: { to: { x: 3415, z: 3488, level: 0 }, tolerance: 2, met: PATERDOMUS },
                    until: v => natureBegun(v) || prayerPoints(v) >= 80 || v.within({ ...ALTAR, radius: 4 }),
                    maxTicks: 2_000,
                },
                {
                    name: 'pray',
                    task: interact,
                    params: { target: 'loc', name: '^Altar$', option: '^Pray-at$' },
                    until: v => natureBegun(v) || prayerPoints(v) >= 80,
                    maxTicks: 100,
                },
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
            until: v => v.level('Crafting') >= 99,
            // entrana-glass finishes Crafting then
            deadEnds: Object.keys(MORTTON_DEAD_ENDS),
            restartsOnDeath: 2,
            maxTicks: 16_000, // measured 7,771 from Crafting 82 and no Ashes
        },
        // Ranged 40 to 99 on the ghasts (8,690 ticks measured). If the Bone Yard cannot be used (it is in the Wilderness:
        // on the real server a player may attack), the written fallback for Prayer is plan `ghast-prayer`, which goes on
        // to Prayer 99 here with the Dragon sword (about 19,500 ticks against 17,150).
        {
            name: 'ghast-ranged',
            plan: 'ghast-ranged',
            until: v => v.level('Ranged') >= 99 || v.level('Prayer') >= 99 || pouchGone(v),
            maxTicks: 20_000,
        },
        // The fallback for Crafting 99: the temple of Shades of Mort'ton pays more, and stands met by it. The account leaves
        // Morytania for part 6 here, so the island is about 190 ticks out of the way; it cannot wait for Slayer, whose
        // Amulet of power asks Crafting 70.
        {
            name: 'entrana-glass',
            plan: 'entrana-glass-ironman',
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
                    until: v => v.level('Crafting') >= 99 || bucketsOwned(v) >= BUCKET_STOCK || onEntrana(v),
                    maxTicks: 3_000,
                },
            ],
            // ashore again: a resume on the island or the boat's deck at 99 runs the rest of the plan's way home
            until: ironmanGlassDone,
            maxTicks: 22_000, // measured 64.7 XP a tick, about 9,400 from Crafting 80
        },
    ],
});
