import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { configId } from '../../lib/packs';
import { COAL_BEATS, fullOn } from '../../lib/regicide-still';
import still from '../../tasks/regicide-still';
import { consume } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const obj = (name: string) => configId('obj', name)!;
const button = (n: number) => configId('interface', `regicide_still:com_${n}`)!;
const PANEL = configId('interface', 'regicide_still')!;
const NAPHTHA = { id: obj('regicide_barrel_naphtha'), name: 'Barrel of naphtha' };

const beside = (coal: number, tar = true): World => {
    let w = world().player({ at: { x: 2928, z: 3211 }, hp: 61, maxHp: 61 });
    if (tar) w = w.inv('Barrel of coal-tar', 1, { id: obj('regicide_barrel_tar') });
    w = w.inv('Coal', coal, { id: obj('coal') });
    return w.loc('Fractionalizing still', 2927, 3212, { id: configId('loc', 'regicide_fractionalizing_still')! });
};
/** The still opens on the tick after the tar goes in, runs its beats every other tick and gives the naphtha at the close when it is full. */
const machine = () => {
    const presses: number[] = [];
    const coals: number[] = [];
    let opened = 0;
    const react = (a: BotAction, s: BotWorldState) => {
        if (a.type === 'useItemOnLoc') {
            opened = s.tick + 1;
            return (n: BotWorldState) => ({ ...n, interface: { ...n.interface, isOpen: true, interfaceId: PANEL } });
        }
        if (a.type === 'clickComponent') {
            presses.push(a.componentId);
            if (a.componentId === button(120)) coals.push(Math.floor((s.tick - opened) / 2) + 1);
            return;
        }
        if (a.type !== 'closeModal') return consume(a, s);
        const full = fullOn(coals);
        const inTime = full !== undefined && opened + full * 2 <= s.tick;
        return (n: BotWorldState) => ({
            ...n,
            interface: { ...n.interface, isOpen: false, interfaceId: -1 },
            inventory: inTime
                ? n.inventory.map(i => (/coal-tar/.test(i.name) ? { ...i, ...NAPHTHA } : i))
                : n.inventory,
        });
    };
    return { presses, coals, react };
};

describe('regicide-still', () => {
    test('sets the valves, stokes by the clock and closes on a full barrel', async () => {
        const m = machine();
        const r = await simulate(still, { params: {}, timeline: [beside(7).build()], react: m.react });
        expect(m.presses.slice(0, 3)).toEqual([button(130), button(132), button(132)]);
        expect(m.coals.length).toBe(COAL_BEATS.length);
        expect(r.result).toMatchObject({ status: 'done', code: 'distilled' });
    });

    test('says what is missing before it opens the still', async () => {
        const bare = await simulate(still, { params: {}, timeline: [beside(7, false).build()] });
        expect(bare.result).toMatchObject({ status: 'failed', code: 'no-item' });
        const cold = await simulate(still, { params: {}, timeline: [beside(3).build()] });
        expect(cold.result).toMatchObject({ status: 'failed', code: 'no-item' });
        expect(cold.sends).toEqual([]);
    });
});
