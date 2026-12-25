import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { interactLoc } from '../actions/interact';
import { messageCursor, messageSince } from '../actions/messages';
import { WALK_MAX_TICKS, walkTo } from '../actions/walk';
import { type Op, type Outcome, wait } from '../core/op';
import { isAttacked } from '../lib/interrupts';
import { refuseSkillLevel } from '../lib/preflight';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';

const STALL = { name: "Baker's stall", x: 2667, z: 3310 };
const STEAL = /^Steal/i;
/** What the server says of a theft that brought something (thieving.rs2); the animation alone may be a lost one. */
const LOOTED = /^You steal /;
const SEES = 5;

export interface Stand {
    x: number;
    z: number;
    /** The tiles within SEES of it that see it (`o`), north to south; itself `B`. */
    sight: readonly string[];
}
/**
 * Where to steal from, best first. A theft is ignored while the Baker is within 5 tiles in line of sight, and a guard there
 * attacks the thief (stealing.rs2). At the first no guard was seen in 479 ticks of a crowded public market, but the Baker
 * saw it in 54% of them, from the open ground east; in 61% of those neither he nor a guard saw the second, 2 to 3 steps
 * away. The bundled map lacks what blocks sight, so it is written out here (test/tasks/stall.test.ts makes it anew).
 */
export const STANDS: readonly Stand[] = [
    {
        x: 2669,
        z: 3310,
        sight: [
            '........o..',
            '........o..',
            '.......oo..',
            '.......o.oo',
            '......ooooo',
            '.....Booooo',
            '......oooo.',
            '.......o.oo',
            '.......oo..',
            '........o..',
            '........o..',
        ],
    },
    {
        x: 2668,
        z: 3312,
        sight: [
            '..ooo.o....',
            '...oooo..o.',
            '...oooo.oo.',
            '...ooooooo.',
            'ooooooooooo',
            'oooooBooooo',
            'oo.......oo',
            '...........',
            '...........',
            '...........',
            '...........',
        ],
    },
];

/** A theft shows within 3 ticks of the click, or not at all. */
const THEFT_TICKS = 3;
/** The loot's message may reach the state a tick after the emptied stall. */
const LOOT_LAG_TICKS = 1;
/** One look at an empty stall, or for a tile nobody sees: it fills in 4 to 8 ticks, the Baker walks on in at most 30. */
const LOOK_TICKS = 40;
/** Thefts in a row that brought nothing: longer than another thief takes to fill his pack several times. */
const LOSSES = failStreak({
    name: 'losses',
    limit: 400,
    worstTicks: THEFT_TICKS + LOOT_LAG_TICKS,
    what: 'thefts that brought nothing',
});
const LOOKS = failStreak({
    name: 'looks',
    limit: 5,
    worstTicks: LOOK_TICKS,
    what: 'looks at a stall not to be robbed',
});
const WALKS = failStreak({ name: 'walks', limit: 5, worstTicks: WALK_MAX_TICKS, what: 'walks to the stall' });

const Params = z.object({
    loot: z.array(z.string().trim().min(1)).min(1).describe('The items counted, by exact name.'),
    count: z
        .number()
        .int()
        .min(1)
        .max(28)
        .describe('Done once this many of them are held together, or the pack is full.'),
    escape: z
        .boolean()
        .default(false)
        .describe('Start, and try on, under attack: for a bot with nothing to eat and no other food to get.'),
});
type Ctx = TaskContext<z.infer<typeof Params>>;

const isWatcher = /^(Baker|Guard)$/;
/** Whether the Baker or a guard would see a thief at `stand`. */
export const seen = (s: BotWorldState, { x, z: sz, sight }: Stand): boolean =>
    s.nearbyNpcs.some(n => isWatcher.test(n.name) && /[oB]/.test(sight[SEES - (n.z - sz)]?.[n.x - x + SEES] ?? ''));

const stallIn = (s: BotWorldState): NearbyLoc | undefined =>
    s.nearbyLocs.find(l => l.name === STALL.name && l.x === STALL.x && l.z === STALL.z);
