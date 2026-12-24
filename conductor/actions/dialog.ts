// What a dialog shows, as text to compare and to choose from.
import type { DialogState } from '../../sdk/types';

const COLOUR_TAG = /@[a-z0-9]+@/gi;

/** A dialog or button text without its colour tags and literal "\\n" line breaks. */
export const cleanText = (t: string): string => t.replace(COLOUR_TAG, '').replaceAll('\\n', '').trim();

/** What a dialog shows, to tell that a click moved it to another page. */
export const pageOf = (d: DialogState): string =>
    JSON.stringify([d.text ?? '', d.options.map(o => o.text), (d.allComponents ?? []).map(c => c.text)]);
