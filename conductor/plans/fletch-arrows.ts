// Fletching 1 -> 70 on arrows, the fresh Iron Man route's way to the yews: arrowheads bought at Hickton's in Catherby,
// 600 Steel (the arrows the Mort Myre ghasts take later, instead of buying them at Lowe's) and Mithril for the XP left
// over, then plain logs from the trees north of Catherby into Arrow shafts, Feathers on them and the tips on those.
// 70 takes about 760 arrows from 51 logs. The first logs are cut a few at a time: a level gained while cutting stops the
// knife, one gained on a Feather or a tip costs nothing.
// Coins: about 19,000 for the tips and 5,000 for some 600 Feathers past the 146 the chickens leave; with less, the shops
// sell what the coins reach and willow longbows (plans/fletch-99.ts) make up the rest, as they do when a shop is short.
// Feathers missing from the bank are bought at the Fishing Guild (Fishing 68).
// Hickton also sells ranged-prep's Shortbow and Iron arrows, bought last with what the tips leave of the coins.
// The counts are worked out from the XP still to go and what the pack holds, so a restart carries on.
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { AXE, tiers } from '@conductor/lib/intents';
import { definePlan, phase, type Phase, type PlanView } from '@conductor/lib/plan';
import { xpForLevel } from '@conductor/lib/xp';
import { fletchTo } from '@conductor/plans/fletch-99';
import { buyEntries, owned, xpOf } from '@conductor/plans/lib/ironman';
import { F, upTo } from '@conductor/plans/lib/phases';
import { STARTER_ARROWS } from '@conductor/plans/ranged-prep';
import bank from '@conductor/tasks/bank';
import fletching from '@conductor/tasks/fletching';
import shop from '@conductor/tasks/shop';
import woodcutting from '@conductor/tasks/woodcutting';
import { IRON_ARROW, MITHRIL_ARROW, STEEL_ARROW, STARTER_BOW } from '@conductor/plans/lib/named';

export const TARGET = 70;
/** Steel arrows to make: what plans/ghast-prayer.ts takes. */
export const STEEL_ARROWS = 600;
const STEEL_TIPS = 'Steel arrowtips';
const MITHRIL_TIPS = 'Mithril arrowtips';
/** Hickton has been paid: some of his tips, or arrows made of them, are in the pack or the bank. */
export const tipsBought = (v: PlanView) =>
    [STEEL_TIPS, MITHRIL_TIPS, STEEL_ARROW, MITHRIL_ARROW].some(item => owned(v, item) > 0);
const SHAFT = 'Arrow shaft';
const HEADLESS = 'Headless arrow';
const FEATHER = 'Feather';
const LOGS = 'Logs';

/** XP a finished arrow still gives, by how far its parts have got (skill_fletching's dbrows, at 25x). */
const TIP_XP = { steel: 125, mithril: 187.5 };
const HEADLESS_XP = 25;
const SHAFT_XP = 12.5;
const SHAFTS_PER_LOG = 15;

const HICKTON = { x: 2822, z: 3442 };
/** Roachey's Fishing Guild shop. */
const GUILD = { x: 2596, z: 3400 };
/** The densest plain trees near Hickton's, north of Catherby. */
const TREES = { x: 2800, z: 3465, radius: 14, level: 0 };
/** Below this level the logs are cut a few at a time, so that most levels come from the Feathers and tips. */
const SMALL_LOADS_BELOW = 45;
const SMALL_LOAD = 4;
/** fletch-99's willow longbows start here. */
const WILLOW_LEVEL = 40;
const KEEP = [
    'Knife',
    ...tiers(AXE),
    'Coins',
    FEATHER,
    LOGS,
    SHAFT,
    HEADLESS,
    STEEL_TIPS,
    MITHRIL_TIPS,
    STEEL_ARROW,
    MITHRIL_ARROW,
    STARTER_BOW,
    IRON_ARROW,
    // Camelot from the Fishing Guild to Hickton's
    ...TELEPORT_KIT,
];

/** What `count` of an item costs from a shop's full stock: each one sold adds 1% of the base price, to six times it. */
export const shopCost = (base: number, count: number) => {
    let coins = 0;
    for (let n = 0; n < count; n++) coins += Math.floor((base * (1000 + Math.min(5000, 10 * n))) / 1000);
    return coins;
};

