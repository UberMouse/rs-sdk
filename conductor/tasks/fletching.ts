import { z } from 'zod/v4';
import { FLETCH_CLOSE_TICKS, FLETCH_MAKE_TICKS, FLETCH_MENU_TICKS, fletch } from '../actions/fletch';
import { HELD_PER_ROUND, HeldQueue, type HeldRecipe, workQueue } from '../actions/held-queue';
import { USE_WAIT_TICKS, useItemOnItem } from '../actions/use';
import { log, wait } from '../core/op';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, exactName, TICK_MS } from '../lib/util';

const NORMAL_LOGS = 'logs';
const SHAFT_LEVEL = 1;
/**
 * Fletching levels per log type, from server/content/scripts/skill_fletching/configs/cut_logs/cut_logs.dbrow.
 * Only normal logs also make arrow shafts (level 1).
 */
const BOW_LEVELS: Record<string, { shortBow: number; longBow: number }> = {
    [NORMAL_LOGS]: { shortBow: 5, longBow: 10 },
    'oak logs': { shortBow: 20, longBow: 25 },
    'willow logs': { shortBow: 35, longBow: 40 },
    'maple logs': { shortBow: 50, longBow: 55 },
    'yew logs': { shortBow: 65, longBow: 70 },
    'magic logs': { shortBow: 80, longBow: 85 },
};

/**
 * Item ids of the unstrung bows (`unstrung_*` in server/content/pack/obj.pack). A strung bow has the
 * same name as its unstrung one ("Willow longbow" both), so the task tells them apart by id.
 */
const UNSTRUNG_IDS: Record<string, { shortBow: number; longBow: number }> = {
    [NORMAL_LOGS]: { shortBow: 50, longBow: 48 },
    'oak logs': { shortBow: 54, longBow: 56 },
    'willow logs': { shortBow: 60, longBow: 58 },
    'maple logs': { shortBow: 64, longBow: 62 },
    'yew logs': { shortBow: 68, longBow: 66 },
    'magic logs': { shortBow: 72, longBow: 70 },
};

const KNIFE = /^knife$/i;
const BOW_STRING = /^bow string$/i;
const FEATHERS = /^feathers?$/i;
const SHAFTS = /^arrow shafts?$/i;
const HEADLESS = /^headless arrows?$/i;
/** Fletching level per arrow metal, from skill_fletching/configs/arrows/arrows.dbrow (the tips are smithed: smithing task, product arrowtips). */
const ARROW_LEVELS = { bronze: 1, iron: 15, steel: 30, mithril: 45, adamant: 60, rune: 75 } as const;
type ArrowMetal = keyof typeof ARROW_LEVELS;
const ARROW_PRODUCT = new RegExp(`^(${Object.keys(ARROW_LEVELS).join('|')}) arrows?$`);
/** An arrow made without a knife or logs: shafts and feathers make Headless arrows, tips on those make an arrow. */
type Assembly = { kind: 'headless' } | { kind: 'arrow'; metal: ArrowMetal };
const FLETCH_FAIL_LIMIT = 3;
/** How long the feathers get to take the shafts out of the inventory; the same 5s the make menu gets (FLETCH_MENU_TICKS). */
const FEATHER_WAIT_MS = 5000;
const FEATHER_WAIT_TICKS = Math.ceil(FEATHER_WAIT_MS / TICK_MS);
/** Stringing has no delay (bows.rs2): the inventory changes within a tick or two, so 5s is only a ceiling. */
const STRING_WAIT_TICKS = FEATHER_WAIT_TICKS;
/** The longest cut that changes nothing: a stale make menu closed, the menu waited for, the click's XP waited for. */
const FLETCH_FAILS = failStreak({
    name: 'fletchFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: FLETCH_CLOSE_TICKS + FLETCH_MENU_TICKS + FLETCH_MAKE_TICKS,
    what: 'fletch attempts',
});
/** The longest feather attempt that changes nothing: the use's wait for the game to act, then the wait for shafts to leave. */
const FEATHER_FAILS = failStreak({
    name: 'featherFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: USE_WAIT_TICKS + FEATHER_WAIT_TICKS,
});
/** The longest stringing attempt that changes nothing: the use's wait for the game to act, then the wait for a bow to be strung. */
const STRING_FAILS = failStreak({
    name: 'stringFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: USE_WAIT_TICKS + STRING_WAIT_TICKS,
});

