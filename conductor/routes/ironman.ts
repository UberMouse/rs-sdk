// The whole fresh Iron Man route: parts 1-5 in one run, resumable at the first unmet leg.
import { defineRoute } from '@conductor/lib/route';
import start from '@conductor/routes/ironman-1-start';
import fishing from '@conductor/routes/ironman-2-fishing';
import quests from '@conductor/routes/ironman-3-quests-crafting';
import unlocks from '@conductor/routes/ironman-4-unlocks';
import ranged from '@conductor/routes/ironman-5-ranged-prayer';

export default defineRoute({
    name: 'ironman',
    legs: [start, fishing, quests, unlocks, ranged].flatMap(route => route.legs),
});
