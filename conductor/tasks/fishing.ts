import { z } from 'zod/v4';
import type { NearbyNpc } from '../../sdk/types';
import { FISH_WAIT_TICKS, countAny, fish, tileOf } from '../actions/fish';
import { drop } from '../actions/drop';
import { BEAT_DRY_TICKS, beatWith, type BeatMemory, noteBeatsOver, timedBeat } from '../actions/tick3';
import { log, type Op } from '../core/op';
import { areaWatchReport, type AreaWatch, newAreaWatch, outsideSighting } from '../lib/area-watch';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { UNDER_ATTACK_NOTE, underAttackGuard } from '../lib/interrupts';
import { refuseSkillLevel, stopWhenFullStep } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { waitForRespawn } from '../lib/respawn';
import { countItems, findSkill, ticksToSeconds, TICK_MS } from '../lib/util';

interface Method {
    /** The spot option that starts this method. */
    option: RegExp;
    /** The spot's other option: tells spot types apart (Net/Bait spots from Lure/Bait spots, whose "Bait" catches pike). */
    otherOption: RegExp;
    /** The inventory item the game needs (equipment doesn't count, the engine reads the inventory). */
    tool: RegExp;
    toolName: string;
    /** Consumed one per catch; carried in the inventory. */
    bait?: { item: RegExp; name: string };
    level: number;
    /** What it catches, one exact name per fish, so dropping them never touches other raw food. */
    fish: readonly RegExp[];
    /** Each fish's [success_low, success_high, level] (fishing.struct), for the methods `tick3` judges. */
    rolls?: readonly (readonly [number, number, number])[];
}

// Levels, options and tools from server/content/scripts/skill_fishing (saltfish, freshfish and rarefish
// .rs2, memberfish.rs2, fishing.npc). Bots play members worlds, so the Net/Harpoon spot's shark is in. Its other
// option is the big net's.
export const METHODS = {
    net: {
        option: /^net$/i,
        otherOption: /^bait$/i,
        tool: /^small fishing net$/i,
        toolName: 'small fishing net',
        level: 1,
        fish: [/^raw shrimps$/i, /^raw anchovies$/i],
    },
    bait: {
        option: /^bait$/i,
        otherOption: /^net$/i,
        tool: /^fishing rod$/i,
        toolName: 'fishing rod',
        bait: { item: /^fishing bait$/i, name: 'fishing bait' },
        level: 5,
        fish: [/^raw sardine$/i, /^raw herring$/i],
    },
    lure: {
        option: /^lure$/i,
        otherOption: /^bait$/i,
        tool: /^fly fishing rod$/i,
        toolName: 'fly fishing rod',
        bait: { item: /^feather$/i, name: 'feathers' },
        level: 20,
        fish: [/^raw trout$/i, /^raw salmon$/i],
    },
    pike: {
        option: /^bait$/i,
        otherOption: /^lure$/i,
        tool: /^fishing rod$/i,
        toolName: 'fishing rod',
        bait: { item: /^fishing bait$/i, name: 'fishing bait' },
        level: 25,
        fish: [/^raw pike$/i],
    },
    harpoon: {
        option: /^harpoon$/i,
        otherOption: /^cage$/i,
        tool: /^harpoon$/i,
        toolName: 'harpoon',
        level: 35,
        fish: [/^raw tuna$/i, /^raw swordfish$/i],
        rolls: [
            [8, 64, 35],
            [4, 48, 50],
        ],
    },
    shark: {
        option: /^harpoon$/i,
        otherOption: /^net$/i,
        tool: /^harpoon$/i,
        toolName: 'harpoon',
        level: 76,
        fish: [/^raw shark$/i],
    },
    // Boots, seaweed, gloves, oysters and caskets come up with it and fill the pack, so it is for a few fish, not for training.
    'big net': {
        option: /^net$/i,
        otherOption: /^harpoon$/i,
        tool: /^big fishing net$/i,
        toolName: 'big fishing net',
        level: 16,
        fish: [/^raw mackerel$/i, /^raw cod$/i, /^raw bass$/i],
    },
    cage: {
        option: /^cage$/i,
        otherOption: /^harpoon$/i,
        tool: /^lobster pot$/i,
        toolName: 'lobster pot',
        level: 40,
        fish: [/^raw lobster$/i],
    },
} as const satisfies Record<string, Method>;
type MethodName = keyof typeof METHODS;
const METHOD_NAMES = Object.keys(METHODS) as [MethodName, ...MethodName[]];

