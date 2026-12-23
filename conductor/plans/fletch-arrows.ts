// Fletching 1 -> 70 on arrows, the fresh Iron Man route's way to the yews: arrowheads bought at Hickton's in Catherby,
// 600 Steel (the arrows the Mort Myre ghasts take later, instead of buying them at Lowe's) and Mithril for the XP left
// over, then plain logs from the trees north of Catherby into Arrow shafts, Feathers on them and the tips on those.
// 70 takes about 760 arrows from 51 logs. The first logs are cut a few at a time: a level gained while cutting stops the
// knife, one gained on a Feather or a tip costs nothing.
// Other players buy from the same shelves: what Steel and Mithril are short of is made up in
// willow longbows (146 XP a tick, Iron arrows 140 and more Feathers), with Iron tips only to the level those start at.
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
const IRON_TIPS = 'Iron arrowtips';
const SHAFT = 'Arrow shaft';
const HEADLESS = 'Headless arrow';
const FEATHER = 'Feather';
const LOGS = 'Logs';

/** XP a finished arrow still gives, by how far its parts have got (skill_fletching's dbrows, at 25x). */
const TIP_XP = { [STEEL_TIPS]: 125, [MITHRIL_TIPS]: 187.5, [IRON_TIPS]: 62.5 };
type Tips = keyof typeof TIP_XP;
const TIPS = Object.keys(TIP_XP) as Tips[];
/**
 * Hickton has been paid: some of his tips, or arrows made of them, are in the pack or the bank. Iron arrows say so only
 * before the first Ranged level: Lowe sells them to ranged-prep.
 */
export const tipsBought = (v: PlanView) =>
    [...TIPS, STEEL_ARROW, MITHRIL_ARROW].some(item => owned(v, item) > 0) ||
    (v.level('Ranged') === 1 && owned(v, IRON_ARROW) > 0);
/** What makes up the XP left over, by how often the counter was visited: other players empty its shelves too. */
const FILLERS = [MITHRIL_TIPS, MITHRIL_TIPS, IRON_TIPS] as const;
const TIP_VISITS = FILLERS.length;
const TIP_LEVEL: Record<Tips, number> = { [STEEL_TIPS]: 30, [MITHRIL_TIPS]: 45, [IRON_TIPS]: 15 };
const TIP_BASE: Record<Tips, number> = { [STEEL_TIPS]: 6, [MITHRIL_TIPS]: 16, [IRON_TIPS]: 2 };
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
    ...TIPS,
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

/**
 * No coin in the pack nor the bank, as a run started again after the shops may find it: a shop turns that bot away, so
 * what it holds is all there is to fletch.
 */
const broke = (v: PlanView) => v.inv('Coins') === 0 && v.bank('Coins') === 0;

