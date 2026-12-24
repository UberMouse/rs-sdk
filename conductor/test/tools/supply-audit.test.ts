import { describe, expect, test } from 'bun:test';
import { MAX_XP } from '../../lib/xp';
import { audit, format, type Run, type Snapshot } from '../../tools/supply-audit';

const save = (at: number, playtime: number, items: Record<string, number>, fletching: number): Snapshot => ({
    at,
    playtime,
    items,
    xp: { Fletching: fletching },
});
const run = (at: number, task: string, plan: string, ticks: number, delta: Run['delta'], xp: Run['xp'] = {}): Run => ({
    at,
    task,
    plan,
    ticks,
    delta,
    xp,
});

describe('supply-audit', () => {
    // Listed out of play order: the playtime orders them, not the list.
    const saves = [
        save(200, 2_000, { 'Bow string': 60, 'Law rune': 192, 'Iron arrow': 5 }, MAX_XP + 40),
        save(100, 1_000, { 'Iron arrow': 50 }, MAX_XP - 60),
    ];
    const runs = [
        run(110, 'shop', 'slayer-prep', 20, { 'Law rune': 200 }),
        run(120, 'pick', 'flax', 500, { Flax: 100, 'Bow string': 0 }),
        run(130, 'spinning', 'flax', 500, { Flax: -100, 'Bow string': 100 }),
        run(140, 'teleport', 'slayer-chaeldar', 3, { 'Law rune': -8 }),
        run(150, 'fletching', 'fletch-99', 100, { 'Bow string': -40 }, { Fletching: 100 }),
    ];
    const result = audit(saves, runs, () => 10);
    const row = (item: string) => result.items.find(r => r.item === item)!;

    test('a stock bought and used between saves is counted; a made thing is priced with its inputs', () => {
        expect(row('Law rune')).toMatchObject({ got: 200, used: 8, left: 192, lastUser: 'slayer-chaeldar' });
        expect(row('Law rune').sources).toEqual({ 'shop in slayer-prep': 200 });
        expect(row('Bow string')).toMatchObject({ got: 100, used: 40, left: 60, ticks: 600 });
    });

    test('a use no run recorded goes to the longest plan of the window, marked', () => {
        expect(row('Iron arrow')).toMatchObject({ got: 50, used: 45, left: 5, users: { '~flax': 45 } });
    });

    test('XP past 99 goes to the plan that made it', () => {
        expect(result.over).toEqual({ Fletching: { 'fletch-99': 40 } });
    });

    test('lines: made things by the ticks their rest took, then by value, spent last', () => {
        const lines = format(result);
        expect(lines.map(l => l.split(':')[0])).toEqual([
            'Bow string',
            'Law rune',
            'Iron arrow',
            'Flax',
            'XP past 99, Fletching',
        ]);
        expect(lines[1]).toBe(
            'Law rune: got 200 (shop in slayer-prep), used 8 (slayer-chaeldar), left 192 (96%), value 1,920; last used by slayer-chaeldar',
        );
    });
});
