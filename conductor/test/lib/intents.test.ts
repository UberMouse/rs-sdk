// `UPDATE_ITEM_FAMILIES=1 bun test conductor/test/lib/intents.test.ts` rewrites fixtures/item-families.txt: the diff is
// the change of what "the best" means, to read before it is committed.
import { describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    arrowsFor,
    BOW,
    armourAt,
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
    toFill,
    toKeep,
    toTake,
    toWear,
    toWield,
    usable,
    wornAt,
} from '../../lib/intents';
import { gameItems, type Item } from '../../lib/item-props';

/** An account that holds and has banked these, one of each; no bank seen without `bank`. */
const account = (held: string[], bank?: string[], levels: Record<string, number> = {}, quests: string[] = []) => ({
    held: (n: string) => held.filter(h => h === n).length,
    bank: (n: string) => bank?.filter(b => b === n).length,
    level: (skill: string) => levels[skill] ?? 1,
    questDone: (id: string) => quests.includes(id),
});
const stock = (held: Record<string, number>, bank: Record<string, number> | undefined) => ({
    ...account([]),
    held: (n: string) => held[n] ?? 0,
    bank: (n: string) => (bank ? (bank[n] ?? 0) : undefined),
});

describe('a fill: so many of what an intent means', () => {
    const FOOD: Intent = { best: 'food', where: { sure: { min: 7 } } };
    test('takes the best first and makes up what is short with the next', () => {
        expect(toFill({ fill: FOOD, count: 10 }, stock({}, { Trout: 20, Shark: 3, Tuna: 4 }))).toEqual([
            { item: 'Shark', count: 3 },
            { item: 'Tuna', count: 4 },
            { item: 'Trout', count: 3 },
        ]);
    });
    test('counts what is held, of whatever kind, and nothing else', () => {
        const held = stock({ Trout: 6, Bread: 4 }, { Shark: 9 });
        expect(toFill({ fill: FOOD, count: 10 }, held)).toEqual([{ item: 'Shark', count: 4 }]);
        expect(toFill({ fill: FOOD, count: 6 }, held)).toEqual([]);
    });
    test('leaves what is kept for later', () => {
        const leave = [{ item: 'Trout', count: 10 }];
        expect(toFill({ fill: FOOD, count: 5, leave }, stock({}, { Trout: 12 }))).toEqual([
            { item: 'Trout', count: 2 },
        ]);
        expect(toFill({ fill: FOOD, count: 5, leave }, stock({}, { Trout: 8 }))).toEqual([]);
    });
    test('nothing from a bank not seen', () => {
        expect(toFill({ fill: FOOD, count: 5 }, stock({}, undefined))).toEqual([]);
    });
});

/** An archer, by Ranged level. */
const archer = (ranged: number, held: Record<string, number>, bank: Record<string, number> = {}) => ({
    ...stock(held, bank),
    level: () => ranged,
});

const shot = (v: ReturnType<typeof archer>) => toFill({ fill: arrowsFor(v), count: 100 }, v)[0]?.item;
describe('bows and their arrows', () => {
    const ALL = { 'Iron arrow': 100, 'Mithril arrow': 100, 'Rune arrow': 100 };
    test('the bow is the one that hits most in the time: a short one before a longer of the same wood', () => {
        const bows = { Shortbow: 1, 'Yew shortbow': 1, 'Yew longbow': 1, 'Magic shortbow': 1, 'Ogre bow': 1 };
        expect(toTake(BOW, archer(50, {}, bows))).toBe('Magic shortbow');
        expect(toTake(BOW, archer(49, {}, bows))).toBe('Yew shortbow');
        expect(toTake(BOW, archer(39, {}, bows))).toBe('Shortbow');
    });
    test('the arrow depends on the bow meant: the best it is strong enough for', () => {
        expect(shot(archer(99, { Shortbow: 1 }, ALL))).toBe('Iron arrow');
        expect(shot(archer(99, { 'Willow shortbow': 1 }, ALL))).toBe('Mithril arrow');
        // the bank's bow is taken on the same visit
        expect(shot(archer(99, { Shortbow: 1 }, { ...ALL, 'Magic shortbow': 1 }))).toBe('Rune arrow');
        // and at a level that cannot draw it yet it changes nothing
        expect(shot(archer(49, { Shortbow: 1 }, { ...ALL, 'Magic shortbow': 1 }))).toBe('Iron arrow');
    });
    test('the Ogre bow, a crossbow and their shots are no bow and arrows', () => {
        for (const n of ['Ogre bow', 'Crossbow']) expect(tiers(BOW)).not.toContain(n);
        for (const n of ['Ogre arrow', 'Bolts']) expect(tiers({ best: 'arrow' })).not.toContain(n);
    });
});

