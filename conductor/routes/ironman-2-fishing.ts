// Fresh Iron Man, part 2 (speedrun-route.md legs 8-9): Fishing and Cooking 99 at Catherby, banking the sharks and
// swordfish later legs eat.
import { blown } from '@conductor/plans/entrana-glass-ironman';
import { defineRoute } from '@conductor/lib/route';
import { BUCKET_STOCK, bucketsOwned } from '@conductor/plans/lib/ironman';

export default defineRoute({
    name: 'ironman-2-fishing',
    legs: [
        {
            name: 'catherby-swordfish',
            plan: 'catherby-swordfish',
            until: v => v.level('Fishing') >= 80 && v.level('Cooking') >= 85,
            maxTicks: 13_000,
        },
        {
            name: 'catherby-shark',
            plan: 'catherby-shark-fallback',
            until: v => v.level('Fishing') >= 99 && v.level('Cooking') >= 99,
            maxTicks: 6_500,
        },
        // Arhein's, by the Catherby bank, for entrana-glass in part 4: a long walk from anywhere the bot is later
        {
            name: 'entrana-buckets',
            plan: 'entrana-buckets',
            until: v => bucketsOwned(v) >= BUCKET_STOCK || blown(v),
            maxTicks: 1_500,
        },
    ],
});
