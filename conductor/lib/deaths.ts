// The deaths of a `--go-on` route, conductor/runs/<bot>/deaths.json: how many, in which legs, and what they cost. After
// the second the route plays only the legs that need nothing lost (lib/route.ts, lib/route-needs.ts needsLost), however
// many processes it is started in. The file holds for the code it was written under: a repair is a fresh start, as is a
// route-reload or a loaded save.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const deathsPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'deaths.json');

export const dropDeaths = (path: string): void => rmSync(path, { force: true });

interface DeathsFile {
    code: string;
    count: number;
    legs: string[];
    lost: string[];
}

/** RouteDeps.goOn.deaths. */
export interface DeathBook {
    readonly count: number;
    /** The legs that ended in one. */
    readonly legs: readonly string[];
    /** The names of all that was carried or worn at a death and was gone after it, whether or not replaced since. */
    readonly lost: readonly string[];
    /** The leg just run ended in a death. */
    died(leg: string): void;
}

function readDeaths(path: string, code: string): DeathsFile {
    const none = { code, count: 0, legs: [], lost: [] };
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null;
        const ok = f?.code === code && typeof f.count === 'number' && Array.isArray(f.legs) && Array.isArray(f.lost);
        return ok ? (f as DeathsFile) : none;
    } catch {
        return none;
    }
}

const carried = (s: BotWorldState) => new Set([...s.inventory, ...s.equipment].map(i => i.name));

/** Follows the bot's deaths on `sdk` for the life of the process, from what the file says of the ones before. */
export function deathBook(
    sdk: { getState(): BotWorldState | null; onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; code: string; warn(msg: string): void },
): DeathBook {
    const file = readDeaths(o.path, o.code);
    let last = sdk.getState();
    /** What was carried at the deaths `died` has not been told of yet. */
    let had = new Set<string>();
    sdk.onStateUpdate(s => {
        // a new client counts its respawns from 0
        if (last?.player && s.player && s.player.respawnCount > last.player.respawnCount)
            had = had.union(carried(last));
        if (s.player) last = s;
    });
    return {
        get count() {
            return file.count;
        },
        get legs() {
            return file.legs;
        },
        get lost() {
            return file.lost;
        },
        died(leg) {
            const kept = last ? carried(last) : new Set<string>();
            file.count++;
            file.legs = [...new Set([...file.legs, leg])];
            file.lost = [...new Set([...file.lost, ...had.difference(kept)])];
            had = new Set();
            try {
                mkdirSync(dirname(o.path), { recursive: true });
                writeFileSync(`${o.path}.tmp`, `${JSON.stringify(file)}\n`);
                renameSync(`${o.path}.tmp`, o.path);
            } catch (e) {
                o.warn(`deaths not kept: ${errMessage(e)}`);
            }
        },
    };
}