/**
 * Plain fishing's catches a tick for each unit of a roll's chance: it rolls every 5 ticks, less the spot's hops and
 * the drops. Measured 0.11 (shark) to 0.17 (harpoon) at Fishing 99.
 */
const PLAIN_PER_CHANCE = 0.14;

/** The catches a tick plain fishing gets with `method` at `level`, or undefined for a method with no `rolls`. */
function plainCatches(method: MethodName, level: number): number | undefined {
    const { rolls }: Method = METHODS[method];
    if (!rolls) return undefined;
    // stat_random: the chance runs from (low + 1)/256 at level 1 to (high + 1)/256 at 99.
    const chance = ([low, high]: readonly [number, number, number]) =>
        (Math.floor((low * (99 - level)) / 98) + Math.floor((high * (level - 1)) / 98) + 1) / 256;
    const miss = rolls.filter(r => level >= r[2]).reduce((left, r) => left * (1 - chance(r)), 1);
    return PLAIN_PER_CHANCE * (1 - miss);
}

const SPOT_NAME = /^fishing spot$/i;
/**
 * The NPC types a random event turns a spot into (macro_whirlpool_*, server content/pack/npc.pack). One keeps the
 * spot's name, options and tile, and a few rolls on whirlpools destroy the rod or harpoon (fish_roll).
 */
const WHIRLPOOL_IDS = new Set([403, 404, 405, 406]);

/**
 * The methods `tick3` works, each with the ticks between its beats. Shark is left out: its beats catch no more than
 * plain fishing and cut logs (learnings/fletching.md). A harpoon click only rolls on the tick the
 * clock is due and a stale one re-arms it for 5, so it beats every tick: the knife in front of each click keeps
 * a late packet from locking it out of phase. A fly click also reaches the roll from 1 or 2 ticks early, and the
 * next beat would cancel that, so it beats once a roll.
 */
const BEAT_PERIOD: Partial<Record<MethodName, number>> = { harpoon: 1, lure: 3 };

/**
 * How long with no spot in reach before failing. A spot re-arms its hop 280 + random(250) ticks after the last
 * (server fishing_movement.rs2), so it can be away from a small area for up to 530 ticks; this outlasts that.
 */
const NO_SPOT_GIVE_UP_TICKS = 700;
/** Consecutive failed fish attempts (timeouts, refused sends) before the task fails. */
const FISH_FAIL_LIMIT = 6;
/** Consecutive casts that ended with the spot gone and no fish caught. */
const SPOT_MOVE_LIMIT = 10;
// Each failed attempt is a cast that waited out FISH_WAIT_TICKS with nothing changing the watchdog sees.
const FISH_FAILS = failStreak({
    name: 'fishFails',
    limit: FISH_FAIL_LIMIT,
    worstTicks: FISH_WAIT_TICKS,
    what: 'fish attempts',
});
/**
 * The spot-move count needs no entry of its own: a hop ends the cast's wait early and the next cast walks the bot to
 * the new spot, which the watchdog sees; a cast that waits it out is a FISH_FAILS miss.
 */
const SILENT = [FISH_FAILS, WALK_TO_AREA_SILENT_TICKS, NO_SPOT_GIVE_UP_TICKS, BEAT_DRY_TICKS];
/** The longest legitimate step is a walk back to a far area; the engine default (120s) can be shorter. */
const STEP_TIMEOUT_MS = 300_000;
/** The no-spot wait runs inside one step, so its step budget must cover it (plus the walk and a cast). */
const NO_SPOT_STEP_TIMEOUT_MS = Math.max(STEP_TIMEOUT_MS, (NO_SPOT_GIVE_UP_TICKS + 200) * TICK_MS);

