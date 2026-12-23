// A phase refused because the bot is under attack (lib/plan/escape.ts): the runner disengages and chooses again.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { TickStall } from '../../core/interpret';
import { definePlan, phase, type PlanDef, type PlanView } from '../../lib/plan';
import { ESCAPE_PHASE, MAX_ESCAPES } from '../../lib/plan/escape';
import { endApart, type FinishedRun } from '../../lib/plan/phase-run';
import type { PlanRun } from '../../lib/plan/run';
import { Ran } from '../../lib/ran';
import { isAttacked } from '../../lib/interrupts';
import combatTask from '../../tasks/combat';
import teleport from '../../tasks/teleport';
import waitTask from '../../tasks/wait';
import { consume, walking } from '../react';
import { type SimulatePlanOptions, simulatePlan } from '../simulate';
import type { React } from '../react';
import { loadFixture, world } from '../world';

const AT = { x: 3222, z: 3218 };
const calm = world().player({ hp: 30, maxHp: 40, inCombat: false, at: AT });
const attacked = world().player({ hp: 30, maxHp: 40, inCombat: true, at: AT }).npcBeside('Goblin', { attacking: true });
/** Attacked until tick `end`, then alone. */
const attackedUntil = (end: number, length = end + 80) => attacked.series(length, (w, i) => (i < end ? w : calm));

const settled = (s: BotWorldState) => !isAttacked(s);
/** One phase that waits two ticks, ending the plan once it has run. */
const once = (when?: (v: PlanView) => boolean): PlanDef =>
    definePlan({
        name: 'test-plan',
        until: v => v.runs('work') >= 1,
        phases: [phase(waitTask, { ticks: 2 }, { name: 'work', ...(when && { when }), onFail: () => 'fail' })],
    });
const sim = (def: PlanDef, timeline: BotWorldState[], opts: Partial<SimulatePlanOptions> = {}) =>
    simulatePlan(def, { timeline, react: walking(), ...opts });

/** The state without its fish. */
const hungry = (s: BotWorldState): BotWorldState => ({
    ...s,
    inventory: s.inventory.filter(i => !/^(Salmon|Trout)$/.test(i.name)),
});

/** The states of a recording under fixtures. */
const recordedStates = (name: string): BotWorldState[] => {
    const dec = new StateDecoder();
    return readRecording(join(import.meta.dir, `../fixtures/${name}.ticks.ndjson.gz`)).records.flatMap(r =>
        r.k === 'p' ? [JSON.parse(JSON.stringify(dec.decode(r.d, r.x))) as BotWorldState] : [],
    );
};

const ran = (r: Awaited<ReturnType<typeof simulatePlan>>) => r.runs.map(x => x.phase);

const fishy = attacked.player({ hp: 8 }).inv('Lobster', 1, { id: 379 });

/** A client that publishes nothing for one stall, at `at` ticks in. */
class QuietOnce extends TimelineDriver {
    private quiet = true;
    constructor(
        states: BotWorldState[],
        options: TimelineOptions,
        private readonly at: number,
    ) {
        super(states, options);
    }
    override nextTick(): Promise<BotWorldState> {
        if (!this.quiet || this.ticksElapsed < this.at) return super.nextTick();
        this.quiet = false;
        return Promise.reject(new TickStall('client stopped publishing ticks for 30s'));
    }
}

test("a run kept out of the plan's summaries (an escape, the kit, a slot, a prayer) still counts what acted in it", () => {
    const counts = new Ran();
    counts.add('not held');
    const events: Record<string, unknown>[] = [];
    const run = {
        inFlight: {},
        ran: counts,
        screenshots: ['a'],
        seen: { tick: 9 },
        emit: (e: object) => events.push({ ...e }),
    };
    endApart(run as unknown as PlanRun, ESCAPE_PHASE, {
        phaseRun: { runId: 'r' },
        result: { status: 'done', ran: { 'not held': 2, 'refused:not-ours': 1 }, screenshots: ['b'] },
        startTick: 4,
    } as unknown as FinishedRun);
    expect(run).toMatchObject({ inFlight: null, screenshots: ['a', 'b'] });
    expect(counts.report()).toEqual({ 'not held': 3, 'refused:not-ours': 1 });
    expect(events).toMatchObject([{ type: 'phase-end', phase: ESCAPE_PHASE, ticks: 5 }]);
});

