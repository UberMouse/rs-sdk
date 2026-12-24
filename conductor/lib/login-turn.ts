// When a bot may log in on a server elsewhere, beside the other bots of this computer. The server counts logins by address, and by
// device, where every lite client says the same number (its uid 1337): World.ts refuses the 30th login of an address with no pause of
// 60 s before it, and the 5th of a device with none of 15 s, and a refused one counts too. So all bots here share one count, on file:
// one login after another, and a pause that clears the server's count well before it is full.
//
// The bots named UberBot<n> wait for their turn, and stop for good at a refusal that may be meant for the address: none of them logs in
// again until somebody has looked (`tools/bots.ts allow`). Any other bot is noted and never held up by them.
import { existsSync, readFileSync } from 'node:fs';
import { replaceFile, serverCacheFile, whileLocked } from './kept-file';

export const loginTurnPath = (server: string): string => serverCacheFile('logins', server);

export const isUberBot = (bot: string): boolean => /^uberbot\d+$/i.test(bot);

/** The least time between two logins. */
export const LOGIN_GAP_MS = 30_000;
/** Logins with less than this between them are one count at the server, which lets 29 pass. */
const COUNT_CLEARS_MS = 60_000;
/** After so many in one count the next waits until it is cleared. */
export const LOGINS_IN_A_COUNT = 8;
export const LONG_GAP_MS = 65_000;
/**
 * The refusals that may be meant for the address or for all of us, not for one try: 4 a ban, 7 a full world or a banned address, 9 a
 * login limit, 11 a login server that will not have us, 16 too many tries, 18 a locked account.
 */
export const HOLD_CODES: readonly number[] = [4, 7, 9, 11, 16, 18];

export interface Hold {
    bot: string;
    code: number;
    at: number;
}
interface LoginFile {
    logins: number[];
    hold?: Hold;
}

const LOCK_WAIT_MS = 5_000;
/** Older logins say nothing. */
const KEPT_MS = 60 * 60_000;

function read(path: string): LoginFile {
    if (!existsSync(path)) return { logins: [] };
    const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<LoginFile>;
    return { logins: (f.logins ?? []).filter(Number.isFinite), ...(f.hold && { hold: f.hold }) };
}

/** How long the next login has to wait after those before it, oldest first. */
export function turnWait(logins: readonly number[], now: number): number {
    const last = logins.at(-1);
    if (last === undefined) return 0;
    let count = 1;
    while (count < logins.length && logins.at(-count)! - logins.at(-count - 1)! < COUNT_CLEARS_MS) count++;
    const gap = count >= LOGINS_IN_A_COUNT ? LONG_GAP_MS : LOGIN_GAP_MS;
    // a clock that was set back holds nobody up for longer than a gap
    return Math.min(gap, Math.max(0, last + gap - now));
}

/** Takes the turn to log in, which is then on file: 0, or how long to wait before asking again; a Hold where nobody may. */
export function takeTurn(path: string, bot: string, now: number): number | Hold {
    return whileLocked(path, LOCK_WAIT_MS, () => {
        const file = read(path);
        if (isUberBot(bot)) {
            if (file.hold) return file.hold;
            const wait = turnWait(file.logins, now);
            if (wait > 0) return wait;
        }
        file.logins = [...file.logins.filter(at => now - at < KEPT_MS), now].toSorted((a, b) => a - b);
        replaceFile(path, JSON.stringify(file));
        return 0;
    });
}

/** The server has refused `bot` with `code`: whether no UberBot logs in from now on. */
export function noteRefusal(path: string, bot: string, code: number | null, now: number): boolean {
    if (code === null || !HOLD_CODES.includes(code) || !isUberBot(bot)) return false;
    whileLocked(path, LOCK_WAIT_MS, () => {
        const file = read(path);
        file.hold ??= { bot, code, at: now };
        replaceFile(path, JSON.stringify(file));
    });
    return true;
}

export const holdOn = (path: string): Hold | null => read(path).hold ?? null;

/** Somebody has looked: the UberBots may log in again. What was in the way, or null. */
export function endHold(path: string): Hold | null {
    return whileLocked(path, LOCK_WAIT_MS, () => {
        const { hold, ...rest } = read(path);
        if (hold) replaceFile(path, JSON.stringify(rest));
        return hold ?? null;
    });
}

export const holdText = (h: Hold): string =>
    `the server refused ${h.bot} at ${new Date(h.at).toISOString()} (login code ${h.code}), so no UberBot logs in until somebody has looked: conductor/tools/bots.ts allow`;
