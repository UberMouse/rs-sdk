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

/** crafting_jewelry and its amulet column (server/content/pack/interface.pack): each gem has its slot there. */
const JEWELRY_INTERFACE = 4161;
const AMULETS_COMPONENT = 4245;
/** Slot in the column and Crafting level (skill_crafting/configs/jewellery/jewellery.struct). */
const GEMS = {
    Sapphire: { slot: 1, level: 24 },
    Emerald: { slot: 2, level: 31 },
    Ruby: { slot: 3, level: 50 },
    Diamond: { slot: 4, level: 70 },
} as const;
const GEM_NAMES = ['Sapphire', 'Emerald', 'Ruby', 'Diamond'] as const;
const MOULD = 'Amulet mould';
const BAR = 'Gold bar';
/** The interface opens within a walk to the furnace; the craft is the click's tick and a `p_delay(2)`. */
const CRAFT_TICKS = 10;
const FAILS = failStreak({ name: 'amuletFails', limit: 3, worstTicks: 60, what: 'tries' });

const interfaceOpen = (s: BotWorldState) => s.interface.isOpen && s.interface.interfaceId === JEWELRY_INTERFACE;
const bars = (s: BotWorldState) => countItems(s, exactName(BAR));

export default defineTask({
    name: 'gem-amulet',
    description:
        'Makes one unstrung gem amulet at the furnace in reach: the Gold bar on the furnace, then the amulet of the gem in ' +
        'the jewellery interface. Stringing it (the `items` task, a Ball of wool) and the enchant (`spell-items`) are apart.',
    rules: [
        `Needs a ${BAR}, the cut gem, an ${MOULD} and a furnace in reach; walk there first.`,
        `Crafting levels: ${GEM_NAMES.map(g => `${g} ${GEMS[g].level}`).join(', ')}.`,
    ],
    params: z.object({ gem: z.enum(GEM_NAMES).describe('The cut gem set in the amulet.') }),
    memory: () => ({}),
    silent: [FAILS],
    // The jewellery interface it opens itself.
    allow: ['interface'],

    preflight(ctx) {
        const s = ctx.state();
        const { gem } = ctx.params;
        const low = refuseSkillLevel(s, 'Crafting', GEMS[gem].level, `${gem} amulet`);
        if (low) return low;
        const missing = [BAR, MOULD, gem].find(i => !carried(s, i));
        return missing ? `no ${missing} in the inventory` : null;
    },

    steps: [
        {
            name: 'craft',
            when: () => true,
            *run(ctx) {
                const { gem } = ctx.params;
                const s = ctx.state();
                const furnace = s.nearbyLocs.find(l => /^furnace$/i.test(l.name) && l.reachable !== false);
                const bar = s.inventory.find(i => exactName(BAR).test(i.name));
                if (!furnace) return { fail: 'no furnace in reach' };
                if (!bar) return { fail: `no ${BAR} left` };
                if (!interfaceOpen(s)) {
                    const used = yield* useItemOnLoc(ctx, bar, furnace);
                    if (!used.ok) return FAILS.miss(ctx, used.message);
                }
                const w = yield* wait('jewellery interface', interfaceOpen, CRAFT_TICKS);
                if (w.kind !== 'met') return FAILS.miss(ctx, 'the jewellery interface did not open');
                const cursor = messageCursor(w.state);
                const had = bars(w.state);
                const sent = yield* send({
                    type: 'clickComponentWithOption',
                    componentId: AMULETS_COMPONENT,
                    optionIndex: 1,
                    slot: GEMS[gem].slot,
                    reason: `make a ${gem} amulet`,
                });
                if (!sent.success) return FAILS.miss(ctx, sent.message);
                const made = yield* wait(
                    `${gem} amulet`,
                    st => bars(st) < had || !!messageSince(st, cursor, /need/i),
                    CRAFT_TICKS,
                );
                if (bars(made.state) < had) return { done: `made a ${gem} amulet` };
                yield* log(`no ${gem} amulet: ${messageSince(made.state, cursor, /need/i) ?? 'no answer'}`);
                return FAILS.miss(ctx, `no ${gem} amulet made`);
            },
        },
    ],
});
