import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { INTERACT_WAIT_TICKS, interact } from '../actions/interaction';
import { messageCursor, messageSince } from '../actions/messages';
import { ROUTE_TOO_LONG, timedOutAdvancing, walkTo } from '../actions/walk';
import { log, type Op, type Outcome, wait } from '../core/op';
import { AreaSchema, type Area, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { ItemSpec, itemLabel, itemMatches, matcher, missingItem, patternParam } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { chebyshev } from '../lib/util';

/** Locates that got no hint in a row before the task fails. */
const LOCATE_FAIL_LIMIT = 3;
/** Walks of a hop that failed in a row before the task fails. */
const HOP_WALK_FAIL_LIMIT = 3;
/** One hop's walk: a few tiles, so a stalled one is cut short and the next hint re-aims it. */
const HOP_WALK_TICKS = 40;
/** A hop's route may run this many tiles over twice its length: round a tree, not round a pond. */
const HOP_DETOUR_TILES = 4;
/** The longest route the long-way retry of a hop takes (it is walked HOP_WALK_TICKS at a time). */
const FAR_ROUTE_TILES = 120;
/** Ticks after the stop message the target NPC is given to appear in view. */
export const SPAWN_WAIT_TICKS = 5;
/** Ticks held back from a hop's walk budget for the step's own work after the walk. */
const HOP_RESERVE_TICKS = 2;
/** The step covers one locate wait and one walk with room to spare. */
const STEP_TIMEOUT_MS = 120_000;
/** The hint comes with the next tick; on the tile of the thing hunted there may be none (viking_sigil.rs2 names no direction). */
const ON_IT_WAIT_TICKS = 6;
const LOCATE_FAILS = failStreak({ name: 'locateFails', limit: LOCATE_FAIL_LIMIT, worstTicks: INTERACT_WAIT_TICKS });
// A failed hop tries up to three goals and then the long way, each walk cut at HOP_WALK_TICKS.
const HOP_WALK_FAILS = failStreak({
    name: 'hopWalkFails',
    limit: HOP_WALK_FAIL_LIMIT,
    worstTicks: 4 * HOP_WALK_TICKS,
});
const SILENT = [LOCATE_FAILS, HOP_WALK_FAILS, WALK_TO_AREA_SILENT_TICKS];
/** A step never shrinks below this many tiles. */
const MIN_STEP = 1;

/** The eight compass words of a hint, the direction to walk (+z is north), longest first so "north-west" is not read as "north". */
const COMPASS_HINT = '\\b(?:north-?east|north-?west|south-?east|south-?west|north|south|east|west)\\b';

/** The thing hunted moved off and the hint now points at a new one (the server re-locates it by itself): the step sizes start over. */
const MOVED_OFF = /moved elsewhere/i;

const Params = z.object({
    item: ItemSpec.describe(
        "The inventory item whose option prints the hint (a name or `{ id }`): the Hunters' talisman.",
    ),
    option: patternParam('The item option that asks for a hint, by its text: "Locate".'),
    stop: patternParam('A game message that ends the run done: the target is found ("The Draugen is here").'),
    target: patternParam(
        "An NPC name; the run is done as soon as one stands in view (checked before each locate), even if it is another hunter's.",
    ).optional(),
    step: z
        .number()
        .int()
        .min(MIN_STEP)
        .max(30)
        .default(8)
        .describe('Tiles walked per hop along each compass axis at most.'),
    area: AreaSchema.optional().describe(
        'Stay inside this area: a hop is clipped to it, and a hint that points out of it fails the run. Pass one: without it a hunt can wander far.',
    ),
    guise: z
        .number()
        .int()
        .optional()
        .describe(
            'The id of the NPC the hidden target goes about as: one in view where the hint points is walked to itself. ' +
                "Another player's lies elsewhere and is passed by.",
        ),
    maxHops: z
        .number()
        .int()
        .min(1)
        .default(60)
        .describe('Locate-and-walk hops before the run fails: the hints did not converge.'),
    maxRelocations: z
        .number()
        .int()
        .min(0)
        .default(6)
        .describe('Times the hunted thing may move off before the run fails.'),
});

type LocateParams = z.infer<typeof Params>;
interface Tile {
    x: number;
    z: number;
}
/** A direction: -1, 0 or 1 on each axis. */
type Sign = Tile;
interface LocateMemory {
    /** Current step per axis, in tiles. */
    stepX: number;
    stepZ: number;
    /** The previous hint's direction per axis (-1, 0, 1), null before the first. */
    last: Sign | null;
    relocations: number;
}

type Ctx = TaskContext<LocateParams, LocateMemory>;

/** North is +z and east is +x. A hint with no compass word has no direction. */
export function parseDirection(text: string): Sign | null {
    const t = text.toLowerCase();
    const north = t.includes('north') ? 1 : t.includes('south') ? -1 : 0;
    const east = t.includes('east') ? 1 : t.includes('west') ? -1 : 0;
    return east === 0 && north === 0 ? null : { x: east, z: north };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where a hop of `dir` from (px, pz) lands, clipped to the area. */
function hopTarget(px: number, pz: number, dir: Sign, sx: number, sz: number, area: Area | undefined) {
    const gx = px + dir.x * sx;
    const gz = pz + dir.z * sz;
    if (!area) return { x: gx, z: gz };
    return {
        x: clamp(gx, area.x - area.radius, area.x + area.radius),
        z: clamp(gz, area.z - area.radius, area.z + area.radius),
    };
}

/** The tiles to hop to by `dir` from `from`, the first wanted most: the diagonal hop, then along one axis, in case its tile is blocked (a tree, a fence). */
function hopGoals(from: Tile, dir: Sign, { stepX, stepZ }: LocateMemory, area: Area | undefined): Tile[] {
    const signs = dir.x !== 0 && dir.z !== 0 ? [dir, { x: dir.x, z: 0 }, { x: 0, z: dir.z }] : [dir];
    return signs
        .map(sign => hopTarget(from.x, from.z, sign, stepX, stepZ, area))
        .filter(
            (g, i, all) => (g.x !== from.x || g.z !== from.z) && all.findIndex(h => h.x === g.x && h.z === g.z) === i,
        );
}

/** The hunted thing in its guise, where the hint points. */
function inGuise({ nearbyNpcs }: BotWorldState, guise: number | undefined, from: Tile, dir: Sign): Tile[] {
    const there = nearbyNpcs.find(
        n => n.id === guise && Math.sign(n.x - from.x) === dir.x && Math.sign(n.z - from.z) === dir.z,
    );
    return there ? [{ x: there.x, z: there.z }] : [];
}

const halved = (step: number) => Math.max(MIN_STEP, Math.ceil(step / 2));

/**
 * An axis whose direction flipped since the last hint overshot: its step is halved. The same direction again doubles it
 * back toward `step`. An axis the hint dropped (0) is on the line already.
 */
function noteHint(m: LocateMemory, dir: Sign, step: number): void {
    const next = (was: number, now: number, size: number) =>
        was * now < 0 ? halved(size) : was * now > 0 ? Math.min(step, size * 2) : size;
    if (m.last) {
        m.stepX = next(m.last.x, dir.x, m.stepX);
        m.stepZ = next(m.last.z, dir.z, m.stepZ);
    }
    m.last = dir;
}

const startOver = (m: LocateMemory, step: number) => {
    m.stepX = step;
    m.stepZ = step;
    m.last = null;
};

/**
 * Walks to the first of `goals` a walk gets to, each on a route not much longer than the hop; when only the detour stopped
 * them (a stream with the bridge up the bank), to the first once more by any route up to FAR_ROUTE_TILES.
 */
function* walkHop(ctx: Ctx, from: Tile, goals: readonly Tile[], hop: string): Op<Outcome> {
    let lastFailure = '';
    let detoured = false;
    const spanTo = (goal: Tile) => chebyshev(goal, from);
    const attempts = goals.map(goal => ({ goal, limit: 2 * spanTo(goal) + HOP_DETOUR_TILES }));
    for (let i = 0; i <= attempts.length; i++) {
        const last = i === attempts.length;
        if (last && !detoured) break;
        const { goal, limit } = last ? { goal: goals[0]!, limit: FAR_ROUTE_TILES } : attempts[i]!;
        yield* log(`${hop} from (${from.x},${from.z}) to (${goal.x},${goal.z})${last ? ' by the long way' : ''}`);
        const before = ctx.distanceTo(goal.x, goal.z);
        // Within a tile of the goal is enough (it may be a tree), except for a 1-tile hop, which would never move.
        const w = yield* walkTo(ctx, goal.x, goal.z, spanTo(goal) > 1 ? 1 : 0, {
            maxTicks: HOP_WALK_TICKS,
            maxRouteTiles: limit,
            reserveTicks: HOP_RESERVE_TICKS,
        });
        if (w.ok || timedOutAdvancing(w, before, ctx.distanceTo(goal.x, goal.z))) {
            HOP_WALK_FAILS.clear(ctx);
            return;
        }
        lastFailure = w.message;
        if (w.reason === 'no-path' && ROUTE_TOO_LONG.test(w.message)) detoured = true;
        yield* log(`hop to (${goal.x},${goal.z}) failed (${w.reason}): ${w.message}`);
    }
    // Nowhere to go that way (water, a fence): a shorter hop next time.
    ctx.memory.stepX = halved(ctx.memory.stepX);
    ctx.memory.stepZ = halved(ctx.memory.stepZ);
    return HOP_WALK_FAILS.missWith(ctx, `${HOP_WALK_FAIL_LIMIT} hops in a row could not walk (last: ${lastFailure})`);
}

export default defineTask({
    name: 'locate',
    description:
        "Follows an item's compass hints to a moving target: each hop uses the item's option, reads the game message " +
        'it prints, walks up to `step` tiles that way, then asks again. Done once a message matching `stop` appears, ' +
        'or an NPC matching `target` is in view. An axis whose direction flips between hints halves its step (down to ' +
        '1) and the same direction twice doubles it back, and a diagonal hop whose tile is blocked is tried along one ' +
        'axis, so the walk closes in on the target instead of circling it. Fails after `maxHops` hops, `maxRelocations` ' +
        `moves of the thing hunted, a hint pointing out of \`area\`, or ${LOCATE_FAIL_LIMIT} locates in a row with no ` +
        'hint. Threats on the way are left to the engine guards. Refuses an area reaching the Wilderness.',
    rules: ['Needs `item` held at the start.'],
    spots: [
        'Verified: the Fremennik Trials Hunters\' talisman near Rellekka (Sigli): {"item":"^Hunters\' talisman$","option":"^Locate$","stop":"Draugen is here","target":"^The Draugen$","guise":1280,"area":{"x":2695,"z":3625,"radius":112}}, then run `combat` on "The Draugen" (wiki/quests/fremennik-trials.md).',
    ],
    params: Params,
    memory: (): LocateMemory => ({ stepX: 0, stepZ: 0, last: null, relocations: 0 }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const { item, area } = ctx.params;
        if (!ctx.state().inventory.some(i => itemMatches(item, i))) return missingItem(item, 'locate with');
        return refuseArea(area);
    },

    steps: [
        {
            name: 'in-view',
            when: ctx => {
                const { target } = ctx.params;
                return !!target && ctx.state().nearbyNpcs.some(n => matcher(target).test(n.name));
            },
            run(ctx) {
                const npc = ctx.state().nearbyNpcs.find(n => matcher(ctx.params.target ?? '').test(n.name));
                return { done: `${npc?.name ?? 'the target'} is in view` };
            },
        },
        returnToAreaStep<LocateParams>(params => params.area),
        {
            name: 'hop',
            when: () => true,
            *run(ctx) {
                const p = ctx.params;
                const m = ctx.memory;
                if (m.stepX === 0) startOver(m, p.step);
                const hops = ctx.counter('hops');
                if (hops.add() > p.maxHops)
                    return { fail: `${p.maxHops} hops and the hints have not led to the target` };
                const item = ctx.state().inventory.find(i => itemMatches(p.item, i));
                if (!item) return { fail: missingItem(p.item, 'locate with') };

                const at = ctx.state().player;
                const onIt = ctx
                    .state()
                    .nearbyNpcs.some(n => n.id === p.guise && n.x === at?.worldX && n.z === at.worldZ);
                const cursor = messageCursor(ctx.state());
                const r = yield* interact(ctx, { kind: 'item', item }, matcher(p.option), {
                    expect: new RegExp(`${COMPASS_HINT}|(?:${p.stop})`, 'i'),
                    ...(onIt && { waitTicks: ON_IT_WAIT_TICKS }),
                });
                if (!r.ok) {
                    yield* log(`${p.option} failed (${r.reason}): ${r.message}`);
                    if (r.reason === 'no-option' || r.reason === 'refused' || r.reason === 'cant-reach')
                        return { fail: `${itemLabel(p.item)} ${p.option}: ${r.message}` };
                    if (onIt) return;
                    return LOCATE_FAILS.missWith(
                        ctx,
                        `${LOCATE_FAIL_LIMIT} locates in a row gave no hint (last ${r.reason}: ${r.message})`,
                    );
                }
                LOCATE_FAILS.clear(ctx);
                if (matcher(p.stop).test(r.effect)) {
                    // The thing found spawns with the message; give it a few ticks to show, so a phase after this one sees it.
                    const rx = p.target ? matcher(p.target) : undefined;
                    const seen = rx
                        ? yield* wait('target in view', s => s.nearbyNpcs.some(n => rx.test(n.name)), SPAWN_WAIT_TICKS)
                        : undefined;
                    const shown = seen?.kind === 'met' ? ' (in view)' : '';
                    return { done: `${r.effect} after ${hops.add(0)} hops${shown}` };
                }

                if (messageSince(ctx.state(), cursor, MOVED_OFF)) {
                    m.relocations++;
                    startOver(m, p.step);
                    yield* log(`the target moved off (${m.relocations}); step sizes start over`);
                    if (m.relocations > p.maxRelocations)
                        return { fail: `the target moved off ${m.relocations} times; the hints do not converge` };
                }
                const dir = parseDirection(matcher(COMPASS_HINT).exec(r.effect)?.[0] ?? r.effect);
                if (!dir) return { fail: `no compass direction in ${r.effect}` };

                noteHint(m, dir, p.step);
                const here = ctx.state().player;
                if (!here) return;
                const from = { x: here.worldX, z: here.worldZ };
                const goals = [...inGuise(ctx.state(), p.guise, from, dir), ...hopGoals(from, dir, m, p.area)];
                if (goals.length === 0)
                    return { fail: `${r.effect} points out of the area at (${here.worldX},${here.worldZ})` };

                return yield* walkHop(ctx, from, goals, `hop ${hops.add(0)}: ${r.effect}`);
            },
        },
    ],
});
