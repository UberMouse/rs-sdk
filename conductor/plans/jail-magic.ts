// Magic 66 at Port Sarim jail: the runes from Betty two streets away, then every spell through the bars at prisoners who
// cannot get at the bot, so 10 Hitpoints and no food do. The Hitpoints XP of the damage takes it past 40 on the way.
// Betty's Death and Chaos runes may be gone: what is short of them is made up in the next weaker rune, down to Mind.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { COMBAT_SPELL_NAMES, COMBAT_SPELLS } from '@conductor/lib/spells';
import { xpForLevel } from '@conductor/lib/xp';
import { inArdougne, inEast, onIsland, sailEast } from '@conductor/plans/lib/sail';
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
type Kind = 'blast' | 'bolt' | 'strike';
/**
 * Magic XP a cast, a little under what 113 casts of one run averaged by kind (about 320, 730 and 1,055). That run wore a
 * Staff of fire; Earth and Water spells hit a little lower.
 */
const PER: Record<Kind, number> = { strike: 290, bolt: 650, blast: 950 };
const RARE = { blast: 'Death rune', bolt: 'Chaos rune' } as const;
/**
 * From this Magic level on, the spell to buy for. A rune's price rises 1% with each one bought, so the bands take
 * different elements: Fire alone from 13 on would cost 18,200 coins in all.
 */
const BANDS: [level: number, kind: Kind][] = [
    [1, 'strike'],
    [29, 'bolt'],
    [41, 'blast'],
];
/** By kind, the spells its casts are shared over, each from its own level. */
const SPELLS: Record<Kind, [level: number, spell: SpellName][]> = {
    strike: [
        [1, 'Wind Strike'],
        [5, 'Water Strike'],
        [9, 'Earth Strike'],
        [13, 'Fire Strike'],
    ],
    bolt: [
        [23, 'Water Bolt'],
        [29, 'Earth Bolt'],
        [35, 'Fire Bolt'],
    ],
    blast: [
        [41, 'Wind Blast'],
        [47, 'Water Blast'],
        [53, 'Earth Blast'],
        [59, 'Fire Blast'],
    ],
};
const KINDS: Kind[] = ['blast', 'bolt', 'strike'];

const magic = (v: PlanView) => xpOf(v, 'Magic');
const fireStaff = (v: PlanView) => v.inv('Staff of fire') > 0 || wears(v, /^Staff of fire$/i);

/** Runes to end up with. Once a visit has `looked`, what Betty was short of is made up with the next weaker kind. */
export function runesFor(v: PlanView, looked: boolean): Record<string, number> {
    const free = fireStaff(v) ? 'Fire rune' : undefined;
    const left = {
        blast: looked ? v.inv(RARE.blast) : Infinity,
        bolt: looked ? v.inv(RARE.bolt) : Infinity,
        strike: Infinity,
    };
    const need: Record<string, number> = {};
    const add = (kind: Kind, n: number, level: number) => {
        const open = SPELLS[kind].filter(([from]) => from <= level);
        open.forEach(([, spell], i) => {
            const share = Math.floor((n + i) / open.length);
            for (const [rune, each] of Object.entries(COMBAT_SPELLS[spell].runes))
                if (rune !== free) need[rune] = (need[rune] ?? 0) + each * share;
        });
    };
    BANDS.forEach(([from, best], i) => {
        const [lo, to] = [Math.max(magic(v), xpForLevel(from)), BANDS[i + 1]?.[0] ?? GOAL];
        let xp = Math.max(0, xpForLevel(to) - lo);
        for (const kind of KINDS.slice(KINDS.indexOf(best))) {
            const n = Math.min(left[kind], Math.ceil(xp / PER[kind]));
            left[kind] -= n;
            xp = Math.max(0, xp - n * PER[kind]);
            if (n > 0) add(kind, n, to - 1);
        }
    });
    return need;
}
const short = (v: PlanView, looked: boolean) =>
    Object.entries(runesFor(v, looked)).flatMap(([item, n]) =>
        n > v.inv(item) ? [{ item, count: n - v.inv(item), minCount: 0 }] : [],
    );
/** Fresh from her counter with room to spare: what it lacked, her shelf lacked, so it is not asked for again. */
const looked = (v: PlanView) => v.last?.phase === 'betty' && v.free > 0;
/** The tutorial's gifts this account has no use for, one slot each; the pickaxe is kept. */
const GIFTS = [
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
];
const gifts = (v: PlanView) => GIFTS.filter(item => v.inv(item) > 0);
/** Slots for the runes to buy, and one over: a full pack would look like a bare shelf. */
const cramped = (v: PlanView) => {
    const kinds = new Set(short(v, false).map(b => b.item));
    return v.free <= [...kinds].filter(item => v.inv(item) === 0).length;
};
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
const stocked = (v: PlanView) => short(v, true).length === 0;
/** At the bars the pack is cast empty first: the runes were counted from averages. */
const atBars = (v: PlanView) =>
    v.within({ ...CORRIDOR, radius: 1 }) && bestSpell(v.state, COMBAT_SPELL_NAMES) !== undefined;
const onFoot = (v: PlanView) => inEast(v) && v.floor === 0 && !trained(v);

export default definePlan({
    name: 'jail-magic',
    description: "Magic 66 through the bars of Port Sarim jail on Betty's runes, from 10 Hitpoints",
    until: trained,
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
            obtains: ['Death rune', 'Chaos rune', 'Mind rune', 'Air rune', 'Fire rune', 'Water rune', 'Earth rune'],
            onFail: 'retry',
            maxFails: 4,
        }),
    ],
});
