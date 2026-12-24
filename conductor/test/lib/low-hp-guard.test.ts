// The low-HP guard against the server's eat delay, on worlds built from recorded ticks: HP as the hits alone leave it,
// the attackers in reach, and a server that eats as consume.rs2 does.
import { describe, expect, test } from 'bun:test';
import type { ActionResult, BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { type Op, send, ticks } from '../../core/op';
import type { Step } from '../../lib/task';
import { runTask } from '../engine/harness';
import { type React, takeOne } from '../react';
import { world } from '../world';

const EAT = [{ text: 'Eat', opIndex: 1 }];
const FOOD_IDS = { Tuna: 361, Swordfish: 373, Cabbage: 1965 };

interface Row {
    /** HP had nothing been eaten. */
    hp: number;
    attackers: number;
}

/** The recorded rows, one a tick; the last goes on. */
const states = (
    rows: Row[],
    maxHp: number,
    food: keyof typeof FOOD_IDS,
    count: number,
    ticksLong = 60,
): BotWorldState[] => {
    const base = world().player({ maxHp, hp: maxHp }).inv(food, count, { id: FOOD_IDS[food], options: EAT });
    return base.series(ticksLong, (w, i) => {
        const row = rows[Math.min(i, rows.length - 1)]!;
        w = w.player({ hp: row.hp, inCombat: row.attackers > 0 || i > 0, lastDamageTick: i > 0 ? i : -1 });
        for (let n = 0; n < row.attackers; n++) w = w.npcBeside('Troll', { attacking: true, index: 10 + n });
        return w;
    });
};

/**
 * consume.rs2: an eat sent on tick T is run on T + 1, dropped with no answer while `%eat_delay >= map_clock`, and sets
 * `%eat_delay` to `map_clock` + 2. The message shows at once; `lag` ticks later the food is gone and the HP up. Until
 * then the client refuses the emptied slot.
 */
function server(timeline: BotWorldState[], heal: number, lag = 0) {
    let delay = -1;
    const taken: number[] = [];
    const dropped: number[] = [];
    let last: { slot: number; from: number } | null = null;
    const react: React = (a, s) => {
        if (a.type !== 'useInventoryItem') return undefined;
        const clock = s.tick + 1;
        if (delay >= clock) {
            dropped.push(s.tick);
            return undefined;
        }
        delay = clock + 2;
        taken.push(s.tick);
        const item = s.inventory.find(i => i.slot === a.slot)!;
        last = { slot: a.slot, from: clock };
        const eatIt = takeOne(item.id, item.slot);
        const said = {
            type: 0,
            text: `You eat the ${item.name.toLowerCase()}.`,
            sender: '',
            tick: clock,
            fromSelf: false,
        };
        return st => {
            const next = { ...st, gameMessages: [...st.gameMessages, said] };
            if (st.tick < clock + lag) return next;
            const p = next.player!;
            return eatIt({ ...next, player: { ...p, hp: Math.min(p.maxHp, p.hp + heal) } });
        };
    };
    const respond = (a: BotAction): ActionResult | undefined =>
        a.type === 'useInventoryItem' && last?.slot === a.slot && driver.state().tick >= last.from
            ? { success: false, message: 'Failed to use inventory item', reason: 'client_rejected' }
            : undefined;
    const driver = new TimelineDriver(timeline, { react, respond });
    return { driver, taken, dropped };
}

const idle: Step = {
    name: 'idle',
    when: () => true,
    *run(ctx): Op<{ done: string } | undefined> {
        yield* ticks(1);
        return ctx.state().tick >= 20 ? { done: 'went on' } : undefined;
    },
};

describe('the low-HP guard and the eat delay', () => {
    test('Troll Stronghold, c5quest3 2026-12-22 tick 4628: an eat of the task just before the guard', async () => {
        // 53 -> 20 of 88 on the tick the task ate; the next hit took 12 more five ticks later. The guard used to send
        // twice inside the delay and fail at 18 with 10 Tuna held.
        const rows = [53, 20, 20, 20, 20, 8, 8, 8, 8, 8, 8, 8, 8].map((hp, i) => ({ hp, attackers: i ? 1 : 0 }));
        const { driver, taken, dropped } = server(states(rows, 88, 'Tuna', 11), 10, 1);
        let first = true;
        const topUp: Step = {
            name: 'top-up',
            when: () => first,
            *run(ctx) {
                first = false;
                yield* send({
                    type: 'useInventoryItem',
                    slot: ctx.state().inventory[0]!.slot,
                    optionIndex: 1,
                    reason: 'Eat Tuna',
                });
                yield* ticks(10);
            },
        };
        const r = await runTask([topUp, idle], [], { driver });
        expect(dropped).toEqual([]);
        // Eaten on tick 1, so the first send the server takes is on tick 3; then every 3 ticks.
        expect(taken.slice(0, 4)).toEqual([0, 3, 6, 9]);
        expect(r.result.status).toBe('done');
    });

    test('a pack with nothing but a quest cabbage is one without food: none is eaten', async () => {
        const rows = [85, 30].map((hp, i) => ({ hp, attackers: i }));
        const of = (food: 'Tuna' | 'Cabbage') => server(states(rows, 85, food, 2), 10);
        const [fed, unfed] = [of('Tuna'), of('Cabbage')];
        await runTask([idle], [], { driver: fed.driver });
        const r = await runTask([idle], [], { driver: unfed.driver });
        expect(fed.taken.length).toBeGreaterThan(0);
        expect(unfed.taken).toEqual([]);
        expect(r.result.status).toBe('failed');
    });

    test('ghasts, c6fresh1 2026-12-22 tick 2681: the attackers leave after the first eat', async () => {
        const rows = [0, 2, 3, 3, 0].map((attackers, i) => ({ hp: i ? 41 : 74, attackers }));
        const { driver, taken, dropped } = server(states(rows, 74, 'Swordfish', 3), 14);
        const r = await runTask([idle], [], { driver });
        expect(dropped).toEqual([]);
        // 55 of 74 is under the line for three, over it for none: no second eat, and no failure.
        expect(taken).toHaveLength(1);
        expect(r.result.reason).toStartWith('idle: went on');
    });

    test('Trollheim, questw2 2026-10-31 tick 587: the second eat goes out at the first tick it is taken', async () => {
        const rows = [85, 41, 41, 41, 41, 35, 32, 26, 26].map((hp, i) => ({
            hp,
            attackers: [0, 2, 2, 2, 2, 2, 1, 1, 1][i]!,
        }));
        const { driver, taken, dropped } = server(states(rows, 85, 'Swordfish', 3), 14);
        const r = await runTask([idle], [], { driver });
        expect(dropped).toEqual([]);
        expect(taken.slice(0, 2)).toEqual([1, 4]);
        expect(r.result.reason).toStartWith('idle: went on');
    });

    test('dragon passage, c6fresh1 2026-12-23 tick 73037: the walk goes on between two bites', async () => {
        const rows = [99, 53, 53, 53, 53, 53].map((hp, i) => ({ hp, attackers: i ? 3 : 0 }));
        const { driver, taken, dropped } = server(states(rows, 99, 'Swordfish', 7), 9);
        const walked: number[] = [];
        const walk: Step = {
            name: 'walk',
            when: () => true,
            *run(ctx) {
                walked.push(ctx.state().tick);
                yield* ticks(1);
                return ctx.state().tick >= 12 ? { done: 'arrived' } : undefined;
            },
        };
        const r = await runTask([walk], [], { driver });
        expect(r.result.reason).toStartWith('walk: arrived');
        expect(dropped).toEqual([]);
        expect(taken.slice(0, 2)).toEqual([1, 4]);
        expect(walked.filter(t => t > 1 && t < 4)).toEqual([2, 3]);
    });

    test('bites that gain nothing under fire still end the run as a losing fight: the wait ends no episode', async () => {
        const rows = [85, ...Array<number>(40).fill(30)].map((hp, i) => ({ hp, attackers: i ? 1 : 0 }));
        const { driver, taken } = server(states(rows, 85, 'Swordfish', 20), 0);
        const endless: Step = {
            name: 'go',
            when: () => true,
            *run(ctx) {
                yield* ticks(1);
                return ctx.state().tick >= 40 ? { done: 'went on' } : undefined;
            },
        };
        const r = await runTask([endless], [], { driver });
        expect(r.result.code).toBe('losing-fight');
        expect(taken.length).toBeLessThan(8);
    });

    test('an eat still wanted when its answer never comes is sent four times, then fails', async () => {
        const sent: number[] = [];
        const r = await runTask(
            [idle],
            states(
                [
                    { hp: 85, attackers: 0 },
                    { hp: 30, attackers: 1 },
                ],
                85,
                'Swordfish',
                3,
            ),
            {
                react: (a, s) => {
                    if (a.type === 'useInventoryItem') sent.push(s.tick);
                    return undefined;
                },
            },
        );
        expect(r.result.reason).toContain('could not eat Swordfish');
        // The fifth is the engine's own on the way out of a failed run (eatBeforeLeaving).
        expect(sent).toEqual([1, 4, 7, 10, 13]);
    });

    test('an unanswered eat no longer needed ends the guard, not the run', async () => {
        const rows = [85, 50, 50, 50].map((hp, i) => ({ hp, attackers: i === 1 || i === 2 ? 2 : i ? 1 : 0 }));
        const r = await runTask([idle], states(rows, 85, 'Swordfish', 3), { react: () => undefined });
        expect(r.result.reason).toStartWith('idle: went on');
    });

    test('fire that starts while an unanswered eat is waited for cuts the wait, and the eat is sent again', async () => {
        const sent: number[] = [];
        const rows = [85, 30, 30, 30, 30, 30].map((hp, i) => ({ hp, attackers: i >= 5 ? 1 : 0 }));
        // Calm until tick 5, when the attacker comes; the server takes no eat before tick 8.
        const calm = states(rows, 85, 'Swordfish', 3).map((s, i) =>
            i < 5 ? world(s).player({ inCombat: false, lastDamageTick: -1 }).build() : s,
        );
        const r = await runTask([idle], calm, {
            react: (a, s) => {
                if (a.type !== 'useInventoryItem') return undefined;
                sent.push(s.tick);
                if (s.tick < 8) return undefined;
                const item = s.inventory.find(i => i.slot === a.slot)!;
                const eatIt = takeOne(item.id, item.slot);
                return st => eatIt(world(st).player({ hp: 60 }).build());
            },
        });
        expect(sent).toEqual([1, 5, 8]);
        expect(r.result.reason).toStartWith('idle: went on');
    });
});
