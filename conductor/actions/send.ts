// One send, its refusal by the client told as an op's failure. That the server acted on it is another matter: the
// caller waits for the effect (and reads a refusal with messages.ts `refusalSince`).
import type { BotAction } from '../../sdk/types';
import { type Op, send } from '../core/op';
import type { Failure } from './context';

type Sent<R extends string> = { ok: true } | Failure<R>;

/** Sends `action`; `send-failed` when the client did not. */
export function* trySend(action: BotAction): Op<Sent<'send-failed'>> {
    const r = yield* send(action);
    return r.success ? { ok: true } : { ok: false, reason: 'send-failed', message: r.message };
}

/** trySend at a target the client routes to: `cant-reach` when it finds no route (nothing is sent then). */
export function* trySendTo(action: BotAction): Op<Sent<'cant-reach' | 'send-failed'>> {
    const r = yield* send(action);
    if (r.success) return { ok: true };
    return { ok: false, reason: r.reason === 'cant_reach' ? 'cant-reach' : 'send-failed', message: r.message };
}
