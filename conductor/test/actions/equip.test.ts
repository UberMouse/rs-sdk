import { describe, expect, test } from 'bun:test';
import { EQUIP_WAIT_TICKS, equip } from '../../actions/equip';
import { world } from '../world';
import { runOp } from './harness';
import { unequip } from '../../actions/unequip';
import { RETALIATE_TRIES, RETALIATE_WAIT_TICKS, setAutoRetaliate } from '../../actions/retaliate';

const AXE = 'Bronze axe';
const carrying = world().inv('Logs', 1).inv(AXE, 1);
const axe = carrying.build().inventory.find(i => i.name === AXE)!;
const wielding = world().inv('Logs', 1).equipment({ name: AXE });

describe('equip', () => {
    test('sends Wield on the item and succeeds once it leaves the inventory for the equipment', async () => {
        const { result, sends } = await runOp(
            [carrying.build(), carrying.tick(1).build(), wielding.tick(2).build()],
            ctx => equip(ctx, axe),
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useInventoryItem', slot: axe.slot, optionIndex: 2, reason: 'Wield Bronze axe' },
        ]);
    });

    test('a copy already worn is no evidence: only the slot emptying counts', async () => {
        const spare = carrying.equipment({ name: AXE });
        const stays = await runOp(spare.series(1), ctx => equip(ctx, axe));
        expect(stays.result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(stays.driver.state().tick).toBe(EQUIP_WAIT_TICKS);

        const swapped = await runOp([spare.build(), spare.inv(AXE, 0).tick(1).build()], ctx => equip(ctx, axe));
        expect(swapped.result).toEqual({ ok: true });
    });
});

const SCIM = { name: 'Rune scimitar', id: 1333 };
const armed = world().equipment(SCIM);
const worn = armed.build().equipment[0]!;
const carried = world().inv('Rune scimitar', 1, { id: 1333 });

describe('unequip', () => {
    test('sends the remove option for the worn slot and succeeds once the slot is empty', async () => {
        const { result, sends } = await runOp([armed.build(), armed.tick(1).build(), carried.tick(2).build()], ctx =>
            unequip(ctx, worn),
        );
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([
            { type: 'useEquipmentItem', slot: worn.slot, optionIndex: 1, reason: 'remove Rune scimitar' },
        ]);
    });

    test('a full pack is refused before sending', async () => {
        const full = armed.inv('Logs', 28, { id: 1511 });
        const { result, sends } = await runOp(full.series(1), ctx => unequip(ctx, worn));
        expect(result).toMatchObject({ ok: false, reason: 'no-room' });
        expect(sends).toEqual([]);
    });
});

const off = world().autoRetaliate(false);
const on = world().autoRetaliate(true);

describe('setAutoRetaliate', () => {
    test('clicks the on button and succeeds once the state reports it', async () => {
        const { result, sends } = await runOp([off.build(), on.tick(1).build()], () => setAutoRetaliate(true));
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([{ type: 'clickComponent', componentId: 150, reason: 'auto retaliate on' }]);
    });

    test('clicks the off button', async () => {
        const { result, sends } = await runOp([on.build(), off.tick(1).build()], () => setAutoRetaliate(false));
        expect(result).toEqual({ ok: true });
        expect(sends[0]).toMatchObject({ componentId: 151 });
    });

    test('a click the server ignores (the player delayed) is sent once more', async () => {
        const states = [...on.series(RETALIATE_WAIT_TICKS / RETALIATE_TRIES + 1), off.tick(5).build()];
        const { result, sends } = await runOp(states, () => setAutoRetaliate(false));
        expect(result).toEqual({ ok: true });
        expect(sends).toHaveLength(RETALIATE_TRIES);
    });
});