const STEEL_UP: Intent = { best: 'axe', where: { tier: { min: 6 } } };

describe('the families of the game', () => {
    /** The worn gear by slot, against the fire giant. */
    const slots = (['head', 'body', 'legs', 'shield'] as const)
        .map(slot => armourAt(slot, 'firegiant'))
        .concat((['cape', 'neck', 'hands', 'feet'] as const).map(slot => wornAt(slot, 'firegiant')))
        .map(intent => {
            const rows = tiers(intent).map(n => {
                const i = gameItems().find(x => x.name === n)!;
                const bonus = [`slash ${i.slash}`, `strength ${i.strength}`, `slash defence ${i.slashDef}`].join(', ');
                const gates = [...i.wield.levels.map(l => `${l.skill} ${l.level}`), ...i.wield.quests];
                return `    ${n.padEnd(28)}${bonus.padEnd(44)}${gates.join(', ')}`.trimEnd();
            });
            return [`gear, ${intent.where!.slot}: against fire giants`, ...rows].join('\n');
        });
    const plain = (Object.entries(FAMILIES) as [FamilyName, Family][]).filter(([, f]) => !f.per);
    const families = plain.map(([name, { by, gate }]) => {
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
    const listed = [...families, ...slots];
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
        armour: false,
        guard: 0,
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
        const by = data.items.filter(i => i.slot === 'head').toSorted((x, y) => x.value - y.value);
        const from = by[2]!.value;
        // the least that reaches it first, what falls short after, the most of it first
        expect(tiers({ ...HAT, by: { low: 'value', from } }, data)).toEqual(
            [...by.slice(2), by[1]!, by[0]!].map(i => i.name),
        );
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

/** `worn` on, the rest banked. */
const wearing = (worn: string[], bank: string[], quests: string[] = []) => {
    const on = (n: string) => worn.filter(w => w === n).length;
    const levels = { attack: 70, strength: 70, defence: 40 };
    return { ...account([], bank, levels, quests), held: on, worn: on, inv: () => 0 };
};
describe('gear against a named monster', () => {
    const NECK = wornAt('neck', 'firegiant');
    const FEET = wornAt('feet', 'firegiant');

    test('the amulet that shortens the kill goes on over any other, and one of no help nowhere', () => {
        for (const on of [[], ['Ghostspeak amulet'], ['Amulet of accuracy']])
            expect(toWear(NECK, wearing(on, ['Amulet of power']))).toBe('Amulet of power');
        expect(toWear(NECK, wearing(['Amulet of glory'], ['Amulet of power']))).toBeUndefined();
        expect(toWear(NECK, wearing([], ['Ghostspeak amulet']))).toBeUndefined();
    });
    test('Strength comes before defence, and the quest an item asks is read', () => {
        expect(toWear(FEET, wearing(['Steel boots'], ['Climbing boots'], ['death']))).toBe('Climbing boots');
        expect(toWear(FEET, wearing(['Steel boots'], ['Climbing boots']))).toBeUndefined();
        expect(toWear(FEET, wearing(['Climbing boots'], ['Rune boots'], ['death']))).toBe('Rune boots');
    });
    test('armour goes by the defence against how the monster hits, and is no mask, quest clothes or Slayer gear', () => {
        const ids = tiers(armourAt('body', 'firegiant'));
        expect(ids.indexOf('Mithril platebody')).toBeLessThan(ids.indexOf('Mithril chainbody'));
        expect(ids).not.toContain('Khazard armour');
        const shields = tiers(armourAt('shield', 'firegiant'));
        for (const other of ['Mirror shield', 'Dragonfire shield', 'Wooden shield'])
            expect(shields).not.toContain(other);
    });
    test('is asked for by slot', () => expect(IntentSchema.safeParse({ best: 'gear' }).success).toBe(false));
});
