import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import emote from '../../tasks/emote';
import { simulate } from '../simulate';
import { world } from '../world';

const base = world().player({ at: { x: 2500, z: 3868, level: 1 } });
/** Says `line` two ticks after the click number `from`. */
const answers = (line: string, from = 1) => {
    let clicks = 0;
    return (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type !== 'clickComponent' || ++clicks !== from) return undefined;
        const at = state.tick + 2;
        return s =>
            s.tick < at || s.recentDialogs.some(d => d.text.includes(line))
                ? { ...s }
                : world(s).recentDialog(['Princess Astrid', line]).build();
    };
};
const run = (react: ReturnType<typeof answers>) =>
    simulate(emote, {
        params: { emote: 'dance', answer: 'You dance well' },
        timeline: base.series(1),
        react,
    });

describe('emote', () => {
    test('is done once it was answered', async () => {
        const r = await run(answers('You dance well, Sir.'));
        expect(r.result.status).toBe('done');
        expect(r.sends).toHaveLength(1);
    });
    test('is played again when nothing came', async () => {
        const r = await run(answers('You dance well, Sir.', 2));
        expect(r.result.status).toBe('done');
        expect(r.sends).toHaveLength(2);
    });
    test('fails when nobody answers, or with something else', async () => {
        const r = await run(answers('Hello!'));
        expect(r.result.reason).toContain('nobody answered');
        expect(r.sends).toHaveLength(3);
    });
});
