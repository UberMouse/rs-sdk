// What the two sides of Heroes' Quest share (plans/heroes-quest.ts, the main account's, and
// plans/heroes-quest-partner.ts). The bots do not talk: both deals are made in the Shrimp and Parrot in Brimhaven, and
// between them each goes by where it sees the other stand.
//
// First deal: Grip's Miscellaneous key, for nothing. It opens the store room beside his cabinet. The main account waits
// there, the partner opens the cabinet, Grip comes over for some three ticks and is shot through the arrow slit. Hit, he
// stays there to fight, unless the cabinet is opened again: that sends him back to his post. The shot that
// kills him must be the main account's. His keyring lies there for everyone, the partner takes it (it cannot be traded,
// lib/partner.ts), once the main account has left the store room: it leaves only after a kill of its own. Second deal: one of the two candlesticks, for nothing.
import { CUSTOMS_ANSWERS } from '@conductor/lib/customs';
import { heldOf, type PartnerItem } from '@conductor/lib/partner';
import { lowestStageIs, type StageName } from '@conductor/lib/quest-stage';
import { SWORDFISH } from '@conductor/plans/lib/named';
import { all, type Cond, inBox, not, op, tally, talk, task, who } from '@conductor/plans/lib/quest-steps';
import { shortRunes, type TeleportName, TELEPORTS } from '@conductor/actions/teleport';
import teleport from '@conductor/tasks/teleport';

export const ID = 'hero';
/**
 * The quest is at `stage`. The pages of the first stage and of Grip's death can also be printed at later stages, though
 * only by an account in the other gang, so the lowest stage a page can mean is the one.
 */
export const heroAt = (stage: StageName<typeof ID>): Cond => lowestStageIs(ID, stage);
export const holds = (item: PartnerItem) => tally(v => heldOf(v.state, item));

/** In the Shrimp and Parrot, by the kitchen door: the main account's way to the store room starts there. */
export const AT_PARROT = { x: 2790, z: 3187, radius: 3 };
export const KEY = [{ item: 'misc_key' }] as const;
export const CANDLESTICK = [{ item: 'petecandlestick' }] as const;

/** The store room beside Grip's cabinet, and the room before it. */
export const inStoreRoom = inBox(2780, 2782, 3193, 3199, 0);
/** The same of another player's tile. */
export const isInStoreRoom = (p: { x: number; z: number }) => p.x >= 2780 && p.x <= 2782 && p.z >= 3193 && p.z <= 3199;
/** The only tile with a line through the slit; from the tile beside it the server neither shoots nor steps over. */
export const SLIT = { x: 2780, z: 3198 };

const HOMES = {
    varrock: inBox(3160, 3320, 3340, 3500, 0),
    falador: inBox(2830, 3100, 3180, 3530, 0),
    ardougne: inBox(2560, 2780, 3240, 3360, 0),
} as const;
/** The runes for `spell` are carried. */
export const canCast =
    (spell: TeleportName): Cond =>
    v =>
        shortRunes(v.state, TELEPORTS[spell]).length === 0;
/** A cast to the town the next steps are in, from anywhere outside its surroundings; without the runes they walk. */
export const cast = (name: string, spell: keyof typeof HOMES, when?: Cond) =>
    task(name, teleport, { spell }, all(canCast(spell), not(HOMES[spell]), ...(when ? [when] : [])), { skip: 2 });
/** What a death took and either account needs again, for the casts and the ship; the bank has more of it or nothing has. */
export const FARE = 30;
export const TRAVEL_KIT: [string, number][] = [
    ['Coins', 1000],
    ['Law rune', 15],
    ['Air rune', 150],
    ['Fire rune', 20],
    ['Water rune', 30],
    [SWORDFISH, 12],
];
export const travelLost: Cond = v => v.inv('Coins') < FARE || v.inv('Law rune') === 0;

export const ARDOUGNE_SOUTH = { x: 2655, z: 3283, radius: 4 };
export const onKaramja = inBox(2700, 2990, 3100, 3240, 0);
export const brimhavenDeck = inBox(2770, 2780, 3230, 3238, 1);
/** The ship from Ardougne: 30 coins. The teleport there needs the scroll from Plague City read; without it he walks. */
export const toBrimhaven = [
    cast('to-ardougne', 'ardougne', not(brimhavenDeck)),
    task('to-camelot', teleport, { spell: 'camelot' }, v => v.lastFailed('to-ardougne'), { skip: 1 }),
    talk('ship-brimhaven', who('Captain Barnaby', [2679, 3275, 3]), not(brimhavenDeck), {
        ch: ['Yes please'],
        p: { travels: true },
    }),
];
/** From Brimhaven to a bank without the runes for the cast: the ship back, 30 coins. Ahead of what asks where the mainland is. */
export const sailBack = (when: Cond) => [
    op('off-ardougne-deck', 'Gangplank', /Cross/, undefined, inBox(2679, 2688, 3264, 3272, 1), {
        on: [2683, 3269, 1],
    }),
    talk(
        'sail-back',
        who('Customs officer', [2772, 3228, 3]),
        all(onKaramja, when, not(canCast('ardougne')), v => v.inv('Coins') >= FARE),
        { ch: CUSTOMS_ANSWERS, p: { travels: true }, skip: 3 },
    ),
];
