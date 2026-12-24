// What a pack slot is worth, in game ticks: whether one more of an item is worth its pickup, and what a full pack gives up
// first. The answers follow from what is known now (pack, bank as last seen open, levels, the route's word on the coins),
// never from where the bot is. An item not named here is not judged (undefined), nor is one that hangs on a bank not yet
// seen: it is then taken and kept as its plan says. Nothing a leg, a quest or a way asks for is ever called junk
// (test/lib/pack-worth.test.ts holds the answers against every item the route's legs name).
import { foodHeal, sureHeal } from './food';
import type { PlanView } from './plan';

/** What taking a pile within two tiles costs (1,790 pickups of c6fresh1 and 2, 2026-12-23). */
export const PICKUP_TICKS = 2.8;
/** A fish given up: its share of the bank trip it puts off (360 ticks for 17 fish, the public run, 2026-12-24). */
export const FISH_TICKS = 25;
/** A kebab: bought in 2. */
const KEBAB_TICKS = 2;
/** What a coin still to be paid costs to earn, as lib/slayer/yield.ts counts it: the knights gave 14 to 26 a tick (2026-12-23). */
const COIN_TICKS = 1 / 17;
/** A rune still to be cast, at the Magic Guild's price of the cheapest, 4 coins and more. */
const RUNE_TICKS = 4 * COIN_TICKS;
/** A Serum 207 of a leaf that nothing else uses: 1,250 Herblore XP at goutweed's 39 a tick, less its brewing. Under a fish. */
const ASHES_TICKS = 22;
/** Serums Mort'ton's temple asks for at the least. */
const TEMPLE_ASHES = 2;
/** The Fire runes everything after the first Slayer task can cast: the block, Herblore's trips, the Law altar's. */
export const FIRE_RUNES_AHEAD = 200;

/** Empty or read, and worth nothing once held: a plan that uses them says so (lib/plan/room.ts asks it). */
const EMPTIES: readonly string[] = ['Vial', 'Jug', 'Shantay disclaimer'];
/** What only Herblore uses. The horn dust is not among them: it cures the next crawler task (lib/slayer/potions.ts). */
const HERBLORE_ONLY: readonly string[] = [
    'Herb',
    'Limpwurt root',
    'White berries',
    'Snape grass',
    'Eye of newt',
    'Ashes',
];
/** Runes only a combat spell or an alch takes: once Magic and Smithing are 99 the route casts neither, but for coins it is short of. */
const SPELL_ONLY: readonly string[] = ['Chaos rune', 'Death rune', 'Blood rune', 'Nature rune'];

const bankSeen = (v: PlanView) => v.bank('Coins') !== undefined;
const owned = (v: PlanView, item: string) => v.inv(item) + (v.bank(item) ?? 0);
/** The Ashes that find a leaf: Tarromin, and any herb not yet looked at. */
const ashesWanted = (v: PlanView) => Math.max(TEMPLE_ASHES, owned(v, 'Tarromin') + owned(v, 'Herb'));

/** The ticks one more of `item` saves what is still to come: 0 for one nothing will use, undefined for one not judged. */
export function worthOfOne(v: PlanView, item: string): number | undefined {
    if (EMPTIES.includes(item)) return 0;
    if (HERBLORE_ONLY.includes(item) && v.level('Herblore') >= 99) return 0;
    if (SPELL_ONLY.includes(item)) {
        if (v.level('Magic') < 99 || v.level('Smithing') < 99) return undefined;
        // Coins still to be earned: the knights' notes are alched on the way (plans/knight-coins.ts).
        return item === 'Nature rune' && worthOfOne(v, 'Coins') !== 0 ? undefined : 0;
    }
    if (!bankSeen(v)) return undefined;
    if (item === 'Ashes') return owned(v, item) >= ashesWanted(v) ? 0 : ASHES_TICKS;
    if (item === 'Fire rune' && v.level('Magic') >= 99) return owned(v, item) >= FIRE_RUNES_AHEAD ? 0 : RUNE_TICKS;
    // Outside a route nobody says what is still to be paid.
    if (item === 'Coins' && v.purse.ahead !== undefined) return owned(v, item) >= v.purse.ahead ? 0 : COIN_TICKS;
    return undefined;
}

/** Whether a pile of `item`, however large, is worth its pickup. */
export const worthTaking = (v: PlanView, item: string): boolean => worthOfOne(v, item) !== 0;

/** The least pile worth its pickup, for each of `items` that asks for more than one. */
export function leastPiles(v: PlanView, items: readonly string[]): Record<string, number> {
    return Object.fromEntries(
        items.flatMap(item => {
            const each = worthOfOne(v, item);
            return each !== undefined && each > 0 && each < PICKUP_TICKS
                ? [[item, Math.ceil(PICKUP_TICKS / each)]]
                : [];
        }),
    );
}

/** Whether every one of `item` in the pack may go for nothing: what the bank holds is enough without them. */
const worthless = (v: PlanView, item: string): boolean =>
    EMPTIES.includes(item) ||
    (item === 'Ashes' && bankSeen(v) && (v.level('Herblore') >= 99 || (v.bank(item) ?? 0) >= ashesWanted(v)));

/** What a full pack drops before it gives up a bite: the names, held or not, that are worth nothing now. */
export const junk = (v: PlanView): string[] => [...EMPTIES, 'Ashes'].filter(i => worthless(v, i));

/** The items of the pack in the order they are given up for a slot, of junk, Ashes and `food`: the least worth first. */
export function givenUp(v: PlanView, food: readonly string[]): string[] {
    const worth = (item: string): number => {
        if (food.includes(item)) return sureHeal(item) === 0 ? KEBAB_TICKS : FISH_TICKS;
        // Not judged with the bank unseen: they went first before anybody asked.
        return worthless(v, item) || !bankSeen(v) ? 0 : ASHES_TICKS;
    };
    return [...EMPTIES, 'Ashes', ...food]
        .filter(i => v.inv(i) > 0)
        .toSorted((a, b) => worth(a) - worth(b) || foodHeal(a) - foodHeal(b));
}
