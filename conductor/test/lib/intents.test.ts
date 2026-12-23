// `UPDATE_ITEM_FAMILIES=1 bun test conductor/test/lib/intents.test.ts` rewrites fixtures/item-families.txt: the diff is
// the change of what "the best" means, to read before it is committed.
import { describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    AXE,
    type Catalogue,
    describe as inWords,
    FAMILIES,
    type Family,
    type FamilyName,
    type Intent,
    IntentSchema,
    pattern,
    resolve,
    tiers,
    toKeep,
    toTake,
    toWield,
    usable,
} from '../../lib/intents';
import { gameItems, type Item } from '../../lib/item-props';

/** An account that holds and has banked these, one of each; no bank seen without `bank`. */
const account = (held: string[], bank?: string[], levels: Record<string, number> = {}, quests: string[] = []) => ({
    held: (n: string) => held.filter(h => h === n).length,
    bank: (n: string) => bank?.filter(b => b === n).length,
    level: (skill: string) => levels[skill] ?? 1,
    questDone: (id: string) => quests.includes(id),
});
const STEEL_UP: Intent = { best: 'axe', where: { tier: { min: 6 } } };

describe('the families of the game', () => {
    const listed = (Object.entries(FAMILIES) as [FamilyName, Family][]).map(([name, { by, gate }]) => {
        if (typeof by === 'object' && 'against' in by) throw new Error(`${name}: a family orders by a property`);
        const [prop, sign] = typeof by === 'string' ? [by, 'most'] : [by.low, 'least'];
        const rows = tiers({ best: name }).map(n => {
            const item = gameItems().find(i => i.name === n)!;
            const needs = item[gate] ?? item.wield;
            const gates = [...needs.levels.map(l => `${l.skill} ${l.level}`), ...needs.quests];
            return `    ${n.padEnd(28)}${String(item[prop]).padStart(6)}${gates.length ? `   ${gates.join(', ')}` : ''}`;
        });
        return [`${name}: ${sign} ${prop} first, with what it asks to ${gate} it`, ...rows].join('\n');
    });
    test('are those of fixtures/item-families.txt', () => {
        const file = join(import.meta.dir, '../fixtures/item-families.txt');
        const now = `${listed.join('\n\n')}\n`;
        if (process.env.UPDATE_ITEM_FAMILIES) writeFileSync(file, now);
        expect(now).toBe(readFileSync(file, 'utf8'));
    });
    test('every tree orders the axes as `chop` does', async () => {
        const { readDbrows } = await import('../../../wiki/world/sources/dbrows');
        const { itemData } = await import('../../lib/combat-data');
        const best = tiers(AXE).map(n => itemData(n)!.config);
        for (const { row, data } of readDbrows().filter(r => r.table === 'woodcutting_trees')) {
            const chances = (data.successchance ?? []).toSorted((a, b) => Number(b[2]) - Number(a[2]));
            const chance = new Map(chances.map(([axe, , high]) => [axe, Number(high)]));
            for (const [i, axe] of best.entries())
                expect(chance.get(axe) ?? 0, row).toBeGreaterThanOrEqual(chance.get(best[i + 1]!) ?? 0);
        }
    });
});

