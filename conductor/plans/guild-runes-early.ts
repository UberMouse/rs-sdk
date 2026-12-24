// The first look at the Magic Guild's shelf for the runes of parts 6 and 7, some 19,700 ticks before the visit after the pickaxe
// (plans/guild-runes-ironman.ts, the same runes): others sweep it, and it gives back a rune in 300 ticks, so what is missing
// here can still come there. On the way from Plague City's scroll in Ardougne to Lost City, whose walk casts to Lumbridge from
// the Guild as well as from Ardougne: the next leg's kit stays in the pack for it.
import type { PlanView } from '@conductor/lib/plan';
import { owedCoins } from '@conductor/lib/purse';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { FIRST_VISIT } from '@conductor/plans/guild-runes-ironman';
import { TREE_KIT } from '@conductor/plans/knife-prep';
import { guildRunes, runesCost } from '@conductor/plans/lib/guild-runes';
import { owned } from '@conductor/plans/lib/ironman';
import { coinsWanted } from '@conductor/plans/mortton-temple';

/** The temple's hammer and sets at a full shelf: the one big purchase before part 6 that no leg states as its `coins`. */
const templeCoins = (v: PlanView) => (v.level('Crafting') >= 99 ? 0 : coinsWanted(v));

/**
 * The fewest Natures worth the walk: it takes about 180 ticks, and a rune missing at the end 17 (the furnace of part 9,
 * conductor/docs/route-342k.md); the shelf is sometimes bare as well.
 */
const LEAST_NATURES = 50;
const { 'Nature rune': natures, ...others } = FIRST_VISIT;
const fewNatures = (v: PlanView) => Math.min(natures(v), owned(v, 'Nature rune') + LEAST_NATURES);
/** The coins reach that many Natures at a full shelf, after the runes bought before them and what the later legs need. */
export const earlyVisitPays = (v: PlanView) =>
    owedCoins(v, templeCoins(v) + runesCost(v, { ...others, 'Nature rune': fewNatures })) === 0;

export default guildRunes(
    'guild-runes-early',
    'The runes of guild-runes-ironman bought before Lost City, with the coins of the dagger, the temple and the pickaxe left alone',
    FIRST_VISIT,
    { keep: templeCoins, stays: [...TREE_KIT, ...TELEPORT_KIT] },
);
