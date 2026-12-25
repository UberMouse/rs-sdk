import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import { isSkillMenu, SMITHING_INTERFACE } from '../../actions/dismiss';
import { smelt, smith, SMITH_DELAY_TICKS, SMITH_MAKE_TICKS, smithingButton } from '../../actions/smith';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { type Guard, interpret } from '../../core/interpret';
import type { Step } from '../../lib/task';
import { runTask } from '../engine/harness';
import { type World, world } from '../world';
import { runOp } from './harness';

const ANVIL_AT = { x: 3188, z: 3421 };
const FURNACE_AT = { x: 3226, z: 3255 };
const BRONZE_BAR = /^bronze bar$/i;
const DAGGER_ID = 1205;

/** One bronze bar on the anvil makes a dagger for 125 xp (12.5 in tenths). */
const anvilKit = world()
    .player({ at: { x: ANVIL_AT.x + 1, z: ANVIL_AT.z } })
    .skill('Smithing', 1, 0)
    .inv('Hammer', 1)
    .inv('Bronze bar', 1)
    .loc('Anvil', ANVIL_AT.x, ANVIL_AT.z, { id: 2783 })
    .tick(0);
const anvil = anvilKit.build().nearbyLocs[0]!;
const anvilOpen = (w: World) => w.modal(SMITHING_INTERFACE);
const forged = (w: World) =>
    w.inv('Bronze bar', 0).inv('Bronze dagger', 1, { id: DAGGER_ID }).skill('Smithing', 1, 125);

const useBar: BotAction = {
    type: 'useItemOnLoc',
    itemSlot: 1,
    x: ANVIL_AT.x,
    z: ANVIL_AT.z,
    locId: 2783,
    reason: 'use Bronze bar on Anvil',
};
const clickDagger: BotAction = {
    type: 'clickComponentWithOption',
    componentId: 1119,
    optionIndex: 1,
    slot: 0,
    reason: 'smith dagger',
};
const closeAnvil: BotAction = { type: 'closeModal', reason: 'close smithing interface' };

/** The bar used at tick 0, the interface open at ticks 2-3, the dagger made at tick 4. */
const smithing = (made: (w: World) => World = forged) => [
    anvilKit.build(),
    anvilKit.tick(1).build(),
    anvilOpen(anvilKit.tick(2)).build(),
    anvilOpen(anvilKit.tick(3)).build(),
    made(anvilKit.tick(4)).build(),
];

/** A closeModal takes the anvil interface (or any main modal) and any dialog away from the next tick on, then is spent. */
const closes: TimelineOptions['react'] = action =>
    action.type === 'closeModal'
        ? s => (s.interface.isOpen || s.dialog.isOpen ? world(s).modal(false).dialog(false).build() : s)
        : undefined;
/** Iron's failure: the ore goes into the furnace and no bar comes out. */
const impure = (w: World) => w.inv('Copper ore', 0).message('The ore is too impure and you fail to refine it.');
const sentOf = (driver: TimelineDriver) => driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));

