// The item pages (wiki/items), one per display name: what the item is and does, where it lies on the ground, and the
// shops and npcs it comes from.
import { params } from './world/classify';
import { areaResolver } from './world/area-resolve';
import { type Equipment, readEquipment } from './world/model/items';
import { areaCell, areasOf, section } from './world/render/common';
import { hasPage, nameSlug, prettyName } from './world/render/names';
import { last, type Config } from './world/sources/configs';
import type { MapObj } from './world/sources/maps';
import type { Sources } from './world/sources/read';
import { DEFAULT_PRICES, readShops, titleOf } from './world/sources/shops';
import { stalePages, type Pages } from './world/stale';
import type { World } from './world/types';
import { cmp, packId, push } from './world/util';
import type { NpcDrop } from './generate-npcs';

const ITEM_DIR = 'wiki/items';

interface Item {
    config: string;
    name: string;
    cfg: Config;
    params: ReadonlyMap<string, string>;
    /** The config's file, relative to server/content/scripts. */
    file: string;
    cost: number;
    /** The last `wearpos`: the slot it is worn in. */
    wearpos: string | undefined;
}

const SLOTS: Readonly<Record<string, string>> = {
    hat: 'Head',
    back: 'Back',
    front: 'Front',
    righthand: 'Weapon',
    torso: 'Body',
    lefthand: 'Shield',
    arms: 'Arms',
    legs: 'Legs',
    head: 'Head',
    hands: 'Hands',
    feet: 'Feet',
    jaw: 'Jaw',
    ring: 'Ring',
    quiver: 'Ammo',
};

const ATTACK = ['stabattack', 'slashattack', 'crushattack', 'magicattack', 'rangeattack'];
const DEFENCE = ['stabdefence', 'slashdefence', 'crushdefence', 'magicdefence', 'rangedefence'];
const STATS = [...ATTACK, ...DEFENCE, 'strengthbonus', 'rangebonus', 'prayerbonus'];

/** `stabattack` -> `Stab Attack`. */
const statName = (stat: string): string => prettyName(stat.replace(/(attack|defence|bonus)$/, '_$1'));

const has = (item: Item, stats: readonly string[]): boolean => stats.some(s => item.params.has(s));
const isYes = (item: Item, key: string): boolean => last(item.cfg, key) === 'yes';
const untradeable = (item: Item): boolean => last(item.cfg, 'tradeable') === 'no';

const THROWN = ['arrow', 'bolt', 'dart', 'javelin', 'throwing'];

/** An item's type and, when it is worn, its slot. The first rule that holds decides. */
function typeOf(item: Item): { type: string; slot: string | null } {
    const { wearpos, file } = item;
    const category = last(item.cfg, 'category') ?? '';
    const attacks = has(item, ATTACK);
    const slot = wearpos ? (SLOTS[wearpos] ?? wearpos) : null;
    if (wearpos === 'quiver' || (attacks && isYes(item, 'stackable') && THROWN.some(t => category.includes(t))))
        return { type: 'Ammunition', slot: 'Ammo' };
    if (wearpos === 'righthand' && attacks) return { type: 'Weapon', slot };
    if (wearpos && wearpos !== 'righthand' && (attacks || has(item, DEFENCE))) return { type: 'Armour', slot };
    if (category.includes('rune') || file.includes('runes')) return { type: 'Rune', slot: null };
    if (last(item.cfg, 'iop1') === 'Eat') return { type: 'Food', slot: null };
    if (last(item.cfg, 'iop1') === 'Drink') return { type: 'Potion', slot: null };
    if (file.includes('quest') && untradeable(item)) return { type: 'Quest Item', slot: null };
    if (wearpos === 'righthand') return { type: 'Tool', slot };
    if (wearpos) return { type: 'Armour', slot };
    return { type: 'Other', slot: null };
}

