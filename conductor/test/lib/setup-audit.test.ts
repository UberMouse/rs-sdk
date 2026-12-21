import { describe, expect, test } from 'bun:test';
import {
    accountOf,
    auditSetup,
    FLICKED_FOOD_MAX,
    PLAN_ACCOUNT,
    type SetupAccount,
    type SetupPhase,
} from '../../lib/setup-audit';
import { definePlan, phase } from '../../lib/plan';
import { planSetupWarnings } from '../../lib/plan-warnings';
import combat from '../../tasks/combat';
import bank from '../../tasks/bank';
import { world } from '../world';

const phaseOf = (p: Partial<SetupPhase>): SetupPhase => ({
    skill: 'Strength',
    target: 'Chicken',
    prayers: [],
    food: [],
    wear: [],
    ...p,
});
const account = (a: {
    levels?: Record<string, number>;
    worn?: string[];
    inv?: [string, number][];
    bank?: Record<string, number>;
    quests?: string[];
}): SetupAccount => ({
    levels: { attack: 70, strength: 70, defence: 70, ranged: 70, magic: 70, prayer: 84, ...a.levels },
    worn: a.worn ?? [],
    inventory: (a.inv ?? []).map(([name, count]) => ({ name, count })),
    bank: a.bank ? n => a.bank![n] ?? 0 : null,
    questDone: id => a.quests?.includes(id) ?? false,
});
const codes = (p: SetupPhase, a: SetupAccount) => auditSetup(p, a).map(w => w.code);

describe('setup audit: slot vs style', () => {
    test('a mithril plate while ranging is flagged, naming the held alternative', () => {
        const w = auditSetup(
            phaseOf({ skill: 'Ranged', weapon: 'Oak shortbow', ammo: 'Iron arrow' }),
            account({ worn: ['Mithril platebody'], bank: { 'Leather body': 1 } }),
        );
        expect(w.map(x => x.code)).toEqual(['slot-vs-style']);
        expect(w[0]!.message).toContain('Mithril platebody (body) has -10 Range Attack');
        expect(w[0]!.fix).toContain('Leather body');
    });

    test('the same plate is fine for melee', () => {
        expect(codes(phaseOf({ skill: 'Strength' }), account({ worn: ['Mithril platebody'] }))).toEqual([]);
    });

    test('an empty body slot while ranging with a leather body in the bank is flagged', () => {
        const w = auditSetup(
            phaseOf({ skill: 'Ranged', weapon: 'Oak shortbow', ammo: 'Iron arrow' }),
            account({ bank: { 'Leather body': 1 } }),
        );
        expect(w.map(x => x.code)).toEqual(['better-slot-item']);
        expect(w[0]!.message).toBe('the body slot is empty while Leather body is held');
    });

    test('a quest-gated item the account has not unlocked is not suggested', () => {
        const base = { skill: 'Strength' as const };
        expect(codes(phaseOf(base), account({ worn: ['Mithril platebody'], bank: { 'Rune platebody': 1 } }))).toEqual(
            [],
        );
        expect(
            codes(
                phaseOf(base),
                account({ worn: ['Mithril platebody'], bank: { 'Rune platebody': 1 }, quests: ['dragon'] }),
            ),
        ).toEqual(['better-slot-item']);
    });

    test("an item named in the phase is the phase's choice, not a fault of the slot", () => {
        expect(
            codes(
                phaseOf({ shield: 'Wooden shield' }),
                account({ bank: { 'Rune kiteshield': 1 }, levels: { defence: 70 } }),
            ).filter(c => c === 'better-slot-item'),
        ).toEqual([]);
    });
});

