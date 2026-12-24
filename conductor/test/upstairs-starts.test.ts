// Holy Grail's whistle, 24 Dec 2026: a change to which floor a walk goes to sent the bot down the stairs from an item beside
// it, and no test played a phase upstairs. This one takes each recorded one to its first act.
import { describe, expect, test } from 'bun:test';
import { firstAct, upstairsStarts } from './upstairs-starts';

describe('a phase begun upstairs does first what the recorded run did', () => {
    for (const s of upstairsStarts()) {
        const { worldX, worldZ, level } = s.state.player!;
        test(`${s.plan} ${s.phase} from (${worldX},${worldZ}) on floor ${level}`, async () => {
            expect(await firstAct(s)).toBe(s.act);
        });
    }
});
