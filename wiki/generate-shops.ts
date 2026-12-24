// The shop pages (wiki/shops), one per restocking inventory: who keeps it, where, and its stock with its prices.
import { centreOf } from './world/place';
import { areaCell, areasOf, coord } from './world/render/common';
import { hasPage, nameSlug, prettyName } from './world/render/names';
import { last } from './world/sources/configs';
import type { Sources } from './world/sources/read';
import {
    DEFAULT_PRICES,
    readOpeners,
    readShops,
    titleOf,
    type Openers,
    type OpenshopCall,
    type Shop,
} from './world/sources/shops';
import { stalePages, type Pages } from './world/stale';
import type { Site, Tile, World } from './world/types';
import { cmp, push } from './world/util';

const SHOP_DIR = 'wiki/shops';

/** The Location a shop page gives, by the folder its first owner's config is in, or the inventory's. */
const AREAS: Readonly<Record<string, string>> = {
    area_lumbridge: 'Lumbridge',
    area_alkharid: 'Al Kharid',
    area_ardougne_east: 'East Ardougne',
    area_ardougne_west: 'West Ardougne',
    area_barbarian_village: 'Barbarian Village',
    area_barbarian_outpost: 'Barbarian Outpost',
    area_brimhaven: 'Brimhaven',
    area_camelot: 'Camelot',
    area_canifis: 'Canifis',
    area_catherby: 'Catherby',
    area_combat_training: 'Combat Training Camp',
    area_desert: 'Desert',
    area_draynor: 'Draynor Village',
    area_edgeville: 'Edgeville',
    area_entrana: 'Entrana',
    area_falador: 'Falador',
    area_fishing_platform: 'Fishing Platform',
    area_gnome: 'Tree Gnome Stronghold',
    area_karamja: 'Karamja',
    area_lostcity: 'Zanaris',
    area_mage_arena: 'Mage Arena',
    area_port_sarim: 'Port Sarim',
    area_rimmington: 'Rimmington',
    area_seers: "Seers' Village",
    area_shilo: 'Shilo Village',
    area_taverly: 'Taverley',
    area_varrock: 'Varrock',
    area_white_wolf_mountain: 'White Wolf Mountain',
    area_wilderness: 'Wilderness',
    area_wizard_tower: 'Wizard Tower',
    area_yanille: 'Yanille',
    areas_heroes_guild: "Heroes' Guild",
    monastery: 'Monastery',
};

