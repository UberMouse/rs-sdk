// Law runes for what is left of Herblore, when Slayer's teleports cast them: these alone, as guild-runes-rc buys them last
// and a short purse would go on the other runes.
import { herbloreLaws } from '@conductor/plans/guild-runes-rc';
import { guildRunes } from '@conductor/plans/lib/guild-runes';

export default guildRunes('guild-laws-herblore', 'Law runes at the Magic Guild store for the rest of Herblore', {
    'Law rune': herbloreLaws,
});
