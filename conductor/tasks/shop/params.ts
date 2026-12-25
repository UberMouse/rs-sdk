// What a visit to a shop is asked to do.
import { z } from 'zod/v4';
import { PATIENCE_TICKS } from '../../lib/shops';
import { patternParam } from '../../lib/spot';
import { MAX_PATIENCE_TICKS } from './limits';

/**
 * The most units one send of a price-limited buy (`minCount` with `maxUnitPrice`) asks for, so the price
 * is looked at again after at most this many: one Buy-10 packet. Its first send asks for one unit, which
 * shows what the shop charges now before more is committed.
 */
export const PRICE_CHUNK = 10;

export const Params = z.object({
    npc: z
        .string()
        .min(1)
        .describe(
            'The shopkeeper to trade with, by exact name (whole name, case-insensitive, not a regex): "Shop keeper", "Bob".',
        ),
    trade: patternParam(
        'The option that opens the shop, for a keeper of two: `^Trade-Builders-Store$`. Default the first Trade option.',
    ).optional(),
    at: z
        .object({
            x: z.number().describe('World tile x (east-west) of the shop.'),
            z: z.number().describe('World tile z (north-south) of the shop.'),
            level: z
                .number()
                .int()
                .min(0)
                .max(3)
                .optional()
                .describe('Floor of the shop, 0 the ground. Without it the walk keeps to the floor the bot is on.'),
        })
        .optional()
        .describe("Walk here first (the shop's world tile coordinates). Omit when already standing in the shop."),
    sell: z
        .array(
            // A key it does not know is refused, not dropped: a limit on the price that nothing reads would sell at any price.
            z.strictObject({
                item: z
                    .string()
                    .min(1)
                    .describe('The inventory item to sell, by its exact name (whole name, case-insensitive).'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('How many to sell; omit to sell all of that item.'),
            }),
        )
        .default([])
        .describe('Inventory items to sell.'),
    buy: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The shop item to buy, by its exact name (whole name, case-insensitive).'),
                ids: z
                    .array(z.number().int())
                    .min(1)
                    .optional()
                    .describe(
                        'Buy only the item of that name with one of these obj ids, for a name several items share (Betty sells two "Wizards hat").',
                    ),
                count: z
                    .number()
                    .int()
                    .positive()
                    .describe(
                        'How many to buy. The task fails if the shop stocks fewer, the coins run short or the inventory fills (unless `minCount` arrived); the reason says how many arrived.',
                    ),
                minCount: z
                    .number()
                    .int()
                    .nonnegative()
                    .optional()
                    .describe(
                        `Enough to go on with: a purchase that stops short of \`count\` with at least this many arrived counts as made (0: take what there is, even nothing). With \`maxUnitPrice\` it buys ${PRICE_CHUNK} or fewer at a time and stops at that price. At most \`count\`; omit to need all of \`count\`.`,
                    ),
                maxUnitPrice: z
                    .number()
                    .int()
                    .nonnegative()
                    .optional()
                    .describe(
                        `Fails the run if the shop's opening quote is higher or the item is not stocked. With \`minCount\` it is also a stop: no more is bought once the quote, or what the last lot really cost per unit, is higher (the price may pass it within one lot of ${PRICE_CHUNK}). Without \`minCount\` only the opening quote is checked.`,
                    ),
                patience: z
                    .number()
                    .int()
                    .min(0)
                    .max(MAX_PATIENCE_TICKS)
                    .optional()
                    .describe(
                        'Wait no longer than this for the line, whatever `patience` says for all: another shop is near.',
                    ),
            }),
        )
        .default([])
        .describe('Shop items to buy.'),
    keepCoins: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe(
            'Coins that stay in the inventory: no unit is bought that would go below them, at what the shelf really charges as it empties. The run fails if that stops a purchase short of what it is for.',
        ),
    patience: z
        .number()
        .int()
        .min(0)
        .max(MAX_PATIENCE_TICKS)
        .default(PATIENCE_TICKS)
        .describe(
            'Ticks to wait at the open shop, once everything else is bought, for a sold-out line that is short of `minCount` (else of `count`): bought as it comes back. No tick is waited for one that would take longer than this with nobody else buying. 0: never.',
        ),
});

export type ShopParams = z.infer<typeof Params>;
