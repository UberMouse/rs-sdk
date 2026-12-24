// A new account to Aemad's counter in East Ardougne, for the scout that looks at his shelf (ShopWatch): off Tutorial Island and there by
// the two ships. It is logged out there when the route is complete.
import { defineRoute } from '@conductor/lib/route';
import start from '@conductor/routes/ironman-1-start';
import toAemad from '@conductor/plans/scout-to-aemad';

export default defineRoute({
    name: 'uber-aemad',
    legs: [
        ...start.legs.filter(l => l.name === 'skip-tutorial'),
        { name: 'scout-to-aemad', plan: 'scout-to-aemad', until: toAemad.until!, maxTicks: 3_000 },
    ],
});