describe('smith', () => {
    test('a batch of 5 clicks the Make 5 button and waits for all five products', async () => {
        const kit = anvilKit.inv('Bronze bar', 5);
        const made = (n: number, t: number) =>
            kit
                .inv('Bronze bar', 5 - n)
                .inv('Bronze dagger', n, { id: DAGGER_ID })
                .skill('Smithing', 1, 125 * n)
                .tick(t)
                .build();
        const states = [
            kit.build(),
            kit.tick(1).build(),
            anvilOpen(kit.tick(2)).build(),
            anvilOpen(kit.tick(3)).build(),
            // The server makes one every 5 ticks: ticks 4, 9, 14, 19 and 24.
            ...[1, 2, 3, 4, 5].flatMap(n => [0, 1, 2, 3, 4].map(i => made(n, 5 * n - 1 + i))),
        ];
        const { result, sends, driver } = await runOp(states, ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR, 5));
        expect(result).toEqual({ ok: true, xpGained: 625, product: 'dagger', message: 'Smithed 5 dagger' });
        expect(sends).toEqual([useBar, { ...clickDagger, optionIndex: 2 }]);
        expect(driver.state().tick).toBe(24 + SMITH_DELAY_TICKS);
    });

    test('a level-up box that stops a batch ends the op with the products so far', async () => {
        const kit = anvilKit.inv('Bronze bar', 5);
        const made = (n: number, t: number) =>
            kit
                .inv('Bronze bar', 5 - n)
                .inv('Bronze dagger', n, { id: DAGGER_ID })
                .skill('Smithing', 1, 125 * n)
                .tick(t);
        const states = [
            kit.build(),
            kit.tick(1).build(),
            anvilOpen(kit.tick(2)).build(),
            anvilOpen(kit.tick(3)).build(),
            made(1, 4).build(),
            made(2, 9).build(),
            made(2, 12)
                .dialog({ options: ['Click here to continue'] })
                .build(),
        ];
        const { result } = await runOp(states, ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR, 5), {
            react: closes,
        });
        expect(result).toMatchObject({ ok: true, xpGained: 250 });
        expect(result.ok && result.message).toContain('Smithed 2 of 5 dagger');
    });

    test('a product is found by name with spaces and hyphens ignored, on its column and row', () => {
        expect(smithingButton('Med-helm')).toMatchObject({ component: 1122, slot: 0 });
        expect(smithingButton('2h sword')).toMatchObject({ component: 1119, slot: 4 });
        expect(smithingButton('platebody')).toMatchObject({ component: 1121, slot: 3 });
        expect(smithingButton('kite shield')).toMatchObject({ component: 1122, slot: 3 });
        expect(smithingButton('kiteshield')).toMatchObject({ component: 1122, slot: 3 });
        // No partial match: "sword" is the sword, never the longsword or the 2h.
        expect(smithingButton('sword')).toMatchObject({ component: 1119, slot: 1 });
        expect(smithingButton('swor')).toBeUndefined();
    });

    test('needs an item named exactly Hammer, the bar asked for and a product it knows, before sending anything', async () => {
        const warhammer = world().inv('Bronze warhammer', 1, { id: 1337 }).inv('Bronze bar', 1);
        const noHammer = await runOp(warhammer.series(1), ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR));
        expect(noHammer.result).toMatchObject({ ok: false, reason: 'no-hammer' });
        const iron = world().inv('Hammer', 1).inv('Iron bar', 1);
        const noBars = await runOp(iron.series(1), ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR));
        expect(noBars.result).toMatchObject({ ok: false, reason: 'no-bars' });
        const unknown = await runOp(anvilKit.series(1), ctx => smith(ctx, anvil, 'claws', BRONZE_BAR));
        expect(unknown.result).toMatchObject({ ok: false, reason: 'unknown-product' });
        for (const r of [noHammer, noBars, unknown]) expect(r.sends).toEqual([]);
    });

    test('nails are steel only: an iron bar is refused with no send, a steel bar clicks the nails button', async () => {
        const iron = await runOp(world().inv('Hammer', 1).inv('Iron bar', 1).series(1), ctx =>
            smith(ctx, anvil, 'nails', /^iron bar$/i),
        );
        expect(iron.result).toMatchObject({ ok: false, reason: 'unknown-product' });
        expect(iron.sends).toEqual([]);
        const steelKit = anvilKit.inv('Bronze bar', 0).inv('Steel bar', 1);
        const steel = await runOp(
            [
                steelKit.build(),
                steelKit.tick(1).build(),
                anvilOpen(steelKit.tick(2)).build(),
                anvilOpen(steelKit.tick(3)).build(),
            ],
            ctx => smith(ctx, anvil, 'nails', /^steel bar$/i),
        );
        expect(steel.sends[1]).toEqual({
            type: 'clickComponentWithOption',
            componentId: 1123,
            optionIndex: 1,
            slot: 3,
            reason: 'smith nails',
        });
    });

    test("the game's level box is level-too-low, before the interface opens or after the click", async () => {
        const metal = 'You need a Smithing level of at least 15 to work irons.';
        const before = [anvilKit.build(), anvilKit.tick(1).recentDialog([metal]).build()];
        const r1 = await runOp(before, ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR));
        expect(r1.result).toMatchObject({ ok: false, reason: 'level-too-low' });
        const product = 'You need a Smithing level of 18 to make a platebody.';
        const r2 = await runOp(
            smithing(w => w.recentDialog([product])),
            ctx => smith(ctx, anvil, 'platebody', BRONZE_BAR),
        );
        expect(r2.result).toMatchObject({ ok: false, reason: 'level-too-low' });
    });

    test('no xp within its wait after the click is a timeout, and the interface left open is closed', async () => {
        const states = [
            anvilKit,
            anvilKit.tick(1),
            ...anvilOpen(anvilKit.tick(2))
                .series(40)
                .map(s => world(s)),
        ].map(w => w.build());
        const { result, sends, driver } = await runOp(states, ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR), {
            react: closes,
        });
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(sends).toEqual([useBar, clickDagger, closeAnvil]);
        expect(driver.state().interface.isOpen).toBe(false);
        expect(driver.state().tick).toBe(2 + SMITH_MAKE_TICKS + 1);
    });
});

