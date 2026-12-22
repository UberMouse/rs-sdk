// Runecraft with teleports, from any level to 99: Wizard Cromperty -> mine a full pack -> Falador Teleport -> altar ->
// Ardougne Teleport (task runecraft-loop). Air runes while Runecraft < 20 (two trips from level 1), then body runes. From
// Runecraft 54, while the Laws owned do not pay for the body trips left, it makes them: law trips by Entrana (+23 Laws each)
// until they do, then body runes to 99. It never buys a rune, and without a Law talisman or a Fire rune it stays on body.
// 3 Law, 3 Water and 3 Air runes a trip; Runecraft 1 to 99 is about 225 trips. A worn rune pickaxe mines an essence every
// 3 ticks (adamant 4), and the pack holds only the talisman and the three rune stacks, so 24 essence.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { type Intent, toKeep, toWield } from '@conductor/lib/intents';
import { exactName } from '@conductor/lib/items';
import {
    LOOP_ALTARS,
    onEntrana,
    onWay,
    OUT_SPELL,
    SHIP_WAY,
    TRIP_RUNES,
    VARROCK_STOP,
} from '@conductor/lib/runecraft-loop';
import { inEssenceMine, inTempleSquare } from '@conductor/lib/runecraft';
import { place } from '@conductor/lib/places';
import { MAX_XP } from '@conductor/lib/xp';
import { owned, xpOf } from '@conductor/plans/lib/ironman';
import { one, upTo, wear } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import runecraftLoop from '@conductor/tasks/runecraft-loop';
import { refusedWorn } from '@conductor/tasks/runecraft-loop/law';

/** Adamant or Rune: 225 trips of essence are too many for a slower one. */
const PICK: Intent = { best: 'pickaxe', where: { mineDelay: { max: 3 } } };
/** 3 of each rune a trip for the 225 trips from level 1, and a few casts to reach the loop. */
const RUNES = 700;
/** By the loop: the Ardougne Teleport lands 19 tiles from it. */
const ARDOUGNE_BANK = place('bank:ardougne-south-bank').area(5);
/** Where the law trips end. */
const VARROCK_BANK = place('bank:varrock-east-bank').area(5);
const nearVarrock = (v: PlanView) => v.within({ ...VARROCK_STOP.booth, radius: 60 });
const airNext = (v: PlanView) => v.level('Runecraft') < LOOP_ALTARS.body.level;
/** The body talisman rides along on the two air trips: it costs them an essence each, a bank trip after them more. */
const talismans = (v: PlanView) => (airNext(v) ? ['Air talisman', 'Body talisman'] : ['Body talisman']);
const runes = TRIP_RUNES.map(({ name, count }) => ({ item: name, count }));
/** What the loop's pack may hold; the Air talisman is banked or dropped by its own rules. */
const kept = ['Air talisman', 'Body talisman', ...TRIP_RUNES.map(r => r.name)];

const ESSENCE = 'Rune essence';
const BODY = 'Body talisman';
const LAW = 'Law rune';
/** 24 essence at the body altar. */
const BODY_TRIP_XP = 4500;
/** Two trips over, for the casts between the loops and a trip that carries less. */
const LAW_MARGIN = 6;
const lawsForBody = (v: PlanView) =>
    Math.ceil((MAX_XP - xpOf(v, 'Runecraft')) / BODY_TRIP_XP) * TRIP_RUNES.find(r => r.name === LAW)!.count;
/** A law trip is under way. A body trip always carries its talisman; a law trip has none in the mine. */
const onLawTrip = (v: PlanView) =>
    v.inv(BODY) === 0 &&
    (v.inv(ESSENCE) > 0 ||
        inEssenceMine(v.state) ||
        inTempleSquare(v.state, LOOP_ALTARS.law.square) ||
        onEntrana({ x: v.x, z: v.z }));
const onBodyTrip = (v: PlanView) =>
    v.inv(BODY) > 0 &&
    (v.inv(ESSENCE) > 0 || inEssenceMine(v.state) || inTempleSquare(v.state, LOOP_ALTARS.body.square));
/**
 * A trip the loop goes on with where it stands. Reads no bank, and asks for levels only this plan trains, so that a visit to
 * Entrana before it is none.
 */
export const midTrip = (v: PlanView) =>
    (v.level('Runecraft') >= LOOP_ALTARS.body.level && onBodyTrip(v)) ||
    (v.level('Runecraft') >= LOOP_ALTARS.law.level && onLawTrip(v));
/**
 * Law trip essence held away from the ship's way, which only a restart that walked to a bank does, without the cast back to
 * it: the trip carries one Water rune, for the cast out of the mine.
 */
const castSpent = (v: PlanView) =>
    onLawTrip(v) &&
    v.inv(ESSENCE) > 0 &&
    !inEssenceMine(v.state) &&
    !inTempleSquare(v.state, LOOP_ALTARS.law.square) &&
    !onEntrana({ x: v.x, z: v.z }) &&
    !onWay({ x: v.x, z: v.z }, SHIP_WAY) &&
    OUT_SPELL.runes.some(r => v.inv(r.name) < r.count);
/** The Laws owned are short of the body trips left. They are made to LAW_MARGIN over, which the held Body talisman then remembers. */
const lawsShort = (v: PlanView) => owned(v, LAW) < lawsForBody(v) + (v.inv(BODY) > 0 ? 0 : LAW_MARGIN);
/** What a law trip needs from the pack and the bank, a bank not seen yet counting as empty. */
const canMakeLaws = (v: PlanView) =>
    owned(v, LOOP_ALTARS.law.talisman) > 0 && LOOP_ALTARS.law.runes.every(r => owned(v, r.name) >= r.count);