const Params = z.object({
    product: z
        .string()
        .min(1)
        .describe(
            'What to make: to cut from logs "arrow shaft", "short bow" or "long bow" (the dialog labels, case-insensitive; "shortbow (u)" and "longbow (u)" are accepted too); ' +
                'to assemble from what is held, with no knife or logs, "headless arrow" (Feathers on Arrow shafts) or "<metal> arrow" (bronze, iron, steel, mithril, adamant, rune: the metal\'s arrowtips on Headless arrows).',
        ),
    logs: z
        .string()
        .default('Logs')
        .describe(
            'The logs to cut, by exact item name (whole name, case-insensitive); other log types in the inventory are left alone.',
        ),
    batch: z
        .union([z.literal(1), z.literal(5), z.literal(10)])
        .default(10)
        .describe(
            'Logs cut per make-menu click, about 0.8 s per log: 10, 5 or 1. A level-up or interruption ends a batch early and the next cut step resumes.',
        ),
    attachFeathers: z
        .boolean()
        .default(false)
        .describe('After the logs are cut, use Feathers on the Arrow shafts to make Headless arrows.'),
    string: z
        .boolean()
        .default(false)
        .describe(
            `After the logs are cut, use a Bow string on every unstrung bow of that kind in the inventory (${HELD_PER_ROUND} at a time, about one a tick, for about the same XP as the cut, never more than 0.1 off). With no logs left in the inventory it strings the unstrung bows already held.`,
        ),
});

type FletchParams = z.infer<typeof Params>;
interface FletchMemory {
    /** The run's stringing or assembling uses, sent a round at a time (held-queue.ts); null until the first. */
    queue: HeldQueue | null;
}
type Ctx = TaskContext<FletchParams, FletchMemory>;

/** The dialog label for a product: "shortbow (u)" -> "short bow", "longbow" -> "long bow". */
const normalizeProduct = (product: string) =>
    product
        .toLowerCase()
        .replace(/\(u\)/g, '')
        .replace(/\b(short|long)\s*bow\b/, '$1 bow')
        .replace(/\s+/g, ' ')
        .trim();

/** Fletching level the product needs from these logs, or a reason it cannot be made. */
function requiredLevel(product: string, logs: string): { level: number } | { error: string } {
    const levels = BOW_LEVELS[logs.toLowerCase()];
    if (!levels) return { error: `unknown log type "${logs}" (known: ${Object.keys(BOW_LEVELS).join(', ')})` };
    if (/shaft/.test(product))
        return logs.toLowerCase() === NORMAL_LOGS
            ? { level: SHAFT_LEVEL }
            : { error: 'arrow shafts need normal "Logs"' };
    if (/long/.test(product)) return { level: levels.longBow };
    if (/short/.test(product)) return { level: levels.shortBow };
    return { error: `unknown product "${product}" (arrow shaft, short bow, long bow)` };
}

/** Item ids of the unstrung bows `product` from `logs` is, or none for a product that is not a bow. */
const unstrungId = (product: string, logs: string): number | undefined => {
    const ids = UNSTRUNG_IDS[logs.toLowerCase()];
    if (!ids) return undefined;
    return /long/.test(product) ? ids.longBow : /short/.test(product) ? ids.shortBow : undefined;
};

/** The unstrung bows of the task's product in the inventory. */
const unstrungBows = (ctx: Ctx, s = ctx.state()) => {
    const id = unstrungId(normalizeProduct(ctx.params.product), ctx.params.logs);
    return s.inventory.filter(i => i.id === id);
};
const unstrungCount = (ctx: Ctx, s = ctx.state()) => unstrungBows(ctx, s).reduce((n, i) => n + i.count, 0);

/** The product when it is assembled from held items, not cut. */
function assemblyOf(product: string): Assembly | undefined {
    const name = normalizeProduct(product);
    if (HEADLESS.test(name)) return { kind: 'headless' };
    const metal = ARROW_PRODUCT.exec(name)?.[1] as ArrowMetal | undefined;
    return metal && { kind: 'arrow', metal };
}
const tipsOf = (metal: ArrowMetal) => exactName(`${metal[0]?.toUpperCase()}${metal.slice(1)} arrowtips`);
/** What the assembly uses: the item used on the target, and the target. */
const assemblyInputs = (a: Assembly): [RegExp, RegExp] =>
    a.kind === 'headless' ? [FEATHERS, SHAFTS] : [tipsOf(a.metal), HEADLESS];
