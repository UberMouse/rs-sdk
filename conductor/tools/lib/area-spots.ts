// The area check: a gathering phase whose `area` holds some of a spot's tiles but not the rest leaves the bot
// waiting while a target stands in plain sight (thieving-40's net phase waited 790 ticks, 2026-12-22).
// conductor/test/area-spots.test.ts runs it over every promoted plan and route.
//
// A spot is, by task: for fishing, one world index site's movement tiles for a subtype the method (or `fallback`)
// fishes; for woodcutting, mining and pick, the placed locs of the params' kind within one site. A spot is part-held
// when the area holds one of its tiles (lib/area.ts inArea) and another tile outside it is within SIGHT tiles of a
// held one.
//
// Not caught:
// - a spot the area holds no tile of, including a neighbouring site of the same kind just past the edge;
// - a tile more than SIGHT from every held one;
// - computed params (a function of the view), and a route leg's `draft`;
// - NPC pickpocketing (thieving): an NPC wanders, so it has no tiles to hold;
// - locs the world index does not list (only trees, rocks, flax and the like: not onions, wheat or potatoes), and
//   locs found by another task (interact);
// - spots off the area's `level` (0 when it names none);
// - whether a tile inside the area can be reached, or is safe.
import { inArea, type Area } from '../../lib/area';
import { chebyshev, exactName } from '../../lib/util';
import { METHODS } from '../../tasks/fishing';
import { ROCKS } from '../../tasks/mining';
import { TREES } from '../../tasks/woodcutting';
import type { Feature, Tile, World } from '../../../wiki/world/types';

/** How far the client publishes locs from the player (StateCollector.collectNearbyLocs), Chebyshev. */
export const SIGHT = 15;

/** The options of each fishing spot subtype (server/content/scripts/skill_fishing/configs/fishing.npc). */
export const SPOT_OPTIONS: Readonly<Record<string, readonly string[]>> = {
    saltfish: ['Net', 'Bait'],
    freshfish: ['Lure', 'Bait'],
    loc_2027: ['Lure', 'Bait'],
    loc_2630: ['Bait'],
    memberfish: ['Net', 'Harpoon'],
    rarefish: ['Cage', 'Harpoon'],
    slimeyfish: ['Bait'],
    '0_45_152_lavafish': ['Bait'],
    category_632: ['Net'],
    category_633: ['Fish'],
};

export interface Spot {
    /** The world index site id. */
    site: string;
    tiles: readonly Tile[];
}

export interface Gap {
    site: string;
    held: Tile[];
    /** The tiles outside the area within SIGHT of a held one. */
    missed: Tile[];
}

type Index = Pick<World, 'sites' | 'features'>;

/** The sites' features that `wanted` accepts, one spot per site. */
const locSpots = (world: Index, wanted: (f: Feature) => boolean): Spot[] =>
    world.sites.flatMap(s => {
        const tiles = s.features
            .map(i => world.features[i]!)
            .filter(wanted)
            .map(f => f.tile);
        return tiles.length ? [{ site: s.id, tiles }] : [];
    });

function fishingSpots(world: Index, methods: readonly string[]): Spot[] {
    const fishes = (subtype: string) =>
        methods.some(name => {
            const m = METHODS[name as keyof typeof METHODS];
            const options = SPOT_OPTIONS[subtype] ?? [];
            return options.some(o => m.option.test(o)) && options.some(o => m.otherOption.test(o));
        });
    return world.sites.flatMap(s =>
        Object.entries(s.movement ?? {})
            .filter(([subtype]) => fishes(subtype))
            .map(([, moved]) => ({ site: s.id, tiles: moved.tiles })),
    );
}

/** The spots a task works with these params, or none for a task the check does not cover. */
export function spotsFor(world: Index, task: string, params: Record<string, unknown>): Spot[] {
    if (task === 'fishing')
        return fishingSpots(
            world,
            [params.method ?? 'net', params.fallback].filter(m => typeof m === 'string'),
        );
    if (task === 'woodcutting') {
        const tree = TREES[(params.tree ?? 'tree') as keyof typeof TREES];
        return locSpots(world, f => f.kind === 'tree' && tree.pattern.test(f.name));
    }
    if (task === 'mining') {
        const rocks = [params.rock].flat() as (keyof typeof ROCKS)[];
        const ids = new Set<number>(rocks.flatMap(r => ROCKS[r].ids));
        return locSpots(world, f => f.source === 'loc' && ids.has(f.id));
    }
    if (task === 'pick') {
        const name = exactName(String(params.loc));
        return locSpots(world, f => f.source === 'loc' && name.test(f.name));
    }
    return [];
}

/** The spots `area` holds only part of. */
export function partHeld(area: Area, spots: readonly Spot[]): Gap[] {
    return spots.flatMap(({ site, tiles }) => {
        const onFloor = tiles.filter(t => t.level === (area.level ?? 0));
        const held = onFloor.filter(t => inArea(area, t));
        const missed = onFloor.filter(t => !inArea(area, t) && held.some(h => chebyshev(h, t) <= SIGHT));
        return missed.length ? [{ site, held, missed }] : [];
    });
}

export interface Checked {
    /** What it is called in a finding: `plan thieving-40 phase net`. */
    where: string;
    task: string;
    params: unknown;
    leftOut?: readonly { site: string; reason: string }[] | undefined;
}

const tileList = (tiles: readonly Tile[]) =>
    tiles.map(t => `(${t.x},${t.z})`).join(' ') + (tiles.length > 8 ? ` [${tiles.length}]` : '');

/** One line per part-held spot not left out, and per `leftOut` entry that leaves nothing out. */
export function checkAreas(world: Index, phases: readonly Checked[]): string[] {
    return phases.flatMap(({ where, task, params, leftOut = [] }) => {
        // Computed params are a function and hold no area.
        const p = (typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>;
        const area = p.area as Area | undefined;
        const gaps = area ? partHeld(area, spotsFor(world, task, p)) : [];
        const stale = leftOut
            .filter(e => !gaps.some(g => g.site === e.site))
            .map(e => `${where}: leftOut names ${e.site}, which the area does not hold in part`);
        const blank = leftOut.filter(e => !e.reason.trim()).map(e => `${where}: leftOut ${e.site} has no reason`);
        const open = gaps
            .filter(g => !leftOut.some(e => e.site === g.site))
            .map(
                g =>
                    `${where}: area (${area!.x},${area!.z}) r${area!.radius} holds ${g.held.length} of ${g.site}'s tiles but not ${tileList(g.missed)}`,
            );
        return [...open, ...stale, ...blank];
    });
}
