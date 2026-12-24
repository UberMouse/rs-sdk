// The pass into the Troll Stronghold (plans/troll-stronghold.ts `pass-in`) with a troll hitting the bot: the
// block the hit plays ended the op done with the bot outside, twice, and the plan ran out of work.
import { expect, test } from 'bun:test';
import { definePlan, phase } from '../../lib/plan';
import interact from '../../tasks/interact';
import waitTask from '../../tasks/wait';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

test('a hit on the way into a cave does not end the op, and the plan goes on once inside', async () => {
    const cave = world().loc('Cave Entrance', 2903, 3644, { options: ['Enter'] });
    const outside = cave.player({ at: { x: 2906, z: 3639 }, inCombat: true });
    // human_ddagger_block
    const hit = cave.player({ at: { x: 2905, z: 3641 }, inCombat: true, animId: 378, lastDamageTick: 2 });
    // the troll loses interest with the walk to the cave still under way
    const lost = hit.player({ animId: -1, inCombat: false });
    const inside = world().player({ at: { x: 2906, z: 10036 }, inCombat: false, animId: -1 });
    const plan = definePlan({
        name: 'test-plan',
        until: v => v.runs('inside') >= 1,
        phases: [
            phase(
                interact,
                { target: 'loc', name: '^Cave Entrance$', option: '^Enter$' },
                { name: 'pass-in', when: v => v.z < 10000, onFail: () => 'fail' },
            ),
            phase(waitTask, { ticks: 2 }, { name: 'inside', when: v => v.z >= 10000 }),
        ],
    });
    const r = await simulatePlan(plan, {
        // the block ends after two ticks, and the walk to the cave takes a dozen
        timeline: outside.series(60, (w, i) => (i < 1 ? w : i < 3 ? hit : i < 12 ? lost : inside)),
        react: walking(),
    });
    expect(r.runs.map(x => x.phase)).toEqual(['pass-in', 'inside']);
    expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
});
