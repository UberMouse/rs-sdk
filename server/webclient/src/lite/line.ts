// The line to the game breaks and the client takes it up again by itself, with a new login on the same process and the same
// gateway connection: the player stands in the world with nobody at the controls until then. The server hands him to a new
// login at once, whether it has noticed the old line or not (engine World.ts processLogins, "Taking over existing session").
//
// A line that closes says so. One that falls silent does not, and a healthy one pauses too: of 414,000 ticks of the public
// server (2026-12-23 to 25) 43 came more than 3.2 s late, the latest 5.4 s, and all of those lines went on by themselves. So
// after PROBE_AFTER_MS a second connection is made ready, and it logs in only at SILENT_MS, if the old one has still said
// nothing. It needs the server's answer first: a server that stands still is not asked for a login.

import { readFileSync } from 'node:fs';

/** Silent this long, a second connection is made ready. */
export const PROBE_AFTER_MS = 3_000;
/** Silent this long, that one logs in: past the longest pause seen on a line that went on. */
export const SILENT_MS = 6_000;
/** It has the server's word for at least this long then: a line that only stood for a moment comes back in that time. */
export const READY_MS = 1_000;
/** How long one try at a connection may take, and the server's answer to a login. */
export const TRY_MS = 3_000;
export const ANSWER_MS = 5_000;
/** The pause between two tries that were no logins. */
export const AGAIN_MS = 500;
/**
 * The same after UNANSWERED tries that the server took and said nothing to. It counts them once it goes on, 30 a minute from one
 * address, over all bots here (engine World.ts rateLimitAddressLogin).
 */
export const LATER_MS = 4_000;
const UNANSWERED = 3;
/** Another process holds the file of the logins for a moment: so long it is asked for again, and how often. */
export const LOCKED_MS = 3_000;
const LOCKED_AGAIN_MS = 300;
/**
 * So long a login waits for the server's count by device to clear, over all bots here: 20 s without another login, and the supervisor's
 * login would come later. Never past GIVE_UP_MS.
 */
export const FULL_MS = 60_000;
/** The server logs a player with no line out after 500 ticks (World.ts TIMEOUT_NO_CONNECTION): after that nothing hurries. */
export const GIVE_UP_MS = 200_000;
/** The server refuses a login that takes the player over within 10 s of the last one (LoginServer.ts TAKEOVER_MIN_MS). */
export const LOGIN_GAP_MS = 10_500;
/** The logins of one process in WINDOW_MS after which it leaves the rest to its supervisor, which counts them (lib/supervise.ts). */
export const MOST_LOGINS = 3;
export const WINDOW_MS = 10 * 60_000;
/** A process that did not get to run has not listened either: no look counts for more than this. */
const MOST_A_LOOK_MS = 100;

/** What LITE_LINE_FILE holds, for conductor/tools/lib/client.ts. */
export interface LineFile {
    at: number;
    /** The line to the game is gone and this process is taking it up again. */
    away: boolean;
    /** The logins it made for that, over its life. */
    logins: number;
    /** The server's code where it refused one: the process ends. */
    refused?: number;
}

/**
 * What the bots of this computer keep on file together, so that no server's login limit is reached: conductor/lib/login-turn.ts, which
 * the runner loads where LITE_LOGIN_TURN names it. A false leaves the login to the supervisor and its turn; `locked` is asked again for
 * LOCKED_MS, `full` (a count of the server's) and `open` (its own last login has no answer yet) for FULL_MS, over the same connection, and is a false then.
 */
export interface Turn {
    mayKnock(): boolean | 'locked' | 'open';
    mayLogIn(): boolean | 'locked' | 'full' | 'open';
    /** The last login of its own got it into the game. */
    answered?(): void;
    /** Puts a refusal on file for the others; throws while it cannot. */
    refused(code: number, at: number): void;
}

/**
 * Whether the process still runs that wrote `<pid> <start>` into `file` to say that it watches over the bot (conductor/tools/lib/client.ts
 * keepClient). By its start, field 22 of /proc/<pid>/stat, another process with its number since is not it.
 */
export function keeperLives(file: string): boolean {
    try {
        const [pid, start] = readFileSync(file, 'utf8').split(' ');
        // after the name, which can hold anything
        const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ');
        return fields[0] !== 'Z' && fields[19] === start;
    } catch {
        return false;
    }
}

/** Why a client on `server` never logs in by itself; null where it may. */
export function noOwnLogin(server: string, relogin: boolean, turn: boolean): string | null {
    if (!relogin) return 'LITE_RELOGIN is not 1';
    const ours = server.startsWith('localhost') || server.startsWith('127.');
    return ours || turn ? null : 'nothing here counts its logins with those of the other bots (LITE_LOGIN_TURN)';
}

/** How long nothing has come, in time this process ran. Looked at every frame. */
export class Silence {
    private received = -1;
    private ms = 0;
    private at: number;

