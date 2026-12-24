import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { type ObstacleTry, tileOf, tryObstacle } from '../actions/try-obstacle';
import { dialogSince, messageCursor } from '../actions/messages';
import { log, type Op, send, ticks, wait } from '../core/op';
import type { Tile } from '../lib/connectors';
import type { Crossing } from '../lib/crossing-ways';
import { FOREST, inIsafdar, isDense, pitExit, trapBetween } from '../lib/isafdar';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { chebyshev } from '../lib/util';

/** The longest script of a crossing, and the walk to it. */
const CROSSING_WAIT_TICKS = 14;
/** One click goes this far at the most, and the next goes out this near its end: the run never stops. */
const HOP_TILES = 18;
const NEXT_AT = 3;
/** Beside a trap the box of a click must be clear of it by this much, or the click is a step or two. */
const TRAP_MARGIN = 2;
const STILL_TICKS = 3;
const SCOUT_TILES = 3;
/** From the first scout's coming to the last words of the two who shoot him. */
const SCOUTS_TICKS = 40;
const SCOUTED = /speak with Lord Iorwerth/;
const SPOT_TOLERANCE = 1;

/** A stick trap sprung, or one that turned the bot back. */
const MISSED = /You set off the trap as you pass/i;
const SHUT = /can see no way to get past|need to be level \d+ agility/i;

const TRIES = failStreak({ name: 'tries', limit: 25, worstTicks: CROSSING_WAIT_TICKS, what: 'tries' });
const HELD = failStreak({ name: 'held', limit: 12, worstTicks: 2, what: 'clicks dropped' });
const NOTHING_DONE = failStreak({ name: 'nothing', limit: 5, worstTicks: CROSSING_WAIT_TICKS, what: 'clicks' });

const Params = z.object({
    spot: z
        .object({
            x: z.number().int().describe('World x of the tile.'),
            z: z.number().int().describe('World z of the tile.'),
        })
        .describe('The tile to walk to, anywhere in Isafdar; it must be open ground.'),
    within: z.number().int().min(0).max(15).default(SPOT_TOLERANCE).describe('How near counts as there.'),
    dense: z
        .boolean()
        .default(true)
        .describe('Whether the dense forest lets the bot through: only once the elf tracker has told how (Regicide).'),
    scouts: z
        .boolean()
        .default(false)
        .describe(
            'Stand still for the scouts who come up to the bot on its first way through (Regicide): a step closes their talk.',
        ),
});
type Params = z.infer<typeof Params>;
interface Memory {
    falls: number;
    misses: number;
    /** The scouts have been stood still for. */
    scouts: boolean;
}
type Ctx = TaskContext<Params, Memory>;

/** The scouts come up to the bot itself; another player's do not. */
const scoutsCome = (ctx: Ctx) =>
    ctx.params.scouts &&
    !ctx.memory.scouts &&
    ctx.state().nearbyNpcs.some(n => n.name === 'Idris' && n.distance <= SCOUT_TILES);
const inPit = (s: BotWorldState) => pitExit(tileOf(s)) !== undefined;
const spotOf = (ctx: Ctx): Tile => ({ level: 0, ...ctx.params.spot });
const wayFrom = (ctx: Ctx, at: Tile) => FOREST.way(at, spotOf(ctx), c => ctx.params.dense || !isDense(c));

/**
 * Runs the plain stretch to `to`, click by click along the way that keeps off the traps: over ground with one near, the
 * client would choose its own.
 */
function* run(ctx: Ctx, to: Tile, within: number): Op<Outcome> {
    const path = FOREST.path(tileOf(ctx.state()), to);
    if (!path) return NOTHING_DONE.miss(ctx, `no plain walk to (${to.x}, ${to.z})`);
    let i = 0;
    let target = 0;
    let still = 0;
    while (chebyshev(path[i]!, to) > within) {
        if (target === 0 || target - i <= NEXT_AT || still >= STILL_TICKS) {
            let next = i + 1;
            for (let n = Math.min(path.length - 1, i + HOP_TILES); n > i + 1; n--)
                if (!trapBetween(path[i]!, path[n]!, n - i > 2 ? TRAP_MARGIN : 0)) {
                    next = n;
                    break;
                }
            if (next !== target || still >= STILL_TICKS) {
                target = next;
                const t = path[target]!;
                yield* send({
                    type: 'walkTo',
                    x: t.x,
                    z: t.z,
                    running: true,
                    reason: `through the forest to (${to.x}, ${to.z})`,
                });
            }
        }
        yield* ticks(1);
        if (scoutsCome(ctx)) return;
        const at = tileOf(ctx.state());
        const on = path.findIndex((t, n) => n >= i && n <= target && chebyshev(t, at) === 0);
        const near = on >= 0 ? on : path.findIndex((t, n) => n >= i && n <= target + 1 && chebyshev(t, at) <= 1);
        if (near < 0) return; // knocked off the path or down a pit: planned anew from there
        still = near > i ? 0 : still + 1;
        i = near;
        if (still > 2 * STILL_TICKS) return NOTHING_DONE.miss(ctx, `the bot stands still at (${at.x}, ${at.z})`);
    }
    NOTHING_DONE.clear(ctx);
}

