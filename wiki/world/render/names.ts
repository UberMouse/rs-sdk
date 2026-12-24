// How the item, npc and shop pages name what has no name in game, and the file a name's page is in.

/** A config name as words: `iron_ore` -> `Iron Ore`. */
export const prettyName = (config: string): string =>
    config
        .replace(/_/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim();

/** The file name (less `.md`) of the page of an item, npc or shop of this in-game name. */
export const nameSlug = (name: string): string =>
    name
        .toLowerCase()
        .replace(/'/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

/**
 * Whether the item and npc pages cover a config, by its file: the hand-written configs and the first dump, not the
 * later ones (`_unpack/244` and up).
 */
export const hasPage = (file: string): boolean => !file.startsWith('_unpack/') || file.startsWith('_unpack/225/');
