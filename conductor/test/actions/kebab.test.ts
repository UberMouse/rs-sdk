import { describe, expect, test } from 'bun:test';
import { buyKebabs, kebabMemory, kebabRoom, STILL_TICKS } from '../../actions/kebab';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { kebabSeller, shopWorld, type SellerOptions } from '../kebab-seller';
import { world } from '../world';

async function buy(coins: number, want: number, seller: SellerOptions = {}, state = shopWorld(coins)) {
    const s = kebabSeller(seller);
    const driver = new TimelineDriver([state], { react: s.react, respond: s.respond });
    const r = await interpret(buyKebabs(driver, 7, want, kebabMemory()), { driver });
    if (r.kind !== 'returned') throw new Error(`buyKebabs did not return: ${JSON.stringify(r)}`);
    return { result: r.value, driver, seller: s };
}

const purse = (n: number, logs: number) => world().inv('Coins', n).inv('Logs', logs).build();

describe('kebabRoom', () => {
    test('is the coins while they fit, the last coin freeing its slot', () => {
        expect(kebabRoom(purse(28, 0))).toBe(28);
        expect(kebabRoom(purse(3, 27))).toBe(0);
        expect(kebabRoom(purse(1, 27))).toBe(1);
        expect(kebabRoom(purse(100, 0))).toBe(27);
        expect(kebabRoom(world().build())).toBe(0);
    });
});

describe('buyKebabs', () => {
    test('buys `want`', async () => {
        const { result, seller } = await buy(10, 3);
        expect(result).toEqual({ ok: true, bought: 3 });
        expect(seller.bought()).toBe(3);
    });

    test('says why it could buy none', async () => {
        expect((await buy(0, 3)).result).toMatchObject({ ok: false, reason: 'no-coins' });
        const full = world().inv('Coins', 5).inv('Logs', 27).build();
        expect((await buy(5, 3, {}, full)).result).toMatchObject({ ok: false, reason: 'no-room' });
    });

    test('a seller not in view is no-seller', async () => {
        const { result } = await buy(5, 1, {}, world().inv('Coins', 5).build());
        expect(result).toMatchObject({ ok: false, reason: 'no-seller' });
    });

    test('standing still unanswered, it sends the Talk-to again', async () => {
        // the first Talk-to never gets there
        const { result, driver } = await buy(5, 1, { lost: n => n === 1 });
        expect(result).toEqual({ ok: true, bought: 1 });
        const talks = driver.commands.filter(c => c.type === 'send' && c.action.type === 'interactNpc');
        expect(talks).toHaveLength(2);
        expect(driver.ticksElapsed).toBeLessThanOrEqual(STILL_TICKS + 4);
    });

    test('a first continue refused is a miss, not an old client', async () => {
        const s = kebabSeller();
        let continues = 0;
        const driver = new TimelineDriver([shopWorld(5)], {
            react: s.react,
            // the first batch's two continues
            respond: a =>
                a.type === 'clickDialogOption' && ++continues <= 2
                    ? { success: false, message: 'Failed to click dialog option' }
                    : s.respond(a),
        });
        const memory = kebabMemory();
        const r = await interpret(buyKebabs(driver, 7, 1, memory), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: true, bought: 1 } });
        expect(memory.noAhead).toBe(false);
    });

    test('a third click refused after the first was taken is an old client', async () => {
        const s = kebabSeller({ oldClient: true });
        const driver = new TimelineDriver([shopWorld(5)], { react: s.react, respond: s.respond });
        const memory = kebabMemory();
        await interpret(buyKebabs(driver, 7, 2, memory), { driver });
        expect(memory.noAhead).toBe(true);
    });

    test('no-sale after tries that bought nothing', async () => {
        expect((await buy(5, 1, { deaf: true })).result).toMatchObject({ ok: false, reason: 'no-sale' });
    });
});
