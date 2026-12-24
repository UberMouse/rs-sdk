import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { HeldQueue, type HeldRecipe, workQueue } from '../actions/held-queue';
import { brewPotion, cleanHerb, HERB_WAIT_TICKS } from '../actions/herblore';
import { log } from '../core/op';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { countItemId, findSkill } from '../lib/util';
import { DEFAULT_WINDOW_TICKS } from '../lib/stuck-window';

/** Consecutive failed uses of one kind before the task fails. */
const FAIL_LIMIT = 3;
/** Each use is one send and one HERB_WAIT_TICKS wait for the product. */
const CLEAN_FAILS = failStreak({ name: 'cleanFails', limit: FAIL_LIMIT, worstTicks: HERB_WAIT_TICKS });
const UNFINISHED_FAILS = failStreak({
    name: 'unfinishedFails',
    limit: FAIL_LIMIT,
    worstTicks: HERB_WAIT_TICKS,
});
const FINISH_FAILS = failStreak({
    name: 'finishFails',
    limit: FAIL_LIMIT,
    worstTicks: HERB_WAIT_TICKS,
});

/**
 * The herbs the Herblore scripts know (server/content/scripts/skill_herblore/configs/herbs.obj for the
 * clean level, configs/brewing/brew_potion.struct `unf_*` for the unfinished potion's; `default=3` in
 * both .param files, so Guam is 3 twice). Items are told apart by obj id (server/content/pack/obj.pack):
 * every grimy herb is named "Herb" and every unfinished potion "Unfinished potion" in this revision.
 */
interface Herb {
    key: string;
    /** Grimy herb (`unidentified_*`), the clean herb, and the unfinished potion made from it with a Vial of water. */
    grimy: number;
    clean: number;
    unf: number;
    cleanLevel: number;
    unfLevel: number;
}
export const HERBS: readonly Herb[] = [
    { key: 'guam', grimy: 199, clean: 249, unf: 91, cleanLevel: 3, unfLevel: 3 },
    { key: 'marrentill', grimy: 201, clean: 251, unf: 93, cleanLevel: 5, unfLevel: 5 },
    { key: 'tarromin', grimy: 203, clean: 253, unf: 95, cleanLevel: 11, unfLevel: 12 },
    { key: 'harralander', grimy: 205, clean: 255, unf: 97, cleanLevel: 20, unfLevel: 22 },
    { key: 'ranarr', grimy: 207, clean: 257, unf: 99, cleanLevel: 25, unfLevel: 30 },
    { key: 'toadflax', grimy: 3049, clean: 2998, unf: 3002, cleanLevel: 30, unfLevel: 34 },
    { key: 'irit', grimy: 209, clean: 259, unf: 101, cleanLevel: 40, unfLevel: 45 },
    { key: 'avantoe', grimy: 211, clean: 261, unf: 103, cleanLevel: 48, unfLevel: 50 },
    { key: 'kwuarm', grimy: 213, clean: 263, unf: 105, cleanLevel: 54, unfLevel: 55 },
    { key: 'snapdragon', grimy: 3051, clean: 3000, unf: 3004, cleanLevel: 59, unfLevel: 63 },
    { key: 'cadantine', grimy: 215, clean: 265, unf: 107, cleanLevel: 65, unfLevel: 66 },
    { key: 'lantadyme', grimy: 2485, clean: 2481, unf: 2483, cleanLevel: 67, unfLevel: 69 },
    { key: 'dwarf weed', grimy: 217, clean: 267, unf: 109, cleanLevel: 70, unfLevel: 72 },
    { key: 'torstol', grimy: 219, clean: 269, unf: 111, cleanLevel: 75, unfLevel: 78 },
];

const VIAL_OF_WATER = 227;

/** Secondary ingredients, by the item's name and obj id. */
export const SECONDARIES = {
    newt: { name: 'Eye of newt', id: 221 },
    eggs: { name: "Red spiders' eggs", id: 223 },
    limpwurt: { name: 'Limpwurt root', id: 225 },
    snape: { name: 'Snape grass', id: 231 },
    unicorn: { name: 'Unicorn horn dust', id: 235 },
    berries: { name: 'White berries', id: 239 },
    scale: { name: 'Dragon scale dust', id: 241 },
    wine: { name: 'Wine of Zamorak', id: 245 },
    jangerberries: { name: 'Jangerberries', id: 247 },
    legs: { name: "Toad's legs", id: 2152 },
    chocolate: { name: 'Chocolate dust', id: 1975 },
    fungi: { name: 'Mort myre fungi', id: 2970 },
    cactus: { name: 'Potato cactus', id: 3138 },
    ashes: { name: 'Ashes', id: 592 },
} as const;
type SecondaryKey = keyof typeof SECONDARIES;

