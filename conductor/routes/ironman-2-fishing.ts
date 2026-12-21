// Fresh Iron Man, part 2 (speedrun-route.md legs 8-9): Fishing and Cooking 99 at Catherby, banking the sharks and
// swordfish later legs eat.
import { defineRoute } from '@conductor/lib/route';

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
    ],
});
