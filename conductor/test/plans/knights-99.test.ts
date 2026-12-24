// knights-99 eats what it steals beside the knights: when it goes there, and that a loaf left over does not keep it
// standing hurt.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import plan from '../../plans/knights-99';
import { consume } from '../react';
import { simulatePlan } from '../simulate';
import { type World, world } from '../world';

const view = (w: World, last: string | null = null, stashed = 1) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map([['stash', { runs: stashed }]]) as never,
        last: (last === null ? null : { phase: last, status: 'done', reason: '' }) as never,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
const pick = (w: World, last: string | null = null) => plan.phases.find(p => !p.when || p.when(view(w, last)))?.name;
const market = world()
    .player({ at: { x: 2659, z: 3308 } })
    .skill('Thieving', 70)
    .inv('Coins', 1000, { id: 995 });
const cakes = (w: World, n: number) => w.inv('Cake', n, { id: 1891 });
const paramsOf = (name: string) => plan.phases.find(p => p.name === name)!.params;
/** The first phase of a new process, hurt. */
const restarted = (w: World) =>
    plan.phases.find(p => !p.when || p.when(view(w.player({ hp: 12, maxHp: 31 }), null, 0)))?.name;
/** Beside the knights with one loaf left. */
const hurt = (hp: number) => view(market.inv('Bread', 1, { id: 2309 }).player({ hp, maxHp: 31 }));

/** A guard sees the first try, of which nothing comes, and hits every 5 ticks from tick 3 to `until`; no theft is taken for 10 ticks after a hit. */
const seen = async (until: number, start: World) => {
    const hits = Array.from({ length: 40 }, (_, i) => 3 + 5 * i).filter(t => t <= until);
    const lastHit = (t: number) => hits.findLast(h => h <= t) ?? -1;
    const timeline = Array.from({ length: 400 }, (_, t) => {
        const w = t > 0 && t <= until ? start.npcBeside('Guard', { attacking: true, combatLevel: 21 }) : start;
        const last = lastHit(t);
        const hp = Math.max(20, 31 - hits.filter(h => h <= t).length);
        return { ...w.player({ hp, inCombat: last >= 0 && t - last < 32, lastDamageTick: last }).build(), tick: t };
    });
    let tries = 0;
    const refused: number[] = [];
    const stolen: number[] = [];
    const react = (a: BotAction, s: BotWorldState) => {
        if (a.type !== 'interactLoc') return consume(a, s);
        const at = s.tick;
        if (tries++ === 0) return undefined;
        const last = lastHit(at);
        if (last >= 0 && last + 10 > at) {
            refused.push(at);
            const text = "You can't steal from the market stall during combat!";
            return (n: BotWorldState) =>
                n.tick > at && !n.gameMessages.some(m => m.tick === at + 1)
                    ? {
                          ...n,
                          gameMessages: [
                              ...n.gameMessages,
                              { type: 0, text, sender: '', tick: at + 1, fromSelf: false },
                          ],
                      }
                    : { ...n };
        }
        stolen.push(at);
        const count = stolen.length;
        return (n: BotWorldState) => {
            const got = world({ ...n, inventory: n.inventory.filter(i => i.name !== 'Bread') });
            const more = got.inv('Bread', count, { id: 2309 }).build();
            return n.tick < at + 9 ? { ...more, nearbyLocs: [] } : more;
        };
    };
    const phases = plan.phases.filter(p => p.name !== 'stash');
    const r = await simulatePlan(
        { ...plan, phases },
        { timeline, react, bank: new Map(), stops: [{ kind: 'ticks', ticks: 250 }] },
    );
    return { r, refused, stolen };
};

