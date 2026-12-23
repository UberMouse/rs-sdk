// The account's Iron Man status as the server has it (`/api/ironman`): it is lost silently and for good, so a route asks
// at its start and after each leg. Best effort: a server that gives no answer costs a log line, never the route.
import { type Asked, asked, buyingStopped, serverSum } from './shop-ledger';
import { errMessage } from './util';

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
}

const TIMEOUT_MS = 5_000;
/** What lib/shop-ledger.ts takes the server to allow. */
const SHOP_LIMIT = 1_000;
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
    };
}

/** RouteDeps.ironman: what a route asks of it. */
export interface IronmanWatch {
    /** Sends for the status and returns at once; nothing while an answer is still due. */
    ask(): void;
    /** Why the route has to stop, or null. Waits for an answer still due, at most `waitMs`. */
    lost(waitMs?: number): Promise<string | null>;
    /** Why the route has to stop with the status kept, or null: a purchase could have cost it (lib/shop-ledger.ts). */
    atRisk(): string | null;
}

export function ironmanWatch(d: {
    read(): Promise<IronmanStatus>;
    /** One line, for the log. */
    warn(line: string): void;
}): IronmanWatch {
    let due: Promise<void> | null = null;
    let lost: string | null = null;
    /** An account that never had the status has none to lose. */
    let none = false;
    const seen = { pvpXp: 0, shopAdvantageGp: 0 };
    const judge = (s: IronmanStatus, before: Asked) => {
        if (!s.ironman && s.reason === 'legacy') {
            none = true;
            d.warn('the account is older than the Iron Man status and has none: not checked');
        } else if (!s.ironman) lost = `the account is no Iron Man any more: ${s.reason}`;
        if (s.pvpXp > seen.pvpXp) d.warn(`Iron Man: ${s.pvpXp} of ${s.pvpXpLimit} XP from fighting players`);
        const saved = s.shopAdvantageGp ?? 0;
        if (saved > seen.shopAdvantageGp)
            d.warn(`Iron Man: ${saved} of ${s.shopAdvantageGpLimit} coins saved at overstocked shops`);
        serverSum(s.shopAdvantageGp, before);
        seen.pvpXp = s.pvpXp;
        seen.shopAdvantageGp = saved;
    };
    return {
        ask() {
            if (due || lost || none) return;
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
        atRisk: () => (none ? null : buyingStopped()),
    };
}
