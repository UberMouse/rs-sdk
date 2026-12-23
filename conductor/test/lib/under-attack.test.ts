import { describe, expect, test } from 'bun:test';
import woodcutting from '../../tasks/woodcutting';
import { simulate } from '../simulate';
import { attackedFrom, type World, world } from '../world';
import { xpStop } from '../stops';

/**
 * `underAttackGuard` (lib/interrupts.ts), run through woodcutting: a guard only runs inside a task, and the
 * waited-out cases need one that resumes its work after the fight. Other gathering tasks test only their wiring.
 */
const TREE = { x: 3224, z: 3220 };
const forest = world()
    .skill('Woodcutting', 1, 0)
    .inv('Bronze axe', 1)
    .loc('Tree', TREE.x, TREE.z, { options: ['Chop down'] });
/** `n` logs chopped since the start: the logs, and 25 xp each. */
const chopped = (w: World, n: number) => w.inv('Logs', n).skill('Woodcutting', 1, 25 * n);
const xp = xpStop('Woodcutting');
const CHOP = 'Chop down Tree';

describe('underAttackGuard', () => {
    test('with auto-retaliate off, that will not turn on, fails as soon as the bot is attacked', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.series(10, (w, i) => attackedFrom(w, i).autoRetaliate(i < 3)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'interrupt:under-attack: attacked by Goblin (level 2) with auto-retaliate off at (3222,3218): auto retaliate on did not take',
        );
        expect(r.result.code).toBe('attacked');
        expect(r.sends).toEqual([CHOP, ...Array<string>(4).fill('auto retaliate on')]);
    });

    test('with auto-retaliate on, stops chopping until the fight is over', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(30, (w, i) => chopped(attackedFrom(w, i, 10), i >= 15 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
        expect(r.sends).toEqual([CHOP, CHOP]);
        // One run a tick, ticks 3 to 9.
        expect(r.result.stepRuns).toEqual({ chop: 2, 'interrupt:under-attack': 7 });
    });

    test('a long winnable fight that makes progress is waited out with no tick cap, then the task resumes', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .autoRetaliate(true)
                .series(200, (w, i) =>
                    chopped(
                        attackedFrom(w, i, 120, 2, { healthPercent: 100 - Math.floor(i / 30) * 10 }),
                        i >= 125 ? 1 : 0,
                    ),
                ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
        expect(r.result.stepRuns['interrupt:under-attack']).toBe(117);
    });

    test("an attacker above the bot's combat level fails the run, naming it", async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(10, (w, i) => attackedFrom(w, i, Infinity, 5)),
        });
        expect(r.result.reason).toBe(
            "interrupt:under-attack: attacked by Goblin (level 5), above the bot's combat level 3, at (3222,3218)",
        );
        expect(r.result.code).toBe('attacked');
    });

    test('only facing a target is not an attack', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(10, (w, i) => w.player({ inCombat: i >= 3 })),
        });
        expect(r.result.stepRuns['interrupt:under-attack']).toBeUndefined();
    });

    test('a hit from an attacker the state does not name is waited out for 40 ticks at most', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .autoRetaliate(true)
                .series(60, (w, i) => w.player({ inCombat: i >= 3, lastDamageTick: i >= 3 ? i : -1 })),
        });
        expect(r.result.reason).toBe(
            'interrupt:under-attack: under attack by an unknown attacker for 40 ticks at (3222,3218)',
        );
        expect(r.result.code).toBe('attacked');
        expect(r.driver.state().tick).toBe(43);
    });

    test('a foe flipping between named and unnamed with flat hp still fails', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(120, (w, i) => {
                if (i < 3) return w;
                const named = Math.floor(i / 5) % 2 === 0;
                const hit = w.player({ inCombat: true, lastDamageTick: named ? Math.floor(i / 5) * 5 - 1 : i });
                return named ? hit.npcBeside('Goblin', { attacking: true, combatLevel: 2 }) : hit;
            }),
        });
        expect(r.result.reason).toMatch(/^interrupt:under-attack: (fight with Goblin|under attack by an unknown)/);
        expect(r.driver.state().tick).toBeLessThan(70);
    });

    test('a named foe missing for single ticks while hits land is waited out, not read as unknown', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(130, (w, i) => {
                if (i < 3 || i >= 120) return w;
                const hit = w.player({ inCombat: true, lastDamageTick: i - (i % 4), hp: 10 });
                return i % 10 === 0
                    ? hit
                    : hit.npcBeside('Goblin', { attacking: true, combatLevel: 2, healthPercent: 100 - i });
            }),
        });
        expect(r.result.reason ?? '').not.toContain('unknown attacker');
        expect(r.result.reason ?? '').not.toContain('under-attack');
    });

    test("a foe's damage is not counted against an unknown attacker once it is gone and the combat flag lingers", async () => {
        const r = await simulate(woodcutting, {
            timeline: forest.autoRetaliate(true).series(40, (w, i) => {
                if (i < 3 || i >= 30) return chopped(w, i >= 35 ? 1 : 0);
                const hit = w.player({ inCombat: true, hp: i >= 6 ? 6 : 10, lastDamageTick: Math.min(i, 9) });
                return i < 10 ? hit.npcBeside('Goblin', { attacking: true, combatLevel: 2 }) : hit;
            }),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Woodcutting xp');
    });

    test('a hit from an unknown attacker that costs 3 hp fails at once', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .autoRetaliate(true)
                .series(30, (w, i) =>
                    w.player({ inCombat: i >= 3, lastDamageTick: i >= 3 ? i : -1, hp: i >= 6 ? 7 : 10 }),
                ),
        });
        expect(r.result.reason).toBe(
            'interrupt:under-attack: attacked by an unknown attacker at (3222,3218): hp 7/10, down from 10',
        );
        expect(r.result.code).toBe('attacked');
    });

    test('a fight where neither side loses hp for 60 ticks fails, naming the attacker', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .autoRetaliate(true)
                .series(100, (w, i) => attackedFrom(w, i, Infinity, 2, { healthPercent: 100 })),
        });
        expect(r.result.reason).toBe(
            'interrupt:under-attack: fight with Goblin (level 2) not finished: no hp change for 60 ticks at (3222,3218)',
        );
        expect(r.result.code).toBe('attacked');
        expect(r.driver.state().tick).toBe(63);
    });

    test("low hp during a named fight is the low-HP guard's: it eats, then the fight is waited out", async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .inv('Shrimps', 1)
                .autoRetaliate(true)
                .series(30, (w, i) =>
                    attackedFrom(w, i, 15, 2, { healthPercent: 100 - i * 3 }).player({ hp: i === 3 ? 4 : 10 }),
                ),
        });
        expect(r.sends).toContain('Eat Shrimps');
        expect(r.result.stepRuns['interrupt:low-hp']).toBeGreaterThan(0);
        expect(r.result.stepRuns['interrupt:under-attack']).toBeGreaterThan(0);
    });

    test('low hp during a named fight with no food fails in the low-HP guard', async () => {
        const r = await simulate(woodcutting, {
            timeline: forest
                .autoRetaliate(true)
                .series(30, (w, i) =>
                    attackedFrom(w, i, Infinity, 2, { healthPercent: 100 - i * 3 }).player({ hp: i >= 3 ? 4 : 10 }),
                ),
        });
        expect(r.result.reason).toBe('interrupt:low-hp: hp 4/10 at (3222,3218), no food');
    });
});
