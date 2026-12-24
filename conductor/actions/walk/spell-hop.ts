// The cast of a walk's teleport hop, and what a refused or silent one costs the run.
import { log, type Op } from '../../core/op';
import { countItems } from '../../lib/util';
import type { Hop } from '../../lib/walk-graph';
import type { ActionContext } from '../context';
import { castWhenFree, LAW_RUNE, TELEPORTS } from '../teleport';
import { type Learned, spellKey, spellStanding } from './learned';
import { runMemory } from './run-memory';

/** A teleport that took nobody anywhere, without a word, on this many walks in a row is given up on for the run. */
export const MAX_SILENT_CASTS = 3;

/**
 * A spell teleport's hop (teleport.ts castWhenFree: a click the server drops behind a script delay, such as the ladder
 * climb just before it, is made again while no law rune has gone). One that fails is passed up for this walk.
 * It is given up on for the rest of the run when runes went and the bot did not, or after MAX_SILENT_CASTS walks in a row on
 * which it did nothing without a word (a due random event eats one click only); and, when the server refused it, until what
 * it was refused for reads differently (spellStanding). Returns whether the bot landed.
 */
export function* spellHop(ctx: ActionContext, h: Extract<Hop, { kind: 'spell' }>, rec: Learned): Op<boolean> {
    const spell = TELEPORTS[h.spell];
    const run = runMemory(ctx);
    const laws = countItems(ctx.state(), LAW_RUNE);
    const r = yield* castWhenFree(ctx, spell);
    if (r.ok) {
        run.silent.delete(h.spell);
        yield* log(`walk: cast ${spell.name}`);
        return true;
    }
    rec.skipped.add(spellKey(h.spell));
    if (r.reason === 'level' || r.reason === 'not-learnt' || r.reason === 'no-runes' || r.reason === 'refused') {
        rec.avoid.set(spellKey(h.spell), r.message);
        run.lacking.set(h.spell, { why: r.reason, read: spellStanding(ctx.state(), h.spell, r.reason) });
    } else if (r.reason === 'no-teleport' && countItems(ctx.state(), LAW_RUNE) < laws) {
        rec.avoid.set(spellKey(h.spell), r.message);
    } else if (r.reason === 'no-teleport') {
        const silent = (run.silent.get(h.spell) ?? 0) + 1;
        run.silent.set(h.spell, silent);
        if (silent >= MAX_SILENT_CASTS) rec.avoid.set(spellKey(h.spell), `${r.message} (on ${silent} walks in a row)`);
    }
    yield* log(`walk: ${spell.name} ${r.reason}: ${r.message}; planning without it`);
    return false;
}
