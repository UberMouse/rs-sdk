// What the two sides of Shield of Arrav share (plans/shield-of-arrav.ts, the main account's, and
// plans/shield-of-arrav-partner.ts): the two deals and where they are made. The bots do not talk: each waits at the place
// its own quest stage calls for, and the other shows by coming.
//
// First deal, by the Phoenix weapon store: the key and the Phoenix half for nothing. Second, before the king, one of the
// two certificates for nothing. The partner fetches the crossbows himself: they are not among the items an Iron Man may
// be handed (lib/partner.ts), so a trade with one in it ends both accounts' status.
import { heldOf, type PartnerItem } from '@conductor/lib/partner';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { SWORDFISH } from '@conductor/plans/lib/named';
import { type Cond, tally } from '@conductor/plans/lib/quest-steps';

export const ID = 'blackarmgang';

/** By id: the store's key is a "Key" as many are, and both halves are a "Broken shield". */
export const holds = (item: PartnerItem) => tally(v => heldOf(v.state, item));

/** What stays in the pack when room is made at a bank. */
export const KEEP = [
    'Coins',
    'Key',
    'Broken shield',
    'Certificate',
    'Phoenix crossbow',
    SWORDFISH,
    'Scroll',
    'Book',
    ...TELEPORT_KIT,
];

/** In front of the weapon store's door, a few steps from the ladder to the hideout. */
export const AT_STORE = { x: 3251, z: 3388, radius: 3 };
/** The throne room: both have business there next. */
export const AT_KING = { x: 3222, z: 3474, radius: 3 };

export const HALF_AND_KEY = [{ item: 'phoenixkey2' }, { item: 'arravshield1' }] as const;
export const CERTIFICATE = [{ item: 'arravcertificate' }] as const;

/** The loc on that tile offers `option`: a chest or cupboard keeps its name when it opens. */
export const shows =
    ([x, z, level]: readonly [number, number, number], option: string): Cond =>
    v =>
        v.state.player?.level === level &&
        v.state.nearbyLocs.some(l => l.x === x && l.z === z && l.optionsWithIndex.some(o => o.text === option));
