// The teleport runes stay in the pack through the quest legs' bank phases, and do not count as arms or junk.
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanDef, type PlanView } from '../../lib/plan';
import { TELEPORT_KIT } from '../../lib/teleport-kit';
import agility from '../../plans/agility-99';
import druidic from '../../plans/druidic-ritual';
import ewPrep from '../../plans/ew-prep';
import fm from '../../plans/fm-wc-99';
import prep from '../../plans/grail-prep';
import grail from '../../plans/holy-grail';
import lost from '../../plans/lost-city';
import magic from '../../plans/magic-blast-giants';
import merlins from '../../plans/merlins-prep';
import priest from '../../plans/priest-in-peril';

const keeps = (plan: PlanDef, name: string) => {
    const i = plan.phases.findIndex(p => p.name === name);
    const params = planParams(plan).phases[i]?.params as { depositAllExcept?: string[] };
    return params.depositAllExcept ?? [];
};

// Five coal mined, the tools held.
const coalPack = (free: number) => ({ free, inv: (item: string) => (item === 'Coal' ? 5 : 1) }) as unknown as PlanView;

describe('teleport kit', () => {
    test('the plans that keep the kit let their walks cast with it', () => {
        for (const plan of [agility, druidic, fm, prep, grail, lost, merlins, priest]) expect(plan.spells).toBe(true);
    });

    test.each([
        [agility, 'bank-draynor'],
        [agility, 'bank-edge'],
        [druidic, 'bank-junk'],
        [fm, 'bank-start'],
        [prep, 'make-room'],
        [prep, 'bank-all'],
        [grail, 'bank-arms'],
        [lost, 'stash'],
        [magic, 'restock'],
        [magic, 'bank-east'],
        [merlins, 'bank-prep'],
    ] as [PlanDef, string][])('%# the bank phase keeps every teleport rune', (plan, name) => {
        expect(keeps(plan, name)).toEqual(expect.arrayContaining(TELEPORT_KIT));
    });

    test('a pack too full for the coal banks the junk and the runes Camelot does not take', () => {
        const kept = keeps(ewPrep, 'make-room');
        expect(kept).toEqual(expect.arrayContaining(['Law rune', 'Air rune', 'Coal', 'bronze pickaxe']));
        for (const gone of ['Water rune', 'Earth rune', 'Fire rune', 'Pot', 'Swordfish'])
            expect(kept).not.toContain(gone);

        const makeRoom = ewPrep.phases.find(p => p.name === 'make-room')!;
        expect(makeRoom.params).toMatchObject({ deposit: [{ item: 'Swordfish' }] });
        expect(makeRoom.when!(coalPack(7))).toBe(true);
        expect(makeRoom.when!(coalPack(8))).toBe(false);
    });

    test('the essence trips keep the Varrock runes alone', () => {
        const kept = keeps(priest, 'bank-junk');
        expect(kept).toEqual(expect.arrayContaining(['Law rune', 'Air rune', 'Fire rune']));
        expect(kept).not.toContain('Water rune');
    });
});
