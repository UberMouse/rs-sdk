// Magic 66 at Port Sarim jail: the tutorial's Mind runes and the Paladins' Chaos runes (plans/fresh-knights.ts), cast through
// the bars at prisoners who cannot get at the bot, so 10 Hitpoints and no food do. The Hitpoints XP of the damage takes it
// past 40 on the way. Only elemental runes are bought, from Betty two streets away: her Mind, Chaos and Death runes, and
// Aubury's, were gone at every look on the public server.
import { exact } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { COMBAT_SPELL_NAMES, COMBAT_SPELLS } from '@conductor/lib/spells';
import { levelForXp, xpForLevel } from '@conductor/lib/xp';
import { inArdougne, inEast, onIsland } from '@conductor/plans/lib/sail';
import { sailEast } from '@conductor/plans/lib/sail-east';
import { xpOf } from '@conductor/plans/lib/ironman';
import { F, walk } from '@conductor/plans/lib/phases';
import { shopping } from '@conductor/plans/lib/shelves';
import { wears } from '@conductor/plans/lib/view';
import castPen, { bestSpell, type SpellName } from '@conductor/tasks/cast-pen';
import items from '@conductor/tasks/items';

const GOAL = 66;
const BETTY = { x: 3012, z: 3259 };
/** In the corridor, in sight of every cell's front. */
const CORRIDOR = { x: 3012, z: 3191, level: 0 };
type Rare = 'Mind rune' | 'Chaos rune';
/**
 * Magic XP a cast: strikes and bolts, a little under what one run with a Staff of fire averaged (about 320 and 730 in the few
 * it made). To be measured for a whole way on bolts.
 */
const PER: Record<Rare, number> = { 'Mind rune': 290, 'Chaos rune': 600 };
/**
 * The casts of a rune are shared over these spells, each from its own level, as a rune's price rises 1% with each one bought.
 * The Wind and Fire ones alone when Betty has no Water or Earth: Fire and Air were never short on the public server.
 */
const SPELLS: Record<Rare, [level: number, spell: SpellName][]> = {
    'Mind rune': [
        [1, 'Wind Strike'],
        [13, 'Fire Strike'],
    ],
    'Chaos rune': [
        [17, 'Wind Bolt'],
        [23, 'Water Bolt'],
        [29, 'Earth Bolt'],
        [35, 'Fire Bolt'],
    ],
};
const DEAR = ['Water rune', 'Earth rune'];
const END = xpForLevel(GOAL);

const magic = (v: PlanView) => xpOf(v, 'Magic');
const fireStaff = (v: PlanView) => v.inv('Staff of fire') > 0 || wears(v, /^Staff of fire$/i);

/**
 * Elemental runes to end up with for the Mind and Chaos runes held. Once a visit has `looked`, the Water and Earth she lacked
 * are made up with Air and Fire.
 */
