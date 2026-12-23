// The least ticks from a bank to where the bot stands: what a start trusts the bank record on (lib/bank-record.ts).
import { expect, test } from 'bun:test';
import { ticksFromBank } from '../../lib/bank-away';
import { world } from '../world';

const from = (x: number, z: number, level = 0, eadgar?: 'done') =>
    ticksFromBank(
        world()
            .quests({ priestperil: 'done', death: 'done', troll: 'done', ...(eadgar && { eadgar }) })
            .skill('Agility', 99)
            .player({ at: { x, z, level } })
            .build(),
    );

test('far from any bank it is the way there, never more than the straight line back', () => {
    // the Stronghold's Generals' room: the Trollheim Teleport comes with Eadgar's Ruse
    expect(from(2837, 10073, 2)).toBeGreaterThan(60);
    expect(from(2837, 10073, 2, 'done')).toBeLessThan(30);
    expect(from(3230, 3150)).toBeGreaterThan(15); // the swamp south of Lumbridge
});

test('at a bank, where a teleport lands and where no way to a bank is known it is 0', () => {
    expect(from(3185, 3436)).toBeLessThan(3);
    expect(from(2965, 3378)).toBe(0);
    expect(from(2892, 3677, 0, 'done')).toBe(0);
    expect(from(2892, 3677)).toBeGreaterThan(60);
    expect(from(2834, 3336)).toBe(0); // Entrana
});
