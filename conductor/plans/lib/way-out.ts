// The places no walk leaves: an island, a moored ship, the Entrana dungeon, Zanaris behind the market's doors, the Wilderness
// (every task ends at its guard). A leg put off or stopped in one leaves the bot there, and the next leg may be any other.
import type { PlanView } from '@conductor/lib/plan';
import { coinsMissing, WAY_OUT_PREP_NAME } from '@conductor/lib/purse';
import type { Leg, PrepLeg } from '@conductor/lib/route';
import { leastFood } from '@conductor/lib/food';
import { MELEE_WEAPON } from '@conductor/plans/lib/ironman';
import { EXCALIBUR } from '@conductor/plans/lib/named';
import { inZanaris } from '@conductor/lib/slayer/rules';
import { isInWilderness } from '@conductor/lib/wilderness';
import { begun, box, byRimmington, onKaramja } from '@conductor/plans/lib/view';
import { inEntranaBounds } from '@conductor/tasks/crafting/glass';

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

/** Three floors of it (wiki/world/areas.ts); Rantz's cave is south of it. */
const inBrimhavenDungeon = (v: PlanView) => box(v, 2624, 2767, 9408, 9599);

const PLACES = {
    wilderness: v => isInWilderness(v.floor, v.x, v.z),
    deck: v => DECKS.some(d => onDeck(v, d.box)),
    // less the strip of Taverley's coast in those bounds
    entrana: v => v.floor === 0 && inEntranaBounds(v.x, v.z) && !(v.x > 2872 && v.z > 3390),
    // the Taverley dungeon's black dragons are the other side of its rock
    'entrana-dungeon': v =>
        box(v, 2818, 2878, 9728, 9760, 0) || box(v, 2818, 2849, 9761, 9770, 0) || box(v, 2818, 2846, 9771, 9783, 0),
    // with Brimhaven and the caves under both; the way between them goes west of x 2720
    karamja: v =>
        (box(v, 2690, 2970, 2870, 3249, 0) && !byRimmington(v)) ||
        box(v, 2690, 2880, 9450, 9660, 0) ||
        inBrimhavenDungeon(v),
    // the Asgarnian one, Blurite's: the world graph does not know its ladder (lib/connectors.ts UNDERGROUND_AREAS)
    'ice-dungeon': v => box(v, 2984, 3071, 9536, 9599, 0),
    // Arhein's, on its way to Keep Le Faye
    crate: v => box(v, 2777, 2779, 9838, 9840, 0),
    grail: v => box(v, 2600, 2850, 4601, 4800),
    // the corridor and the rooms round the ring; its west door stands on (2585,3141), the last tile inside
    'arena-block': v =>
        box(v, 2585, 2603, 3139, 3141, 0) ||
        box(v, 2585, 2585, 3142, 3143, 0) ||
        box(v, 2602, 2617, 3141, 3145, 0) ||
        box(v, 2604, 2617, 3146, 3151, 0) ||
        box(v, 2598, 2603, 3148, 3150, 0) ||
        box(v, 2600, 2603, 3145, 3147, 0) ||
        box(v, 2606, 2607, 3152, 3152, 0) ||
        box(v, 2614, 2617, 3152, 3171, 0) ||
        box(v, 2618, 2619, 3147, 3151, 0) ||
        box(v, 2618, 2619, 3155, 3171, 0),
    // before Biohazard the wall's doors stay shut: the way is the sewer
    'west-ardougne': v =>
        box(v, 2464, 2556, 3283, 3334) || box(v, 2510, 2556, 3265, 3282) || box(v, 2505, 2563, 9660, 9760),
    'zanaris-market': v =>
        inZanaris(v) &&
        ((v.x > 3233 && !box(v, 3234, 3236, 9554, 9554) && !box(v, 3234, 3237, 9555, 9561)) ||
            box(v, 3229, 3233, 9537, 9553)),
    // Down to the last rocks: they and Dad's arena ask for the quest's stage, which the quest tab does not show.
    trolls: v =>
        !v.questDone('troll') &&
        (box(v, 2822, 2944, 3612, 3720) ||
            box(v, 2822, 2837, 3721, 3745) ||
            box(v, 2897, 2924, 3598, 3611) ||
            box(v, 2820, 2950, 9990, 10_120)),
    // No way out on foot but the quest's own (DEAD_ENDS).
    'arena-ring': v => box(v, 2581, 2606, 3152, 3171, 0),
    'arena-cell': v => box(v, 2586, 2601, 3142, 3145, 0),
    // out from the Chalice only with the key: its rooms' south door is locked from both sides
    falls: v => v.questDone('waterfall') && v.held('A key') > 0 && box(v, 2560, 2612, 9855, 9925, 0),
    'chalice-room': v =>
        v.questDone('waterfall')
            ? v.held('A key') === 0 && box(v, 2560, 2612, 9894, 9925, 0)
            : box(v, 2596, 2612, 9898, 9925, 0),
} satisfies Record<string, (v: PlanView) => boolean>;
export type Stranded = keyof typeof PLACES;
/** The places with no way out but a teleport: without one the way out ends at once, by that name. */
export const DEAD_ENDS = ['arena-ring', 'arena-cell', 'chalice-room'] as const satisfies readonly Stranded[];
export const stranded = (v: PlanView): Stranded | undefined =>
    (Object.keys(PLACES) as Stranded[]).find(place => PLACES[place](v));

