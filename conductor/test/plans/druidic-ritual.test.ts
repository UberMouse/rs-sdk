// druidic-ritual: a crowded pack left by an earlier quest is banked before anything else.
import { describe, expect, test } from 'bun:test';
import { retryUnhurt } from '../../lib/on-fail';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/druidic-ritual';
import { ended } from '../view';
import { resumed } from './resumed';
import { type World, world } from '../world';

const noJournal = { text: () => null, age: () => null };
const viewOf = (
    w: World,
    journal: unknown = noJournal,
    failed: string[] = [],
    bank: Record<string, number> | null = null,
) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(0, failed.includes(p.name) ? 1 : 0)])),
        last: null,
        bank: bank && new Map(Object.entries(bank)),
        journal: journal as never,
        slayer: undefined,
    });
/** A journal showing `text`. */
const says = (text: string) => ({ text: () => text, age: () => 1 });
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const fed = world().inv('Swordfish', 3, { id: 373 });
/** Every meat dipped, at the cauldron door, with a suit attacking. */
const attacked = (reachable: boolean) =>
    fed
        .inv('Enchanted beef', 1, { id: 522 })
        .player({ at: { x: 2892, z: 9831, level: 0 }, inCombat: true })
        .npc('Suit of armour', 2891, 9831, { attacking: true, reachable });

describe('druidic-ritual: a crowded pack', () => {
    test('leftover essence filling the pack is banked first, keeping what the quest uses', () => {
        expect(picks(viewOf(fed.inv('Rune essence', 23, { id: 1436 })))).toBe('bank-junk');
        const i = plan.phases.findIndex(p => p.name === 'bank-junk');
        expect(planParams(plan).phases[i]?.params).toMatchObject({
            depositAllExcept: expect.arrayContaining(['Swordfish', 'Raw beef', 'Coins']),
        });
    });

    test('a pack with room is left alone, as is a crowded pack of food', () => {
        expect(picks(viewOf(fed.inv('Rune essence', 5, { id: 1436 })))).toBe('chicken');
        expect(picks(viewOf(world().inv('Swordfish', 26, { id: 373 })))).toBe('chicken');
    });
});

const pick = (w: World, bank: Record<string, number> | null, failed: string[] = []) =>
    picks(viewOf(w, says('back to Kaqemeex'), failed, bank));

test('with the meats handed in, the Pestle is bought below, once, by an account that has none', () => {
    const upstairs = fed
        .quests({ druid: 'started' })
        .player({ at: { x: 2897, z: 3427, level: 1 } })
        .inv('Coins', 50, { id: 995 });
    expect(pick(upstairs, { Coins: 1 })).toBe('pestle');
    // an empty shelf is not asked twice; one owned, or a bank not seen, asks for none
    expect(pick(upstairs, { Coins: 1 }, ['pestle'])).toBe('kaqemeex-finish');
    expect(pick(upstairs, { 'Pestle and mortar': 1 })).toBe('kaqemeex-finish');
    expect(pick(upstairs, null)).toBe('kaqemeex-finish');
});

describe('druidic-ritual: food for the hunts', () => {
    test('a bank visit that failed is made again, and no hunt starts on less than three', () => {
        const hungry = world().inv('Swordfish', 2, { id: 373 });
        expect(picks(viewOf(hungry))).toBe('bank-food');
        expect(picks(viewOf(hungry, noJournal, ['bank-food']))).toBe('bank-food');
        expect(picks(viewOf(fed, noJournal, ['chicken']))).toBe('chicken');
    });

    test('a hunt lost on low Hitpoints is not begun again', () => {
        for (const name of ['chicken', 'cow', 'rat', 'bear'])
            expect(plan.phases.find(p => p.name === name)).toMatchObject({ onFail: retryUnhurt, maxFails: 3 });
    });
});

describe('druidic-ritual: the suits at the cauldron door', () => {
    const suit = fed.player({ at: { x: 2892, z: 9831, level: 0 } }).npc('Suit of armour', 2888, 9831);

    test('they are fought on the way in, with meat still to dip', () => {
        expect(picks(viewOf(suit.inv('Raw beef', 1, { id: 2132 })))).toBe('suit');
    });

    test('one still attacking is fought back while in reach, and left alone behind the shut door', () => {
        expect(picks(viewOf(attacked(true)))).toBe('suit');
        expect(picks(viewOf(attacked(false)))).not.toBe('suit');
    });

    test('with every meat dipped they are left standing behind the door', () => {
        expect(picks(viewOf(suit.inv('Enchanted beef', 1, { id: 522 })))).not.toBe('suit');
    });
});

test('druidic-ritual: a first talk with Sanfew that failed is made again before the cauldron', () => {
    const meats = { 'Raw beef': 1, 'Raw chicken': 1, 'Raw rat meat': 1, 'Raw bear meat': 1 };
    const at = { x: 2897, z: 3427, level: 1 };
    const o = { quest: 'druid', at, held: { ...meats, Swordfish: 3 }, journal: 'I should speak to Sanfew' };
    expect(resumed(plan, { ...o, failed: 'sanfew-start' })).toBe('sanfew-start');
    expect(resumed(plan, { ...o, ran: ['sanfew-start'] })).toBe('cauldron');
});

describe('druidic-ritual: begun, with no meat held', () => {
    const begun = fed.quests({ druid: 'started' });

    test('the journal is read first', () =>
        expect(picks(viewOf(begun, { text: () => undefined, age: () => undefined }))).toBe('journal-read'));

    test('meats a death dropped are hunted again', () => {
        const due = says('Sanfew told me for the ritual they would need me to place raw bear meat, raw chicken');
        expect(picks(viewOf(begun, due))).toBe('chicken');
    });

    test('meats handed in: Kaqemeex', () => {
        expect(picks(viewOf(begun, says('I should speak to Kaqemeex again and claim my reward')))).toBe(
            'kaqemeex-finish',
        );
    });

    test('handed in since the journal was read: Kaqemeex, not a second hunt', () => {
        const due = says('Sanfew told me for the ritual they would need me to place raw bear meat, raw chicken');
        const v = viewOf(begun, due);
        expect(picks({ ...v, runs: name => (name === 'sanfew-turnin' ? 1 : v.runs(name)) })).toBe('kaqemeex-finish');
    });
});
