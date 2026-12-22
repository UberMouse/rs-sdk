// The teleport runes stay in the pack through the quest legs' bank phases, and do not count as arms or junk.
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanDef } from '../../lib/plan';
import { TELEPORT_KIT } from '../../lib/teleport-kit';
import agility from '../../plans/agility-99';
import druidic from '../../plans/druidic-ritual';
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

    test('the essence trips keep the Varrock runes alone', () => {
        const kept = keeps(priest, 'bank-junk');
        expect(kept).toEqual(expect.arrayContaining(['Law rune', 'Air rune', 'Fire rune']));
        expect(kept).not.toContain('Water rune');
    });
});
