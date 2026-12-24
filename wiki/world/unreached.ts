// The covered sites no walk reaches, less those areas.ts expects, grouped by pocket with what might open each: the
// curation to-do list `bun run world` ends its report with.
import type { ExpectedUnreached } from './areas';
import { footprint, type PlacedLoc, type SiteOptions } from './place';
import { STEPS, type ReachGraph } from './reach';
import { siteKeyMatches, siteKeyName, unresolved, type SiteKeyWorld } from './site-key';
import { first, type Config } from './sources/configs';
import { triggerKey } from './sources/gate-scan';
import type { Trigger } from './sources/triggers';
import type { FeatureKind, Tile } from './types';
import { cmp, push } from './util';

/** How far apart two tiles are, Chebyshev, as the unreached report counts it. */
const cheb = (a: Tile, b: Tile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** A site of a COVERED kind no walk from the Lumbridge spawn reaches (Site.reach `[]`): a curation to-do. */
export interface Unreached {
    id: string;
    kind: FeatureKind;
    /** The site's area path, as Site.areaPath. */
    areaPath: string[];
    /** Its stand tile, or its centre when it has none (`stand` false). */
    at: Tile;
    stand: boolean;
    /** The reached tile nearest `at` on its level and plane, within NEAREST_RADIUS; null when none is. */
    nearest: Tile | null;
}

/** How far (Chebyshev, in tiles) the unreached report looks for the nearest reached tile. */
export const NEAREST_RADIUS = 64;

/** The most tiles one pocket's flood takes before it stops and calls the pocket open. */
export const POCKET_CAP = 1 << 15;

/** A placed loc or npc spawn with triggers on its ops: a hint of the pockets it stands in or beside. */
export interface OpUser {
    config: string;
    tile: Tile;
    /** Its footprint as placed (place.ts footprint), 1 by 1 for an npc spawn. */
    w: number;
    l: number;
    /** The triggers on it (by config or category) of an op its config has, or of use-item. */
    triggers: readonly Trigger[];
}

/**
 * What the scan made of a hint's trigger: a gate candidate, of the kind gates.ts gives it (`reviewed`) or
 * else the scan proposes; a move with no condition read before it, to each GateMove.to; or no move found.
 */
export type HintScan =
    | { k: 'candidate'; kind: string; reviewed: boolean }
    | { k: 'move'; to: string[] }
    | { k: 'none' };

/** A trigger on a pocket's edge or inside it: the way out (or in) to look at first. */
export interface Hint {
    /** As the trigger's header names it (sources/gate-scan.ts triggerKey). */
    trigger: string;
    /** The trigger's header line, `file:line`. */
    source: string;
    scan: HintScan;
    /** Its placed locs or spawns in or beside the pocket, by tile. */
    at: { config: string; tile: Tile }[];
}

/**
 * The unreached sites a flood from one of them gets to: the walkable tiles neighbour steps and the graph's
 * edges lead to, never entering a reached tile (unreachedPockets).
 */
export interface Pocket {
    sites: Unreached[];
    /** Tiles the flood took. */
    size: number;
    /** The flood stopped at POCKET_CAP tiles: the sites are on a large unreached landmass, and the hints are only those of the tiles taken. */
    open: boolean;
    /** The nearest of its sites' nearest reached tiles (Unreached.nearest), `off` Chebyshev from `site`'s tile. */
    nearest: { tile: Tile; site: string; off: number } | null;
    /** Those the scan found a move in (a candidate, or a move with no condition) first, then by trigger and source. */
    hints: Hint[];
}

/**
 * The reached tile nearest `t` on its level and plane (the surface, or the underground at z >= 6400): the
 * first Chebyshev ring out to `radius` that holds one, and in it the nearest in a straight line, then by x and
 * z; null when none is.
 */
export function nearestReached(reached: (t: Tile) => boolean, t: Tile, radius = NEAREST_RADIUS): Tile | null {
    const underground = t.z >= 6400;
    for (let r = 0; r <= radius; r++) {
        let best: Tile | null = null;
        let bestD = Infinity;
        for (let dx = -r; dx <= r; dx++)
            for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                const c = { level: t.level, x: t.x + dx, z: t.z + dz };
                if (c.z >= 6400 !== underground || !reached(c)) continue;
                const d = dx * dx + dz * dz;
                if (d < bestD || (d === bestD && best && (c.x < best.x || (c.x === best.x && c.z < best.z)))) {
                    best = c;
                    bestD = d;
                }
            }
        if (best) return best;
    }
    return null;
}

