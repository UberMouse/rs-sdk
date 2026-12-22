// The runes a walk's teleports cast with (actions/teleport.ts TELEPORTS): carried through the quest legs, so a plan that
// banks its pack keeps them. Each is one slot however many are held. Where a plan is short of slots it keeps only what
// its own walks cast, Law first: Fire and Water are the first to go.
export const TELEPORT_KIT = ['Law rune', 'Air rune', 'Earth rune', 'Water rune', 'Fire rune'];

export const isTeleportRune = (name: string): boolean => TELEPORT_KIT.includes(name);
