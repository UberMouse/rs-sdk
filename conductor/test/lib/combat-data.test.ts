import { describe, expect, test } from 'bun:test';
import { itemData, npcAttack, prayerData } from '../../lib/combat-data';
import { ATTACK_PRAYERS, STRENGTH_PRAYERS } from '../../lib/setup-audit';

describe('combat-data: items', () => {
    test('bonuses and slot come from the obj configs', () => {
        const plate = itemData('Mithril platebody')!;
        expect(plate.slot).toBe('body');
        expect(plate.bonus.range).toBe(-10);
        expect(plate.requires).toEqual([{ skill: 'defence', level: 20 }]);
        expect(itemData('Oak shortbow')).toMatchObject({ slot: 'weapon', twoHanded: true, tier: 5 });
        expect(itemData('rune scimitar')!.bonus.slash).toBe(45);
    });

    test('quest-gated wear requirements name their quest', () => {
        expect(itemData('Rune platebody')!.quests).toEqual(['dragon']);
        expect(itemData('Dragon dagger')).toMatchObject({
            quests: ['zanaris'],
            requires: [{ skill: 'attack', level: 60 }],
        });
    });

    test('gates the label reader missed: a quest helm, a multi-line handler, a handler that checks inline', () => {
        // `@levelrequire_viking_quest_helm`-style gate written as its own multi-line handler, with the quest first
        expect(itemData('Fremennik helm')).toMatchObject({
            quests: ['viking'],
            requires: [{ skill: 'defence', level: 30 }],
        });
        const maul = itemData('Granite maul')!;
        expect(maul.requires).toEqual(
            expect.arrayContaining([
                { skill: 'attack', level: 50 },
                { skill: 'strength', level: 50 },
            ]),
        );
        expect(maul.requires).toHaveLength(2);
    });

    test('skilling tools are marked, battleaxes are not', () => {
        expect(itemData('Rune axe')!.skillingTool).toBe(true);
        expect(itemData('Rune pickaxe')!.skillingTool).toBe(true);
        expect(itemData('Rune battleaxe')!.skillingTool).toBe(false);
        expect(itemData('Rune scimitar')!.skillingTool).toBe(false);
    });
});

describe('combat-data: prayers', () => {
    test('levels come from prayers.dbrow, and every prayer the rules name exists', () => {
        expect(prayerData('Protect from Melee')!.level).toBe(43);
        for (const n of [...STRENGTH_PRAYERS, ...ATTACK_PRAYERS, 'Protect from Missiles', 'Protect from Magic'])
            expect(prayerData(n), n).toBeDefined();
    });
});

describe('combat-data: npc attacks', () => {
    test('an NPC with no handler hits in melee', () => {
        expect(npcAttack('Bloodveld')).toMatchObject({ styles: ['melee'], unprotectable: false });
        expect(npcAttack('Baby blue dragon')).toMatchObject({ styles: ['melee'] });
    });

    test('a spell caster hits in magic', () => {
        const mage = npcAttack('Infernal Mage');
        expect(mage.styles).toEqual(['magic']);
    });

    test('a dragon breathes as well as bites', () => {
        expect(npcAttack('Blue dragon').styles).toEqual(['melee', 'magic']);
    });

    test('the aberrant specter hits with a goo no prayer stops', () => {
        expect(npcAttack('Aberrant specter')).toMatchObject({ styles: [], unprotectable: true });
    });

    test('the level is the lowest of the configs by the name', () => {
        // two configs share a name at different levels (a Slayer variant): the prayer gates hold for the weaker
        expect(npcAttack('Cave crawler').level).toBeGreaterThan(0);
    });

    test('an unknown name is not known', () => {
        expect(npcAttack('No such npc').known).toBe(false);
    });
});
