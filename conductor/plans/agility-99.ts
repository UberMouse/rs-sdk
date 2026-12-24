// Draynor bank (stash tools/logs) -> gnome course to 52 -> Edgeville, bank food -> Wilderness course to 99,
// then walk back out to Edgeville. A bot already at 52 or more (a quest XP pick) goes straight to the Wilderness.
import { fishHealing, foodOf, PLAIN_FOOD } from '@conductor/lib/food';
import { WILDERNESS } from '@conductor/actions/courses';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { LOW_HP_FRACTION } from '@conductor/lib/threat';
import { ICE_PLATEAU_WAY } from '@conductor/lib/way';
import { isInWilderness } from '@conductor/lib/wilderness';
import { exact } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import type { EndedRun } from '@conductor/lib/task';
import { EARLY_ARMOUR } from '@conductor/plans/lib/named';
import { bankAt, flee, unequipAll, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import agility from '@conductor/tasks/agility';
import eat from '@conductor/tasks/eat';

const FOOD = foodOf(10);
const NAMES = fishHealing(10);
const DOOR = { x: 2998, z: 3915 };
const GNOME = { x: 2474, z: 3436 };
const EDGEVILLE = { x: 3094, z: 3492 };
const DRAYNOR = { x: 3092, z: 3243, radius: 5 };
/** The Wilderness course's level. */
const WILD_LEVEL = 52;
const food = (v: PlanView) => v.inv(FOOD);
const agl = (v: PlanView) => v.level('Agility');
const low = (v: PlanView) => agl(v) < WILD_LEVEL;
const inWild = (v: PlanView) => {
    const p = v.state.player;
    return !!p && isInWilderness(p.level, p.worldX, p.worldZ);
};
/** Inside the course's compound, or in its pit cave (whose ladder leads back into it). */
const inCompound = (v: PlanView) => {
    const p = v.state.player;
    return !!p && !!WILDERNESS.closed?.holds({ x: p.worldX, z: p.worldZ, level: p.level });
};
/** At the course: the compound, or the door, ridge and wolf field south of it. */
const atWild = (v: PlanView) => inCompound(v) || nearSpot(v, DOOR, 14);
const GOES_ON: ReadonlySet<string> = new Set(['losing-fight', 'low-hp', 'attacked']);
/** Runs a player's attack ended, and the visits to the bank that answered them. */
const ATTACKED = 'attacked';
const RESTED = 'rested';
const noteAttack = (r: EndedRun) => (r.code === 'attacked' ? [ATTACKED] : []);
/** A player attacked since the last visit to the bank: out first, eat up and restock, then back. */
const chased = (v: PlanView) => v.count(ATTACKED) > v.count(RESTED);
/** Started in the Wilderness, the pit cave too: what the process before met there is not known, so it leads out first. */
const strayed = (v: PlanView) =>
    (inWild(v) || inCompound(v)) && ['wild-laps', 'enter', 'bank-edge'].every(name => v.runs(name) === 0);
const outFirst = (v: PlanView) => chased(v) || strayed(v);
// not the waterfall's ledge, across the river
const atGnome = (v: PlanView) => nearSpot(v, GNOME, 40) && v.x < 2500;
const atEdge = (v: PlanView) => nearSpot(v, EDGEVILLE, 15);
/** The teleport runes wait in the bank over the Wilderness laps, where a player could take them; no cast is made there. */
const runesBanked = (v: PlanView) => (v.bank('Law rune') ?? 0) > 0;
/** Taken off before the laps, for the quests after them: the armour, and the staff that pays the teleports' Air runes. */
const GEAR = [...EARLY_ARMOUR, exact('Staff of air', "it stands in for the teleports' Air runes")];
const gearHeld = (v: PlanView) => GEAR.filter(g => v.inv(g) > 0);
/** One try each: what does not fit stays banked, and what cannot be worn stays in the pack. */
const gearBanked = (v: PlanView) => v.runs('runes-back') === 0 && GEAR.some(g => (v.bank(g) ?? 0) > 0);
const toDress = (v: PlanView) => v.runs('dress') === 0 && gearHeld(v).length > 0;
const owed = (v: PlanView) => runesBanked(v) || gearBanked(v);
const done = (v: PlanView) => agl(v) >= 99 && !inWild(v);
/** Ready for the course, outside the Wilderness, and short of food, attacked or not yet banked (only food goes in): bank first. */
const restock = (v: PlanView) =>
    !low(v) && agl(v) < 99 && !inWild(v) && (food(v) < 10 || chased(v) || v.runs('bank-edge') === 0);
/** Eaten up to this share of the maximum before the walk in. */
const REST_HP = 0.9;
/** Low enough for the low-HP guard to rest it where it stands. */
const hurt = (v: PlanView) => v.hp.current < v.hp.max * LOW_HP_FRACTION;
/** Worn gear goes to the bank with the pack: a death in the Wilderness would lose the staff and the armour. */
const dressed = (v: PlanView) => v.state.equipment.length > 0 && !inWild(v);
/** Taking everything off is refused without a slot for each piece: the pack is banked first. */
const noRoom = (v: PlanView) => v.free < v.state.equipment.length;
/** While the bank visit at `area` is `due`: everything worn comes off, after the pack is banked if it has no room. */
const undress = (name: string, area: { x: number; z: number; radius: number }, due: (v: PlanView) => boolean) => [
    bankAt(`unload${name}`, area, { keep: [] }, v => due(v) && dressed(v) && noRoom(v)),
    unequipAll(`strip${name}`, v => due(v) && dressed(v), { onFail: 'retry', maxFails: 2 }),
];

export default definePlan({
    name: 'agility-99',
    healAtBank: true,
    bankNeeds: [{ item: PLAIN_FOOD, count: 20 }],
    description:
        'Agility 1 -> 99: gnome course to 52, then the Wilderness course to 99, ending in Edgeville. ' +
        'What is worn comes off, and the pack is banked down to food before the walk in, ' +
        'teleport runes included; the runes, the Khazard armour and the Staff of air are drawn again once out. A ' +
        'player who attacks in the Wilderness is got away from, out of it, and the laps go on after; auto-retaliate stays off ' +
        '(hitting a player back counts against an Iron Man). A death loses what is carried and ends the run; running the plan again restocks.',
    ways: [ICE_PLATEAU_WAY],
    // Each player's attack is something new to the idle rail: it is the phases' `maxFails` that gives up on them.
    progress: v => v.count(ATTACKED),
    until: v => done(v) && !owed(v) && !toDress(v),
    phases: [
        phase(
            agility,
            { course: 'wilderness', leave: true, minFood: 1 },
            {
                name: 'compound-out',
                when: v => inCompound(v) && outFirst(v),
                onFail: r => (GOES_ON.has(r.code ?? '') ? 'retry' : 'fail'),
                maxFails: 10,
                counts: noteAttack,
            },
        ),
        phase(
            agility,
            { course: 'wilderness', minFood: 4, toLevel: 99 },
            {
                name: 'wild-laps',
                // Inside the compound it runs whatever the food or level: the task's own stop leaves by the gate.
                when: v => !low(v) && (inCompound(v) || (agl(v) < 99 && atWild(v) && food(v) >= 4 && !outFirst(v))),
                // A lost fight or a refused eat under attack: standing in the compound is worse than going on. After a
                // player's attack it leaves, and comes back: the laps pay several times what the other courses do.
                onFail: r => (GOES_ON.has(r.code ?? '') ? 'retry' : 'fail'),
                maxFails: 10,
                counts: noteAttack,
            },
        ),
        // A flee: it starts under attack and with no food held.
        flee(
            'leave',
            EDGEVILLE,
            v => !low(v) && inWild(v) && !inCompound(v) && (agl(v) >= 99 || food(v) < 4 || outFirst(v)),
            undefined,
            { wilderness: true, tolerance: 6 },
        ),
        walk(
            'enter',
            DOOR,
            v => !low(v) && agl(v) < 99 && !atWild(v) && !outFirst(v) && (inWild(v) ? food(v) >= 4 : !restock(v)),
            { onFail: r => (r.code === 'attacked' ? 'retry' : 'fail'), maxFails: 10, counts: noteAttack },
            { wilderness: true, minFood: 3, tolerance: 2 },
        ),
        phase(eat, v => ({ food: NAMES.find(f => v.inv(f) > 0) ?? NAMES[0]!, to: REST_HP }), {
            name: 'eat-up',
            when: v =>
                !low(v) && agl(v) < 99 && !inWild(v) && atEdge(v) && food(v) > 0 && v.hp.current < v.hp.max * REST_HP,
            onFail: 'continue',
            maxFails: 3,
        }),
        ...undress('-edge', { ...EDGEVILLE, radius: 5 }, v => restock(v) && atEdge(v)),
        bankAt(
            'bank-edge',
            { ...EDGEVILLE, radius: 5 },
            { keep: NAMES, take: [{ fill: PLAIN_FOOD, count: 24 }] },
            v => restock(v) && atEdge(v),
            { counts: (r, v) => (r.status === 'done' ? Array(v.count(ATTACKED) - v.count(RESTED)).fill(RESTED) : []) },
        ),
        // Law first: a pack short of slots leaves the Fire and Water runes behind.
        bankAt(
            'runes-back',
            { ...EDGEVILLE, radius: 5 },
            {
                keep: [...fishHealing(10), ...TELEPORT_KIT, ...GEAR],
                take: [...TELEPORT_KIT.map(item => upTo(item, 100_000)), ...GEAR.map(item => upTo(item, 1))],
            },
            v => done(v) && owed(v) && atEdge(v),
            { optionalItems: [...TELEPORT_KIT, ...GEAR] },
        ),
        wear('dress', gearHeld, v => done(v) && toDress(v), { onFail: 'retry', maxFails: 2 }),
        // A player's kill leaves 1 HP and an empty pack (death.rs2): a flee goes on to the food where a walk would rest for it.
        flee('to-edge-hurt', EDGEVILLE, v => restock(v) && !atEdge(v) && food(v) === 0 && hurt(v), undefined, {
            tolerance: 4,
        }),
        walk('to-edge', EDGEVILLE, v => (restock(v) || (done(v) && owed(v))) && !atEdge(v), undefined, {
            tolerance: 4,
        }),
        phase(
            agility,
            { course: 'gnome' },
            { name: 'gnome-laps', when: v => low(v) && atGnome(v), until: v => !low(v) },
        ),
        walk('to-gnome', GNOME, v => low(v) && !atGnome(v) && v.runs('bank-draynor') > 0),
        ...undress('', DRAYNOR, v => low(v) && v.runs('bank-draynor') === 0),
        bankAt('bank-draynor', DRAYNOR, { keep: TELEPORT_KIT }, v => low(v) && v.runs('bank-draynor') === 0),
    ],
});
