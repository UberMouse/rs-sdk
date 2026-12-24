import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ITEM_SPAWNS } from '../../lib/item-spawns';

const CONTENT = join(import.meta.dir, '../../../server/content');

/** The obj config's debugname for each listed item; names shared by several objs are pinned here. */
const DEBUGNAMES: Record<keyof typeof ITEM_SPAWNS, string> = {
    'Blue dragon scale': 'blue_dragon_scale',
    Bucket: 'bucket_empty',
    'Cadava berries': 'cadavaberries',
    Cannonball: 'mcannonball',
    'Doogle leaves': 'doogleleaves',
    Dwellberries: 'dwellberries',
    Egg: 'egg',
    'Equa leaves': 'equa_leaves',
    'Fish food': 'fish_food',
    'Glassblowing pipe': 'glassblowingpipe',
    'Insect repellent': 'insect_repellent',
    Plank: 'woodplank',
    Poison: 'poison',
    Redberries: 'redberries',
    'Snape grass': 'snape_grass',
    Spade: 'spade',
    Tinderbox: 'tinderbox',
    Tomato: 'tomato',
    'Washing bowl': 'bowl_empty_filliman',
};

/** `x,z` of every map spawn of each obj id, from the OBJ sections of the content maps. */
function mapSpawns(): Map<number, string[]> {
    const out = new Map<number, string[]>();
    for (const file of new Glob('maps/m*.jm2').scanSync(CONTENT)) {
        const [mx, mz] = file
            .match(/m(\d+)_(\d+)/)!
            .slice(1)
            .map(Number) as [number, number];
        let objs = false;
        for (const line of readFileSync(join(CONTENT, file), 'utf8').split('\n')) {
            if (line.startsWith('====')) objs = line.includes('OBJ');
            else if (objs && line.trim()) {
                const [, x, z, id] = line.match(/^\d+ (\d+) (\d+): (\d+)/)!.map(Number) as number[];
                const tiles = out.get(id!) ?? [];
                tiles.push(`${mx * 64 + x!},${mz * 64 + z!}`);
                out.set(id!, tiles);
            }
        }
    }
    return out;
}

test('ITEM_SPAWNS lists exactly the tiles the maps spawn each item on', () => {
    const ids = new Map(
        readFileSync(join(CONTENT, 'pack/obj.pack'), 'utf8')
            .split('\n')
            .filter(Boolean)
            .map(l => l.trim().split('='))
            .map(([id, name]) => [name!, Number(id)]),
    );
    const spawns = mapSpawns();
    for (const [item, tiles] of Object.entries(ITEM_SPAWNS)) {
        const id = ids.get(DEBUGNAMES[item as keyof typeof ITEM_SPAWNS])!;
        const listed = tiles.map(t => `${t.x},${t.z}`).sort();
        expect({ item, tiles: listed }).toEqual({ item, tiles: [...(spawns.get(id) ?? [])].sort() });
    }
});
