// The runes of plans/guild-mix.ts cast to Magic 99: Camelot Teleports first, Falador Teleport to the jail of Port Sarim, and there the
// spells through the bars with an alch in each one's delay (tasks/cast-pen.ts). Alchs without spells are cast where the bot stands.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { TELEPORTS, missingRunes } from '@conductor/actions/teleport';
import { CAST_ORDER, JUNK, type Staff } from '@conductor/plans/lib/magic-mix';
import { heldStaffs, jailSide, magicDone, packCasts, stocked } from '@conductor/plans/lib/magic-way';
import { F, flee, walk } from '@conductor/plans/lib/phases';
import { inArdougne, offWestDecks, onIsland } from '@conductor/plans/lib/sail';
import { sailEast } from '@conductor/plans/lib/sail-east';
import castPen, { fireForAlchs } from '@conductor/tasks/cast-pen';
import { COMBAT_SPELLS, STAFF_RUNES } from '@conductor/lib/spells';
import items from '@conductor/tasks/items';
import spellItems from '@conductor/tasks/spell-items';
import teleport from '@conductor/tasks/teleport';
import teleportXp from '@conductor/tasks/teleport-xp';

/** In the corridor, in sight of every cell's front (plans/jail-magic.ts). */
const CORRIDOR = { x: 3012, z: 3191, level: 0 };
const FIRE = 'Staff of fire';
const AIR = 'Staff of air';

const pays = (v: PlanView, runes: Record<string, number>, staff?: Staff) =>
    Object.entries(runes).every(
        ([r, n]) =>
            (staff && STAFF_RUNES[staff] === r) ||
            v.inv(r) - (r === 'Fire rune' ? fireForAlchs(v.state, JUNK) : 0) >= n,
    );
/** The staff to wear for the next spell: the Staff of fire as long as its spells can be paid for. */
const staffNow = (v: PlanView): Staff | undefined =>
    ([FIRE, AIR] as const).find(
        s => heldStaffs(v).includes(s) && CAST_ORDER[s].some(name => pays(v, COMBAT_SPELLS[name].runes, s)),
    );
/** Both staffs were sold out at the Guild: every rune of the spells is bought and paid. */
const bare = (v: PlanView) =>
    heldStaffs(v).length === 0 && CAST_ORDER[AIR].some(name => pays(v, COMBAT_SPELLS[name].runes));
const casting = (v: PlanView) => staffNow(v) !== undefined || bare(v);
const alching = (v: PlanView) =>
    JUNK.some(r => v.inv(r) > 0) && v.inv('Nature rune') > 0 && (v.held(FIRE) > 0 || v.inv('Fire rune') >= 5);
/** The Law rune of the way to the jail aside. */
const teleports = (v: PlanView) => (jailSide(v) && casting(v) ? 0 : packCasts(v).teleports);
/** Not for a rune or two that lead nowhere, as after a death that left one: from Lumbridge a jump to Camelot is off the way. */
const FEW = 5;
const teleporting = (v: PlanView) =>
    teleports(v) > 0 && (teleports(v) >= FEW || stocked(v)) && (v.held(AIR) > 0 || v.inv('Air rune') >= 5);
const west = (v: PlanView) => casting(v) && !jailSide(v);
const canJump = (v: PlanView) => missingRunes(v.state, TELEPORTS.falador).length === 0;
const wearing = (v: PlanView, staff: Staff) => v.worn(staff) > 0;
const wear = (name: string, staff: Staff, when: (v: PlanView) => boolean) =>
    phase(
        items,
        { equip: [staff] },
        {
            name,
            when: v => v.held(staff) > 0 && !wearing(v, staff) && when(v),
            onFail: 'retry',
            maxFails: 3,
            optionalItems: [staff],
        },
    );

export default definePlan({
    name: 'runes-to-99',
    description:
        'Magic 99 on the runes of the Magic Guild: teleports, then spells at the Port Sarim jail with alchs in between',
    until: magicDone,
    deadEnds: { 'no-casts': v => !magicDone(v) && !casting(v) && !alching(v) && !teleporting(v) },
    progress: v => `${Math.round(packCasts(v).xp / 500)}|${Math.round(v.x / 20)}|${Math.round(v.z / 20)}|${v.floor}`,
    phases: [
        wear('wear-air-first', AIR, teleporting),
        phase(teleportXp, v => ({ spell: 'camelot' as const, casts: teleports(v) }), {
            name: 'teleports',
            when: teleporting,
            onFail: 'retry',
            maxFails: 3,
        }),
        phase(teleport, { spell: 'falador' }, { name: 'to-falador', when: v => west(v) && canJump(v), ...F(2) }),
        flee('to-harbour', { x: 2679, z: 3275, level: 0 }, v => west(v) && !inArdougne(v) && !onIsland(v), F(3), {
            tolerance: 3,
        }),
        ...offWestDecks(casting),
        ...sailEast(casting),
        walk('to-jail', CORRIDOR, v => casting(v) && !v.within({ ...CORRIDOR, radius: 1 }), F(3), { tolerance: 0 }),
        wear('wear-fire', FIRE, v => staffNow(v) === FIRE || (!casting(v) && alching(v))),
        wear('wear-air', AIR, v => staffNow(v) === AIR),
        phase(
            castPen,
            v => ({
                targets: ['Black Knight', 'Pirate', 'Thief', 'Mugger'],
                area: { x: 3016, z: 3188, radius: 9 },
                level: 99,
                spells: [...CAST_ORDER[staffNow(v) ?? AIR]],
                inOrder: true,
                alch: [...JUNK],
            }),
            {
                name: 'cast',
                when: casting,
                onFail: 'retry',
                // others at every cell: it goes on asking for an hour
                maxFails: 40,
            },
        ),
        phase(
            spellItems,
            { spell: 'high-alchemy', item: `^(${JUNK.join('|')})$`, runes: true },
            { name: 'alch', when: alching, until: magicDone, onFail: 'retry', maxFails: 3 },
        ),
    ],
});
