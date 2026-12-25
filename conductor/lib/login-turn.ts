// When a bot may log in on a server elsewhere, beside the other bots of this computer. The server counts logins by address, and by
// device, where every lite client says the same number (its uid 1337): World.ts refuses the 30th login of an address with no pause of
// 60 s before it, and the 5th of a device with none of 15 s, and a refused one counts too. So all bots here share one count, on file:
// one login after another, and a pause that clears the server's count well before it is full.
//
// A refusal that may be meant for the address (HOLD_CODES) keeps every bot out, whoever got it, until somebody has looked
// (`tools/bots.ts allow`): each supervisor says so at once, stays up and goes on after that (`logInOrWait`).
//
// The bots named UberBot<n> also wait for their turn. A try is on file before the login leaves, so one that nobody lived to see the
// end of holds them too. Without the file, or with one that cannot be read, no UberBot logs in. Any other bot only notes its logins as
// well as that goes, and nothing but such a refusal keeps it out: only one that can be read, or its own.
//
// A client whose line broke logs in again by itself (server/webclient/src/lite/line.ts), without a turn: the player stands in the world
// with nobody at the controls. It asks here first (`mayKnock`, `mayLogInQuickly`), and gets a yes only while all bots together are at no
// more than half of what the server lets pass and no refusal is on file, an UberBot also only while no other login may be under way (one
// without an end is not after START_MOST_MS), and only with the login on file: without the file no bot at all logs in so, and its
// supervisor does it as above.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { replaceFile, serverCacheFile, serverFileName, whileLocked } from './kept-file';
import { LoginRefused, REFUSED_FOR_GOOD } from './supervise';
import { errMessage } from './util';

export interface LoginFiles {
    path: string;
    /** Where builds before 2026-12-25 keep it: read too, as a bot on such a build may still play. */
    old?: string;
}
/** Under the home folder whatever XDG_* says: a unit of tools/run-host.ts has none of the shell's, and all have to read the same file. */
export const loginFiles = (server: string): LoginFiles => ({
    path: join(homedir(), '.local/state/rs-sdk/logins', serverFileName(server)),
    old: serverCacheFile('logins', server, {}),
});

export const isUberBot = (bot: string): boolean => /^uberbot\d+$/i.test(bot);

/** The least time between two logins. */
const LOGIN_GAP_MS = 30_000;
/** Logins with less than this between them are one count at the server, which lets 29 pass. */
const COUNT_CLEARS_MS = 60_000;
/** After so many in one count the next waits until it is cleared. */
const LOGINS_IN_A_COUNT = 8;
const LONG_GAP_MS = 65_000;
/**
 * The refusals that may be meant for the address or for all of us, not for one try: 4 a ban, 7 a full world or a banned address, 9 a
 * login limit, 11 a login server that will not have us, 16 too many tries, 18 a locked account.
 */
export const HOLD_CODES: readonly number[] = [4, 7, 9, 11, 16, 18];
const IN_WORDS: Readonly<Record<number, string>> = {
    4: 'the account is banned',
    7: 'the world is full, or has too many from this address',
    9: 'login limit',
    11: 'this address is banned, or a fault at the login server',
    16: 'too many logins, or one of this name still under way',
    18: 'the account is locked',
};
const mayBeForAll = (code: number | null): code is number => code !== null && HOLD_CODES.includes(code);

/** The login codes that end a bot's run for good: an ordinary one tries again where that can help. */
export const endsForGood = (bot: string): readonly number[] =>
    isUberBot(bot) ? [...REFUSED_FOR_GOOD, ...HOLD_CODES] : REFUSED_FOR_GOOD;

export interface Hold {
    bot: string;
    code: number;
    at: number;
}
/** A login under way. */
export interface Try {
    bot: string;
    at: number;
    /** The gateway of that bot, which can say that it got in. */
    gateway: string;
}
/** A login a supervisor makes: the server gets it somewhere between the two, or in START_MOST_MS while no end is written. */
interface Start {
    at: number;
    end?: number;
    /** Whose; an older build does not write it. */
    bot?: string;
    /** The server's answer came, or it was never asked: nothing of this one is under way there. */
    answered?: boolean;
}
/** The client of a bot that is no UberBot, by its process: with another start it is another process that has its number since. */
interface First {
    bot: string;
    pid: number;
    start: string;
}
/** A login a client made by itself, which stands in `logins` with `at` too. */
interface Quick {
    bot: string;
    at: number;
    /** The one of `knocks` whose connection it went over. An older build does not write it: they count as two then. */
    knock?: number;
    answered?: boolean;
}
interface LoginFile {
    /** A supervisor's stands here twice, with its start and its end, as every build has written it. */
    logins: number[];
    /** Which two of `logins` are one. An older build drops this: they count as two then. */
    starts?: Start[];
    /** The connections a client made ready for a login that may never follow: the server counts each by address. */
    knocks?: number[];
    /** The logins that clients made by themselves. */
    quick?: Quick[];
    /** The clients whose own logins go before the UberBots'. An older build drops this: it is first come, first served then. */
    first?: First[];
    /** When somebody last looked (`endHold`): a refusal from before it holds nobody any more. */
    allowed?: number;
    hold?: Hold;
    trying?: Try;
}