/** The arrows still to tip to reach the target, and what is short of them. */
export function arrows(v: PlanView) {
    const headless = v.inv(HEADLESS);
    const shafts = v.inv(SHAFT);
    const feathers = v.inv(FEATHER);
    const visits = broke(v) ? TIP_VISITS : v.runs('buy-tips');
    const steelToMake = Math.max(0, STEEL_ARROWS - owned(v, STEEL_ARROW));
    // a later visit does not ask for Steel again: what the shop was short of is made up in the next metal
    const steel = visits === 0 ? steelToMake : Math.min(steelToMake, v.inv(STEEL_TIPS));
    const filler = FILLERS[visits];
    // the tips to use, in this order: the Steel, what is held of the others, then the visit's metal without end
    const plan: [Tips, number][] = [
        [STEEL_TIPS, steel],
        ...TIPS.filter(t => t !== STEEL_TIPS && t !== filler).map((t): [Tips, number] => [t, v.inv(t)]),
        ...(filler ? [[filler, Infinity] as [Tips, number]] : []),
    ];
    // the Guild visited twice and still short, or no coins for it: only the Feathers held, or banked, can be used
    const most = broke(v) || v.runs('buy-feathers') >= 2 ? headless + feathers + (v.bank(FEATHER) ?? 0) : Infinity;
    let xp = Math.max(0, xpForLevel(TARGET) - xpOf(v, 'Fletching'));
    let count = 0;
    const short: Partial<Record<Tips, number>> = {};
    for (const [tips, have] of plan) {
        let left = Math.min(have, most - count);
        let used = 0;
        // Iron only as far as the willows' level
        const beyond = tips === IRON_TIPS ? xpForLevel(TARGET) - xpForLevel(WILLOW_LEVEL) : 0;
        while (left > 0 && xp > beyond) {
            // the XP the parts still give changes at the headless and the shafts held
            const [parts, end] =
                count < headless
                    ? [0, headless]
                    : count < headless + shafts
                      ? [HEADLESS_XP, headless + shafts]
                      : [HEADLESS_XP + SHAFT_XP, Infinity];
            const take = Math.min(left, end - count, Math.ceil((xp - beyond) / (parts + TIP_XP[tips])));
            count += take;
            used += take;
            left -= take;
            xp -= take * (parts + TIP_XP[tips]);
        }
        const lacking = used - v.inv(tips);
        if (lacking > 0) short[tips] = lacking;
    }
    return {
        count,
        logs: Math.max(0, Math.ceil(Math.max(0, count - headless - shafts) / SHAFTS_PER_LOG) - v.inv(LOGS)),
        feathers: Math.max(0, count - headless - feathers),
        short,
        tips: Object.values(short).reduce((a, b) => a + b, 0),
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
    return Math.ceil(
        1.1 * (shopCost(2, feathers) + TIPS.reduce((sum, t) => sum + shopCost(TIP_BASE[t], a.short[t] ?? 0), 0) + bow),
    );
};
/** Little room, and something in it the run has no use for: the shops and the grove need the slots. */
const cluttered = (v: PlanView) => v.free < 6 && v.state.inventory.some(i => !KEEP.includes(i.name));
const bankShort = (v: PlanView) =>
    v.bank('Coins') === undefined ||
    cluttered(v) ||
    (v.inv('Coins') < coinsWanted(v) && v.bank('Coins')! > 0) ||
    (arrows(v).feathers > 0 && (v.bank(FEATHER) ?? 0) > 0);
const canHead = (v: PlanView) => v.inv(FEATHER) > 0 && v.inv(SHAFT) > 0;
const canTip = (v: PlanView, tips: Tips) =>
    v.inv(HEADLESS) > 0 && v.inv(tips) > 0 && v.level('fletching') >= TIP_LEVEL[tips];
/** Every part is made and the level is under the tips held: more shafts give it. */
const underTips = (v: PlanView) =>
    arrows(v).count > 0 && v.inv(HEADLESS) >= arrows(v).count && !TIPS.some(t => canTip(v, t));
/** No arrows to be had and too low for willows, or for the tips: the shafts alone make up the levels. */
const shaftsOnly = (v: PlanView) => (stalled(v) && v.level('fletching') < WILLOW_LEVEL) || underTips(v);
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
        phase(shop, v => ({ npc: 'Hickton', at: HICKTON, buy: starter(v).map(sometimes) }), {
            name: 'buy-starter',
            // after the tips, which the coins are for first
            when: v =>
                below(v) &&
                !broke(v) &&
                (arrows(v).tips === 0 || v.runs('buy-tips') >= TIP_VISITS) &&
                v.runs('buy-starter') === 0 &&
                starter(v).length > 0,
            // asked once; ranged-prep buys what is not there. One failure allowed would end the plan with it.
            ...F(2),
        }),
        phase(shop, v => ({ npc: 'Roachey', at: GUILD, buy: buyEntries(FEATHER, arrows(v).feathers).map(sometimes) }), {
            name: 'buy-feathers',
            when: v => below(v) && arrows(v).feathers > 0 && v.runs('buy-feathers') < 2,
            // 'continue' would pass over it, and a bot with its tips and shafts has nothing else to do at an empty shelf
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(
            shop,
            v => {
                const a = arrows(v);
                const wares = TIPS.flatMap(t => buyEntries(t, a.short[t] ?? 0));
                return { npc: 'Hickton', at: HICKTON, buy: wares.map(sometimes), patience: 0 };
            },
            {
                // an empty row is not waited for: the next metal is on the same counter
                name: 'buy-tips',
                when: v => below(v) && arrows(v).tips > 0 && v.runs('buy-tips') < TIP_VISITS,
                obtains: TIPS,
                // each visit may find its row empty: that is no reason to end the leg
                ...F(TIP_VISITS + 1),
            },
        ),
        // instant uses first: the levels they give are levels the knife does not stop for
        phase(fletching, { product: 'headless arrow' }, { name: 'headless', when: v => below(v) && canHead(v) }),
        ...(['steel', 'mithril', 'iron'] as const).map((metal, i) =>
            phase(
                fletching,
                { product: `${metal} arrow` },
                { name: metal, when: v => below(v) && canTip(v, TIPS[i]!) },
            ),
        ),
        phase(
            fletching,
            { product: 'arrow shaft', batch: 10 },
            {
                name: 'cut-shafts',
                // with nothing left to tip, the log in the pack is the willows' (tick3)
                when: v => below(v) && v.inv(LOGS) > 0 && loaded(v) && (!stalled(v) || shaftsOnly(v)),
            },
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
