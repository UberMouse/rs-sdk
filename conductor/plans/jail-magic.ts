// Magic 66 at Port Sarim jail: the tutorial's Mind runes and the Paladins' Chaos runes (plans/fresh-knights.ts), cast through
// the bars at prisoners who cannot get at the bot, so 10 Hitpoints and no food do. The Hitpoints XP of the damage takes it
// past 40 on the way. Only elemental runes are bought, from Betty two streets away: her Mind, Chaos and Death runes, and
// Aubury's, were gone at every look on the public server. Mind runes are asked for only where a death took the tutorial's: no
// bolt opens without them, and hers come back one in 10 ticks, so it stands by her until there are enough.
import { TUTORIAL_GIFTS } from '@conductor/plans/lib/named';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { COMBAT_SPELL_NAMES, COMBAT_SPELLS } from '@conductor/lib/spells';
import { levelForXp, xpForLevel } from '@conductor/lib/xp';
import { BOLTS_FROM, MIND_BANK } from '@conductor/plans/fresh-knights';
import { deckAt, inArdougne, inEast, onIsland } from '@conductor/plans/lib/sail';
import { sailEast } from '@conductor/plans/lib/sail-east';
import { xpOf } from '@conductor/plans/lib/ironman';
import { F, upTo, walk } from '@conductor/plans/lib/phases';
import { shopping } from '@conductor/plans/lib/shelves';
import { wears } from '@conductor/plans/lib/view';
import castPen, { bestSpell, type SpellName } from '@conductor/tasks/cast-pen';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import wait from '@conductor/tasks/wait';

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
/** Mind runes to the first bolt, half as many again for the misses: fewer than the tutorial's 15. */
const mindsTo = (v: PlanView) =>
    v.level('Magic') < BOLTS_FROM
        ? Math.ceil((1.5 * Math.max(0, xpForLevel(BOLTS_FROM) - magic(v))) / PER['Mind rune'])
        : 0;
const lacksMinds = (v: PlanView) => v.inv('Mind rune') < mindsTo(v);
const fireStaff = (v: PlanView) => v.inv('Staff of fire') > 0 || wears(v, /^Staff of fire$/i);

/**
 * Elemental runes to end up with for the Mind and Chaos runes held, and the Mind runes without which no bolt opens. Once a visit has `looked`, the Water and Earth she lacked
 * are made up with Air and Fire.
 */
export function runesFor(v: PlanView, looked: boolean): Record<string, number> {
    const free = fireStaff(v) ? 'Fire rune' : undefined;
    // first in the list: the first coins are theirs
    const need: Record<string, number> = lacksMinds(v) ? { 'Mind rune': mindsTo(v) } : {};
    let xp = magic(v);
    for (const rare of ['Mind rune', 'Chaos rune'] as const) {
        const have = rare === 'Mind rune' ? Math.max(v.inv(rare), mindsTo(v)) : v.inv(rare);
        const n = Math.min(have, Math.ceil(Math.max(0, END - xp) / PER[rare]));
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
const short = (v: PlanView, looked: boolean) =>
    Object.entries(runesFor(v, looked)).flatMap(([item, n]) =>
        n > v.inv(item) ? [{ item, count: n - v.inv(item), minCount: 0 }] : [],
    );
const castable = (v: PlanView) => v.inv('Mind rune') + v.inv('Chaos rune') > 0;
/** Fresh from her counter with room to spare: what it lacked, her shelf lacked, so it is not asked for again. */
const looked = (v: PlanView) => v.last?.phase === 'betty' && v.free > 0;
const gifts = (v: PlanView) => TUTORIAL_GIFTS.filter(item => v.inv(item) > 0);
/** Slots for the runes to buy, and one over: a full pack would look like a bare shelf. */
const cramped = (v: PlanView) => {
    const kinds = new Set(short(v, false).map(b => b.item));
    return v.free <= [...kinds].filter(item => v.inv(item) === 0).length;
};
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
/** All she has of what is short, when it pays for a cast at all: the pack is cast empty, and she is asked again. */
const partly = (v: PlanView) => looked(v) && !lacksMinds(v) && bestSpell(v.state, COMBAT_SPELL_NAMES) !== undefined;
const stocked = (v: PlanView) => castable(v) && (short(v, true).length === 0 || partly(v));
/** At the bars the pack is cast empty first: the runes were counted from averages. */
const atBars = (v: PlanView) =>
    v.within({ ...CORRIDOR, radius: 1 }) && bestSpell(v.state, COMBAT_SPELL_NAMES) !== undefined;
const onFoot = (v: PlanView) => inEast(v) && v.floor === 0 && !trained(v);

export default definePlan({
    name: 'jail-magic',
    description: 'Magic 66 through the bars of Port Sarim jail on stolen Chaos runes, from 10 Hitpoints',
    until: trained,
    // Nothing to cast, and no shop has any: back to the Paladins (plans/more-chaos.ts).
    deadEnds: { 'no-casts': v => onFoot(v) && !castable(v) },
    progress: v => `${magic(v)}|${v.coins}|${v.runs('betty')}`,
    phases: [
        // plans/fresh-knights.ts left them there
        phase(
            bank,
            { area: MIND_BANK, withdraw: [upTo('Mind rune', 1_000)] },
            {
                name: 'take-mind-runes',
                // gone with a death, or cast: the Chaos runes go without
                optionalItems: ['Mind rune'],
                when: v =>
                    inArdougne(v) &&
                    !deckAt(2676, 2690, 3260, 3280)(v) &&
                    v.level('Magic') < BOLTS_FROM &&
                    v.inv('Mind rune') === 0 &&
                    v.bank('Mind rune') !== 0,
            },
        ),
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
                // others at every cell: it goes on asking for an hour
                maxFails: 40,
            },
        ),
        walk('to-jail', CORRIDOR, v => onFoot(v) && stocked(v), F(3), { tolerance: 0 }),
        phase(items, v => ({ drop: gifts(v).map(item => ({ item: `^${item}$`, count: 1 })) }), {
            name: 'room',
            when: v => onFoot(v) && cramped(v) && gifts(v).length > 0,
            obtains: [],
        }),
        // her Air gone, without which nothing is cast, or the Mind runes to the first bolt
        phase(wait, { ticks: 100 }, { name: 'betty-refill', when: v => onFoot(v) && castable(v) && looked(v) }),
        shopping(v => ({ npc: 'Betty', at: BETTY, patience: 0, buy: short(v, looked(v)) }), {
            name: 'betty',
            when: v => onFoot(v) && castable(v),
            obtains: ['Mind rune', 'Air rune', 'Fire rune', 'Water rune', 'Earth rune'],
            onFail: 'retry',
            maxFails: 4,
        }),
    ],
});
