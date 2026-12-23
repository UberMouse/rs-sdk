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
/** What may be saved in all: half of what a life allows. */
const IN_ALL = 500;
/**
 * What a send may put at risk with nothing left of IN_ALL, or every later order would go unit by unit: that limit is half
 * the server's.
 */
const ALWAYS_AT_RISK = 100;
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
    /** What the packets under way may save at worst (`mayRisk`): in doubt for the next process, should this one end first. */
    underWay: number;
}
/** By bot.env's SERVER: a worker moved to another stack is another account. Each is checked when it is used. */
type LedgerFile = Record<string, unknown>;

const none = (): Account => ({ sum: 0, visits: {}, doubt: 0, underWay: 0 });
let account = none();
/** The last request for the server's sum was answered. */
let known = false;
let disk: { path: string; server: string; warn(line: string): void } | null = null;

export const shopLedgerPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'shop-advantage.json');

const isCoins = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function isAccount(a: unknown): a is Account {
    if (!isRecord(a) || !isRecord(a.visits)) return false;
    if (![a.sum, a.doubt, a.underWay].every(isCoins)) return false;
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
    if (a === undefined) return none();
    if (!isAccount(a)) throw new Error(`not an account: ${server}`);
    return a;
}

function writeFile(path: string, file: LedgerFile): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(file)}\n`);
    renameSync(`${path}.tmp`, path);
}

/** Goes on with what earlier processes counted. From a ledger that cannot be read on, nothing may be saved. */
export function openShopLedger(o: { path: string; server: string; warn(line: string): void }): void {
    disk = o;
    known = false;
    try {
        const kept = accountIn(readFile(o.path), o.server);
        account = { ...kept, doubt: kept.doubt + kept.underWay, underWay: 0 };
    } catch (e) {
        account = { ...none(), sum: IN_ALL };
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
    account = none();
    known = false;
    disk = null;
}

const visitKey = (title: string, id: number): string => `${title}|${id}`;
/** A visit dated after now (the clock was set back) still counts. */
const goesOn = (v: Visit): boolean => Date.now() - v.at < VISIT_MS;

/** The coins that may still be saved in all. */
export const leftInAll = (): number => Math.max(0, IN_ALL - account.sum - account.doubt);
/** The coins a send may save at worst, should the shelf be filled up before it lands. */
export const mayRisk = (): number => Math.max(leftInAll(), ALWAYS_AT_RISK);

/** Writes the account. Of what the file has, by another process, the larger count holds. */
function keep(): void {
    if (!disk) return;
    const file = readFile(disk.path);
    const there = accountIn(file, disk.server);
    account = { ...account, sum: Math.max(account.sum, there.sum) };
    writeFile(disk.path, { ...file, [disk.server]: account });
}
/** The same where nothing waits for it. */
function keepOrWarn(): void {
    try {
        keep();
    } catch (e) {
        disk?.warn(`what was saved in shops is not kept on disk: ${errMessage(e)}`);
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
    const key = visitKey(title, id);
    const visits = Object.fromEntries(Object.entries(account.visits).filter(([, v]) => goesOn(v)));
    visits[key] = { coins: (visits[key]?.coins ?? 0) + coins, at: Date.now() };
    const there = disk ? accountIn(readFile(disk.path), disk.server).sum : 0;
    account = { ...account, sum: Math.max(account.sum, there) + coins, visits };
    keep();
}

/** Purchases are about to go out, or (`false`) none is under way any more. */
export function purchasesUnderWay(on: boolean): void {
    account = { ...account, underWay: on ? mayRisk() : 0 };
    keepOrWarn();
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
    account = { ...account, doubt: account.doubt + coins };
    keepOrWarn();
}

/** What has been counted so far. */
export const savedSoFar = (): number => account.sum;

/** The count as the server is asked for its sum, for `serverSum`. */
export interface Asked {
    sum: number;
    doubt: number;
}
export const asked = (): Asked => ({ sum: account.sum, doubt: account.doubt });

/**
 * The server's sum as it answered, or null for no answer. `before`: `asked` when it was asked, with no purchase under way.
 * What was counted since may not be in the answer and is added to it; what was in doubt then is settled by it. An answer
 * below the count here does not lower it.
 */
export function serverSum(coins: number | null, before = asked()): void {
    known = coins !== null;
    if (coins === null) return;
    const { sum, doubt } = account;
    account = {
        ...account,
        sum: Math.max(sum, coins + sum - before.sum),
        doubt: Math.max(0, doubt - before.doubt),
    };
    if (account.sum > sum || doubt > 0) keepOrWarn();
}
