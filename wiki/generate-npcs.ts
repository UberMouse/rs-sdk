// The npc pages (wiki/npcs), one per display name: what the npc is, where the world index has it, and what it drops.
import { readDropRows, type DropRow, type DropTable } from './npc-drop-tables';
import { hasCombatParams, params } from './world/classify';
import { boxCover } from './world/cover';
import { centreOf, roamOf } from './world/place';
import {
    areaCell,
    areasOf,
    box,
    coord,
    coverCell,
    KINDS,
    movementLinks,
    section,
    type Areas,
} from './world/render/common';
import { hasPage, nameSlug, prettyName } from './world/render/names';
import { last, type Config } from './world/sources/configs';
import { npcMovements, type NpcMovement } from './world/sources/npc-movement';
import type { Sources } from './world/sources/read';
import { stalePages, type Pages } from './world/stale';
import type { FeatureKind, NpcRoam, NpcSpawn, Rect, Site, Tile, World } from './world/types';
import { cmp, packId, push } from './world/util';

const NPC_DIR = 'wiki/npcs';

/** Files whose npcs are no npcs of the world: the tutorial's, and the random events'. */
const LEFT_OUT: ReadonlySet<string> = new Set(['tutorial/configs/tutorial.npc', 'macro events/configs/antimacro.npc']);

interface Npc {
    config: string;
    cfg: Config;
    params: ReadonlyMap<string, string>;
    /** The config's file, relative to server/content/scripts. */
    file: string;
}

/** An npc that drops an item, as the item's page lists it. */
export interface NpcDrop {
    npc: string;
    /** Its page's file name, less `.md`. */
    slug: string;
    rarity: string;
}

/** The npc pages, those in wiki/npcs no longer among them, and which npcs drop each item, by its display name. */
export function npcPages(world: World, sources: Sources): Pages & { drops: Map<string, NpcDrop[]> } {
    const { npcs, scripts, movementDefaults, constants, origins, packs, objs } = sources;
    const movements = npcMovements(npcs, scripts, movementDefaults, constants);
    const locate = npcLocator(world, config => movements.get(config)!);
    const areas = areasOf(world);
    const tables = readDropRows(scripts);
    const itemName = (obj: string): string => {
        const cfg = objs.has(obj) && hasPage(origins.obj.get(obj)!) ? objs.get(obj) : undefined;
        const shown = obj.replace(/^~/, '').replace(/^cert_/, 'certificate_');
        return SHARED_TABLES[obj] ?? (last(cfg, 'name') || prettyName(shown));
    };

    // Configs sharing a display name are distinct npcs to the game; they are taken in its id order (npc.pack),
    // so the page describes the one it defines first.
    const byName = new Map<string, Npc[]>();
    for (const [config, cfg] of [...npcs].sort(([a], [b]) => cmp(packId(packs.npc.id, a), packId(packs.npc.id, b)))) {
        const file = origins.npc.get(config)!;
        const name = last(cfg, 'name')?.trim();
        if (!name || !hasPage(file) || LEFT_OUT.has(file) || last(cfg, 'category')?.startsWith('macro_event')) continue;
        push(byName, name, { config, cfg, params: params(cfg), file });
    }

    // By slug: two npcs whose names slug alike share a page, the later one's.
    const pages = new Map<string, { text: string; name: string; drops: PageDrops }>();
    for (const [name, variants] of byName) {
        const npc = variants[0]!;
        const table = tableOf(variants, tables);
        const drops = dropsOf(variants, table, itemName);
        const text = [
            ...details(name, variants),
            ...combatStats(npc),
            ...locations(locate(variants.map(v => v.config)), areas, pagePath(nameSlug(name))),
            ...interactions(npc),
            ...dropSection(name, npc, drops),
            ...section('## Notes', notes(variants, table?.clue)),
        ].join('\n');
        pages.set(nameSlug(name), { text, name, drops });
    }

    const files = new Map([...pages].map(([slug, p]) => [pagePath(slug), p.text]));
    return { files, stale: stalePages(NPC_DIR, files), drops: dropsByItem(pages) };
}

const pagePath = (slug: string): string => `${NPC_DIR}/${slug}.md`;

const number = (npc: Npc, key: string): number => Number(last(npc.cfg, key) ?? 0);
const huntmode = (npc: Npc): string => last(npc.cfg, 'huntmode') ?? '';
const ops = (npc: Npc): string[] => [1, 2, 3, 4, 5].flatMap(n => last(npc.cfg, `op${n}`) ?? []);

/** Its combat level, undefined for an npc that shows none. */
const level = (npc: Npc): number | undefined => {
    const shown = last(npc.cfg, 'vislevel');
    return !shown || shown === 'hide' ? undefined : Number(shown);
};

