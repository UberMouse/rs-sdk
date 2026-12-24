import type { ChoiceSpec } from './spot';

/**
 * The answers to Karamja's customs officer, at Musa Point (to Port Sarim) and Brimhaven (to Ardougne), for a `talk` that
 * `travels`. He asks to search every player but one with Pirate's Treasure's chest key or later (%hunt >= 2,
 * areas/area_karamja/scripts/customs_officer.rs2), whom he knows from the plantation. Karamjan rum in the pack is taken
 * in both dialogs; after the search the talk then ends unsailed.
 */
export const CUSTOMS_ANSWERS: ChoiceSpec[] = ['Can I journey', { maybe: 'Search away' }, '^Ok'];