const LOCK_WAIT_MS = 5_000;
/** What an ordinary bot gives it. */
const MOMENT_MS = 200;
/** Older logins say nothing. */
const KEPT_MS = 60 * 60_000;
/** How often a bot that waits for the end of another's try asks for it. */
const ASK_MS = 5_000;

function readOne(path: string | undefined): LoginFile {
    if (!path || !existsSync(path)) return { logins: [] };
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<LoginFile> | null;
        if (!Array.isArray(f?.logins) || !f.logins.every(Number.isFinite)) throw new Error('not a list of logins');
        return f as LoginFile;
    } catch (e) {
        throw new Error(`${path} cannot be read (${errMessage(e)})`, { cause: e });
    }
}
function read({ path, old }: LoginFiles): LoginFile {
    const [now, before] = [readOne(path), readOne(old)];
    // the old file may hold the same logins again; two of one file are two, in the same millisecond too
    const logins = [...now.logins, ...before.logins.filter(at => !now.logins.includes(at))].toSorted((a, b) => a - b);
    const hold = now.hold ?? before.hold;
    return {
        logins,
        ...(now.starts && { starts: now.starts }),
        ...(now.knocks && { knocks: now.knocks }),
        ...(now.quick && { quick: now.quick }),
        ...(now.first && { first: now.first }),
        ...(now.allowed !== undefined && { allowed: now.allowed }),
        ...(hold && { hold }),
        ...(now.trying && { trying: now.trying }),
    };
}
/** A time, or how to take it: under the lock, which can be waited for while others write. */
type Now = number | (() => number);
const timeOf = (now: Now): number => (typeof now === 'number' ? now : now());

/** Changes the file, whole or not at all, while no other process does. */
const change = <T>(files: LoginFiles, waitMs: number, edit: (file: LoginFile) => T): T =>
    whileLocked(files.path, waitMs, () => {
        const file = read(files);
        const before = JSON.stringify(file);
        const result = edit(file);
        const after = JSON.stringify(file);
        if (after !== before) replaceFile(files.path, after);
        return result;
    });
const note = (file: LoginFile, now: number) => {
    file.logins = [...file.logins.filter(at => now - at < KEPT_MS), now].toSorted((a, b) => a - b);
};

/** A supervisor's login begins, and is on file twice as one: here and at `noteEnd`. */
const noteStart = (file: LoginFile, bot: string, now: number) => {
    note(file, now);
    file.starts = [...(file.starts ?? []).filter(s => now - s.at < KEPT_MS), { at: now, bot }];
};
/** The pause goes from its end: a slow start can take a minute. */
const noteEnd = (file: LoginFile, at: number | undefined, now: number, answered = false) => {
    note(file, now);
    const start = file.starts?.find(s => s.at === at && s.end === undefined);
    if (start) start.end = now;
    if (start && answered) start.answered = true;
};

/** The first one stands, but for one that keeps only the UberBots out (`quickRefused` has any code): one for all goes over it. */
const putHold = (file: LoginFile, hold: Hold) => {
    if (!file.hold || (mayBeForAll(hold.code) && !mayBeForAll(file.hold.code))) file.hold = hold;
};
const holdFor = (file: LoginFile, bot: string, code: number | null, now: number) => {
    if (mayBeForAll(code)) putHold(file, { bot, code, at: now });
};
/** The refusal that keeps every bot out. */
const forAll = ({ hold }: LoginFile): Hold | null => (hold && mayBeForAll(hold.code) ? hold : null);

/** One for the server, which got it somewhere between the two times. */
interface Span {
    at: number;
    end: number;
    bot?: string;
}
const moment = (at: number): Span => ({ at, end: at });
/** Those of `all` the server has in one count at `now`: those before it with no pause of `clearsMs` between them, nor since. */
function inACount(all: readonly Span[], now: number, clearsMs: number): Span[] {
    const count: Span[] = [];
    let from = now;
    const before = all.filter(s => s.at <= now).map(s => ({ ...s, end: Math.min(s.end, now) }));
    for (const s of before.toSorted((a, b) => b.end - a.end)) {
        if (from - s.end >= clearsMs) break;
        count.push(s);
        from = Math.min(from, s.at);
    }
    return count;
}
/**
 * What the server counts by address: once a connection, at its opcode 14 (World.ts onClientData), which is the knock. The login over it
 * (16 or 18) counts by device alone, so a client's own login is one with its knock here.
 */
