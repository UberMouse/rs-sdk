// The deaths of a `--go-on` route, conductor/runs/<bot>/deaths.json: each with its leg, where, to what and at what cost,
// however many processes the route is started in. They say which leg is not played again (`refuses`) and when the route
// ends for somebody to look at it (ROUTE_DEATHS). Playtime stands still while the bot is logged out, so waiting for that
// costs nothing, where a series of deaths costs ticks and gear.
// Somebody has looked when the code changed, a route-reload was made or the route was started with `--looked`; changed
// code also gives the legs all their tries back. A loaded save starts the file afresh.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const deathsPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'deaths.json');

export const dropDeaths = (path: string): void => rmSync(path, { force: true });

/** The deaths since somebody looked that end the route. */
export const ROUTE_DEATHS = 4;
/** The deaths in one leg, with the same code, after which it is not played again whatever it gained between them. */
export const LEG_DEATHS = 4;

/** How long before a respawn is seen what was carried still counts: the pack may be shown empty some ticks sooner. */
const CARRIED_TICKS = 10;
/** How long after a respawn the pack shows what was kept. */
const KEPT_TICKS = 3;
/** Whether `now` is at most `ticks` after `then`; a new client's ticks start from 0 again. */
const soonAfter = (then: number, now: number, ticks = CARRIED_TICKS) => now >= then && now - then <= ticks;

export interface Death {
    /** The leg being played; null between two. */
    leg: string | null;
    /** What the leg had got to (route-needs.ts `gains`); absent when it could not be read. */
    gains?: string;
    tile: { x: number; z: number; level: number } | null;
    /** What hit last; null when nothing in view did (poison, or a state missed). */
    by: string | null;
    /** The names of what was carried or worn before it and gone after it. */
    lost: string[];
}

interface DeathsFile {
    /** The code `deaths` holds for. */
    code: string;
    deaths: Death[];
    /** How many of `deaths` somebody has looked at. */
    looked: number;
    /** The names of all that was lost since somebody looked, whether or not replaced since. */
    lost: string[];
}

/** RouteDeps.goOn.deaths. */
export interface DeathBook {
    /** The deaths since somebody looked, also in a leg that was done all the same or a run that was killed after it. */
    readonly count: number;
    readonly lost: readonly string[];
    /** Why the leg is not played again: it killed the bot twice with nothing gained between, or LEG_DEATHS times. */
    refuses(leg: string): string | null;
    /** The leg about to be played, and what reads how far it has got. */
    playing(leg: string, gains: () => string): void;
    /** A death ended the leg just run, or came in it. */
    died(leg: string): void;
}

const none = (code: string): DeathsFile => ({ code, deaths: [], looked: 0, lost: [] });

function readDeaths(path: string, code: string): DeathsFile {
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null;
        const lost = Array.isArray(f?.lost) ? f.lost : [];
        // changed code brings no gear back
        if (f?.code !== code || !Array.isArray(f.deaths)) return { ...none(code), lost };
        return { code, deaths: f.deaths, looked: f.looked ?? 0, lost };
    } catch {
        return none(code);
    }
}

