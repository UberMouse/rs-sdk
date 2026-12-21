// A story picks its next beat by what is behind, and a beat's steps wait for the bot to be where the beat happens.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { cont, questSteps } from '../../plans/lib/quest-steps';
import { beat, story } from '../../plans/lib/story';

const view = (behind: string[], at?: string) => ({ behind, at }) as unknown as PlanView;
const did = (name: string) => (v: PlanView) => (v as unknown as { behind: string[] }).behind.includes(name);
const isAt = (place: string) => (v: PlanView) => (v as unknown as { at?: string }).at === place;

const tale = story({ hut: isAt('hut'), cave: isAt('cave') }, [
    beat('start', did('start'), 'hut', cont('start')),
    beat('mix', did('mix'), undefined, cont('mix')),
    beat('end', did('end'), 'cave', cont('end')),
]);
const { phases } = questSteps('eadgar', { name: 'tale', steps: tale.steps });
const runs = (v: PlanView) => phases.filter(p => p.when?.(v)).map(p => p.name);

describe('story', () => {
    test('the next beat is the first not behind, whatever is behind after it', () => {
        expect(tale.next(view([]))).toBe('start');
        expect(tale.next(view(['start', 'end']))).toBe('mix');
        expect(tale.next(view(['start', 'mix', 'end']))).toBe('');
    });
    test('a beat runs only where it happens, one with no place anywhere', () => {
        expect(runs(view([]))).toEqual([]);
        expect(runs(view([], 'hut'))).toEqual(['start']);
        expect(runs(view(['start'], 'cave'))).toEqual(['mix']);
    });
    test('the route phases ask where the next beat happens; one with no place is neither nextAt nor elsewhere', () => {
        expect([tale.nextAt('hut')(view([])), tale.elsewhere('hut')(view([]))]).toEqual([true, false]);
        expect([tale.nextAt('cave')(view([])), tale.elsewhere('cave')(view([]))]).toEqual([false, true]);
        expect([tale.nextAt('hut', 'cave')(view(['start'])), tale.elsewhere('hut')(view(['start']))]).toEqual([
            false,
            false,
        ]);
    });

    test('asking for a beat the story does not have throws', () => {
        expect(() => tale.isNext('nowhere')).toThrow('no beat "nowhere"');
    });
});