function connections(logins: readonly number[], knocks: readonly number[] = [], quick: readonly Quick[] = []): Span[] {
    const [single, unused] = [[...logins], [...knocks]];
    const both: Span[] = [];
    for (const { at, knock } of quick) {
        const [i, j] = [single.indexOf(at), knock === undefined ? -1 : unused.indexOf(knock)];
        if (i < 0 || j < 0) continue;
        single.splice(i, 1);
        unused.splice(j, 1);
        both.push({ at: Math.min(at, knock!), end: Math.max(at, knock!) });
    }
    return [...[...single, ...unused].map(moment), ...both];
}

/** How long the next login has to wait after those before it, oldest first. One later than now says nothing: the clock was set back. */
export function turnWait(
    all: readonly number[],
    now: number,
    knocks: readonly number[] = [],
    quick: readonly Quick[] = [],
): number {
    const last = all.filter(at => at <= now).at(-1) ?? Number.NEGATIVE_INFINITY;
    const lastOfAll = Math.max(last, ...knocks.filter(at => at <= now));
    const full = inACount(connections(all, knocks, quick), lastOfAll, COUNT_CLEARS_MS).length >= LOGINS_IN_A_COUNT;
    return Math.max(0, (full ? lastOfAll + LONG_GAP_MS : last + LOGIN_GAP_MS) - now);
}

/**
 * Half of what the server's counts let pass, this one counted in: by address (World.ts rateLimitAddressLogin, 30 with no pause of
 * 60 s) and by device (rateLimitDeviceLogin, 5 with none of 15 s). A pause is taken for one only 5 s later: a login is on file before
 * it leaves, and the server has it when it arrives.
 */
/** One under the half: should a server count the login beside its knock too, those are 28, and it lets 29 pass. */
const QUICK_BY_ADDRESS = 14;
const ADDRESS_CLEARS_MS = 65_000;
const QUICK_BY_DEVICE = 2;
const DEVICE_CLEARS_MS = 20_000;
/** A start that takes longer is given up (tools/lib/client.ts, 60 s). */
const START_MOST_MS = 65_000;
/** A time on file later than now by less than this is of a clock since set back, and counts as now. */
const SET_BACK_MS = 10 * 60_000;
/** The quick logins of one bot, whatever process made them. */
export const QUICK_LOGINS = 3;
export const QUICK_WINDOW_MS = 10 * 60_000;

/**
 * How long a bot's next login waits after one of its own that no answer came to. The server handles one login of a name at a time and
 * answers the next with 16, as it does too many, until LoginServer.ts `finally { this.loginRequests.delete(safeName) }`. Nothing tells us
 * that it got there. The world has given up on it after 20 s (LoginClient.ts connect and ws-sync.js fetchSync, 10 s each) and says 8
 * then, while the login server may still be at it: 10 s more, one wait for its database (db/query.ts busy_timeout).
 */
export const HANDLED_MS = 30_000;
const WORLD_GAVE_UP = 8;
/** Whether nothing of a start is under way any more, by what it threw: an error that is no LoginRefused sent no login. */
const hasAnswer = (thrown: unknown): boolean =>
    !(thrown instanceof LoginRefused) || (thrown.code !== null && thrown.code !== WORLD_GAVE_UP);
/** The last login of `bot`, by itself or by a supervisor. */
function lastOf(file: LoginFile, bot: string): Start | Quick | undefined {
    const its = [...(file.starts ?? []), ...(file.quick ?? [])].filter(l => l.bot === bot);
    return its.toSorted((a, b) => a.at - b.at).at(-1);
}
/** How long the last login of `bot` may still be under way at the server; 0 when it is not. */
function unanswered(file: LoginFile, bot: string, now: number): number {
    const last = lastOf(file, bot);
    if (!last || last.answered) return 0;
    // a supervisor's leaves its client by the end of the start; where nobody wrote that, the client was stopped just now or long over
    const isStart = file.starts?.some(s => s === last) ?? false;
    const end = (last as Start).end ?? (isStart ? Math.min(now, last.at + START_MOST_MS) : last.at);
    return Math.max(0, setBack(end, now) + HANDLED_MS - now);
}
/** The last login of `bot` was answered. */
export function wasAnswered(files: LoginFiles, bot: string): void {
    try {
        change(files, MOMENT_MS, file => {
            const last = lastOf(file, bot);
            if (last) last.answered = true;
        });
    } catch {
        // its next login may wait for nothing then
    }
}

