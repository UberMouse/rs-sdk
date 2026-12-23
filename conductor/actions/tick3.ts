// Not ported: sdk/actions.ts has no skill-clock method; closest upstream is fletchLogs @ 4c2069cc0.
// 3-tick gathering (learnings/fletching.md). A knife on a log and the make menu's "Make 1" set the shared
// %action_delay to map_clock + 2 when it has run out (skill_fletching/scripts/cut_logs.rs2) and queue the cut for
// when it runs out again; a gathering click on the tick the clock equals map_clock rolls. A closeModal before then
// drops the queued cut (CloseModalHandler -> closeModal -> weakQueue.clear), also when the click that follows is
// refused (a felled tree, a moving spot). The sends go out together, the menu unseen: the server handles them in
// order, 3 or 4 of them under its 5 packets a tick. A beat that reaches the server late or split over two ticks (a
// loaded machine, a slow link) can still let a cut land, so carry spare logs. `beat` waits for no tick; `timedBeat`
// waits out the beat and gives the beats up after a run of dry ones.
import type { BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { log, type Op, send, sendAll, wait } from '../core/op';
import { findSkill, INVENTORY_SLOTS } from '../lib/util';
import type { ActionContext } from './context';
import { CANT_REACH, messageCursor, messageSince } from './messages';

/** skill_multi3:make1_a, the arrow shafts button (server/content/pack/interface.pack). */
export const SHAFTS_MAKE_ONE = 8889;
/** The only log used: its menu's first button is arrow shafts, level 1 Fletching. */
export const BEAT_LOG = /^logs$/i;
const KNIFE = /^knife$/i;

/**
 * How long beats may go without XP before they are given up: 200 rolls. A 1-in-10 roll goes that long by luck
 * under once in 1e9; a 1-in-40 one (magic with a bronze axe) under once in 100, which is still no tighter than
 * the plain chop's fail streak.
 */
export const BEAT_DRY_TICKS = 600;

/**
 * Every-tick beats are held to a rate as well: one beat that reaches the server late shares a tick with the next
 * and neither rolls, so a slow or jittery link gets little, not nothing. They must take `CLEARLY_BETTER` times the
 * plain way's catches; once they are `BEHIND_CATCHES` catches short of that (a running total that a good spell
 * pays back, never below 0) they are given up. For harpoon at 99 that is about 140 ticks with no catch and about
 * 600 at the plain rate. A smaller margin also drops good beats on bad luck: at 4 catches, ones running 1.8 times
 * the plain rate last a median of 1,000 ticks.
 */
const CLEARLY_BETTER = 1.25;
const BEHIND_CATCHES = 10;

/** Beats judged against the plain rate since they were last on it or ahead. */
export interface BeatScore {
    xp: number;
    behind: number;
    ticks: number;
    catches: number;
}

/**
 * Scores the `period` ticks since the last beat against `plain` catches a tick (one catch is one rise of `xp`) and
 * returns the score once it is `BEHIND_CATCHES` short, else null.
 */
export function beatIsPoor(memory: { score?: BeatScore }, xp: number, plain: number, period: number): BeatScore | null {
    const s = memory.score;
    if (!s) {
        memory.score = { xp, behind: 0, ticks: 0, catches: 0 };
        return null;
    }
    const caught = xp > s.xp ? 1 : 0;
    s.xp = xp;
    s.behind += CLEARLY_BETTER * plain * period - caught;
    s.ticks += period;
    s.catches += caught;
    if (s.behind <= 0) s.behind = s.ticks = s.catches = 0;
    return s.behind >= BEHIND_CATCHES ? s : null;
}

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
    /** The beats were given up (dry, or no better than the plain way): the rest of the run goes the normal way. */
    beatsDry?: boolean;
    score?: BeatScore;
}

/** What to beat with: null without a knife and Logs, and once the run's beats have been given up. */
export const beatWith = (memory: BeatMemory, s: BotWorldState) => (memory.beatsDry ? null : beatItems(s));

/**
 * Records a beat on `tick` and says whether the beats have gone `BEAT_DRY_TICKS` without XP. A gap between
 * beats (a drop, a wait for a respawn) starts the count again.
 */
export function beatIsDry(memory: { beats: BeatProgress | null }, xp: number, tick: number): boolean {
    const b = memory.beats;
    const fresh = !b || xp > b.xp || tick - b.beatTick > BEAT_GAP_TICKS;
    memory.beats = {
        xp,
        gainTick: fresh ? tick : b.gainTick,
        beatTick: tick,
        ...(!fresh && b.refused !== undefined && { refused: b.refused }),
    };
    return tick - memory.beats.gainTick >= BEAT_DRY_TICKS;
}
/** Ticks between two beats beyond which they are not one run of beats. */
const BEAT_GAP_TICKS = 10;