const surface = (v: PlanView) => v.z < 4000;
const worn = (v: PlanView) => v.state.equipment;
const fed = (v: PlanView) => v.inv(leastFood()) > 0;
const dramen = (v: PlanView) => v.held('Dramen staff') + (v.bank('Dramen staff') ?? 0) > 0;

/**
 * Where a leg's own plan goes on from, or finds its own way out. A leg cut off comes first again, so its own trip through such a
 * place belongs here; the kit it goes with tells it from another leg's bot, which has to come out.
 */
export const OWN: Record<string, (at: Stranded, v: PlanView) => boolean> = {
    'jungle-potion': (at, v) => at === 'karamja' && (v.z < 3190 || v.z > 9000) && !inBrimhavenDungeon(v),
    crafting80: (at, v) => at === 'karamja' && onKaramja(v),
    'waterfall-rush': (at, v) => at === 'falls' || (at === 'chalice-room' && !v.questDone('waterfall')),
    'knights-sword': (at, v) => at === 'ice-dungeon' && begun(v, 'squire'),
    'fight-arena': at => at === 'arena-block' || at === 'arena-ring' || at === 'arena-cell',
    'holy-grail': (at, v) =>
        begun(v, 'grail') &&
        (at === 'entrana' || at === 'grail' || (at === 'karamja' && box(v, 2700, 2990, 3100, 3265))),
    'lost-city': (at, v) =>
        begun(v, 'zanaris') && (at === 'entrana' || at === 'entrana-dungeon' || at === 'wilderness'),
    'dramen-staff': at => at === 'entrana' || at === 'entrana-dungeon' || at === 'wilderness',
    'entrana-glass': at => at === 'entrana',
    'plague-city': (at, v) => begun(v, 'elena') && at === 'west-ardougne',
    // with the price in the pack: short of it the bank comes first
    'buy-dragon-dagger': (at, v) =>
        (v.questDone('zanaris') && (at === 'entrana-dungeon' || (at === 'entrana' && !dramen(v)))) ||
        (at === 'zanaris-market' && (v.coins >= MELEE_WEAPON.price || v.held(MELEE_WEAPON.name) > 0)),
    'troll-stronghold': at => at === 'trolls',
    // the course and the pit under it, not the Edgeville dungeon; the way there and back with nothing worn and no runes, as it goes
    'agility-99': (at, v) =>
        at === 'wilderness' &&
        ((v.z > 3900 && v.z < 4000) ||
            v.z > 10_300 ||
            (surface(v) && v.level('Agility') >= 52 && worn(v).length === 0 && v.inv('Law rune') === 0)),
    'merlins-crystal': (at, v) =>
        // without the sword, so on the way to the altar's words, it comes out first: a new process reads its journal, which no
        // task may in the Wilderness, and without it the plan would go for the words again
        at === 'wilderness' && v.held(EXCALIBUR) > 0 && box(v, 3205, 3255, 3520, 3620),
    'bone-yard-prayer': (at, v) =>
        at === 'wilderness' && (box(v, 3200, 3300, 3700, 3800) || (surface(v) && worn(v).length === 0 && fed(v))),
    'herblore-to-slayer': at => at === 'trolls',
    'herblore-99': at => at === 'trolls',
    // a law trip on its way from the ship to the altar; a body trip never comes here
    'body-runecraft-99': (at, v) =>
        at === 'entrana' && v.inv('Rune essence') > 0 && v.inv('Law talisman') > 0 && v.inv('Body talisman') === 0,
    // once it has begun: its first prep looks for a bank
    'slayer-99': (at, v) =>
        v.level('Slayer') > 1 &&
        (at === 'karamja' || at === 'zanaris-market' || at === 'wilderness' || at === 'trolls'),
};

/** Whether the leg first earns coins, for which leg-coins walks to the mainland (it has its own way off Karamja). */
const earns = (leg: Leg, at: Stranded, v: PlanView) =>
    leg.coins !== undefined && at !== 'karamja' && v.purse.need > 0 && coinsMissing(v) > 0;

/**
 * The leg with the way out first, or after its Falador Teleport where it has one (lib/out-of-dungeon.ts), which is shorter.
 * The coins it lacks are earned after both.
 */
export function withWayOut(leg: Leg): Leg {
    const prep = leg.prep ?? [];
    const out: PrepLeg = {
        name: WAY_OUT_PREP_NAME,
        plan: 'way-out',
        until: v => {
            const at = stranded(v);
            if (at === undefined) return true;
            // no prep may play in the Wilderness: one that is due would fail there and put the leg off
            const due = at === 'wilderness' && prep.some(p => !p.until(v));
            return OWN[leg.name]?.(at, v) === true && !earns(leg, at, v) && !due;
        },
        // the two waits for Hitpoints on the trolls' side, a point every 100 ticks, and the walks after them
        maxTicks: 14_000,
    };
    const teleport = prep.findIndex(p => p.name === 'teleport-out');
    if (teleport < 0) return { ...leg, prep: [out, ...prep] };
    const before = prep.slice(0, teleport);
    return { ...leg, prep: [prep[teleport]!, out, ...before, ...prep.slice(teleport + 1)] };
}
