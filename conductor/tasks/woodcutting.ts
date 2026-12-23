import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { CHOP_OPTION, CHOP_WAIT_TICKS, chop } from '../actions/chop';
import { drop } from '../actions/drop';
import { BEAT_DRY_TICKS, beatWith, noteBeatsOver, timedBeat } from '../actions/tick3';
import type { Op } from '../core/op';
import { AreaSchema, refuseArea } from '../lib/area';
import { counted, gathering, type GatherMemory, nearestTarget } from '../lib/gather';
import { UNDER_ATTACK_NOTE } from '../lib/interrupts';
import { refuseSkillLevel, stopWhenFullStep } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { countItems, TICK_MS } from '../lib/util';

// Each tree drops exactly one log item; dropping by that exact name keeps other *logs items safe.
export const TREES = {
    tree: { pattern: /^tree$/i, level: 1, logs: /^Logs$/i },
    oak: { pattern: /^oak( tree)?$/i, level: 15, logs: /^Oak logs$/i },
    willow: { pattern: /^willow( tree)?$/i, level: 30, logs: /^Willow logs$/i },
    maple: { pattern: /^maple( tree)?$/i, level: 45, logs: /^Maple logs$/i },
    yew: { pattern: /^yew( tree)?$/i, level: 60, logs: /^Yew logs$/i },
    magic: { pattern: /^magic( tree)?$/i, level: 75, logs: /^Magic logs$/i },
} as const;

const AXE = /(^|\s)axe$/i;

/** How long with no tree at all before failing (2 min); above the 120-200 tick normal-tree respawn. */
const NO_TREE_GIVE_UP_TICKS = 300;
/** Consecutive failed chops before the task fails. */
const CHOP_FAIL_LIMIT = 8;
// Nothing changes while a chop times out: CHOP_WAIT_TICKS each.
const CHOP_FAILS = failStreak({
    name: 'chopFails',
    limit: CHOP_FAIL_LIMIT,
    worstTicks: CHOP_WAIT_TICKS,
    what: 'chops',
});

const Params = z.object({
    tree: z
        .enum(['tree', 'oak', 'willow', 'maple', 'yew', 'magic'])
        .default('tree')
        .describe('The kind of tree to chop; only that kind is chopped, and only its logs are dropped by `onFull`.'),
    area: AreaSchema.optional().describe(
        'Where to chop: only trees inside it are chopped, and the bot walks back when further than `radius`. Without it the bot chops wherever it stands.',
    ),
    onFull: z
        .enum(['drop', 'stop'])
        .default('drop')
        .describe(
            'What to do when the inventory is full. "drop" drops the logs and keeps chopping. "stop" ends the run done ("inventory full: N logs") holding them, e.g. to feed fletching or firemaking.',
        ),
    tick3: z
        .boolean()
        .default(false)
        .describe(
            'Roll every 3 ticks instead of 4: each roll a knife is used on a log and the tree clicked in the same tick. Needs a knife and a plain Logs in the inventory; a cut that slips through uses one up, and with none left it chops normally.',
        ),
});

type WoodcuttingParams = z.infer<typeof Params>;
type Ctx = TaskContext<WoodcuttingParams, GatherMemory>;

const logsHeld = (ctx: Ctx) => countItems(ctx.state(), TREES[ctx.params.tree].logs);
const fullWithoutLogs = (ctx: Ctx) => ({ fail: `inventory full with no ${ctx.params.tree} logs` });

/** A tree of the task's kind the bot could chop, wherever it stands. */
function choppable({ tree }: WoodcuttingParams): (loc: NearbyLoc) => boolean {
    const { pattern } = TREES[tree];
    return t => pattern.test(t.name) && t.reachable === true && t.options.some(o => CHOP_OPTION.test(o));
}

/**
 * The roll is 2 ticks after the click lands; the next beat goes the tick after it. A beat a tick late falls back
 * to the plain chop rate for that roll.
 */
const BEAT_PERIOD = 3;

