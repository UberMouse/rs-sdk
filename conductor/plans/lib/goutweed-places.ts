// Where the goutweed herb loop goes (plans/goutweed-potions.ts), and which of these places the bot stands in.
import type { PlanView } from '@conductor/lib/plan';
import { isInWilderness } from '@conductor/lib/wilderness';
import * as shelves from '@conductor/plans/lib/shelves';
import { px, pz } from '@conductor/plans/lib/view';
import { inRoom } from '@conductor/tasks/goutweed';

export const BANK = { x: 2945, z: 3368, radius: 6 };
export const SNAPE_SPAWNS = { x: 2907, z: 3296, radius: 3 };

/** The third spawn, inside the Crafting Guild: its door asks for Crafting 40 and a Brown apron worn, going in only. */
export const GUILD_SPAWN = { x: 2917, z: 3274, radius: 3 };
const GUILD = { x1: 2909, z1: 3270, x2: 2932, z2: 3293 };
export const THESSALIA = { x: 3204, z: 3417 };
export const DRAGONS = { x: 2906, z: 9803, radius: 9 };
export const FOUNTAIN = { x: 2891, z: 3438, radius: 3 };

/** The one 13 tiles from the bank. */
export const FALADOR_FOUNTAIN = { x: 2949, z: 3381, radius: 3 };

/** Sanfew's floor of the Taverley herblore house and the ground under it. */
export const SANFEW = { x: 2898, z: 3427, radius: 6 };
export const ARDOUGNE_BANK = { x: 2655, z: 3283, radius: 3 };
export const HUDO = { x: 2446, z: 3509, level: 1 };
export const FUNCH = { x: 2491, z: 3488, level: 1 };

// Wine of zamorak (Ranging potion, dwarf weed) lies on one tile of the Chaos Temple north of Falador, back 50 ticks after
// it is taken; Telekinetic Grab takes it without the burn, the drained stats and the monks a hand gets.
export const WINE_SPAWN = { x: 2930, z: 3515 };

// White berries lie beside a Red dragon's ground in Wilderness level 37 (bone-route's spots).
export const BERRY_ROUTE = [
    { x: 3214, z: 3809, item: 'White berries' as const },
    { x: 3218, z: 3814, item: 'White berries' as const },
];

/** Where the berry run walks out to, and on to: Edgeville bank, from which the walk home does not cross the Wilderness. */
export const BERRY_EXIT = { x: 3094, z: 3494, radius: 3 };
/** Trollheim's surface, or inside the Troll Stronghold (z offset by 6400). Other underground areas are not north. */
export const north = (v: PlanView) =>
    (px(v) >= 2815 && px(v) <= 2940 && pz(v) >= 3600 && pz(v) <= 3999) ||
    (px(v) >= 2819 && px(v) <= 2872 && pz(v) >= 10047 && pz(v) <= 10112);
export const below = (v: PlanView) => pz(v) > 6400;

/** Taverley Dungeon east of the gate and the dragon room. */
export const inDungeon = (v: PlanView) => px(v) >= 2880 && px(v) <= 2945 && pz(v) >= 9750 && pz(v) <= 9900;

/** East Ardougne and the walk west from it to the Tree Gnome Stronghold. */
export const west = (v: PlanView) => !below(v) && px(v) >= 2370 && px(v) < 2700 && pz(v) >= 3200 && pz(v) <= 3560;
export const home = (v: PlanView) => !below(v) && !north(v) && !inRoom(v.floor, px(v), pz(v)) && !west(v);
export const wild = (v: PlanView) => isInWilderness(v.floor, px(v), pz(v));

/** Just south of the Wilderness above Edgeville: the berry run's way out, where a walk home would cross back into it. */
export const atWildEdge = (v: PlanView) => home(v) && px(v) >= 3040 && px(v) <= 3150 && pz(v) >= 3500 && pz(v) < 3520;

/** East of the Salve: only the trip to Razmire goes there. */
export const inMorytania = (v: PlanView) =>
    v.floor === 0 && !below(v) && px(v) >= 3400 && pz(v) >= 3180 && pz(v) < 3520;
export const inVarrock = (v: PlanView) => !below(v) && v.within({ x: 3205, z: 3412, radius: 30 });
export const inGuild = (v: PlanView) =>
    v.floor === 0 && px(v) >= GUILD.x1 && px(v) <= GUILD.x2 && pz(v) >= GUILD.z1 && pz(v) <= GUILD.z2;
export const atJatix = (v: PlanView) => home(v) && v.within({ ...shelves.JATIX.at, radius: 6 });