const fights = (npc: Npc): boolean => level(npc) !== undefined && number(npc, 'hitpoints') > 0;

/** `3`, or `3-7` for several values; undefined for none. */
function span(values: readonly number[]): string | undefined {
    if (!values.length) return undefined;
    const [low, high] = [Math.min(...values), Math.max(...values)];
    return low === high ? String(low) : `${low}-${high}`;
}

function details(name: string, variants: readonly Npc[]): string[] {
    const npc = variants[0]!;
    const spanOf = (key: string) => span(variants.map(v => number(v, key)).filter(n => n > 0));
    const respawn = fights(npc) ? spanOf('respawnrate') : undefined;
    return [
        `# ${name}`,
        '',
        '| Detail | |',
        '|---|---|',
        `| **Combat Level** | ${span(variants.flatMap(v => level(v) ?? [])) ?? 'None'} |`,
        `| **Hitpoints** | ${spanOf('hitpoints') ?? 'N/A'} |`,
        `| **Description** | ${last(npc.cfg, 'desc') || 'N/A'} |`,
        `| **Aggressive** | ${variants.some(v => huntmode(v).includes('aggressive')) ? 'Yes' : 'No'} |`,
        `| **Movement** | ${movementOf(npc)} |`,
        ...(respawn ? [`| **Respawn** | ${respawn} ticks |`] : []),
        '',
    ];
}

function movementOf(npc: Npc): string {
    const restrict = last(npc.cfg, 'moverestrict');
    const range = number(npc, 'wanderrange');
    if (last(npc.cfg, 'defaultmode') === 'patrol' || Object.keys(npc.cfg).some(k => k.startsWith('patrol')))
        return 'Patrol';
    if (restrict === 'nomove') return 'Stationary';
    if (range > 0) return `Wander (range ${range})`;
    return restrict === 'indoors' ? 'Stationary (indoors)' : 'Wander';
}

const STATS: readonly (readonly [title: string, param: string])[] = [
    ['Attack Bonus', 'attackbonus'],
    ['Strength Bonus', 'strengthbonus'],
    ['Stab Defence', 'stabdefence'],
    ['Slash Defence', 'slashdefence'],
    ['Crush Defence', 'crushdefence'],
    ['Magic Defence', 'magicdefence'],
    ['Range Defence', 'rangedefence'],
];

/** By what its `damagetype` param holds; an npc without one crushes. */
const STYLES: readonly (readonly [type: string, style: string])[] = [
    ['stab', 'Stab'],
    ['slash', 'Slash'],
    ['crush', 'Crush'],
    ['magic', 'Magic'],
    ['range', 'Ranged'],
];

function combatStats(npc: Npc): string[] {
    if (!hasCombatParams(npc.params.keys())) return [];
    const style = STYLES.find(([type]) => npc.params.get('damagetype')?.includes(type))?.[1] ?? 'Crush';
    return section('## Combat Stats', [
        '| Stat | Value |',
        '|------|-------|',
        ...STATS.map(([title, param]) => `| ${title} | ${npc.params.get(param) || '0'} |`),
        `| Attack Style | ${style} |`,
    ]);
}

interface LocationRow {
    /** Area ids, root first; empty outside every area. */
    areaPath: string[];
    centre: Tile;
    /** The cluster's, or the site's. */
    bbox: Rect;
    spawns: number;
    f2p: boolean;
    /** The cluster's, or the site's; a site holding locs has none. */
    roam?: NpcRoam;
    /** A fishing site's subtypes, whose movement covers are its area to copy. */
    movement?: string[];
}

/**
 * Where a page's npc configs stand, from the world index. One source per config, so no spawn is
 * listed twice:
 * - A config some feature kind takes (a banker, shopkeeper, fishing spot, pickpocket target or
 *   monster) is listed by the sites of that kind holding its spawns, one row per site, so bankers
 *   read as their bank. A config of two kinds (Fadli is a bank and a shop) is listed under the kind
 *   the world pages list first (KINDS: bank, shop, ..., pickpocket, npc), as its two sites hold the
 *   same spawns. The row's centre is the mean of this page's spawns in the site, not the site's own
 *   centre, which other npcs and locs pull aside; its F2P is the site's. Its wander, respawn, moves
 *   and roam are this page's configs' (roamOf over the site's bbox), not another config's in the site.
 * - Any other config is listed by its own spawn clusters (npcSpawns), one row per cluster.
 */