describe('knights-99', () => {
    test('goes to the stall with one loaf or none left', () => {
        expect(pick(market)).toBe('to-stall');
        expect(pick(market.inv('Bread', 1, { id: 2309 }))).toBe('to-stall');
        expect(pick(market.inv('Bread', 2, { id: 2309 }))).toBe('knights');
    });

    // Public server, 2026-12-23: he calls the guards on whoever stole in the last 1,500 ticks; 19 Hitpoints became 6
    test('never opens the shop of the Baker it steals from', () => {
        expect(plan.phases.map(p => p.task.name)).not.toContain('shop');
    });

    test('leaves the knights hurt with a loaf left, and not while unhurt', () => {
        const knights = plan.phases.find(p => p.name === 'knights')!;
        expect(knights.until!(hurt(16))).toBe(true);
        expect(knights.until!(hurt(31))).toBe(false);
    });

    test('runs the knights again after an eat that a stun discarded failed the run', () => {
        expect(plan.phases.find(p => p.name === 'knights')).toMatchObject({ onFail: 'retry', maxFails: 5 });
    });

    describe('at the stall', () => {
        const atStall = market.player({ at: { x: 2669, z: 3310 } });
        const full = atStall.loc("Baker's stall", 2667, 3310, { options: ['Steal from'] });

        test('steals until it has a trip of food, from either tile, an empty stall no reason to leave', () => {
            expect(pick(full)).toBe('steal');
            expect(pick(cakes(full, 11))).toBe('steal');
            expect(pick(cakes(full, 12))).toBe('knights');
            expect(pick(cakes(atStall, 5))).toBe('steal');
            expect(pick(cakes(atStall.player({ at: { x: 2668, z: 3312 } }), 5))).toBe('steal');
        });

        test('below half its Hitpoints with nothing to eat goes straight to the stall and does not stand there', () => {
            const hungry = { hp: 15, maxHp: 31 };
            expect(pick(market.player(hungry))).toBe('to-stall');
            expect(pick(atStall.player(hungry))).toBe('steal');
            expect(paramsOf('to-stall')).toMatchObject({ flee: true });
            const escape = (w: World) => (paramsOf('steal') as (v: PlanView) => { escape: boolean })(view(w)).escape;
            expect([escape(atStall.player(hungry)), escape(full)]).toEqual([true, false]);
        });

        // c6fresh3, 2026-12-23: 26 clicks with the Baker looking on, 6 ticks each
        test('a theft the Baker sees is tried again after 4 ticks', async () => {
            const clicks: number[] = [];
            await simulatePlan(
                { ...plan, phases: plan.phases.filter(p => p.name !== 'stash') },
                {
                    timeline: Array.from({ length: 40 }, (_, t) => ({ ...cakes(full, 3).build(), tick: t })),
                    react: (a, s) => (a.type === 'interactLoc' ? void clicks.push(s.tick) : consume(a, s)),
                    bank: new Map(),
                    stops: [{ kind: 'ticks', ticks: 20 }],
                },
            );
            expect(clicks[1]! - clicks[0]!).toBeLessThanOrEqual(6);
            expect(clicks.length).toBeGreaterThan(2);
        });

        test('started again hurt with nothing to eat, it steals before it goes to the bank', () => {
            expect(restarted(market)).toBe('to-stall');
            expect(restarted(full)).toBe('steal');
            expect(restarted(cakes(market, 3))).toBe('stash');
        });

        test('a knight followed to that tile leaves it there to steal', () => {
            expect(pick(full, 'knights')).toBe('steal');
        });

        test('steals nothing at low Hitpoints with nothing to eat', () => {
            expect(pick(full.player({ hp: 9, maxHp: 31 }))).toBe('rest');
            expect(pick(cakes(full.player({ hp: 9, maxHp: 31 }), 1))).toBe('steal');
        });

        const guarded = full.npcBeside('Guard', { attacking: true }).player({ inCombat: true });

        test('under attack it holds the theft back and leaves the fight, unless it is starving', () => {
            expect(pick(cakes(guarded, 3))).toBe('refill');
            expect(plan.phases.find(p => p.name === 'refill')!.until!(view(guarded))).toBe(false);
            expect(pick(guarded.player({ hp: 15, maxHp: 31 }))).toBe('steal');
        });

        test("another player's guard holds nothing back", () => {
            expect(pick(cakes(guarded.otherPlayer('Rival', 1), 3))).toBe('steal');
        });
    });

    const stall = market
        .player({ at: { x: 2669, z: 3310 }, hp: 31, maxHp: 31 })
        .loc("Baker's stall", 2667, 3310, { options: ['Steal from'] });

    test.each([12, 30, 60, 140])(
        'a guard who hits until tick %i: no run of refused thefts, and it steals after',
        async until => {
            const { r, refused, stolen } = await seen(until, cakes(stall, 3));
            expect(r.result.reason).toStartWith('reached 250 ticks');
            expect(refused).toEqual([]);
            expect(stolen.length).toBeGreaterThan(5);
            expect(stolen[0]!).toBeLessThan(until + 15);
            expect(r.runs.slice(0, 3).map(x => x.phase)).toEqual(['steal', 'escape-attack', 'steal']);
        },
    );

    test.each([60, 95, 160])(
        'an attack that begins during the wait for the stall and lasts to tick %i',
        async until => {
            const empty = cakes(market.player({ at: { x: 2669, z: 3310 } }), 3);
            const timeline = Array.from({ length: 500 }, (_, t) => {
                const on = t >= 4 && t <= until;
                const hits = Math.max(0, Math.floor((Math.min(t, until) - 3) / 5) + 1);
                const last = hits > 0 ? 5 * hits - 2 : -1;
                const w = t >= 8 ? empty.loc("Baker's stall", 2667, 3310, { options: ['Steal from'] }) : empty;
                const s = (on ? w.npcBeside('Guard', { attacking: true, combatLevel: 21 }) : w)
                    .player({ hp: Math.max(20, 31 - hits), maxHp: 31 })
                    .player({ inCombat: last >= 0 && t - last < 32, lastDamageTick: last })
                    .build();
                return { ...s, tick: t };
            });
            const clicks: number[] = [];
            const r = await simulatePlan(
                { ...plan, phases: plan.phases.filter(p => p.name !== 'stash') },
                {
                    timeline,
                    react: (a, s) => (a.type === 'interactLoc' ? void clicks.push(s.tick) : consume(a, s)),
                    bank: new Map(),
                    stops: [{ kind: 'ticks', ticks: 250 }],
                },
            );
            expect(r.result.reason).toStartWith('reached 250 ticks');
            expect(r.runs[0]!.phase).toBe('steal');
            // not a click before the attack is over, then the stall again
            expect(clicks[0]!).toBeGreaterThan(until);
        },
    );
});