function writeDeaths(path: string, file: DeathsFile): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(file)}\n`);
    renameSync(`${path}.tmp`, path);
}

/** Somebody has looked at the bot and its gear: the route may go on, and a leg be played after deaths without a gain. */
export function markLooked(path: string): void {
    let code: unknown;
    try {
        code = (JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null)?.code;
    } catch {
        return;
    }
    if (typeof code !== 'string') return dropDeaths(path);
    const file = readDeaths(path, code);
    writeDeaths(path, { ...file, looked: file.deaths.length, lost: [] });
}

function refusal({ deaths, looked }: DeathsFile, leg: string): string | null {
    const all = deaths.filter(d => d.leg === leg);
    if (all.length >= LEG_DEATHS) return `${all.length} deaths in it`;
    const [last, before] = deaths
        .slice(looked)
        .filter(d => d.leg === leg)
        .toReversed();
    if (!last || !before) return null;
    const gained = last.gains !== undefined && before.gains !== undefined && last.gains !== before.gains;
    return gained ? null : '2 deaths in it with nothing gained between';
}

const carried = (s: BotWorldState) => [...s.inventory, ...s.equipment].map(i => i.name);

/** Where the bot last stood alive in `states`, and what hit it last. */
function lastAlive(states: BotWorldState[]): Pick<Death, 'tile' | 'by'> {
    const p = (states.findLast(s => (s.player?.hp ?? 0) > 0) ?? states.at(-1))?.player;
    const tile = p ? { x: p.worldX, z: p.worldZ, level: p.level } : null;
    for (const s of states.toReversed()) {
        const hits = (s.combatEvents ?? []).filter(e => e.type === 'damage_taken' && e.damage > 0);
        for (const e of hits.toSorted((a, b) => b.tick - a.tick)) {
            if (e.sourceType === 'other_player') {
                const by = s.nearbyPlayers.find(n => n.index === e.sourceIndex)?.name;
                return { tile, by: by ? `player ${by}` : 'a player' };
            }
            const npc = s.nearbyNpcs.find(n => n.index === e.sourceIndex);
            if (npc) return { tile, by: npc.name };
        }
    }
    return { tile, by: null };
}

/** The deaths a route is told of, kept nowhere: for a route without a file. */
export function memoryDeaths(): DeathBook {
    const file = none('');
    let gains: (() => string) | null = null;
    return {
        get count() {
            return file.deaths.length;
        },
        lost: [],
        refuses: leg => refusal(file, leg),
        playing: (_, read) => void (gains = read),
        died: leg => void file.deaths.push({ leg, ...(gains && { gains: gains() }), tile: null, by: null, lost: [] }),
    };
}

/** Follows the bot's deaths on `sdk` for the life of the process, from what the file says of the ones before. */
export function deathBook(
    sdk: { getState(): BotWorldState | null; onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; code: string; warn(msg: string): void; onDeath?(death: Death): void },
): DeathBook {
    const file = readDeaths(o.path, o.code);
    const start = sdk.getState();
    let respawns = start?.player?.respawnCount;
    let recent = start?.player ? [start] : [];
    let now: { leg: string; gains: () => string } | null = null;
    /** The death whose losses are still to be settled: the pack may not show yet what was kept. */
    let open: { death: Death; tick: number; had: Set<string>; lostBefore: string[]; said: boolean } | null = null;
    /** Whether a respawn was seen that `died` has not been told of. */
    let untold = false;
    /** The death `died` counted before its respawn was seen, and when. */
    let told: { death: Death; tick: number } | null = null;
    const write = () => {
        try {
            writeDeaths(o.path, file);
        } catch (e) {
            o.warn(`deaths not kept: ${errMessage(e)}`);
        }
    };
    const add = (leg: string | null, lost: string[]): Death => {
        let gains: string | undefined;
        try {
            if (now && now.leg === leg) gains = now.gains();
        } catch {
            // a state without the skills: no gain can be told from it
        }
        const death: Death = { leg, ...(gains !== undefined && { gains }), ...lastAlive(recent), lost };
        file.deaths.push(death);
        return death;
    };
    /** Takes what was kept out of the open death's losses, and says it. */
    const settle = () => {
        if (!open) return;
        const { death, had, lostBefore, said } = open;
        open = null;
        death.lost = [...had.difference(new Set(recent.slice(-1).flatMap(carried)))];
        file.lost = [...new Set([...lostBefore, ...death.lost])];
        write();
        if (!said) o.onDeath?.(death);
    };
    sdk.onStateUpdate(s => {
        if (!s.player) return;
        // a new client counts its respawns from 0
        if (respawns !== undefined && s.player.respawnCount > respawns) {
            settle();
            const had = new Set(recent.flatMap(carried));
            const known = told && soonAfter(told.tick, s.tick) ? told.death : null;
            told = null;
            untold = known === null;
            const lostBefore = file.lost;
            // written now, in case the process does not live to settle it
            const death = known ?? add(now?.leg ?? null, [...had]);
            file.lost = [...new Set([...lostBefore, ...had])];
            write();
            open = { death, tick: s.tick, had, lostBefore, said: known !== null };
            recent = [];
        }
        respawns = s.player.respawnCount;
        recent = [...recent.filter(r => soonAfter(r.tick, s.tick)), s];
        if (open && !soonAfter(open.tick, s.tick, KEPT_TICKS)) settle();
    });
    return {
        get count() {
            return file.deaths.length - file.looked;
        },
        get lost() {
            return file.lost;
        },
        refuses: leg => refusal(file, leg),
        playing(leg, gains) {
            now = { leg, gains };
            untold = false;
        },
        died(leg) {
            // its respawn was not seen: it shows a tick or two later, or never (a client that left and came back)
            if (!untold) {
                const death = add(leg, []);
                told = { death, tick: recent.at(-1)?.tick ?? 0 };
                write();
                o.onDeath?.(death);
            }
            untold = false;
            settle();
        },
    };
}
