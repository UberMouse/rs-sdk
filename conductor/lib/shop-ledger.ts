// What an Iron Man account has saved at overfull shelves: past 1,000 coins in its life the server ends its status, for good.
// The server's own sum (`/api/ironman`) is read between legs only, so what a purchase saves is counted here before its
// packet goes out, and kept on disk, conductor/runs/<bot>/shop-advantage.json, by server: a client that restarts in the
// middle of a leg goes on with it. The count here is never lowered. It may be too high (a packet that never landed). What
// others sold to the shelf before a purchase landed is added once it has (lib/shop-audit.ts); until then, and after a
// restart until the server has answered, what it may come to is held back.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

/** What may be saved on one item in one visit to a shop, while the server's sum is known and while it is not. */
const PER_VISIT = 25;
const PER_VISIT_UNREAD = 5;
/** Past this in its life the server ends the account's status (Ironman.ts). */
export const LIFE = 1000;
/**
 * What is taken for left of a life while no process has had an answer but one has bought before: the server may have
 * counted more than is known. With nothing on disk either, nothing is left until it answers.
 */
const LIFE_UNSEEN = 100;
/** What may be saved in all: half of what a life allows. */
const IN_ALL = 500;
/**
 * What a send may put at risk with nothing left of IN_ALL, or every later order would go unit by unit: at most this, and
 * no more than a part of what is left of a life, so that it runs out before the life does.
 */
const ALWAYS_AT_RISK = 100;
const PART_AT_RISK = 5;
/** Wall time (it outlives the process) without a purchase that saved anything, after which it is another visit. */
const VISIT_MS = 10 * 60_000;

/** What was saved on one item in one shop, and when last. */
interface Visit {
    coins: number;
    at: number;
}
interface Account {
    sum: number;
    visits: Record<string, Visit>;
    /** What may have been saved besides, for all that could be seen: held back until the server's next answer. */
    doubt: number;
    /** What the packets under way may save at worst besides: in doubt for the next process, should this one end first. */
    underWay: number;
    /** The server has said its sum once, to this process or an earlier one. */
    seen?: boolean;
    /** Something bought may still land, whatever is held back for it. */
    stray?: boolean;
    /** The items whose price was asked for and not said yet: the answer may come to the next process. */
    prices?: string[];
}
/** By bot.env's SERVER: a worker moved to another stack is another account. Each is checked when it is used. */
type LedgerFile = Record<string, unknown>;

const newAccount = (): Account => ({ sum: 0, visits: {}, doubt: 0, underWay: 0 });
let account = newAccount();
/** The last request for the server's sum was answered. */
let known = false;
/** One was, since the ledger was opened: until then the server may have counted more than is known here. */
let answered = false;
/** The account was on disk as the ledger was opened. */
let filed = false;
/** The account has no status to lose: by the command line, or as the server says now. */
let exempt = false;
let none = false;
const noStatus = (): boolean => exempt || none;
/** What could not be bought without risking the status, by a sum that is known, and the coins it could have saved. */
let stopped: { why: string; most: number } | null = null;
/** Something could not be bought as the server had not said what earlier purchases saved. */
let unanswered = false;
/** Packets that nothing here waits for may still land: no answer of the server settles what is in doubt yet. */
let strayLanding = false;
/**
 * What this process has counted, and what it ever had in doubt, of which `settled` is no more. By these an answer of the
 * server is told from what came after its question, also when two questions are on their way.
 */
let counted = 0;
let doubted = 0;
let settled = 0;
let disk: { path: string; server: string; warn(line: string): void } | null = null;

export const shopLedgerPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'shop-advantage.json');

const isCoins = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function isAccount(a: unknown): a is Account {
    if (!isRecord(a) || !isRecord(a.visits)) return false;
    if (![a.sum, a.doubt, a.underWay].every(isCoins)) return false;
    if (a.stray !== undefined && typeof a.stray !== 'boolean') return false;
    if (a.prices !== undefined && !(Array.isArray(a.prices) && a.prices.every(p => typeof p === 'string')))
        return false;
    return Object.values(a.visits).every(v => isRecord(v) && isCoins(v.coins) && isCoins(v.at));
}

/** Throws for a file that is there and cannot be read. */
function readFile(path: string): LedgerFile {
    if (!existsSync(path)) return {};
    const file: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isRecord(file)) throw new Error('not a ledger');
    return file;
}
/** The account on `server`. Throws where it is there and cannot be read. */
function accountIn(file: LedgerFile, server: string): Account {
    const a = file[server];
    if (a === undefined) return newAccount();
    if (!isAccount(a)) throw new Error(`not an account: ${server}`);
    return a;
}

