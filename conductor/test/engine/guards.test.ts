// What a guard may do while a step's wait runs, and to a modal it finds open.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { SMITHING_INTERFACE } from '../../actions/dismiss';
import type { TimelineOptions } from '../../core/drivers/timeline';
import { type Op, send, uninterruptible, wait } from '../../core/op';
import { LEFTOVER_CLOSE_TICKS, LEFTOVER_STEP } from '../../lib/engine/leftovers';
import { defineTask, type Outcome } from '../../lib/task';
import { act } from '../core/fixtures';
import { timeline, world } from '../world';
import { runDef, runTask } from './harness';
import { chop, idle, step } from './steps';

/** Opens the bank, then waits uninterruptibly; its finally closes the bank. */
function* banking(): Op<Outcome> {
    try {
        yield* send(act('open bank'));
        yield* uninterruptible(wait('never', () => false, 50));
        return { done: 'unreachable' };
    } finally {
        yield* send(act('close bank'));
    }
}

const guardLog = (events: Record<string, unknown>[], name: string) =>
    events.filter(e => e.type === 'log' && typeof e.msg === 'string' && e.msg.startsWith(`guard ${name} `));

/** HP drops at tick 2; the bot slides one tile a tick until `holdEnd`; the eat lands at `healAt`. */
const held = (holdEnd: number, healAt: number) =>
    timeline(60, t => ({
        hp: t >= 2 && t < healAt ? 4 : 10,
        food: t >= healAt ? 1 : 2,
        xp: t >= healAt + 3 ? 25 : 0,
    })).map((s, t) => ({
        ...s,
        player: s.player && { ...s.player, worldX: s.player.worldX + Math.min(t, holdEnd) },
    }));

const ignoring = { react: () => undefined };

