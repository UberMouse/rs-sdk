import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { dialogSince, messageCursor } from '../actions/messages';
import { resolveComponent } from '../actions/press';
import { trySend } from '../actions/send';
import { log, wait } from '../core/op';
import { patternParam } from '../lib/spot';
import { defineTask } from '../lib/task';

/** The emote tab's buttons (server/content/scripts/interface_controls/scripts/player_controls.rs2). */
const EMOTES = { dance: 'controls:com_18', clap: 'controls:com_24', 'blow-kiss': 'controls:com_45' } as const;
const NAMES = Object.keys(EMOTES) as [keyof typeof EMOTES, ...(keyof typeof EMOTES)[]];
const ANSWER_TICKS = 8;
const TRIES = 3;

const Params = z.object({
    emote: z.enum(NAMES).describe('Which one.'),
    answer: patternParam('What the one it is meant for says to it; without that line the task fails.'),
});

export default defineTask({
    name: 'emote',
    description:
        'Plays one emote before somebody who answers it (Princess Astrid in Throne of Miscellania), from where the bot ' +
        `stands, up to ${TRIES} times until the \`answer\` is heard. The dialog it opens is left to the next task.`,
    rules: ['The bot must already stand where the emote counts.'],
    spots: ['Princess Astrid, on (2500,3868) upstairs: {"emote":"dance","answer":"You dance well"}.'],
    params: Params,
    silent: [TRIES * ANSWER_TICKS],
    memory: () => ({ cursor: null as number | null, tries: 0 }),
    steps: [
        {
            name: 'emote',
            when: () => true,
            *run(ctx) {
                const { emote, answer } = ctx.params;
                const { memory } = ctx;
                memory.cursor ??= messageCursor(ctx.state());
                const since = memory.cursor;
                const pattern = new RegExp(answer, 'i');
                const heard = (s: BotWorldState) => dialogSince(s, since, pattern);
                for (; ; memory.tries++) {
                    const w = yield* wait('the answer', s => heard(s) !== null, memory.tries > 0 ? ANSWER_TICKS : 0);
                    if (w.kind === 'met') return { done: `${emote}: "${heard(w.state)}"` };
                    if (memory.tries >= TRIES) return { fail: `${emote}: nobody answered /${answer}/` };
                    const sent = yield* trySend({
                        type: 'clickComponent',
                        componentId: resolveComponent(EMOTES[emote])!.componentId,
                        reason: emote,
                    });
                    if (!sent.ok) yield* log(`${emote} was not sent: ${sent.message}`);
                }
            },
        },
    ],
});
