// Not ported: sdk/actions.ts has no auto-retaliate method; closest upstream is openDoor's send-then-confirm shape @ d898a7f39.
// The click is one of the two `combat_controls` Auto retaliate buttons (player_controls.rs2), which set the value
// rather than toggle it, and also end the player's current interaction. It waits for the state to report the value.
import { type Op, send, wait } from '../core/op';
import type { Failure } from './context';

const RETALIATE_ON = 150;
const RETALIATE_OFF = 151;
export const RETALIATE_WAIT_TICKS = 4;

export function* setAutoRetaliate(on: boolean): Op<{ ok: true } | Failure<'send-failed' | 'timeout'>> {
    const label = `auto retaliate ${on ? 'on' : 'off'}`;
    const sent = yield* send({
        type: 'clickComponent',
        componentId: on ? RETALIATE_ON : RETALIATE_OFF,
        reason: label,
    });
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
    const w = yield* wait(label, s => s.autoRetaliateEnabled === on, RETALIATE_WAIT_TICKS);
    return w.kind === 'met' ? { ok: true } : { ok: false, reason: 'timeout', message: `${label} did not take` };
}
