// The deaths of a `--go-on` route, conductor/runs/<bot>/deaths.json: how many, in which legs, and what they cost. After
// the second the route plays only the legs that need nothing lost (lib/route.ts, lib/route-needs.ts needsLost), however
// many processes it is started in. A route-reload or a loaded save starts it afresh; changed code only lets the legs the
// bot died in be tried again, since it brings no gear back.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const deathsPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'deaths.json');

export const dropDeaths = (path: string): void => rmSync(path, { force: true });

/** How long before a respawn is seen what was carried still counts: the pack may be shown empty some ticks sooner. */
const CARRIED_TICKS = 10;
/** Whether `now` is at most that long after `then`; a new client's ticks start from 0 again. */
const soonAfter = (then: number, now: number) => now >= then && now - then <= CARRIED_TICKS;

interface DeathsFile {
    /** The code `legs` holds for. */
    code: string;
    count: number;
    legs: string[];
    lost: string[];
}

/** RouteDeps.goOn.deaths. */
export interface DeathBook {
    /** Every respawn seen, also in a leg that was done all the same or a run that was killed after it. */
    readonly count: number;
    /** The legs that ended in one. */
    readonly legs: readonly string[];
    /** The names of all that was carried or worn at a death and was gone after it, whether or not replaced since. */
    readonly lost: readonly string[];
    /** A death came in the leg just run. */
    died(leg: string): void;
}

function readDeaths(path: string, code: string): DeathsFile {
    const none = { code, count: 0, legs: [], lost: [] };
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null;
        if (typeof f?.count !== 'number' || !Array.isArray(f.legs) || !Array.isArray(f.lost)) return none;
        return { code, count: f.count, legs: f.code === code ? f.legs : [], lost: f.lost };
    } catch {
        return none;
    }
}

const carried = (s: BotWorldState) => [...s.inventory, ...s.equipment].map(i => i.name);

/** Follows the bot's deaths on `sdk` for the life of the process, from what the file says of the ones before. */
export function deathBook(
    sdk: { getState(): BotWorldState | null; onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; code: string; warn(msg: string): void },
): DeathBook {
    const file = readDeaths(o.path, o.code);
    const start = sdk.getState();
    let respawns = start?.player?.respawnCount;
    let recent = start?.player ? [start] : [];
    /** `file.lost` before the deaths `died` has not been told of yet, and what was carried at those. */
    let before: string[] | null = null;
    let had = new Set<string>();
    /** The tick `died` counted a death at whose respawn had not been seen. */
    let told: number | null = null;
    const write = () => {
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, `${JSON.stringify(file)}\n`);
            renameSync(`${o.path}.tmp`, o.path);
        } catch (e) {
            o.warn(`deaths not kept: ${errMessage(e)}`);
        }
    };
    sdk.onStateUpdate(s => {
        if (!s.player) return;
        // a new client counts its respawns from 0
        if (respawns !== undefined && s.player.respawnCount > respawns) {
            before ??= file.lost;
            had = had.union(new Set(recent.flatMap(carried)));
            if (told === null || !soonAfter(told, s.tick)) file.count++;
            told = null;
            // written now, in case the process does not live to be told; `died` takes out what was kept
            file.lost = [...new Set([...before, ...had])];
            write();
            recent = [];
        }
        respawns = s.player.respawnCount;
        recent = [...recent.filter(r => soonAfter(r.tick, s.tick)), s];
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
            file.legs = [...new Set([...file.legs, leg])];
            if (before) {
                const kept = new Set(recent.slice(-1).flatMap(carried));
                file.lost = [...new Set([...before, ...had.difference(kept)])];
            }
            // its respawn was not seen: it shows a tick or two later, or never (a client that left and came back)
            else {
                file.count++;
                told = recent.at(-1)?.tick ?? null;
            }
            before = null;
            had = new Set();
            write();
        },
    };
}