/** A finished potion: unfinished potion of `herb` plus `secondary` (brew_potion.struct: level and product id). */
interface Recipe {
    herb: string;
    secondary: SecondaryKey;
    level: number;
    potion: string;
    product: number;
}
// Recipes sharing an unfinished potion (ranarr, avantoe, harralander, irit, kwuarm, lantadyme) resolve in this table's order when no `pairs` is given.
export const RECIPES: readonly Recipe[] = [
    { herb: 'guam', secondary: 'newt', level: 3, potion: 'Attack potion', product: 121 },
    { herb: 'marrentill', secondary: 'unicorn', level: 5, potion: 'Antipoison', product: 175 },
    { herb: 'tarromin', secondary: 'limpwurt', level: 12, potion: 'Strength potion', product: 115 },
    // Refused ("You're not sure what effect this might have") until Herbi Flax's diary is read (plans/serum-diary.ts).
    { herb: 'tarromin', secondary: 'ashes', level: 15, potion: 'Serum 207', product: 3410 },
    { herb: 'harralander', secondary: 'eggs', level: 22, potion: 'Restore potion', product: 127 },
    { herb: 'harralander', secondary: 'chocolate', level: 26, potion: 'Energy potion', product: 3010 },
    { herb: 'ranarr', secondary: 'berries', level: 30, potion: 'Defence potion', product: 133 },
    { herb: 'toadflax', secondary: 'legs', level: 34, potion: 'Agility potion', product: 3034 },
    { herb: 'ranarr', secondary: 'snape', level: 38, potion: 'Prayer potion', product: 139 },
    { herb: 'irit', secondary: 'newt', level: 45, potion: 'Super attack', product: 145 },
    { herb: 'irit', secondary: 'unicorn', level: 48, potion: 'Super antipoison', product: 181 },
    { herb: 'avantoe', secondary: 'snape', level: 50, potion: 'Fishing potion', product: 151 },
    { herb: 'avantoe', secondary: 'fungi', level: 52, potion: 'Super energy', product: 3018 },
    { herb: 'kwuarm', secondary: 'limpwurt', level: 55, potion: 'Super strength', product: 157 },
    { herb: 'kwuarm', secondary: 'scale', level: 60, potion: 'Weapon poison', product: 187 },
    { herb: 'snapdragon', secondary: 'eggs', level: 63, potion: 'Super restore', product: 3026 },
    { herb: 'cadantine', secondary: 'berries', level: 66, potion: 'Super defence', product: 163 },
    { herb: 'lantadyme', secondary: 'scale', level: 69, potion: 'Antifire potion', product: 2454 },
    { herb: 'dwarf weed', secondary: 'wine', level: 72, potion: 'Ranging potion', product: 169 },
    { herb: 'torstol', secondary: 'jangerberries', level: 78, potion: 'Zamorak brew', product: 189 },
    { herb: 'lantadyme', secondary: 'cactus', level: 76, potion: 'Magic potion', product: 3042 },
];