// The record bot on the public server, 2026-12-24T21:15:49Z: three thefts another thief won ended the plan `plan-idle`. The states are
// of the same fault at our own stall: from the click to the stall full again, 9 ticks, with the loot gone to a thief in step.
describe('a theft another thief was first at', () => {
    const states = ['lost-theft', 'lost-theft-after'].flatMap(name => {
        const dec = new StateDecoder();
        const file = join(import.meta.dir, `../fixtures/${name}.ticks.ndjson.gz`);
        return readRecording(file).records.flatMap(r =>
            r.k === 'p' ? [world(dec.decode(r.d, r.x)).skill('Thieving', 60).build()] : [],
        );
    });
    const first = states[0]!;

    test('is tried again, as long as the other stays', async () => {
        let clicks = 0;
        const { result } = await simulatePlan(
            { ...plan, phases: plan.phases.filter(p => p.name !== 'stash') },
            {
                timeline: [first],
                react: (a, clicked) => {
                    if (a.type !== 'interactLoc') return undefined;
                    clicks++;
                    return s => ({
                        ...states.findLast(r => r.tick - first.tick <= s.tick - clicked.tick)!,
                        tick: s.tick,
                    });
                },
                stops: [{ kind: 'ticks', ticks: 400 }],
            },
        );
        // the 400 ticks end it, not a rail
        expect([result.status, result.code]).toEqual(['done', undefined]);
        expect(clicks).toBeGreaterThan(30);
    });
});
