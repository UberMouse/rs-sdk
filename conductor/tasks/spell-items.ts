import { z } from 'zod/v4';
import { Spells } from '../../sdk/spells';
import { CAST_ITEM_WAIT_TICKS, castOnItem } from '../actions/cast-item';
import type { HeldRecipe } from '../actions/held-queue';
import { log } from '../core/op';
import { refuseSkillLevel } from '../lib/preflight';
import { patternParam } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';

interface SpellInfo {
    name: string;
    component: number;
    level: number;
    /** The script's `p_delay` after the cast. */
    delay: number;
}

/**
 * The item spells: the SDK's component id and the Magic level the server requires
 * (server/content/scripts/skill_magic/configs/magic_spells.dbrow `levelrequired`), and the delay its script
 * ends with (`p_delay` in skill_magic/scripts/spells/).
 */
const SPELLS: Record<(typeof SPELL_NAMES)[number], SpellInfo> = {
    superheat: { name: 'Superheat Item', component: Spells.SUPERHEAT, level: 43, delay: 1 },
    'low-alchemy': { name: 'Low Level Alchemy', component: Spells.LOW_ALCHEMY, level: 21, delay: 1 },
    'high-alchemy': { name: 'High Level Alchemy', component: Spells.HIGH_ALCHEMY, level: 55, delay: 3 },
    'enchant-1': { name: 'Lvl-1 Enchant', component: Spells.ENCHANT_LVL1, level: 7, delay: 1 },
    'enchant-2': { name: 'Lvl-2 Enchant', component: Spells.ENCHANT_LVL2, level: 27, delay: 1 },
    'enchant-3': { name: 'Lvl-3 Enchant', component: Spells.ENCHANT_LVL3, level: 49, delay: 1 },
    'enchant-4': { name: 'Lvl-4 Enchant', component: Spells.ENCHANT_LVL4, level: 57, delay: 1 },
    'enchant-5': { name: 'Lvl-5 Enchant', component: Spells.ENCHANT_LVL5, level: 68, delay: 1 },
};

/** Consecutive casts with no effect (no XP, no refusal) before the task fails. */
const CAST_FAIL_LIMIT = 3;
/** Nothing changes while a cast times out, so the watchdog must outlast the failures in a row. */
const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: CAST_FAIL_LIMIT,
    worstTicks: CAST_ITEM_WAIT_TICKS,
    what: 'casts',
});

const SPELL_NAMES = [
    'superheat',
    'low-alchemy',
    'high-alchemy',
    'enchant-1',
    'enchant-2',
    'enchant-3',
    'enchant-4',
    'enchant-5',
] as const;

const Params = z.object({
    spell: z
        .enum(SPELL_NAMES)
        .describe(
            `The spell to cast, with the base Magic level it needs: ${SPELL_NAMES.map(n => `${n} (${SPELLS[n].name}) ${SPELLS[n].level}`).join(', ')}.`,
        ),
    item: patternParam(
        'The inventory items to cast on, matched against their names, e.g. "^iron ore$". Coins are never a target, whatever it matches, and runes only with `runes`.',
    ),
    ids: z
        .array(z.number().int())
        .min(1)
        .optional()
        .describe(
            'Cast only on items of these obj ids as well as matching `item`, for names two items share (a strung and an unstrung bow are both "Yew longbow").',
        ),
    runes: z
        .boolean()
        .default(false)
        .describe(
            'Runes that `item` matches are targets too: for alchs on stacked Mind or Body runes. Never Nature or Fire runes.',
        ),
    count: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Stop after this many casts; omit to cast until no matching item is left.'),
});

type SpellParams = z.infer<typeof Params>;
interface SpellMemory {
    /** Casts that landed this run. */
    casts: number;
}
type Ctx = TaskContext<SpellParams, SpellMemory>;

/** Coins and runes are never a target, whatever the regex: alchemy would turn spare runes into coins. */
const PROTECTED = /^coins$| runes?$/i;
/** With `runes`: what the casts themselves take. */
const PROTECTED_STILL = /^coins$|^(nature|fire) runes?$/i;
const pattern = (ctx: Ctx) => new RegExp(ctx.params.item, 'i');
const isTarget = (ctx: Ctx, i: { name: string; id: number }) =>
    pattern(ctx).test(i.name) &&
    !(ctx.params.runes ? PROTECTED_STILL : PROTECTED).test(i.name) &&
    (ctx.params.ids?.includes(i.id) ?? true);
