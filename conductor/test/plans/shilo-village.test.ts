import { describe, expect, test } from 'bun:test';
import plan from '../../plans/shilo-village';

describe('shilo-village', () => {
    // Undead Ones hit the bot at the gallows: eating closes the question, and no other phase applies there.
    test('a search of the gallows that lost its question is made again', () => {
        expect(plan.phases.find(p => p.name === 'gallows')).toMatchObject({ onFail: 'retry', maxFails: 5 });
    });
});
