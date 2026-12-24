// Waiting for a shelf that others have filled up to fall back to its normal stock before buying from it.
import type { BotWorldState } from '../../../sdk/types';
import type { Op } from '../../core/op';
import { log, wait } from '../../core/op';
import { buyRefusal, surplusTicks } from '../../lib/shop-stock';
import type { ActionContext } from '../context';
import { resolveShopItem, type Order } from './order';

/** The longest a purchase waits for a shelf to lose what players sold to it. */
export const SURPLUS_WAIT_TICKS = 300;

/** The state may show a unit gone a tick or two after it went. */
const SURPLUS_SEEN_TICKS = 2;

/** After a wait begins, none begins again at the same shelf for this long: while others sell on it would never end. */
const SURPLUS_AGAIN_TICKS = 1000;

/** The waits begun, by shop and item. Kept across runs: a plan tries a refused purchase again in a new one. */
const surplusWaits = new Map<string, { began: number; until: number }>();

/** For tests: no shelf has been waited for. */
export const forgetSurplusWaits = (): void => surplusWaits.clear();

/**
 * Waits for the overstocked shelves of `orders` whose surplus is gone within SURPLUS_WAIT_TICKS; no tick passes when
 * there is none. A purchase cut off in the wait (low HP, an attack) goes on with what is left of it.
 */
export function* waitOutSurplus(ctx: ActionContext, orders: readonly Order[]): Op<void> {
    const s = ctx.state();
    if (!s.shop.isOpen) return;
    const waiting: { id: number; amount: number }[] = [];
    let until = s.tick;
    for (const { target, amount } of orders) {
        const line = resolveShopItem(target, s.shop.shopItems);
        const need = line && surplusTicks(s.shop, line, amount, SURPLUS_WAIT_TICKS);
        if (!line || need === null) continue;
        const key = `${s.shop.title}|${line.id}`;
        let w = surplusWaits.get(key);
        // one that began at a later tick was another client's
        if (!w || s.tick < w.began || s.tick - w.began >= SURPLUS_AGAIN_TICKS) {
            w = { began: s.tick, until: s.tick + need + SURPLUS_SEEN_TICKS };
            surplusWaits.set(key, w);
        }
        if (s.tick >= w.until) continue;
        yield* log(`${line.name}: ${line.count} on the shelf, waiting up to ${w.until - s.tick} ticks for it to fall`);
        waiting.push({ id: line.id, amount });
        until = Math.max(until, w.until);
    }
    if (!waiting.length) return;
    const fallen = (st: BotWorldState) =>
        waiting.every(({ id, amount }) => {
            const line = st.shop.shopItems.find(i => i.id === id);
            return !line || !buyRefusal(st.shop, line, amount);
        });
    yield* wait('the shelf to fall', st => !st.shop.isOpen || fallen(st), until - s.tick);
}