// The general system: made-up items under a made-up rule, which nothing in lib/ or tasks/ knows.
describe('a made-up family', () => {
    const NO_BONUS = {
        stab: 0,
        slash: 0,
        crush: 0,
        magic: 0,
        range: 0,
        strength: 0,
        rangeStrength: 0,
        stabDef: 0,
        slashDef: 0,
        crushDef: 0,
        magicDef: 0,
        rangeDef: 0,
    };
    const item = (name: string, prayer: number, props: Partial<Item> = {}): Item => ({
        ...NO_BONUS,
        name,
        prayer,
        slot: 'head',
        level: 0,
        value: 1,
        members: false,
        tradeable: true,
        stackable: false,
        poisoned: false,
        special: false,
        melee: false,
        slashes: false,
        wield: { levels: [], quests: [] },
        ...props,
    });
    const data: Catalogue = {
        items: [
            item('Paper hat', 1),
            item('Holy hat', 9, { value: 50, wield: { levels: [{ skill: 'prayer', level: 40 }], quests: [] } }),
            item('Quest hat', 7, { value: 20, wield: { levels: [], quests: ['hat'] } }),
            item('Felt hat', 4, { value: 5 }),
            item('Holy boots', 9, { slot: 'feet' }),
        ],
        families: { hat: { where: { slot: 'head' }, by: 'prayer', gate: 'wield' } },
    };
    const HAT = { best: 'hat' };
    const reason = (intent: Intent<string>, held: string[], bank: string[]) => {
        const c = resolve(intent, account(held, bank), data);
        return c.from === 'none' ? c.reason : c.from;
    };

    test('is its rule: the items that fit, ordered by the property', () => {
        expect(tiers(HAT, data)).toEqual(['Holy hat', 'Quest hat', 'Felt hat', 'Paper hat']);
        expect(tiers({ ...HAT, by: { low: 'value' } }, data)[0]).toBe('Paper hat');
        expect(tiers({ ...HAT, where: { value: { max: 20 }, prayer: { min: 4 } } }, data)).toEqual([
            'Quest hat',
            'Felt hat',
        ]);
    });
    test('its gates come from the items', () => {
        expect(usable(HAT, account([]), data)).toEqual(['Felt hat', 'Paper hat']);
        expect(usable(HAT, account([], [], { prayer: 40 }, ['hat']), data)).toHaveLength(4);
    });
    test('is taken, kept and worn', () => {
        const novice = account(['Paper hat', 'Holy hat'], ['Felt hat', 'Quest hat']);
        expect(toTake(HAT, novice, data)).toBe('Felt hat');
        expect(toKeep(HAT, novice, data)).toBe('Paper hat');
        expect(toWield(HAT, novice, data)).toBe('Paper hat');
        const pious = account(['Paper hat', 'Holy hat'], ['Felt hat'], { prayer: 40 });
        expect(toTake(HAT, pious, data)).toBeUndefined();
        expect(toWield(HAT, pious, data)).toBe('Holy hat');
    });
    test('with none that serves, the reason names the one that comes closest and what it fails', () => {
        expect(reason(HAT, [], [])).toBe('no hat held or banked');
        expect(reason(HAT, [], ['Holy hat'])).toBe('no hat held or banked: Holy hat banked needs prayer 40, have 1');
        expect(reason({ ...HAT, where: { prayer: { min: 4 } } }, ['Paper hat'], ['Quest hat'])).toBe(
            'no hat (prayer 4 or more) held or banked: Quest hat banked needs the quest hat',
        );
        expect(reason({ ...HAT, where: { tradeable: false } }, ['Felt hat'], [])).toBe(
            'no hat (tradeable false) held or banked: Felt hat held has tradeable true',
        );
    });
    test('one that no item of the game fits is an error', () =>
        expect(() => tiers({ ...HAT, where: { prayer: { min: 10 } } }, data)).toThrow('fits hat (prayer 10 or more)'));
});

describe('resolve', () => {
    test('the best held serves, and a better one banked is told', () => {
        expect(resolve(AXE, account(['Bronze axe', 'Steel axe'], ['Iron axe']))).toEqual({
            from: 'held',
            item: 'Steel axe',
        });
        expect(resolve(AXE, account(['Steel axe'], ['Bronze axe', 'Adamant axe']))).toEqual({
            from: 'held',
            item: 'Steel axe',
            better: 'Adamant axe',
        });
    });
    test('none held: the best banked, unseen while no bank was read', () => {
        expect(resolve(AXE, account([], ['Bronze axe', 'Rune axe']))).toEqual({ from: 'bank', item: 'Rune axe' });
        expect(resolve(AXE, account([]))).toEqual({ from: 'unseen', reason: 'no axe held' });
        expect(resolve(STEEL_UP, account(['Bronze axe'], ['Iron axe']))).toMatchObject({ from: 'none' });
    });
});

