// Two traps on the way to the Knight's Sword: dough with both waters held, and Sir Vyvin beside his cupboard.
import { describe, expect, test } from 'bun:test';
import { type ItemSpec, pattern } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import knightsSword from '../../plans/knights-sword';
import ksPrep from '../../plans/ks-prep';

const view = (inv: Record<string, number>): PlanView =>
    ({
        inv: (n: ItemSpec) =>
            Object.entries(inv)
                .filter(([k]) => (typeof n === 'string' ? k.toLowerCase() === n.toLowerCase() : pattern(n).test(k)))
                .reduce((a, [, c]) => a + c, 0),
        level: () => 42,
        runs: () => 0,
        timesDone: () => 0,
        // the bars of the Knight's Sword, without which it makes others first
        bank: (n: ItemSpec) => (n === 'Iron bar' ? 2 : 0),
        state: {
            player: { worldX: 2980, worldZ: 3340, level: 0 },
            equipment: [],
            dialog: { isOpen: false },
            gameMessages: [],
        },
        quest: () => 'started',
    }) as unknown as PlanView;

/** What each dough phase that would run with this pack mixes the flour with. */
const dough = (inv: Record<string, number>) =>
    ksPrep.phases
        .filter(p => p.name.startsWith('make-dough'))
        .filter(p => p.when?.(view({ 'Pot of flour': 1, 'Pie dish': 1, ...inv })))
        .map(p => (p.params as { combine: { on: string } }).combine.on);

test('ks-prep makes the dough with either water, and with both held', () => {
    expect(dough({ 'Jug of water': 1 })).toEqual(['^Jug of water$']);
    expect(dough({ 'Bucket of water': 1 })).toEqual(['^Bucket of water$']);
    expect(dough({ 'Jug of water': 2, 'Bucket of water': 1 })).toEqual(['^Jug of water$']);
});

/** Upstairs with the ore, the bot at (x, z); Vyvin at (vyvinX, 3335), the cupboard seen open or shut. */
const vyvinAt = (vyvinX: number, at = { x: 2984, z: 3335 }, open = true) => {
    const v = view({ 'Blurite ore': 1 });
    // the Squire was told a talk ago
    Object.assign(v, {
        timesDone: (name: string) => (name === 'squire-report' ? 1 : 0),
        journalText: () => undefined,
        journalAge: () => 1,
        lastFailed: () => false,
        questDone: () => false,
        held: (name: string) => v.inv(name),
    });
    Object.assign(v.state, {
        player: { worldX: at.x, worldZ: at.z, level: 2 },
        nearbyNpcs: [{ name: 'Sir Vyvin', x: vyvinX, z: 3335 }],
        nearbyLocs: [{ name: 'Cupboard', x: 2984, z: 3336, options: [open ? 'Search' : 'Open'] }],
    });
    return v;
};
const BACK = { x: 2982, z: 3338 };
const ksFires = (v: PlanView) => knightsSword.phases.filter(p => p.when?.(v)).map(p => p.name);

describe('knights-sword: Sir Vyvin at the cupboard', () => {
    test('steps off the tile he must leave by, then waits there until he is away from the cupboard', () => {
        expect(ksFires(vyvinAt(2985))[0]).toBe('vyvin-stand-back');
        expect(ksFires(vyvinAt(2985, BACK))[0]).toBe('vyvin-wait');
        const wait = knightsSword.phases.find(p => p.name === 'vyvin-wait');
        expect(wait?.until?.(vyvinAt(2985, BACK))).toBe(false);
        expect(wait?.until?.(vyvinAt(2986, BACK))).toBe(true);
    });
    test('the cupboard is walked to from the stand-back tile: the walk opens the door', () => {
        for (const name of ['cupboard-open', 'cupboard-search'])
            expect(knightsSword.phases.find(p => p.name === name)?.params).toMatchObject({
                at: { x: 2984, z: 3335, tolerance: 0, level: 2 },
            });
    });
    test('searches once he is 2 tiles from where the bot searches', () => {
        expect(ksFires(vyvinAt(2986, BACK))[0]).toBe('cupboard-search');
    });
    test('a shut cupboard is opened, not searched', () => {
        const picked = ksFires(vyvinAt(2986, BACK, false));
        expect(picked[0]).toBe('cupboard-open');
        expect(picked).not.toContain('cupboard-search');
    });
});
