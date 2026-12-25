// The deaths of a `--go-on` route, conductor/runs/<bot>/deaths.json: each with its leg, where, to what and at what cost,
// however many processes the route is started in. They say which leg is not played again (`refuses`) and when the route
// ends for somebody to look at it (ROUTE_DEATHS). Playtime stands still while the bot is logged out, so waiting for that
// costs nothing, where a series of deaths costs ticks and gear.
// A death nobody was connected for is told by the last moment the bot was seen alive, kept beside them.
// A player's kill is counted apart: no fault of the leg's, it counts for neither of those. The leg waits out the mark the
// kill leaves (`heldByKills`), and after PLAYER_KILLS of them no leg goes to the Wilderness until somebody has looked at
// the kills (`killsLookedPath`): a reload, `--looked` and changed code leave their count as it is.
// Somebody has looked when the code changed, a route-reload was made or the route was started with `--looked`; changed
// code also gives the legs all their tries back. A loaded save starts the file afresh.
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { FOODS } from './food';
import { replaceFile } from './kept-file';
import { errMessage } from './util';
import { TARGET_FRACTION } from './vitals';

export const deathsPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'deaths.json');

/** Made by hand once the player kills have been looked at: the Wilderness legs are played again. */
export const killsLookedPath = (deaths: string): string => join(dirname(deaths), 'kills-looked');

/** Whether that was made, or made again, after `at`: a file no route has taken yet is news once. */
export const killsLookedSince = (deaths: string, at: number): boolean =>
    (statSync(killsLookedPath(deaths), { throwIfNoEntry: false })?.mtimeMs ?? 0) > at;

export const dropDeaths = (path: string): void => rmSync(path, { force: true });

/** The deaths since somebody looked that end the route. */
export const ROUTE_DEATHS = 4;

/** The player kills since somebody looked at them that hold every Wilderness leg back. */
export const PLAYER_KILLS = 3;
/** Played ticks a player's kill marks the bot for (^pvp_death_mark_duration): a death inside them is the bot's own mistake. */
export const MARK_TICKS = 1000;
/** The played ticks after a kill in which the bot still counts as not fit; after them an old kill asks for no cure. */
export const FIT_TICKS = 1000;
/** A step of the client's tick count longer than this is another client's, not time played. */
const PLAYED_STEP = 50;

/** Where a death leaves the bot, in Lumbridge (death.rs2). */
export const RESPAWN = { x: 3221, z: 3218 };
/** How far from there a bot that died a moment ago may stand, and how near one may have been that never left. */
export const NEAR_RESPAWN = 15;
/** The most kinds of item a death leaves: the three dearest. */
const KEPT_KINDS = 3;
/** How often the last moment alive is written. */
const ALIVE_TICKS = 10;
/** How old that may be and still tell of a death: after longer, the account may have been played by hand. */
const ALIVE_MS = 10 * 60_000;
/** What is used up on a way home as well: gone, it tells of no death. */
const USED_UP = new Set<string>(['Coins', 'Kebab', ...FOODS]);
const usedUp = (item: string) => USED_UP.has(item) || item.endsWith(' rune');

/** How long before a respawn is seen what was carried still counts: the pack may be shown empty some ticks sooner. */
const CARRIED_TICKS = 10;
/** How long after a respawn the pack shows what was kept. */
const KEPT_TICKS = 3;
/** Whether `now` is at most `ticks` after `then`; a new client's ticks start from 0 again. */
const soonAfter = (then: number, now: number, ticks = CARRIED_TICKS) => now >= then && now - then <= ticks;

export interface Death {
    /** The leg being played, or played last when it came between two; null before the first. */
    leg: string | null;
    /** The leg's XP (route-needs.ts `gains`); absent when it could not be read. */
    gains?: string;
    /** For a quest: the phases of the leg's own plan (none of its preps') that had ended done in that process. */
    phases?: string[];
    /** DeathBook's `onDeath` has had it. */
    said?: true;
    tile: { x: number; z: number; level: number } | null;
    /** What hit last; null when nothing in view did (poison, or a state missed). */
    by: string | null;
    /** The names of what was carried or worn before it and gone after it. */
    lost: string[];
    /** A player killed it, the mark of an earlier kill not being on it. */
    kill?: true;
    /** The killer's combat level, where he was seen. */
    foe?: number;
    /** Played ticks a kill still asks for the cure (lib/plan/wake.ts); absent once the bot has been fit, or they ran out. */
    unfit?: number;
}

