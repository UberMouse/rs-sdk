import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { FLETCH_CLOSE_TICKS, FLETCH_MAKE_TICKS, FLETCH_MENU_TICKS, fletch } from '../actions/fletch';
import { HeldQueue, type HeldRecipe, workQueue } from '../actions/held-queue';
import { USE_WAIT_TICKS, useItemOnItem } from '../actions/use';
import { log, type Op, type Outcome, wait } from '../core/op';
import { inFight } from '../lib/interrupts';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak, type ReasonStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItems, exactName, TICK_MS } from '../lib/util';

const NORMAL_LOGS = 'logs';
const SHAFT_LEVEL = 1;
/** One bow cut from a log: the Fletching level it takes, and the obj id (`unstrung_*` in server/content/pack/obj.pack) it has until it is strung. */
interface Bow {
    level: number;
    unstrung: number;
}
/**
 * The bows of each log type (levels: server/content/scripts/skill_fletching/configs/cut_logs/cut_logs.dbrow). A strung
 * bow has the same name as its unstrung one ("Willow longbow" both), so the task tells them apart by id. Only normal
 * logs also make arrow shafts.
 */
const BOWS: Record<string, { short: Bow; long: Bow }> = {
    [NORMAL_LOGS]: { short: { level: 5, unstrung: 50 }, long: { level: 10, unstrung: 48 } },
    'oak logs': { short: { level: 20, unstrung: 54 }, long: { level: 25, unstrung: 56 } },
    'willow logs': { short: { level: 35, unstrung: 60 }, long: { level: 40, unstrung: 58 } },
    'maple logs': { short: { level: 50, unstrung: 64 }, long: { level: 55, unstrung: 62 } },
    'yew logs': { short: { level: 65, unstrung: 68 }, long: { level: 70, unstrung: 66 } },
    'magic logs': { short: { level: 80, unstrung: 72 }, long: { level: 85, unstrung: 70 } },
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
/** How long one use gets to take its item out of the inventory. Neither has a delay (arrows.rs2, bows.rs2): it changes within a tick or two, so 5 s is only a ceiling. */
const USED_UP_TICKS = Math.ceil(5000 / TICK_MS);
/** The longest cut that changes nothing: a stale make menu closed, the menu waited for, the click's XP waited for. */
const FLETCH_FAILS = failStreak({
    name: 'fletchFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: FLETCH_CLOSE_TICKS + FLETCH_MENU_TICKS + FLETCH_MAKE_TICKS,
    what: 'fletch attempts',
});
/** The longest use that changes nothing: its wait for the game to act, then the wait for the item to leave. */
const USE_SILENT_TICKS = USE_WAIT_TICKS + USED_UP_TICKS;
const FEATHER_FAILS = failStreak({
    name: 'featherFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: USE_SILENT_TICKS,
});
const STRING_FAILS = failStreak({
    name: 'stringFails',
    limit: FLETCH_FAIL_LIMIT,
    worstTicks: USE_SILENT_TICKS,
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
    string: z
        .boolean()
        .default(false)
        .describe(
            `After the logs are cut, use a Bow string on every unstrung bow of that kind in the inventory (all sent at once, five a tick, for about the same XP as the cut, never more than 0.1 off). With no logs left in the inventory it strings the unstrung bows already held.`,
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

/** The bow `product` ("long bow", "short bow") is from `logs`; none for another product. */
function bowOf(product: string, logs: string): Bow | undefined {
    const bows = BOWS[logs.toLowerCase()];
    return /long/.test(product) ? bows?.long : /short/.test(product) ? bows?.short : undefined;
}

/** Fletching level the product needs from these logs, or a reason it cannot be made. */
function requiredLevel(product: string, logs: string): { level: number } | { error: string } {
    if (!BOWS[logs.toLowerCase()])
        return { error: `unknown log type "${logs}" (known: ${Object.keys(BOWS).join(', ')})` };
    if (/shaft/.test(product))
        return logs.toLowerCase() === NORMAL_LOGS
            ? { level: SHAFT_LEVEL }
            : { error: 'arrow shafts need normal "Logs"' };
    return bowOf(product, logs) ?? { error: `unknown product "${product}" (arrow shaft, short bow, long bow)` };
}

/** The unstrung bows of the task's product in the inventory. */
const unstrungBows = (ctx: Ctx, s = ctx.state()) => {
    const id = bowOf(normalizeProduct(ctx.params.product), ctx.params.logs)?.unstrung;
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
    const bow = bowOf(name, logs);
    if (!bow) throw new Error(`no bow "${product}" from "${logs}" to string`);
    return [{ label: `string ${product}`, use: BOW_STRING_ID, on: bow.unstrung, skill: 'Fletching', level: bow.level }];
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

/** What the params make from held items with no knife: the arrows, or the strings on the bows. */
function queueOf(ctx: Ctx): HeldQueue {
    if (ctx.memory.queue) return ctx.memory.queue;
    const { product, logs, string } = ctx.params;
    if (assemblyOf(product)) return new HeldQueue(assembling(product));
    return new HeldQueue(string ? stringing(product, logs) : []);
}
const cutsLogs = (ctx: Ctx) =>
    !assemblyOf(ctx.params.product) && countItems(ctx.state(), exactName(ctx.params.logs)) > 0;

interface OneUse {
    fails: ReasonStreak;
    /** How many are left of what a use takes: the op is satisfied by the first sign the game acted, this falls once it is made. */
    left: (s: BotWorldState) => number;
    /** The wait's name. */
    label: string;
    /** What failed, for the log; why, when the use went through and nothing left; and what the run failed at. */
    doing: string;
    unused: string;
    attempts: string;
}

/** Uses one item on another, for what the queue left: the run fails with the game's own message. */
function* useOne(ctx: Ctx, item: InventoryItem, target: InventoryItem, o: OneUse): Op<Outcome> {
    const before = o.left(ctx.state());
    const used = yield* useItemOnItem(ctx, item, target);
    if (used.ok && (yield* wait(o.label, st => o.left(st) < before, USED_UP_TICKS)).kind === 'met')
        return o.fails.clear(ctx);
    yield* log(`${o.doing} failed: ${used.ok ? o.unused : used.message}`);
    const last = ctx.state().gameMessages.at(-1)?.text ?? 'none';
    return o.fails.missWith(ctx, `${FLETCH_FAIL_LIMIT} ${o.attempts} failed (last game message: ${last})`);
}

export default defineTask({
    name: 'fletching',
    description:
        'Cuts `product` from inventory logs with a knife, or assembles arrows from held parts (Feathers and Arrow shafts make Headless arrows, arrowtips and Headless arrows make arrows, no knife or logs). ' +
        'Cutting runs until no `logs` are left, then optionally strings the bows; the run ends when the logs, strings or bows run out. Works anywhere; the run fails if something attacks the bot.',
    rules: [
        `Cutting needs a knife, the logs and the base Fletching level: ${Object.entries(BOWS)
            .map(([logs, l]) => `${logs} short bow ${l.short.level}, long bow ${l.long.level}`)
            .join('; ')}; arrow shafts level ${SHAFT_LEVEL} and only from normal "Logs". Other log types are refused.`,
        'Assembling ("headless arrow", "<metal> arrow") needs no knife or logs: Feathers and Arrow shafts, or that metal\'s arrowtips and Headless arrows, in the inventory, and the Fletching level of the arrow (bronze 1, iron 15, steel 30, mithril 45, adamant 60, rune 75); each use makes up to 15 and it ends when either input runs out.',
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
        if (ctx.params.string) {
            if (!bowOf(normalizeProduct(ctx.params.product), ctx.params.logs))
                return 'string only works with product "short bow" or "long bow"';
            if (countItems(s, BOW_STRING) === 0) return 'string set but no Bow string in inventory';
        }
        return null;
    },

    steps: [
        {
            name: 'attacked',
            when: ctx => inFight(ctx.state()),
            run(ctx) {
                const p = ctx.state().player;
                return { fail: `attacked while fletching at (${p?.worldX},${p?.worldZ})` };
            },
        },
        {
            // Every use at once, after the logs are cut. When the game takes none of them the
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
                return yield* useOne(ctx, item, target, {
                    fails: FEATHER_FAILS,
                    // Up to 15 a use (arrows.rs2): the target stack shrinks when the game acted.
                    left: st => countItems(st, targetRe),
                    label: 'arrows assembled',
                    doing: `assembling ${ctx.params.product}`,
                    unused: 'nothing consumed',
                    attempts: `attempts to make ${ctx.params.product}`,
                });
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
                return yield* useOne(ctx, bowString, bow, {
                    fails: STRING_FAILS,
                    left: st => unstrungCount(ctx, st),
                    label: 'bow strung',
                    doing: 'stringing',
                    unused: 'no bow strung',
                    attempts: 'stringing attempts',
                });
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
                return { done: `no ${ctx.params.logs} left to fletch` };
            },
        },
    ],
});
