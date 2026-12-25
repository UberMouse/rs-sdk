// The coins prep on its way to the knights, hurt and with nothing from the stall.
import { describe, expect, test } from 'bun:test';
import knights99 from '../../plans/knights-99';
import legCoins from '../../plans/leg-coins';
import { next, viewOf } from '../view';
import { world } from '../world';

// Instance 6, 2026-12-25: a White wolf had taken it to 34 of 49 on White Wolf Mountain, "no phase applies" ended the leg
const onTheMountain = world()
    .player({ at: { x: 2844, z: 3469 }, hp: 34, maxHp: 49, inCombat: true })
    .skill('Thieving', 99)
    .inv('Coins', 8719, { id: 995 })
    .npcBeside('White wolf', { attacking: true, combatLevel: 38 });
const past = { bank: {}, purse: { need: 17520, keep: 2762 } };

describe.each([
    [legCoins, past],
    [knights99, { ...past, ran: ['stash'] }],
])('$name, under 70% Hitpoints with no stall food', (plan, seen) => {
    const pick = (x: number, z: number, hp = 34) =>
        next(plan, viewOf(plan, onTheMountain.player({ at: { x, z }, hp }), seen));

    test.each([34, 25, 15])('goes on to the knights from the mountain at %i Hitpoints', hp => {
        expect(pick(2844, 3469, hp)).toBe('knights');
    });

    test('goes to the stall once it is within reach', () => {
        expect(pick(2661, 3308)).toBe('to-stall');
    });
});