/** The bot as last seen alive: what a death would be told by. */
interface Alive extends Pick<Death, 'leg' | 'gains' | 'phases' | 'by' | 'foe'> {
    tile: NonNullable<Death['tile']>;
    carried: string[];
    /** The clock time of it. */
    at: number;
}

interface DeathsFile {
    /** The code `deaths` holds for. */
    code: string;
    deaths: Death[];
    /** How many of `deaths` somebody has looked at. */
    looked: number;
    /** The names of all that was lost since somebody looked, whether or not replaced since. */
    lost: string[];
    alive?: Alive;
    /** The player kills; kept whatever the code. */
    kills: Death[];
    /** How many of `kills` somebody has looked at. */
    killsLooked: number;
    /** Played ticks the mark of the last kill has still to run. */
    mark: number;
}

/** RouteDeps.goOn.deaths. */
export interface DeathBook {
    /** The deaths since somebody looked, also in a leg that was done all the same or a run that was killed after it. */
    readonly count: number;
    readonly lost: readonly string[];
    /** Why the leg is not played again: it killed the bot twice with nothing gained between, or as often as ends the route. */
    refuses(leg: string): string | null;
    /** The leg about to be played, and what reads how far it has got. */
    playing(leg: string, gains: () => string): void;
    /** Phases of the quest being played that ended done: getting past them is a gain too. */
    did(phases: readonly string[]): void;
    /** A death ended the leg just run, or came in it; whether it was a player's kill. */
    died(leg: string): boolean;
    /** Whether the last death since `playing` was a player's kill. */
    byPlayer(): boolean;
    /** Whether the bot has not been fit since a player last killed it, FIT_TICKS not yet played. */
    owesCure(): boolean;
    /** The player kills since somebody looked at them. */
    readonly kills: number;
    /** Played ticks still to run of the mark of a kill in `leg`: it is not tried again before. */
    resting(leg: string): number;
    /** Why player kills keep a leg back now; `wild`: it goes to the Wilderness. */
    heldByKills(leg: string, wild: boolean): string | null;
    /** Takes a `killsLookedPath` made since, and counts the kills as looked at. */
    takeKillsLooked(): void;
    /** Somebody has looked at the bot (markLooked), while the route runs. */
    looked(): void;
}

const none = (code: string): DeathsFile => ({
    code,
    deaths: [],
    looked: 0,
    lost: [],
    kills: [],
    killsLooked: 0,
    mark: 0,
});

function readDeaths(path: string, code: string): DeathsFile {
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null;
        const lost = Array.isArray(f?.lost) ? f.lost : [];
        const alive = f?.alive && { alive: f.alive };
        const killed = {
            kills: Array.isArray(f?.kills) ? f.kills : [],
            killsLooked: f?.killsLooked ?? 0,
            mark: f?.mark ?? 0,
        };
        // changed code brings no gear back, and takes no kill away
        if (f?.code !== code || !Array.isArray(f.deaths)) return { ...none(code), ...killed, lost, ...alive };
        return { code, deaths: f.deaths, looked: f.looked ?? 0, lost, ...killed, ...alive };
    } catch {
        return none(code);
    }
}

const writeDeaths = (path: string, file: DeathsFile): void => replaceFile(path, `${JSON.stringify(file)}\n`);

/** The code the file is of, whatever stands there; null without a file that can be read. */
function codeOf(path: string): unknown {
    try {
        return (JSON.parse(readFileSync(path, 'utf8')) as Partial<DeathsFile> | null)?.code;
    } catch {
        return null;
    }
}

/** Somebody has looked at the bot and its gear: the route may go on, and a leg be played after deaths without a gain. */
export function markLooked(path: string): void {
    const code = codeOf(path);
    if (code === null) return;
    if (typeof code !== 'string') return dropDeaths(path);
    const file = readDeaths(path, code);
    look(file);
    writeDeaths(path, file);
}