/** Whether another bot's login may be under way. One later than now, of a clock since set back, may be; one without an end is not for longer. */
const underWay = ({ trying }: LoginFile, bot: string, now: number): boolean =>
    trying !== undefined && trying.bot !== bot && now - trying.at <= START_MOST_MS;
/**
 * Whether a client whose line broke is kept from its login: by a refusal on file, and an UberBot by another's login under way, until
 * that is past START_MOST_MS: then the note of it says no more than that its supervisor is gone, and holds the supervisors as before.
 * A bot that is no UberBot waits for none, as its player may stand in a fight: the counts below have the one under way as made.
 */
const inTheWay = (file: LoginFile, bot: string, now: number): boolean =>
    file.hold !== undefined || (isUberBot(bot) && underWay(file, bot, now));

const setBack = (at: number, now: number): number => (at > now && at - now < SET_BACK_MS ? now : at);
const spanSetBack = (s: Span, now: number): Span => ({ ...s, at: setBack(s.at, now), end: setBack(s.end, now) });
/** `inACount` by address for a quick login. A supervisor's counts twice: its client asks a second time where the server has new files. */
const byAddress = (file: LoginFile, now: number): number =>
    inACount(
        connections(file.logins, file.knocks, file.quick).map(s => spanSetBack(s, now)),
        now,
        ADDRESS_CLEARS_MS,
    ).length;
/** The same by device, which has one login of a supervisor's once: a pause before it goes to its start, and one after it from its end. */
function byDevice(file: LoginFile, now: number): Span[] {
    const starts = file.starts ?? [];
    const single = [...file.logins];
    for (const at of starts.flatMap(s => [s.at, s.end])) {
        const i = at === undefined ? -1 : single.indexOf(at);
        if (i >= 0) single.splice(i, 1);
    }
    const quick = [...(file.quick ?? [])];
    const whose = (at: number): string | undefined => {
        const i = quick.findIndex(q => q.at === at);
        return i < 0 ? undefined : quick.splice(i, 1)[0]!.bot;
    };
    const all = [
        ...single.map(at => ({ ...moment(at), bot: whose(at) })),
        ...starts.map(s => ({ bot: s.bot, at: s.at, end: s.end ?? Math.min(now, s.at + START_MOST_MS) })),
    ].map(s => spanSetBack(s, now));
    return inACount(all, now, DEVICE_CLEARS_MS);
}

/** When process `pid` began, field 22 of /proc/<pid>/stat; undefined where it runs no more or that cannot be read. */
function processStart(pid: number): string | undefined {
    try {
        // after the name, which can hold anything
        const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ');
        return fields[0] === 'Z' ? undefined : fields[19];
    } catch {
        return undefined;
    }
}
const lives = (f: First | null): boolean => typeof f?.start === 'string' && processStart(f.pid) === f.start;
/** Whether `bot` is an UberBot while a client plays whose logins go first. */
const afterOthers = (file: LoginFile, bot: string): boolean =>
    isUberBot(bot) && Array.isArray(file.first) && file.first.some(lives);
/**
 * Whether an UberBot leaves the last place in the count by device: it does while a client that goes first plays, and an UberBot, or a
 * login that nothing says whose it was, has one already. So a cut that hits all of them leaves that client a place, whoever asks first.
 */
const leavesPlace = (file: LoginFile, bot: string, count: readonly Span[]): boolean =>
    count.some(s => s.bot === undefined || isUberBot(s.bot)) && afterOthers(file, bot);

/** `locked`: another process holds the file, which can be over in a moment. */
type Yes = boolean | 'locked';
/** Looks and writes under one lock. A yes is on file: where the file is not to be had there is none, for any bot. */
const quickly = <T>(files: LoginFiles, edit: (file: LoginFile) => T): T | Yes => {
    try {
        return change(files, MOMENT_MS, edit);
    } catch (e) {
        return (e as { code?: unknown }).code === 'SQLITE_BUSY' ? 'locked' : false;
    }
};
/** Whether a client may ask the server for a login now, which is then on file whatever comes of it. `open`: its own last one may still be under way. */
export const mayKnock = (files: LoginFiles, bot: string, when: Now): Yes | 'open' =>
    quickly(files, (file): boolean | 'open' => {
        const now = timeOf(when);
        // room for as many logins as the client that goes first may make
        if (byAddress(file, now) >= QUICK_BY_ADDRESS - (afterOthers(file, bot) ? QUICK_LOGINS : 0)) return false;
        if (inTheWay(file, bot, now)) return false;
        if (unanswered(file, bot, now) > 0) return 'open';
        file.knocks = [...(file.knocks ?? []).filter(at => now - at < KEPT_MS), now];
        return true;
    });
