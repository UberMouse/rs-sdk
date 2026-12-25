import { z } from 'zod/v4';
import { castWhenFree, missingRunes, TELEPORT_NAMES, TELEPORT_WAIT_TICKS, TELEPORTS } from '../actions/teleport';
import { log } from '../core/op';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { findSkill } from '../lib/util';

const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: 3,
    worstTicks: 2 * TELEPORT_WAIT_TICKS + 1,
    what: 'teleports',
});

const Params = z.object({
    spell: z.enum(TELEPORT_NAMES).describe('The standard-spellbook teleport, by the place it goes to.'),
    casts: z.number().int().positive().describe('Stop after this many casts.'),
});
type Ctx = TaskContext<z.infer<typeof Params>, { casts: number }>;
const spellOf = (ctx: Ctx) => TELEPORTS[ctx.params.spell];
const magic = (ctx: Ctx) => findSkill(ctx.state(), 'Magic');

export default defineTask({
    name: 'teleport-xp',
    description:
        'Casts one teleport again and again for its Magic XP: the first takes the bot to its place, the others land it ' +
        'there once more. Ends after `casts`, or done with fewer once the runes for another are gone. Done at Magic 99.',
    rules: [
        "Needs the spell's Magic level and its runes in the inventory (a worn staff stands in for its element).",
        'Law runes are the price of each: hold back those a later walk needs by `casts`.',
    ],
    outcomes: { 'no-runes': 'nothing held pays for the first cast' },
    params: Params,
    memory: () => ({ casts: 0 }),
    silent: [CAST_FAILS],
    // The click closes a level-up's page itself (IfButton, `if_close`).
    allow: ['dialog'],

    preflight(ctx) {
        const { name, level } = spellOf(ctx);
        const at = magic(ctx)?.level ?? 1;
        return at < level ? `${name} needs Magic ${level}, bot has ${at}` : null;
    },

    steps: [
        {
            name: 'stop',
            when: ctx => ctx.memory.casts >= ctx.params.casts || (magic(ctx)?.baseLevel ?? 1) >= 99,
            run: ctx => ({ done: `${ctx.memory.casts} casts of ${spellOf(ctx).name}` }),
        },
        {
            name: 'no-runes',
            when: ctx => missingRunes(ctx.state(), spellOf(ctx)).length > 0,
            run: ctx =>
                ctx.memory.casts > 0
                    ? { done: `${ctx.memory.casts} casts of ${spellOf(ctx).name}, and no runes for more` }
                    : { fail: `needs ${missingRunes(ctx.state(), spellOf(ctx)).join(', ')}`, code: 'no-runes' },
        },
        {
            name: 'cast',
            when: () => true,
            *run(ctx) {
                const r = yield* castWhenFree(ctx, spellOf(ctx));
                if (r.ok) {
                    ctx.memory.casts++;
                    CAST_FAILS.clear(ctx);
                    return;
                }
                yield* log(`cast failed: ${r.message}`);
                if (r.reason === 'no-teleport' || r.reason === 'send-failed') return CAST_FAILS.miss(ctx, r.message);
                return { fail: `${r.reason}: ${r.message}` };
            },
        },
    ],
});
