// The account's Iron Man status as the server has it (`/api/ironman`): it is lost silently and for good, so a route asks
// at its start and after each leg. Best effort: a server that gives no answer costs a log line, never the route.
import { answerMissed, type Asked, asked, buyingStopped, forgetStops, hasNoStatus, serverSum } from './shop-ledger';
import { errMessage } from './util';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export interface IronmanStatus {
    ironman: boolean;
    /** Why it was lost (`ground_pickup`, `shop_unstocked`, ...); `legacy` for an account older than the status. */
    reason: string;
    /** Experience from fighting players, and coins saved at overstocked shops: each ends the status past its limit. */
    pvpXp: number;
    pvpXpLimit: number;
    /** Null: not said, or its limit is not the one lib/shop-ledger.ts goes by. */
    shopAdvantageGp: number | null;
    shopAdvantageGpLimit: number;
    /**
     * Who answered. The database knows an account as it was last saved, and calls one it has no record of (a new one,
     * another profile's) no Iron Man: only the live world's word counts.
     */
    source: 'live' | 'database';
}

const TIMEOUT_MS = 5_000;
/** What lib/shop-ledger.ts takes the server to allow. */
const SHOP_LIMIT = 1_000;
/** How often, and how far apart, a route's start asks a server that knows the account from its database only. */
const SOURCE_TRIES = 5;
const SOURCE_WAIT_MS = 1_000;
/** How long a leg's start waits for an answer still on its way: under two ticks, and then it is acted on a leg later. */
export const STATUS_WAIT_MS = 600;

/** Asks the server; throws when there is no answer to use. The bot's name is all the request says. */
export async function readIronmanStatus(
    webOrigin: string,
    bot: string,
    fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<IronmanStatus> {
    const res = await fetcher(`${webOrigin}/api/ironman?player=${encodeURIComponent(bot)}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const s = (await res.json()) as Partial<IronmanStatus> | null;
    if (typeof s?.ironman !== 'boolean') throw new Error('not a status');
    const limit = s.shopAdvantageGpLimit ?? 0;
    return {
        ironman: s.ironman,
        reason: s.reason ?? 'unknown',
        pvpXp: s.pvpXp ?? 0,
        pvpXpLimit: s.pvpXpLimit ?? 0,
        shopAdvantageGp: Number.isFinite(s.shopAdvantageGp) && limit >= SHOP_LIMIT ? s.shopAdvantageGp! : null,
        shopAdvantageGpLimit: limit,
        source: s.source === 'live' ? 'live' : 'database',
    };
}

/** An answer as lib/shop-ledger.ts takes it: the database's is none. */
export function tellLedger(s: IronmanStatus, before: Asked): void {
    if (s.source !== 'live') return serverSum(null);
    hasNoStatus(!s.ironman);
    serverSum(s.shopAdvantageGp, before);
}

/** RouteDeps.ironman: what a route asks of it. */
export interface IronmanWatch {
    /** Sends for the status and returns at once; nothing while an answer is still due. */
    ask(): void;
    /** Why the route has to stop, or null. Waits for an answer still due, at most `waitMs`. */
    lost(waitMs?: number): Promise<string | null>;
    /** Why the route has to stop with the status kept, or null: a purchase could have cost it (lib/shop-ledger.ts). */
    atRisk(): string | null;
    /** A leg starts: what `atRisk` and `unanswered` say is of this one. */
    legStarts(): void;
    /** Whether the leg could not buy something as the server did not say what earlier purchases saved. */
    unanswered(): boolean;
    /** Why the route must not start, or null: the server answers, but never from the live world. Asks a few times. */
    notLive(): Promise<string | null>;
}

export function ironmanWatch(d: {
    read(): Promise<IronmanStatus>;
    /** One line, for the log. */
    warn(line: string): void;
    sleep?(ms: number): Promise<void>;
}): IronmanWatch {
    let due: Promise<void> | null = null;
    let lost: string | null = null;
    /** Who gave the last answer; null before the first. */
    let source: IronmanStatus['source'] | null = null;
    const fromDatabase = () => source === 'database';
    /** What was last said of an account without the status. */
    let none = false;
    const seen = { pvpXp: 0, shopAdvantageGp: 0 };
    const judge = (s: IronmanStatus, before: Asked) => {
        if (s.source !== source)
            d.warn(
                s.source === 'live'
                    ? `Iron Man status read from the live world: ${s.ironman ? 'an Iron Man' : `none (${s.reason})`}, ${s.shopAdvantageGp ?? 'unknown'} coins saved in shops`
                    : 'Iron Man status: the server answers from its database, which counts as no answer',
            );
        source = s.source;
        tellLedger(s, before);
        if (s.source !== 'live') return;
        if (!s.ironman && s.reason === 'legacy') {
            if (!none) d.warn('the account is older than the Iron Man status and has none: nothing to lose');
            none = true;
            return;
        }
        none = false;
        if (!s.ironman) lost = `the account is no Iron Man any more: ${s.reason}`;
        if (s.pvpXp > seen.pvpXp) d.warn(`Iron Man: ${s.pvpXp} of ${s.pvpXpLimit} XP from fighting players`);
        const saved = s.shopAdvantageGp ?? 0;
        if (saved > seen.shopAdvantageGp)
            d.warn(`Iron Man: ${saved} of ${s.shopAdvantageGpLimit} coins saved at overstocked shops`);
        seen.pvpXp = s.pvpXp;
        seen.shopAdvantageGp = saved;
    };
    return {
        ask() {
            if (due || lost) return;
            const before = asked();
            due = d
                .read()
                .then(s => judge(s, before))
                .catch(e => {
                    serverSum(null);
                    d.warn(`Iron Man status not read: ${errMessage(e)}`);
                })
                .finally(() => (due = null));
        },
        async lost(waitMs = STATUS_WAIT_MS) {
            if (due && !lost) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                await Promise.race([due, new Promise(r => (timer = setTimeout(r, waitMs)))]);
                clearTimeout(timer);
            }
            return lost;
        },
        atRisk: buyingStopped,
        legStarts: forgetStops,
        unanswered: answerMissed,
        async notLive() {
            for (let tries = 1; fromDatabase() && tries < SOURCE_TRIES; tries++) {
                await (d.sleep ?? sleep)(SOURCE_WAIT_MS);
                this.ask();
                await due;
            }
            return fromDatabase()
                ? 'the server knows the account from its database only, not the live world: what purchases save cannot be checked (is it the address of the world the bot plays in?)'
                : null;
        },
    };
}