/**
 * Whether a client that has knocked, at `knock`, may log in by itself now, which is then on file whatever comes of it. `full`: only the
 * count by device is in the way, which is clear DEVICE_CLEARS_MS after the last login of any bot here, or an UberBot leaves its last place to a bot that is none.
 */
export const mayLogInQuickly = (files: LoginFiles, bot: string, when: Now, knock?: number): Yes | 'full' | 'open' =>
    quickly(files, (file): boolean | 'full' | 'open' => {
        const now = timeOf(when);
        // kept as long as its knock and its login: without this the two would count as two
        const quick = (file.quick ?? []).filter(q => now - q.at < KEPT_MS);
        const its = quick.filter(q => q.bot === bot && now - q.at < QUICK_WINDOW_MS);
        if (its.length >= QUICK_LOGINS) return false;
        if (inTheWay(file, bot, now)) return false;
        if (unanswered(file, bot, now) > 0) return 'open';
        // the count by address was asked at its knock
        const count = byDevice(file, now);
        if (count.length >= QUICK_BY_DEVICE || leavesPlace(file, bot, count)) return 'full';
        file.quick = [...quick, { bot, at: now, ...(knock !== undefined && { knock }) }];
        note(file, now);
        return true;
    });
/**
 * The server refused such a login, or the knock before it, `at`: nobody logs in by itself, and no UberBot at all, until somebody has
 * looked. False where somebody has since. Throws where it cannot be written now: whoever knows of it has to try again.
 */
export const quickRefused = (files: LoginFiles, bot: string, code: number, at: number): boolean =>
    change(files, MOMENT_MS, file => {
        if (at <= (file.allowed ?? 0)) return false;
        putHold(file, { bot, code, at });
        return true;
    });

type Turn = { go: true } | { waitMs: number } | { hold: Hold } | { trying: Try };
/** Takes an UberBot's turn to log in, which is then on file as a try; or says what is in the way. */
export const takeTurn = (files: LoginFiles, bot: string, gateway: string, when: Now): Turn =>
    change(files, LOCK_WAIT_MS, (file): Turn => {
        const now = timeOf(when);
        if (file.hold) return { hold: file.hold };
        if (file.trying) return { trying: file.trying };
        const waitMs = turnWait(file.logins, now, file.knocks, file.quick);
        if (waitMs > 0) return { waitMs };
        file.trying = { bot, at: now, gateway };
        noteStart(file, bot, now);
        return { go: true };
    });
/** The try of `bot` has ended, with a refusal for all of them where `code` is one. */
export const endTry = (files: LoginFiles, bot: string, code: number | null, when: Now, answered = false): void =>
    change(files, LOCK_WAIT_MS, file => {
        const now = timeOf(when);
        const its = file.trying?.bot === bot ? file.trying : undefined;
        if (its) delete file.trying;
        noteEnd(file, its?.at, now, answered);
        holdFor(file, bot, code, now);
    });

/**
 * A client has ended on a refusal of its own login, and may not have lived to put it on file: done here, before anybody waits for a turn.
 * It is the answer to the login that would be made now, so it throws LoginRefused, unless somebody has looked since. An UberBot whose
 * refusal cannot be written does not log in either, and comes back to it.
 */
export function passOnRefusal(
    files: LoginFiles | null,
    bot: string,
    refusal: { code: number; at: number },
    forget: () => void,
): void {
    const { code, at } = refusal;
    let stands = true;
    try {
        if (files) stands = quickRefused(files, bot, code, at);
    } catch (e) {
        if (isUberBot(bot)) throw new Error(`login code ${code} is not on file yet: ${errMessage(e)}`, { cause: e });
    }
    forget();
    if (stands) throw new LoginRefused(`the client's own login was refused (${code})`, code);
}

/** Puts on file that this process is the client of `bot`, no UberBot, whose own logins go first. */
export function goFirst(files: LoginFiles, bot: string, pid = process.pid): void {
    const start = processStart(pid);
    if (start === undefined) return;
    try {
        // the game goes on in this process: it waits for no lock, and comes back to it
        change(files, 0, file => {
            const others = (Array.isArray(file.first) ? file.first : []).filter(f => f?.pid !== pid && lives(f));
            file.first = [...others, { bot, pid, start }].toSorted((a, b) => a.pid - b.pid);
        });
    } catch {
        // held, or not to be read
    }
}
/** How often a client sees to it that it still stands there. */
const FIRST_AGAIN_MS = 30_000;