/** The arrows still to tip to reach the target, and what is short of them. */
export function arrows(v: PlanView) {
    const headless = v.inv(HEADLESS);
    const shafts = v.inv(SHAFT);
    const feathers = v.inv(FEATHER);
    const steelTips = v.inv(STEEL_TIPS);
    const mithrilTips = v.inv(MITHRIL_TIPS);
    const steelToMake = Math.max(0, STEEL_ARROWS - owned(v, STEEL_ARROW));
    // a second visit does not ask for Steel again: what the shop was short of is made up in Mithril
    const steel = v.runs('buy-tips') === 0 ? steelToMake : Math.min(steelToMake, steelTips);
    let xp = Math.max(0, xpForLevel(TARGET) - xpOf(v, 'Fletching'));
    let count = 0;
    // the XP a tip gives changes at `steel`, the XP its parts still give at the headless and shafts held
    for (const end of [steel, headless, headless + shafts, Infinity].sort((a, b) => a - b)) {
        if (end <= count || xp <= 0) continue;
        const parts = count < headless ? 0 : count < headless + shafts ? HEADLESS_XP : HEADLESS_XP + SHAFT_XP;
        const each = parts + (count < steel ? TIP_XP.steel : TIP_XP.mithril);
        const take = Math.min(end - count, Math.ceil(xp / each));
        count += take;
        xp -= take * each;
    }
    // shops visited twice and still short: only what is held can be made
    if (v.runs('buy-tips') >= 2) count = Math.min(count, steelTips + mithrilTips);
    if (v.runs('buy-feathers') >= 2) count = Math.min(count, headless + feathers);
    const steelShort = Math.max(0, Math.min(count, steel) - steelTips);
    const mithrilShort = Math.max(0, count - steel - mithrilTips);
    return {
        count,
        logs: Math.max(0, Math.ceil(Math.max(0, count - headless - shafts) / SHAFTS_PER_LOG) - v.inv(LOGS)),
        feathers: Math.max(0, count - headless - feathers),
        steelTips: steelShort,
        mithrilTips: mithrilShort,
        tips: steelShort + mithrilShort,
    };
}

/** What ranged-prep is short of; none once Ranged is past it. */
const starter = (v: PlanView) =>
    v.level('Ranged') >= 40
        ? []
        : [
              ...(owned(v, STARTER_BOW) === 0 ? [{ item: STARTER_BOW, count: 1 }] : []),
              ...(owned(v, IRON_ARROW) < STARTER_ARROWS
                  ? [{ item: IRON_ARROW, count: STARTER_ARROWS - owned(v, IRON_ARROW) }]
                  : []),
          ];
const STARTER_COST = 50 + shopCost(3, STARTER_ARROWS);

const below = (v: PlanView) => v.level('fletching') < TARGET;
/** Arrows can give no more (a shop short, or no coins): willows make up the rest. */
const stalled = (v: PlanView) => below(v) && arrows(v).count === 0;
/** The coins the Feathers and tips still to buy should cost, with a tenth over for a shelf already part sold. */
const coinsWanted = (v: PlanView) => {
    const a = arrows(v);
    const feathers = Math.max(0, a.feathers - (v.bank(FEATHER) ?? 0));
    const bow = v.runs('buy-starter') === 0 && starter(v).length > 0 ? STARTER_COST : 0;
    return Math.ceil(1.1 * (shopCost(2, feathers) + shopCost(6, a.steelTips) + shopCost(16, a.mithrilTips) + bow));
};
/** Little room, and something in it the run has no use for: the shops and the grove need the slots. */
const cluttered = (v: PlanView) => v.free < 6 && v.state.inventory.some(i => !KEEP.includes(i.name));
const bankShort = (v: PlanView) =>
    v.bank('Coins') === undefined ||
    cluttered(v) ||
    (v.inv('Coins') < coinsWanted(v) && v.bank('Coins')! > 0) ||
    (arrows(v).feathers > 0 && (v.bank(FEATHER) ?? 0) > 0);
const canHead = (v: PlanView) => v.inv(FEATHER) > 0 && v.inv(SHAFT) > 0;
const canTip = (v: PlanView, tips: string) => v.inv(HEADLESS) > 0 && v.inv(tips) > 0;
/** No arrows to be had and too low for willows: the shafts alone make up the levels. */
const shaftsOnly = (v: PlanView) => stalled(v) && v.level('fletching') < WILLOW_LEVEL;
/** Logs enough to stop chopping and cut them. */
const loaded = (v: PlanView) =>
    v.full ||
    (!shaftsOnly(v) && arrows(v).logs === 0) ||
    (v.level('fletching') < SMALL_LOADS_BELOW && v.inv(LOGS) >= SMALL_LOAD);