export const lawNext = (v: PlanView) =>
    v.level('Runecraft') >= LOOP_ALTARS.law.level &&
    (onLawTrip(v) || (!onBodyTrip(v) && lawsShort(v) && canMakeLaws(v)));
/**
 * Landed from the temple, the talisman still in the pack. The Laws are counted only here: for a tick of a bank stop neither
 * the pack nor the bank's record holds what is on its way between them. After a restart the bank is not known yet: the next
 * trip's own stop at Varrock East shows it.
 */
const lawTripOver = (v: PlanView) => v.inv(LOOP_ALTARS.law.talisman) > 0 && !onLawTrip(v) && v.bank(LAW) !== undefined;
/** Before the first bank visit of a run nobody knows what the bank adds to the pack's Laws. */
const bankUnseen = (v: PlanView) =>
    v.level('Runecraft') >= LOOP_ALTARS.law.level && v.bank(LAW) === undefined && !onBodyTrip(v) && lawsShort(v);
/** The runes of the cast to Varrock, where the loop banks for itself. */
const lawKit = LOOP_ALTARS.law.back.runes;

/**
 * Not while essence is held: that is the middle of a trip, which the loop finishes. An Air talisman brought in past its
 * level goes to the bank; one used on the way there is dropped (drop-air-talisman), as a bank trip costs more than it.
 */
const needsBank = (v: PlanView) =>
    v.inv('Rune essence') === 0 &&
    (bankUnseen(v) ||
        v.held(PICK) === 0 ||
        talismans(v).some(t => v.inv(t) === 0) ||
        runes.some(r => v.inv(r.item) < r.count) ||
        (!airNext(v) && v.runs('air') === 0 && v.inv('Air talisman') > 0) ||
        // Anything else held costs an essence a trip, the weapon the pickaxe replaced above all.
        v.state.inventory.some(i => !kept.includes(i.name) && i.name !== toKeep(PICK, v)));

export default definePlan({
    name: 'body-runecraft',
    rateSkill: 'Runecraft',
    // Teleport trips bring the bot back to the same tiles: XP is what moves, or the watchdog reads a stall every 8 minutes.
    progress: v => v.state.skills.find(s => s.name === 'Runecraft')?.experience ?? 0,
    description:
        'Runecraft by teleports: Cromperty -> essence -> Falador Teleport -> Body altar -> Ardougne Teleport, with law trips from 54 for the Laws it is short of',
    requires: {
        'Rune Mysteries done (the essence mine)': v => v.questDone('runemysteries'),
        'Plague City done (Ardougne Teleport; its scroll must be read too)': v => v.questDone('elena'),
        ...levelAtLeast('Magic', 51),
        ...levelAtLeast('Mining', 41),
        ...levelAtLeast('Attack', 40),
    },
    bankNeeds: [{ item: PICK }, { item: 'Body talisman' }, ...runes],
    phases: [
        phase(items, v => ({ unequip: refusedWorn(v.state).map(i => exactName(i.name).source) }), {
            name: 'strip',
            when: v => lawNext(v) && !onLawTrip(v) && refusedWorn(v.state).length > 0,
        }),
        phase(
            bank,
            v => ({
                area: v.within({ ...ARDOUGNE_BANK, radius: 150 }) ? ARDOUGNE_BANK : VARROCK_BANK,
                depositAllExcept: [PICK, ESSENCE, ...lawKit.map(r => r.name)],
                withdraw: lawKit.filter(r => v.inv(r.name) < r.count).map(r => ({ item: r.name, count: r.count })),
            }),
            {
                name: 'law-kit',
                when: v => lawNext(v) && !onLawTrip(v) && !nearVarrock(v) && lawKit.some(r => v.inv(r.name) < r.count),
            },
        ),
        phase(
            bank,
            v => ({
                // the talisman and the Fire rune too, which leaves the runes a slot: the ship's own bank stop hands them out
                depositAllExcept: [ESSENCE, ...OUT_SPELL.runes.map(r => r.name)],
                withdraw: OUT_SPELL.runes
                    .filter(r => v.inv(r.name) < r.count)
                    .map(r => ({ item: r.name, count: r.count - v.inv(r.name) })),
            }),
            { name: 'law-cast', when: castSpent },
        ),
        phase(
            runecraftLoop,
            { altar: 'law' },
            { name: 'law', when: lawNext, until: v => lawTripOver(v) && !lawNext(v) },
        ),
        phase(
            bank,
            v => ({
                area: nearVarrock(v) ? VARROCK_BANK : ARDOUGNE_BANK,
                depositAllExcept: [PICK, ...runes.map(r => r.item), ...talismans(v)],
                // What a trip cannot do without is in the kit or withdrawn plainly, so a bank without it fails the plan.
                kit: [{ item: PICK }],
                withdraw: [
                    ...one(...talismans(v).filter(t => v.inv(t) === 0)),
                    ...runes.filter(r => v.inv(r.item) < r.count),
                    ...runes.map(r => upTo(r.item, RUNES)),
                ],
            }),
            { name: 'bank', when: needsBank },
        ),
        wear('wear-pickaxe', [PICK], v => {
            const best = toWield(PICK, v);
            return best !== undefined && v.worn(best) === 0;
        }),
        phase(runecraftLoop, { altar: 'air' }, { name: 'air', when: airNext, until: v => !airNext(v) }),
        phase(
            items,
            { drop: [{ item: '^Air talisman$' }] },
            { name: 'drop-air-talisman', when: v => v.runs('air') > 0 && v.inv('Air talisman') > 0 },
        ),
        // Also until a bank not seen yet (a restart with a full kit) is due a look: only then can its Laws be judged short.
        phase(runecraftLoop, { altar: 'body' }, { name: 'body', until: v => lawNext(v) || bankUnseen(v) }),
    ],
});