/** "Guam leaf", "Guam potion (unf)", "grimy guam", "Marentill", "Dwarf weed" -> the key of the herb, or undefined. */
export function herbKey(name: string): string | undefined {
    const bare = name
        .toLowerCase()
        .replace(/\(unf\)|unfinished|potion|grimy|clean|\bleaf\b|\bweed\b|[^a-z ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const key = bare === 'marentill' ? 'marrentill' : bare === 'dwarf' ? 'dwarf weed' : bare;
    return HERBS.find(h => h.key === key)?.key;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const secondaryKey = (name: string): SecondaryKey | undefined =>
    (Object.keys(SECONDARIES) as SecondaryKey[]).find(k => norm(SECONDARIES[k].name) === norm(name));

const HERBLORE = 'Herblore';
const herbOf = (key: string) => HERBS.find(h => h.key === key)!;

const PESTLE_AND_MORTAR = 233;
const BLUE_DRAGON_SCALE = 243;
const CHOCOLATE_BAR = 1973;
/** Blue dragon scales and Chocolate bars into dust with a held Pestle and mortar, for a phase's `carry` (grinding takes no level). */
export const grinding = (): HeldRecipe[] => [
    {
        label: 'grind scale',
        use: PESTLE_AND_MORTAR,
        on: BLUE_DRAGON_SCALE,
        skill: HERBLORE,
        level: 1,
        tool: true,
    },
    { label: 'grind chocolate', use: PESTLE_AND_MORTAR, on: CHOCOLATE_BAR, skill: HERBLORE, level: 1, tool: true },
];

/** Identifying the grimy herbs (`herbs`, default all) the level allows, as a phase's `carry` or this task's queue takes it. */
export const cleaning = (herbs: readonly Herb[] = HERBS): HeldRecipe[] =>
    herbs.map(h => ({ label: `clean ${h.key}`, use: h.grimy, skill: HERBLORE, level: h.cleanLevel }));
/** The names the client gives the potions brewed here: three doses, except Weapon poison, which has none. */
export const potionName = (potion: string) => (potion === 'Weapon poison' ? potion : `${potion}(3)`);
/** Pouring out the brewed `potions` (RECIPES' names), which leaves their Vials, for the `carry` of a `fill` or a walk. */
export const emptying = (potions: readonly string[]): HeldRecipe[] =>
    potions.map(potion => {
        const recipe = RECIPES.find(r => r.potion === potion);
        if (!recipe) throw new Error(`no recipe makes ${potion}`);
        return { label: `empty ${potion}`, use: recipe.product, skill: HERBLORE, level: 1, empty: true };
    });
/** Herbs into Vials of water. */
const mixing = (herbs: readonly Herb[]): HeldRecipe[] =>
    herbs.map(h => ({ label: `${h.key} (unf)`, use: h.clean, on: VIAL_OF_WATER, skill: HERBLORE, level: h.unfLevel }));
/** Secondaries into unfinished potions, in the recipes' order. */
const finishing = (recipes: readonly Recipe[]): HeldRecipe[] =>
    recipes.map(r => ({
        label: r.potion,
        use: SECONDARIES[r.secondary].id,
        on: herbOf(r.herb).unf,
        skill: HERBLORE,
        level: r.level,
    }));

type Pairs = readonly { unf: string; secondary: string }[];
const resolvePairs = (pairs: Pairs) => {
    const r = resolve({ mode: 'all', pairs: [...pairs] });
    if (typeof r === 'string') throw new Error(r);
    return r;
};
/**
 * The unfinished potions of `pairs` (as the `pairs` param names them), for a phase's `carry`: a herb is only mixed at
 * the level its potion needs. Throws on a name the task would refuse.
 */
export function mixes(pairs: Pairs): HeldRecipe[] {
    const { herbs, recipes } = resolvePairs(pairs);
    const lowest = (h: Herb) => Math.min(...recipes.filter(r => r.herb === h.key).map(r => r.level));
    return mixing(HERBS.filter(h => herbs.has(h.key)).map(h => ({ ...h, unfLevel: Math.max(h.unfLevel, lowest(h)) })));
}
/** The potions of `pairs` from herb, Vial of water and secondary, for a phase's `carry`. */
export const brewing = (pairs: Pairs): HeldRecipe[] => [...finishing(resolvePairs(pairs).recipes), ...mixes(pairs)];

const Params = z
    .object({
        mode: z
            .enum(['clean', 'unfinished', 'finish', 'all'])
            .default('all')
            .describe(
                '`clean` cleans every grimy herb the level allows (62 XP for guam up to 375 for torstol, no delay), `unfinished` puts clean herbs on Vials of water (0 XP), `finish` adds a secondary to an unfinished potion (the XP), `all` does those three in that order on what the pack holds.',
            ),
        herbs: z
            .array(z.string().trim().min(1))
            .optional()
            .describe(
                'Limits the herbs worked, by name. Case is ignored and the words grimy, clean, unfinished, potion, leaf, weed and "(unf)" and every character that is not a letter or space are dropped; what remains must be the herb\'s name ("dwarf" stands for dwarf weed, "marentill" for marrentill). "irit", "Irit leaf", "grimy irit" and "Guam potion (unf)" work; any other extra word ("super irit") makes the herb unknown. Default every herb; in `all` with `pairs`, the pairs\' herbs.',
            ),
        pairs: z
            .array(
                z.object({
                    unf: z
                        .string()
                        .trim()
                        .min(1)
                        .describe(
                            'The unfinished potion, named as `herbs` names a herb ("Guam potion (unf)", "guam").',
                        ),
                    secondary: z
                        .string()
                        .trim()
                        .min(1)
                        .describe(
                            'The secondary, by its item name ("Eye of newt"), case-insensitive and ignoring spaces and punctuation.',
                        ),
                }),
            )
            .optional()
            .describe(
                'The potions to finish, e.g. [{"unf":"Guam potion (unf)","secondary":"Eye of newt"}] (attack potion, 625 XP). Without it every known recipe the pack and level allow is made (guam + eye of newt, irit + eye of newt = super attack 2500 XP, harralander + chocolate dust = energy 1687 XP, ...); recipes that share an unfinished potion resolve in table order (ranarr: defence before prayer, avantoe: fishing before super energy, harralander: restore before energy), so set `pairs` when the pack holds competing secondaries.',
            ),
    })
    .refine(p => p.pairs === undefined || p.mode === 'finish' || p.mode === 'all', {
        message: '`pairs` belongs to mode "finish" or "all"',
        path: ['pairs'],
    });

type HerbloreParams = z.infer<typeof Params>;
interface HerbloreMemory {
    /** What the run has made, for the done reason and the diagnostics. */
    cleaned: number;
    unfinished: number;
    finished: number;
    /** The run's uses, sent a round at a time (held-queue.ts); null until the first. */
    queue: HeldQueue | null;
}
type Ctx = TaskContext<HerbloreParams, HerbloreMemory>;

/** The herb keys and recipes the params allow, or the reason they name something unknown. */
function resolve(params: HerbloreParams): { herbs: Set<string>; recipes: Recipe[] } | string {
    let herbs: Set<string> | null = null;
    if (params.herbs) {
        herbs = new Set();
        for (const name of params.herbs) {
            const key = herbKey(name);
            if (!key) return `unknown herb "${name}" (known: ${HERBS.map(h => h.key).join(', ')})`;
            herbs.add(key);
        }
    }
    let recipes = [...RECIPES];
    if (params.pairs) {
        recipes = [];
        for (const { unf, secondary } of params.pairs) {
            const key = herbKey(unf);
            const sec = secondaryKey(secondary);
            const recipe = RECIPES.find(r => r.herb === key && r.secondary === sec);
            if (!recipe) {
                const known = RECIPES.map(r => `${r.herb} + ${SECONDARIES[r.secondary].name}`).join('; ');
                return `no potion from unf "${unf}" + "${secondary}" (known: ${known})`;
            }
            recipes.push(recipe);
        }
        herbs ??= new Set(recipes.map(r => r.herb));
    }
    return { herbs: herbs ?? new Set(HERBS.map(h => h.key)), recipes };
}

const wants = (p: HerbloreParams, mode: 'clean' | 'unfinished' | 'finish') => p.mode === mode || p.mode === 'all';
/**
 * The base level: preflight and the one-at-a-time steps read it, while the queue (held-queue.ts) reads the current one,
 * as the scripts do. Under a drain the queue leaves what the game would refuse, and those steps try it and end the run
 * with the game's refusal; under a boost the queue also works what only the boost allows, though preflight refuses a
 * pack holding nothing else.
 */
const levelOf = (s: BotWorldState) => findSkill(s, 'Herblore')?.baseLevel ?? 0;
const first = (s: BotWorldState, id: number): InventoryItem | undefined => s.inventory.find(i => i.id === id);
const scope = (ctx: Ctx) => {
    const r = resolve(ctx.params);
    // Preflight refuses a bad name before any step runs; the empty scope only keeps `when` total.
    return typeof r === 'string' ? { herbs: new Set<string>(), recipes: [] } : r;
};

/** Everything the params allow, as the queue takes it. */
function queueOf(ctx: Ctx): HeldQueue {
    if (ctx.memory.queue) return ctx.memory.queue;
    const { herbs: keys, recipes } = scope(ctx);
    const herbs = HERBS.filter(h => keys.has(h.key));
    return new HeldQueue([
        ...(wants(ctx.params, 'finish') ? finishing(recipes.filter(r => keys.has(r.herb))) : []),
        ...(wants(ctx.params, 'unfinished') ? mixing(herbs) : []),
        ...(wants(ctx.params, 'clean') ? cleaning(herbs) : []),
    ]);
}
/** Grimy herbs, Vials of water and secondaries held: each use takes one of them, so their fall is what was made. */
const inputs = (s: BotWorldState) => ({
    grimy: HERBS.reduce((n, h) => n + countItemId(s, h.grimy), 0),
    water: countItemId(s, VIAL_OF_WATER),
    secondary: Object.values(SECONDARIES).reduce((n, i) => n + countItemId(s, i.id), 0),
});

/** One grimy herb to clean: the herbs the params allow and the level reaches. */
function cleanTarget(ctx: Ctx, s = ctx.state()): { item: InventoryItem; herb: Herb } | undefined {
    if (!wants(ctx.params, 'clean')) return undefined;
    const { herbs } = scope(ctx);
    const level = levelOf(s);
    for (const item of s.inventory) {
        const herb = HERBS.find(h => h.grimy === item.id);
        if (herb && herbs.has(herb.key) && herb.cleanLevel <= level) return { item, herb };
    }
    return undefined;
}

/** A clean herb and a Vial of water to put together. */
function unfinishedTarget(
    ctx: Ctx,
    s = ctx.state(),
): { herbItem: InventoryItem; vial: InventoryItem; herb: Herb } | undefined {
    if (!wants(ctx.params, 'unfinished')) return undefined;
    const vial = first(s, VIAL_OF_WATER);
    if (!vial) return undefined;
    const { herbs } = scope(ctx);
    const level = levelOf(s);
    for (const item of s.inventory) {
        const herb = HERBS.find(h => h.clean === item.id);
        if (herb && herbs.has(herb.key) && herb.unfLevel <= level) return { herbItem: item, vial, herb };
    }
    return undefined;
}

/** An unfinished potion and the secondary that finishes it. */
function finishTarget(
    ctx: Ctx,
    s = ctx.state(),
): { unfItem: InventoryItem; secItem: InventoryItem; recipe: Recipe } | undefined {
    if (!wants(ctx.params, 'finish')) return undefined;
    const { herbs, recipes } = scope(ctx);
    const level = levelOf(s);
    for (const recipe of recipes) {
        if (recipe.level > level || !herbs.has(recipe.herb)) continue;
        const unfItem = first(s, herbOf(recipe.herb).unf);
        const secItem = first(s, SECONDARIES[recipe.secondary].id);
        if (unfItem && secItem) return { unfItem, secItem, recipe };
    }
    return undefined;
}

/** What the pack still holds that the run did not use, for the done reason. */
function leftovers(s: BotWorldState): string {
    const grimy = HERBS.reduce((n, h) => n + countItemId(s, h.grimy), 0);
    const clean = HERBS.reduce((n, h) => n + countItemId(s, h.clean), 0);
    const unf = HERBS.reduce((n, h) => n + countItemId(s, h.unf), 0);
    const parts = [
        grimy && `${grimy} grimy herbs`,
        clean && `${clean} clean herbs`,
        unf && `${unf} unfinished potions`,
    ].filter(Boolean);
    return parts.length ? `; left: ${parts.join(', ')}` : '';
}

export default defineTask({
    name: 'herblore',
    description:
        'Trains Herblore on herbs and secondaries the pack already holds; a plan around it banks and withdraws. ' +
        'It cleans grimy herbs, puts clean herbs on Vials of water and adds secondaries to unfinished potions, as `mode` says. ' +
        'Uses are all sent at once (the server takes five a tick), with no make menu. ' +
        'Ends `done` when no allowed action is left in the pack. Refuses at start when the pack holds nothing to do at the Herblore level. Not for the Wilderness: the Wilderness guard ends a run there, so a plan brews at a bank.',
    rules: [
        '`pairs` belongs to `mode` "finish" or "all".',
        'Refuses a herb it does not know, and a `pairs` entry whose unfinished potion and secondary make no known recipe.',
        'Refuses to start when the pack holds nothing to do for the `mode` at the Herblore level.',
    ],
    spots: [
        'Herbs: chaos druids (Edgeville Dungeon is Wilderness; Taverley Dungeon).',
        "Eye of newt 3 gp at Jatix in Taverley, vials of water 2 gp at Aemad's in East Ardougne, chocolate dust at Funch's.",
    ],
    params: Params,
    silent: [CLEAN_FAILS, UNFINISHED_FAILS, FINISH_FAILS, DEFAULT_WINDOW_TICKS],
    memory: (): HerbloreMemory => ({ cleaned: 0, unfinished: 0, finished: 0, queue: null }),
    diagnostics: ({ memory: { cleaned, unfinished, finished } }) => ({
        diagnostics: { cleaned, unfinished, finished },
    }),

    preflight(ctx) {
        const s = ctx.state();
        const r = resolve(ctx.params);
        if (typeof r === 'string') return r;
        if (!findSkill(s, 'Herblore')) return 'no Herblore skill in state';
        if (!cleanTarget(ctx, s) && !unfinishedTarget(ctx, s) && !finishTarget(ctx, s))
            return `nothing to do in the pack for mode "${ctx.params.mode}" at Herblore ${levelOf(s)}`;
        return null;
    },

    steps: [
        {
            // Every use the pack allows, sent together. When the game takes none of them the queue stops, and the
            // steps below do the rest one at a time, each reading the game's refusal, which the run then ends with.
            name: 'work',
            when: ctx => queueOf(ctx).hasWork(ctx.state()),
            *run(ctx) {
                const m = ctx.memory;
                m.queue = queueOf(ctx);
                const before = inputs(ctx.state());
                try {
                    yield* workQueue(ctx, m.queue);
                } finally {
                    const after = inputs(ctx.state());
                    m.cleaned += before.grimy - after.grimy;
                    m.unfinished += before.water - after.water;
                    m.finished += before.secondary - after.secondary;
                }
            },
        },
        {
            name: 'clean',
            when: ctx => cleanTarget(ctx) !== undefined,
            *run(ctx) {
                const t = cleanTarget(ctx);
                if (!t) return;
                const r = yield* cleanHerb(ctx, t.item);
                if (r.ok) {
                    CLEAN_FAILS.clear(ctx);
                    ctx.memory.cleaned += 1;
                    return;
                }
                yield* log(`clean ${t.herb.key} failed: ${r.message}`);
                return CLEAN_FAILS.missWith(ctx, `${FAIL_LIMIT} cleans in a row failed (${r.reason}: ${r.message})`);
            },
        },
        {
            name: 'unfinished',
            when: ctx => unfinishedTarget(ctx) !== undefined,
            *run(ctx) {
                const t = unfinishedTarget(ctx);
                if (!t) return;
                const r = yield* brewPotion(ctx, t.herbItem, t.vial, t.herb.unf);
                if (r.ok) {
                    UNFINISHED_FAILS.clear(ctx);
                    ctx.memory.unfinished += 1;
                    return;
                }
                yield* log(`unfinished ${t.herb.key} failed: ${r.message}`);
                return UNFINISHED_FAILS.missWith(
                    ctx,
                    `${FAIL_LIMIT} unfinished potions in a row failed (${r.reason}: ${r.message})`,
                );
            },
        },
        {
            name: 'finish',
            when: ctx => finishTarget(ctx) !== undefined,
            *run(ctx) {
                const t = finishTarget(ctx);
                if (!t) return;
                const r = yield* brewPotion(ctx, t.secItem, t.unfItem, t.recipe.product);
                if (r.ok) {
                    FINISH_FAILS.clear(ctx);
                    ctx.memory.finished += 1;
                    return;
                }
                yield* log(`${t.recipe.potion} failed: ${r.message}`);
                return FINISH_FAILS.missWith(
                    ctx,
                    `${FAIL_LIMIT} ${t.recipe.potion}s in a row failed (${r.reason}: ${r.message})`,
                );
            },
        },
        {
            name: 'finished',
            when: () => true,
            run(ctx) {
                const m = ctx.memory;
                return {
                    done: `nothing left to do: cleaned ${m.cleaned}, unfinished ${m.unfinished}, finished ${m.finished}${leftovers(ctx.state())}`,
                };
            },
        },
    ],
});