const assemblyReady = (ctx: Ctx, a: Assembly) => {
    const s = ctx.state();
    return assemblyInputs(a).every(re => countItems(s, re) > 0);
};

/** Obj ids (server/content/pack/obj.pack) of what a use takes. */
const BOW_STRING_ID = 1777;
const FEATHER_ID = 314;
const SHAFT_ID = 52;
const HEADLESS_ID = 53;
const TIP_IDS: Record<ArrowMetal, number> = { bronze: 39, iron: 40, steel: 41, mithril: 42, adamant: 43, rune: 44 };
/** Arrows a use makes from the stacks (arrows.rs2). */
const ARROWS_PER_USE = 15;

/**
 * Stringing every unstrung `product` ("long bow", "short bow") of `logs` ("Willow logs"), for a phase's `carry`.
 * Throws on a bow the task would refuse.
 */
export function stringing(product: string, logs: string): HeldRecipe[] {
    const name = normalizeProduct(product);
    const on = unstrungId(name, logs);
    const need = requiredLevel(name, logs);
    if (on === undefined || 'error' in need) throw new Error(`no bow "${product}" from "${logs}" to string`);
    return [{ label: `string ${product}`, use: BOW_STRING_ID, on, skill: 'Fletching', level: need.level }];
}

/** Arrows from held parts ("headless arrow", "iron arrow"), for a phase's `carry`. Throws on another product. */
export function assembling(product: string): HeldRecipe[] {
    const a = assemblyOf(product);
    if (!a) throw new Error(`"${product}" is not an arrow made from held parts`);
    const parts =
        a.kind === 'headless'
            ? { use: FEATHER_ID, on: SHAFT_ID, level: SHAFT_LEVEL }
            : { use: TIP_IDS[a.metal], on: HEADLESS_ID, level: ARROW_LEVELS[a.metal] };
    return [{ label: product, skill: 'Fletching', per: ARROWS_PER_USE, ...parts }];
}

/** What the params make from held items with no knife: the arrows, the feathers on the shafts cut, the strings on the bows. */
function queueOf(ctx: Ctx): HeldQueue {
    if (ctx.memory.queue) return ctx.memory.queue;
    const { product, logs, string } = ctx.params;
    if (assemblyOf(product)) return new HeldQueue(assembling(product));
    return new HeldQueue([
        ...(wantsFeathers(ctx) ? assembling('headless arrow') : []),
        ...(string ? stringing(product, logs) : []),
    ]);
}
const cutsLogs = (ctx: Ctx) =>
    !assemblyOf(ctx.params.product) && countItems(ctx.state(), exactName(ctx.params.logs)) > 0;

const wantsFeathers = (ctx: Ctx) => ctx.params.attachFeathers && /shaft/.test(normalizeProduct(ctx.params.product));