/**
 * Sets the skill clock, drops the cut, then sends `click` when it returns an action, all in one `sendAll` so the
 * packets leave together: sent one by one each waited for the client's result, which spread a beat over 66 to 89 ms
 * of the server's tick and left the last of them late on a slow link. They go out in the middle of a tick: sent on
 * arrival of its state, 3 beats in 10 reached the public server a tick late, and the catch was 0.39 a beat, not 0.68.
 * `click` is therefore asked before the knife goes out. A refused send holds none of the others back. Returns why the
 * client refused one, or null when it took them all.
 */
export function* beat(
    items: { knife: InventoryItem; log: InventoryItem },
    click: () => BotAction | null,
): Op<string | null> {
    const then = click();
    const [used, made, closed, clicked] = yield* sendAll(
        [
            {
                type: 'useItemOnItem',
                sourceSlot: items.knife.slot,
                targetSlot: items.log.slot,
                reason: 'tick3: knife on log',
            },
            { type: 'clickComponent', componentId: SHAFTS_MAKE_ONE, reason: 'tick3: make 1' },
            { type: 'closeModal', reason: 'tick3: drop the cut' },
            ...(then ? [then] : []),
        ],
        { midTick: true },
    );
    // the click says most about a beat that did nothing; with no knife on the log the menu's sends say nothing
    const told = [clicked, ...(used!.success ? [closed, made] : [used])];
    return told.find(r => r && !r.success)?.message ?? null;
}

/**
 * One beat of a task's tick3 step: beats and waits out the `period` ticks to the next one. Once the beats have gone dry,
 * or fall short of `plain` (the plain way's catches a tick), it gives them up for the run instead (`beatWith` answers
 * null), so the task goes on the normal way.
 *
 * On a slow line a beat leaves before the last one's roll is seen. When that roll, or another player, felled the tree, the
 * beat's click went to a stump: 56 of 1,040 willow beats and 120 of 1,753 yew beats on the public server, 2026-12-23.
 * `lost` sees it in the wait, and the next tree is clicked at once: the skill clock runs whatever is clicked.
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
        /** Chooses the target and clicks it; asked again when `lost` says the one it clicked is gone. */
        click: () => BotAction | null;
        /** The target clicked last is gone, and there is another to click. */
        lost?: (s: BotWorldState) => boolean;
        /** The run ends with the pack full: a beat already out is not waited for. After a drop the next would leave early. */
        endsFull?: boolean;
        plain?: number;
    },
): Op<undefined> {
    const { memory, period } = opts;
    const before = ctx.state();
    const at = before.tick;
    const xp = findSkill(before, opts.skill)?.experience ?? 0;
    const poor = opts.plain === undefined ? null : beatIsPoor(memory, xp, opts.plain, period);
    const dry = beatIsDry(memory, xp, at);
    if (poor || dry) {
        const last = memory.beats?.refused;
        const why = last === undefined ? '' : ` (last refused: ${last})`;
        const seen = poor
            ? `${poor.catches} ${opts.what} in ${poor.ticks} ticks of beats, no clear gain over the plain way`
            : `no ${opts.what} in ${BEAT_DRY_TICKS} ticks of beats`;
        memory.beatsDry = memory.beatsOver = true;
        yield* log(`tick3: ${seen}${why}, going on the normal way`);
        return;
    }
    const cursor = messageCursor(before);
    let refused = yield* beat(opts.items, opts.click);
    const over = (s: BotWorldState) =>
        s.tick >= at + period || (!!opts.endsFull && s.inventory.length >= INVENTORY_SLOTS);
    const gone = (s: BotWorldState) => opts.lost?.(s) ?? false;
    let now = before;
    while (!over(now)) {
        const seen = yield* wait('tick3 beat', s => over(s) || gone(s), at + period * 2 - now.tick);
        now = seen.state;
        if (seen.kind === 'timeout' || over(now)) break;
        const next = opts.click();
        if (!next) break;
        yield* send(next);
    }
    refused ??= messageSince(now, cursor, CANT_REACH);
    if (refused !== null && memory.beats) memory.beats.refused = refused;
}

/** Says once that a tick3 run has nothing left to beat with and goes on the normal way. */
export function* noteBeatsOver(memory: BeatMemory): Op<void> {
    if (memory.beatsOver) return;
    memory.beatsOver = true;
    yield* log('tick3: no knife or Logs left, going on the normal way');
}
