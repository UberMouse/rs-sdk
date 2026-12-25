// What a visit to a bank is asked to do, and the operations that come of it, in order.
import { z } from 'zod/v4';
import { AreaSchema } from '../../lib/area';
import { CastRuleSchema } from '../../lib/cast-rule';
import { type Fill, type Intent, IntentSchema, isIntent } from '../../lib/intents';
import { patternParam } from '../../lib/spot';

/** As far as `walkOut` may be: one client walk, which opens no doors. */
export const WALK_OUT_MAX_TILES = 40;

export const Params = z.object({
    area: AreaSchema.optional().describe(
        'Where to bank: the bot walks here first. Omit it to walk to the bank the fewest run ticks away by the world index (lib/banks.ts: any bank site the bot can reach, through the doors its levels open and the Al Kharid toll if it carries 10 coins; quest-gated banks are never picked, as the bot state shows no quests), or not at all with a bank booth, bank chest or banker already in view. Draynor is never picked (dark wizards): pass it as an explicit area.',
    ),
    deposit: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The inventory item to deposit, by its exact name (whole name, case-insensitive).'),
                count: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('How many to deposit; omit to deposit all of that item.'),
            }),
        )
        .default([])
        .describe('Inventory items to deposit.'),
    depositAllExcept: z
        .array(z.union([z.string().min(1), IntentSchema]))
        .optional()
        .describe(
            'Names to keep, or an intent (`{ best: "axe" }`: the best one held stays, a worse one in the pack is banked): deposits every inventory item whose exact name (whole name, case-insensitive) is not listed, so tools stay. Worn gear is untouched.',
        ),
    toEat: z
        .boolean()
        .default(false)
        .describe(
            'What it withdraws is eaten beside the bank by the run after it: at the counter the low-HP guard does not eat from the first piece on, shutting the bank on the rest, while nothing hits the bot. Only withdrawals by name go with it.',
        ),
    toRead: z
        .boolean()
        .default(false)
        .describe(
            'The bank is opened to see what it holds: at low HP with no food the trip goes on, as it does for a withdrawal. For a bank in view: nothing flees on the way to a far one.',
        ),
    withdraw: z
        .array(
            z.union([
                IntentSchema.describe(
                    'One of the best the bank holds, when better than what is held or worn; a worse one in the pack is banked for it. None better, or no room: skipped.',
                ),
                z.object({
                    fill: IntentSchema.describe('What to take of, best first.'),
                    count: z.number().int().positive().describe('How many to hold in all, of every kind that serves.'),
                    leave: z
                        .array(
                            z.object({
                                item: z.string().min(1).describe('The exact name.'),
                                count: z.number().int().positive().describe('How many stay in the bank.'),
                            }),
                        )
                        .default([])
                        .describe('What stays banked for something later.'),
                }),
                z.object({
                    item: z
                        .string()
                        .min(1)
                        .describe('The bank item to withdraw, by its exact name (whole name, case-insensitive).'),
                    count: z
                        .number()
                        .int()
                        .positive()
                        .describe('How many to withdraw. Fails when the bank holds fewer, unless `upTo`.'),
                    ids: z
                        .array(z.number().int())
                        .min(1)
                        .optional()
                        .describe(
                            'Take only the items of that name with one of these obj ids, for names several items share (every unfinished potion is "Unfinished potion").',
                        ),
                    upTo: z
                        .boolean()
                        .default(false)
                        .describe(
                            'Take the lesser of `count`, what the open bank lists (a same-trip deposit of the item counts) and what the inventory can take (its free slots; a stackable item per the obj configs needs one free slot, or none if a stack is held). An item the bank holds none of, or that has no room, is skipped, not a failure; a short or skipped entry is named in the done reason.',
                        ),
                    leave: z
                        .number()
                        .int()
                        .positive()
                        .optional()
                        .describe('How many stay in the bank, by what it lists when open. Only with `upTo`.'),
                    fillTo: z
                        .object({
                            items: z
                                .array(z.string().min(1))
                                .min(1)
                                .describe('The kinds that make up the shared total.'),
                            count: z.number().int().positive().describe('The total to hold of them.'),
                        })
                        .optional()
                        .describe(
                            "Only the shortfall: take no more than `count` minus what the inventory holds of `items` (exact names, whole name, case-insensitive; this entry's item included), so entries for several kinds of one thing (fish) share one total, in order. Only with `upTo`; a full total skips the entry.",
                        ),
                }),
            ]),
        )
        .default([])
        .describe('Bank items to withdraw.'),
    asNotes: z
        .boolean()
        .default(false)
        .describe(
            'Take every `withdraw` entry as bank notes, one slot however many; what has no note (runes, coins) comes as itself. Not for `kit`, nor for an entry `wear` puts on.',
        ),
    kit: z
        .array(
            z.object({
                item: z
                    .union([patternParam('An item to end up holding, pack plus worn gear, by its name.'), IntentSchema])
                    .describe(
                        'An item to end up holding, pack plus worn gear: by its name, or the best an intent means.',
                    ),
                count: z.number().int().positive().default(1).describe('How many of it to hold.'),
                least: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe('Take what there is of `count`, and fail only below this many held then.'),
                optional: z
                    .boolean()
                    .default(false)
                    .describe('Skip the entry, with a log line, when the bank holds no item of that name at all.'),
            }),
        )
        .default([])
        .describe(
            "Items to hold when done (a plan's tools): each one the bot holds fewer of is withdrawn from the bank, the banked item of that name with most in stock, as many as it lacks; of an intent the best one, when better than what is held, or with a `count` as many as it lacks, best first. When the pack has no room, deposits one other item at a time (never one that matches a kit or `keep` entry) until it has. Fails when the bank holds too few of a non-optional entry, or fewer than needed of an optional one it has some of. Runs last, after the deposits and withdrawals.",
        ),
    keep: z
        .array(patternParam('A pack item `kit` must not deposit to make room.'))
        .default([])
        .describe('Pack items `kit` may not deposit to make room, besides the kit items themselves.'),
    walkOut: z
        .object({
            x: z.number().int().describe('Tile x of the walk click.'),
            z: z.number().int().describe('Tile z of the walk click.'),
        })
        .optional()
        .describe(
            `A tile on the way of what comes next: its walk click goes out behind the last bank click, in the same tick, and shuts the bank. The task does not wait to arrive. At most ${WALK_OUT_MAX_TILES} tiles (one client walk, which opens no doors) from \`area\`, else refused; without \`area\`, from the bot, else not sent. Not sent either when the last operation is \`kit\` or the last ones have nothing to move; what comes next then walks as usual.`,
        ),
    wear: z
        .array(z.string().min(1))
        .default([])
        .describe(
            'Items to have on when done, by exact name (whole name, case-insensitive): ones already held are equipped behind the last bank click, ones this trip withdraws right after they arrive. One already worn by that name is left alone; a name neither worn, held nor matched by `withdraw` or `kit` is refused. A held one that `depositAllExcept` does not keep is banked, not worn.',
        ),
    spells: CastRuleSchema.default(false).describe(
        'Let the walk to the bank cast a spellbook teleport (Lumbridge, Varrock, ...) when it saves a long walk. The walk spends the runes held, including the reserve a plan keeps: set it when the caller owns the rune supply.',
    ),
});