describe('an intent in params', () => {
    test('takes only properties items have, and families there are', () => {
        expect(IntentSchema.safeParse(STEEL_UP).success).toBe(true);
        expect(IntentSchema.safeParse({ best: 'axe', where: { sharpness: 3 } }).success).toBe(false);
        expect(IntentSchema.safeParse({ best: 'spoon' }).success).toBe(false);
        for (const where of [{ tier: true }, { slot: { min: 1 } }, { special: 1 }])
            expect(IntentSchema.safeParse({ best: 'axe', where }).success).toBe(false);
        // @ts-expect-error no item has the property
        const wrong: Intent = { best: 'axe', where: { sharpness: 3 } };
        expect(() => tiers(wrong)).toThrow('fits axe (sharpness 3)');
    });
    test('its pattern takes the names whole: no broken axe, pickaxe or battleaxe', () => {
        const re = pattern(AXE);
        for (const name of tiers(AXE)) expect(re.test(name)).toBe(true);
        for (const name of ['Broken axe', 'Rune pickaxe', 'Rune battleaxe', 'Steel axe head'])
            expect(re.test(name)).toBe(false);
    });
    test('in words', () => expect(inWords(STEEL_UP)).toBe('axe (tier 6 or more)'));
});

const fighter = (held: string[], bank: string[], level = 85) =>
    account(held, bank, { attack: level, strength: level }, ['zanaris', 'dragon']);

describe('a weapon against a named monster', () => {
    const JAILER: Intent = { best: 'weapon', by: { against: 'jailer', rested: true } };

    test('no tool, staff or quest item is a weapon to fight with', () => {
        const all = tiers({ best: 'weapon' });
        for (const no of [
            'Rune axe',
            'Rune pickaxe',
            'Dramen staff',
            'Silver sickle(b)',
            'Poisoned dagger(p)',
            'Magic shortbow',
        ])
            expect(all).not.toContain(no);
        for (const yes of ['Dragon dagger', 'Excalibur', 'Bronze sword']) expect(all).toContain(yes);
    });
    test('is ordered by the kill: the dagger, its special ready, before the scimitar that has more strength', () => {
        const order = usable(JAILER, fighter([], []));
        expect(order.indexOf('Dragon dagger')).toBeLessThan(order.indexOf('Rune scimitar'));
        const tireless = usable({ best: 'weapon', by: { against: 'jailer' } }, fighter([], []));
        expect(tireless.indexOf('Rune scimitar')).toBeLessThan(tireless.indexOf('Dragon dagger'));
    });
    test('a banked one 5% better is taken, one a little better is not', () => {
        const { by } = JAILER;
        expect(toTake({ best: 'weapon', by }, fighter(['Mithril scimitar'], ['Dragon dagger']))).toBe('Dragon dagger');
        expect(toTake({ best: 'weapon', by }, fighter(['Dragon dagger'], ['Dragon longsword']))).toBeUndefined();
        expect(toTake({ best: 'weapon', by }, fighter([], ['Dragon dagger', 'Dragon longsword']))).toBe(
            'Dragon longsword',
        );
    });
    test('the levels it asks are the account’s', () => {
        expect(toTake(JAILER, fighter(['Bronze sword'], ['Dragon dagger', 'Mithril scimitar'], 40))).toBe(
            'Mithril scimitar',
        );
    });
    test('one worn serves, whatever the levels and quests say', () => {
        const worn = { ...account(['Dragon longsword'], []), worn: (n: string) => (n === 'Dragon longsword' ? 1 : 0) };
        expect(resolve(JAILER, worn)).toEqual({ from: 'held', item: 'Dragon longsword' });
        expect(resolve(JAILER, account(['Dragon longsword'], [])).from).toBe('none');
    });
    test('an npc the game does not have is an error', () =>
        expect(() => tiers({ best: 'weapon', by: { against: 'nobody' } })).toThrow());
    test('what slashes webs', () => {
        const blades = tiers({ best: 'weapon', where: { slashes: true } });
        expect(blades).toContain('Mithril scimitar');
        expect(blades).not.toContain('Rune warhammer');
    });
});