/** Willow longbows for what arrows did not give: fletch-99's phases. */
const willows: Phase[] = fletchTo(TARGET, 'fletch-arrows-willows').phases.map(p => ({
    ...p,
    when: (v: PlanView) => stalled(v) && (p.when?.(v) ?? true),
}));

export default definePlan({
    name: 'fletch-arrows',
    description: `Fletching to ${TARGET} on arrows: Seers logs, Hickton's Steel and Mithril arrowtips, ${STEEL_ARROWS} Steel arrows banked for later`,
    until: v => !below(v),
    kit: [{ item: AXE }, { item: 'Knife' }],
    progress: v =>
        [xpOf(v, 'Fletching'), v.inv('Coins'), v.inv(LOGS), v.inv(SHAFT), v.inv(HEADLESS), arrows(v).tips].join('|'),
    phases: [
        phase(
            bank,
            v => ({
                depositAllExcept: KEEP,
                withdraw: [
                    upTo('Coins', 2_000_000),
                    ...(arrows(v).feathers > 0 ? [upTo(FEATHER, v.inv(FEATHER) + arrows(v).feathers)] : []),
                ],
            }),
            {
                name: 'draw-stock',
                keeps: KEEP,
                optionalItems: ['Coins', FEATHER],
                when: v => below(v) && !stalled(v) && bankShort(v),
            },
        ),
        phase(shop, v => ({ npc: 'Roachey', at: GUILD, buy: buyEntries(FEATHER, arrows(v).feathers).map(sometimes) }), {
            name: 'buy-feathers',
            when: v => below(v) && arrows(v).feathers > 0 && v.runs('buy-feathers') < 2,
            ...F(3),
        }),
        phase(
            shop,
            v => {
                const a = arrows(v);
                const wares = [...buyEntries(STEEL_TIPS, a.steelTips), ...buyEntries(MITHRIL_TIPS, a.mithrilTips)];
                return { npc: 'Hickton', at: HICKTON, buy: wares.map(sometimes) };
            },
            {
                name: 'buy-tips',
                when: v => below(v) && arrows(v).tips > 0 && v.runs('buy-tips') < 2,
                obtains: [STEEL_TIPS, MITHRIL_TIPS],
                ...F(3),
            },
        ),
        phase(shop, v => ({ npc: 'Hickton', at: HICKTON, buy: starter(v).map(sometimes) }), {
            name: 'buy-starter',
            // after the tips, which the coins are for first
            when: v =>
                below(v) &&
                (arrows(v).tips === 0 || v.runs('buy-tips') >= 2) &&
                v.runs('buy-starter') === 0 &&
                starter(v).length > 0,
            ...F(1),
        }),
        // instant uses first: the levels they give are levels the knife does not stop for
        phase(fletching, { product: 'headless arrow' }, { name: 'headless', when: v => below(v) && canHead(v) }),
        phase(
            fletching,
            { product: 'steel arrow' },
            { name: 'steel', when: v => below(v) && canTip(v, STEEL_TIPS) && v.level('fletching') >= 30 },
        ),
        phase(
            fletching,
            { product: 'mithril arrow' },
            { name: 'mithril', when: v => below(v) && canTip(v, MITHRIL_TIPS) && v.level('fletching') >= 45 },
        ),
        phase(
            fletching,
            { product: 'arrow shaft', batch: 10 },
            { name: 'cut-shafts', when: v => below(v) && v.inv(LOGS) > 0 && loaded(v) },
        ),
        phase(
            woodcutting,
            { tree: 'tree', onFull: 'stop', area: TREES },
            {
                name: 'chop-logs',
                when: v => below(v) && (arrows(v).logs > 0 || shaftsOnly(v)) && !v.full,
                until: loaded,
                obtains: [LOGS],
                leftOut: [
                    { site: 'tree:kandarin:76', reason: 'the rest of the wood: the trees here are enough' },
                    { site: 'tree:catherby:0', reason: 'one tree at the edge of the next wood' },
                ],
            },
        ),
        ...willows,
    ],
});

/** A buy that goes on with whatever the shelf and the coins give. */
function sometimes(entry: { item: string; count: number }) {
    return { ...entry, minCount: 1 };
}