/** Which of the items sharing a display name its page describes: the lowest by the first of these that differs. */
const PREFERENCE: readonly ((item: Item) => number)[] = [
    i => Number(i.file.includes('quest')),
    i => Number(untradeable(i)),
    i => Number(!has(i, STATS)),
    i => Number(!i.wearpos),
    i => -i.cost,
];

/**
 * The items with a page: those of a name, less the notes, the tutorial's, and the configs that only draw another
 * (a stack's `count<n>` looks, `dummyitem=inv_only`).
 */
function readItems({ objs, origins }: Sources): Item[] {
    const paged = [...objs].filter(([config]) => hasPage(origins.obj.get(config)!));
    const looks = new Set(
        paged.flatMap(([, cfg]) =>
            Object.entries(cfg).flatMap(([key, values]) =>
                /^count\d+$/.test(key) ? values.map(v => v.split(',')[0]!) : [],
            ),
        ),
    );
    return paged.flatMap(([config, cfg]) => {
        const file = origins.obj.get(config)!;
        const name = last(cfg, 'name');
        if (!name || config.startsWith('cert_') || config === 'template_for_cert') return [];
        if (file.startsWith('tutorial/') || looks.has(config) || last(cfg, 'dummyitem') === 'inv_only') return [];
        const cost = Number(last(cfg, 'cost') ?? 0);
        return [{ config, name, cfg, params: params(cfg), file, cost, wearpos: last(cfg, 'wearpos') }];
    });
}

/** The item pages, and those in wiki/items that are no longer among them. `drops`: the npcs that drop each item. */
export function itemPages(world: World, sources: Sources, drops: ReadonlyMap<string, readonly NpcDrop[]>): Pages {
    const id = (item: Item) => packId(sources.packs.obj.id, item.config);
    const byName = new Map<string, Item[]>();
    for (const item of readItems(sources)) push(byName, item.name, item);

    const sellers = new Map<string, { title: string; sell: number }[]>();
    for (const shop of readShops(sources))
        for (const { obj } of shop.stock)
            push(sellers, obj, { title: titleOf(shop), sell: (shop.owners[0] ?? DEFAULT_PRICES).sell });

    const ground = new Map<string, MapObj[]>();
    for (const o of sources.map.objs) push(ground, sources.packs.obj.name.get(o.id)!, o);

    const areas = areasOf(world);
    const areaAt = areaResolver(world.areas);
    const questToken = (varp: string) => `quest:${world.quests.find(q => q.varp === varp)?.id ?? varp}`;
    const equipment = readEquipment(sources);

    const files = new Map<string, string>();
    for (const [name, items] of [...byName].sort(([a], [b]) => cmp(a, b))) {
        items.sort((a, b) => {
            const rule = PREFERENCE.find(rank => rank(a) !== rank(b)) ?? id;
            return rule(a) - rule(b);
        });
        const item = items[0]!;
        const path = `${ITEM_DIR}/${nameSlug(name)}.md`;
        const spawns = items.flatMap(i => ground.get(i.config) ?? []);
        const shops = new Map<string, { title: string; price: number }>();
        for (const { title, sell } of items.flatMap(i => sellers.get(i.config) ?? [])) {
            const price = Math.max(1, Math.floor((item.cost * sell) / 1000));
            if (!shops.has(nameSlug(title))) shops.set(nameSlug(title), { title, price });
        }
        const sold = [...shops].map(([slug, s]) => `- Sold by: [${s.title}](../shops/${slug}.md) for ${s.price} gp`);
        const dropped = (drops.get(name) ?? []).map(
            d => `- Dropped by: [${d.npc}](../npcs/${d.slug}.md) (${d.rarity})`,
        );
        files.set(
            path,
            [
                ...describe(item),
                ...combatStats(item, item.wearpos ? equipment(item.config) : undefined, questToken),
                ...section('## Spawn Locations', spawnRows(spawns, path)),
                ...section('## Sources', [...sold, ...dropped]),
            ].join('\n'),
        );
    }
    return { files, stale: stalePages(ITEM_DIR, files) };

    /** One row per area and floor: the quantities summed, every tile listed (x then z), `xN` for a stack. */
    function spawnRows(spawns: readonly MapObj[], path: string): string[] {
        const rows = new Map<string, { area: string[]; level: number; spawns: MapObj[] }>();
        for (const s of spawns) {
            const area = areaAt(s.tile);
            const key = `${area.join('/')} ${s.tile.level}`;
            if (!rows.has(key)) rows.set(key, { area, level: s.tile.level, spawns: [] });
            rows.get(key)!.spawns.push(s);
        }
        if (!rows.size) return [];
        return [
            '| Area | Floor | Quantity | Tiles (x, z) |',
            '|------|-------|----------|--------------|',
            ...[...rows.values()]
                .sort(
                    (a, b) =>
                        cmp(areas.label(a.area), areas.label(b.area)) ||
                        cmp(a.area.join('/'), b.area.join('/')) ||
                        a.level - b.level,
                )
                .map(row => {
                    const floor = row.level === 0 ? 'Ground' : `Floor ${row.level}`;
                    const total = row.spawns.reduce((n, s) => n + s.quantity, 0);
                    const tiles = row.spawns
                        .sort((a, b) => a.tile.x - b.tile.x || a.tile.z - b.tile.z)
                        .map(s => `(${s.tile.x}, ${s.tile.z})${s.quantity > 1 ? ` x${s.quantity}` : ''}`);
                    return `| ${areaCell(path, areas, row.area)} | ${floor} | ${total} | ${tiles.join(', ')} |`;
                }),
        ];
    }
}

