import { z } from 'zod/v4';
import { useItemOnLoc } from '../actions/use';
import { messageCursor, messageSince } from '../actions/messages';
import { log, send, wait } from '../core/op';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask } from '../lib/task';
import { carried } from '../lib/items';
import type { BotWorldState } from '../../sdk/types';
import { countItems, exactName } from '../lib/util';

/** crafting_jewelry (server/content/pack/interface.pack): a column a product, each gem's slot in it, the mould that shows it. */
const JEWELRY_INTERFACE = 4161;
const GEM_NAMES = ['Sapphire', 'Emerald', 'Ruby', 'Diamond'] as const;
/** The Crafting levels in the gems' order (skill_crafting/configs/jewellery/jewellery.struct). */
const PRODUCTS = {
    amulet: { component: 4245, mould: 'Amulet mould', levels: [24, 31, 50, 70] },
    necklace: { component: 4239, mould: 'Necklace mould', levels: [20, 29, 40, 56] },
    ring: { component: 4233, mould: 'Ring mould', levels: [20, 27, 34, 43] },
} as const;
const PRODUCT_NAMES = ['amulet', 'necklace', 'ring'] as const;
/** What the bar on the furnace may be: with a perfect one held the server makes the piece of it, whichever was used (jewellery.rs2). */
const BARS = { gold: 'Gold bar', perfect: "'perfect' gold bar" } as const;
const BAR_NAMES = ['gold', 'perfect'] as const;
/** The interface opens within a walk to the furnace; the craft is the click's tick and a `p_delay(2)`. */
const CRAFT_TICKS = 10;
const FAILS = failStreak({ name: 'amuletFails', limit: 3, worstTicks: 60, what: 'tries' });

const interfaceOpen = (s: BotWorldState) => s.interface.isOpen && s.interface.interfaceId === JEWELRY_INTERFACE;
const barsOf = (s: BotWorldState, bar: string) => countItems(s, exactName(bar));

export default defineTask({
    name: 'gem-amulet',
    description:
        'Makes one piece of gem jewellery, an unstrung amulet unless `product` says else, at the furnace in reach: the bar on the furnace, then the piece with the gem in ' +
        'the jewellery interface. Stringing it (the `items` task, a Ball of wool) and the enchant (`spell-items`) are apart.',
    rules: [
        "Needs the bar, the cut gem, the product's mould and a furnace in reach; walk there first.",
        `Crafting levels for ${GEM_NAMES.join(', ')}: ${PRODUCT_NAMES.map(p => `${p} ${PRODUCTS[p].levels.join(', ')}`).join('; ')}.`,
    ],
    params: z.object({
        gem: z.enum(GEM_NAMES).describe('The cut gem set in it.'),
        product: z.enum(PRODUCT_NAMES).default('amulet').describe('What to make.'),
        bar: z
            .enum(BAR_NAMES)
            .default('gold')
            .describe("The bar it is made of: a Gold bar, or the 'perfect' gold bar of the Family Crest."),
    }),
    memory: () => ({}),
    silent: [FAILS],
    // The jewellery interface it opens itself.
    allow: ['interface'],

    preflight(ctx) {
        const s = ctx.state();
        const { gem, product, bar } = ctx.params;
        const { levels, mould } = PRODUCTS[product];
        const low = refuseSkillLevel(s, 'Crafting', levels[GEM_NAMES.indexOf(gem)]!, `${gem} ${product}`);
        if (low) return low;
        const missing = [BARS[bar], mould, gem].find(i => !carried(s, i));
        return missing ? `no ${missing} in the inventory` : null;
    },

    steps: [
        {
            name: 'craft',
            when: () => true,
            *run(ctx) {
                const { gem, product } = ctx.params;
                const barName = BARS[ctx.params.bar];
                const s = ctx.state();
                const furnace = s.nearbyLocs.find(l => /^furnace$/i.test(l.name) && l.reachable !== false);
                const bar = s.inventory.find(i => exactName(barName).test(i.name));
                if (!furnace) return { fail: 'no furnace in reach' };
                if (!bar) return { fail: `no ${barName} left` };
                if (!interfaceOpen(s)) {
                    const used = yield* useItemOnLoc(ctx, bar, furnace);
                    if (!used.ok) return FAILS.miss(ctx, used.message);
                }
                const w = yield* wait('jewellery interface', interfaceOpen, CRAFT_TICKS);
                if (w.kind !== 'met') return FAILS.miss(ctx, 'the jewellery interface did not open');
                const cursor = messageCursor(w.state);
                const had = barsOf(w.state, barName);
                const sent = yield* send({
                    type: 'clickComponentWithOption',
                    componentId: PRODUCTS[product].component,
                    optionIndex: 1,
                    slot: GEM_NAMES.indexOf(gem) + 1,
                    reason: `make a ${gem} ${product}`,
                });
                if (!sent.success) return FAILS.miss(ctx, sent.message);
                const made = yield* wait(
                    `${gem} ${product}`,
                    st => barsOf(st, barName) < had || !!messageSince(st, cursor, /need/i),
                    CRAFT_TICKS,
                );
                if (barsOf(made.state, barName) < had) return { done: `made a ${gem} ${product}` };
                yield* log(`no ${gem} ${product}: ${messageSince(made.state, cursor, /need/i) ?? 'no answer'}`);
                return FAILS.miss(ctx, `no ${gem} ${product} made`);
            },
        },
    ],
});
