// The Fight Arena at 10 Hitpoints with no weapon and no food (conductor/docs/route-342k.md, Part I): every fight behind a flicked
// Protect from Melee, which stays on between them, and no fight with the General, who comes back when killed.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/fight-arena';

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const names = plan.phases.map(p => p.name);

describe('fight-arena', () => {
    test('every beast is fought behind a flicked Protect from Melee that stays on after the kill', () => {
        for (const beast of ['ogre', 'scorpion', 'bouncer'])
            expect(phaseOf(beast).params).toMatchObject({
                flick: 'Protect from Melee',
                keepPrayersOn: true,
                fightTicks: 600,
            });
    });

    test('the prayer goes on before the cell door is opened and before each fight', () => {
        for (const later of ['free-jeremy', 'ogre', 'scorpion', 'bouncer'])
            expect(names.indexOf('protect-on')).toBeLessThan(names.indexOf(later));
    });

    test('the General is not fought: the arena door is opened under attack', () => {
        expect(names).not.toContain('khazard');
        expect(phaseOf('arena-exit').params).toMatchObject({ escape: true, flick: 'Protect from Melee' });
    });

    test('the drunk guard is named by his type: another Khazard Guard wanders into his range', () => {
        for (const name of ['drunk-guard', 'give-brew'])
            expect(plan.phases.find(p => p.name === name)?.params).toMatchObject({ npcId: 254 });
    });
});
