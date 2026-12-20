// Memoized loads of the real game data (world, game data, configs of a kind) for the `*.real.test.ts` files: each is read once per test process.
import { loadWorld } from '../load';
import { readGameData } from '../model/families/index';
import { readConfigs } from '../sources/configs';
import type { DbRow } from '../sources/dbrows';

let world: ReturnType<typeof loadWorld> | undefined;
let data: ReturnType<typeof readGameData> | undefined;
const loaded = new Map<string, ReturnType<typeof readConfigs>>();

export const realWorld = (): ReturnType<typeof loadWorld> => (world ??= loadWorld());
export const gameData = (): ReturnType<typeof readGameData> => (data ??= readGameData());
export const configs = (kind: Parameters<typeof readConfigs>[0]): ReturnType<typeof readConfigs> => {
    let c = loaded.get(kind);
    if (!c) loaded.set(kind, (c = readConfigs(kind)));
    return c;
};

/**
 * The real game data with dbrow `name`'s data replaced by `edit` of a copy of it: a fault real data does not have. A
 * name no row has throws, so a renamed row can't leave the edit silently undone.
 */
export const withRowEdited = (
    name: string,
    edit: (d: DbRow['data']) => DbRow['data'],
): ReturnType<typeof readGameData> => {
    const real = gameData();
    if (!real.dbrows.some(r => r.row === name)) throw new Error(`no dbrow ${name}`);
    return {
        ...real,
        dbrows: real.dbrows.map(r => (r.row === name ? { ...r, data: edit(structuredClone(r.data)) } : r)),
    };
};
