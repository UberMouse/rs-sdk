// Not ported: sdk/actions.ts has no auto-retaliate method; closest upstream is openDoor's send-then-confirm shape @ d898a7f39.
// The click is one of the two `combat_controls` Auto retaliate buttons (player_controls.rs2), which set the value
// rather than toggle it, and also end the player's current interaction. It waits for the state to report the value
// and sends once more if it does not: the server refuses a click while the player is delayed, with no message, and a
// second click of a setting button is harmless.
import { type Op, send, wait } from '../core/op';
import type { Failure } from './context';

export const RETALIATE_ON = 150;
export const RETALIATE_OFF = 151;
export const RETALIATE_TRIES = 2;
export const RETALIATE_TRY_TICKS = 3;
/** The most the waits of one call take. */
export const RETALIATE_WAIT_TICKS = RETALIATE_TRIES * RETALIATE_TRY_TICKS;

export function* setAutoRetaliate(on: boolean): Op<{ ok: true } | Failure<'send-failed' | 'timeout'>> {
    const label = `auto retaliate ${on ? 'on' : 'off'}`;
    for (let attempt = 0; attempt < RETALIATE_TRIES; attempt++) {
        const sent = yield* send({
            type: 'clickComponent',
            componentId: on ? RETALIATE_ON : RETALIATE_OFF,
            reason: label,
        });
        if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
        const w = yield* wait(label, s => s.autoRetaliateEnabled === on, RETALIATE_TRY_TICKS);
        if (w.kind === 'met') return { ok: true };
    }
    return { ok: false, reason: 'timeout', message: `${label} did not take` };
}
