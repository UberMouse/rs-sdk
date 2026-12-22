// Item counts for hand-written `PlanView`s: a plan asks for a name, a pattern or an intent (lib/intents.ts).
import { isIntent, type ItemSpec, pattern, tiers } from '../lib/intents';

/** Counts the items of `stock` (by name) that `item` means. */
export const countOf =
    (stock: Readonly<Record<string, number>>) =>
    (item: ItemSpec): number =>
        Object.entries(stock).reduce((n, [name, count]) => n + (pattern(item).test(name) ? count : 0), 0);

/** `count`, which knows single names, answering for an intent too: its items summed, undefined when none is known. */
export const withIntents =
    <T extends number | undefined>(count: (item: string) => T) =>
    (item: ItemSpec): T | number => {
        if (!isIntent(item)) return count(item as string);
        const known: number[] = tiers(item).flatMap(name => count(name) ?? []);
        return known.length ? known.reduce((a, b) => a + b, 0) : count(tiers(item)[0]!);
    };