describe('smith owns the smithing interface', () => {
    test('one already open is closed before the bar is used, not mistaken for the new one', async () => {
        // Open from the start, gone once closed, open again from tick 4 when the bar has opened it.
        const states = [
            anvilOpen(anvilKit),
            anvilOpen(anvilKit.tick(1)),
            anvilKit.tick(2),
            anvilKit.tick(3),
            ...[4, 5].map(i => anvilOpen(anvilKit.tick(i))),
            forged(anvilKit.tick(6)),
        ].map(w => w.build());
        const { result, sends } = await runOp(states, ctx => smith(ctx, anvil, 'dagger', BRONZE_BAR), {
            react: closes,
        });
        expect(result).toMatchObject({ ok: true });
        expect(sends).toEqual([closeAnvil, useBar, clickDagger]);
    });

    test('cancelled with the interface open and before the click, it closes it in cleanup', async () => {
        // The interface shows at tick 2, the tick the guard fires on, so the op is cancelled inside its
        // wait for the interface, before it clicks.
        const states = [anvilKit, anvilKit.tick(1), anvilOpen(anvilKit.tick(2)), anvilOpen(anvilKit.tick(3))].map(w =>
            w.build(),
        );
        const driver = new TimelineDriver(states, { react: closes });
        const abort: Guard = { name: 'abort', policy: 'abort', when: s => s.tick >= 2, run: () => ({ fail: 'x' }) };
        const r = await interpret(smith(driver, anvil, 'dagger', BRONZE_BAR), { driver, guards: [abort] });
        expect(r.kind).toBe('aborted');
        expect(sentOf(driver)).toEqual([useBar, closeAnvil]);
        expect(driver.state().interface.isOpen).toBe(false);
    });

    test('cancelled after the bar was used and before the interface showed, it waits for it and closes it', async () => {
        const states = [
            anvilKit,
            anvilKit.tick(1),
            anvilKit.tick(2),
            anvilOpen(anvilKit.tick(3)),
            anvilOpen(anvilKit.tick(4)),
        ].map(w => w.build());
        const driver = new TimelineDriver(states, { react: closes });
        const abort: Guard = { name: 'abort', policy: 'abort', when: s => s.tick === 1, run: () => ({ fail: 'x' }) };
        const r = await interpret(smith(driver, anvil, 'dagger', BRONZE_BAR), { driver, guards: [abort] });
        expect(r.kind).toBe('aborted');
        expect(sentOf(driver)).toEqual([useBar, closeAnvil]);
        expect(driver.state().interface.isOpen).toBe(false);
    });
});

describe('smith under the engine: its own interface vs the guards', () => {
    const step: Step = {
        name: 'smith',
        when: () => true,
        *run(ctx) {
            const r = yield* smith(ctx, anvil, 'dagger', BRONZE_BAR);
            return r.ok ? { done: `made ${r.product}` } : { fail: r.message };
        },
    };

    test('the interface guard never fires on the open smithing interface', async () => {
        const r = await runTask([step], smithing());
        expect(r.result.reason).toBe('smith: made dagger');
        expect(r.sends).toEqual(['use Bronze bar on Anvil', 'smith dagger']);
        expect(r.result.stepRuns['interrupt:interface']).toBeUndefined();
    });
});

