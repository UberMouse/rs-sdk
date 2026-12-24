// The Waterfall Quest's places and items, for both ways of doing it (lib/waterfall.ts, waterfall-rush.ts).
import { exact } from '@conductor/lib/intents';
import { inBox } from '@conductor/plans/lib/quest-steps';

export const AMULET = exact("Glarial's amulet", 'it opens the way into the falls');
export const URN = "Glarial's urn";
export const PEBBLE = "Glarial's pebble";
export const BOOK = 'Book on baxtorian';
/** Golrie's and the falls' are both called so. */
export const KEY = 'A key';
export const RUNES = ['Air rune', 'Earth rune', 'Water rune'];

export const inCellar = inBox(2505, 2555, 9550, 9590);
export const inTomb = inBox(2520, 2565, 9805, 9850);
export const inFalls = inBox(2560, 2612, 9855, 9925);
export const pillarRoom = inBox(2560, 2575, 9902, 9925);
/** The raft lands on the island; the rope leads by the islet to the ledge before the falls' door. */
export const onIsland = inBox(2510, 2514, 3476, 3481);
export const onIslet = inBox(2511, 2513, 3465, 3468);
export const onLedge = inBox(2510, 2512, 3462, 3464);

/** The six pillars: their tile, and the x to stand at. */
export const PILLARS = [
    [2562, 9910, 2563],
    [2562, 9912, 2563],
    [2562, 9914, 2563],
    [2569, 9910, 2568],
    [2569, 9912, 2568],
    [2569, 9914, 2568],
] as const;
