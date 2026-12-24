// Magic 66 from 1 with no rune shop: Chaos runes from the pockets of the Paladins in East Ardougne castle (two and 80
// coins each, Thieving 70), cast as bolts at the same Paladins. For when other players empty Aubury's shelf
// (plans/magic-blast-giants.ts is the way with a full one).
//
// The first levels take the Mind runes the tutorial gives (15). Fire Bolt, from 35, takes the Fire runes on a Staff of
// air or the Air runes on a Staff of fire; with neither left the Staff of air casts Wind Bolt, for more Chaos runes.
// No stall is robbed: that is what sets a Paladin on a thief (stalls/stealing.rs2). A failed pocket costs 3 Hitpoints
// and the stun, no fight (thieving.rs2 fail_pick_pocket).
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { isAttacked } from '@conductor/lib/interrupts';
import { DEATH_TROUT, fishHealing, leastFood } from '@conductor/lib/food';
import type { PaceSpec } from '@conductor/lib/pace';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { COMBAT_SPELLS, STAFF_RUNES } from '@conductor/lib/spells';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { levelForXp, xpForLevel } from '@conductor/lib/xp';
import { owned, xpOf } from '@conductor/plans/lib/ironman';
import { TROUT } from '@conductor/plans/lib/named';
import { bankAt, flee, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot, px, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import prayer from '@conductor/tasks/prayer';
import interact from '@conductor/tasks/interact';
import thieving from '@conductor/tasks/thieving';
import wait from '@conductor/tasks/wait';

const GOAL = 66;
const GOAL_XP = xpForLevel(GOAL);
/**
 * The castle's first floor, its south-east room: five Paladins, spawns x 2581-2587, z 3286-3291, each wandering 2 tiles,
 * so one is always up while another is back in 100 ticks. The lone one behind the door west of it (2578, 3285) is left out:
 * with him in the area the fights stayed in his room and stood 100 ticks after each kill. On the public server nobody was
 * on this floor and about 40 players on the ground floor below (world feed, 2026-12-23).
 */
const HALL = { x: 2585, z: 3289, radius: 5, level: 1 };
/** Five more behind the level-61 lock on the same floor: the walk picks it. For when the hall's are all in others' fights. */
const NORTH = { x: 2584, z: 3304, radius: 5, level: 1 };
/** The hill giants of magic-blast-giants, for when both rooms are taken: the runes held are cast there. */
const GIANTS = { x: 3107, z: 9834, radius: 12 };
/** By the stairs, two doors from the hall: the Paladin that followed has let go by here (played six times, 8 to 16 ticks). */
const STAIRS = { x: 2572, z: 3291, level: 1 };
const northBank = place('bank:ardougne-north-bank');
/** Between that bank and the castle. */
const altar = place('altar:east-ardougne');
const EDGEVILLE = { x: 3094, z: 3492, radius: 4 };
/** East of this White Wolf Mountain, whose wolves hunt the bot, is still to cross. */
const MOUNTAIN_WEST = 2820;
/** East of this a bank is nearer than the mountain. */
const MOUNTAIN_EAST = 2900;
/** With less than this it neither casts, steals nor stays among the giants: the last one is for the way to the bank. */
const MIN_FOOD = 2;
/** The mountain costs a bot of 32 Hitpoints and Defence 1 some 16 in four hits, either way; what is left is for the other side. */
const CROSSING_FOOD = MIN_FOOD + 4;
/**
 * 65 pockets cost 156 Hitpoints (52 catches, played), which 17 Tuna did not cover: a second trip to the bank, 140 ticks.
 * The four runes, the coins and the second staff need the other slots.
 */
const PACK_FOOD = 20;
/** Chaos runes stolen over the count, so an unlucky run of splashes does not end in a fight with none left. */
const SPARE = 6;
const PROTECT = 'Protect from Melee' as const;
const PROTECT_LEVEL = 43;
const FAILS = 5;

export const AIR_STAFF = 'Staff of air';
export const FIRE_STAFF = 'Staff of fire';
export const STAVES = [AIR_STAFF, FIRE_STAFF] as const;
type Staff = (typeof STAVES)[number];
type Spell = 'Wind Strike' | 'Fire Strike' | 'Wind Bolt' | 'Fire Bolt';
/**
 * XP a cast at a Paladin, 25x: the spell's own, which a splash pays too, and 50 a point of damage at the chance to hit
 * his -10 magic defence. Computed (player_combat.rs2 player_npc_hit_roll), a little under for the hits a kill cuts short.
 */
const PER_CAST: Record<Spell, number> = { 'Wind Strike': 165, 'Fire Strike': 440, 'Wind Bolt': 510, 'Fire Bolt': 810 };

interface Held {
    mind: number;
    chaos: number;
    air: number;
    fire: number;
    /** The staffs held, the worn one first: a change of staff costs a tick. */
    staves: Staff[];
}
export interface Cast {
    spell: Spell;
    staff?: Staff;
}
const RUNE_KEYS = { 'Mind rune': 'mind', 'Chaos rune': 'chaos', 'Air rune': 'air', 'Fire rune': 'fire' } as const;
const RUNES = Object.keys(RUNE_KEYS) as (keyof typeof RUNE_KEYS)[];

/** What one cast takes from the pack. */
const cost = ({ spell, staff }: Cast): [keyof typeof RUNE_KEYS, number][] =>
    (Object.entries(COMBAT_SPELLS[spell].runes) as [keyof typeof RUNE_KEYS, number][]).filter(
        ([rune]) => staff === undefined || STAFF_RUNES[staff] !== rune,
    );
const pays = (h: Held, c: Cast) => cost(c).every(([rune, n]) => h[RUNE_KEYS[rune]] >= n);
/**
 * The first staff held the pack's runes make `spell` castable with, or none worn at all. The Staff of air casts the Wind
 * spells for nothing but the Mind or Chaos rune, so it goes first for those.
 */
const castOf = (h: Held, spell: Spell): Cast | undefined => {
    const staves = spell.startsWith('Wind') ? STAVES.filter(s => h.staves.includes(s)) : h.staves;
    return (staves.length > 0 ? staves.map(staff => ({ spell, staff })) : [{ spell }]).find(c => pays(h, c));
};

/**
 * The next cast: the Mind runes up to Fire Bolt's level, where a Fire Strike pays nearly what a Wind Bolt does and spares
 * a Chaos rune; then the best bolt. None when the runes or the level allow none.
 */
export function nextCast(h: Held, level: number): Cast | undefined {
    const order: Spell[] =
        level < COMBAT_SPELLS['Fire Bolt'].level
            ? ['Fire Strike', 'Wind Strike', 'Wind Bolt']
            : ['Fire Bolt', 'Wind Bolt', 'Fire Strike'];
    for (const spell of order) {
        const cast = level >= COMBAT_SPELLS[spell].level ? castOf(h, spell) : undefined;
        if (cast) return cast;
    }
    return undefined;
}

/** XP of a strike that splashes: the server pays it before it rolls the hit (player_magic.rs2 pvm_spell_cast; played). */
const SPLASH = { 'Wind Strike': 137.5, 'Fire Strike': 287.5 } as const;
/** The runes held reach Wind Bolt's level should every strike splash: no pocket is picked before that is so. */
export function boltsCertain(held: Held, xp: number): boolean {
    const h = { ...held, chaos: 0 };
    let at = xp;
    while (levelForXp(at) < COMBAT_SPELLS['Wind Bolt'].level) {
        const c = nextCast(h, levelForXp(at));
        if (!c) return false;
        for (const [rune, n] of cost(c)) h[RUNE_KEYS[rune]] -= n;
        at += SPLASH[c.spell as keyof typeof SPLASH];
    }
    return true;
}

/** The Chaos runes the way to 66 takes with the other runes held, or null when no number of them gets there. */
export function chaosNeeded(held: Held, xp: number): number | null {
    const h = { ...held, chaos: Infinity };
    let used = 0;
    for (let at = xp; at < GOAL_XP;) {
        const cast = nextCast(h, levelForXp(at));
        if (!cast) return null;
        for (const [rune, n] of cost(cast)) {
            if (rune === 'Chaos rune') used += n;
            else h[RUNE_KEYS[rune]] -= n;
        }
        at += PER_CAST[cast.spell];
    }
    return used;
}

const worn = (v: PlanView, staff: Staff) => wears(v, new RegExp(`^${staff}$`, 'i'));
const held = (v: PlanView): Held => ({
    mind: v.inv('Mind rune'),
    chaos: v.inv('Chaos rune'),
    air: v.inv('Air rune'),
    fire: v.inv('Fire rune'),
    staves: STAVES.filter(s => worn(v, s) || v.inv(s) > 0).sort((a, b) => Number(worn(v, b)) - Number(worn(v, a))),
});
/** What the account has for the casts, the bank's included. */
export const kitHeld = (v: PlanView): Held => ({
    mind: owned(v, 'Mind rune'),
    chaos: owned(v, 'Chaos rune'),
    air: owned(v, 'Air rune'),
    fire: owned(v, 'Fire rune'),
    staves: STAVES.filter(s => worn(v, s) || owned(v, s) > 0),
});
const xp = (v: PlanView) => xpOf(v, 'Magic');
/** The staffs and runes owned reach 66 with Chaos runes from the pockets: the plan has no dead end ahead. */
export const kitReady = (v: PlanView, kit = kitHeld(v)) => chaosNeeded(kit, xp(v)) !== null;
const certain = (v: PlanView) => boltsCertain(held(v), xp(v));
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
const cast = (v: PlanView) => (trained(v) ? undefined : nextCast(held(v), v.level('Magic')));
const needed = (v: PlanView) => chaosNeeded(held(v), xp(v));
const short = (v: PlanView) => (needed(v) ?? 0) - v.inv('Chaos rune');

const foodN = (v: PlanView) => v.inv(leastFood(7));
const atHall = (v: PlanView) => nearSpot(v, HALL, HALL.radius, HALL.level);
const inNorth = (v: PlanView) => nearSpot(v, NORTH, NORTH.radius, NORTH.level);
/** Among the giants, or on their dungeon's ladder. */
const atGiants = (v: PlanView) => v.within({ x: GIANTS.x, z: GIANTS.z, radius: 40 });
/** In one of the rooms it casts in, where a Paladin or giant may be on it. */
export const inRoom = (v: PlanView) => atHall(v) || inNorth(v) || atGiants(v);
const atBank = (v: PlanView) => nearSpot(v, northBank.stand, 8, 0) || nearSpot(v, EDGEVILLE, 8, 0);
const west = (v: PlanView) => px(v) < MOUNTAIN_WEST;
const attacked = (v: PlanView) => isAttacked(v.state);
/** The pack was put in order at the Ardougne bank, this run or (in the hall with food) by the one before a restart. */
const packed = (v: PlanView) => v.runs('pack') > 0 || (inRoom(v) && foodN(v) >= MIN_FOOD);

const KEEP = ['Coins', ...RUNES, ...STAVES, ...TELEPORT_KIT];
const take = [
    ...RUNES.map(r => upTo(r, 1000)),
    ...STAVES.map(s => upTo(s, 1)),
    // the weakest first: a catch costs 3. Never the Trout Death Plateau takes.
    { fill: leastFood(9), count: PACK_FOOD },
    { fill: leastFood(7), count: PACK_FOOD, leave: [{ item: TROUT, count: DEATH_TROUT }] },
];

/** The phases that cast: once begun, the runes are cast to the last before more are stolen. */
const CASTS: Cast[] = (['Wind Strike', 'Fire Strike', 'Wind Bolt', 'Fire Bolt'] as const).flatMap(spell => [
    ...STAVES.map(staff => ({ spell, staff })),
    { spell },
]);
const nameOf = ({ spell, staff }: Cast) =>
    `${spell} ${staff ?? 'no staff'}`.toLowerCase().replaceAll(' of ', ' ').replaceAll(' ', '-');
const CAST_NAMES = CASTS.map(nameOf);
const castName = (v: PlanView) => {
    const c = cast(v);
    return c && nameOf(c);
};
const MOVES = ['to-north', 'to-giants', 'to-hall'];
const casting = (v: PlanView) =>
    short(v) <= 0 ||
    !certain(v) ||
    attacked(v) ||
    inNorth(v) ||
    atGiants(v) ||
    [...CAST_NAMES, ...MOVES].includes(v.last?.phase ?? '');
/** The last cast phase failed with other players about: every target was in their fights. The runes go to the next place. */
const crowdedOut = (v: PlanView) =>
    !attacked(v) &&
    v.last?.status === 'failed' &&
    CAST_NAMES.includes(v.last.phase) &&
    v.state.nearbyPlayers.length > 0;
/** Magic XP a tick in the hall with nobody else there (played three times, 2,126 ticks). */
const ALONE = { 'Wind Strike': 22, 'Fire Strike': 83, 'Wind Bolt': 101, 'Fire Bolt': 167 } as const;
/**
 * All the casts take some 800 ticks and the next room is 50 away. Alone a window of 300 lost 16 ticks at most on bolts and 79 on
 * the first strikes; among 3 to 5 rivals, at a third of the pace, 120 were gone at once.
 */
const SLOW = { window: 300, lost: 120 };
const paceOf = (room: typeof HALL, spell: Cast['spell']): PaceSpec => ({
    key: `paladins ${room === HALL ? 'hall' : 'north'}: ${spell}`,
    skill: 'Magic',
    unit: { xp: ALONE[spell], ticks: 1 },
    slow: SLOW,
    target: 'Paladin',
    area: room,
});
/** Other players hold the room, by its pace at the spell now due: remembered for two hours, so nothing goes back to it to cast. */
const crowdIn = (v: PlanView, room: typeof HALL) => {
    const next = cast(v);
    return next && v.outpaced(paceOf(room, next.spell));
};
/** The wolves of White Wolf Mountain hunt the bot: the fish for it, in the pack or to be had at the bank (unread: perhaps). */
const canCross = (v: PlanView) => {
    const banked = v.bank(leastFood(7));
    return banked === undefined || foodN(v) + banked - Math.min(v.bank(TROUT) ?? 0, DEATH_TROUT) >= CROSSING_FOOD;
};
/** From the castle to the giants (played, 444). */
const GIANTS_WAY = 450;
/** What is left to cast goes faster in the next place, the way there counted. Not in the middle of a fight. */
const tooSlow = (v: PlanView): boolean => {
    if (attacked(v) || v.lastFailed(...MOVES)) return false;
    if (atHall(v) && crowdIn(v, HALL)) return crowdIn(v, NORTH) === undefined || giantsPay(v, HALL);
    return inNorth(v) && giantsPay(v, NORTH);
};
const giantsPay = (v: PlanView, room: typeof HALL) => {
    const crowd = crowdIn(v, room);
    // Once round, the giants were taken too: a room that pays a little is better than the walk back to them.
    if (!crowd || !canCross(v) || v.runs('to-hall') > 0) return false;
    const left = GOAL_XP - xp(v);
    return crowd.measured === 0 || left / crowd.measured > GIANTS_WAY + left / ALONE['Fire Bolt'];
};
/** The room is to be left for the next one. */
const leaves = (v: PlanView) => crowdedOut(v) || (castsOn(v) && tooSlow(v));
/** With runes to cast and food, the giants are where it stays. */
const staysAtGiants = (v: PlanView) => atGiants(v) && cast(v) !== undefined && foodN(v) >= MIN_FOOD && !drained(v);
const move = (
    name: (typeof MOVES)[number],
    to: { x: number; z: number; level: number },
    when: (v: PlanView) => boolean,
    opts: { forgetsPace?: boolean } = {},
) => walk(name, to, v => leaves(v) && when(v), { onFail: 'continue', maxFails: FAILS, ...opts }, { tolerance: 2 });

/** The flick spends no points, but `combat` refuses a prayer at none, and at Defence 1 nobody casts here without it. */
const MIN_POINTS = 5;
const drained = (v: PlanView) => v.state.prayers.prayerPoints < MIN_POINTS;
/**
 * The casts to 66 took 22 points on the public server, half of them under the level-ups of the first two spells, whose
 * pages leave no tick for the flick. The altar is 9 tiles off the way from the bank to the castle; from the hall it is a
 * trip of 160 ticks (played).
 */
const POINTS_FOR_ALL = 25;
const praysFirst = (v: PlanView) => !inRoom(v) && v.state.prayers.prayerPoints < POINTS_FOR_ALL;
/**
 * The Paladins hit in melee alone, up to 8: flicked, the prayer turns every blow. It stays up into the next cast phase, which
 * would each leave it off for 4 or 5 ticks with the Paladin still hitting, and is off at the end of any other run: a walk
 * out of 250 ticks is longer than 47 points last unflicked. `prayer-off` is for a run begun with it on.
 */
const protect = { prayers: [PROTECT], flick: PROTECT, keepPrayersOn: 'next-fight' as const };

const praying = (v: PlanView) => prayerActive(v.state, prayerIndex(PROTECT)!);
/** The next phase casts where the bot stands. */
const castsOn = (v: PlanView) =>
    inRoom(v) && cast(v) !== undefined && casting(v) && foodN(v) >= MIN_FOOD && !drained(v);

/** Pack and bank together do not get there: said before the walk to Ardougne. */
const hopeless = (v: PlanView) => !trained(v) && !inRoom(v) && v.bank('Coins') !== undefined && !kitReady(v);

export default definePlan({
    name: 'magic-paladins',
    healAtBank: true,
    description:
        'Magic 66 from 1 without a rune shop: Chaos runes picked from the Paladins of East Ardougne castle, cast at them ' +
        'as Fire and Wind Bolts; the first levels on the Mind runes held',
    requires: {
        'Thieving 70+': v => v.level('Thieving') >= 70,
        'Protect from Melee (Prayer 43)': v => v.level('Prayer') >= PROTECT_LEVEL,
        // the combat task refuses the level-62 Paladins to a weaker account
        'combat level 57+': v => v.combatLevel >= 57,
    },
    bankNeeds: [
        { item: leastFood(7), count: MIN_FOOD },
        ...[...RUNES, ...STAVES].map(item => ({ item, count: 1, optional: true })),
    ],
    needsUnless: v => foodN(v) >= MIN_FOOD,
    until: v => trained(v) && atBank(v) && !attacked(v) && v.state.inventory.length === 0,
    // Nothing to begin with (under 17 with no Mind rune), or no air for a bolt. With too few Mind runes to be sure of 17 they
    // are cast before the first pocket.
    deadEnds: { 'no-cast': v => hopeless(v) || (packed(v) && !trained(v) && needed(v) === null) },
    maxIdlePhases: 12,
    progress: v => [Math.floor(xp(v) / 1000), ...RUNES.map(r => v.inv(r)), foodN(v)].join('|'),
    phases: [
        // Out of the fight before a bank, or a pocket the server refuses for 8 ticks after a blow.
        flee(
            'leave-hall',
            STAIRS,
            v =>
                (atHall(v) || inNorth(v)) &&
                attacked(v) &&
                (cast(v) === undefined || foodN(v) < MIN_FOOD || drained(v)),
            { onFail: 'retry', maxFails: FAILS },
            { tolerance: 1 },
        ),
        flee(
            'leave-giants',
            { x: EDGEVILLE.x, z: EDGEVILLE.z, level: 0 },
            v => atGiants(v) && attacked(v) && !staysAtGiants(v),
            { onFail: 'retry', maxFails: FAILS },
            { tolerance: 3 },
        ),
        phase(prayer, { off: [PROTECT] }, { name: 'prayer-off', when: v => praying(v) && !attacked(v) && !castsOn(v) }),
        bankAt('end-bank', northBank.area(4), { keep: [] }, v => trained(v) && west(v)),
        bankAt('end-bank-east', EDGEVILLE, { keep: [] }, trained),
        // Every Paladin or giant in another player's fight: on to the next place, and round again.
        move('to-north', NORTH, atHall),
        bankAt(
            'giants-food',
            northBank.area(4),
            { keep: KEEP, take },
            v => inNorth(v) && foodN(v) < CROSSING_FOOD && canCross(v) && leaves(v),
        ),
        walk(
            'to-giants',
            { ...GIANTS, level: 0 },
            v => foodN(v) >= CROSSING_FOOD && (v.lastDone('giants-food') || (inNorth(v) && leaves(v))),
            { onFail: 'continue', maxFails: FAILS },
            { tolerance: 2 },
        ),
        phase(wait, { ticks: 1 }, { name: 'no-kit', when: hopeless }),
        // The wolves of the mountain: food for the way, and the staffs and runes, from the nearest bank.
        bankAt(
            'crossing-food',
            undefined,
            { keep: KEEP, take },
            v =>
                foodN(v) < CROSSING_FOOD &&
                px(v) > MOUNTAIN_EAST &&
                (!staysAtGiants(v) || leaves(v)) &&
                v.runs('crossing-food') <= v.runs('to-giants'),
        ),
        // Some 900 ticks after the rooms were left: whoever was in them says nothing of who is now.
        move('to-hall', HALL, atGiants, { forgetsPace: true }),
        walk(
            'to-ardougne',
            { x: northBank.stand.x, z: northBank.stand.z, level: 0 },
            v => !west(v) && !staysAtGiants(v),
            { onFail: 'retry', maxFails: FAILS, forgetsPace: true },
            { tolerance: 4 },
        ),
        bankAt('pack', northBank.area(4), { keep: KEEP.filter(i => i !== 'Coins'), take }, v => !packed(v)),
        bankAt('restock', northBank.area(4), { keep: KEEP, take }, v => foodN(v) < MIN_FOOD),
        phase(
            interact,
            { target: 'loc', name: '^Altar$', option: '^Pray', at: altar.at({ tolerance: 2 }), expect: 'recharge' },
            { name: 'pray', when: v => !trained(v) && (drained(v) || praysFirst(v)), onFail: 'retry', maxFails: FAILS },
        ),
        ...CASTS.map(c =>
            phase(
                combat,
                (v: PlanView) => ({
                    ...(atGiants(v)
                        ? { target: 'Hill giant', area: GIANTS }
                        : { target: 'Paladin', area: inNorth(v) ? NORTH : HALL }),
                    skill: 'Magic' as const,
                    // A Paladin hemmed in by players stands facing one of them in nobody's fight, and shows as busy: attacked all the same.
                    lone: true,
                    food: fishHealing(7),
                    eatBelow: 0.6,
                    spell: c.spell,
                    ...(c.staff && { weapon: c.staff }),
                    ...protect,
                }),
                {
                    name: nameOf(c),
                    when: v => castName(v) === nameOf(c) && casting(v),
                    until: v =>
                        castName(v) !== nameOf(c) ||
                        foodN(v) < MIN_FOOD ||
                        drained(v) ||
                        // to the next room; and nobody casts in a room known to be full
                        tooSlow(v),
                    pace: v => (atGiants(v) ? undefined : paceOf(inNorth(v) ? NORTH : HALL, c.spell)),
                    onFail: 'retry',
                    maxFails: FAILS,
                },
            ),
        ),
        phase(
            thieving,
            { npc: 'Paladin', area: HALL, food: fishHealing(7), eatBelow: 0.5 },
            {
                name: 'steal',
                when: v => needed(v) !== null && short(v) > 0,
                until: v => short(v) <= -SPARE || foodN(v) < MIN_FOOD,
                // A stun landing with an eat discards it, and the low-HP guard then fails the run: run it again, to eat.
                onFail: 'retry',
                maxFails: FAILS,
            },
        ),
        // The dead end is asked once the plan stands still.
        phase(wait, { ticks: 1 }, { name: 'no-cast', when: v => needed(v) === null }),
    ],
});
