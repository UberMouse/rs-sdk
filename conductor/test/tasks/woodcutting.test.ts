import { DROPS_PER_TICK } from '../../actions/drop';
import { describe, expect, test } from 'bun:test';
import { TimelineDriver } from '../../core/drivers/timeline';
import woodcutting from '../../tasks/woodcutting';
import { simulate, logged } from '../simulate';
import { type World, world } from '../world';
import { xpStop } from '../stops';

const TREE = { x: 3224, z: 3220 };
const base = world().skill('Woodcutting', 1, 0).inv('Bronze axe', 1);
const forest = base.loc('Tree', TREE.x, TREE.z, { options: ['Chop down'] });
/** The tree has fallen: its stump (another loc id) stands on the tile. */
const stumps = base.loc('Tree stump', TREE.x, TREE.z, { id: 1342 });
/** `n` logs chopped since the start: the logs, and 25 xp each. */
const chopped = (w: World, n: number) => w.inv('Logs', n).skill('Woodcutting', 1, 25 * n);
const xp = xpStop('Woodcutting');
const CHOP = 'Chop down Tree';

describe('woodcutting: chopping', () => {
    test('chops the nearest tree, and again after each log', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.series(20, (w, i) => chopped(w, i >= 8 ? 2 : i >= 4 ? 1 : 0)),
            stops: xp(50),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +50 Woodcutting xp');
        expect(r.sends).toEqual([CHOP, CHOP]);
        expect(r.result.inventoryDelta).toEqual({ Logs: 2 });
        expect(logged(r)).toEqual([]);
    });

    test('a tree felled by another player is a failed chop; the bot waits for the respawn', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.series(20, (w, i) => chopped(i >= 3 && i < 10 ? stumps.tick(i) : w, i >= 14 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
        expect(logged(r)).toEqual([
            'chop failed: Tree was felled by someone else',
            'no tree available, waiting for a respawn',
        ]);
        expect(r.sends).toEqual([CHOP, CHOP]);
    });

    test('eight chops failing in a row fail the run with the last reason', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.series(1),
            respond: () => ({ success: false, message: 'not connected' }),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('chop: 8 chops in a row failed (last: not connected)');
        expect(r.sends).toHaveLength(8);
    });

    test('low HP mid-chop aborts the chop and eats, then chopping resumes', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .inv('Shrimps', 1)
                .series(20, (w, i) => chopped(w.player({ hp: i === 3 ? 4 : 10 }), i >= 8 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
        expect(r.sends).toEqual([CHOP, 'Eat Shrimps', CHOP]);
        expect(r.result.stepRuns).toEqual({ chop: 2, 'interrupt:low-hp': 1 });
    });
});