function npcLocator(world: World, movement: (config: string) => NpcMovement): (configs: string[]) => LocationRow[] {
    const siteOf = new Map(world.sites.flatMap(site => site.features.map(i => [i, site])));

    // config -> kind -> site -> the config's spawn tiles in it
    const bySite = new Map<string, Map<FeatureKind, Map<Site, Tile[]>>>();
    // A config of two subtypes of one kind (Razmire's two shops) has a feature of each on every spawn: one subtype's
    // features count the spawns.
    const subtypeOf = new Map<string, string>();
    for (const [i, f] of world.features.entries()) {
        if (f.source !== 'npc') continue;
        const key = `${f.config}:${f.kind}`;
        if ((subtypeOf.get(key) ?? f.subtype) !== f.subtype) continue;
        subtypeOf.set(key, f.subtype);
        const kinds = bySite.get(f.config) ?? new Map<FeatureKind, Map<Site, Tile[]>>();
        bySite.set(f.config, kinds);
        const sites = kinds.get(f.kind) ?? new Map<Site, Tile[]>();
        kinds.set(f.kind, sites);
        push(sites, siteOf.get(i)!, f.tile);
    }

    const clusters = new Map<string, NpcSpawn[]>();
    for (const c of world.npcSpawns) push(clusters, c.config, c);

    return configs => {
        const rows: LocationRow[] = [];
        const inSites = new Map<Site, { tiles: Tile[]; configs: string[] }>();
        for (const config of configs) {
            const kinds = bySite.get(config);
            if (!kinds) {
                for (const c of clusters.get(config) ?? []) {
                    const { areaPath, centre, bbox, count, f2p } = c;
                    rows.push({ areaPath, centre, bbox, spawns: count, f2p, roam: c });
                }
                continue;
            }
            const kind = KINDS.map(([k]) => k).find(k => kinds.has(k))!;
            for (const [site, tiles] of kinds.get(kind)!) {
                const into = inSites.get(site) ?? { tiles: [], configs: [] };
                inSites.set(site, { tiles: [...into.tiles, ...tiles], configs: [...into.configs, config] });
            }
        }
        for (const [site, { tiles, configs: here }] of inSites)
            rows.push({
                areaPath: site.areaPath,
                centre: centreOf(tiles),
                bbox: site.bbox,
                spawns: tiles.length,
                f2p: site.f2p,
                roam: site.roam ? roamOf(here, site.bbox, movement) : undefined,
                movement: site.movement ? Object.keys(site.movement) : undefined,
            });
        return rows;
    };
}

/**
 * One row per site or spawn cluster, with the leaf area linked to its place page and its town in parentheses.
 * Wander and roam are how far the npcs walk on their own (Chebyshev tiles past the spawns' box, and that box grown
 * by it); a scripted move past that is named with its line. The area to copy covers the roam (the box without one);
 * a fishing site's is its spots' movement cover, on its resource pages.
 */
function locations(rows: readonly LocationRow[], areas: Areas, path: string): string[] {
    if (!rows.length) return [];
    const sorted = [...rows].sort(
        (a, b) =>
            cmp(areas.label(a.areaPath), areas.label(b.areaPath)) ||
            a.centre.level - b.centre.level ||
            a.centre.x - b.centre.x ||
            a.centre.z - b.centre.z,
    );
    const copy = ({ movement, roam, bbox, centre }: LocationRow): string =>
        movement
            ? movementLinks(
                  path,
                  movement.map(t => [t, t]),
              )
            : coverCell(boxCover(roam?.roam ?? bbox, centre.level));
    return section(rows.length > 1 ? '## Locations' : '## Location', [
        '| Area | Centre | Box | Spawns | Wander | Roam | Respawn | Moves | Area to copy | F2P |',
        '|------|--------|-----|--------|--------|------|---------|-------|--------------|-----|',
        ...sorted.map(row => {
            const r = row.roam;
            const cells = [
                areaCell(path, areas, row.areaPath),
                coord(row.centre),
                box(row.bbox),
                row.spawns,
                r ? r.wander : '-',
                r ? box(r.roam) : '-',
                r ? `${r.respawnTicks} ticks` : '-',
                r?.moves ? `${r.moves.how} (${r.moves.source})` : '-',
                copy(row),
                row.f2p ? 'yes' : 'no',
            ];
            return `| ${cells.join(' | ')} |`;
        }),
    ]);
}

function interactions(npc: Npc): string[] {
    const options = fights(npc) ? [] : ops(npc).filter(op => op && op !== 'Attack');
    if (!options.length) return [];
    return section('## Interactions', [
        '| Option | Action |',
        '|--------|--------|',
        ...options.map(op => `| ${op} | ${op} |`),
    ]);
}

const SHARED_TABLES: Readonly<Record<string, string>> = {
    '~randomherb': 'Herbs (varies)',
    '~randomjewel': 'Gems (varies)',
    '~ultrarare_getitem': 'Rare drop table',
    '~megararetable': 'Mega-rare drop table',
    '~randomjunk': 'Junk items (varies)',
};