function look(file: DeathsFile): void {
    file.looked = file.deaths.length;
    file.lost = [];
}

/** Whether the leg got anywhere between its last two deaths, `last` the later: XP, or a phase it had not ended before. */
function gained(last: Death, before: Death[]): boolean {
    const was = before.at(-1)!.gains;
    if (last.gains !== undefined && was !== undefined && last.gains !== was) return true;
    // one of which nothing is known (killed at it) says nothing
    if (!last.phases || before.some(d => !d.phases)) return false;
    const done = new Set(before.flatMap(d => d.phases!));
    return last.phases.some(p => !done.has(p));
}

function refusal({ deaths, looked }: DeathsFile, leg: string): string | null {
    const since = deaths.slice(looked).filter(d => d.leg === leg);
    if (since.length >= ROUTE_DEATHS) return `${since.length} deaths in it`;
    if (since.length < 2) return null;
    return gained(since.at(-1)!, since.slice(0, -1)) ? null : '2 deaths in it with nothing gained between';
}

const killsSince = ({ kills, killsLooked }: DeathsFile): number => kills.length - killsLooked;

/** What opens the Wilderness again, as one command from the repository. */
export const openCommand = (deaths: string): string => `touch ${relative(REPO_ROOT, killsLookedPath(deaths))}`;

/**
 * Why player kills keep `leg` back: before each new try after a kill passes here (the feed look is to go here too).
 */
function killHold(file: DeathsFile, leg: string, wild: boolean, open: string): string | null {
    const kills = killsSince(file);
    if (wild && kills >= PLAYER_KILLS)
        return `${kills} player kills: no Wilderness leg until somebody has looked (${open})`;
    return file.mark > 0 && file.kills.at(-1)?.leg === leg
        ? `a player killed the bot in it, ${file.mark} played ticks ago less than ${MARK_TICKS}`
        : null;
}

/** The player kills on file that nobody has looked at. */
export function killsOnFile(path: string): number {
    const code = codeOf(path);
    return typeof code === 'string' ? killsSince(readDeaths(path, code)) : 0;
}

/** A leg that is not played again (`refuses`), and its deaths since somebody looked. */
export interface BarredLeg {
    leg: string;
    why: string;
    deaths: Death[];
    /** There are not so many deaths in all that the route ends. */
    othersGoOn: boolean;
}
/** Those on file, for who only reads it. */
export function barredLegs(path: string): BarredLeg[] {
    const code = codeOf(path);
    if (typeof code !== 'string') return [];
    const file = readDeaths(path, code);
    const since = file.deaths.slice(file.looked);
    return [...new Set(since.flatMap(d => d.leg ?? []))].flatMap(leg => {
        const why = refusal(file, leg);
        if (why === null) return [];
        return { leg, why, deaths: since.filter(d => d.leg === leg), othersGoOn: since.length < ROUTE_DEATHS };
    });
}

const carried = (s: BotWorldState) => [...s.inventory, ...s.equipment].map(i => i.name);

/** Where the bot last stood alive in `states`, and what hit it last. */
function lastAlive(states: BotWorldState[]): Pick<Death, 'tile' | 'by' | 'foe'> {
    const p = (states.findLast(s => (s.player?.hp ?? 0) > 0) ?? states.at(-1))?.player;
    const tile = p ? { x: p.worldX, z: p.worldZ, level: p.level } : null;
    for (const s of states.toReversed()) {
        const hits = (s.combatEvents ?? []).filter(e => e.type === 'damage_taken' && e.damage > 0);
        for (const e of hits.toSorted((a, b) => b.tick - a.tick)) {
            if (e.sourceType === 'other_player') {
                // no name: this goes to logs, alarms and reports
                const foe = s.nearbyPlayers.find(n => n.index === e.sourceIndex)?.combatLevel;
                return { tile, by: 'a player', ...(foe !== undefined && { foe }) };
            }
            const npc = s.nearbyNpcs.find(n => n.index === e.sourceIndex);
            if (npc) return { tile, by: npc.name };
        }
    }
    return { tile, by: null };
}