describe('woodcutting: a full inventory', () => {
    const full = forest.inv('Logs', 27);

    test('onFull drop drops the logs and keeps chopping', async () => {
        const r = await simulate(woodcutting, {
            params: { onFull: 'drop' },
            timeline: [full.build(), ...forest.series(20, (w, i) => chopped(w, i >= 5 ? 1 : 0)).slice(1)],
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
        // The logs are all gone the tick after the first batch of drops.
        expect(r.sends).toEqual([...Array(DROPS_PER_TICK).fill('drop Logs'), CHOP]);
        expect(r.steps).toEqual(['drop-logs', 'chop']);
        // 27 logs start, none after the drop, one chopped later: the drop must not eat that one.
        expect(r.result.inventoryDelta).toEqual({ Logs: -26 });
    });

    test('onFull drop fails when the drop leaves the inventory full', async () => {
        // The world ignores the drop.
        const r = await simulate(woodcutting, {
            params: { onFull: 'drop' },
            timeline: full.series(5),
            react: () => undefined,
        });
        expect(r.result.reason).toBe(
            'drop-logs: inventory still full after dropping logs (Drop of Logs (slot 1) was not observed)',
        );
    });

    test('onFull stop ends the run done, holding the logs', async () => {
        const r = await simulate(woodcutting, { params: { onFull: 'stop' }, timeline: full.series(1) });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('stop-full: inventory full: 27 logs');
        expect(r.sends).toEqual([]);
    });

    test('a full inventory without logs of the tree fails', async () => {
        const r = await simulate(woodcutting, {
            params: { onFull: 'stop' },
            timeline: forest.inv('Tinderbox', 27).series(1),
        });
        expect(r.result.reason).toBe('stop-full: inventory full with no tree logs');
    });
});

describe('woodcutting: preflight', () => {
    test('refuses a tree above the Woodcutting level', async () => {
        const r = await simulate(woodcutting, { params: { tree: 'oak' }, timeline: forest.series(1) });
        expect(r.result.reason).toBe('preflight: oak needs woodcutting 15, bot has 1');
        expect(r.sends).toEqual([]);
    });
});

describe('woodcutting: no tree', () => {
    test('with an area, fails "area depleted" once the give-up budget is spent; trees outside do not count', async () => {
        const r = await simulate(woodcutting, {
            params: { area: { x: 3222, z: 3218, radius: 5 } },
            timeline: stumps.loc('Tree', 3240, 3218, { options: ['Chop down'] }).series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('chop: area depleted: no reachable tree in radius 5 for 120s');
        expect(r.driver.state().tick).toBe(300);
        expect(r.sends).toEqual([]);
    });
});

describe('woodcutting: seenOutsideArea diagnostic', () => {
    const AREA = { x: 3222, z: 3218, radius: 5 };

    test('a tree in view outside the area while waiting warns, naming its tile', async () => {
        const r = await simulate(woodcutting, {
            params: { area: AREA },
            timeline: stumps.loc('Tree', 3240, 3218, { options: ['Chop down'] }).series(1),
        });
        expect(r.result.reason).toBe('chop: area depleted: no reachable tree in radius 5 for 120s');
        expect(r.result.diagnostics).toEqual({
            idleTicks: 300,
            seenOutsideAreaTicks: 300,
            nearestOutsideArea: { name: 'Tree', x: 3240, z: 3218 },
        });
        expect(r.result.warnings?.[0]).toContain('seenOutsideArea');
        expect(r.result.warnings?.[0]).toContain('(3240,3218)');
    });
});

const gaveUp = (why: string) => `tick3: no willow logs in 600 ticks of beats${why}, going on the normal way`;

describe('woodcutting: tick3', () => {
    const willow = base
        .skill('Woodcutting', 99, 0)
        .inv('Knife', 1)
        .inv('Logs', 1)
        .loc('Willow', TREE.x, TREE.z, { options: ['Chop down'] });
    const stump = base.skill('Woodcutting', 99, 0).inv('Knife', 1).inv('Logs', 1).loc('Tree stump', TREE.x, TREE.z);
    const params = { tree: 'willow', tick3: true };
    const BEAT = ['tick3: knife on log', 'tick3: make 1', 'tick3: drop the cut', 'tick3: Chop down Willow'];

    test('beats every 3 ticks: knife, make, drop the cut and the tree', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow.series(20, (w, i) =>
                w.inv('Willow logs', i >= 3 ? 1 : 0, { id: 1519 }).skill('Woodcutting', 99, i >= 6 ? 67 : 0),
            ),
            stops: xp(67),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([...BEAT, ...BEAT]);
        expect(r.result.stepRuns).toEqual({ chop: 2 });
    });

    test('a tree felled between beats is waited out, with no knife use', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow.series(20, (w, i) =>
                i >= 2 && i < 9 ? stump.tick(i) : w.skill('Woodcutting', 99, i >= 12 ? 67 : 0),
            ),
            stops: xp(67),
        });
        expect(r.result.status).toBe('done');
        expect(logged(r)).toEqual(['no willow available, waiting for a respawn']);
        expect(r.sends.slice(0, 8)).toEqual([...BEAT, ...BEAT]);
    });

    const OTHER = { x: TREE.x + 2, z: TREE.z + 2 };
    test.each([1, 2])(
        'a tree felled %i ticks after the beat: the next tree is clicked at once, with no knife',
        async t => {
            const both = willow.loc('Willow', OTHER.x, OTHER.z, { options: ['Chop down'] });
            const one = stump.loc('Willow', OTHER.x, OTHER.z, { options: ['Chop down'] });
            const r = await simulate(woodcutting, {
                params,
                timeline: both.series(20, (w, i) =>
                    i >= t ? one.tick(i).skill('Woodcutting', 99, i >= 6 ? 67 : 0) : w,
                ),
                stops: xp(67),
            });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual([...BEAT, 'tick3: Chop down Willow', ...BEAT]);
            const clicks = r.commands.flatMap(c =>
                c.type === 'send' && c.action.type === 'interactLoc' ? [c.action] : [],
            );
            expect(clicks.map(({ x, z }) => ({ x, z }))).toEqual([TREE, OTHER, OTHER].map(({ x, z }) => ({ x, z })));
        },
    );

    test('with onFull drop the beat is waited out before the drop, so the next leaves on its tick', async () => {
        const droppedAt: number[] = [];
        const driver: TimelineDriver = new TimelineDriver(
            willow
                .inv('Willow logs', 24, { id: 1519 })
                .series(20, (w, i) =>
                    i >= 6
                        ? w.inv('Willow logs', 1, { id: 1519 }).skill('Woodcutting', 99, 67)
                        : i >= 1
                          ? w.inv('Willow logs', 25, { id: 1519 })
                          : w,
                ),
            { respond: a => void (a.type === 'dropItem' && droppedAt.push(driver.ticksElapsed)) },
        );
        const r = await simulate(woodcutting, { params: { ...params, onFull: 'drop' }, driver, stops: xp(67) });
        expect(r.sends.slice(0, 4)).toEqual(BEAT);
        expect(droppedAt[0]).toBe(3);
    });

    test('a pack filled by the last roll ends the run with the beat still out', async () => {
        const r = await simulate(woodcutting, {
            params: { ...params, onFull: 'stop' },
            timeline: willow
                .inv('Willow logs', 24, { id: 1519 })
                .series(20, (w, i) => (i >= 4 ? w.inv('Willow logs', 25, { id: 1519 }) : w)),
        });
        expect(r.result).toMatchObject({ status: 'done', endedBy: 'stop-full' });
        expect(r.sends).toEqual([...BEAT, ...BEAT]);
        expect(r.driver.ticksElapsed).toBe(4);
    });

    test('with the last Logs gone it chops the plain way', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow.series(20, (w, i) =>
                i >= 2
                    ? base
                          .tick(i)
                          .skill('Woodcutting', 99, i >= 8 ? 67 : 0)
                          .inv('Knife', 1)
                          .loc('Willow', TREE.x, TREE.z, { options: ['Chop down'] })
                    : w,
            ),
            stops: xp(67),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([...BEAT, 'Chop down Willow']);
        expect(logged(r)).toEqual(['tick3: no knife or Logs left, going on the normal way']);
    });

    test('low HP mid-beat eats, then beats again', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow
                .inv('Shrimps', 1)
                .series(30, (w, i) => w.player({ hp: i === 1 ? 4 : 10 }).skill('Woodcutting', 99, i >= 6 ? 67 : 0)),
            stops: xp(67),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends.slice(0, 9)).toEqual([...BEAT, 'Eat Shrimps', ...BEAT]);
    });

    test('a level-up dialog mid-beat is cleared and the beats go on', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow.series(30, (w, i) => {
                if (i === 1) return w.dialog({ options: ['Click here to continue'] });
                return w.skill('Woodcutting', 99, i >= 6 ? 67 : 0);
            }),
            stops: xp(67),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends.slice(0, 9)).toEqual([...BEAT, 'continue dialog', ...BEAT]);
    });

    test('attacked mid-beat with auto-retaliate off that will not turn on, it fails with no further beat', async () => {
        const r = await simulate(woodcutting, {
            params,
            timeline: willow
                .autoRetaliate(true)
                .series(10, (w, i) =>
                    i >= 1
                        ? w
                              .autoRetaliate(false)
                              .player({ inCombat: true })
                              .npc('Goblin', 3222, 3219, { attacking: true, inCombat: true, combatLevel: 2 })
                        : w,
                ),
        });
        expect(r.result.reason).toStartWith('interrupt:under-attack:');
        expect(r.sends).toEqual([...BEAT, ...Array<string>(4).fill('auto retaliate on')]);
    });

    test('attacked with auto-retaliate off, it turns it on, waits the fight out and chops again', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.series(30, (at, i) => {
                const w = at.autoRetaliate(i < 1);
                return i >= 1 && i < 8
                    ? w
                          .player({ inCombat: true })
                          .npc('Goblin', 3222, 3219, { attacking: true, inCombat: true, combatLevel: 2 })
                    : chopped(w, i >= 20 ? 1 : 0);
            }),
            react: a =>
                a.type === 'clickComponent' && a.componentId === 150
                    ? s => (s.autoRetaliateEnabled ? s : { ...s, autoRetaliateEnabled: true })
                    : undefined,
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([CHOP, 'auto retaliate on', CHOP]);
    });

    test('beats with no XP for long are given up for the plain chop', async () => {
        const timeline = willow.series(640, (w, i) => w.skill('Woodcutting', 99, i >= 620 ? 67 : 0));
        const r = await simulate(woodcutting, { params, timeline, stops: xp(67) });
        expect(r.result.status).toBe('done');
        expect(logged(r)).toContain(gaveUp(''));
        expect(r.sends.at(-1)).toBe('Chop down Willow');
    });

    test("beats answered with can't-reach fail the run", async () => {
        const timeline = willow.series(60, (w, i) => (i >= 1 ? w.message("I can't reach that!") : w));
        const r = await simulate(woodcutting, { params, timeline });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain("I can't reach that!");
    });

    test('refuses plain trees, and chops the plain way when it starts without a knife and Logs', async () => {
        const plain = await simulate(woodcutting, { params: { tick3: true }, timeline: willow.series(1) });
        expect(plain.result.reason).toBe('preflight: tick3 uses plain Logs on the knife, so it cannot chop them');
        const bare = base.skill('Woodcutting', 99, 0).loc('Willow', TREE.x, TREE.z, { options: ['Chop down'] });
        const none = await simulate(woodcutting, {
            params,
            timeline: bare
                .inv('Adamant axe', 1, { id: 1357 })
                .series(20, (w, i) => w.skill('Woodcutting', 99, i >= 6 ? 67 : 0)),
            stops: xp(67),
        });
        expect(none.result.status).toBe('done');
        expect(none.sends).toEqual(['Chop down Willow']);
        expect(logged(none)).toEqual(['tick3: no knife or Logs left, going on the normal way']);
    });
});