function* attempt(ctx: Ctx, o: Pick<ObstacleTry, 'loc' | 'on' | 'does' | 'from' | 'through'>): Op<Outcome> {
    const r = yield* tryObstacle(ctx, { ...o, missed: MISSED, shut: SHUT, waitTicks: CROSSING_WAIT_TICKS });
    if (r.kind === 'nearer') return;
    if (r.kind === 'through') {
        TRIES.clear(ctx);
        HELD.clear(ctx);
        NOTHING_DONE.clear(ctx);
        return;
    }
    if (r.kind === 'shut') return { fail: r.says, code: 'shut' };
    if (r.kind === 'dropped') return HELD.miss(ctx, r.says);
    if (r.kind === 'nothing') return NOTHING_DONE.miss(ctx, r.says);
    ctx.memory.misses++;
    yield* ticks(1);
    return TRIES.miss(ctx, r.says);
}

function* cross(ctx: Ctx, c: Crossing): Op<Outcome> {
    if (chebyshev(tileOf(ctx.state()), c.from) > 0) return yield* run(ctx, c.from, 0);
    const over = (s: BotWorldState) => chebyshev(tileOf(s), c.to) === 0 || inPit(s);
    return yield* attempt(ctx, {
        loc: c.loc,
        on: c.on,
        does: new RegExp(`^${c.does}$`, 'i'),
        from: c.from,
        through: over,
    });
}

function* climbOut(ctx: Ctx): Op<Outcome> {
    ctx.memory.falls++;
    const at = tileOf(ctx.state());
    const to = pitExit(at)!;
    yield* log(`pit: out to (${to.x}, ${to.z})`);
    return yield* attempt(ctx, {
        loc: 'regicide_trap_hand_holds',
        on: [at.x, at.z],
        does: /^climb/i,
        from: at,
        through: s => inIsafdar(tileOf(s)),
    });
}

export default defineTask({
    name: 'isafdar',
    description:
        'Walks through Isafdar, the elven forest, from wherever in it the bot stands to a tile. It keeps off the leaf pits, stick traps and tripwires, crosses the logs and the dense forest, jumps the pits, climbs out of one it fell into, and takes a stick trap or a tripwire only where no other way goes. ' +
        'Done `there`. Fails where no way leads (`no-way`), outside the forest (`outside`), and where the forest does not let the bot through (`shut`). ' +
        'It takes damage on the way and eats only through the low-HP guard: the plan sees to the food.',
    rules: [
        'Agility 56 for the dense forest and 45 for the logs; the dense forest also needs Regicide at the second talk with the elf tracker (`dense: false` before it).',
        'Dire Wolves (level 88) and elf warriors attack on sight; the walk runs on under attack.',
    ],
    outcomes: {
        there: 'The bot stands within `within` tiles of `spot`.',
        'no-way': 'No way leads from here to `spot`.',
        outside: 'The bot is not in Isafdar.',
        shut: 'The dense forest or a log does not let the bot through: the quest or its Agility is not far enough.',
    },
    spots: ['The way out of the Underground Pass, past the Well of Voyage, comes out at (2312,3216).'],
    params: Params,
    memory: (): Memory => ({ falls: 0, misses: 0, scouts: false }),
    startInCombat: () => true,
    handsOver: () => true,
    diagnostics: ctx => ({ diagnostics: { ...ctx.memory } }),
    silent: [TRIES, HELD, NOTHING_DONE, SCOUTS_TICKS + CROSSING_WAIT_TICKS],
    stepTimeoutMs: 180_000,
    steps: [
        {
            name: 'scouts',
            when: scoutsCome,
            *run(ctx) {
                ctx.memory.scouts = true;
                const cursor = messageCursor(ctx.state());
                const said = (s: BotWorldState) => dialogSince(s, cursor, SCOUTED) !== null;
                const w = yield* wait('the scouts', said, SCOUTS_TICKS);
                if (w.kind === 'met') yield* wait('their last page', s => !s.dialog.isOpen, CROSSING_WAIT_TICKS);
                yield* log(`scouts: ${w.kind === 'met' ? 'heard' : 'gone with nothing said'}`);
            },
        },
        { name: 'pit', when: ctx => inPit(ctx.state()), run: climbOut },
        {
            name: 'there',
            when: ctx => {
                const at = tileOf(ctx.state());
                return chebyshev(at, spotOf(ctx)) <= ctx.params.within && FOREST.same(at, spotOf(ctx));
            },
            run: ctx => ({
                done: `in reach of (${ctx.params.spot.x}, ${ctx.params.spot.z}), hp ${ctx.state().player!.hp}`,
                code: 'there',
            }),
        },
        {
            name: 'on',
            when: ctx => inIsafdar(tileOf(ctx.state())),
            *run(ctx) {
                const at = tileOf(ctx.state());
                const way = wayFrom(ctx, at);
                if (!way)
                    return {
                        fail: `no way from (${at.x}, ${at.z}) to (${ctx.params.spot.x}, ${ctx.params.spot.z})`,
                        code: 'no-way',
                    };
                const [next] = way.over;
                return yield* next ? cross(ctx, next) : run(ctx, spotOf(ctx), ctx.params.within);
            },
        },
        {
            name: 'outside',
            when: () => true,
            *run(ctx) {
                // a script that carries the bot over a crossing or out of a pit
                const w = yield* wait('the forest', s => inIsafdar(tileOf(s)) || inPit(s), 10);
                if (w.kind !== 'timeout') return;
                const { x, z: worldZ, level } = tileOf(ctx.state());
                return { fail: `(${x}, ${worldZ}, ${level}) is not in Isafdar`, code: 'outside' };
            },
        },
    ],
});