describe('a phase refused under attack', () => {
    test('is run again once disengaged, and the refusal counts as nothing', async () => {
        const r = await sim(once(), attackedUntil(8));
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE, 'work']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(r.result.code).toBeUndefined();
        expect(r.result.phases).toMatchObject([{ phase: 'work', runs: 1, statuses: { done: 1 } }]);
        expect(r.events.filter(e => e.type === 'under-attack')).toEqual([
            { type: 'under-attack', phase: 'work', attempt: 1 },
        ]);
        const selects = r.events.filter(e => e.type === 'select');
        expect(selects[1]!.last).toBeNull();
    });

    test('runs again though the escape left its when false', async () => {
        const r = await sim(
            once(v => v.x === AT.x && v.z === AT.z),
            attackedUntil(8),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE, 'work']);
        expect(r.result.status).toBe('done');
    });

    test('is not run again when the escape ate what its when asks for', async () => {
        const r = await sim(
            once(v => v.inv('Lobster') >= 1),
            fishy.series(120, (w, i) => (i < 4 ? w : i < 8 ? attacked : calm)),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-phase' });
        expect(r.result.reason).toBe('no phase applies after an escape from an attack');
    });

    test('is not run again when the escape left HP below the eat line', async () => {
        const r = await sim(
            once(v => v.x === AT.x && v.z === AT.z),
            attacked.series(120, (w, i) => (i < 3 ? w : calm.player({ hp: 8 }))),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-phase' });
    });

    test('a death during the escape ends the plan died, with no retry', async () => {
        const r = await sim(
            once(),
            attacked.series(80, (w, i) => (i < 5 ? w : calm.tick(i).message('Oh dear, you are dead!'))),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'died', failedPhase: 'work' });
        expect(r.result.reason).toBe(
            'work: interrupt:death: died near (3222,3218), respawned at (3212,3218); last messages: Oh dear, you are dead!',
        );
    });

    test(`after ${MAX_ESCAPES} escapes the next refusal fails the plan with code under-attack`, async () => {
        const forever = attacked.series(1500, (w, i) => w.player({ lastDamageTick: i }));
        const r = await sim(once(), forever, { react: walking(undefined, () => true) });
        expect(ran(r).filter(p => p === 'work')).toHaveLength(MAX_ESCAPES + 1);
        expect(ran(r).filter(p => p === ESCAPE_PHASE)).toHaveLength(MAX_ESCAPES);
        expect(r.result).toMatchObject({ status: 'failed', code: 'under-attack', failedPhase: 'work' });
        expect(r.result.reason).toStartWith(
            `work: refused under attack ${MAX_ESCAPES + 1} times (disengaged ${MAX_ESCAPES} times): in combat at (`,
        );
    });

    test('an escape the client went quiet in is not one of the tries', async () => {
        const forever = attacked.series(1500, (w, i) => w.player({ lastDamageTick: i }));
        const driver = new QuietOnce(forever, { react: walking(undefined, () => true) }, 5);
        const r = await sim(once(), forever, { driver });
        expect(ran(r).filter(p => p === ESCAPE_PHASE)).toHaveLength(MAX_ESCAPES + 1);
        expect(r.result).toMatchObject({ status: 'failed', code: 'under-attack' });
    });

    // hxc4w10, 2026-12-23: a cast out of the Hellhounds' fight landed in Falador with a hit still fresh; the `settle` wait was
    // refused, the disengage ended poisoned and the plan failed, with fish in the pack.
    describe.each(['poisoned-after-cast-n60', 'poisoned-after-cast-dry'])('the recording %s', name => {
        const states = recordedStates(name);
        const first = states[0]!;
        /** The poisoning is seen by the plan's first phase only: the recorded states no longer show it. */
        const seen = world(first)
            .player({ inCombat: false, lastDamageTick: -1 })
            .message('You have been poisoned!')
            .series(2)
            .map((s, i) => ({ ...s, tick: first.tick - 2 + i }));
        const def = definePlan({
            name: 'test-plan',
            until: v => v.runs('work') >= 1,
            // The recorded ticks are few: none spent between the phases.
            settle: false,
            phases: [
                phase(waitTask, { ticks: 2, handOver: true }, { name: 'look', when: v => v.runs('look') < 1 }),
                phase(waitTask, { ticks: 2 }, { name: 'work', onFail: () => 'fail' }),
            ],
        });

        test('goes on: nothing attacks, and there is food', async () => {
            const r = await sim(def, [...seen, ...states]);
            expect(ran(r)).toEqual(['look', 'work', ESCAPE_PHASE, 'work']);
            expect(r.runs[2]!.result).toMatchObject({ status: 'failed', code: 'poisoned' });
            expect(r.result.status).toBe('done');
        });

        test('ends the plan with nothing to eat', async () => {
            const r = await sim(def, [...seen, ...states].map(hungry));
            expect(r.result).toMatchObject({ status: 'failed', code: 'under-attack' });
        });

        test('does not go on while something still attacks it', async () => {
            const last = states.at(-1)!;
            const hit = Array.from({ length: 1500 }, (_, i) =>
                world(last)
                    .tick(last.tick + 1 + i)
                    .player({ inCombat: true, lastDamageTick: last.tick + 1 + i })
                    .npcBeside('Goblin', { attacking: true })
                    .build(),
            );
            const r = await sim(def, [...seen, ...states.slice(0, 1), ...hit], {
                react: walking(undefined, () => true),
            });
            expect(ran(r).filter(p => p === 'work')).toHaveLength(MAX_ESCAPES + 1);
            expect(r.result).toMatchObject({ status: 'failed', code: 'under-attack' });
        });
    });

    test('a cure in the pack is drunk in the escape, before the plan goes on', async () => {
        const sick = attacked.message('You have been poisoned!').inv('Antipoison(3)', 1, {
            id: 175,
            options: [{ text: 'Drink', opIndex: 1 }],
        });
        const sent: string[] = [];
        const r = await sim(
            once(),
            sick.series(80, (w, i) => (i < 8 ? w : w.player({ inCombat: false }))),
            {
                react: (a, st) => {
                    sent.push(a.reason ?? a.type);
                    return walking()(a, st);
                },
            },
        );
        expect(sent.some(x => /drink|antipoison/i.test(x))).toBe(true);
        expect(ran(r).slice(0, 2)).toEqual(['work', ESCAPE_PHASE]);
    });

    test('a poisoned bot the escape cannot cure ends the plan at once', async () => {
        const far = calm
            .player({ inCombat: true, at: { x: 2500, z: 3800 } })
            .npcBeside('Goblin', { attacking: true })
            .message('You have been poisoned!');
        const r = await sim(
            once(),
            far.series(400, (w, i) => (i < 4 ? w : w.player({ inCombat: false }))),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'under-attack' });
        expect(r.result.reason).toBe(
            'work: disengage: still poisoned: walked; hp 30/40: in combat at (2500,3800); handle the attacker first',
        );
    });

    test('the kit fetch is disengaged and tried again too', async () => {
        const def = definePlan({ ...once(), kit: [{ item: 'Knife' }] });
        const bankless = attacked.series(60, (w, i) => (i < 8 ? w : calm.inv('Knife')));
        const r = await sim(def, bankless);
        expect(ran(r).slice(0, 2)).toEqual(['kit', ESCAPE_PHASE]);
    });

    // conductor5, 2026-12-22T00-20-06-164Z-plan-slayer-chaeldar: the `settle` wait phase was refused at tick 124910 with
    // an Infernal Mage's hit fresh and nothing next to the bot, and the plan ended failed.
    test('the recorded refusal of the chaeldar settle phase waits the fight out and carries on', async () => {
        const start = loadFixture('chaeldar-settle-refused');
        expect(isAttacked(start)).toBe(true);
        const r = await sim(
            once(),
            world(start).series(80, w => w),
        );
        expect(ran(r)).toEqual(['work', ESCAPE_PHASE, 'work']);
        expect(r.result.status).toBe('done');
        expect(settled(r.driver.state())).toBe(true);
    });
});

