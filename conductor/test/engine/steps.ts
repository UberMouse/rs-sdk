// The steps the engine's tests share.
import type { BotWorldState } from '../../../sdk/types';
import { type Op, send, wait } from '../../core/op';
import type { Outcome, Step } from '../../lib/task';
import { act } from '../core/fixtures';

export const xpOf = (s: BotWorldState) => s.skills[0]?.experience ?? 0;

/** Sends `chop`, waits for XP; its finally sends `cleanup`. */
export function* chop(): Op<Outcome> {
    try {
        yield* send(act('chop'));
        const w = yield* wait('xp', s => xpOf(s) > 0, 50);
        return w.kind === 'met' ? { done: `xp at tick ${w.state.tick}` } : { fail: 'no xp' };
    } finally {
        yield* send(act('cleanup'));
    }
}

/** Waits for something that never comes; its finally sends `cleanup`. */
export function* idle(): Op<Outcome> {
    try {
        yield* send(act('start'));
        yield* wait('never', () => false, 1000);
        return { done: 'unreachable' };
    } finally {
        yield* send(act('cleanup'));
    }
}

export const step = (name: string, run: Step['run']): Step => ({ name, when: () => true, run });