const itemsLeft = (ctx: Ctx) => ctx.state().inventory.filter(i => isTarget(ctx, i)).length;

const NATURE_RUNE_ID = 561;
/**
 * Ticks from a queued cast's send until the next send the server takes: it reads the cast a tick later, and
 * after `p_delay(n)` the first packets it takes are read n + 2 ticks on (lib/state-lag.ts). A cast sent sooner is
 * dropped with no message. Counted from the send, so the same however late states are.
 */
const holdTicks = (spell: SpellInfo) => spell.delay + 2;

/** `spell`, which takes a Nature rune and fire, on every held item of obj id `use`, for a phase's `carry`. */
const casting = (spell: SpellInfo, label: string, use: number): HeldRecipe => ({
    label: `${label} ${use}`,
    use,
    skill: 'Magic',
    level: spell.level,
    cast: { spell: spell.component, hold: holdTicks(spell), needs: [NATURE_RUNE_ID] },
});

/**
 * High Alchemy on every held item of these obj ids, for a phase's `carry`: cast on the walks, at no ticks of their
 * own. Needs Nature runes held, and fire runes or a worn Staff of fire.
 */
export const alching = (ids: readonly number[]): HeldRecipe[] =>
    ids.map(use => casting(SPELLS['high-alchemy'], 'alch', use));

const IRON_ORE_ID = 440;
/** Superheat Item on every held iron ore, for a phase's `carry`; the runes as `alching`. Never with 2 coal held (steel). */
export const heatingIron = (): HeldRecipe[] => [casting(SPELLS.superheat, 'superheat', IRON_ORE_ID)];

export default defineTask({
    name: 'spell-items',
    description:
        'Casts one spell on inventory items again and again, until the items or the count run out. ' +
        'It does not bank or fetch more, and stays where the bot stands. ' +
        'Fails when runes run out or the server refuses ("You need...").',
    rules: [
        'Needs the Magic level for the spell and its runes in the inventory (a worn Staff of fire stands in for fire runes); refuses when no inventory item matches `item`.',
        'Superheat Item on iron ore never fails and pays Smithing XP and Magic XP per cast; it needs 1 nature rune and 4 fire runes per cast.',
        'With 2+ coal held and Smithing 30+, superheating iron ore makes steel instead and uses up 2 coal per cast, so do not carry coal unless steel is wanted.',
    ],
    params: Params,
    memory: (): SpellMemory => ({ casts: 0 }),
    silent: [CAST_FAILS],
    // A cast closes an open message itself (OpHeldTHandler clearPendingAction): closing a level-up first cost 1 to 2 ticks.
    allow: ['dialog'],

    preflight(ctx) {
        const spell = SPELLS[ctx.params.spell];
        const s = ctx.state();
        const low = refuseSkillLevel(s, 'Magic', spell.level, spell.name);
        if (low) return low;
        if (itemsLeft(ctx) === 0) return `no inventory item matches /${ctx.params.item}/i`;
        return null;
    },

    steps: [
        {
            name: 'stop-count',
            when: ctx => ctx.params.count !== undefined && ctx.memory.casts >= ctx.params.count,
            run: ctx => ({ done: `cast ${SPELLS[ctx.params.spell].name} ${ctx.memory.casts} times` }),
        },
        {
            name: 'stop-none',
            when: ctx => itemsLeft(ctx) === 0,
            run: ctx => ({
                done: `no /${ctx.params.item}/i left after ${ctx.memory.casts} casts of ${SPELLS[ctx.params.spell].name}`,
            }),
        },
        {
            name: 'cast',
            when: () => true,
            *run(ctx) {
                const item = ctx.state().inventory.find(i => isTarget(ctx, i));
                if (!item) return { fail: 'no target item left (stop-none should have ended the run)' };
                const spell = SPELLS[ctx.params.spell];
                const cast = yield* castOnItem(ctx, item, spell.component, spell.name, spell.delay);
                if (cast.ok) {
                    CAST_FAILS.clear(ctx);
                    ctx.memory.casts++;
                    return;
                }
                yield* log(`cast failed: ${cast.message}`);
                // A server refusal repeats until something changes, so it ends the run at once.
                if (cast.reason === 'no-runes' || cast.reason === 'level' || cast.reason === 'refused')
                    return { fail: cast.message };
                return CAST_FAILS.miss(ctx, cast.message);
            },
        },
    ],
});