const standOf = (s: BotWorldState) => STANDS.find(t => t.x === s.player?.worldX && t.z === s.player.worldZ);
const attacked = (ctx: Ctx, s: BotWorldState) => !ctx.params.escape && isAttacked(s);
const heldLoot = (s: BotWorldState, loot: readonly string[]) =>
    s.inventory.filter(i => loot.includes(i.name)).reduce((n, i) => n + i.count, 0);

function* rob(ctx: Ctx): Op<Outcome> {
    const s = ctx.state();
    if (attacked(ctx, s)) return { fail: 'under attack: the stall refuses a thief in a fight', code: 'under-attack' };
    const here = standOf(s);
    const stand = here && !seen(s, here) ? here : (STANDS.find(t => !seen(s, t)) ?? here ?? STANDS[0]!);
    if (stand !== here) {
        const r = yield* walkTo(ctx, stand.x, stand.z, 0);
        return r.ok ? WALKS.clear(ctx) : WALKS.missWith(ctx, `cannot get to the stall: ${r.message}`);
    }
    const ready = (n: BotWorldState) => !!stallIn(n) && !seen(n, stand);
    if (!ready(s)) {
        const elsewhere = (n: BotWorldState) => seen(n, stand) && STANDS.some(t => !seen(n, t));
        const over = (n: BotWorldState) => ready(n) || elsewhere(n) || attacked(ctx, n);
        const r = yield* wait('the stall full and nobody looking', over, LOOK_TICKS);
        if (r.kind === 'timeout') return LOOKS.miss(ctx, stallIn(r.state) ? 'the Baker looks on' : 'empty');
        LOOKS.clear(ctx);
    }
    // On the tick it fills: a tick later any other thief is first.
    const now = ctx.state();
    const stall = stallIn(now);
    if (!stall || !ready(now) || attacked(ctx, now)) return;
    const cursor = messageCursor(now);
    const looted = (n: BotWorldState) => messageSince(n, cursor, LOOTED);
    const sent = yield* interactLoc(stall, STEAL);
    if (!sent.ok) return LOSSES.miss(ctx, sent.message);
    yield* wait('the theft', n => !!looted(n) || !stallIn(n), THEFT_TICKS);
    if (!looted(ctx.state()) && !stallIn(ctx.state())) yield* wait('its loot', n => !!looted(n), LOOT_LAG_TICKS);
    if (looted(ctx.state())) {
        ctx.counter('stolen').add();
        return LOSSES.clear(ctx);
    }
    ctx.counter(stallIn(ctx.state()) ? 'refused' : 'lost').add();
    return LOSSES.miss(ctx, stallIn(ctx.state()) ? 'refused' : 'another thief was first');
}

export default defineTask({
    name: 'stall',
    description:
        "Steals food from the Baker's stall in East Ardougne (the one at 2667,3310) until `count` of `loot` are held or the pack is full. " +
        'It stands where neither the Baker nor a guard sees it, of two tiles, waits for the stall to fill and clicks on that tick. ' +
        'A theft another thief was first at is tried again.',
    rules: ['Thieving 5.', 'Never trade with the Baker within 1,500 ticks of a theft: he calls the guards.'],
    outcomes: { 'under-attack': 'the bot is in a fight, in which the stall refuses every theft' },
    params: Params,
    startInCombat: params => params.escape,
    keepGoingWithoutFood: () => true,
    silent: [LOSSES, LOOKS, WALKS],
    preflight: ctx => refuseSkillLevel(ctx.state(), 'Thieving', 5, STALL.name),
    steps: [
        {
            name: 'enough',
            when: ctx => ctx.inventoryFull() || heldLoot(ctx.state(), ctx.params.loot) >= ctx.params.count,
            run: ctx => ({ done: `${heldLoot(ctx.state(), ctx.params.loot)} held` }),
        },
        { name: 'steal', when: () => true, run: rob },
    ],
});
