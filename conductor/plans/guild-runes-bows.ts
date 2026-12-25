// The fresh Iron Man's first Magic Guild visit: the teleport runes of plans/guild-runes-teleport.ts, Laws first, then on a
// shelf others have been at the Nature runes the yew bows need most, with what the legs up to the next that earns leave.
// Banked at once: nothing uses them before the yews. A full shelf is left alone, as the yews' visit finds enough there.
import { guildRunes, runesCostEmpty } from '@conductor/plans/lib/guild-runes';
import { bowNaturesShort, GUILD_STORE, owned, yewNatures } from '@conductor/plans/lib/ironman';
import { GUILD_TITLE, NATURE } from '@conductor/plans/lib/nature-shelf';
import { QUEST_LAWS, TELEPORT_VISIT } from '@conductor/plans/guild-runes-teleport';
import type { PlanView } from '@conductor/lib/plan';

/** From this many on the shelf, nobody has bought enough to matter before the yews' visit (1,000 when full). */
export const SHORT_SHELF = 900;

/** The Guild's store, upstairs, with the way down from it to the Yanille bank. */
const STORE_TO_BANK = { x: (GUILD_STORE.x + 2612) >> 1, z: 3091, radius: 16 };
/**
 * Natures for the yews in the pack between the store and the bank: the visit is not over until they are banked, also after
 * a restart that finds the teleport runes already held. Not elsewhere: a pack carried for alching would walk back. Nor once
 * The Knight's Sword is done, which follows both early visits: yew-kit buys its Natures there to carry off.
 */
export const stowDue = (v: PlanView) =>
    !v.questDone('squire') && yewNatures(v) > 0 && v.inv(NATURE) > 0 && v.within(STORE_TO_BANK);

export default guildRunes(
    'guild-runes-bows',
    'Law and elemental runes at the Magic Guild store for the quest legs, and Nature runes for the yews from a shelf running short',
    TELEPORT_VISIT,
    {
        more: {
            item: NATURE,
            count: v => ((v.shelf(GUILD_TITLE, NATURE)?.count ?? 0) < SHORT_SHELF ? bowNaturesShort(v) : 0),
            early: true,
            // part 2 can still wait for the Law runes the shelf lacked: their price stays, or the leg would steal it again
            keep: v =>
                v.level('Agility') <= 1 && owned(v, 'Law rune') < QUEST_LAWS ? runesCostEmpty(v, TELEPORT_VISIT) : 0,
            stow: true,
        },
    },
);