/** A swordfish eaten gives its 14 HP back. */
const heals: React = (action, state) => {
    const eaten = consume(action, state);
    if (!eaten) return undefined;
    return s => {
        const next = eaten(s);
        const p = next.player;
        return p
            ? world(next)
                  .player({ hp: Math.min(p.maxHp, p.hp + 14) })
                  .build()
            : next;
    };
};

const casts = (escape: boolean) =>
    definePlan({
        name: 'test-plan',
        until: v => v.runs('work') >= 1,
        phases: [
            phase(
                teleport,
                { spell: 'falador', escape },
                { name: 'cast', when: v => v.runs('cast') === 0, onFail: 'retry' },
            ),
            phase(waitTask, { ticks: 2, inFight: true }, { name: 'work' }),
        ],
    });

describe('a phase that fails under attack below the eat line', () => {
    const start = loadFixture('troll-failed-under-fire');
    // The params of the recorded run: it failed for want of prayer points with the Troll General on the bot.
    const def = definePlan({
        name: 'test-plan',
        until: v => v.runs('work') >= 1,
        phases: [
            phase(
                combatTask,
                {
                    target: 'Troll General',
                    skill: 'Strength',
                    allowMaxed: true,
                    area: { x: 2831, z: 10090, radius: 12, level: 2 },
                    food: ['Swordfish', 'Tuna'],
                    eatBelow: 0.6,
                    prayers: ['Protect from Melee'],
                    flick: 'Protect from Melee',
                    keepPrayersOn: true,
                    maxLevelGap: 30,
                },
                { name: 'fight', when: v => v.runs('fight') === 0, onFail: () => 'continue' },
            ),
            phase(waitTask, { ticks: 2 }, { name: 'work' }),
        ],
    });
    /** The troll hits until tick 60, then is gone. */
    const troll = world(start).series(200, (w, i) => {
        const s = w.player({ lastDamageTick: i }).build();
        if (i < 60) return w.player({ lastDamageTick: i });
        const combat = { inCombat: false, targetIndex: -1, targetType: 'none' as const, lastDamageTick: -1 };
        return world({ ...s, nearbyNpcs: [], player: { ...s.player!, combat: { ...s.player!.combat, ...combat } } });
    });
    // conductor4, 2026-12-21T13-12-19-258Z-combat (plan troll-stronghold): the run ended failed at HP 15/99 next to the
    // Troll General with 17 swordfish; the engine ate one (29/99) and nothing else happened until the next phase.
    test('eats up to the line and disengages before the next phase, and the failure still counts', async () => {
        expect(isAttacked(start)).toBe(true);
        const r = await simulatePlan(def, { timeline: troll, react: walking(heals) });
        expect(ran(r)).toEqual(['fight', ESCAPE_PHASE, 'work']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(r.result.phases).toMatchObject([
            { phase: 'fight', runs: 1, statuses: { failed: 1 } },
            { phase: 'work', runs: 1 },
        ]);
        const p = r.driver.state().player!;
        expect(p.hp).toBeGreaterThanOrEqual(p.maxHp / 2);
    });
    // way-out's cast among the trolls: the walk away from the fight led back to the throwers
    test('a refused cast with `escape` hands the fight to the next phase, without it the plan disengages first', async () => {
        const held = troll.map(s =>
            world({ ...s, inventory: [] })
                .skill('Magic', 50)
                .inv('Law rune', 1, { id: 563 })
                .inv('Air rune', 3, { id: 556 })
                .inv('Water rune', 1, { id: 555 })
                .build(),
        );
        const played = async (escape: boolean) =>
            ran(await simulatePlan(casts(escape), { timeline: held, react: walking(heals) }));
        expect(await played(true)).toEqual(['cast', 'work']);
        expect(await played(false)).toEqual(['cast', ESCAPE_PHASE, 'work']);
    });
});