function writeFile(path: string, file: LedgerFile): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(file)}\n`);
    renameSync(`${path}.tmp`, path);
}

/**
 * Goes on with what earlier processes counted. From a ledger that cannot be read on, nothing may be saved. `noStatus`: the
 * account need not be an Iron Man.
 */
export function openShopLedger(o: {
    path: string;
    server: string;
    noStatus?: boolean;
    warn(line: string): void;
}): void {
    disk = o;
    exempt = !!o.noStatus;
    known = answered = strayLanding = none = filed = unanswered = false;
    stopped = null;
    try {
        const file = readFile(o.path);
        const kept = accountIn(file, o.server);
        filed = o.server in file;
        account = { ...kept, doubt: kept.doubt + kept.underWay, underWay: 0 };
        counted = settled = 0;
        doubted = account.doubt;
        strayLanding = account.doubt > 0 || !!kept.stray;
    } catch (e) {
        account = { ...newAccount(), sum: IN_ALL };
        filed = true;
        o.warn(
            `${o.path} cannot be read (${errMessage(e)}): nothing is bought from an overfull shelf while it is there`,
        );
    }
}

/**
 * Forgets what was counted on `server`: the save was replaced, and the server's sum is in it. A file that cannot be read
 * stays: it may hold what was counted on another.
 */
export function dropShopLedger(path: string, server: string, warn: (line: string) => void): void {
    try {
        const file = readFile(path);
        if (!(server in file)) return;
        delete file[server];
        writeFile(path, file);
    } catch (e) {
        warn(`${path} not cleared: ${errMessage(e)}`);
    }
}

/** For tests: nothing counted, nothing on disk, the server not asked. */
export function resetShopLedger(): void {
    account = newAccount();
    counted = doubted = settled = 0;
    known = answered = strayLanding = exempt = none = filed = unanswered = false;
    stopped = null;
    disk = null;
}

const visitKey = (title: string, id: number): string => `${title}|${id}`;
/** A visit dated after now (the clock was set back) still counts. */
const goesOn = (v: Visit): boolean => Date.now() - v.at < VISIT_MS;

/** Whether the server says the account is no Iron Man: then it buys as one with nothing counted would, and never stops. */
export function hasNoStatus(so: boolean): void {
    none = so;
}

/** The coins that may still be saved in all. */
export const leftInAll = (): number => (noStatus() ? IN_ALL : Math.max(0, IN_ALL - account.sum - account.doubt));
/** What may have been saved and is not known to be: in doubt, or under way. */
export const heldBack = (): number => (noStatus() ? 0 : account.doubt + account.underWay);
/** Without a ledger open nothing is at stake (a replay). */
const lifeKnown = (): boolean => answered || !!account.seen || !disk;
/** The coins between the account and the end of its status, all that is in doubt or under way taken for saved. */
export const leftInLife = (): number =>
    noStatus() ? LIFE : Math.max(0, (lifeKnown() ? LIFE : filed ? LIFE_UNSEEN : 0) - account.sum - heldBack());
/** Whether that is a fact: this process has the server's answer, and nothing is in doubt or under way. */
export const lifeSettled = (): boolean => noStatus() || ((answered || !disk) && heldBack() === 0);
/** Whether one of an item that by itself could save `most`, more than a life allows, may go out: only one at a time. */
export const dearMayGo = (most: number): boolean => noStatus() || (leftInLife() > 0 && heldBack() < most);
/** The coins a send may save, should a player fill the shelf up before it lands. */
export function mayRisk(): number {
    if (!lifeKnown()) return leftInLife();
    const floor = Math.min(ALWAYS_AT_RISK, leftInLife() / PART_AT_RISK);
    return answered || noStatus() || !disk ? Math.max(leftInAll(), floor) : floor;
}
/** Whether only the server can say more: no answer yet, or something in doubt. */
export const answerWanted = (): boolean => !exempt && (account.doubt > 0 || (!!disk && !answered));

/** Something that could save `most` coins could not be bought, `why`, the sum being settled. A route stops for it. */
export function stopBuying(why: string, most: number): void {
    stopped = { why, most };
}
/** Something could not be bought as the sum is not settled: the server may answer the next try. */
export function buyingUnanswered(): void {
    unanswered = true;
}
/** Another leg starts: what kept an earlier one from buying is over. */
export function forgetStops(): void {
    stopped = null;
    unanswered = false;
}
export function buyingStopped(): string | null {
    if (stopped && leftInLife() >= stopped.most) stopped = null;
    return stopped?.why ?? null;
}
/** Whether the last purchase wanted went unmade for want of the server's answer. */
export const answerMissed = (): boolean => unanswered && !noStatus();

/** Writes the account. Of what the file has, by another process, the larger count holds. */
function keep(): void {
    if (!disk) return;
    const file = readFile(disk.path);
    const there = accountIn(file, disk.server);
    account = { ...account, sum: Math.max(account.sum, there.sum) };
    writeFile(disk.path, { ...file, [disk.server]: account });
}
/** The same where nothing waits for it. */
function keepOrWarn(): boolean {
    try {
        keep();
        return true;
    } catch (e) {
        disk?.warn(`what was saved in shops is not kept on disk: ${errMessage(e)}`);
        return false;
    }
}

/** The coins that may still be saved on `id` in this visit to the shop `title`. */
export function mayStillSave(title: string, id: number): number {
    const visit = account.visits[visitKey(title, id)];
    const saved = visit && goesOn(visit) ? visit.coins : 0;
    return Math.max(0, Math.min((known ? PER_VISIT : PER_VISIT_UNREAD) - saved, leftInAll()));
}

/** Counts `coins` before the packet that saves them is sent. Throws when that cannot be kept: it must not go out then. */
export function countSaved(title: string, id: number, coins: number): void {
    let there = 0;
    let unread: unknown = null;
    try {
        if (disk) there = accountIn(readFile(disk.path), disk.server).sum;
    } catch (e) {
        unread = e;
    }
    // here first: it holds for this process whatever becomes of the file
    const key = visitKey(title, id);
    const visits = Object.fromEntries(Object.entries(account.visits).filter(([, v]) => goesOn(v)));
    visits[key] = { coins: (visits[key]?.coins ?? 0) + coins, at: Date.now() };
    counted += coins;
    account = { ...account, sum: Math.max(account.sum, there) + coins, visits };
    if (unread) throw unread;
    keep();
}

/**
 * What the purchases under way may save at worst, besides what is counted of them: set before one goes out. `any`: whether
 * there are some, which the next process has to know even where they can save no more.
 */
export function purchasesUnderWay(coins: number, any = coins > 0): void {
    if (coins > 0) unanswered = false;
    const stray = any || strayLanding;
    if (coins === account.underWay && stray === !!account.stray) return;
    account = { ...account, underWay: coins, stray };
    keepOrWarn();
}
/** Nothing waits any longer for `coins` of what is under way: in doubt. `stray`: it may still land, until `strayLanded`. */
export function giveUpWaiting(coins: number, stray: boolean): void {
    if (stray) strayLanding = true;
    if (coins > 0) countDoubt(coins);
}

/** Counts `coins` that a purchase saved over what was counted before it went out. */
export function countLanded(title: string, id: number, coins: number): void {
    try {
        countSaved(title, id, coins);
    } catch (e) {
        disk?.warn(`what was saved in shops is not kept on disk: ${errMessage(e)}`);
    }
}

/** Holds back `coins` that may have been saved, until the server says. */
export function countDoubt(coins: number): void {
    doubted += coins;
    account = { ...account, doubt: account.doubt + coins };
    keepOrWarn();
}

/** The prices asked for and not said yet, by an earlier process too: oldest first. */
export const pricesAsked = (): string[] => account.prices ?? [];
/** Keeps them, before one is asked for. False: not on disk, and the next process would take its answer for its own. */
export function keepPrices(prices: string[]): boolean {
    if (prices.join('|') === pricesAsked().join('|')) return true;
    const before = account.prices;
    account = { ...account, prices };
    if (keepOrWarn()) return true;
    account = { ...account, prices: before };
    return false;
}

/** Whether packets that nothing waits for may still land: an earlier process's, or sent before a new login. */
export const strayMayLand = (): boolean => strayLanding;
/** They have by now, or never will: the server has dealt with something sent after them (lib/shop-audit.ts). */
export function strayLanded(): void {
    strayLanding = false;
}

/** What has been counted so far. */
export const savedSoFar = (): number => account.sum;

/** What had been counted here as the server was asked for its sum, for `serverSum`. */
export interface Asked {
    counted: number;
    doubted: number;
}
export const asked = (): Asked => ({ counted, doubted: strayLanding ? settled : doubted });

/**
 * The server's sum as it answered, or null for no answer. `before`: `asked` when it was asked, with no purchase under way.
 * What was counted since may not be in the answer and is added to it; what was in doubt then is settled by it. An answer
 * below the count here does not lower it.
 */
export function serverSum(coins: number | null, before = asked()): void {
    known = coins !== null;
    if (coins === null) return;
    answered = true;
    const { sum, doubt, seen } = account;
    const cleared = Math.max(0, before.doubted - settled);
    settled += cleared;
    account = {
        ...account,
        seen: true,
        sum: Math.max(sum, coins + counted - before.counted),
        doubt: Math.max(0, doubt - cleared),
    };
    if (!seen || account.sum > sum || cleared > 0) keepOrWarn();
}
