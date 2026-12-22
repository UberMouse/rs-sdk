import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { closeModalUntil } from '../actions/modal';
import { pickPiece, repair, REPAIR_QUIET_TICKS, REPAIR_SPELL_TICKS } from '../actions/repair';
import { timedOutAdvancing, WALK_MAX_TICKS, walkTo } from '../actions/walk';
import { log, ticks } from '../core/op';
import { UNDER_ATTACK_NOTE, underAttackGuard } from '../lib/interrupts';
import { failStreak, MISSING_WAIT_TICKS, missingTargetStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { findSkill } from '../lib/util';

/** West of the temple, beside its pieces, on the way from Mort'ton. */
export const TEMPLE_STAND = { x: 3503, z: 3316 };
/** Within this many tiles every piece is in view and the client routes to it. */
const TEMPLE_REACH = 10;
const FAIL_LIMIT = 4;
/** `[oploc1,_category_226]`. */
export const TEMPLE_MIN_CRAFTING = 20;
const CLOSE_TICKS = 5;

const WALK_FAILS = failStreak({ name: 'walkFails', limit: 3, worstTicks: WALK_MAX_TICKS });
const REPAIR_FAILS = failStreak({
    name: 'repairFails',
    limit: FAIL_LIMIT,
    worstTicks: REPAIR_QUIET_TICKS + CLOSE_TICKS,
    what: 'clicks on the temple',
});
const MISSING = missingTargetStreak('missing');

const Params = z.object({
    ticks: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
            'End done after this many ticks of repairing (sanctity for the altar); without it only an empty pool ends the run.',
        ),
});

interface Mem {
    /** The tick the first swing was asked for. */
    since: number | null;
    /** The piece under way. */
    piece: { x: number; z: number } | null;
    /** The game said the pool is empty and the pack holds no set to add. */
    spent: boolean;
}
type Ctx = TaskContext<z.infer<typeof Params>, Mem>;
const HAMMER = /^(flamtaer )?hammer$/i;
const craftingXp = (s: BotWorldState) => findSkill(s, 'Crafting')?.experience ?? 0;

export default defineTask({
    name: 'temple',
    description:
        "Repairs the Flamtaer temple north of Mort'ton for Crafting XP, one swing every 4 ticks. " +
        'It walks there, works the unfinished wall pieces first (the altar appears once all are finished) and then reinforces, which pays the same. ' +
        'Each swing that has room in the resource pool adds one set from the pack (1 Plank, 1 Limestone brick, 5 Swamp paste: 800 units); the pool holds 15,000 and outlasts the run. ' +
        'Done with code `pool-empty` when pool and pack are used up. ' +
        UNDER_ATTACK_NOTE,
    rules: [
        `Needs a Flamtaer hammer (worth 40 Crafting levels here) or a Hammer in the inventory, Crafting ${TEMPLE_MIN_CRAFTING}, and Shades of Mort'ton at the stage where Ulsquire was asked about the temple.`,
    ],
    outcomes: { 'pool-empty': 'The resource pool ran out and the pack holds no whole set to add.' },
    spots: ["Razmire in Mort'ton (3489,3296) sells the hammer and the sets (plans/mortton-temple.ts)."],
    params: Params,
    memory: (): Mem => ({ since: null, piece: null, spent: false }),
    stepTimeoutMs: 300_000,
    silent: [WALK_FAILS, REPAIR_FAILS, MISSING, REPAIR_SPELL_TICKS],
    guards: [underAttackGuard],
    // A level-up box: the next click on the wall closes it, in time for the next swing.
    allow: ['dialog'],

    preflight(ctx) {
        const s = ctx.state();
        if (!s.inventory.some(i => HAMMER.test(i.name))) return 'no Flamtaer hammer or Hammer in the inventory';
        const level = findSkill(s, 'Crafting')?.baseLevel ?? 0;
        return level < TEMPLE_MIN_CRAFTING
            ? `the temple needs crafting ${TEMPLE_MIN_CRAFTING}, bot has ${level}`
            : null;
    },

    steps: [
        {
            name: 'finish',
            when: ctx => ctx.memory.spent,
            run: () => ({ done: 'the resource pool is empty', code: 'pool-empty' }),
        },
        {
            name: 'time-up',
            when: ctx =>
                ctx.params.ticks !== undefined &&
                ctx.memory.since !== null &&
                ctx.state().tick - ctx.memory.since >= ctx.params.ticks,
            run: ctx => ({ done: `repaired for ${ctx.params.ticks} ticks` }),
        },
        {
            name: 'walk-to-temple',
            when: ctx => ctx.distanceTo(TEMPLE_STAND.x, TEMPLE_STAND.z) > TEMPLE_REACH,
            *run(ctx) {
                const before = ctx.distanceTo(TEMPLE_STAND.x, TEMPLE_STAND.z);
                const w = yield* walkTo(ctx, TEMPLE_STAND.x, TEMPLE_STAND.z, 2, { level: 0 });
                if (w.ok) {
                    WALK_FAILS.clear(ctx);
                    return;
                }
                yield* log(`walk to the temple failed: ${w.message}`);
                if (timedOutAdvancing(w, before, ctx.distanceTo(TEMPLE_STAND.x, TEMPLE_STAND.z))) return;
                return WALK_FAILS.missWith(ctx, `can't reach the temple (${w.message})`);
            },
        },
        {
            name: 'repair',
            when: () => true,
            *run(ctx: Ctx) {
                const piece = pickPiece(ctx.state(), ctx.memory.piece);
                if (!piece) {
                    const failed = MISSING.missWith(ctx, 'no wall piece of the temple in reach');
                    if (failed) return failed;
                    yield* ticks(MISSING_WAIT_TICKS);
                    return;
                }
                MISSING.clear(ctx);
                ctx.memory.piece = { x: piece.x, z: piece.z };
                ctx.memory.since ??= ctx.state().tick;
                const left = (ctx.params.ticks ?? Infinity) - (ctx.state().tick - ctx.memory.since);
                const xp = craftingXp(ctx.state());
                const r = yield* repair(ctx, piece, Math.min(REPAIR_SPELL_TICKS, left));
                // Clicks that paid before they went quiet (a shade broke in) are no failure in a row.
                if (r.ok || craftingXp(ctx.state()) > xp) REPAIR_FAILS.clear(ctx);
                if (r.ok) return;
                if (r.reason === 'pool-empty') {
                    ctx.memory.spent = true;
                    yield* closeModalUntil(ctx, 'message', s => !s.dialog.isOpen, CLOSE_TICKS);
                    return;
                }
                if (r.reason === 'refused') return { fail: r.message };
                yield* log(`repair stopped: ${r.message}`);
                return REPAIR_FAILS.miss(ctx, r.message);
            },
        },
    ],
});
