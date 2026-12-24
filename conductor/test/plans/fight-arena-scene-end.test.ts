// The Bouncer's death scene with a Hitpoints level-up after it (record-slayer 466e12ea3, 24 Dec): the box is a
// second dialog, `dismiss` closes it with nothing moved, and the plan ran out of work inside the arena.
import { expect, test } from 'bun:test';
import { definePlan } from '../../lib/plan';
import fightArena from '../../plans/fight-arena';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const worn = ['Khazard armour', 'Khazard helmet'];
const named = (name: string) => fightArena.phases.find(p => p.name === name)!;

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

/** The two phases the end of the fights turns on. */
const ending = (maxIdlePhases = fightArena.maxIdlePhases) =>
    definePlan({
        name: 'test-plan',
        maxIdlePhases,
        until: v => v.runs('arena-exit') >= 1,
        phases: [named('dismiss'), named('arena-exit')],
    });

/** The arena with a box open on the ticks `open` names. */
const boxes = async (open: (i: number) => boolean, plan = ending()) =>
    simulatePlan(plan, {
        timeline: arena.series(200, (w, i) => (open(i) ? w.dialog({ text: 'Click here to continue' }) : w)),
        react: () => undefined,
    });
const scene = (i: number) => i < 2;
const levelUp = (i: number) => i >= 7 && i < 12;

test("a level-up box after the Bouncer's death scene does not end the plan: the way out follows", async () => {
    // it comes as the scene's last page has been closed and the run has ended
    const r = await boxes(i => scene(i) || levelUp(i));
    expect(r.runs.map(x => x.phase)).toEqual(['dismiss', 'dismiss', 'arena-exit']);
});

test('nor does a box that follows the level-up as that run is settled', async () => {
    const r = await boxes(i => scene(i) || levelUp(i) || (i >= 17 && i < 22));
    expect(r.runs.map(x => x.phase)).toEqual(['dismiss', 'dismiss', 'dismiss', 'arena-exit']);
});

test.each([
    ['the idle limit', 3, 'failed', 'nothing left to do'],
    ['the no-progress limit', 20, 'stuck', 'ended done 8 times in a row with no progress'],
])('a box that comes back after every run still ends the plan, by %s', async (_name, idle, status, reason) => {
    const r = await boxes(i => scene(i) || (i >= 7 && (i + 3) % 10 < 5), ending(idle));
    expect(r.runs.every(x => x.phase === 'dismiss')).toBe(true);
    expect(r.result).toMatchObject({ status, code: 'plan-idle' });
    expect(r.result.reason).toContain(reason);
});
