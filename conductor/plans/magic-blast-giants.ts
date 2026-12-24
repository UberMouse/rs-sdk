// Magic 66 on the Edgeville Dungeon giants with whatever runes can be had: Varrock East bank (coins, food), Zaff (the
// staves, if any are on the shelf), Aubury, walk to Edgeville and down. Wind Strike to 13, then the strongest spell the
// pack has runes for: Wind Blast (Death, from 41), Fire Bolt (Chaos, from 35), else Fire Strike (Mind). No rune is
// required: other players empty the shelves. Mind comes back in 10 ticks, so it can always finish. The plan asks
// once and ends `runes-short`: the route sits the refill out logged out (lib/restock.ts) and starts it again at the counter.
import { DEATH_TROUT, fishHealing, leastFood } from '@conductor/lib/food';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { combatAtLeast, definePlan, phase } from '@conductor/lib/plan';
import { findSkill } from '@conductor/lib/util';
import { xpForLevel } from '@conductor/lib/xp';
import interact from '@conductor/tasks/interact';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { COMBAT_SPELLS, STAFF_RUNES } from '@conductor/lib/spells';
import { bankAt, F, flee, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot, pz, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import prayer from '@conductor/tasks/prayer';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { TROUT } from '@conductor/plans/lib/named';

const giants = { x: 3107, z: 9834, radius: 12 };
const eastBank = place('bank:varrock-east-bank').area(3);
const edgeBank = { x: 3094, z: 3492, radius: 3 };
const PROTECT = 'Protect from Melee' as const;
const PROTECT_LEVEL = 43;
const MIN_FOOD = 4;
const PACK_FOOD = 16;
// A combat phase ends at this much food, so some is left for the walk out.
const LEAVE_FOOD = 1;
// A shop visit that fails (a dear shelf) hands the turn on; only the give-up ends the plan.
const BUY_FAILS = 1000;
// The combat task fails after CASTS_PER_TARGET_LIMIT casts at one target, which splashes on a level-28 giant reach at
// low Magic in metal armour: the phase is run again, not skipped (skipped, no other phase applies and the plan ends).
const COMBAT_FAILS = 5;
/**
 * Coins for the leg. `MAGIC_COINS` covers Mind alone with a staff and every shelf at six times its base: one staff
 * 1,500, 231 Mind runes at 18, 453 Air runes at 24. With no staff to be had it is about 18,600, and the leg may end
 * short. `MAGIC_COINS_FULL` is a full shelf with both staves and
 * Death runes (measured 7,900 on
 * a fresh shelf, 10,700 and 11,600 after a few runs' buying). Neither is required: the plan buys what the coins it finds allow and stops at its dead end.
 */
export const MAGIC_COINS = 17_000;
export const MAGIC_COINS_FULL = 12_000;
/** Under this, no rare rune: Mind and its elements first. Above it, one rare rune for each so many coins over. */
const MIND_RESERVE = 6_000;
const PER_DEATH = 60;
const PER_CHAOS = 30;
/** The coins a second staff, then a first, are bought from. */
const BOTH_STAVES_COINS = 10_000;
const STAFF_COINS = 4_000;
/** Under this nothing is worth a visit. */
const MIN_COINS = 20;
/** Some 45 Fire Strikes: under this the bot asks again later rather than walk the 230 ticks to the giants and back. */
const TRIP_XP = 20_000;
const AUBURY = { x: 3253, z: 3402 };
/**
 * The most a rare rune is bought at: at a shelf others emptied it costs six times its base (Death 180, Chaos 90), for
 * less XP a coin than Mind and its Fire Strike. Mind has no cap: it is the way that can always finish.
 */
const DEATH_CAP = 100;
const CHAOS_CAP = 50;

const FIRE_XP = xpForLevel(13);
const BOLT_XP = xpForLevel(35);
/** Wind Bolt's level. */
const BOLT_1_XP = xpForLevel(17);
const BLAST_XP = xpForLevel(41);
const GOAL = 66;
const GOAL_XP = xpForLevel(GOAL);
/** XP a cast on these giants, 25x, damage and all; a little under what was measured (Wind Blast 911). */
const PER_CAST = { wind: 175, fire: 440, bolt: 800, blast: 890 };
/** Wind Strikes a level-1 start makes before Fire Strike, and some to spare. */
const STRIKE_SPARE = 10;

const foodN = (v: PlanView) => v.inv(leastFood(7));
const trained = (v: PlanView) => v.level('Magic') >= GOAL;
/** Salmon or the next better fish; Trout only for what those leave short, and never the ones Death Plateau takes. */
const fish = [
    { fill: leastFood(9), count: PACK_FOOD },
    { fill: leastFood(7), count: PACK_FOOD, leave: [{ item: TROUT, count: DEATH_TROUT }] },
];
const below = (v: PlanView) => pz(v) > 9000;
const farFromEast = (v: PlanView) => !nearSpot(v, eastBank, 25);

type Staff = 'Staff of air' | 'Staff of fire';
type Spell = 'Wind Strike' | 'Fire Strike' | 'Wind Bolt' | 'Fire Bolt' | 'Wind Blast';
const STAVES: Staff[] = ['Staff of fire', 'Staff of air'];
/** Strongest first. The last needs a Mind rune and air (or a Staff of air) alone, should the fire shelf be empty too. */
const SPELLS: Spell[] = ['Wind Blast', 'Fire Bolt', 'Wind Bolt', 'Fire Strike', 'Wind Strike'];
const has = (v: PlanView, staff: Staff) => v.inv(staff) > 0 || wears(v, new RegExp(`^${staff}$`, 'i'));
const xp = (v: PlanView) => findSkill(v.state, 'Magic')?.experience ?? 0;
const runesFor = (v: PlanView, spell: Spell, staff: Staff | undefined) =>
    Object.entries(COMBAT_SPELLS[spell].runes).every(
        ([rune, n]) => (staff !== undefined && STAFF_RUNES[staff] === rune) || v.inv(rune) >= n,
    );
/** The held staff to cast `spell` with: the first the pack's runes make it castable with, its own element first. */
export function staffFor(v: PlanView, spell: Spell): Staff | undefined {
    const order: Staff[] = spell.startsWith('Fire') ? STAVES : ['Staff of air', 'Staff of fire'];
    const held = order.filter(s => has(v, s));
    return held.find(s => runesFor(v, spell, s)) ?? held[0];
}
/** The strongest spell the level and the pack's runes allow, or none. */
export function spellFor(v: PlanView): Spell | null {
    const level = v.level('Magic');
    return SPELLS.find(s => level >= COMBAT_SPELLS[s].level && runesFor(v, s, staffFor(v, s))) ?? null;
}

const spare = (v: PlanView, per: number) => Math.floor(Math.max(0, v.coins - MIND_RESERVE) / per);
/** Rare runes still to buy, strongest first: each counts what the pack holds of the ones before it. */
const deathShort = (v: PlanView) =>
    Math.max(0, Math.ceil((GOAL_XP - Math.max(xp(v), BLAST_XP)) / PER_CAST.blast) - v.inv('Death rune'));
const chaosShort = (v: PlanView) =>
    Math.max(
        0,
        Math.ceil((GOAL_XP - Math.max(xp(v), BOLT_XP) - v.inv('Death rune') * PER_CAST.blast) / PER_CAST.bolt) -
            v.inv('Chaos rune'),
    );
/** The Mind casts left to make with what else is held: up to where Death or Chaos takes over, or all of it. */
function mindCasts(v: PlanView): number {
    const [death, chaos] = [v.inv('Death rune'), v.inv('Chaos rune')];
    const gate = death > 0 ? BLAST_XP : chaos > 0 ? BOLT_XP : GOAL_XP;
    const rest = GOAL_XP - xp(v) - death * PER_CAST.blast - chaos * PER_CAST.bolt;
    const casts = Math.max(0, Math.ceil(Math.max(gate - xp(v), rest) / PER_CAST.fire));
    return casts + (xp(v) < FIRE_XP ? STRIKE_SPARE : 0);
}
const mindShort = (v: PlanView) => Math.max(0, mindCasts(v) - v.inv('Mind rune'));
/** The fire runes for those Fire Strikes and Fire Bolts, as far as the air held goes. */
function fireFor(v: PlanView, strikes: number, bolts: number, airStaff: boolean): number {
    if (airStaff) return strikes * 3 + bolts * 4;
    const struck = Math.min(strikes, Math.floor(v.inv('Air rune') / 2));
    return struck * 3 + Math.min(bolts, Math.floor((v.inv('Air rune') - struck * 2) / 3)) * 4;
}
/** Air and fire runes the casts the pack holds rare runes for still need, with the staves held. */
export function elementShort(v: PlanView): { air: number; fire: number } {
    const strikes = Math.min(v.inv('Mind rune'), mindCasts(v));
    const [air, fire] = [has(v, 'Staff of air'), has(v, 'Staff of fire')];
    const blasts = xp(v) + strikes * PER_CAST.fire >= BLAST_XP ? v.inv('Death rune') : 0;
    const bolts = v.inv('Chaos rune');
    return {
        air: Math.max(0, (fire || !air ? strikes * 2 + bolts * 3 : 0) + (air ? 0 : blasts * 3) - v.inv('Air rune')),
        // Only for the casts the air held pays for: with no air staff and a bare shelf, fire alone casts nothing.
        fire: Math.max(0, (fire ? 0 : fireFor(v, strikes, bolts, air)) - v.inv('Fire rune')),
    };
}

const atCounter = (v: PlanView) => nearSpot(v, AUBURY, 8);
/** The Mind runes a new account holds: none it has bought. */
const NEW_MINDS = 15;
/** Under way: a restart buys on where it is. */
export const magicBegun = (v: PlanView) =>
    STAVES.some(s => has(v, s)) ||
    v.inv('Mind rune') > (xp(v) > 0 ? 0 : NEW_MINDS) ||
    v.inv('Chaos rune') + v.inv('Death rune') > 0 ||
    (atCounter(v) && v.coins >= MIN_COINS);
/** Ready to buy: from the bank, or a restart at the counter itself, which buys before anything else. */
const ready = (v: PlanView) =>
    v.runs('bank-east') + v.runs('to-giants') + v.runs('restock') > 0 ||
    (atCounter(v) && v.coins >= MIN_COINS && v.free >= 1 && foodN(v) >= MIN_FOOD);
/** The rare runes held finish the job. */
const covered = (v: PlanView) => mindShort(v) === 0;
/** Nothing left to ask Aubury for. */
const stocked = (v: PlanView) => covered(v) && elementShort(v).air === 0 && elementShort(v).fire === 0;
/**
 * The XP the Mind runes are good for on `air` Air runes, as Fire Strikes then Wind Strikes. One staff is worn at a
 * time: a Fire Strike takes the pack's Fire runes (Staff of air) or two of its Air (Staff of fire), or both.
 */
function strikeXp(v: PlanView, air: number): number {
    const [airStaff, fireStaff] = [has(v, 'Staff of air'), has(v, 'Staff of fire')];
    const [mind, fire] = [v.inv('Mind rune'), v.inv('Fire rune')];
    const onAir = airStaff ? Math.min(mind, Math.floor(fire / 3)) : 0;
    const paidAir = fireStaff || (!airStaff && fire >= 3) ? Math.floor(air / 2) : 0;
    const onFire = Math.min(mind - onAir, paidAir, fireStaff ? Infinity : Math.floor(fire / 3));
    const winds = Math.min(mind - onAir - onFire, airStaff ? Infinity : air - 2 * onFire);
    return (onAir + onFire) * PER_CAST.fire + winds * PER_CAST.wind;
}
/**
 * The XP the casts the pack can pay for are good for, elements and staffs counted. A rare rune counts only if the
 * Mind casts (and for Death the Chaos ones) get the level to where it can be cast; it then has the air first.
 */
function heldXp(v: PlanView): number {
    const airStaff = has(v, 'Staff of air');
    let air = v.inv('Air rune');
    const take = (runes: number, perAir: number) => {
        if (airStaff) return runes;
        const n = Math.min(runes, Math.floor(air / perAir));
        air -= n * perAir;
        return n;
    };
    const reach = xp(v) + strikeXp(v, air);
    const bolts = reach >= BOLT_1_XP ? take(v.inv('Chaos rune'), 2) : 0;
    const blasts = reach + bolts * PER_CAST.bolt >= BLAST_XP ? take(v.inv('Death rune'), 3) : 0;
    return blasts * PER_CAST.blast + bolts * PER_CAST.bolt + strikeXp(v, air);
}
/** Enough held to be worth the walk to the giants: all that is left, or a trip's worth. */
const worthATrip = (v: PlanView) => spellFor(v) !== null && heldXp(v) >= Math.min(TRIP_XP, GOAL_XP - xp(v));
/** Runes for a trip at six times their base, a staff held: what the leg may go on with. */
const TRIP_COINS = 3_000;
/**
 * The leg's coins are in its runes and staff, the bank's too (agility-99 banks the staff): they are not made up to the full
 * sum again. Not after a death that left the staff and nothing to cast or to buy it with.
 */
export const magicPaid = (v: PlanView): boolean => {
    const all: PlanView = { ...v, inv: item => v.inv(item) + (v.bank(item) ?? 0) };
    return magicBegun(all) && (v.coins + (v.bank('Coins') ?? 0) >= TRIP_COINS || worthATrip(all));
};
/** A shopping round begins with the plan and with each trip to the giants. */
const round = (v: PlanView) => v.runs('to-giants');
/** Time for the shop: nothing to cast, the first trip, or at the counter and still short. */
const shopping = (v: PlanView) =>
    !trained(v) &&
    !below(v) &&
    ready(v) &&
    (v.runs('to-giants') === 0 || spellFor(v) === null || (atCounter(v) && !stocked(v)));
/** Too few runes to be worth the walk, asked once the buys are through: the dead end. */
const stranded = (v: PlanView) => !trained(v) && !below(v) && ready(v) && !worthATrip(v);

/** One line of Aubury's shelf, once a round, taking what there is. */
const rune = (name: string, item: string, short: (v: PlanView) => number, cap?: number) => {
    const asked = (v: PlanView) => `${name}@${round(v)}`;
    return phase(
        shop,
        (v: PlanView) => ({
            npc: 'Aubury',
            at: AUBURY,
            buy: [{ item, count: Math.max(1, short(v)), minCount: 0, ...(cap && { maxUnitPrice: cap }) }],
        }),
        {
            name,
            when: v =>
                shopping(v) && short(v) > 0 && v.coins > 0 && v.count(asked(v)) === 0 && v.count(`${name}:dear`) === 0,
            // The shop buys one before it knows the price: a shelf over the cap is not asked again, as a rare rune
            // comes back too slowly for its price to fall in this run.
            counts: ({ code }, v) => [asked(v), ...(code === 'price-stop' ? [`${name}:dear`] : [])],
            ...F(BUY_FAILS),
        },
    );
};
/** 2 in 128 a giant: kept for the Runecraft loop, which then skips the Guards (plans/body-talisman.ts). */
const LOOT = ['Body talisman'];
const fighting = {
    target: 'Hill giant',
    skill: 'Magic',
    food: fishHealing(7),
    eatBelow: 0.5,
    buryBones: true,
    loot: LOOT,
    area: giants,
} as const;
/**
 * From Prayer 43 the giants' blows are all turned (they only hit in melee), flicked at no points: an account with the
 * opening's Defence 1 and 32 Hitpoints otherwise runs out of food and walks out to restock.
 * It stays on from one spell's phase to the next: switched off by the one and on by the other it was off for 5 ticks,
 * 4 times a leg, with the giant still hitting (up to 8 Hitpoints lost of 32, 2026-12-23).
 */
const protect = (v: PlanView) =>
    // combat refuses a prayer with no points left, though the flick spends none
    v.level('Prayer') >= PROTECT_LEVEL && v.state.prayers.prayerPoints > 0
        ? { prayers: [PROTECT], flick: PROTECT, keepPrayersOn: 'next-fight' as const }
        : ({} as const);
const protectedNow = (v: PlanView) => prayerActive(v.state, prayerIndex(PROTECT)!);
const canCast = (v: PlanView) => !trained(v) && foodN(v) >= MIN_FOOD && below(v);
const lowFood = (v: PlanView) => foodN(v) <= LEAVE_FOOD;
/** The staff the next spell is cast with lies in the pack: wielded before the fight. */
const wantsStaff = (v: PlanView) => {
    const spell = spellFor(v);
    const staff = spell && staffFor(v, spell);
    return !!staff && !wears(v, new RegExp(`^${staff}$`, 'i')) && v.free >= 1;
};
const RUNES = ['Death rune', 'Chaos rune', 'Mind rune', 'Air rune', 'Fire rune'];
const KEEP = ['Coins', ...RUNES, ...STAVES, ...TELEPORT_KIT];

/** One phase a spell: it ends when the runes or the level make another one the best. */
const casting = (name: string, spell: Spell) =>
    phase(
        combat,
        (v: PlanView) => {
            const staff = staffFor(v, spell);
            return { ...fighting, ...protect(v), spell, ...(staff && { weapon: staff }) };
        },
        {
            name,
            when: v => spellFor(v) === spell && canCast(v),
            until: v => trained(v) || lowFood(v) || spellFor(v) !== spell,
            onFail: 'retry',
            maxFails: COMBAT_FAILS,
        },
    );

export default definePlan({
    name: 'magic-blast-giants',
    healAtBank: true,
    description:
        'Magic 66 from 1 on the Edgeville Dungeon giants with the runes the shops have: Wind Strike, then Fire Strike, Fire Bolt or Wind Blast by the runes held. Ends short (dead end runes-short) when none can be had',
    // The combat task refuses the level-28 giants below combat 23.
    requires: combatAtLeast(23),
    bankNeeds: [
        { item: 'Coins', count: MAGIC_COINS, optional: true },
        { item: leastFood(7), count: MIN_FOOD },
    ],
    // With a staff or runes held part of the coins is spent: a restart goes on with the rest.
    needsUnless: v => STAVES.some(s => has(v, s)) || v.inv('Mind rune') + v.inv('Death rune') > 0,
    // Not met among the giants: a run that ended there would leave the bot standing in the fight.
    until: v => trained(v) && !below(v),
    deadEnds: { 'runes-short': stranded },
    // A round at a bare shelf is a few phases that may change nothing.
    maxIdlePhases: 12,
    progress: v => [Math.floor(xp(v) / 1000), ...RUNES.map(r => v.inv(r)), foodN(v), below(v)].join('|'),
    phases: [
        // Wielded on the surface: the giants attack a low-level bot on arrival and `interact` refuses in combat.
        phase(
            interact,
            (v: PlanView) => ({
                target: 'item' as const,
                name: `^${staffFor(v, spellFor(v)!)!}$`,
                option: '^wield',
            }),
            { name: 'wield-staff', when: v => !below(v) && wantsStaff(v) },
        ),
        // Above ground only, for a run started with it on. Below, the walk out takes the fight with the prayer still on
        // (unflicked, a point in about 5 ticks, and nothing here recharges), and the runner switches it off behind it: a
        // phase in between would have the fight waited out, on the last of the food.
        phase(prayer, { off: [PROTECT] }, { name: 'protect-off', when: v => !below(v) && protectedNow(v) }),
        casting('strike', 'Wind Strike'),
        casting('fire-strike', 'Fire Strike'),
        casting('wind-bolt', 'Wind Bolt'),
        casting('bolt', 'Fire Bolt'),
        casting('cast', 'Wind Blast'),
        // The giants attack on sight and only a fleeing travel starts in combat: with too little food or runes to fight
        // on, get out before a bank or shop phase is chosen among them. Retried: skipped, one of those would be.
        flee(
            'leave-giants',
            { x: edgeBank.x, z: edgeBank.z, level: 0 },
            v => below(v) && (trained(v) || foodN(v) < MIN_FOOD || spellFor(v) === null),
            { onFail: 'retry', maxFails: 3 },
        ),
        phase(
            shop,
            // The fire staff first: with Mind alone it saves the most. The air staff saves more with Death runes there.
            (v: PlanView) => ({
                npc: 'Zaff',
                at: { x: 3203, z: 3433 },
                buy: STAVES.slice(0, v.coins >= BOTH_STAVES_COINS ? 2 : 1).map(item => ({
                    item,
                    count: 1,
                    minCount: 0,
                })),
            }),
            {
                name: 'zaff',
                when: v =>
                    shopping(v) &&
                    // a restart at Aubury's counter asks him first
                    v.runs('bank-east') > 0 &&
                    v.runs('zaff') === 0 &&
                    v.coins >= STAFF_COINS &&
                    !STAVES.some(s => has(v, s)),
                ...F(2),
            },
        ),
        rune('buy-death', 'Death rune', v => Math.min(deathShort(v), spare(v, PER_DEATH)), DEATH_CAP),
        rune('buy-chaos', 'Chaos rune', v => Math.min(chaosShort(v), spare(v, PER_CHAOS)), CHAOS_CAP),
        rune('buy-mind', 'Mind rune', mindShort),
        rune('buy-air', 'Air rune', v => elementShort(v).air),
        rune('buy-fire', 'Fire rune', v => elementShort(v).fire),
        // Below the buys: one still short with enough for a trip restocks and goes.
        bankAt(
            'restock',
            edgeBank,
            { keep: KEEP, take: fish },
            v => !below(v) && worthATrip(v) && (foodN(v) < MIN_FOOD || v.free < 1),
        ),
        walk(
            'to-giants',
            { x: 3107, z: 9834 },
            v =>
                ready(v) &&
                // only for a trip's worth: a few runes would walk it there without end
                worthATrip(v) &&
                !trained(v) &&
                foodN(v) >= MIN_FOOD &&
                !below(v),
            undefined,
            {
                tolerance: 6,
                waypoints: [
                    { x: 3200, z: 3430 },
                    { x: 3100, z: 3440 },
                ],
            },
        ),
        // The dead end is asked once the plan stands still.
        phase(wait, { ticks: 1 }, { name: 'runes-short', when: stranded }),
        bankAt(
            'bank-east',
            eastBank,
            {
                keep: KEEP,
                take: [
                    upTo('Coins', MAGIC_COINS),
                    ...RUNES.map(r => upTo(r, 1000)),
                    ...STAVES.map(s => upTo(s, 1)),
                    ...fish,
                ],
            },
            v => !ready(v) && !farFromEast(v),
        ),
        walk('to-varrock', { x: 3254, z: 3418 }, v => !ready(v) && farFromEast(v), undefined, {
            tolerance: 3,
            waypoints: [
                { x: 3253, z: 3290 },
                { x: 3260, z: 3335 },
                { x: 3260, z: 3400 },
            ],
        }),
    ],
});
