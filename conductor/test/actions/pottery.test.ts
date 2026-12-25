import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import { fire, shape, soften, unfiredOf } from '../../actions/pottery';
import { type World, world } from '../world';
import { runOp } from './harness';

const WHEEL = { x: 3087, z: 3409 };
const MENU = ['Pot', 'Pie Dish', 'Bowl'].flatMap(p => ['Make X', 'Make 10', 'Make 5', `\\n\\n\\n\\n${p}`]);
const SOFT = 1761;
const DONE = 'You now have some soft workable clay.';
const BASE = world().skill('Crafting', 1, 0);
const clayKit = BASE.inv('Clay', 1, { id: 434 }).inv('Bucket of water', 1, { id: 1929 });
const wheelKit = BASE.inv('Soft clay', 1, { id: SOFT }).loc("Potter's Wheel", WHEEL.x, WHEEL.z).tick(1);
const ovenKit = BASE.inv('Unfired pot', 1, { id: 1787 }).loc('Pottery Oven', 3084, 3407).tick(1);
const menu = (w: World) => w.dialog({ options: MENU });
const wheel = (ws: World) => ws.build().nearbyLocs[0]!;
const oven = (ws: World) => ws.build().nearbyLocs[0]!;
const useClay: BotAction = {
    type: 'useItemOnLoc',
    itemSlot: 0,
    x: WHEEL.x,
    z: WHEEL.z,
    locId: wheel(wheelKit).id,
    reason: "use Soft clay on Potter's Wheel",
};
const choose = (optionIndex: number, label: string): BotAction => ({
    type: 'clickDialogOption',
    optionIndex,
    reason: `shape ${label}`,
});
const SHAPED = (w: World) => w.inv('Soft clay', 0).inv('Unfired pot', 1, { id: 1787 }).skill('Crafting', 1, 157);

describe('soften', () => {
    test('uses the water on the clay and waits for the soft clay', async () => {
        const states = [
            clayKit.tick(0),
            clayKit.tick(1),
            BASE.inv('Soft clay', 1, { id: SOFT }).inv('Bucket', 1, { id: 1925 }).tick(2),
            BASE.inv('Soft clay', 1, { id: SOFT }).inv('Bucket', 1, { id: 1925 }).tick(3).message(DONE),
        ].map(w => w.build());
        const { result, sends } = await runOp(states, ctx => soften(ctx));
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useItemOnItem', sourceSlot: 1, targetSlot: 0, reason: 'use Bucket of water on Clay' },
        ]);
    });
});

/** Soft clay used at tick 1, the menu open at ticks 2-3, the item shaped at tick 5. */
const shaping = (made: (w: World) => World = SHAPED) => [
    wheelKit,
    menu(wheelKit.tick(2)),
    menu(wheelKit.tick(3)),
    wheelKit.tick(4),
    made(wheelKit.tick(5)),
];

describe('shape', () => {
    test('uses the soft clay on the wheel, clicks the product by label and waits for the xp', async () => {
        const { result, sends } = await runOp(
            shaping().map(w => w.build()),
            ctx => shape(ctx, wheel(wheelKit), 'pot'),
        );
        expect(result).toEqual({ ok: true, xpGained: 157 });
        // The make-1 button is the fourth of a product's four, after Make X, 10 and 5.
        expect(sends).toEqual([useClay, choose(3, 'Pot')]);
        const bowl = await runOp(
            shaping().map(w => w.build()),
            ctx => shape(ctx, wheel(wheelKit), 'bowl'),
        );
        expect(bowl.sends[1]).toEqual(choose(11, 'Bowl'));
    });
});

const fired = (w: World, xp = 157) => w.inv('Unfired pot', 0).inv('Pot', 1, { id: 1931 }).skill('Crafting', 1, xp);
const useOven = (o = oven(ovenKit)): BotAction => ({
    type: 'useItemOnLoc',
    itemSlot: 0,
    x: o.x,
    z: o.z,
    locId: o.id,
    reason: 'fire Unfired pot in Pottery Oven',
});

describe('fire', () => {
    test('uses the unfired item on the oven and reports the xp', async () => {
        const { result, sends } = await runOp(
            [ovenKit, ovenKit.tick(2), fired(ovenKit.tick(5))].map(w => w.build()),
            ctx => fire(ctx, unfiredOf('pot'), oven(ovenKit)),
        );
        expect(result).toEqual({ ok: true, cracked: false, xpGained: 157 });
        expect(sends).toEqual([useOven()]);
    });

    test('a cracked item is gone with no xp: ok, cracked', async () => {
        const cracked = ovenKit.tick(5).inv('Unfired pot', 0);
        const { result } = await runOp(
            [ovenKit, cracked].map(w => w.build()),
            ctx => fire(ctx, unfiredOf('pot'), oven(ovenKit)),
        );
        expect(result).toEqual({ ok: true, cracked: true, xpGained: 0 });
    });
});
