// The poisoned, foodless bot beside the Seers bank (conductor5, 2026-12-22, tick 108463 of the slayer-chaeldar run, fixture
// seers-poisoned-no-food): its restock was refused "in combat ... handle the attacker first" until the poison killed it.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { isAttacked } from '../../lib/interrupts';
import { poisonOnly, poisonPin, POISON_LASTS_TICKS } from '../../lib/poison';
import bank from '../../tasks/bank';
import { bankReact, walking } from '../react';
import { simulate } from '../simulate';
import { loadFixture, world } from '../world';

const recorded = () => loadFixture('seers-poisoned-no-food');
/** The same state after the buffer scrolled past "You have been poisoned!". */
const scrolled = (s: BotWorldState): BotWorldState => ({
    ...s,
    gameMessages: s.gameMessages.filter(m => !/poisoned/i.test(m.text)),
});
const RESTOCK = {
    area: { x: 2727, z: 3493, radius: 4, level: 0 },
    withdraw: [{ item: 'Swordfish', count: 16, upTo: true, fillTo: { items: ['Swordfish'], count: 16 } }],
};
/** An eaten fish leaves the pack and heals 14 (`consume` alone leaves HP where it was). */
const eating = (): NonNullable<Parameters<typeof simulate>[1]['react']> => {
    const inner = walking(bankReact([{ name: 'Swordfish', count: 40, id: 373 }]));
    let eaten = 0;
    return (action, state) => {
        const effect = inner(action, state);
        if (action.type !== 'useInventoryItem' || !effect) return effect;
        const healed = Math.min(99, state.player!.hp + 14 * ++eaten);
        return s => world(effect(s)).player({ hp: healed }).build();
    };
};
const restock = (start: BotWorldState) => simulate(bank, { params: RESTOCK, timeline: [start], react: eating() });

describe('poisoned with no food beside a bank', () => {
    test('the recorded state is not attacked: the hits are the poison', () => {
        expect(recorded().player?.combat.inCombat).toBe(true);
        expect(poisonOnly(recorded())).toBe(true);
        expect(isAttacked(recorded())).toBe(false);
    });

    test('the restock opens the bank and the bot eats', async () => {
        const r = await restock(recorded());
        expect(r.result.status).toBe('done');
        const eats = r.driver.commands.filter(c => c.type === 'send' && c.action.type === 'useInventoryItem');
        expect(eats.length).toBeGreaterThan(0);
    });

    test('with the message scrolled out the hits read as an attack, and the run is refused', async () => {
        expect(isAttacked(scrolled(recorded()))).toBe(true);
        const r = await restock(scrolled(recorded()));
        expect(r.result.reason).toContain('handle the attacker first');
    });

    test('the pin keeps the message once seen', async () => {
        const pin = poisonPin();
        pin(recorded());
        const later = pin({ ...scrolled(recorded()), tick: recorded().tick + 30 });
        expect(poisonOnly(later)).toBe(true);
        const r = await restock(pin(scrolled(recorded())));
        expect(r.result.status).toBe('done');
    });

    test('the pin ends on an antipoison, a death, or a long quiet', () => {
        const s = recorded();
        for (const text of ['You drink some of your antipoison potion.', 'Oh dear, you are dead!']) {
            const pin = poisonPin();
            pin(s);
            const cured = world(scrolled(s)).message(text).build();
            expect(poisonOnly(pin(cured))).toBe(false);
            expect(poisonOnly(pin(scrolled(s)))).toBe(false);
        }
        const pin = poisonPin();
        pin(s);
        expect(poisonOnly(pin({ ...scrolled(s), tick: s.tick + POISON_LASTS_TICKS + 1 }))).toBe(false);
    });
});