function describe(item: Item): string[] {
    const desc = last(item.cfg, 'desc');
    const weight = last(item.cfg, 'weight');
    const { type, slot } = typeOf(item);
    return [
        `# ${item.name}`,
        '',
        ...(desc ? [`*${desc}*`, ''] : []),
        '| Detail | |',
        '|---|---|',
        `| **Type** | ${type} |`,
        `| **Members** | ${isYes(item, 'members') ? 'Yes' : 'No'} |`,
        ...(weight ? [`| **Weight** | ${weight} |`] : []),
        `| **Value** | ${item.cost} gp |`,
        ...(slot ? [`| **Equipable** | Yes — ${slot} |`] : []),
        ...(isYes(item, 'stackable') ? ['| **Stackable** | Yes |'] : []),
        ...(untradeable(item) ? ['| **Tradeable** | No |'] : []),
        '',
    ];
}

/** A worn item's bonuses, and what wielding it needs: `worn` is what the combat model reads of it. */
function combatStats(item: Item, worn: Equipment | undefined, questToken: (varp: string) => string): string[] {
    if (!worn || !typeOf(item).slot || !has(item, STATS)) return [];
    const { wield, attackRate } = worn;
    const levels = Object.entries(wield?.levels ?? {}).filter(([, level]) => level > 1);
    // Ammunition: the bow's own level must reach it (skill_combat/scripts/player/player_ranged.rs2:82).
    const ammoLevel = !wield || item.wearpos === 'quiver' ? item.params.get('levelrequire') : undefined;
    return section('## Combat Stats', [
        '| Stat | Value |',
        '|------|-------|',
        ...STATS.flatMap(stat => {
            const value = item.params.get(stat);
            return value === undefined ? [] : [`| ${statName(stat)} | ${Number(value) > 0 ? '+' : ''}${value} |`];
        }),
        ...(levels.length
            ? [`| Level to Wield | ${levels.map(([skill, level]) => `${prettyName(skill)} ${level}`).join(', ')} |`]
            : []),
        ...(wield?.quests ?? []).map(varp => `| Quest to Wield | ${questToken(varp)} |`),
        ...(ammoLevel ? [`| Bow Level Needed | ${ammoLevel} |`] : []),
        ...(item.wearpos === 'righthand' ? [`| Ticks per Attack | ${attackRate} |`] : []),
    ]);
}