describe('setup audit: weapon and ammo', () => {
    test('a rune scimitar in the bank while wielding iron is flagged', () => {
        const w = auditSetup(
            phaseOf({ weapon: 'Iron scimitar' }),
            account({ worn: ['Leather body'], bank: { 'Rune scimitar': 1 } }),
        );
        const better = w.find(x => x.code === 'better-weapon')!;
        expect(better.fix).toBe('set `weapon: "Rune scimitar"`');
    });

    test('a held 2h sword does not beat a worn scimitar: its bonuses come every 7 ticks, not 4', () => {
        const w = codes(
            phaseOf({ weapon: 'Rune scimitar' }),
            account({ worn: ['Leather body'], bank: { 'Rune 2h sword': 1 } }),
        );
        expect(w).not.toContain('better-weapon');
    });

    test('a weapon the level cannot wield is not suggested', () => {
        expect(
            codes(
                phaseOf({ weapon: 'Iron scimitar' }),
                account({ levels: { attack: 30 }, bank: { 'Rune scimitar': 1 } }),
            ),
        ).not.toContain('better-weapon');
    });

    test('an unstrung bow in the pack is not suggested as the bow of its name', () => {
        const p = phaseOf({ skill: 'Ranged', weapon: 'Oak shortbow', ammo: 'Iron arrow' });
        const flagged = (options: { text: string; opIndex: number }[]) =>
            codes(
                p,
                accountOf(
                    world()
                        .skill('Ranged', 70)
                        .equipment({ name: 'Oak shortbow', id: 843 })
                        .inv('Magic shortbow', 1, { id: 72, options })
                        .build(),
                    null,
                ),
            );
        expect(flagged([{ text: 'Wield', opIndex: 2 }])).toContain('better-weapon');
        expect(flagged([])).not.toContain('better-weapon');
    });

    test('a better arrow in numbers is flagged, a handful is not', () => {
        const p = phaseOf({ skill: 'Ranged', weapon: 'Willow shortbow', ammo: 'Iron arrow' });
        const worn = ['Leather body', 'Leather chaps'];
        expect(codes(p, account({ worn, bank: { 'Steel arrow': 500 } }))).toContain('better-ammo');
        expect(codes(p, account({ worn, bank: { 'Steel arrow': 20 } }))).not.toContain('better-ammo');
    });

    test('a bow worn for a melee phase is flagged', () => {
        expect(codes(phaseOf({ weapon: 'Oak shortbow' }), account({}))).toContain('weapon-style');
    });
});

const bloodveld = (p: Partial<SetupPhase> = {}) => phaseOf({ target: 'Bloodveld', ...p });

describe('setup audit: prayers', () => {
    test('Protect from Melee not on against a bloodveld flags ', () => {
        const w = auditSetup(bloodveld(), account({ levels: { prayer: 84 } }));
        expect(w.find(x => x.code === 'no-protection-prayer')!.fix).toContain('flick: "Protect from Melee"');
    });

    test('flicked, it does not', () => {
        const p = bloodveld({ prayers: ['Protect from Melee'], flick: 'Protect from Melee' });
        expect(codes(p, account({}))).not.toContain('no-protection-prayer');
    });

    test('the level must allow it', () => {
        expect(codes(bloodveld(), account({ levels: { prayer: 42 } }))).not.toContain('no-protection-prayer');
    });

    test('the aberrant specter has no prayer to flick', () => {
        expect(codes(phaseOf({ target: 'Aberrant specter' }), account({}))).not.toContain('no-protection-prayer');
    });

    test('protection is flagged whatever the hitpoints: the flick is free, even against a max hit of 5', () => {
        expect(codes(bloodveld(), account({ levels: { prayer: 84 } }))).toContain('no-protection-prayer');
    });

    test('offensive melee prayers: the best the level allows are missing', () => {
        const w = auditSetup(bloodveld({ prayers: ['Protect from Melee'] }), account({ levels: { prayer: 84 } }));
        const fix = w.find(x => x.code === 'no-offensive-prayer')!.fix;
        expect(fix).toContain('add "Ultimate Strength" to `prayers`');
        expect(fix).toContain('at most 2');
        expect(fix).not.toContain('not yet available');
        const on = bloodveld({ prayers: ['Ultimate Strength', 'Incredible Reflexes'] });
        expect(codes(on, account({ levels: { prayer: 84 } }))).not.toContain('no-offensive-prayer');
        // a weaker one on is an upgrade to make
        expect(codes(bloodveld({ prayers: ['Burst of Strength'] }), account({ levels: { prayer: 84 } }))).toContain(
            'no-offensive-prayer',
        );
    });

    test('protection plus one offensive prayer fills the 2-prayer flick: no further offensive prayer is asked for', () => {
        const full = bloodveld({
            prayers: ['Protect from Melee', 'Ultimate Strength'],
            flick: 'Protect from Melee',
        });
        expect(codes(full, account({ levels: { prayer: 84 } }))).not.toContain('no-offensive-prayer');
    });

    test('without protection on, the attack and strength pair is still suggested', () => {
        const w = auditSetup(bloodveld({ prayers: [] }), account({ levels: { prayer: 84 } }));
        const m = w.find(x => x.code === 'no-offensive-prayer')!.message;
        expect(m).toContain('Ultimate Strength');
        expect(m).toContain('Incredible Reflexes');
    });

    test('no offensive prayer for a ranged phase or a weak target', () => {
        expect(codes(phaseOf({ skill: 'Ranged', target: 'Bloodveld' }), account({}))).not.toContain(
            'no-offensive-prayer',
        );
        expect(codes(phaseOf({ target: 'Chicken' }), account({}))).toEqual([]);
    });
});

