// Runecraft with teleports, from any level to 99: Wizard Cromperty -> mine a full pack -> Falador Teleport -> altar ->
// Ardougne Teleport (task runecraft-loop). Air runes while Runecraft < 20 (two trips from level 1), then body runes.
// 3 Law, 3 Water and 3 Air runes a trip; Runecraft 1 to 99 is about 225 trips. A worn rune pickaxe mines an essence every
// 3 ticks (adamant 4), and the pack holds only the talisman and the three rune stacks, so 24 essence.
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { LOOP_ALTARS, TRIP_RUNES } from '@conductor/lib/runecraft-loop';
import { place } from '@conductor/lib/places';
import { one, upTo, wear } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';
import runecraftLoop from '@conductor/tasks/runecraft-loop';

const PICK = 'Rune pickaxe';
/** 3 of each rune a trip for the 225 trips from level 1, and a few casts to reach the loop. */
const RUNES = 700;
/** By the loop: the Ardougne Teleport lands 19 tiles from it. */
const BANK_AREA = place('bank:ardougne-south-bank').area(5);
const airNext = (v: PlanView) => v.level('Runecraft') < LOOP_ALTARS.body.level;
/** The body talisman rides along on the two air trips: it costs them an essence each, a bank trip after them more. */
const talismans = (v: PlanView) => (airNext(v) ? ['Air talisman', 'Body talisman'] : ['Body talisman']);
const runes = TRIP_RUNES.map(({ name, count }) => ({ item: name, count }));
/** What the loop's pack may hold; the Air talisman is banked or dropped by its own rules. */
const kept = [PICK, 'Air talisman', 'Body talisman', ...TRIP_RUNES.map(r => r.name)];
/**
 * Not while essence is held: that is the middle of a trip, which the loop finishes. An Air talisman brought in past its
 * level goes to the bank; one used on the way there is dropped (drop-air-talisman), as a bank trip costs more than it.
 */
const needsBank = (v: PlanView) =>
    v.inv('Rune essence') === 0 &&
    (v.held(PICK) === 0 ||
        talismans(v).some(t => v.inv(t) === 0) ||
        runes.some(r => v.inv(r.item) < r.count) ||
        (!airNext(v) && v.runs('air') === 0 && v.inv('Air talisman') > 0) ||
        // Anything else held costs an essence a trip, the weapon the pickaxe replaced above all.
        v.state.inventory.some(i => !kept.includes(i.name)));

export default definePlan({
    name: 'body-runecraft',
    rateSkill: 'Runecraft',
    // Teleport trips bring the bot back to the same tiles: XP is what moves, or the watchdog reads a stall every 8 minutes.
    progress: v => v.state.skills.find(s => s.name === 'Runecraft')?.experience ?? 0,
    description: 'Runecraft by teleports: Cromperty -> essence -> Falador Teleport -> Body altar -> Ardougne Teleport',
    requires: {
        'Rune Mysteries done (the essence mine)': v => v.questDone('runemysteries'),
        'Plague City done (Ardougne Teleport; its scroll must be read too)': v => v.questDone('elena'),
        ...levelAtLeast('Magic', 51),
        ...levelAtLeast('Mining', 41),
        ...levelAtLeast('Attack', 40),
    },
    bankNeeds: [{ item: PICK }, { item: 'Body talisman' }, ...runes],
    phases: [
        phase(
            bank,
            v => ({
                area: BANK_AREA,
                depositAllExcept: [PICK, ...runes.map(r => r.item), ...talismans(v)],
                // What a trip cannot do without is withdrawn plainly, so a bank without it fails the plan.
                withdraw: [
                    ...(v.held(PICK) === 0 ? one(PICK) : []),
                    ...one(...talismans(v).filter(t => v.inv(t) === 0)),
                    ...runes.filter(r => v.inv(r.item) < r.count),
                    ...runes.map(r => upTo(r.item, RUNES)),
                ],
            }),
            { name: 'bank', when: needsBank },
        ),
        wear('wear-pickaxe', [PICK], v => v.inv(PICK) > 0 && v.worn(PICK) === 0),
        phase(runecraftLoop, { altar: 'air' }, { name: 'air', when: airNext, until: v => !airNext(v) }),
        phase(
            items,
            { drop: [{ item: '^Air talisman$' }] },
            { name: 'drop-air-talisman', when: v => v.runs('air') > 0 && v.inv('Air talisman') > 0 },
        ),
        phase(runecraftLoop, { altar: 'body' }, { name: 'body' }),
    ],
});
