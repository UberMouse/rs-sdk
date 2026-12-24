// The Bouncer's death scene with a Hitpoints level-up after it (record-slayer 466e12ea3, 24 Dec): the box is a
// second dialog, `dismiss` closes it with nothing moved, and the plan ran out of work inside the arena.
import { expect, test } from 'bun:test';
import { definePlan } from '../../lib/plan';
import fightArena from '../../plans/fight-arena';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const worn = ['Khazard armour', 'Khazard helmet'];
const named = (name: string) => fightArena.phases.find(p => p.name === name)!;

test("a level-up box after the Bouncer's death scene does not end the plan: the way out follows", async () => {
    const arena = world()
        .player({ at: { x: 2603, z: 3157 }, inCombat: false })
        .quests({ arena: 'started' })
        .equipment(...worn.map((name, i) => ({ name, id: 100 + i })))
        .loc('Door', 2606, 3152, { options: ['Open'] })
        .recentDialog([
            'You however have caused me much trouble today. You',
            'must remain here so that I may at least have the',
            'pleasure of killing you myself.',
        ]);
    const plan = definePlan({
        name: 'test-plan',
        maxIdlePhases: fightArena.maxIdlePhases,
        until: v => v.runs('arena-exit') >= 1,
        phases: [named('dismiss'), named('arena-exit')],
    });
    const r = await simulatePlan(plan, {
        // the box comes as the scene's last page has been closed and the run has ended
        timeline: arena.series(200, (w, i) =>
            i < 2
                ? w.dialog({ text: 'They may go.' })
                : i >= 7 && i < 12
                  ? w.dialog({ text: 'Congratulations, you just advanced a hitpoints level.' })
                  : w,
        ),
        react: () => undefined,
    });
    expect(r.runs.map(x => x.phase)).toEqual(['dismiss', 'dismiss', 'arena-exit']);
});
