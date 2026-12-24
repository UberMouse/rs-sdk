// The game files a build of the world and its pages reads, each once: readSources is the build's first step, and
// what follows it computes from this alone.
import { readGameData, type GameData } from '../model/families/index';
import { readConfigOrigins, readConfigs, type Config } from './configs';
import { readAllMapSquares, type MapPlacements } from './maps';
import { readMovementDefaults, type MovementDefaults } from './npc-movement';
import { readPack, type Pack } from './packs';
import { parseCallables, parseTriggers, type Callable, type Trigger } from './triggers';
import { readZones, type Zones } from './zones';

export interface Sources extends Required<GameData> {
    triggers: Trigger[];
    callables: Callable[];
    invs: ReadonlyMap<string, Config>;
    varbits: ReadonlyMap<string, Config>;
    packs: Record<'loc' | 'npc' | 'obj' | 'varp', Pack>;
    /** The file each config is in, relative to server/content/scripts. */
    origins: Record<'npc' | 'obj' | 'inv', ReadonlyMap<string, string>>;
    map: MapPlacements;
    zones: Zones;
    movementDefaults: MovementDefaults;
}

export function readSources(): Sources {
    const data = readGameData();
    return {
        ...data,
        triggers: data.scripts.flatMap(([file, text]) => parseTriggers(file, text)),
        callables: data.scripts.flatMap(([file, text]) => parseCallables(file, text)),
        invs: readConfigs('inv'),
        varbits: readConfigs('varbit'),
        packs: { loc: readPack('loc'), npc: readPack('npc'), obj: readPack('obj'), varp: readPack('varp') },
        origins: {
            npc: readConfigOrigins('npc'),
            obj: readConfigOrigins('obj'),
            inv: readConfigOrigins('inv'),
        },
        map: readAllMapSquares(),
        zones: readZones(),
        movementDefaults: readMovementDefaults(),
    };
}