export default defineTask({
    name: 'fletching',
    description:
        'Cuts `product` from inventory logs with a knife, or assembles arrows from held parts (Feathers and Arrow shafts make Headless arrows, arrowtips and Headless arrows make arrows, no knife or logs). ' +
        'Cutting runs until no `logs` are left, then optionally attaches feathers to the shafts or strings the bows; the run ends when the logs, strings or bows run out. Works anywhere; the run fails if something attacks the bot.',
    rules: [
        `Cutting needs a knife, the logs and the base Fletching level: ${Object.entries(BOW_LEVELS)
            .map(([logs, l]) => `${logs} short bow ${l.shortBow}, long bow ${l.longBow}`)
            .join('; ')}; arrow shafts level ${SHAFT_LEVEL} and only from normal "Logs". Other log types are refused.`,
        'Assembling ("headless arrow", "<metal> arrow") needs no knife or logs: Feathers and Arrow shafts, or that metal\'s arrowtips and Headless arrows, in the inventory, and the Fletching level of the arrow (bronze 1, iron 15, steel 30, mithril 45, adamant 60, rune 75); each use makes up to 15 and it ends when either input runs out.',
        '`attachFeathers` needs product "arrow shaft" and Feathers in the inventory.',
        '`string` needs product "short bow" or "long bow" and a Bow string in the inventory; stringing bows already held needs neither knife nor logs.',
    ],
    spots: ['Knives: no nearby shop sells one; there is a ground spawn near (3224,3202), and a Shantay Pass shop.'],
    params: Params,
    silent: [FLETCH_FAILS, FEATHER_FAILS, STRING_FAILS],
    memory: (): FletchMemory => ({ queue: null }),

    preflight(ctx) {
        const s = ctx.state();
        const assembly = assemblyOf(ctx.params.product);
        if (assembly) {
            const low = refuseSkillLevel(
                s,
                'Fletching',
                assembly.kind === 'arrow' ? ARROW_LEVELS[assembly.metal] : SHAFT_LEVEL,
                ctx.params.product,
            );
            if (low) return low;
            const [use, target] = assemblyInputs(assembly);
            if (countItems(s, use) === 0 || countItems(s, target) === 0)
                return assembly.kind === 'headless'
                    ? 'headless arrows need Feathers and Arrow shafts in the inventory'
                    : `${assembly.metal} arrows need ${assembly.metal} arrowtips and Headless arrows in the inventory`;
            return null;
        }
        const wanted = exactName(ctx.params.logs);
        const cutting = countItems(s, wanted) > 0;
        // Stringing bows already held needs neither knife nor logs.
        const stringOnly = ctx.params.string && !cutting && unstrungCount(ctx, s) > 0;
        if (!stringOnly) {
            if (!s.inventory.some(i => KNIFE.test(i.name))) return 'no knife in inventory';
            if (!cutting) return `no "${ctx.params.logs}" in inventory`;
        }
        const need = requiredLevel(normalizeProduct(ctx.params.product), ctx.params.logs);
        if ('error' in need) return need.error;
        const low = refuseSkillLevel(s, 'Fletching', need.level, `${ctx.params.product} from ${ctx.params.logs}`);
        if (low) return low;
        if (ctx.params.attachFeathers && !wantsFeathers(ctx))
            return 'attachFeathers only works with product "arrow shaft"';
        if (wantsFeathers(ctx) && countItems(s, FEATHERS) === 0)
            return 'attachFeathers set but no Feathers in inventory';
        if (ctx.params.string) {
            if (unstrungId(normalizeProduct(ctx.params.product), ctx.params.logs) === undefined)
                return 'string only works with product "short bow" or "long bow"';
            if (countItems(s, BOW_STRING) === 0) return 'string set but no Bow string in inventory';
        }
        return null;
    },

    steps: [
        {
            name: 'attacked',
            when: ctx => !!ctx.state().player?.combat.inCombat,
            run(ctx) {
                const p = ctx.state().player;
                return { fail: `attacked while fletching at (${p?.worldX},${p?.worldZ})` };
            },
        },
        {
            // A round of uses at a time (about one a tick) once the logs are cut. When the game takes none of them the
            // queue stops, and the steps below do the rest one at a time and fail with the game's own message.
            name: 'work',
            when: ctx => !cutsLogs(ctx) && queueOf(ctx).hasWork(ctx.state()),
            *run(ctx) {
                ctx.memory.queue = queueOf(ctx);
                yield* workQueue(ctx, ctx.memory.queue);
            },
        },
        {
            name: 'assemble',
            when: ctx => {
                const a = assemblyOf(ctx.params.product);
                return !!a && assemblyReady(ctx, a);
            },
            *run(ctx) {
                const a = assemblyOf(ctx.params.product);
                if (!a) return;
                const [useRe, targetRe] = assemblyInputs(a);
                const s = ctx.state();
                const item = s.inventory.find(i => useRe.test(i.name));
                const target = s.inventory.find(i => targetRe.test(i.name));
                if (!item || !target) return;
                const before = countItems(s, targetRe);
                const used = yield* useItemOnItem(ctx, item, target);
                // Up to 15 a use (arrows.rs2): the target stack shrinks when the game acted.
                const made =
                    used.ok &&
                    (yield* wait('arrows assembled', st => countItems(st, targetRe) < before, FEATHER_WAIT_TICKS))
                        .kind === 'met';
                if (made) {
                    FEATHER_FAILS.clear(ctx);
                    return;
                }
                yield* log(`assembling ${ctx.params.product} failed: ${used.ok ? 'nothing consumed' : used.message}`);
                const last = ctx.state().gameMessages.at(-1)?.text ?? 'none';
                return FEATHER_FAILS.missWith(
                    ctx,
                    `${FLETCH_FAIL_LIMIT} attempts to make ${ctx.params.product} failed (last game message: ${last})`,
                );
            },
        },
        {
            name: 'cut',
            when: cutsLogs,
            *run(ctx) {
                if (!ctx.state().inventory.some(i => KNIFE.test(i.name))) return { fail: 'no knife in inventory' };
                const cut = yield* fletch(
                    ctx,
                    exactName(ctx.params.logs),
                    normalizeProduct(ctx.params.product),
                    ctx.params.batch,
                );
                if (cut.ok) {
                    FLETCH_FAILS.clear(ctx);
                    return;
                }
                yield* log(`fletch failed: ${cut.message}`);
                return FLETCH_FAILS.miss(ctx, cut.message);
            },
        },
        {
            name: 'attach-feathers',
            when: ctx =>
                !assemblyOf(ctx.params.product) &&
                wantsFeathers(ctx) &&
                countItems(ctx.state(), SHAFTS) > 0 &&
                countItems(ctx.state(), FEATHERS) > 0,
            *run(ctx) {
                const s = ctx.state();
                const shafts = s.inventory.find(i => SHAFTS.test(i.name));
                const feathers = s.inventory.find(i => FEATHERS.test(i.name));
                if (!shafts || !feathers) return;
                const before = countItems(s, SHAFTS);
                const used = yield* useItemOnItem(ctx, feathers, shafts);
                // The op is satisfied by the first sign the game acted; the headless arrows are made when shafts leave.
                const consumed =
                    used.ok &&
                    (yield* wait('shafts consumed', st => countItems(st, SHAFTS) < before, FEATHER_WAIT_TICKS)).kind ===
                        'met';
                if (consumed) {
                    FEATHER_FAILS.clear(ctx);
                    return;
                }
                yield* log(`attaching feathers failed: ${used.ok ? 'no shafts consumed' : used.message}`);
                const last = ctx.state().gameMessages.at(-1)?.text ?? 'none';
                return FEATHER_FAILS.missWith(
                    ctx,
                    `${FLETCH_FAIL_LIMIT} feather attempts failed (last game message: ${last})`,
                );
            },
        },
        {
            name: 'string',
            when: ctx =>
                !assemblyOf(ctx.params.product) &&
                ctx.params.string &&
                unstrungCount(ctx) > 0 &&
                countItems(ctx.state(), BOW_STRING) > 0,
            *run(ctx) {
                const s = ctx.state();
                const bow = unstrungBows(ctx, s)[0];
                const bowString = s.inventory.find(i => BOW_STRING.test(i.name));
                // The `when` guard guarantees both; this narrows the types and fails loudly rather than spin.
                if (!bow || !bowString) return { fail: 'string step ran without a bow and a Bow string' };
                const before = unstrungCount(ctx, s);
                const used = yield* useItemOnItem(ctx, bowString, bow);
                // The op is satisfied by the first sign the game acted; the bow is strung when one leaves the unstrung count.
                const strung =
                    used.ok &&
                    (yield* wait('bow strung', st => unstrungCount(ctx, st) < before, STRING_WAIT_TICKS)).kind ===
                        'met';
                if (strung) {
                    STRING_FAILS.clear(ctx);
                    return;
                }
                yield* log(`stringing failed: ${used.ok ? 'no bow strung' : used.message}`);
                const last = ctx.state().gameMessages.at(-1)?.text ?? 'none';
                return STRING_FAILS.missWith(
                    ctx,
                    `${FLETCH_FAIL_LIMIT} stringing attempts failed (last game message: ${last})`,
                );
            },
        },
        {
            name: 'finish',
            when: () => true,
            run(ctx) {
                const assembly = assemblyOf(ctx.params.product);
                if (assembly) {
                    const [useRe] = assemblyInputs(assembly);
                    const [usedName, targetName] =
                        assembly.kind === 'headless'
                            ? ['Feathers', 'Arrow shafts']
                            : [`${assembly.metal} arrowtips`, 'Headless arrows'];
                    return { done: `out of ${countItems(ctx.state(), useRe) === 0 ? usedName : targetName}` };
                }
                if (ctx.params.string) {
                    const bows = unstrungCount(ctx);
                    if (bows > 0)
                        return {
                            done: `no ${ctx.params.logs} left to fletch; ${bows} unstrung bows left, no Bow string`,
                        };
                }
                const left = countItems(ctx.state(), SHAFTS);
                if (wantsFeathers(ctx) && left > 0)
                    return { done: `no ${ctx.params.logs} left to fletch; ${left} Arrow shafts left, no Feathers` };
                return { done: `no ${ctx.params.logs} left to fletch` };
            },
        },
    ],
});