const bare = (re: RegExp) => re.source.replace(/^\^|\$$/g, '');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** One line per method for the `method` param: what it needs, what it catches and which spot it works. */
const METHODS_TEXT = METHOD_NAMES.map(name => {
    const m: Method = METHODS[name];
    const needs = m.bait ? `${m.toolName} + ${m.bait.name}` : m.toolName;
    return `${name}: ${needs}, catches ${m.fish.map(bare).join(' and ')}, Fishing ${m.level}; option ${capital(bare(m.option))} at a spot that also offers ${capital(bare(m.otherOption))}`;
}).join('\n');

const Params = z
    .object({
        method: z
            .enum(METHOD_NAMES)
            .default('net')
            .describe(
                `What to fish with, which sets the tool, bait, fish and spot. The big net brings up junk that fills the pack: for a few fish only.\n${METHODS_TEXT}`,
            ),
        area: AreaSchema.optional().describe(
            'Where to fish: only spots inside it are fished, and the bot walks back when further than `radius`. Without it the bot fishes wherever it stands.',
        ),
        onFull: z
            .enum(['drop', 'stop'])
            .default('drop')
            .describe(
                'What to do when the inventory is full. "drop" drops the fish and keeps fishing. "stop" ends the run done ("inventory full: N fish") holding them, e.g. to feed a cooking task.',
            ),
        fallback: z
            .enum(METHOD_NAMES)
            .optional()
            .describe(
                'A second method to fish while no spot of `method` is fishable in the area. A spot of `method` coming back is taken as soon as the current catch lands. It only helps where the two methods use different spot types in the area.',
            ),
        tick3: z
            .boolean()
            .default(false)
            .describe(
                'Roll every 3 ticks (harpoon 6 and lure 5 otherwise): a knife is used on a log in the ticks the spot is clicked, and the cut is dropped. Needs a knife and a plain Logs in the inventory; a cut that slips through uses one up, and with none left it fishes normally.',
            ),
    })
    .refine(p => p.fallback === undefined || p.fallback !== p.method, {
        message: 'fallback must differ from method',
        path: ['fallback'],
    });

type FishingParams = z.infer<typeof Params>;
interface FishingMemory extends BeatMemory {
    /** The tick the bot first found no spot to fish, until it finds one again. */
    noSpotSinceTick: number | null;
    /** Idle ticks and the ones with a spot in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
    /** The spot the bot is fishing, while its last send landed: the server keeps fishing without a resend. */
    fishing: { index: number; x: number; z: number } | null;
    /** The method last cast, to log a switch between `method` and `fallback`. */
    active: MethodName | null;
    /** The spot the last tick3 beat clicked. */
    beatSpot: FishingMemory['fishing'];
    /** Fishing XP at the last cast that came to nothing. */
    missXp: number;
}
type Ctx = TaskContext<FishingParams, FishingMemory>;

/** Fish landed since the last cast that came to nothing (the tick3 beats land theirs outside `fish`) start its counts again. */
function clearIfLanded(ctx: Ctx) {
    const xp = findSkill(ctx.state(), 'Fishing')?.experience ?? 0;
    if (xp > ctx.memory.missXp) {
        FISH_FAILS.clear(ctx);
        ctx.streak('spotMoves').reset();
    }
    ctx.memory.missXp = xp;
}

/** The methods the task fishes, in preference order: `method`, then `fallback`. */
const kinds = (params: FishingParams): MethodName[] =>
    params.fallback && params.fallback !== params.method ? [params.method, params.fallback] : [params.method];
const allFish = (params: FishingParams): RegExp[] => kinds(params).flatMap(k => [...METHODS[k].fish]);
const fishHeld = (ctx: Ctx) => countAny(ctx.state(), allFish(ctx.params));
const fullWithoutFish = (ctx: Ctx) => ({
    fail: `inventory full with no ${kinds(ctx.params).join('/')} fish`,
});

