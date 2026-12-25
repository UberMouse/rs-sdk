// Not ported: bot.* has no weeding method; the same pattern as pick.ts.
// Miscellania's herbs (server/content/scripts/areas/area_miscellania/scripts/weed_herbs.rs2): one click swings the worn
// sickle until a roll succeeds, 5 ticks for the first and 4 for each one after. The herb then loses its weeds for 50
// ticks, a line says so and the approval rises by one: whoever finishes first has it, so only the line counts.
import type { NearbyLoc } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import type { ActionContext, Failure } from './context';
import { interactLoc } from './interact';
import { messageCursor, messageSince } from './messages';

/** Ticks for one herb: the walk over the garden and ten rolls, of which fewer than half fail at Herblore 35. */
export const WEED_WAIT_TICKS = 50;
export const WEED_OPTION = /^weed$/i;
const WEEDED = /you manage to weed some herbs/i;
/** Ticks an own line may come after the herb is seen bare. */
const LINE_TICKS = 2;

export function* weed(
    ctx: ActionContext,
    herb: NearbyLoc,
): Op<{ ok: true } | Failure<'no-option' | 'send-failed' | 'timeout' | 'gone'>> {
    const cursor = messageCursor(ctx.state());
    const sent = yield* interactLoc(herb, WEED_OPTION);
    if (!sent.ok) return sent;
    const where = `${herb.name} at (${herb.x},${herb.z})`;
    const w = yield* wait(
        `weed ${where}`,
        s =>
            messageSince(s, cursor, WEEDED) !== null ||
            !s.nearbyLocs.some(l => l.x === herb.x && l.z === herb.z && l.id === herb.id),
        WEED_WAIT_TICKS,
    );
    if (w.kind === 'timeout') return { ok: false, reason: 'timeout', message: `${where} was not weeded in time` };
    const line = yield* wait('its line', s => messageSince(s, cursor, WEEDED) !== null, LINE_TICKS);
    return line.kind === 'met'
        ? { ok: true }
        : { ok: false, reason: 'gone', message: `${where} was weeded by another` };
}