/** One tick3 beat on the nearest tree (actions/tick3.ts). */
function* beatTree(ctx: Ctx, items: NonNullable<ReturnType<typeof beatWith>>): Op<Outcome> {
    const isTree = choppable(ctx.params);
    const nearest = (s: BotWorldState) => nearestTarget(s, isTree, ctx.params.area);
    let clicked: NearbyLoc | undefined;
    return yield* timedBeat(ctx, {
        memory: ctx.memory,
        skill: 'Woodcutting',
        what: `${ctx.params.tree} logs`,
        period: BEAT_PERIOD,
        items,
        click: () => {
            const tree = nearest(ctx.state());
            clicked = tree;
            const op = tree?.optionsWithIndex.find(o => CHOP_OPTION.test(o.text));
            if (!tree || !op) return null;
            const reason = `tick3: ${op.text} ${tree.name}`;
            return { type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: op.opIndex, reason };
        },
        endsFull: ctx.params.onFull === 'stop',
        lost: s =>
            nearest(s) !== undefined && !s.nearbyLocs.some(l => l.x === clicked?.x && l.z === clicked.z && isTree(l)),
    });
}

const trees = gathering<WoodcuttingParams>({
    step: 'chop',
    isTarget: choppable,
    target: ({ tree }) => tree,
    giveUpTicks: () => NO_TREE_GIVE_UP_TICKS,
    waitLabel: 'tree respawn',
    maxGiveUpTicks: NO_TREE_GIVE_UP_TICKS,
    streaks: [CHOP_FAILS],
    *take(ctx, tree) {
        const items = ctx.params.tick3 ? beatWith(ctx.memory, ctx.state()) : null;
        if (items) return yield* beatTree(ctx, items);
        if (ctx.params.tick3) yield* noteBeatsOver(ctx.memory);
        const chopped = yield* chop(ctx, tree, TREES[ctx.params.tree].logs);
        return yield* counted(ctx, CHOP_FAILS, 'chop', chopped, 'felled-by-other');
    },
});

export default defineTask({
    name: 'woodcutting',
    description:
        'Chops the nearest tree of one kind, repeating until stopped. ' +
        `When every tree in reach is a stump it waits up to ${(NO_TREE_GIVE_UP_TICKS * TICK_MS) / 60_000} min for respawns, then fails ` +
        '"area depleted: no reachable <tree> in radius N for Ns" with `area`, "no reachable <tree> nearby for Ns" without. ' +
        `With \`tick3\`, ${BEAT_DRY_TICKS} ticks of beats with no XP put the rest of the run back on the normal way. ` +
        `${UNDER_ATTACK_NOTE} ` +
        'Refuses areas reaching the Wilderness.',
    rules: [
        `Needs an axe in the inventory or worn, and the base Woodcutting level for the tree: ${Object.entries(TREES)
            .map(([tree, t]) => `${tree} ${t.level}`)
            .join(', ')}.`,
        '`tick3` uses a knife and a plain Logs from the inventory (without both the run chops the normal way), and needs a `tree` other than "tree".',
    ],
    spots: [
        '`tick3` measured on the Seers willows (2711,3509), radius 9, at 200 ms: 0.19 logs a tick against 0.14.',
        'Verified: Lumbridge trees, `area` {x:3195,z:3220,radius:12}.',
        'Magic trees at Seers (2698,3396-3398 and 2690-2696,3423-3427), `area` {x:2698,z:3412,radius:26}; Seers bank is the nearest.',
        'Maple and yew: sites are listed in wiki/resources/tree/maple.md and yew.md, none verified yet.',
        'Unverified: Varrock oaks at (3190,3458); Draynor willows at (3087,3235), with dark wizards nearby.',
    ],
    params: Params,
    ...trees.task,
    // Beats with no XP go on for BEAT_DRY_TICKS before the step gives them up.
    silent: [...trees.task.silent, BEAT_DRY_TICKS],

    preflight(ctx) {
        const s = ctx.state();
        if (![...s.inventory, ...s.equipment].some(i => AXE.test(i.name))) return 'no axe in inventory or equipped';
        if (ctx.params.tick3 && ctx.params.tree === 'tree')
            return 'tick3 uses plain Logs on the knife, so it cannot chop them';
        const need = TREES[ctx.params.tree].level;
        return refuseSkillLevel(s, 'Woodcutting', need, ctx.params.tree) ?? refuseArea(ctx.params.area);
    },

    steps: [
        stopWhenFullStep('logs', logsHeld, fullWithoutLogs),
        {
            name: 'drop-logs',
            when: ctx => ctx.params.onFull === 'drop' && ctx.inventoryFull(),
            *run(ctx) {
                if (logsHeld(ctx) === 0) return fullWithoutLogs(ctx);
                const dropped = yield* drop(ctx, TREES[ctx.params.tree].logs);
                if (ctx.inventoryFull()) {
                    const how = dropped.ok ? `dropped ${dropped.slotsDropped}` : dropped.message;
                    return { fail: `inventory still full after dropping logs (${how})` };
                }
            },
        },
        ...trees.steps,
    ],
});
