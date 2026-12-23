// How far a bot stands from where the bank can be changed, for the bank record (lib/bank-record.ts). Apart from it, as
// this loads the collision data and the tools that only drop a record must not.
import type { BotWorldState } from '../../sdk/types';
import { TELEPORT_TOLERANCE, TELEPORTS } from '../actions/teleport';
import { accountOf, meetsOneOf } from './account';
import { BANKS } from './bank-sites';
import { CONNECTORS, MAX_HOPS } from './connectors';
import { questProgress } from './quests';
import { nearestWay } from './walk-graph';

/** Underground areas lie this far north of the surface over them. */
const UNDERGROUND_Z = 6400;
/** Tiles a run covers in a tick. */
const RUN_TILES = 2;

/**
 * The least ticks in which the bot can have come from a bank, or from where a teleport lands, to where it stands: 0 within
 * a teleport's landing area, or where no way to a bank is known. The way there is searched, and the way back may be a
 * shorter one-way, so it is never more than the straight line takes.
 */
export function ticksFromBank(s: BotWorldState): number {
    const p = s.player;
    if (!p) return 0;
    const at = { level: p.level, x: p.worldX, z: p.worldZ };
    const crow = (t: { x: number; z: number }) =>
        Math.max(Math.abs(t.x - at.x), Math.abs((t.z % UNDERGROUND_Z) - (at.z % UNDERGROUND_Z)));
    const account = accountOf(s);
    // Trollheim's is far from any bank, and nobody has it before the quest that teaches it
    const { trollheim, ...others } = TELEPORTS;
    const spells = [...Object.values(others), ...(questProgress(s, 'eadgar') === 'done' ? [trollheim] : [])];
    const landings = spells.map(t => t.dest);
    if (landings.some(t => t.level === at.level && crow(t) <= TELEPORT_TOLERANCE)) return 0;
    // a bank no task may pick on its own can still have been used
    const sources = [...BANKS.filter(b => meetsOneOf(account, b.reach)).map(b => b.stand), ...landings];
    const way = nearestWay(at, sources, { account, connectors: CONNECTORS, maxHops: MAX_HOPS });
    if (!way) return 0;
    return Math.min(way.runTicks, ...sources.map(t => crow(t) / RUN_TILES));
}
