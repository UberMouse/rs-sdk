// Planning a walk: the way over the world index's graph (lib/walk-graph.ts planWay), from what the account can do, the
// bank can give and the walk has learned.
import type { BotWorldState } from '../../../sdk/types';
import { type Account, accountOf, meetsOneOf } from '../../lib/account';
import { BANKS } from '../../lib/banks';
import { CONNECTORS, MAX_HOPS, type Tile } from '../../lib/connectors';
import { objInfo } from '../../lib/packs';
import { INVENTORY_SLOTS } from '../../lib/util';
import { type Detour, type Hop, type Move, planWay, type WalkWorld, type Way, worldGraph } from '../../lib/walk-graph';
import type { ActionContext } from '../context';
import { hopName, type Learned, moveKey, newLearned } from './learned';
import { withSpells } from './spells';

/** A plan's targets are the tiles within the walk's tolerance of its destination, at most this far. */
const PLAN_RADIUS = 3;

let builtWorld: WalkWorld | undefined;
/** The world index's walk world: its graph, the connector table, the banks a task may pick on its own. */
const defaultWorld = (): WalkWorld =>
    (builtWorld ??= { graph: worldGraph(), connectors: CONNECTORS, banks: BANKS.filter(b => b.auto) });
/** The walk world a walk plans on: the context's, else the world index's. */
export const worldOf = (ctx: ActionContext): WalkWorld => ctx.walkWorld ?? defaultWorld();

/** The tiles a walk to (x, z) within `tolerance` may end on, as a plan's targets: at least the tile's neighbours. */
function targetsOf(dest: Tile, tolerance: number): Tile[] {
    const r = Math.max(1, Math.min(tolerance, PLAN_RADIUS));
    const out: Tile[] = [dest];
    for (let dx = -r; dx <= r; dx++)
        for (let dz = -r; dz <= r; dz++) if (dx || dz) out.push({ level: dest.level, x: dest.x + dx, z: dest.z + dz });
    return out;
}

/**
 * The account a walk plans for: what the state shows (`accountOf`, which adds the essence mine's any-wizard way out)
 * and what the walk has learned (`learned`; a wizard on record beats that wildcard in meetsToken).
 */
export function walkAccount(s: BotWorldState, learned: Iterable<string>): Account {
    const seen = accountOf(s);
    return { ...seen, met: new Set([...(seen.met ?? []), ...learned]) };
}

/** The way from where the bot stands to `dest`, over what the bot carries and the walk has learned. */
export function planRoute(
    ctx: ActionContext,
    s: BotWorldState,
    dest: Tile,
    tolerance: number,
    rec: Learned,
): Way | undefined {
    const p = s.player!;
    const world = worldOf(ctx);
    const account = walkAccount(s, rec.met);
    const banks = world.banks.filter(b => meetsOneOf(account, b.reach)).map(b => b.stand);
    const counted = ctx.bank;
    const detour: Detour | undefined = counted && {
        bank: obj => (rec.absent.has(obj) ? 0 : counted(objInfo(obj)?.name ?? obj)),
        banks,
        free: INVENTORY_SLOTS - s.inventory.length,
        stackable: obj => objInfo(obj)?.stackable ?? false,
    };
    const from = { level: p.level, x: p.worldX, z: p.worldZ };
    const targets = targetsOf(dest, tolerance);
    const search = {
        account,
        connectors: world.connectors,
        maxHops: MAX_HOPS,
        graph: world.graph,
        avoid: (m: Move) => rec.avoid.has(moveKey(m)) || rec.skipped.has(moveKey(m)),
    };
    const plain = planWay(from, targets, { ...search, ...(detour && { detour }) });
    return withSpells(ctx, s, from, targets, search, plain, detour, rec);
}

/** Whether the graph has a way from where the bot stands to `dest`, without a spell or the moves the run gave up on. */
export function hasWay(ctx: ActionContext, dest: Tile, tolerance: number, met: Iterable<string> = []): boolean {
    return planRoute(ctx, ctx.state(), dest, tolerance, newLearned(ctx, met, undefined)) !== undefined;
}

/** The first hop of a way the walk acts on: a door is opened along the walk to the next one. */
export const firstHop = (hops: readonly Hop[] | undefined) => hops?.find(h => h.kind !== 'door');

/**
 * What an earlier walk of the run gave up on that this walk has no way without, for a failure's message: the plan with
 * the run's give-ups lifted, and the hop in it that was given up on. Empty when lifting them finds no such hop.
 */
export function lostWay(ctx: ActionContext, dest: Tile, tolerance: number, rec: Learned): string {
    if (!rec.avoid.size) return '';
    const lifted = { ...rec, avoid: new Map<string, string>() };
    for (const h of planRoute(ctx, ctx.state(), dest, tolerance, lifted)?.hops ?? []) {
        if (h.kind !== 'cross') continue;
        const why = rec.avoid.get(moveKey(h.move));
        if (why) return `; the way by ${hopName(h)} was given up on earlier in this run: ${why}`;
    }
    return '';
}
