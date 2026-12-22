import { describe, expect, mock, test } from 'bun:test';
import * as fs from 'fs';
import { itemPages } from '../../generate-items';
import { npcPages } from '../../generate-npcs';
import { shopPages } from '../../generate-shops';
import { loadWorld } from '../load';

// readdirSync passes through, or lists in reverse while `reversed` is set: the filesystem lists in no fixed order.
const { readdirSync } = fs;
let reversed = false;
mock.module('fs', () => ({
    ...fs,
    readdirSync: (...args: Parameters<typeof readdirSync>) => {
        const list = readdirSync(...args);
        return reversed ? list.toReversed() : list;
    },
}));

/** The three generators' output, chained as build.ts does, with directories listed in reverse when `reverse`. */
function generate(reverse: boolean) {
    reversed = reverse;
    try {
        const world = loadWorld();
        const npcs = npcPages(world);
        const shops = shopPages(world, npcs.files);
        const items = itemPages(world, new Map([...npcs.files, ...shops.files]));
        return {
            files: new Map([...npcs.files, ...shops.files, ...items.files]),
            stale: [npcs.stale, shops.stale, items.stale],
        };
    } finally {
        reversed = false;
    }
}

describe('the npc, shop and item generators', () => {
    test('write the same pages whatever order the filesystem lists in', () => {
        const ahead = generate(false);
        const behind = generate(true);
        expect(behind.files.size).toBe(ahead.files.size);
        expect([...behind.files.keys()].filter(p => behind.files.get(p) !== ahead.files.get(p))).toEqual([]);
        expect(behind.stale).toEqual(ahead.stale);
    }, 30_000);
});

describe('itemPages on the real content', () => {
    test('reads drops from the npc pages it is given, not those on disk', () => {
        const npc = '# Zz Test\n\nAlways drops: Bones\n';
        const bones = itemPages(loadWorld(), new Map([['wiki/npcs/zz-test.md', npc]])).files.get('wiki/items/bones.md');
        expect(bones?.split('\n').filter(l => l.startsWith('- Dropped by:'))).toEqual([
            '- Dropped by: [Zz Test](../npcs/zz-test.md) (Always)',
        ]);
    });

    test('lists ground spawns as world tiles under world-index area names', () => {
        const plank = itemPages(loadWorld(), new Map()).files.get('wiki/items/plank.md') ?? '';
        expect(plank).toContain('(2552, 3574)');
        expect(plank).toContain('(2556, 3573)');
        expect(plank).not.toMatch(/\bm\d+_\d+\b/);
    }, 30_000);

    test('says what wielding an item needs, from the levelrequire scripts, and its speed, set or default', () => {
        const pages = itemPages(loadWorld(), new Map()).files;
        const rows = (item: string) =>
            (pages.get(`wiki/items/${item}.md`) ?? '').split('\n').filter(l => /Wield|per Attack|Bow Level/.test(l));
        expect(rows('rune-scimitar')).toEqual(['| Level to Wield | Attack 40 |', '| Ticks per Attack | 4 |']);
        expect(rows('dragon-longsword')).toEqual([
            '| Level to Wield | Attack 60 |',
            '| Quest to Wield | quest:zanaris |',
            '| Ticks per Attack | 5 |',
        ]);
        expect(rows('adamant-arrow')).toEqual(['| Bow Level Needed | 30 |']);
        expect(rows('bronze-dagger')).toEqual(['| Ticks per Attack | 4 |']);
    }, 30_000);

    test('rewrites the Items section of the README an earlier step left, above its Shops section', () => {
        const readme = '# Wiki\n\n## Shops\n\nshops\n';
        const out = itemPages(loadWorld(), new Map([['wiki/README.md', readme]])).files.get('wiki/README.md') ?? '';
        expect(out.startsWith('# Wiki\n\n## Items\n\n| Item | Type |\n')).toBe(true);
        expect(out.endsWith('\n## Shops\n\nshops\n')).toBe(true);
    });
});

describe('shopPages on the real content', () => {
    test("prices Razmire's two ownerless shops by the multipliers each ~openshop call passes", () => {
        const pages = shopPages(loadWorld()).files;
        const lines = (page: string, pattern: RegExp) =>
            (pages.get(`wiki/shops/${page}.md`) ?? '').split('\n').filter(l => pattern.test(l));
        // quest_mortton/scripts/razmire_keelgan.rs2:240 and :243.
        expect(lines('razmiregeneralstore', /multipliers|Olive oil\(3\)/)).toEqual([
            "No npc's `owned_shop` param names this shop; these prices use the multipliers its `~openshop` call passes, per mille of value at normal stock: 1300 to buy, 400 to sell, haggle delta 30 (quests/quest_mortton/scripts/razmire_keelgan.rs2:240).",
            '| [Olive oil(3)](../items/olive-oil-3.md) | 150 | 26 gp | 8 gp |',
        ]);
        expect(lines('razmirebuildingstore', /multipliers|Limestone brick/)).toEqual([
            "No npc's `owned_shop` param names this shop; these prices use the multipliers its `~openshop` call passes, per mille of value at normal stock: 1050 to buy, 650 to sell, haggle delta 40 (quests/quest_mortton/scripts/razmire_keelgan.rs2:243).",
            '| [Limestone brick](../items/limestone-brick.md) | 1000 | 21 gp | 13 gp |',
        ]);
    }, 30_000);
});