export function runesFor(v: PlanView, looked: boolean): Record<string, number> {
    const free = fireStaff(v) ? 'Fire rune' : undefined;
    const need: Record<string, number> = {};
    let xp = magic(v);
    for (const rare of ['Mind rune', 'Chaos rune'] as const) {
        const n = Math.min(v.inv(rare), Math.ceil(Math.max(0, END - xp) / PER[rare]));
        xp += n * PER[rare];
        const open = SPELLS[rare].filter(
            ([from, spell]) =>
                from <= levelForXp(Math.min(xp, END)) &&
                !(looked && DEAR.some(r => spell.startsWith(r.split(' ')[0]!) && v.inv(r) === 0)),
        );
        open.forEach(([, spell], i) => {
            const share = Math.floor((n + i) / open.length);
            for (const [rune, each] of Object.entries(COMBAT_SPELLS[spell].runes))
                if (rune !== free && rune !== rare) need[rune] = (need[rune] ?? 0) + each * share;
        });
    }
    return need;
}
/** Chaos runes the way to 66 lacks with the runes held: her shelf is asked for them once, in passing. */
export const chaosShort = (v: PlanView): number => {
    const reach = magic(v) + v.inv('Mind rune') * PER['Mind rune'] + v.inv('Chaos rune') * PER['Chaos rune'];
    return Math.max(0, Math.ceil((END - reach) / PER['Chaos rune']));
};
const short = (v: PlanView, looked: boolean) => [
    ...(!looked && chaosShort(v) > 0 ? [{ item: 'Chaos rune', count: chaosShort(v), minCount: 0 }] : []),
    ...Object.entries(runesFor(v, looked)).flatMap(([item, n]) =>
        n > v.inv(item) ? [{ item, count: n - v.inv(item), minCount: 0 }] : [],
    ),
];
const castable = (v: PlanView) => v.inv('Mind rune') + v.inv('Chaos rune') > 0;
/** Fresh from her counter with room to spare: what it lacked, her shelf lacked, so it is not asked for again. */
const looked = (v: PlanView) => v.last?.phase === 'betty' && v.free > 0;
/** One slot each; the pickaxe is kept. */
const GIFTS = exact(
    [
        'Bronze axe',
        'Tinderbox',
        'Small fishing net',
        'Shrimps',
        'Bucket',
        'Pot',
        'Bronze dagger',
        'Bronze sword',
        'Wooden shield',
        'Shortbow',
        'Bronze arrow',
        'Body rune',
    ],
    'gifts of the tutorial this account has no use for',
);
const gifts = (v: PlanView) => GIFTS.filter(item => v.inv(item) > 0);
/** Slots for the runes to buy, and one over: a full pack would look like a bare shelf. */
const cramped = (v: PlanView) => {
    const kinds = new Set(short(v, false).map(b => b.item));
    return v.free <= [...kinds].filter(item => v.inv(item) === 0).length;
};
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
const stocked = (v: PlanView) => castable(v) && short(v, true).length === 0;
/** At the bars the pack is cast empty first: the runes were counted from averages. */
const atBars = (v: PlanView) =>
    v.within({ ...CORRIDOR, radius: 1 }) && bestSpell(v.state, COMBAT_SPELL_NAMES) !== undefined;
const onFoot = (v: PlanView) => inEast(v) && v.floor === 0 && !trained(v);

export default definePlan({
    name: 'jail-magic',
    description: 'Magic 66 through the bars of Port Sarim jail on stolen Chaos runes, from 10 Hitpoints',
    until: trained,
    // Nothing to cast, and she had none: the Paladins are a ship away, and the route says so.
    deadEnds: { 'no-casts': v => onFoot(v) && looked(v) && !castable(v) },
    progress: v => `${magic(v)}|${v.coins}`,
    phases: [
        ...sailEast(v => !trained(v) && (inArdougne(v) || onIsland(v) || v.floor === 1)),
        phase(
            castPen,
            {
                targets: ['Black Knight', 'Pirate', 'Thief', 'Mugger'],
                area: { x: 3016, z: 3188, radius: 9 },
                level: GOAL,
            },
            {
                name: 'cast',
                when: v => onFoot(v) && atBars(v),
                onFail: 'retry',
                maxFails: 4,
            },
        ),
        walk('to-jail', CORRIDOR, v => onFoot(v) && stocked(v), F(3), { tolerance: 0 }),
        phase(items, v => ({ drop: gifts(v).map(item => ({ item: `^${item}$`, count: 1 })) }), {
            name: 'room',
            when: v => onFoot(v) && cramped(v) && gifts(v).length > 0,
            obtains: [],
        }),
        shopping(v => ({ npc: 'Betty', at: BETTY, patience: 0, buy: short(v, looked(v)) }), {
            name: 'betty',
            when: v => onFoot(v),
            obtains: ['Air rune', 'Fire rune', 'Water rune', 'Earth rune'],
            onFail: 'retry',
            maxFails: 4,
        }),
    ],
});