/** An EXPECTED_UNREACHED entry as the report names it. */
const expectedName = (e: ExpectedUnreached): string =>
    `${'site' in e ? `site ${siteKeyName(e.site)}` : `area ${e.area}`} (${e.source})`;

/**
 * The unreached sites areas.ts EXPECTED_UNREACHED does not match (an entry by the site its SiteKey resolves to in
 * `known.world`, or by an area on the site's area path), how many it does, the entries naming no area in `known`
 * or whose key resolves to no site or several: invalid, and the other entries that match no unreached site:
 * stale. Both are errors.
 */
export function expectedUnreached(
    unreached: readonly Unreached[],
    expected: readonly ExpectedUnreached[],
    known: { areas: ReadonlySet<string>; world: SiteKeyWorld },
): { left: Unreached[]; expected: number; invalid: string[]; stale: string[] } {
    const matches = siteKeyMatches(known.world);
    const siteOf = new Map<ExpectedUnreached, string>();
    const invalid: string[] = [];
    for (const e of expected) {
        if (!('site' in e)) {
            if (!known.areas.has(e.area)) invalid.push(expectedName(e));
            continue;
        }
        const ids = matches(e.site);
        if (ids.length === 1) siteOf.set(e, ids[0]!);
        else invalid.push(`${expectedName(e)}: ${unresolved(ids)}`);
    }
    const valid = (e: ExpectedUnreached): boolean => ('site' in e ? siteOf.has(e) : known.areas.has(e.area));
    const used = new Set<ExpectedUnreached>();
    const left = unreached.filter(u => {
        const hits = expected.filter(e => ('site' in e ? siteOf.get(e) === u.id : u.areaPath.includes(e.area)));
        for (const e of hits) used.add(e);
        return !hits.length;
    });
    return {
        left,
        expected: unreached.length - left.length,
        invalid,
        stale: expected.filter(e => valid(e) && !used.has(e)).map(expectedName),
    };
}

export interface PocketInput {
    graph: Pick<ReachGraph, 'index' | 'edgeFrom' | 'stepMask' | 'within'>;
    /** Whether the fill reached a tile (Reach.reached). */
    reached: (t: Tile) => boolean;
    /** In report order: a pocket comes out where its first site is. */
    unreached: readonly Unreached[];
    users: readonly OpUser[];
    /** What the scan makes of a trigger; called once for each trigger the pockets list. */
    scanOf: (t: Trigger) => HintScan;
    /** POCKET_CAP by default. */
    cap?: number;
}

/**
 * The unreached sites by pocket (Pocket). Each site floods from its tile (Unreached.at) unless an earlier
 * flood took it; a flood that steps onto another's tiles joins its pocket, as edges are one way. A site whose
 * tile is off land, or reached (a centre with no stand), is a pocket of its own with no tiles. Hints are the
 * users with a tile of their footprint on, or beside (one tile, any direction), a tile of the pocket.
 */
