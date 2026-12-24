import { describe, expect, test } from 'bun:test';
import { configId } from '../../lib/packs';
import isafdar from '../../tasks/isafdar';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const bot = (x: number, z: number): World => world().player({ at: { x, z }, hp: 61, maxHp: 61 });
const locId = (name: string) => configId('loc', name)!;
const pitBetween = (w: World) => w.loc('Leaves', 2209, 3204, { id: locId('regicide_pitfall_side'), options: ['Jump'] });
const RABBITS = { spot: { x: 2208, z: 3197 }, within: 6 };

describe('isafdar', () => {
    test('jumps the pit from the tile before it, and is done in reach of the spot', async () => {
        const r = await simulate(isafdar, {
            params: RABBITS,
            timeline: [pitBetween(bot(2209, 3205)).build(), pitBetween(bot(2209, 3201)).tick(2).build()],
        });
        expect(r.sends).toEqual(['Jump Leaves']);
        expect(r.result).toMatchObject({ status: 'done', code: 'there' });
    });

    test('climbs out of a pit from the very tile it fell on', async () => {
        const down = bot(2313, 9657).loc('Protruding rocks', 2313, 9657, {
            id: locId('regicide_trap_hand_holds'),
            options: ['Climb'],
        });
        const r = await simulate(isafdar, {
            params: { spot: { x: 2209, z: 3206 } },
            timeline: [down.build(), bot(2209, 3205).tick(3).build()],
        });
        expect(r.sends).toEqual(['Climb Protruding rocks']);
        expect(r.result).toMatchObject({ status: 'done', code: 'there' });
    });

    test('no way through the dense forest before the tracker has shown it', async () => {
        const camp = { spot: { x: 2188, z: 3168 }, dense: false };
        const r = await simulate(isafdar, { params: camp, timeline: [bot(2256, 3149).build()] });
        expect(r.sends).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-way' });
    });

    test('says so outside the forest', async () => {
        const r = await simulate(isafdar, { params: RABBITS, timeline: [bot(3222, 3218).build()] });
        expect(r.result).toMatchObject({ status: 'failed', code: 'outside' });
    });
});
