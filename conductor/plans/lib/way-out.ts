// The places no walk leaves: an island, a moored ship, the Entrana dungeon, Zanaris behind the market's doors, the Wilderness
// (every task ends at its guard). A leg put off or stopped in one leaves the bot there, and the next leg may be any other.
import type { PlanView } from '@conductor/lib/plan';
import { WAY_OUT_PREP_NAME } from '@conductor/lib/purse';
import type { Leg, PrepLeg } from '@conductor/lib/route';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { isInWilderness } from '@conductor/lib/wilderness';
import { begun, box, onKaramja } from '@conductor/plans/lib/view';
import { inEntranaBounds } from '@conductor/tasks/crafting';

/** The ships' decks a ferry lands on, by the tile of the gangplank ashore. */
export const DECKS = [
    { name: 'entrana', x: 2834, z: 3333, box: [2830, 2840, 3327, 3335] },
    { name: 'sarim-entrana', x: 3048, z: 3232, box: [3044, 3052, 3228, 3234] },
    { name: 'sarim-karamja', x: 3031, z: 3217, box: [3030, 3036, 3213, 3220] },
    { name: 'musa', x: 2956, z: 3144, box: [2950, 2960, 3138, 3146] },
    { name: 'brimhaven', x: 2774, z: 3234, box: [2770, 2780, 3230, 3238] },
    { name: 'ardougne', x: 2683, z: 3269, box: [2679, 2688, 3264, 3272] },
] as const;
export const onDeck = (v: PlanView, [x0, x1, z0, z1]: (typeof DECKS)[number]['box']) => box(v, x0, x1, z0, z1, 1);

const PLACES = {
    wilderness: v => isInWilderness(v.floor, v.x, v.z),
    deck: v => DECKS.some(d => onDeck(v, d.box)),
    // less the strip of Taverley's coast in those bounds
    entrana: v => v.floor === 0 && inEntranaBounds(v.x, v.z) && !(v.x > 2872 && v.z > 3390),
    'entrana-dungeon': v => box(v, 2818, 2878, 9728, 9783, 0),
    // with Brimhaven and the caves under both
    karamja: v => box(v, 2720, 2970, 2870, 3249, 0) || box(v, 2690, 2880, 9450, 9660, 0),
    grail: v => box(v, 2600, 2850, 4601, 4800),
    // not the ring itself: its door keeps a player in between the fights
    'arena-block': v =>
        box(v, 2586, 2619, 3141, 3145, 0) || box(v, 2604, 2619, 3146, 3151, 0) || box(v, 2612, 2618, 3152, 3169, 0),
    // before Biohazard the wall's doors stay shut: the way is the sewer
    'west-ardougne': v =>
        box(v, 2464, 2556, 3283, 3334) || box(v, 2510, 2556, 3265, 3282) || box(v, 2505, 2563, 9660, 9760),
    'zanaris-market': v => inZanaris(v) && v.x > 3233,
    // The Stronghold's side of Dad: a walk out asks for his defeat, which the quest tab does not show.
    trolls: v => !v.questDone('troll') && (box(v, 2820, 2944, 3643, 3720) || box(v, 2820, 2950, 9990, 10_120)),
} satisfies Record<string, (v: PlanView) => boolean>;
export type Stranded = keyof typeof PLACES;
export const stranded = (v: PlanView): Stranded | undefined =>
    (Object.keys(PLACES) as Stranded[]).find(place => PLACES[place](v));

/** Where a leg's own plan goes on from, or finds its own way out. */
const OWN: Record<string, (at: Stranded, v: PlanView) => boolean> = {
    'jungle-potion': (at, v) => at === 'karamja' && (v.z < 3190 || v.z > 9000),
    crafting80: (at, v) => at === 'karamja' && onKaramja(v),
    'fight-arena': at => at === 'arena-block',
    'holy-grail': (at, v) =>
        begun(v, 'grail') &&
        (at === 'entrana' || at === 'grail' || (at === 'karamja' && box(v, 2700, 2990, 3100, 3265))),
    'lost-city': (at, v) =>
        begun(v, 'zanaris') && (at === 'entrana' || at === 'entrana-dungeon' || at === 'wilderness'),
    'dramen-staff': at => at === 'entrana' || at === 'entrana-dungeon' || at === 'wilderness',
    'entrana-glass': at => at === 'entrana',
    'plague-city': (at, v) => begun(v, 'elena') && at === 'west-ardougne',
    // with the price in the pack: short of it the bank comes first
    'buy-dragon-dagger': (at, v) => at === 'zanaris-market' && (v.coins >= 30_000 || v.held('Dragon dagger') > 0),
    'troll-stronghold': at => at === 'trolls',
    'agility-99': (at, v) => at === 'wilderness' && v.z > 3900,
    'merlins-crystal': (at, v) => at === 'wilderness' && box(v, 3205, 3255, 3520, 3620),
    'bone-yard-prayer': (at, v) => at === 'wilderness' && box(v, 3200, 3300, 3700, 3800),
    'herblore-to-slayer': at => at === 'trolls',
    // on the way home from the berries; one still going there starts again from Edgeville
    'herblore-99': (at, v) => at === 'trolls' || (at === 'wilderness' && v.inv('White berries') > 0),
    // once it has begun: its first prep looks for a bank
    'slayer-99': (at, v) =>
        v.level('Slayer') > 1 &&
        (at === 'karamja' || at === 'zanaris-market' || at === 'wilderness' || at === 'trolls'),
};

/** The leg with the way out first, or after its Falador Teleport where it has one (lib/out-of-dungeon.ts), which is shorter. */
export function withWayOut(leg: Leg): Leg {
    const prep = leg.prep ?? [];
    const out: PrepLeg = {
        name: WAY_OUT_PREP_NAME,
        plan: 'way-out',
        until: v => {
            const at = stranded(v);
            return at === undefined || OWN[leg.name]?.(at, v) === true;
        },
        maxTicks: 3_000,
    };
    const first = prep.findIndex(p => p.name === 'teleport-out') + 1;
    return { ...leg, prep: [...prep.slice(0, first), out, ...prep.slice(first)] };
}
