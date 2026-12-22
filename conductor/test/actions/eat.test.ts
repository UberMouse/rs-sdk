import { describe, expect, test } from 'bun:test';
import { EAT_ATTEMPT_TICKS, EAT_WAIT_TICKS, eat, eatDelayLeft } from '../../actions/eat';
import { world } from '../world';
import { refuse, runOp } from './harness';

const hurt = world().player({ hp: 4 }).inv('Bread', 1).inv('Shrimps', 2);
const shrimps = hurt.build().inventory.find(i => i.name === 'Shrimps')!;

const after = (text: string) => eatDelayLeft(hurt.message(text).build());

describe('eat', () => {
    test('sends Eat on the food and reports the HP it gained', async () => {
        const { result, sends } = await runOp(
            [hurt.build(), hurt.inv('Shrimps', 1).player({ hp: 7 }).tick(1).build()],
            ctx => eat(ctx, shrimps),
        );
        expect(result).toEqual({ ok: true, hpGained: 3 });
        expect(sends).toEqual([
            { type: 'useInventoryItem', slot: shrimps.slot, optionIndex: 1, reason: 'Eat Shrimps' },
        ]);
    });

    test('HP rising on its own (regeneration) is not an eat that landed', async () => {
        const { result } = await runOp([hurt.build(), hurt.player({ hp: 5 }).tick(1).build()], ctx =>
            eat(ctx, shrimps, EAT_ATTEMPT_TICKS),
        );
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });

    test('one used up is enough at full HP: nothing to gain', async () => {
        const full = world().inv('Shrimps', 2);
        const food = full.build().inventory[0]!;
        const { result } = await runOp([full.build(), full.inv('Shrimps', 1).tick(1).build()], ctx => eat(ctx, food));
        expect(result).toEqual({ ok: true, hpGained: 0 });
    });

    test('a drink counts as food', async () => {
        const beer = world()
            .player({ hp: 4 })
            .inv('Beer', 1, { id: 1917, options: [{ text: 'Drink', opIndex: 1 }] });
        const item = beer.build().inventory[0]!;
        const { result, sends } = await runOp(
            [beer.build(), beer.player({ hp: 5 }).inv('Beer', 0).tick(1).build()],
            ctx => eat(ctx, item),
        );
        expect(result).toEqual({ ok: true, hpGained: 1 });
        expect(sends[0]).toMatchObject({ reason: 'Drink Beer' });
    });

    test('an item with no Eat or Drink option is refused before sending', async () => {
        const logs = world().inv('Logs', 1);
        const { result, sends } = await runOp(logs.series(1), ctx => eat(ctx, logs.build().inventory[0]!));
        expect(result).toEqual({ ok: false, reason: 'no-option', message: 'No eat/drink option on Logs' });
        expect(sends).toEqual([]);
    });

    test('nothing changing within the wait is a timeout', async () => {
        const { result, driver } = await runOp(hurt.series(1), ctx => eat(ctx, shrimps));
        expect(result).toEqual({ ok: false, reason: 'timeout', message: 'Failed to eat Shrimps' });
        expect(driver.state().tick).toBe(EAT_WAIT_TICKS);
    });

    test('a shorter wait is a timeout after that many ticks', async () => {
        const { result, driver } = await runOp(hurt.series(1), ctx => eat(ctx, shrimps, EAT_ATTEMPT_TICKS));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(driver.state().tick).toBeLessThan(EAT_WAIT_TICKS);
    });

    test('a refused send is send-failed', async () => {
        const { result, driver } = await runOp(hurt.series(1), ctx => eat(ctx, shrimps), { respond: refuse });
        expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
        expect(driver.ticksElapsed).toBe(0);
    });

    describe('the eat delay', () => {
        const eaten = hurt.message('You eat the shrimps.');

        test('is over 2 ticks after the tick of the last eat', () => {
            expect(eaten.series(4).map(s => eatDelayLeft(s))).toEqual([2, 1, 0, 0]);
        });

        test('is as long after a dose, a tick longer after a karambwan or gnome food', () => {
            expect(after('You drink some of your restore prayer potion.')).toBe(2);
            expect(after('You drink the wine.')).toBe(2);
            for (const f of ['Karambwan', 'crunchies', "toad's legs", 'tangled toads legs', 'worm hole'])
                expect(after(`You eat the ${f}.`)).toBe(3);
        });

        test('for a dose counts from another dose, not from a fish', () => {
            expect(eatDelayLeft(eaten.build(), true)).toBe(0);
            expect(eatDelayLeft(hurt.message('You drink some of your attack potion.').build(), true)).toBe(2);
            expect(eatDelayLeft(hurt.message('You eat the Karambwan.').build(), true)).toBe(3);
        });

        test("is not started by a player's chat or nothing at all", () => {
            expect(eatDelayLeft(hurt.message('You eat the shrimps.', 2).build())).toBe(0);
            expect(eatDelayLeft(hurt.build())).toBe(0);
        });

        test('an eat waits it out, and takes the food from where the pack then shows it', async () => {
            const moved = hurt.inv('Shrimps', 0).inv('Logs', 1).inv('Shrimps', 1);
            const slot = moved.build().inventory.find(i => i.name === 'Shrimps')!.slot;
            expect(slot).not.toBe(shrimps.slot);
            const { sends, driver } = await runOp(
                eaten.series(12, (w, i) => (i >= 1 ? w.inv('Shrimps', 0).inv('Logs', 1).inv('Shrimps', 1) : w)),
                ctx => eat(ctx, shrimps, 1),
            );
            expect(sends).toMatchObject([{ slot }]);
            expect(driver.state().tick).toBe(3);
        });

        test('with none left once it is over, nothing is sent', async () => {
            const { result, sends } = await runOp(
                eaten.series(4, (w, i) => (i >= 1 ? w.inv('Shrimps', 0) : w)),
                ctx => eat(ctx, shrimps),
            );
            expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'no Shrimps left' });
            expect(sends).toEqual([]);
        });

        test('a wine waits for it as food does', async () => {
            const w = eaten.inv('Jug of wine', 1, { id: 1993, options: [{ text: 'Drink', opIndex: 1 }] });
            const wine = w.build().inventory.find(i => i.name === 'Jug of wine')!;
            const { driver } = await runOp(w.series(6), ctx => eat(ctx, wine, 1));
            expect(driver.state().tick).toBe(3);
        });

        test('a potion does not wait for a bite', async () => {
            const w = eaten.inv('Prayer potion(4)', 1, { id: 2434, options: [{ text: 'Drink', opIndex: 1 }] });
            const potion = w.build().inventory.find(i => i.name.startsWith('Prayer'))!;
            const { driver } = await runOp(w.series(5), ctx => eat(ctx, potion, 1));
            expect(driver.state().tick).toBe(1);
        });
    });
});
