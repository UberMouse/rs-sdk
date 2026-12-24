// world.json: one line per feature, site or row, so a change of the world reads as a diff of lines.
import type { World } from './types';

/** `"key": [` then one JSON line per item, or `"key": []`. */
const jsonList = (key: string, xs: readonly unknown[]): string =>
    `  "${key}": [` + (xs.length ? `\n${xs.map(x => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]` : ']');

/** `"key": {` then one `"id": <JSON>` line per entry, or `"key": {}`. */
const jsonRecord = (key: string, record: Readonly<Record<string, unknown>>): string => {
    const entries = Object.entries(record);
    return (
        `  "${key}": {` +
        (entries.length
            ? `\n${entries.map(([id, x]) => `    ${JSON.stringify(id)}: ${JSON.stringify(x)}`).join(',\n')}\n  }`
            : '}')
    );
};

/**
 * Two-space JSON with one area, feature, site, npc spawn cluster, connector, quest, loadout rule,
 * transport, gate, crossing or method per line, so a diff shows which ones changed. Keys keep the order the objects were built in,
 * and undefined fields are left out as JSON.stringify does.
 */
export function serializeWorld(world: World): string {
    return [
        '{',
        `  "format": ${JSON.stringify(world.format)},`,
        `  "generatedFrom": ${JSON.stringify(world.generatedFrom)},`,
        jsonList('areas', world.areas) + ',',
        jsonList('features', world.features) + ',',
        jsonList('sites', world.sites) + ',',
        jsonList('npcSpawns', world.npcSpawns) + ',',
        jsonList('connectors', world.connectors) + ',',
        jsonList('quests', world.quests) + ',',
        jsonRecord('loadoutRules', world.loadoutRules) + ',',
        jsonList('transports', world.transports) + ',',
        jsonList('gates', world.gates) + ',',
        jsonList('crossings', world.crossings) + ',',
        jsonList('methods', world.methods),
        '}',
        '',
    ].join('\n');
}
