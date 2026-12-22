// The Nature runes the first visit's shelf was short of (plans/guild-runes-ironman.ts), once the store has restocked:
// one comes back in 300 ticks, so the route comes for them at its end.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { naturesWanted } from '@conductor/plans/lib/ironman';

export default guildRunes('guild-natures', 'Nature runes at the Magic Guild store for the rest of Magic and Smithing', {
    'Nature rune': naturesWanted,
});
