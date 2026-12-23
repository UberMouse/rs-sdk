// What an Iron Man account has saved at overfull shelves: past 1,000 coins in its life the server ends its status, for good.
// The server's own sum (`/api/ironman`) is read between legs only, so what a purchase saves is counted here before its
// packet goes out, and kept on disk, conductor/runs/<bot>/shop-advantage.json, by server: a client that restarts in the
// middle of a leg goes on with it. The count here is never lowered. It may be too high (a packet that never landed); it is
// too low only by what others sold to the shelf between the state a purchase was judged on and its landing.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

/** What may be saved on one item in one visit to a shop, while the server's sum is known and while it is not. */
const PER_VISIT = 25;
const PER_VISIT_UNREAD = 5;
/** What may be saved in all: half of what a life allows. */
const IN_ALL = 500;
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
}
/** By bot.env's SERVER: a worker moved to another stack is another account. */
type LedgerFile = Record<string, Account>;

const none = (): Account => ({ sum: 0, visits: {} });
let account = none();
/** The last request for the server's sum was answered. */
let known = false;
let disk: { path: string; server: string } | null = null;

export const shopLedgerPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'shop-advantage.json');

const isCoins = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isAccount = (a: Partial<Account> | null | undefined): a is Account =>
    !!a &&
    isCoins(a.sum) &&
    !!a.visits &&
    typeof a.visits === 'object' &&
    Object.values(a.visits).every(v => isCoins(v?.coins) && isCoins(v?.at));

/** Throws for a file that is there and cannot be read. */
function readFile(path: string): LedgerFile {
    if (!existsSync(path)) return {};
    const file = JSON.parse(readFileSync(path, 'utf8')) as LedgerFile | null;
    if (!file || typeof file !== 'object' || !Object.values(file).every(isAccount)) throw new Error('not a ledger');
    return file;
}

function writeFile(path: string, file: LedgerFile): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(file)}\n`);
    renameSync(`${path}.tmp`, path);
}

/** Goes on with what earlier processes counted. From a ledger that cannot be read on, nothing may be saved. */
export function openShopLedger(o: { path: string; server: string; warn(line: string): void }): void {
    disk = { path: o.path, server: o.server };
    known = false;
    try {
        account = readFile(o.path)[o.server] ?? none();
    } catch (e) {
        account = { sum: IN_ALL, visits: {} };
        o.warn(
            `${o.path} cannot be read (${errMessage(e)}): nothing is bought from an overfull shelf while it is there`,
        );
    }
}

/** Forgets what was counted on `server`: the save was replaced, and the server's sum is in it. */
export function dropShopLedger(path: string, server: string): void {
    if (!existsSync(path)) return;
    let file: LedgerFile = {};
    try {
        file = readFile(path);
    } catch {
        // unreadable: written afresh
    }
    delete file[server];
    writeFile(path, file);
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
export const leftInAll = (): number => Math.max(0, IN_ALL - account.sum);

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
    account = { sum: account.sum + coins, visits };
    if (disk) writeFile(disk.path, { ...readFile(disk.path), [disk.server]: account });
}

/** What has been counted so far: taken when the server is asked for its sum, for `serverSum`. */
export const savedSoFar = (): number => account.sum;

/**
 * The server's sum as it answered, or null for no answer. `before`: `savedSoFar` when it was asked. What was counted since
 * may not be in the answer and is added to it. An answer below the count here changes nothing.
 */
export function serverSum(coins: number | null, before = account.sum): void {
    known = coins !== null;
    if (coins !== null) account = { ...account, sum: Math.max(account.sum, coins + account.sum - before) };
}