describe('guards during a generator step', () => {
    test('a second eat of the episode ignored by the eat delay is sent again, not waited out', async () => {
        // The first eat lands at tick 4 (HP still under the line); the second is ignored until tick 9.
        const states = timeline(30, t => ({
            hp: t >= 2 && t < 9 ? 4 : 10,
            food: t < 4 ? 3 : t < 9 ? 2 : 1,
            xp: t >= 14 ? 25 : 0,
        }));
        const r = await runTask([step('chop', chop)], states, ignoring);
        expect(r.result.status).toBe('done');
        expect(r.sends.slice(0, 5)).toEqual(['chop', 'cleanup', 'Eat Shrimps', 'Eat Shrimps', 'Eat Shrimps']);
    });

    test('low HP mid-wait aborts the step, runs its finally, eats, and the step runs again', async () => {
        const states = timeline(20, t => ({ hp: t === 3 || t === 4 ? 4 : 10, food: 2, xp: t >= 10 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('chop: xp at tick 10');
        // Aborted at tick 3, cleaned up, ate, then chopped again once HP was back. The guard's eat
        // took a tick (the shrimp gone at tick 4); HP was still low then, so the interrupt ate again
        // between steps, as it would for a legacy task.
        expect(r.sends).toEqual(['chop', 'cleanup', 'Eat Shrimps', 'Eat Shrimps', 'chop', 'cleanup']);
        expect(guardLog(r.events, 'interrupt:low-hp')).toEqual([
            { type: 'log', msg: 'guard interrupt:low-hp (abort)', data: { tick: 3 } },
        ]);
        expect(r.result.stepRuns).toEqual({ chop: 2, 'interrupt:low-hp': 2 });
    });

    test('a level-up dialog mid-wait is dismissed and the same wait completes', async () => {
        const states = timeline(20, t => ({ dialog: t === 3, xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('chop: xp at tick 8');
        expect(r.sends).toEqual(['chop', 'continue dialog', 'cleanup']);
        expect(r.result.stepRuns).toEqual({ chop: 1, 'interrupt:dialog': 1 });
    });

    describe('starting in combat', () => {
        const fighting = timeline(10, t => ({
            inCombat: t < 5,
            lastDamageTick: t < 5 ? t : undefined,
            xp: t >= 5 ? 1 : 0,
        }));
        const steps = [step('chop', chop)];
        const fleeing = defineTask({
            name: 'test',
            description: 'engine test',
            params: z.object({ flee: z.boolean() }),
            startInCombat: p => p.flee,
            steps,
        });

        test('is refused by default, naming the attacker', async () => {
            const r = await runTask(steps, fighting);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toStartWith('in combat at');
            expect(r.sends).toEqual([]);
        });

        test('a stale inCombat flag (no attacker, last hit long ago) does not refuse', async () => {
            // The replayed hill-giant start: inCombat true, no target, the last hit 17 ticks before.
            const stale = timeline(30, t => ({ inCombat: true, lastDamageTick: 0, xp: t >= 20 ? 1 : 0 })).map(s => ({
                ...s,
                tick: s.tick + 17,
            }));
            const r = await runTask(steps, stale);
            expect(r.result.reason).not.toStartWith('in combat');
        });

        test('is allowed for a task whose startInCombat holds for its params, and only then', async () => {
            const allowed = await runDef(fleeing, fighting, { params: { flee: true } });
            expect(allowed.result.status).toBe('done');
            const refused = await runDef(fleeing, fighting, { params: { flee: false } });
            expect(refused.result.reason).toStartWith('in combat at');
        });
    });

    describe('low HP while a movement script holds the player', () => {
        test('an eat ignored during the hold is retried once it ends', async () => {
            const r = await runTask([step('chop', chop)], held(14, 20), ignoring);
            expect(r.result.status).toBe('done');
            expect(r.sends.filter(x => x === 'Eat Shrimps').length).toBe(2);
            expect(r.events.some(e => String(e.msg).includes('eat ignored while held'))).toBe(true);
        });

        test('a hold that never ends fails after a bounded number of retries', async () => {
            const r = await runTask([step('chop', chop)], held(1000, 1000), ignoring);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('could not eat Shrimps');
            expect(r.sends.filter(x => x === 'Eat Shrimps').length).toBe(4); // the first eat and 3 held retries
        });

        test('an eat ignored while animating in place is retried once the animation ends', async () => {
            const anim = timeline(60, t => ({
                hp: t >= 2 && t < 28 ? 4 : 10,
                food: t >= 28 ? 1 : 2,
                xp: t >= 31 ? 25 : 0,
            })).map((s, t) => ({ ...s, player: s.player && { ...s.player, animId: t < 20 ? 5 : -1 } }));
            const r = await runTask([step('chop', chop)], anim, ignoring);
            expect(r.result.status).toBe('done');
            expect(r.events.some(e => String(e.msg).includes('eat ignored while held'))).toBe(true);
        });

        test('an eat ignored under fire is not retried', async () => {
            const fight = timeline(60, t => ({ hp: t >= 2 ? 4 : 10, food: 2, inCombat: t >= 2, xp: 0 })).map(s => ({
                ...s,
                player: s.player && { ...s.player, animId: 5 },
            }));
            const r = await runTask([step('chop', chop)], fight, ignoring);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('could not eat Shrimps');
            expect(r.events.some(e => String(e.msg).includes('eat ignored while held'))).toBe(false);
        });

        test('a refused eat send (a slot the last eat emptied) is sent again a tick later, not failed', async () => {
            let refused = false;
            const respond = (a: { type: string; reason?: string }) => {
                if (a.type === 'useInventoryItem' && !refused) {
                    refused = true;
                    return { success: false, message: 'Failed to use inventory item' };
                }
                return undefined;
            };
            const states = timeline(30, t => ({
                hp: t >= 2 && t < 7 ? 4 : 10,
                food: t < 7 ? 2 : 1,
                xp: t >= 12 ? 25 : 0,
            }));
            const r = await runTask([step('chop', chop)], states, { respond: respond as never });
            expect(r.result.status).toBe('done');
            expect(r.sends.filter(x => x === 'Eat Shrimps').length).toBeGreaterThanOrEqual(2);
        });

        test('a refused eat send with HP healthy on the next tick returns without failing', async () => {
            let refused = false;
            const respond = (a: { type: string }) => {
                if (a.type === 'useInventoryItem' && !refused) {
                    refused = true;
                    return { success: false, message: 'Failed to use inventory item' };
                }
                return undefined;
            };
            const states = timeline(30, t => ({
                hp: t === 2 ? 4 : 10,
                food: t < 4 ? 2 : 1,
                xp: t >= 12 ? 25 : 0,
            }));
            const r = await runTask([step('chop', chop)], states, { respond: respond as never });
            expect(r.result.status).toBe('done');
            expect(r.result.code).toBeUndefined();
            expect(r.events.some(e => String(e.msg).includes('did not land, HP no longer low'))).toBe(true);
        });

        test('hitting the eat cap under fire gives up with losing-fight', async () => {
            // HP creeps up a little each eat (so the no-gain rule never trips) but stays under the line.
            const fight = timeline(200, t => ({
                hp: Math.min(5, 4 + Math.floor(t / 40)),
                food: Math.max(0, 20 - Math.floor(t / 3)),
                inCombat: t >= 2,
                xp: 0,
            })).map(s => ({ ...s, player: s.player && { ...s.player, animId: 5 } }));
            const r = await runTask([step('chop', chop)], fight, ignoring);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('eats');
            expect(r.result.code).toBe('losing-fight');
        });

        test('eating under fire that never raises HP gives up instead of standing to be hit', async () => {
            // Each eat lands (food drops) but the attackers take the HP straight back: 4 stays 4.
            const fight = timeline(80, t => ({
                hp: t >= 2 ? 4 : 10,
                food: Math.max(0, 9 - Math.floor(t / 3)),
                inCombat: t >= 2,
                xp: 0,
            })).map(s => ({ ...s, player: s.player && { ...s.player, animId: 5 } }));
            const r = await runTask([step('chop', chop)], fight, ignoring);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('HP no higher than');
            expect(r.result.code).toBe('losing-fight');
        });

        test('an eat ignored while standing still is not retried', async () => {
            const r = await runTask([step('chop', chop)], held(0, 1000), ignoring);
            expect(r.result.status).toBe('failed');
            expect(r.sends.filter(x => x === 'Eat Shrimps').length).toBe(2); // the guard's, and the end-of-run one
        });
    });

    describe('low HP with no food', () => {
        const hurt = timeline(20, t => ({
            hp: 4,
            food: 0,
            inCombat: t >= 3,
            ...(t >= 3 && { lastDamageTick: t }),
            xp: t >= 8 ? 25 : 0,
        }));
        const steps = [step('chop', chop)];
        const walker = defineTask({
            name: 'test',
            description: 'engine test',
            params: z.object({ keep: z.boolean() }),
            keepGoingWithoutFood: p => p.keep,
            startInCombat: () => true,
            steps,
        });

        test('fails the run by default', async () => {
            const r = await runTask(steps, hurt);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toStartWith('interrupt:low-hp: hp 4/10');
        });

        test('does not for a task whose keepGoingWithoutFood holds for its params, and only then', async () => {
            const fighting = timeline(20, t => ({ hp: 4, food: 0, inCombat: true, xp: t >= 8 ? 25 : 0 }));
            const kept = await runDef(walker, fighting, { params: { keep: true } });
            expect(kept.result.status).toBe('done');
            expect(kept.result.stepRuns['interrupt:low-hp']).toBeUndefined();
            const failed = await runDef(walker, hurt, { params: { keep: false } });
            expect(failed.result.reason).toStartWith('interrupt:low-hp');
        });

        test('such a task out of combat keeps going too, without resting in place', async () => {
            const resting = timeline(30, t => ({ hp: 4, food: 0, xp: t >= 12 ? 25 : 0 }));
            const r = await runDef(walker, resting, { params: { keep: true } });
            expect(r.result.status).toBe('done');
            expect(r.result.stepRuns['interrupt:low-hp']).toBeUndefined();
            const rests = await runDef(walker, resting, { params: { keep: false } });
            expect(rests.result.stepRuns['interrupt:low-hp']).toBeGreaterThan(0);
        });

        test('such a task hit out of combat (ranged, flickering flag) keeps going too', async () => {
            const shot = timeline(20, t => ({
                hp: 4,
                food: 0,
                inCombat: false,
                lastDamageTick: t,
                xp: t >= 8 ? 25 : 0,
            }));
            const r = await runDef(walker, shot, { params: { keep: true } });
            expect(r.result.status).toBe('done');
            expect(r.result.stepRuns['interrupt:low-hp']).toBeUndefined();
        });

        test('such a task still eats held food at low HP', async () => {
            const fed = timeline(20, t => ({ hp: t === 3 || t === 4 ? 4 : 10, food: 2, xp: t >= 10 ? 25 : 0 }));
            const r = await runDef(walker, fed, { params: { keep: true } });
            expect(r.result.status).toBe('done');
            expect(r.result.stepRuns['interrupt:low-hp']).toBeGreaterThan(0);
        });
    });

    test('a respawn since the run started ends the run with the death guard', async () => {
        const base = timeline(10, t => ({ dead: t === 3 }));
        const states = base.map(s => ({ ...s, player: { ...s.player!, respawnCount: s.tick >= 3 ? 1 : 0 } }));
        const r = await runTask([step('idle', idle)], states);
        expect(r.result).toMatchObject({ status: 'failed', endedBy: 'interrupt:death' });
    });

    test('death mid-wait fails the run, even inside an uninterruptible section', async () => {
        const r = await runTask(
            [step('bank', banking)],
            timeline(20, t => ({ dead: t === 4 })),
        );
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('interrupt:death: died');
        expect(r.result.endedBy).toBe('interrupt:death');
        expect(r.sends).toEqual(['open bank', 'close bank']);
        expect(r.result.lastStep).toBe('bank');
    });
});

/** A main modal outside NEVER_CLOSE_INTERFACES, standing in for a book or quest scroll. */
const BOOK = 1234;

describe('the interface guard', () => {
    test('a book opened mid-wait is closed and the same wait completes', async () => {
        const states = timeline(20, t => ({ interfaceId: t === 3 || t === 4 ? BOOK : undefined, xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states);
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('chop: xp at tick 8');
        expect(r.sends).toEqual(['chop', `close interface ${BOOK}`, 'cleanup']);
        expect(r.result.stepRuns).toEqual({ chop: 1, 'interrupt:interface': 1 });
    });

    test('a task that allows it keeps the interface open', async () => {
        const states = timeline(20, t => ({ interfaceId: t >= 3 ? BOOK : undefined, xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states, { allow: ['interface'] });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['chop', 'cleanup']);
        expect(r.result.stepRuns).toEqual({ chop: 1 });
    });

    test('an interface that will not close fails the run after the episode limit', async () => {
        const states = timeline(30, t => ({ interfaceId: t >= 3 ? BOOK : undefined }));
        const r = await runTask([step('chop', chop)], states);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            `interrupt:interface: interface ${BOOK} stuck open after 3 closes: interface ${BOOK} still open`,
        );
        const close = `close interface ${BOOK}`;
        expect(r.sends).toEqual(['chop', close, close, close, 'cleanup']);
    });
});

/** A closeModal takes any main modal and dialog away from the next tick on. */
const closes: TimelineOptions['react'] = action =>
    action.type === 'closeModal'
        ? s => (s.interface.isOpen || s.dialog.isOpen ? world(s).modal(false).dialog(false).build() : s)
        : undefined;

const closeLeftover = (what: string) => `close ${what}`;

const leftoverLog = (events: Record<string, unknown>[]) =>
    events.filter(e => e.type === 'log' && typeof e.msg === 'string' && e.msg.includes('left open before the run'));

const withChoice = (options: string[]) =>
    timeline(20, t => ({ xp: t >= 8 ? 25 : 0 })).map((s, i) => (i < 20 ? world(s).dialog({ options }).build() : s));

const gone: TimelineOptions['react'] = action =>
    action.type === 'clickDialogOption' || action.type === 'closeModal'
        ? s => world(s).dialog(false).build()
        : undefined;

describe('a modal left open before the run', () => {
    test('the anvil interface open at the start is closed before the first step', async () => {
        const states = timeline(20, t => ({ interfaceId: SMITHING_INTERFACE, xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states, { react: closes });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([closeLeftover(`interface ${SMITHING_INTERFACE}`), 'chop', 'cleanup']);
        expect(r.result.stepRuns).toEqual({ [LEFTOVER_STEP]: 1, chop: 1 });
        expect(leftoverLog(r.events).map(e => e.msg)).toEqual([
            `interface ${SMITHING_INTERFACE} left open before the run: clearing it`,
        ]);
    });

    test('nothing open sends nothing extra', async () => {
        const states = timeline(20, t => ({ xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states, { react: closes });
        expect(r.sends).toEqual(['chop', 'cleanup']);
        expect(r.result.stepRuns).toEqual({ chop: 1 });
        expect(leftoverLog(r.events)).toEqual([]);
    });

    test('a skill make menu open at the start is closed too', async () => {
        const menu = ['Make X', 'Make 10', 'Make 5', 'Arrow shafts'];
        const states = timeline(20, t => ({ xp: t >= 8 ? 25 : 0 })).map(s =>
            world(s).dialog({ options: menu }).build(),
        );
        const r = await runTask([step('chop', chop)], states, { react: closes });
        expect(r.sends).toEqual([closeLeftover('skill menu'), 'chop', 'cleanup']);
    });

    describe('a choice dialog left open before the run', () => {
        const toll = ["No thank you, I'll walk around.", 'Who does my money go to?', 'Yes, ok.'];
        test('is declined with its refusal, never the paying option', async () => {
            const r = await runTask([step('chop', chop)], withChoice(toll), { react: gone });
            expect(r.result.status).toBe('done');
            expect(r.sends).toEqual(['decline stray choice', 'chop', 'cleanup']);
            expect(r.result.stepRuns[LEFTOVER_STEP]).toBe(1);
        });

        test('a "continue" page first, then the choice: the guard declines it after the stuck limit and the run goes on', async () => {
            const states = timeline(60, t => ({ xp: t >= 40 ? 25 : 0 })).map((s, i) =>
                i < 40
                    ? world(s)
                          .dialog({ options: i < 2 ? ['Click here to continue'] : toll })
                          .build()
                    : s,
            );
            const r = await runTask([step('chop', chop)], states, {
                react: a =>
                    a.type === 'clickDialogOption' && a.reason.startsWith('decline')
                        ? s => world(s).dialog(false).build()
                        : a.type === 'clickDialogOption'
                          ? s => world(s).dialog({ options: toll }).build()
                          : undefined,
            });
            expect(r.result.status).toBe('done');
            expect(r.sends.filter(x => x === 'decline stray choice')).toHaveLength(1);
            expect(r.sends).not.toContain('pay the toll');
        });

        test('with no refusal among the options it is closed', async () => {
            const r = await runTask([step('chop', chop)], withChoice(['Yes, ok.', 'Who does my money go to?']), {
                react: gone,
            });
            expect(r.sends).toEqual(['close stray choice', 'chop', 'cleanup']);
        });

        test('a task that drives dialogs keeps it', async () => {
            const r = await runTask([step('chop', chop)], withChoice(toll), { react: gone, allow: ['dialog'] });
            expect(r.sends).toEqual(['chop', 'cleanup']);
        });
    });

    test('one that will not close is closed twice, logged, and the run goes on', async () => {
        const states = timeline(20, t => ({ interfaceId: SMITHING_INTERFACE, xp: t >= 10 ? 25 : 0 }));
        let stepStart = -1;
        const timed = step('chop', ctx => {
            stepStart = ctx.state().tick;
            return chop();
        });
        const r = await runTask([timed], states);
        const what = `interface ${SMITHING_INTERFACE}`;
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([closeLeftover(what), `${closeLeftover(what)} (second attempt)`, 'chop', 'cleanup']);
        expect(r.events).toContainEqual({
            type: 'log',
            msg: `${what} left open before the run did not close: ${what} still open after two closes`,
            data: undefined,
        });
        // Bounded: the first close's wait and the second's one tick, then the step runs.
        expect(stepStart).toBe(LEFTOVER_CLOSE_TICKS + 1);
        expect(r.result.reason).toBe('chop: xp at tick 10');
    });

    test('death during the close ends the run, as the critical guards act on it', async () => {
        // The interface never closes, so the close is still waiting when the death message arrives.
        const states = timeline(20, t => ({ interfaceId: SMITHING_INTERFACE, dead: t === 2 }));
        const r = await runTask([step('chop', chop)], states);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('interrupt:death: died');
        expect(r.sends).toEqual([closeLeftover(`interface ${SMITHING_INTERFACE}`)]);
        expect(r.result.stepRuns).toEqual({ [LEFTOVER_STEP]: 1, 'interrupt:death': 1 });
    });

    test('low HP waits for the close: its eat would be refused under the modal', async () => {
        const states = timeline(20, t => ({ interfaceId: SMITHING_INTERFACE, hp: t < 4 ? 4 : 10, food: 2 }));
        const r = await runTask([step('chop', chop)], states, { react: closes });
        expect(r.sends.slice(0, 2)).toEqual([closeLeftover(`interface ${SMITHING_INTERFACE}`), 'Eat Shrimps']);
    });

    test('a trade screen open at the start is left alone', async () => {
        const TRADE = 3323;
        const states = timeline(20, t => ({ interfaceId: TRADE, xp: t >= 8 ? 25 : 0 }));
        const r = await runTask([step('chop', chop)], states, { react: closes });
        expect(r.sends).toEqual(['chop', 'cleanup']);
        expect(r.result.stepRuns[LEFTOVER_STEP]).toBeUndefined();
    });
});