/** What an npc's page lists as drops, by display name. */
interface PageDrops {
    /** The `death_drop` of a fighting npc. */
    corpse: string | undefined;
    /** What its table gives beside it on every kill. */
    always: { item: string; quantity: number }[];
    rows: (DropRow & { item: string })[];
}

/** The first table with rows that a variant's own trigger or its category's rolls, else the last one they have. */
function tableOf(variants: readonly Npc[], tables: ReadonlyMap<string, DropTable>): DropTable | undefined {
    const own = variants
        .flatMap(v => [v.config, `_${last(v.cfg, 'category')}`])
        .flatMap(trigger => tables.get(trigger) ?? []);
    return own.find(t => t.rows.length) ?? own.at(-1);
}

function dropsOf(variants: readonly Npc[], table: DropTable | undefined, itemName: (obj: string) => string): PageDrops {
    // The commonest of the variants' death drops: bones where a fighting one names none.
    const corpses = new Map<string, number>();
    for (const v of variants) {
        const obj = v.params.get('death_drop') || (fights(v) ? 'bones' : 'null');
        if (obj !== 'null') corpses.set(obj, (corpses.get(obj) ?? 0) + 1);
    }
    const corpse = [...corpses].sort(([, a], [, b]) => b - a)[0]?.[0];
    return {
        corpse: corpse && fights(variants[0]!) ? itemName(corpse) : undefined,
        always: (table?.always ?? []).map(d => ({ item: itemName(d.obj), quantity: d.quantity })),
        rows: (table?.rows ?? []).map(row => ({ ...row, item: itemName(row.obj) })),
    };
}

const rarity = (row: DropRow): string => `${row.numerator}/${row.denominator}${row.membersOnly ? ' (members)' : ''}`;

function dropSection(name: string, npc: Npc, { corpse, always, rows }: PageDrops): string[] {
    const none = !rows.length && (!fights(npc) || (!corpse && !always.length));
    return [
        '## Drops',
        '',
        ...(corpse ? [`Always drops: ${corpse}`, ''] : []),
        ...always.map(d => `Always drops: ${d.item}${d.quantity > 1 ? ` (x${d.quantity})` : ''}`),
        ...(always.length ? [''] : []),
        ...(rows.length ? ['| Item | Rarity |', '|------|--------|'] : []),
        ...rows.map(r => `| ${r.item}${r.quantity === '1' ? '' : ` (x${r.quantity})`} | ${rarity(r)} |`),
        ...(rows.length ? [''] : []),
        ...(none ? [`${name} has no drops.`, ''] : []),
    ];
}

/** Each item's npcs in their pages' order, once each; a drop whose amount is a script expression is left out. */
function dropsByItem(pages: ReadonlyMap<string, { name: string; drops: PageDrops }>): Map<string, NpcDrop[]> {
    const byItem = new Map<string, NpcDrop[]>();
    for (const [slug, { name, drops }] of [...pages].sort(([a], [b]) => cmp(pagePath(a), pagePath(b)))) {
        const from = { npc: name, slug };
        for (const item of [...(drops.corpse ? [drops.corpse] : []), ...drops.always.map(d => d.item)])
            push(byItem, item, { ...from, rarity: 'Always' });
        for (const row of drops.rows)
            if (/^[\d-]+$/.test(row.quantity) && !byItem.get(row.item)?.some(d => d.slug === slug))
                push(byItem, row.item, { ...from, rarity: rarity(row) });
    }
    return byItem;
}

function notes(variants: readonly Npc[], clue: DropTable['clue']): string[] {
    const npc = variants[0]!;
    const quest = npc.file.match(/quests\/quest_(\w+)\//)?.[1];
    const category = last(npc.cfg, 'category');
    return [
        ...(quest ? [`- Associated with the **${prettyName(quest)}** quest.`] : []),
        ...(variants.length > 1
            ? [`- Has ${variants.length} visual variants (${variants.map(v => v.config).join(', ')}).`]
            : []),
        ...(huntmode(npc) === 'cowardly' ? ['- Will flee from combat when attacked.'] : []),
        ...(last(npc.cfg, 'givechase') === 'false' ? ['- Does not chase players.'] : []),
        ...(huntmode(npc).includes('aggressive') ? ['- Will attack nearby players on sight.'] : []),
        ...(ops(npc).includes('Pickpocket') ? ['- Can be pickpocketed for Thieving experience.'] : []),
        ...(category && !category.startsWith('category_') ? [`- Category: ${prettyName(category)}.`] : []),
        ...(clue ? [`- Can drop ${clue} clue scrolls.`] : []),
    ];
}