export type BankParams = z.infer<typeof Params>;

export type Operation =
    | { kind: 'deposit'; item: string; count?: number }
    | { kind: 'depositAllExcept'; keep: (string | Intent)[] }
    | { kind: 'best'; intent: Intent }
    | ({ kind: 'fill' } & Fill)
    | {
          kind: 'withdraw';
          item: string;
          count: number;
          ids?: number[];
          upTo: boolean;
          leave?: number;
          fillTo?: { items: string[]; count: number };
      }
    | {
          kind: 'kit';
          kit: { item: string | Intent; count: number; least?: number; optional: boolean }[];
          keep: string[];
      };

/** Deposits first, then withdrawals, so freed slots can be refilled in one trip. */
export const operationsOf = (params: BankParams): Operation[] => [
    ...params.deposit.map(d => ({ kind: 'deposit' as const, ...d })),
    ...(params.depositAllExcept ? [{ kind: 'depositAllExcept' as const, keep: params.depositAllExcept }] : []),
    ...params.withdraw.map(w =>
        isIntent(w)
            ? { kind: 'best' as const, intent: w }
            : 'fill' in w
              ? { kind: 'fill' as const, ...w }
              : { kind: 'withdraw' as const, ...w },
    ),
    ...(params.kit.length ? [{ kind: 'kit' as const, kit: params.kit, keep: params.keep }] : []),
];
