// INI-style configs (.loc/.npc/.obj/.struct/.varbit/.enum/.param/.hunt/.inv): `[name]` then `key=value`. A key may repeat (data=, param=).
import { readFileSync } from 'fs';
import { join } from 'path';
import { Glob } from 'bun';
import { SCRIPTS } from '../paths';

export type Config = Record<string, string[]>;

export function parseConfigs(text: string): Map<string, Config> {
    const out = new Map<string, Config>();
    let cur: Config | undefined;
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        const header = line.match(/^\[([^\]]+)\]$/);
        if (header) {
            cur = {};
            out.set(header[1]!, cur);
            continue;
        }
        if (!cur || !line || line.startsWith('//')) continue;
        const eq = line.indexOf('=');
        if (eq < 1) continue;
        (cur[line.slice(0, eq)] ??= []).push(line.slice(eq + 1));
    }
    return out;
}

/**
 * Reads every config of one kind into a single map and throws on a name defined twice, naming both
 * files, as the engine packer does (`Duplicate config found`, server/engine/tools/pack/config/PackShared.ts
 * readConfigs), so no precedence rule is needed.
 */
export function collectConfigs(files: [file: string, text: string][]): Map<string, Config> {
    const out = new Map<string, Config>();
    const origin = new Map<string, string>();
    for (const [file, text] of files) {
        for (const [name, config] of parseConfigs(text)) {
            if (out.has(name)) throw new Error(`Duplicate config found: ${name} in ${origin.get(name)} and ${file}`);
            out.set(name, config);
            origin.set(name, file);
        }
    }
    return out;
}

type ConfigKind = 'loc' | 'npc' | 'obj' | 'struct' | 'varbit' | 'enum' | 'param' | 'hunt' | 'inv';

/** Every config file of a kind, all `_unpack/<rev>` dumps included and `_test/` left out, by path under SCRIPTS. */
const configFiles = (kind: ConfigKind): [file: string, text: string][] =>
    [...new Glob(`**/*.${kind}`).scanSync(SCRIPTS)]
        .filter(f => !f.startsWith('_test/'))
        .sort()
        .map(f => [f, readFileSync(join(SCRIPTS, f), 'utf8')]);

/** Every config of a kind. */
export const readConfigs = (kind: ConfigKind): Map<string, Config> => collectConfigs(configFiles(kind));

/** The file each config of a kind is in, relative to server/content/scripts. */
export const readConfigOrigins = (kind: ConfigKind): Map<string, string> =>
    new Map(configFiles(kind).flatMap(([file, text]) => [...parseConfigs(text).keys()].map(name => [name, file])));

export const first = (c: Config | undefined, key: string): string | undefined => c?.[key]?.[0];

/** A key's last value: of a key written twice the game keeps the later one, as it decodes them in order. */
export const last = (c: Config | undefined, key: string): string | undefined => c?.[key]?.at(-1);