export function unreachedPockets(input: PocketInput): Pocket[] {
    const { graph, reached, unreached, users, scanOf } = input;
    const { index, edgeFrom, stepMask } = graph;
    const cap = input.cap ?? POCKET_CAP;
    return graph.within(() => {
        // Each tile's pocket (its flood's id; find gives the pocket it joined), -1 when none took it.
        const owner = new Int32Array(index.size).fill(-1);
        const parent: number[] = [];
        const size: number[] = [];
        const open: boolean[] = [];
        const find = (p: number): number => {
            while (parent[p] !== p) p = parent[p] = parent[parent[p]!]!;
            return p;
        };
        // The lower id stays the root, so a pocket keeps its first site's place.
        const join = (a: number, b: number): void => {
            const [x, y] = [find(a), find(b)];
            if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
        };
        const queue = new Int32Array(cap);
        const pocketOf = unreached.map(u => {
            const s = index.of(u.at.level, u.at.x, u.at.z);
            if (s >= 0 && owner[s]! >= 0) return owner[s]!;
            const p = parent.length;
            parent.push(p);
            size.push(0);
            open.push(false);
            if (s < 0 || reached(u.at)) return p;
            owner[s] = p;
            queue[0] = s;
            let n = 1;
            const visit = (j: number): void => {
                const o = owner[j]!;
                if (o === p) return;
                if (o >= 0) return join(o, p);
                if (reached(index.tile(j))) return;
                if (n === cap) {
                    open[p] = true;
                    return;
                }
                owner[j] = p;
                queue[n++] = j;
            };
            for (let h = 0; h < n; h++) {
                const i = queue[h]!;
                const m = stepMask(i);
                const [level, x, z] = [index.level(i), index.x(i), index.z(i)];
                for (let bit = 0; bit < 8; bit++)
                    if (m & (1 << bit)) visit(index.of(level, x + STEPS[bit]![0], z + STEPS[bit]![1]));
                for (const e of edgeFrom.get(i) ?? []) visit(e.to);
            }
            size[p] = n;
            return p;
        });

        // The hints of each pocket, by root then trigger.
        const scans = new Map<Trigger, HintScan>();
        const hints = new Map<number, Map<Trigger, Hint['at']>>();
        for (const u of users) {
            const near = new Set<number>();
            for (let dx = -1; dx <= u.w; dx++)
                for (let dz = -1; dz <= u.l; dz++) {
                    const j = index.of(u.tile.level, u.tile.x + dx, u.tile.z + dz);
                    if (j >= 0 && owner[j]! >= 0) near.add(find(owner[j]!));
                }
            for (const root of near) {
                let byTrigger = hints.get(root);
                if (!byTrigger) hints.set(root, (byTrigger = new Map()));
                for (const t of u.triggers) push(byTrigger, t, { config: u.config, tile: u.tile });
            }
        }
        const scanned = (t: Trigger): HintScan => {
            let s = scans.get(t);
            if (!s) scans.set(t, (s = scanOf(t)));
            return s;
        };
        const hintsOf = (root: number): Hint[] =>
            [...(hints.get(root) ?? [])]
                .map(([t, at]) => ({
                    trigger: triggerKey(t),
                    source: `${t.file}:${t.line}`,
                    scan: scanned(t),
                    at: at.sort(
                        (a, b) =>
                            a.tile.level - b.tile.level ||
                            a.tile.x - b.tile.x ||
                            a.tile.z - b.tile.z ||
                            cmp(a.config, b.config),
                    ),
                }))
                .sort(
                    (a, b) =>
                        Number(a.scan.k === 'none') - Number(b.scan.k === 'none') ||
                        cmp(a.trigger, b.trigger) ||
                        cmp(a.source, b.source),
                );

        const byRoot = new Map<number, Unreached[]>();
        unreached.forEach((u, k) => push(byRoot, find(pocketOf[k]!), u));
        return [...byRoot].map(([root, sites]): Pocket => {
            const members = [...new Set(pocketOf)].filter(p => find(p) === root);
            let nearest: Pocket['nearest'] = null;
            for (const s of sites) {
                if (!s.nearest) continue;
                const off = cheb(s.at, s.nearest);
                if (!nearest || off < nearest.off) nearest = { tile: s.nearest, site: s.id, off };
            }
            return {
                sites,
                size: members.reduce((n, p) => n + size[p]!, 0),
                open: members.some(p => open[p]),
                nearest,
                hints: hintsOf(root),
            };
        });
    });
}

/**
 * The placed locs and npc spawns with triggers on their ops (OpUser): a trigger on the config or its
 * category, of an op the config has (`op<n>=`) or of use-item.
 */
export function opUsers(input: {
    triggers: readonly Trigger[];
    configs: Record<'loc' | 'npc', ReadonlyMap<string, Config>>;
    locs: readonly PlacedLoc[];
    npcs: readonly { config: string; tile: Tile }[];
    size: SiteOptions['size'];
}): OpUser[] {
    const byTarget = new Map<string, Trigger[]>();
    for (const t of input.triggers) push(byTarget, `${t.on}:${t.category ? '_' : ''}${t.target}`, t);
    const cache = new Map<string, Trigger[]>();
    const triggersOn = (on: 'loc' | 'npc', config: string): Trigger[] => {
        const key = `${on}:${config}`;
        let ts = cache.get(key);
        if (!ts) {
            const cfg = input.configs[on].get(config);
            const category = first(cfg, 'category');
            ts = [...(byTarget.get(key) ?? []), ...(category ? (byTarget.get(`${on}:_${category}`) ?? []) : [])].filter(
                t => t.op === 'u' || cfg?.[`op${t.op}`],
            );
            cache.set(key, ts);
        }
        return ts;
    };
    const out: OpUser[] = [];
    for (const l of input.locs) {
        const triggers = triggersOn('loc', l.config);
        if (!triggers.length) continue;
        const { w, l: length } = footprint(l, input.size);
        out.push({ config: l.config, tile: l.tile, w, l: length, triggers });
    }
    for (const n of input.npcs) {
        const triggers = triggersOn('npc', n.config);
        if (triggers.length) out.push({ config: n.config, tile: n.tile, w: 1, l: 1, triggers });
    }
    return out;
}
