// The whole fresh Iron Man route, start to max: parts 1-9 in one run, resumable at the first unmet leg. Parts 6-9 are
// Magic and Smithing, Herblore, Slayer, then Runecraft and Mining (conductor/docs/route-joint.md's block order).
import { defineRoute } from '@conductor/lib/route';
import start from '@conductor/routes/ironman-1-start';
import fishing from '@conductor/routes/ironman-2-fishing';
import quests from '@conductor/routes/ironman-3-quests-crafting';
import unlocks from '@conductor/routes/ironman-4-unlocks';
import ranged from '@conductor/routes/ironman-5-ranged-prayer';
import magic from '@conductor/routes/ironman-6-magic-smithing';
import herblore from '@conductor/routes/ironman-7-herblore';
import slayer from '@conductor/routes/ironman-8-slayer';
import runecraft from '@conductor/routes/ironman-9-runecraft';
import { withWayOut } from '@conductor/plans/lib/way-out';

export default defineRoute({
    name: 'ironman',
    legs: [start, fishing, quests, unlocks, ranged, magic, herblore, slayer, runecraft].flatMap(route =>
        route.legs.map(withWayOut),
    ),
});