/** What server/webclient/src/lite/runner.ts asks before a login of its own (`Turn`, lite/line.ts). */
export function clientTurn(server: string, bot: string, files = loginFiles(server), now: () => number = Date.now) {
    /** The last knock on file, over whose connection the next login goes (lite/net/GameConnection.ts connect). */
    let knock: number | undefined;
    // this process is in the game
    wasAnswered(files, bot);
    if (!isUberBot(bot)) {
        goFirst(files, bot);
        setInterval(() => goFirst(files, bot), FIRST_AGAIN_MS).unref();
    }
    return {
        mayKnock: () => {
            knock = undefined;
            let at: number | undefined;
            const may = mayKnock(files, bot, () => (at = now()));
            if (may === true) knock = at;
            return may;
        },
        mayLogIn: () => {
            const may = mayLogInQuickly(files, bot, now, knock);
            if (may === true) knock = undefined;
            return may;
        },
        answered: () => wasAnswered(files, bot),
        refused: (code: number, at: number) => void quickRefused(files, bot, code, at),
    };
}

/** What keeps `bot` out until somebody has looked, in words; null when nothing does. */
export function whatKeepsOut(files: LoginFiles, bot: string): string | null {
    if (isUberBot(bot)) return whatHolds(files);
    const hold = holdForAll(files);
    return hold ? holdText(hold) : null;
}
/** The refusal on file that keeps every bot out; a file that cannot be read keeps none but the UberBots out. */
function holdForAll(files: LoginFiles): Hold | null {
    try {
        return forAll(read(files));
    } catch {
        return null;
    }
}
/** What keeps the UberBots out until somebody has looked, in words; null when nothing does. */
export function whatHolds(files: LoginFiles): string | null {
    try {
        const { hold } = read(files);
        return hold ? holdText(hold) : null;
    } catch (e) {
        return unreadable(e);
    }
}
/** The same, or a login that nobody has seen the end of: it may be under way, and holds them as long as nothing says how it went. */
export function whatIsInTheWay(files: LoginFiles): string | null {
    const held = whatHolds(files);
    if (held) return held;
    const { trying } = read(files);
    return trying ? tryText(trying) : null;
}
/** Somebody has looked: the UberBots may log in again. What was in the way, or null. What the server has counted stays on file. */
export function endHold(files: LoginFiles): string | null {
    return whileLocked(files.path, LOCK_WAIT_MS, () => {
        const now = Date.now();
        let was: string | null;
        let file: LoginFile = { logins: [] };
        try {
            const { hold, trying, ...rest } = read(files);
            was = hold ? holdText(hold) : trying ? tryText(trying) : null;
            file = rest;
        } catch (e) {
            was = unreadable(e);
        }
        if (was === null) return null;
        rmSync(files.path, { force: true });
        if (files.old) rmSync(files.old, { force: true });
        // the next one waits as after one just now: a try without an end may have been one, and an unreadable file says nothing
        note(file, now);
        file.allowed = now;
        replaceFile(files.path, JSON.stringify(file));
        return was;
    });
}

const LOOKED = 'until somebody has looked: conductor/tools/bots.ts allow';
const ALLOW = `no UberBot logs in ${LOOKED}`;
const NOBODY = `no bot of this computer logs in ${LOOKED}`;
const holdText = (h: Hold): string =>
    `the server refused ${h.bot} at ${new Date(h.at).toISOString()} (login code ${h.code}), so ${mayBeForAll(h.code) ? NOBODY : ALLOW}`;
const tryText = (t: Try): string =>
    `${t.bot} began to log in at ${new Date(t.at).toISOString()} and nothing says how that ended, so ${ALLOW}, or it is in the game`;
const unreadable = (e: unknown): string => `the logins on file are not to be had: ${errMessage(e)}; ${ALLOW}`;

/** What a person or an agent that has looked runs for `server`. */
export const allowCommand = (server: string, publicServer: string): string =>
    `bun conductor/tools/bots.ts allow${serverFileName(server) === serverFileName(publicServer) ? '' : ` --server ${server}`}`;

export interface LoginDeps {
    files: LoginFiles;
    bot: string;
    gateway: string;
    /** Starts the client; throws LoginRefused where the server refused it. */
    start(): Promise<void>;
    /** Whether a bot is in the game by the word of its gateway. */
    inGame(bot: string, gateway: string): Promise<boolean>;
    stopped(): boolean;
    /** `allowCommand` for the server of `files`. */
    allow: string;
    log(line: string): void;
    /** A line that is for whoever conducts the run too. */
    ping(line: string): void;
    now(): number;
    sleep(ms: number): Promise<void>;
    /** When this supervisor last had a state of the bot in the game; null when it never had. */
    lastSeen(): number | null;
}

