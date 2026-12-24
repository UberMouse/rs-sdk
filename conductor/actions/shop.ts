// Ported from sdk/actions.ts openShop, closeShop, buyFromShop, sellToShop @ 4c2069cc0
// The shop ops, by subject in shop/: the counter (counter.ts), buying (buy.ts, and surplus.ts for a shelf worth waiting
// for) and selling (sell.ts).
export {
    CLOSE_SHOP_WAIT_TICKS,
    OPEN_SHOP_WAIT_TICKS,
    closeShop,
    openShop,
    pickShopkeeper,
    robbedText,
    withShop,
} from './shop/counter';
export { SHOP_DEADLINE_TICKS, SHOP_PACKET_WAIT_TICKS } from './shop/order';
export { SELL_ALL_PACKET_WAIT_TICKS, sell } from './shop/sell';
export { SURPLUS_WAIT_TICKS, forgetSurplusWaits } from './shop/surplus';
export { SHOP_ATTEMPTS, buy, buyAll, buyPackets, dumpAdvantage, type BuyResult, type Buying } from './shop/buy';