describe('setup audit: weapons', () => {
    test('a held rune axe or pickaxe is not suggested as a weapon', () => {
        const a = account({
            levels: { attack: 70, woodcutting: 70, mining: 70 },
            inv: [
                ['Rune axe', 1],
                ['Rune pickaxe', 1],
            ],
        });
        expect(codes(phaseOf({ weapon: 'Iron dagger' }), a)).not.toContain('better-weapon');
        // a held rune scimitar still is
        expect(codes(phaseOf({ weapon: 'Iron dagger' }), account({ inv: [['Rune scimitar', 1]] }))).toContain(
            'better-weapon',
        );
    });
});

describe('setup audit: style at 99 and food', () => {
    test('Attack at 99 is not the max-hit style', () => {
        const w = auditSetup(
            phaseOf({ skill: 'Attack' }),
            account({ levels: { attack: 99, strength: 80, defence: 70 } }),
        );
        // the lowest melee skill below 99 is the one to train
        expect(w.find(x => x.code === 'style-at-99')!.fix).toContain('skill: "Defence"');
        const maxed = account({ levels: { attack: 99, strength: 99, defence: 99 } });
        expect(auditSetup(phaseOf({ skill: 'Defence' }), maxed).find(x => x.code === 'style-at-99')!.fix).toContain(
            '`skill: "Strength"` with `allowMaxed: true`',
        );
        expect(codes(phaseOf({ skill: 'Strength' }), account({ levels: { strength: 99 } }))).not.toContain(
            'style-at-99',
        );
    });

    test('more food than a flicked fight needs, only when the flick stops every hit', () => {
        const p = phaseOf({
            target: 'Bloodveld',
            prayers: ['Protect from Melee'],
            flick: 'Protect from Melee',
            food: ['Swordfish'],
        });
        expect(codes(p, account({ inv: [['Swordfish', FLICKED_FOOD_MAX + 4]] }))).toContain('food-surplus');
        expect(
            auditSetup(p, account({ inv: [['Swordfish', FLICKED_FOOD_MAX + 4]] })).find(x => x.code === 'food-surplus')!
                .fix,
        ).toContain('food.min');
        expect(codes(p, account({ inv: [['Swordfish', FLICKED_FOOD_MAX]] }))).not.toContain('food-surplus');
        // a dragon also breathes: the flick does not stop every hit
        const dragon = { ...p, target: 'Blue dragon' };
        expect(codes(dragon, account({ inv: [['Swordfish', 20]] }))).not.toContain('food-surplus');
    });
});

describe('setup audit: a plan', () => {
    const fights = definePlan({
        name: 'audit-test',
        phases: [
            phase(
                combat,
                {
                    target: 'Black Demon',
                    skill: 'Ranged',
                    weapon: 'Oak shortbow',
                    ammo: 'Iron arrow',
                    area: { x: 1, z: 1, radius: 5 },
                },
                { name: 'fight' },
            ),
            phase(bank, { withdraw: [{ item: 'Mithril platebody', count: 1 }] }, { name: 'restock' }),
        ],
    });

    test('armour the plan withdraws is taken as worn when every combat phase shares a style', () => {
        const w = planSetupWarnings(fights);
        expect(w.map(x => x.warning.code)).toContain('slot-vs-style');
        expect(w.find(x => x.warning.code === 'slot-vs-style')!.phase).toBe('fight');
    });

    test('with the account unknown the prayer rules are conditions on the Prayer level', () => {
        const w = planSetupWarnings(fights).find(x => x.warning.code === 'no-protection-prayer')!;
        expect(w.warning.message).toContain('needs Prayer 43');
    });

    test('the rules that need the account do not run on a plan', () => {
        expect(auditSetup(phaseOf({ weapon: 'Iron scimitar' }), PLAN_ACCOUNT).map(x => x.code)).toEqual([]);
    });
});