/** A login that was not asked for, as the refusal of another keeps every bot out. */
class HeldBack extends LoginRefused {
    constructor(readonly hold: Hold) {
        super(holdText(hold), hold.code);
    }
}

/** The stop at a refusal that keeps every bot out, as lib/run-alarm.ts knows it in the log, and its end. */
export const REFUSED_WAKES = /^WATCHDOG \S+ login-refused /;
export const REFUSED_GONE = 'somebody has looked at the refused login: this bot goes on';

/** Short: a message to the conductor has 500 characters of it (lib/wake.ts), and the command is at its end. */
function refusedLine(d: LoginDeps, { bot, code, at }: Hold): string {
    const seen = d.lastSeen();
    // server/engine World.ts TIMEOUT_NO_CONNECTION, 500 ticks, and TIMEOUT_NO_RESPONSE, 1000, of 400 ms
    const where =
        seen === null
            ? `A first login of this supervisor, which has not had ${d.bot} in the game yet`
            : `${d.bot} was last seen in the game ${Math.round((d.now() - seen) / 1000)} s ago and may stand there for 200 s from then, in a fight 400 s`;
    return (
        `WATCHDOG ${d.bot} login-refused code ${code} (${IN_WORDS[code]})${bot === d.bot ? '' : `, the answer to ${bot}`}, ` +
        `at ${new Date(at).toISOString()}. ${where}. No bot of this computer logs in any more. ` +
        `Once somebody has looked, this one goes on by itself after \`${d.allow}\``
    );
}

/**
 * Logs a bot in. A refusal that keeps every bot out, its own or one on file, is said at once and waited out here until somebody has
 * looked; any other is thrown. `before` is `passOnRefusal`, where its client ended on a refusal.
 */
export async function logInOrWait(d: LoginDeps, before: () => void = () => {}): Promise<void> {
    for (;;) {
        try {
            before();
            return await logInInTurn(d);
        } catch (e) {
            if (!(e instanceof LoginRefused) || !mayBeForAll(e.code)) throw e;
            await untilAllowed(d, e instanceof HeldBack ? e.hold : { bot: d.bot, code: e.code, at: d.now() }, e);
        }
    }
}
async function untilAllowed(d: LoginDeps, hold: Hold, e: LoginRefused): Promise<void> {
    const its = !(e instanceof HeldBack);
    d.ping(refusedLine(d, hold));
    let onFile = !its;
    const stands = (): boolean => {
        try {
            if (forAll(read(d.files))) return (onFile = true);
            // its own is not there yet where the file was held or broken just then
            return !onFile && (onFile = quickRefused(d.files, d.bot, hold.code, hold.at));
        } catch {
            return its;
        }
    };
    // a wait before each look: whatever the file says, the server is not asked again at once
    do
        for (const end = d.now() + ASK_MS; d.now() < end; await d.sleep(Math.min(500, end - d.now())))
            if (d.stopped())
                throw new Error('told to stop while a refused login waits for somebody to look', { cause: e });
    while (stands());
    d.log(REFUSED_GONE);
}

/** A bot that is not let in and tries on, as lib/run-alarm.ts knows it in the log until LOGGED_IN_AGAIN (lib/supervise.ts). */
export const NO_LOGIN_WAKES = /^WATCHDOG \S+ no-login: /;
export const noLoginLine = (bot: string, minutes: number, why: string): string =>
    `WATCHDOG ${bot} no-login: not in the game for ${minutes} minutes, and it goes on trying. The last answer: ${why}`;

/** Logs a bot in when its turn has come, and keeps on file what came of it. Whatever fails here, the server's own refusal is what it throws. */
export async function logInInTurn(d: LoginDeps): Promise<void> {
    if (!isUberBot(d.bot)) return logInNoted(d);
    await waitForTurn(d);
    let failure: unknown = null;
    try {
        await d.start();
    } catch (e) {
        failure = e;
    }
    const code = failure instanceof LoginRefused ? failure.code : null;
    try {
        endTry(d.files, d.bot, code, d.now, hasAnswer(failure));
        if (mayBeForAll(code)) d.log(`login code ${code}: ${NOBODY}`);
    } catch (e) {
        // the try stays on file, or the file cannot be read: both keep the others out
        d.log(`the end of this login is not on file: ${errMessage(e)}`);
    }
    if (failure !== null) throw failure;
}