/** Why the bot can't fish now (no tool, no bait for `method` or `fallback`), or null. */
function missingSupply(ctx: Ctx): string | null {
    const inv = ctx.state().inventory;
    for (const k of kinds(ctx.params)) {
        const { tool, toolName, bait }: Method = METHODS[k];
        if (!inv.some(i => tool.test(i.name))) return `no ${toolName} in inventory`;
        if (bait && !inv.some(i => bait.item.test(i.name))) return `no ${bait.name} in inventory`;
    }
    return null;
}

/** `last`'s spot among `spots`, if it is still on its tile. */
function sameSpot(spots: NearbyNpc[], last: FishingMemory['fishing']): NearbyNpc | undefined {
    return last
        ? spots.find(n => {
              const t = tileOf(n);
              return n.index === last.index && t.x === last.x && t.z === last.z;
          })
        : undefined;
}

/** The spot to fish among `spots`: `last` while it holds its tile (`held`), else the nearest. */
function pickSpot(spots: NearbyNpc[], last: FishingMemory['fishing']) {
    const held = sameSpot(spots, last);
    return { spot: held ?? [...spots].sort((a, b) => a.distance - b.distance)[0], held: !!held };
}

/** Records the method being fished, logging a switch between `method` and `fallback`. */
function* noteMethod(ctx: Ctx, kind: MethodName): Op<void> {
    const mem = ctx.memory;
    if (mem.active === kind) return;
    if (mem.active !== null || kind !== ctx.params.method) yield* log(`fishing ${kind}`);
    mem.active = kind;
}

/** A spot of method `kind` the bot can reach, wherever it is. */
function ofMethod(kind: MethodName): (npc: NearbyNpc) => boolean {
    const m = METHODS[kind];
    return n =>
        SPOT_NAME.test(n.name) &&
        !WHIRLPOOL_IDS.has(n.id) &&
        n.reachable !== false &&
        n.options.some(o => m.option.test(o)) &&
        n.options.some(o => m.otherOption.test(o));
}

/** A spot of method `kind` the bot can fish now, inside the area. */
function fishable(params: FishingParams, kind: MethodName): (npc: NearbyNpc) => boolean {
    const ok = ofMethod(kind);
    return n => ok(n) && inArea(params.area, tileOf(n));
}

/** The method to fish now: the first of `kinds` with a fishable spot in view, and those spots; none if no kind has one. */
function pickKind(ctx: Ctx): { kind: MethodName; spots: NearbyNpc[] } | null {
    for (const kind of kinds(ctx.params)) {
        const spots = ctx.state().nearbyNpcs.filter(fishable(ctx.params, kind));
        if (spots.length > 0) return { kind, spots };
    }
    return null;
}

/** The spot to fish now has a beat (or there is none, which the beat step waits out). */
const hasBeat = (ctx: Ctx) => {
    const kind = pickKind(ctx)?.kind;
    return kind === undefined || BEAT_PERIOD[kind] !== undefined;
};

/** No spot of the kind in reach: wait, failing after NO_SPOT_GIVE_UP_TICKS with none. */
function* waitForSpot(ctx: Ctx): Op<Outcome> {
    const isFishable = kinds(ctx.params).map(k => fishable(ctx.params, k));
    const ofKinds = kinds(ctx.params).map(ofMethod);
    const outsideKinds = kinds(ctx.params).map(k => ({ k, ok: ofMethod(k) }));
    return yield* waitForRespawn(ctx, {
        since: { get: () => ctx.memory.noSpotSinceTick, set: t => (ctx.memory.noSpotSinceTick = t) },
        giveUpTicks: NO_SPOT_GIVE_UP_TICKS,
        label: 'fishing spot',
        until: s => s.nearbyNpcs.some(n => isFishable.some(f => f(n))),
        log: `no ${kinds(ctx.params).join('/')} fishing spot available, waiting`,
        watch: ctx.memory.areaWatch,
        seen: s =>
            outsideSighting(
                s,
                ctx.params.area,
                s.nearbyNpcs
                    .filter(n => ofKinds.some(ok => ok(n)))
                    .map(n => ({ name: n.name, ...tileOf(n), distance: n.distance })),
                () => true,
            ),
        target: `${kinds(ctx.params).join('/')} fishing spot`,
        area: ctx.params.area,
        areaSuffix: end => {
            for (const n of end.nearbyNpcs) {
                const hit = outsideKinds.find(o => o.ok(n));
                if (hit) return `; ${hit.k} spot exists outside area at (${tileOf(n).x},${tileOf(n).z})`;
            }
            return '';
        },
    });
}