const nearRespawn = (t: { x: number; z: number; level: number } | null): boolean =>
    !!t && t.level === 0 && Math.max(Math.abs(t.x - RESPAWN.x), Math.abs(t.z - RESPAWN.z)) <= NEAR_RESPAWN;

/** Whether the bot stands as a death leaves it: at the respawn point with no more than is kept. */
export const asAfterDeath = (s: BotWorldState): boolean =>
    nearRespawn(s.player && { x: s.player.worldX, z: s.player.worldZ, level: s.player.level }) &&
    new Set(carried(s)).size <= KEPT_KINDS;

/** Whether the pack `has` at `to` is what a death left of `had` at `from`. An empty one may only not show yet: never. */
const deathTook = (from: Death['tile'], had: readonly string[], to: Death['tile'], has: ReadonlySet<string>): boolean =>
    has.size > 0 &&
    has.size <= KEPT_KINDS &&
    nearRespawn(to) &&
    !nearRespawn(from) &&
    !had.filter(i => !has.has(i)).every(usedUp) &&
    [...has].every(i => had.includes(i));
/**
 * Whether a bot seen right after a respawn was killed by a player: only that wakes it with 1 Hitpoint (death.rs2), for the
 * kill itself or a later death inside its mark, which the caller tells apart by the clock.
 */
export function wokeFromPlayer(s: BotWorldState): boolean {
    const p = s.player;
    return !!p && p.hp === 1 && p.maxHp > 1 && nearRespawn(tileOf(s));
}

const tileOf = (s: BotWorldState): Death['tile'] =>
    s.player && { x: s.player.worldX, z: s.player.worldZ, level: s.player.level };

/** How long after its first state a new client may still come to show such a death. */
export const DIED_UNSEEN_TICKS = CARRIED_TICKS;
/** Whether the bot died between `was`, a client's last state, and `s`, one of the next client's. */
export const diedUnseen = (was: BotWorldState, s: BotWorldState): boolean =>
    deathTook(tileOf(was), carried(was), tileOf(s), new Set(carried(s)));

/** The deaths a route is told of, kept nowhere: for a route without a file. */
export function memoryDeaths(): DeathBook {
    const file = none('');
    let gains: (() => string) | null = null;
    let phases: string[] | undefined;
    return {
        get count() {
            return file.deaths.length - file.looked;
        },
        lost: [],
        refuses: leg => refusal(file, leg),
        playing(_, read) {
            gains = read;
            phases = undefined;
        },
        did: names => void (phases = [...new Set([...(phases ?? []), ...names])]),
        died(leg) {
            file.deaths.push({
                leg,
                ...(gains && { gains: gains() }),
                ...(phases && { phases }),
                tile: null,
                by: null,
                lost: [],
            });
            return false;
        },
        byPlayer: () => false,
        owesCure: () => false,
        kills: 0,
        resting: () => 0,
        heldByKills: () => null,
        takeKillsLooked: () => {},
        looked: () => look(file),
    };
}