const areaOfFile = (file: string): string => {
    const folder = file.match(/^(?:areas\/)?(\w+)\//)?.[1];
    return folder === undefined ? 'Unknown' : (AREAS[folder] ?? prettyName(folder));
};

/** The shop pages, and those in wiki/shops that are no longer among them. */
export function shopPages(world: World, sources: Sources): Pages {
    const { objs, origins, callables, triggers } = sources;
    const openers = readOpeners(callables, triggers);
    const locate = shopLocator(world, openers);
    const item = (obj: string): { name: string; cost: number } => {
        const cfg = objs.has(obj) && hasPage(origins.obj.get(obj)!) ? objs.get(obj) : undefined;
        return { name: last(cfg, 'name') || prettyName(obj), cost: Number(last(cfg, 'cost') ?? 0) };
    };

    // Who the world index has as keeping each inventory: npc config -> name.
    const keepers = new Map<string, Map<string, string>>();
    for (const f of world.features)
        if (f.kind === 'shop' && f.source === 'npc')
            keepers.set(f.subtype, (keepers.get(f.subtype) ?? new Map()).set(f.config, f.name));

    const shops = readShops(sources)
        .map(shop => ({ shop, title: titleOf(shop) }))
        .sort((a, b) => cmp(a.title, b.title) || cmp(a.shop.inv, b.shop.inv));
    const slugs = new Set<string>();
    const files = new Map<string, string>();
    for (const { shop, title } of shops) {
        const slug = pageSlug(title, shop.inv, slugs);
        if (slugs.has(slug)) throw new Error(`two shop pages slug to ${slug}: the second is ${shop.inv}`);
        slugs.add(slug);
        const path = `${SHOP_DIR}/${slug}.md`;
        const owner = shop.owners[0];
        const file = owner ? origins.npc.get(owner.npc)! : origins.inv.get(shop.inv)!;
        // The owners, then npcs that keep it by a script and no owned_shop param (Razmire).
        const owned = new Set(shop.owners.map(o => o.npc));
        const others = [...(keepers.get(shop.inv) ?? [])].filter(([npc]) => !owned.has(npc)).map(([, name]) => name);
        const names = [...shop.owners.map(o => o.name), ...[...new Set(others)].sort(cmp)];
        files.set(
            path,
            [
                `# ${title}`,
                '',
                '| Detail | |',
                '|---|---|',
                `| **Owner** | ${names.map(n => `[${n}](../npcs/${nameSlug(n)}.md)`).join(', ') || 'Unknown'} |`,
                `| **Location** | ${areaOfFile(file)} |`,
                `| **Coordinates** | ${locate(shop.inv, path)} |`,
                `| **Type** | ${shop.general ? 'General Store' : 'Specialty Shop'} |`,
                '',
                ...stockSection(shop, openers.get(shop.inv)?.calls ?? [], item),
            ].join('\n'),
        );
    }
    return { files, stale: stalePages(SHOP_DIR, files) };
}

/**
 * A shop page's file slug. Two shops can share a title (Tutab's mm_magic_shop carries Ifaba's shop_title): the first
 * by inventory name keeps the title's slug, a later one adds its own name.
 */
export const pageSlug = (title: string, inv: string, taken: ReadonlySet<string>): string =>
    nameSlug(taken.has(nameSlug(title)) ? `${title} ${inv}` : title);

/**
 * The Coordinates a shop page shows, from the world index:
 * - Each shop site holding a feature that opens the page's inventory (the shop feature's subtype):
 *   the mean tile of those features there, which is the shopkeeper's spawn when one keeps it, and the
 *   site's area linked to its place page.
 * - A shop no site records is "not placed", with the reason in the data (world.real.test.ts pins
 *   these pages): no script opens the inventory, or one opens it only off members worlds (classify.ts
 *   reads members worlds only, membersCode), or one does but no shop feature has it (classify.ts
 *   gives a shopkeeper a feature per inventory its triggers open, so only an unplaced or unclassified
 *   opener leaves one out). Where that script is reached from an npc's own op trigger, the npc's shop
 *   sites follow; a call reached only through a dialogue choice's label argument names no npc, so
 *   only the file is given.
 */
function shopLocator(world: World, openers: Map<string, Openers>): (inv: string, pagePath: string) => string {
    const areas = areasOf(world);
    const siteOf = new Map(world.sites.flatMap(site => site.features.map(i => [i, site])));
    const shops = world.features.flatMap((f, i) => (f.kind === 'shop' ? [{ f, site: siteOf.get(i)! }] : []));

    // "(x, z) in [Area (Town)](link)" per site, the sites in label order.
    const placed = (fs: typeof shops, pagePath: string): string => {
        const bySite = new Map<Site, Tile[]>();
        for (const { f, site } of fs) push(bySite, site, f.tile);
        return [...bySite]
            .map(([site, tiles]) => ({ site, centre: centreOf(tiles) }))
            .sort(
                (a, b) =>
                    cmp(areas.label(a.site.areaPath), areas.label(b.site.areaPath)) ||
                    a.centre.level - b.centre.level ||
                    a.centre.x - b.centre.x ||
                    a.centre.z - b.centre.z,
            )
            .map(({ site, centre }) => `${coord(centre)} in ${areaCell(pagePath, areas, site.areaPath)}`)
            .join('; ');
    };

    return (inv, pagePath) => {
        const own = placed(
            shops.filter(s => s.f.subtype === inv),
            pagePath,
        );
        if (own) return own;
        const o = openers.get(inv);
        if (!o) return 'not placed: no script opens this inventory';
        const files = [...o.files].sort().join(', ');
        if (!o.members)
            return `not placed: ${files} opens it only off members worlds, on the other branch of a map_members test`;
        // Shop features of the npcs whose trigger opens it: none has this inventory, or it would be placed.
        const keepers = shops.filter(s => o.npcs.has(s.f.config));
        if (!keepers.length) return `not placed: ${files} opens it, but no shop site records it`;
        const names = [...new Set(keepers.map(s => s.f.name))].sort().join(', ');
        return `not placed: ${files} opens it from ${names}, whose shop site records another of their shops; ${names} at ${placed(keepers, pagePath)}`;
    };
}

/** The stock with its prices at normal stock: by the first owner's multipliers, else the ~openshop calls'. */
function stockSection(
    shop: Shop,
    calls: readonly OpenshopCall[],
    item: (obj: string) => { name: string; cost: number },
): string[] {
    const [owner] = shop.owners;
    const { sets, note } = owner ? { sets: [owner], note: undefined } : ownerlessPricing(calls);
    return [
        '## Stock',
        '',
        ...(note === undefined ? [] : [note, '']),
        '| Item | Stock | Buy Price | Sell Price |',
        '|------|-------|-----------|------------|',
        ...shop.stock.map(({ obj, quantity }) => {
            const { name, cost } = item(obj);
            const pays = sets.map(m => `${Math.max(1, Math.floor((cost * m.sell) / 1000))} gp`).join(' / ');
            const gets = sets.map(m => `${Math.floor((cost * m.buy) / 1000)} gp`).join(' / ');
            return `| [${name}](../items/${nameSlug(name)}.md) | ${quantity} | ${pays} | ${gets} |`;
        }),
        '',
    ];
}

/**
 * The multipliers an ownerless shop's page prices its stock by, one set per distinct set its ~openshop calls
 * pass, and the line saying where they come from. A call whose multipliers are not literals is named, not read.
 */
export function ownerlessPricing(calls: readonly OpenshopCall[]): {
    sets: { sell: number; buy: number }[];
    note: string;
} {
    const bySet = new Map<string, { prices: NonNullable<OpenshopCall['prices']>; ats: string[] }>();
    for (const { at, prices } of calls) {
        if (!prices) continue;
        const key = `${prices.sell}/${prices.buy}/${prices.haggle}`;
        const ats = bySet.get(key)?.ats ?? [];
        bySet.set(key, { prices, ats: ats.includes(at) ? ats : [...ats, at] });
    }
    const groups = [...bySet.values()].sort((a, b) => cmp(a.ats[0]!, b.ats[0]!));
    const unread = [...new Set(calls.filter(c => !c.prices).map(c => c.at))].sort(cmp);
    const unreadNote = unread.length
        ? ` The \`~openshop\` call at ${unread.join(', ')} passes multipliers that are not integer literals, which this page does not read.`
        : '';
    const lead = "No npc's `owned_shop` param names this shop";
    const numbers = ({ prices, ats }: (typeof groups)[number]) =>
        `${prices.sell} to buy, ${prices.buy} to sell, haggle delta ${prices.haggle} (${ats.join(', ')})`;
    if (!groups.length) {
        const why = unread.length ? '' : ' and no `~openshop` call opens it';
        return {
            sets: [DEFAULT_PRICES],
            note: `${lead}${why}, so these prices use this page's default multipliers (${DEFAULT_PRICES.sell} to buy, ${DEFAULT_PRICES.buy} to sell, per mille of value), not a shopkeeper's.${unreadNote}`,
        };
    }
    const note =
        groups.length === 1
            ? `${lead}; these prices use the multipliers its \`~openshop\` call passes, per mille of value at normal stock: ${numbers(groups[0]!)}.`
            : `${lead}, and its \`~openshop\` calls pass different multipliers, per mille of value at normal stock: ${groups.map(numbers).join('; ')}. Each price below gives them in that order.`;
    return { sets: groups.map(({ prices }) => ({ sell: prices.sell, buy: prices.buy })), note: note + unreadNote };
}