export default defineTask({
    name: 'fishing',
    description:
        'Fishes at fishing spots with one `method`, repeating until stopped. ' +
        'Spots hop every 112-212 s and it follows them. ' +
        'With a small `area` the spot can be away from it for up to ~3.5 minutes per hop, and the task waits for it, failing ' +
        `("area depleted", naming a spot visible outside the area) only after ${ticksToSeconds(NO_SPOT_GIVE_UP_TICKS)} s with none. ` +
        'It also fails when the bait runs out. ' +
        `\`tick3\` beats end after ${BEAT_DRY_TICKS} dry ticks, or when harpoon beats gain nothing over plain fishing. ` +
        `${UNDER_ATTACK_NOTE} ` +
        'Refuses areas reaching the Wilderness.',
    rules: [
        '`fallback` must differ from `method`.',
        'The tool and any bait of `method` and of `fallback` must be in the inventory (worn does not count); bait is used up one per catch.',
        'The base Fishing level must reach that of `method` and of `fallback`.',
        `\`tick3\` uses a knife and a plain Logs from the inventory (without both the run fishes the normal way), and takes ${Object.keys(BEAT_PERIOD).join(' or ')} as \`method\`; a \`fallback\` without a beat (shark) is fished the normal way.`,
    ],
    spots: [
        'Fishing Guild (live-tested at Fishing 68): Net/Harpoon spot near (2605,3418).',
        'Catherby (seen only in a run log): method harpoon, fallback shark, since the Cage/Harpoon spot is often away while the Net/Harpoon ones are not.',
        'Draynor Village Net/Bait spots: `area` {x:3086,z:3227,radius:2} (dark wizards attack at the northern tiles).',
    ],
    params: Params,
    diagnostics: ctx => areaWatchReport(ctx.memory.areaWatch, ctx.params.area),
    memory: (): FishingMemory => ({
        noSpotSinceTick: null,
        areaWatch: newAreaWatch(),
        fishing: null,
        active: null,
        beatSpot: null,
        missXp: 0,
        beats: null,
        beatsOver: false,
    }),
    // Fishing re-sends an interaction that would cancel auto-retaliate, so a bot under attack must not.
    guards: [underAttackGuard],
    stepTimeoutMs: NO_SPOT_STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const refused = missingSupply(ctx);
        if (refused) return refused;
        const s = ctx.state();
        if (ctx.params.tick3 && !BEAT_PERIOD[ctx.params.method])
            return `tick3 works ${Object.keys(BEAT_PERIOD).join(', ')}, not ${ctx.params.method}`;
        for (const k of kinds(ctx.params)) {
            const low = refuseSkillLevel(s, 'Fishing', METHODS[k].level, k);
            if (low) return low;
        }
        return refuseArea(ctx.params.area);
    },

    steps: [
        {
            name: 'no-supplies',
            when: ctx => missingSupply(ctx) !== null,
            // `when` held a tick ago, so a reason exists; the fallback only satisfies the type.
            run: ctx => ({ fail: missingSupply(ctx) ?? 'no supplies' }),
        },
        stopWhenFullStep('fish', fishHeld, fullWithoutFish),
        {
            name: 'drop-fish',
            when: ctx => ctx.params.onFull === 'drop' && ctx.inventoryFull(),
            *run(ctx) {
                if (fishHeld(ctx) === 0) return fullWithoutFish(ctx);
                ctx.memory.fishing = null;
                let dropped = 0;
                let problem = '';
                for (const kind of allFish(ctx.params)) {
                    if (countItems(ctx.state(), kind) === 0) continue;
                    const r = yield* drop(ctx, kind);
                    if (r.ok) dropped += r.slotsDropped;
                    else problem = r.message;
                }
                if (ctx.inventoryFull())
                    return { fail: `inventory still full after dropping fish (${problem || `dropped ${dropped}`})` };
            },
        },
        returnToAreaStep<FishingParams>(params => params.area),
        {
            name: 'fish-tick3',
            when: ctx => ctx.params.tick3 && beatWith(ctx.memory, ctx.state()) !== null && hasBeat(ctx),
            *run(ctx) {
                const picked = pickKind(ctx);
                const items = beatWith(ctx.memory, ctx.state());
                // The beats replace any cast under way, so `fish` must click again rather than resume it.
                ctx.memory.fishing = null;
                if (!picked || !items) return yield* waitForSpot(ctx);
                const period = BEAT_PERIOD[picked.kind];
                if (!period) return { fail: `tick3 has no beat for ${picked.kind}` };
                ctx.memory.noSpotSinceTick = null;
                yield* noteMethod(ctx, picked.kind);
                return yield* timedBeat(ctx, {
                    memory: ctx.memory,
                    skill: 'Fishing',
                    what: 'fish',
                    period,
                    items,
                    plain: plainCatches(picked.kind, findSkill(ctx.state(), 'Fishing')?.baseLevel ?? 1),
                    click: () => {
                        const now = pickKind(ctx);
                        if (!now) return null;
                        // Stay with the spot clicked last while it holds its tile, or two at the same range trade places.
                        const { spot } = pickSpot(now.spots, ctx.memory.beatSpot);
                        const match = spot?.optionsWithIndex.find(o => METHODS[now.kind].option.test(o.text));
                        if (!spot || !match) return null;
                        ctx.memory.beatSpot = { index: spot.index, ...tileOf(spot) };
                        const reason = `tick3: ${match.text} ${spot.name}`;
                        return { type: 'interactNpc', npcIndex: spot.index, optionIndex: match.opIndex, reason };
                    },
                });
            },
        },
        {
            name: 'fish',
            when: () => true,
            *run(ctx) {
                const mem = ctx.memory;
                if (ctx.params.tick3 && beatWith(mem, ctx.state()) === null) yield* noteBeatsOver(mem);
                const picked = pickKind(ctx);
                if (!picked) {
                    mem.fishing = null;
                    return yield* waitForSpot(ctx);
                }
                // `spots` are all of one kind; a spot of an earlier kind returning replaces the current one at once.
                const { kind, spots } = picked;
                const m = METHODS[kind];
                // Still fishing the spot the last send started, if it hasn't moved: wait, don't recast.
                const { spot, held: resume } = pickSpot(spots, mem.fishing);
                if (!spot) return yield* waitForSpot(ctx);
                mem.noSpotSinceTick = null;
                yield* noteMethod(ctx, kind);
                // Cut off mid-wait (a guard, a stop): what the server is doing is unknown, so cast again.
                mem.fishing = null;
                const caught = yield* fish(ctx, spot, m.option, m.fish, { resume });
                const moves = ctx.streak('spotMoves');
                if (caught.ok) {
                    FISH_FAILS.clear(ctx);
                    moves.reset();
                    mem.fishing = { index: spot.index, ...tileOf(spot) };
                    return;
                }
                clearIfLanded(ctx);
                // A spot hopping away is how fishing spots work, not a failure, unless it never lets a fish land.
                if (caught.reason === 'spot-moved') {
                    yield* log(caught.message);
                    const at = tileOf(spot);
                    if (moves.add() >= SPOT_MOVE_LIMIT)
                        return {
                            fail: `spot keeps moving/leaving view at (${at.x},${at.z}) (${SPOT_MOVE_LIMIT} times without a catch)`,
                        };
                    return;
                }
                // Cast again at once, not after the whole wait. A catch clears the count; casts that come to nothing are misses.
                if (caught.reason === 'stopped') {
                    yield* log(caught.message);
                    return FISH_FAILS.miss(ctx, caught.message);
                }
                yield* log(`fish failed: ${caught.message}`);
                return FISH_FAILS.miss(ctx, caught.message);
            },
        },
    ],
});
