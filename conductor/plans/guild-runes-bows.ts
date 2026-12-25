// The fresh Iron Man's first Magic Guild visit: the teleport runes of plans/guild-runes-teleport.ts, Laws first, then on a
// shelf others have been at the Nature runes the yew bows need most, with what the legs up to the next that earns leave.
// Banked at once: nothing uses them before the yews. A full shelf is left alone, as the yews' visit finds enough there.
import { guildRunes } from '@conductor/plans/lib/guild-runes';
import { bowNaturesShort } from '@conductor/plans/lib/ironman';
import { GUILD_TITLE, NATURE } from '@conductor/plans/lib/nature-shelf';
import { TELEPORT_VISIT } from '@conductor/plans/guild-runes-teleport';

/** From this many on the shelf, nobody has bought enough to matter before the yews' visit (1,000 when full). */
export const SHORT_SHELF = 900;

export default guildRunes(
    'guild-runes-bows',
    'Law and elemental runes at the Magic Guild store for the quest legs, and Nature runes for the yews from a shelf running short',
    TELEPORT_VISIT,
    {
        more: {
            item: NATURE,
            count: v => ((v.shelf(GUILD_TITLE, NATURE)?.count ?? 0) < SHORT_SHELF ? bowNaturesShort(v) : 0),
            early: true,
            stow: true,
        },
    },
);
