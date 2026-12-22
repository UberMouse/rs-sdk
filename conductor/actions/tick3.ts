// Not ported: sdk/actions.ts has no skill-clock method; closest upstream is fletchLogs @ 4c2069cc0.
// 3-tick gathering (learnings/fletching.md). A knife on a log and the make menu's "Make 1" set the shared
// %action_delay to map_clock + 2 when it has run out (skill_fletching/scripts/cut_logs.rs2) and queue the cut for
// when it runs out again; a gathering click on the tick the clock equals map_clock rolls. A closeModal before then
// drops the queued cut (CloseModalHandler -> closeModal -> weakQueue.clear), also when the click that follows is
// refused (a felled tree, a moving spot). The sends go out one after another, the menu unseen: the server handles
// them in order, 3 or 4 of them under its 5 packets a tick. Sends that reach the server bunched up or late (a
// loaded machine) can still let a cut land, so carry spare logs. `beat` sends and waits for nothing; `timedBeat`
// waits out the beat and gives the beats up after a run of dry ones.
import type { BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { log, type Op, send, wait } from '../core/op';
import { findSkill } from '../lib/util';
import type { ActionContext } from './context';
import { CANT_REACH, messageCursor, messageSince } from './messages';

/** Ticks between the beats of a method that rolls once a beat (the roll is 2 ticks after the click lands). */
export const BEAT_ROLL_TICKS = 3;
/** skill_multi3:make1_a, the arrow shafts button (server/content/pack/interface.pack). */
export const SHAFTS_MAKE_ONE = 8889;
/** The only log used: its menu's first button is arrow shafts, level 1 Fletching. */
export const BEAT_LOG = /^logs$/i;
const KNIFE = /^knife$/i;

/**
 * How long beats may go without XP before a task gives up: 200 rolls. A 1-in-10 roll goes that long by luck
 * under once in 1e9; a 1-in-40 one (magic with a bronze axe) under once in 100, which is still no tighter than
 * the plain chop's fail streak.
 */
export const BEAT_DRY_TICKS = 600;

/**
 * The same for beats that go every tick: a link too slow for one tick a beat (a round trip of about 300 ms at
 * 400 ms ticks) gains next to nothing, and the fall back to the normal way should come sooner.
 */
export const EVERY_TICK_DRY_TICKS = 300;

/** The knife and the log a beat needs, or null when either is missing. */
export function beatItems(s: BotWorldState): { knife: InventoryItem; log: InventoryItem } | null {
    const knife = s.inventory.find(i => KNIFE.test(i.name));
    const plain = s.inventory.find(i => BEAT_LOG.test(i.name));
    return knife && plain ? { knife, log: plain } : null;
}

/** When the beats last gained XP, on which tick the last beat went, and the last send or click refused since. */
export interface BeatProgress {
    xp: number;
    gainTick: number;
    beatTick: number;
    refused?: string;
}

/** What a task that beats keeps in its memory. */
export interface BeatMemory {
    /** The run of tick3 beats under way. */
    beats: BeatProgress | null;
    /** The run has logged that it beats no more. */
    beatsOver: boolean;
    /** The beats went dry: the rest of the run goes the normal way. */
    beatsDry?: boolean;
}

/** What to beat with: null without a knife and Logs, and once the run's beats have gone dry. */
export const beatWith = (memory: BeatMemory, s: BotWorldState) => (memory.beatsDry ? null : beatItems(s));

/**
 * Records a beat on `tick` and says whether the beats have gone `dryTicks` without XP. A gap between
 * beats (a drop, a wait for a respawn) starts the count again.
 */
export function beatIsDry(
    memory: { beats: BeatProgress | null },
    xp: number,
    tick: number,
    dryTicks: number = BEAT_DRY_TICKS,
): boolean {
    const b = memory.beats;
    const fresh = !b || xp > b.xp || tick - b.beatTick > BEAT_GAP_TICKS;
    memory.beats = {
        xp,
        gainTick: fresh ? tick : b.gainTick,
        beatTick: tick,
        ...(!fresh && b.refused !== undefined && { refused: b.refused }),
    };
    return tick - memory.beats.gainTick >= dryTicks;
}
/** Ticks between two beats beyond which they are not one run of beats. */
const BEAT_GAP_TICKS = 10;

/**
 * Sets the skill clock, drops the cut, then sends `click` when it returns an action: it is asked after the
 * knife's sends, so it sees what arrived meanwhile (a tree's stump can trail the tick it fell on). Returns why
 * the client refused a send, or null when it took them all.
 */
export function* beat(
    items: { knife: InventoryItem; log: InventoryItem },
    click: () => BotAction | null,
): Op<string | null> {
    let refused: string | null = null;
    const used = yield* send({
        type: 'useItemOnItem',
        sourceSlot: items.knife.slot,
        targetSlot: items.log.slot,
        reason: 'tick3: knife on log',
    });
    if (used.success) {
        const made = yield* send({ type: 'clickComponent', componentId: SHAFTS_MAKE_ONE, reason: 'tick3: make 1' });
        const closed = yield* send({ type: 'closeModal', reason: 'tick3: drop the cut' });
        if (!made.success) refused = made.message;
        if (!closed.success) refused = closed.message;
    } else refused = used.message;
    const then = click();
    if (then) {
        const clicked = yield* send(then);
        if (!clicked.success) refused = clicked.message;
    }
    return refused;
}

/**
 * One beat of a task's tick3 step: beats and waits out the `period` ticks to the next one. Once the beats have
 * gone dry it gives them up for the run instead (`beatWith` answers null), so the task goes on the normal way.
 */
export function* timedBeat(
    ctx: ActionContext,
    opts: {
        memory: BeatMemory;
        /** The skill whose XP shows the beats work, and what they gather, for the log. */
        skill: string;
        what: string;
        period: number;
        items: { knife: InventoryItem; log: InventoryItem };
        click: () => BotAction | null;
    },
): Op<undefined> {
    const { memory, period } = opts;
    const before = ctx.state();
    const at = before.tick;
    const dryTicks = period === 1 ? EVERY_TICK_DRY_TICKS : BEAT_DRY_TICKS;
    if (beatIsDry(memory, findSkill(before, opts.skill)?.experience ?? 0, at, dryTicks)) {
        const last = memory.beats?.refused;
        const why = last === undefined ? '' : ` (last refused: ${last})`;
        memory.beatsDry = memory.beatsOver = true;
        yield* log(`tick3: no ${opts.what} in ${dryTicks} ticks of beats${why}, going on the normal way`);
        return;
    }
    const cursor = messageCursor(before);
    let refused = yield* beat(opts.items, opts.click);
    const end = yield* wait('tick3 beat', s => s.tick >= at + period, period * 2);
    refused ??= messageSince(end.state, cursor, CANT_REACH);
    if (refused !== null && memory.beats) memory.beats.refused = refused;
}

/** Says once that a tick3 run has nothing left to beat with and goes on the normal way. */
export function* noteBeatsOver(memory: BeatMemory): Op<void> {
    if (memory.beatsOver) return;
    memory.beatsOver = true;
    yield* log('tick3: no knife or Logs left, going on the normal way');
}
