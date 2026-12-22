// The serum-diary plan: the walk to Mort'ton, the shelf, and the read that starts the quest.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/serum-diary';

interface Setup {
    at?: { x: number; z: number };
    held?: string[];
    free?: number;
    bankDiary?: number;
    read?: boolean;
}
const SHELF = { x: 3481, z: 3278 };
const view = ({ at = SHELF, held = [], free = 5, bankDiary = 0, read = false }: Setup = {}) =>
    ({
        free,
        full: free === 0,
        quest: (id: string) => (id === 'mortton' && !read ? 'none' : 'started'),
        bank: () => bankDiary,
        inv: (n: string) => held.filter(h => h === n).length,
        within: (s: { x: number; z: number; radius: number }) =>
            Math.max(Math.abs(at.x - s.x), Math.abs(at.z - s.z)) <= s.radius,
    }) as unknown as PlanView;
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