/** Follows the bot's deaths on `sdk` for the life of the process, from what the file says of the ones before. */
export function deathBook(
    sdk: { getState(): BotWorldState | null; onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; code: string; warn(msg: string): void; onDeath?(death: Death): void; now?(): number },
): DeathBook {
    const clock = o.now ?? Date.now;
    const file = readDeaths(o.path, o.code);
    const start = sdk.getState();
    let respawns = start?.player?.respawnCount;
    let recent = start?.player ? [start] : [];
    let now: { leg: string; gains: () => string; phases?: string[]; died?: Death } | null = null;
    /** The bot as last seen alive by a client before this one, and when this one's first state came (null: not yet). */
    let cut: { was: Alive; tick: number | null } | null = file.alive
        ? { was: file.alive, tick: start?.player ? start.tick : null }
        : null;
    let aliveAt = Number.NEGATIVE_INFINITY;
    /** The death whose losses are still to be settled: the pack may not show yet what was kept. */
    let open: { death: Death; tick: number; had: Set<string>; lostBefore: string[] } | null = null;
    /** Whether a respawn was seen that `died` has not been told of. */
    let untold = false;
    /** The death `died` counted before its respawn was seen, and when. */
    let told: { death: Death; tick: number } | null = null;
    /** The last death since `playing`. */
    let lastDeath: Death | null = null;
    const write = () => {
        try {
            writeDeaths(o.path, file);
        } catch (e) {
            o.warn(`deaths not kept: ${errMessage(e)}`);
        }
    };
    /** A player's kill goes out of the deaths that bar and end, and starts the mark. */
    const asKill = (death: Death) => {
        file.deaths = file.deaths.filter(d => d !== death);
        death.kill = true;
        delete death.said;
        file.kills.push(death);
        killedNow();
    };
    /** Killed by a player: the game marks the bot, and it wakes unfit. */
    const killedNow = () => {
        file.mark = MARK_TICKS;
        const kill = file.kills.at(-1);
        if (kill) kill.unfit = FIT_TICKS;
    };
    /** Tells a kill from the bot's own death, once what it woke with is seen. A death inside the mark is its own. */
    const judge = (death: Death) => {
        if (death.kill) return;
        const byPlayer = death.by === 'a player' || recent.some(wokeFromPlayer);
        if (file.mark === 0 && byPlayer) asKill(death);
        // killed by a player again: the game marks it anew
        else if (death.by === 'a player') killedNow();
    };
    const say = (death: Death) => {
        if (death.said) return;
        // kept before it is told, and `said` only after: a process that dies between tells it again
        write();
        try {
            o.onDeath?.(death);
        } catch (e) {
            o.warn(`death not said: ${errMessage(e)}`);
            return;
        }
        death.said = true;
        write();
    };
    /** How far `leg` has got, as far as can be read. */
    const got = (leg: string | null): Pick<Death, 'gains' | 'phases'> => {
        if (!now || now.leg !== leg) return {};
        const phases = now.phases && { phases: now.phases };
        try {
            return { gains: now.gains(), ...phases };
        } catch {
            // a state without the skills: no gain can be told from it
            return { ...phases };
        }
    };
    const add = (leg: string | null, lost: string[]): Death => {
        const death: Death = { leg, ...got(leg), ...lastAlive(recent), lost };
        file.deaths.push(death);
        if (now?.leg === leg) now.died = death;
        lastDeath = death;
        return death;
    };
    /** A client left with the bot elsewhere, and this one finds it at the respawn point without its pack. */
    const judgeCut = (s: BotWorldState) => {
        if (!cut) return;
        cut.tick ??= s.tick;
        if (soonAfter(cut.tick, s.tick, KEPT_TICKS)) return;
        const has = new Set(carried(s));
        // not shown yet: a death leaves something of all but an empty pack
        if (!has.size && soonAfter(cut.tick, s.tick)) return;
        const { carried: had, at, ...was } = cut.was;
        cut = null;
        // one without a time is of an older version
        if (!has.size || !(clock() - at <= ALIVE_MS)) return;
        const lost = had.filter(i => !has.has(i));
        if (!deathTook(was.tile, had, tileOf(s), has)) return;
        const death: Death = { ...was, lost };
        file.deaths.push(death);
        lastDeath = death;
        // hurt well under what a normal death wakes it with: found some time after a kill
        if (file.mark === 0 && s.player && s.player.hp <= s.player.maxHp / 4) asKill(death);
        file.lost = [...new Set([...file.lost, ...lost])];
        delete file.alive;
        // the run may end by it too (lib/client-clock.ts): one death, not two
        untold = true;
        say(death);
    };
    const keepAlive = (s: BotWorldState) => {
        if (cut || open || !s.player?.hp || soonAfter(aliveAt, s.tick, ALIVE_TICKS - 1)) return;
        aliveAt = s.tick;
        const leg = now?.leg ?? null;
        const { tile, by, foe } = lastAlive(recent);
        if (!tile) return;
        const hit = { by, ...(foe !== undefined && { foe }) };
        file.alive = { leg, ...got(leg), tile, ...hit, carried: [...new Set(carried(s))], at: clock() };
        write();
    };
    /** Takes what was kept out of the open death's losses, and says it. */
    const settle = () => {
        if (!open) return;
        const { death, had, lostBefore } = open;
        open = null;
        death.lost = [...had.difference(new Set(recent.slice(-1).flatMap(carried)))];
        file.lost = [...new Set([...lostBefore, ...death.lost])];
        judge(death);
        write();
        say(death);
    };
    for (const d of [...file.deaths, ...file.kills]) say(d);
    const takeKillsLooked = () => {
        const made = killsLookedPath(o.path);
        if (!existsSync(made)) return;
        rmSync(made, { force: true });
        file.killsLooked = file.kills.length;
        write();
    };
    takeKillsLooked();
    /** The client's tick at the last state, for the time played. */
    let lastTick = start?.tick;
    sdk.onStateUpdate(s => {
        if (!s.player) return;
        // the mark runs only while the bot is logged in
        const step = lastTick === undefined ? 0 : s.tick - lastTick;
        lastTick = s.tick;
        if (file.mark > 0 && step > 0 && step <= PLAYED_STEP) {
            file.mark = Math.max(0, file.mark - step);
            if (file.mark === 0) write();
        }
        const kill = file.kills.at(-1);
        if (kill?.unfit) {
            const p = s.player;
            // under 10 Hitpoints of 10 the skills are not read yet
            const fit = p.maxHp >= 10 && p.hp >= Math.ceil(p.maxHp * TARGET_FRACTION);
            if (step > 0 && step <= PLAYED_STEP) kill.unfit = Math.max(0, kill.unfit - step);
            if (fit || !kill.unfit) {
                delete kill.unfit;
                write();
            }
        }
        // a new client counts its respawns from 0
        if (respawns !== undefined && s.player.respawnCount > respawns) {
            settle();
            const had = new Set(recent.flatMap(carried));
            const known = told && soonAfter(told.tick, s.tick) ? told.death : null;
            told = null;
            cut = null;
            delete file.alive;
            untold = known === null;
            const lostBefore = file.lost;
            // written now, in case the process does not live to settle it
            const death = known ?? add(now?.leg ?? null, [...had]);
            file.lost = [...new Set([...lostBefore, ...had])];
            write();
            open = { death, tick: s.tick, had, lostBefore };
            recent = [];
        }
        respawns = s.player.respawnCount;
        // a new client: whoever was there before it may have died since
        const last = recent.at(-1);
        if (last && s.tick < last.tick && file.alive) cut = { was: file.alive, tick: s.tick };
        recent = [...recent.filter(r => soonAfter(r.tick, s.tick)), s];
        if (open && !soonAfter(open.tick, s.tick, KEPT_TICKS)) settle();
        judgeCut(s);
        keepAlive(s);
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
            lastDeath = null;
            untold = false;
        },
        did(phases) {
            if (!now) return;
            now.phases = [...new Set([...(now.phases ?? []), ...phases])];
            if (!now.died) return;
            now.died.phases = now.phases;
            // told: what a later run ends is not its
            now.died = undefined;
            write();
        },
        looked() {
            look(file);
            write();
        },
        byPlayer() {
            settle();
            return !!lastDeath?.kill;
        },
        owesCure: () => !!file.kills.at(-1)?.unfit,
        get kills() {
            return killsSince(file);
        },
        resting: leg => (file.kills.at(-1)?.leg === leg ? file.mark : 0),
        heldByKills: (leg, wild) => killHold(file, leg, wild, openCommand(o.path)),
        takeKillsLooked,
        died(leg) {
            // its respawn was not seen: it shows a tick or two later, or never (a client that left and came back)
            if (!untold) {
                const death = add(leg, []);
                told = { death, tick: recent.at(-1)?.tick ?? 0 };
                // counted: the next client is not to find it again
                delete file.alive;
                cut = null;
                judge(death);
                write();
                say(death);
            }
            untold = false;
            settle();
            return !!lastDeath?.kill;
        },
    };
}

/**
 * A reload asked for by hand (a fix in task or library code), `file` there and now taken away: whoever asked for it has
 * seen to the bot. The reason for a new process to take over, or null.
 */
export function takeReload(file: string, deaths?: Pick<DeathBook, 'looked'>): string | null {
    if (!existsSync(file)) return null;
    rmSync(file, { force: true });
    deaths?.looked();
    return `asked for by ${file}`;
}
