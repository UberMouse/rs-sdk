// Memoized loads of the real game data (world, game data, configs of a kind) for the `*.real.test.ts` files: each is read once per test process.
import { loadWorld } from '../load';
import { readGameData } from '../model/families/index';
import { readConfigs } from '../sources/configs';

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
