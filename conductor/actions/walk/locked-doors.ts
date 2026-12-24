// The doors this process's walks found locked: routed around for a while, tried again when no other way is left.
import type { BotWorldState } from '../../../sdk/types';
import type { DoorInfo } from '../paths';
import type { Walk } from './legs';

export const doorKey = (d: DoorInfo) => `${d.level},${d.x},${d.z}`;

/**
 * The doors this process's walks found locked, by player and doorKey, and the tick each was found at. A locked door
 * stays locked, and finding it out again costs the walk to it and the refused open (6-9 ticks); a plan's task runs
 * each walk afresh (one ctx per run), so the memory is the process's, as the SDK's is for its 30 s. It lasts
 * LOCKED_DOOR_TTL_TICKS (a quest or key may open it since), and an entry stamped after the present tick is from an
 * earlier session of the same name and is dropped.
 */
const lockedDoors = new Map<string, Map<string, { door: DoorInfo; tick: number }>>();

/** How long a door found locked is routed around by every walk of the process, in ticks (about 20 minutes). */
export const LOCKED_DOOR_TTL_TICKS = 3000;

/** The doors still known locked for the player in `s`, to start a walk's `avoided` with. */
export function knownLocked(s: BotWorldState): Map<string, DoorInfo> {
    const out = new Map<string, DoorInfo>();
    const known = lockedDoors.get(s.player?.name ?? '');
    if (!known) return out;
    for (const [k, e] of known) {
        if (e.tick <= s.tick && s.tick < e.tick + LOCKED_DOOR_TTL_TICKS) out.set(k, e.door);
        else known.delete(k);
    }
    return out;
}

/** Forgets every remembered locked door (for tests: the memory is the process's). */
export function clearLockedDoors(): void {
    lockedDoors.clear();
}

/**
 * A walk with no way left while it avoids doors remembered from earlier walks: forgets them (memory and this walk's
 * avoided set) so the next route tries them afresh; once per walk. False when there was nothing remembered to retry.
 */
export function retryRemembered(w: Walk): boolean {
    const keys = [...w.remembered].filter(k => w.avoided.has(k));
    w.remembered.clear();
    if (!keys.length) return false;
    const known = lockedDoors.get(w.ctx.state().player?.name ?? '');
    for (const k of keys) {
        w.avoided.delete(k);
        known?.delete(k);
    }
    return true;
}

export function noteLocked(s: BotWorldState, door: DoorInfo): void {
    const name = s.player?.name ?? '';
    let known = lockedDoors.get(name);
    if (!known) lockedDoors.set(name, (known = new Map()));
    known.set(doorKey(door), { door, tick: s.tick });
}
