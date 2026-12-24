// A new account off Tutorial Island and out of the game: registered, an Iron Man by the live world's word (every route asks), and
// logged out in Lumbridge when the route is complete. What the bot is for starts from there.
import { defineRoute } from '@conductor/lib/route';
import start from '@conductor/routes/ironman-1-start';

export default defineRoute({
    name: 'uber-park',
    legs: start.legs.filter(l => l.name === 'skip-tutorial'),
});