// The furnace's smelting menu: Smelt X, Smelt 10, Smelt 5 and the bar's own button per bar, the last
// with its label after a literal "\n\n\n\n" as the client publishes it (colour tags already stripped;
// one kept here to show they do not matter).
const BAR_LABELS = ['Bronze', 'Iron', 'Silver', 'Steel', 'Gold', 'Mithril', 'Adamant', 'Rune'];
const MENU = BAR_LABELS.flatMap(b => [`Smelt X @lre@${b}`, `Smelt 10 ${b}`, `Smelt 5 ${b}`, `\\n\\n\\n\\n${b}`]);
const furnaceKit = world()
    .player({ at: { x: FURNACE_AT.x + 2, z: FURNACE_AT.z } })
    .skill('Smithing', 1, 0)
    .inv('Copper ore', 1)
    .inv('Tin ore', 1)
    .loc('Furnace', FURNACE_AT.x, FURNACE_AT.z, { id: 2781, options: ['Smelt'] })
    .tick(0);
const furnace = furnaceKit.build().nearbyLocs[0]!;
const menuOpen = (w: World) => w.dialog({ options: MENU });
const smelted = (w: World) => w.inv('Copper ore', 0).inv('Tin ore', 0).inv('Bronze bar', 1).skill('Smithing', 1, 62);

const openMenu: BotAction = {
    type: 'interactLoc',
    x: FURNACE_AT.x,
    z: FURNACE_AT.z,
    locId: 2781,
    optionIndex: 1,
    reason: 'Smelt Furnace',
};
const choose = (label: string): BotAction => ({
    type: 'clickDialogOption',
    optionIndex: BAR_LABELS.indexOf(label) * 4 + 3,
    reason: `smelt ${label}`,
});
const closeMenu: BotAction = { type: 'closeModal', reason: 'close smelting menu' };

/** Smelt taken at tick 0, the menu open at ticks 2-3, the bar made at tick 6. */
const smelting = (made: (w: World) => World = smelted) => [
    furnaceKit.build(),
    furnaceKit.tick(1).build(),
    menuOpen(furnaceKit.tick(2)).build(),
    menuOpen(furnaceKit.tick(3)).build(),
    furnaceKit.tick(4).build(),
    furnaceKit.tick(5).build(),
    made(furnaceKit.tick(6)).build(),
];

describe('smelt', () => {
    test("takes the furnace's Smelt option, clicks the bar's own button by its label, and waits for the bar", async () => {
        const { result, sends } = await runOp(smelting(), ctx => smelt(ctx, furnace, 'Bronze'));
        expect(result).toEqual({ ok: true, xpGained: 62, product: 'Bronze', message: 'Smelted Bronze' });
        // The bar's own button smelts one; the quantity buttons come first in each row.
        expect(sends).toEqual([openMenu, choose('Bronze')]);
    });

    test('ore gone with no xp is still a smelt: the bar failed (iron), xpGained 0', async () => {
        const { result } = await runOp(smelting(impure), ctx => smelt(ctx, furnace, 'Iron'));
        expect(result).toEqual({
            ok: true,
            xpGained: 0,
            product: 'Iron',
            message: 'Smelted Iron: the ore was used and no bar came out',
        });
    });

    test('a bar the menu does not offer is no-product, naming what it offers, and the menu is closed', async () => {
        const { result, sends, driver } = await runOp(
            [furnaceKit.build(), furnaceKit.tick(1).build(), ...menuOpen(furnaceKit.tick(2)).series(10)],
            ctx => smelt(ctx, furnace, 'Bluerite'),
            { react: closes },
        );
        expect(result).toMatchObject({ ok: false, reason: 'no-product' });
        expect(sends).toEqual([openMenu, closeMenu]);
        expect(isSkillMenu(driver.state().dialog)).toBe(false);
    });
});

describe('smelt owns its menu', () => {
    test('a menu already open is closed before the Smelt option is taken', async () => {
        const states = [
            menuOpen(furnaceKit),
            menuOpen(furnaceKit.tick(1)),
            furnaceKit.tick(2),
            furnaceKit.tick(3),
            ...[4, 5].map(i => menuOpen(furnaceKit.tick(i))),
            smelted(furnaceKit.tick(6)),
        ].map(w => w.build());
        const { result, sends } = await runOp(states, ctx => smelt(ctx, furnace, 'Bronze'), { react: closes });
        expect(result).toMatchObject({ ok: true });
        expect(sends).toEqual([closeMenu, openMenu, choose('Bronze')]);
    });
});