    constructor(private readonly now: () => number = () => performance.now()) {
        this.at = now();
    }

    /** `received`: the bytes that ever came (ClientStream). One more ends the silence. */
    look(received: number): number {
        const t = this.now();
        this.ms = received === this.received ? this.ms + Math.min(t - this.at, MOST_A_LOOK_MS) : 0;
        this.received = received;
        this.at = t;
        return this.ms;
    }
}

/** The logins this process has sent, the first one its start. */
export class Logins {
    private readonly again: number[] = [];

    constructor(private last: number) {}

    get count(): number {
        return this.again.length;
    }

    sent(at: number): void {
        this.again.push(at);
        this.last = at;
    }

    /** How long the next one waits; null where it is the supervisor's to make. */
    wait(now: number): number | null {
        if (this.again.filter(at => now - at < WINDOW_MS).length >= MOST_LOGINS) return null;
        return Math.max(0, this.last + LOGIN_GAP_MS - now);
    }
}

export interface LineDeps<S> {
    now(): number;
    sleep(ms: number): Promise<void>;
    /** How long the old line has been silent; Infinity once it is closed. */
    silentMs(): number;
    stopped(): boolean;
    /** Whether somebody still plays this bot: with nobody there a login would only leave the player standing in the world for longer. */
    kept(): Promise<boolean>;
    turn?: Turn;
    /**
     * Connects, asks the server for a login if `knock` says so, and sends it once `go` does, or throws. Whatever it has open is closed when `signal`
     * aborts.
     */
    open(go: () => Promise<boolean>, signal: AbortSignal, knock: () => Promise<boolean>): Promise<S>;
    /** A refusal of the server's: no new try mends it here. */
    refused(e: unknown): boolean;
}

/** `S`, a new login; `spoke`: the old line goes on; `leave`: neither, and no more is tried here. Throws a refusal. */
export async function takeUp<S>(d: LineDeps<S>, logins: Logins, brokeAt: number): Promise<S | 'spoke' | 'leave'> {
    const spoke = () => d.silentMs() < PROBE_AFTER_MS;
    let unanswered = 0;
    let denied = false;
    /** The word of all bots here; it holds for nobody who has gone, or for a line that spoke, while the file was held. */
    const allowed = async (ask: () => boolean | 'locked' | 'full' | 'open'): Promise<boolean> => {
        const fullEnd = Math.min(d.now() + FULL_MS, brokeAt + GIVE_UP_MS);
        let lockedEnd = d.now() + LOCKED_MS;
        for (;;) {
            const may = ask();
            if (typeof may === 'boolean') return may;
            if (may !== 'locked') lockedEnd = d.now() + LOCKED_MS;
            if (d.now() >= (may === 'locked' ? lockedEnd : fullEnd)) return false;
            await d.sleep(LOCKED_AGAIN_MS);
            if (d.stopped() || spoke() || !(await d.kept())) return false;
        }
    };
    while (!d.stopped()) {
        if (spoke()) return 'spoke';
        if (d.now() - brokeAt > GIVE_UP_MS || logins.wait(d.now()) === null) return 'leave';
        if (!(await d.kept())) return 'leave';
        const abort = new AbortController();
        let timer = setTimeout(() => abort.abort(), TRY_MS);
        const knock = async () => {
            // the wait for the file is not the server's
            clearTimeout(timer);
            denied = !(await allowed(() => d.turn?.mayKnock() ?? true));
            timer = setTimeout(() => abort.abort(), TRY_MS);
            return !denied;
        };
        const go = async () => {
            clearTimeout(timer);
            const ready = d.now();
            for (;;) {
                if (d.stopped() || spoke()) return false;
                const silent = d.silentMs();
                const sure = silent === Infinity || (silent >= SILENT_MS && d.now() - ready >= READY_MS);
                if (sure && logins.wait(d.now()) === 0) break;
                await d.sleep(20);
            }
            // it may have been waited for: who was there at the start of this try can have gone
            if (!(await d.kept())) return false;
            // on file before it leaves, and there it stays: one too many holds nobody up for long
            denied = !(await allowed(() => d.turn?.mayLogIn() ?? true));
            if (denied || spoke() || d.stopped()) return false;
            logins.sent(d.now());
            timer = setTimeout(() => abort.abort(), ANSWER_MS);
            return true;
        };
        try {
            const line = await d.open(go, abort.signal, knock);
            d.turn?.answered?.();
            return line;
        } catch (e) {
            if (d.refused(e)) throw e;
            if (denied) return spoke() ? 'spoke' : 'leave';
            if (abort.signal.aborted) unanswered++;
        } finally {
            clearTimeout(timer);
        }
        if (!d.stopped() && !spoke()) await d.sleep(unanswered < UNANSWERED ? AGAIN_MS : LATER_MS);
    }
    return 'leave';
}
