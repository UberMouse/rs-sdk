// Not ported: sdk/actions.ts has no skill-clock method; closest upstream is fletchLogs @ 4c2069cc0.
// 3-tick gathering (learnings/fletching.md). A knife on a log and the make menu's "Make 1" set the shared
// %action_delay to map_clock + 2 when it has run out (skill_fletching/scripts/cut_logs.rs2) and queue the cut for
// when it runs out again; a gathering click on the tick the clock equals map_clock rolls. A closeModal before then
// drops the queued cut (CloseModalHandler -> closeModal -> weakQueue.clear), also when the click that follows is
// refused (a felled tree, a moving spot). The sends go out one after another, the menu unseen: the server handles
// them in order, 3 or 4 of them under its 5 packets a tick. Sends that reach the server bunched up or late (a
// loaded machine) can still let a cut land, so carry spare logs. The op sends and waits for nothing: the caller
// keeps the beat.
import type { BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, send } from '../core/op';

/** skill_multi3:make1_a, the arrow shafts button (server/content/pack/interface.pack). */
export const SHAFTS_MAKE_ONE = 8889;
/** The only log used: its menu's first button is arrow shafts, level 1 Fletching. */
export const BEAT_LOG = /^logs$/i;
const KNIFE = /^knife$/i;

/**
 * How long beats may go without XP before a task gives up: 200 rolls, so even a 1-in-10 roll has under a
 * 1e-9 chance of going that long by luck.
 */
export const BEAT_DRY_TICKS = 600;

/** The knife and the log a beat needs, or null when either is missing. */
export function beatItems(s: BotWorldState): { knife: InventoryItem; log: InventoryItem } | null {
    const knife = s.inventory.find(i => KNIFE.test(i.name));
    const log = s.inventory.find(i => BEAT_LOG.test(i.name));
    return knife && log ? { knife, log } : null;
}

/** When the beats last gained XP, and on which tick the last beat went. */
export interface BeatProgress {
    xp: number;
    gainTick: number;
    beatTick: number;
}

/**
 * Records a beat on `tick` and says whether the beats have gone BEAT_DRY_TICKS without XP. A gap between
 * beats (a drop, a wait for a respawn) starts the count again.
 */
export function beatIsDry(memory: { beats: BeatProgress | null }, xp: number, tick: number): boolean {
    const b = memory.beats;
    const fresh = !b || xp > b.xp || tick - b.beatTick > BEAT_GAP_TICKS;
    memory.beats = { xp, gainTick: fresh ? tick : b.gainTick, beatTick: tick };
    return tick - memory.beats.gainTick >= BEAT_DRY_TICKS;
}
/** Ticks between two beats beyond which they are not one run of beats. */
const BEAT_GAP_TICKS = 10;

/**
 * Sets the skill clock, drops the cut, then sends `click` when it returns an action: it is asked after the
 * knife's sends, so it sees what arrived meanwhile (a tree's stump can trail the tick it fell on).
 */
export function* beat(items: { knife: InventoryItem; log: InventoryItem }, click: () => BotAction | null): Op<void> {
    const used = yield* send({
        type: 'useItemOnItem',
        sourceSlot: items.knife.slot,
        targetSlot: items.log.slot,
        reason: 'tick3: knife on log',
    });
    if (used.success) {
        yield* send({ type: 'clickComponent', componentId: SHAFTS_MAKE_ONE, reason: 'tick3: make 1' });
        yield* send({ type: 'closeModal', reason: 'tick3: drop the cut' });
    }
    const then = click();
    if (then) yield* send(then);
}