/** A note nobody ended that a bot waits for, as lib/run-alarm.ts knows it in the log, and that it waits for it no more. */
export const NOTE_WAKES = /^WATCHDOG \S+ login-note /;
export const NOTE_GONE = 'the login note this bot waited for is gone';
/** The note a bot has said so of, by file and bot: once in a process, however often it comes back to it. */
const woke = new Map<string, string>();

async function waitForTurn(d: LoginDeps): Promise<void> {
    let said = '';
    const say = (line: string) => {
        if (line !== said) d.log(line);
        said = line;
    };
    const me = `${d.files.path} ${d.bot}`;
    /** When each note was first met here: one later than now, of a clock since set back, gets old by that. */
    const met = new Map<string, number>();
    const wakeFor = (t: Try, key: string) => {
        if (!met.has(key)) met.set(key, d.now());
        if (woke.get(me) === key || d.now() - Math.min(t.at, met.get(key)!) <= START_MOST_MS) return;
        woke.set(me, key);
        d.ping(
            `WATCHDOG ${d.bot} login-note of ${t.bot}: it began to log in at ${new Date(t.at).toISOString()}, nothing says how that ended, and ${d.bot} waits for it. ` +
                `Look first whether ${t.bot} is in the game and how its last login was answered; then \`${d.allow}\`, never after a refusal`,
        );
    };
    for (;;) {
        let turn: Turn;
        try {
            turn = takeTurn(d.files, d.bot, d.gateway, d.now);
        } catch (e) {
            // an Error, no refusal: the supervisor comes back to it, and the server sees no login
            throw new Error(unreadable(e), { cause: e });
        }
        const key = 'trying' in turn ? `${turn.trying.bot} ${turn.trying.at}` : undefined;
        if (woke.has(me) && woke.get(me) !== key) {
            woke.delete(me);
            d.log(NOTE_GONE);
        }
        if ('go' in turn) return;
        if ('hold' in turn) throw new HeldBack(turn.hold);
        let waitMs = ASK_MS;
        if ('waitMs' in turn) {
            waitMs = turn.waitMs;
            say('another bot has just logged in: this one waits for its turn');
        } else if (await d.inGame(turn.trying.bot, turn.trying.gateway)) {
            endTry(d.files, turn.trying.bot, null, d.now);
            continue;
        } else {
            say(`waiting: ${tryText(turn.trying)}`);
            wakeFor(turn.trying, key!);
        }
        for (const end = d.now() + waitMs; d.now() < end; await d.sleep(Math.min(500, end - d.now())))
            if (d.stopped()) throw new Error('told to stop before its turn to log in');
    }
}

/** The files whose trouble was said, once a process. */
const said = new Set<string>();
/** An ordinary bot: it logs in now unless a refusal keeps every bot out, and the UberBots hear of it where that can be written. */
async function logInNoted(d: LoginDeps): Promise<void> {
    const look = () => {
        const hold = holdForAll(d.files);
        if (hold) throw new HeldBack(hold);
    };
    look();
    if (await waitedForAnswer(d)) look();
    let startedAt: number | undefined;
    const tell = (code: number | null, answered = false) => {
        try {
            change(d.files, MOMENT_MS, file => {
                const now = d.now();
                if (startedAt === undefined) noteStart(file, d.bot, (startedAt = now));
                else noteEnd(file, startedAt, now, answered);
                holdFor(file, d.bot, code, now);
            });
            if (mayBeForAll(code)) d.log(`login code ${code}: ${NOBODY}`);
        } catch (e) {
            if (!said.has(d.files.path)) d.log(`this login is not noted for the UberBots: ${errMessage(e)}`);
            said.add(d.files.path);
        }
    };
    tell(null);
    try {
        await d.start();
    } catch (e) {
        tell(e instanceof LoginRefused ? e.code : null, hasAnswer(e));
        throw e;
    }
    tell(null, true);
}
/** Waits while the last login of this bot may still be under way at the server: its client was stopped, or its line cut, in the middle. */
async function waitedForAnswer(d: LoginDeps): Promise<boolean> {
    let waitMs = 0;
    try {
        waitMs = unanswered(read(d.files), d.bot, d.now());
    } catch {
        // `logInNoted` says so
    }
    if (waitMs <= 0) return false;
    d.log(`the last login of this bot has no answer: the next in ${Math.ceil(waitMs / 1000)}s`);
    for (const end = d.now() + waitMs; d.now() < end; await d.sleep(Math.min(500, end - d.now())))
        if (d.stopped()) throw new Error('told to stop before its login');
    return true;
}
