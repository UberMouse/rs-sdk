// The serum-diary plan: the walk to Mort'ton, the shelf, and the read that starts the quest.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/serum-diary';
import { viewOf } from '../view';
import { world } from '../world';

interface Setup {
    at?: { x: number; z: number };
    held?: string[];
    free?: number;
    bankDiary?: number;
    read?: boolean;
}
const SHELF = { x: 3481, z: 3278 };
const view = ({ at = SHELF, held = [], free = 5, bankDiary = 0, read = false }: Setup = {}) => {
    const w = world()
        .player({ at })
        .quests(read ? { mortton: 'started' } : {});
    const pack = Object.fromEntries(held.map(item => [item, 1]));
    return viewOf(plan, w.pack({ ...pack, Ashes: 28 - free - held.length }), { bank: { Diary: bankDiary } });
};
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true);
const next = (s?: Setup) => picked(view(s))?.name;

const drop = (held: string[]) => {
    const v = view({ free: 0, held });
    const p = picked(v)!;
    return [p.name, (p.params as (v: PlanView) => { drop: { item: string }[] })(v).drop[0]!.item];
};

describe('serum-diary', () => {
    test('walks to the shelf, searches it and reads the Diary', () => {
        expect(next({ at: { x: 3440, z: 3337 } })).toBe('to-mortton');
        expect(next()).toBe('shelf');
        expect(next({ held: ['Diary'] })).toBe('read');
        expect(plan.until?.(view({ held: ['Diary'], read: true }))).toBe(true);
    });

    test('makes a slot of what the quest left, then of a fish, and never of the sickle or the pouch', () => {
        expect(drop(['Silver sickle(b)', 'Druid pouch', 'Swordfish', 'Washing bowl'])).toEqual([
            'make-room',
            '^Washing bowl$',
        ]);
        expect(drop(['Silver sickle(b)', 'Druid pouch', 'Swordfish'])).toEqual(['make-room', '^Swordfish$']);
    });

    test('fetches a Diary banked unread, as the shelf gives no second one', () => {
        expect(next({ bankDiary: 1 })).toBe('fetch-diary');
    });
});
