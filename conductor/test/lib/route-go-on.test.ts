import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { wait } from '../../core/op';
import { definePlan, phase, type PlanDef, type PlanResult, type PlanView } from '../../lib/plan';
import { waitsFor } from '../../lib/route-needs';
import {
    defineRoute,
    type FailureLedger,
    type Leg,
    type LegFailure,
    type LegSpec,
    PROGRESS_CEILING,
    type PutOffLeg,
    type RouteDeps,
    type RouteResult,
    runRoute,
    STATUS_IN_DOUBT_CODE,
} from '../../lib/route';
import { defineTask } from '../../lib/task';
import { z } from 'zod/v4';
import { checkStops } from '../../lib/stop';
import { world } from '../world';

const work = defineTask({
    name: 'work',
    description: 'does something',
    params: z.object({}),
    steps: [
        {
            name: 'work',
            when: () => true,
            *run() {
                yield* wait('a tick', () => true, 1);
                return { done: 'worked' };
            },
        },
    ],
});
const planOf = (name: string, more: Partial<PlanDef> = {}) => definePlan({ name, phases: [phase(work, {})], ...more });
const level = (skill: string, n: number) => (v: PlanView) => v.level(skill) >= n;
const leg = (name: string, skill: string, more: Partial<Leg> = {}): Leg => ({
    name,
    plan: name,
    until: level(skill, 10),
    ...more,
});

/** agility's 10 is asked for by the quest alone; woodcutting and thieving need nothing of the others. */
const AGILITY = leg('agility', 'Agility');
const WOOD = leg('wood', 'Woodcutting');
const THIEF = leg('thief', 'Thieving');
const TROLL: Leg = { name: 'troll', plan: 'troll', until: v => v.questDone('troll') };

type Try = 'done' | 'fails' | 'capped';
interface Setup {
    /** Each leg's tries in order, the last one repeated; default done. */
    tries?: Record<string, Try[]>;
    over?: Partial<RouteDeps>;
    records?: Record<string, LegFailure>;
    start?: BotWorldState;
    /** Fields a failed run's result carries too. */
    end?: Partial<PlanResult>;
    /** Called as a leg is run. */
    onRun?(leg: string): void;
}

/** One process of the route on a mutable state, with what it ran and put off. */
async function play(legs: Leg[], { tries = {}, over = {}, records = {}, start, end, onRun }: Setup = {}) {
    let state =
        start ??
        world().tick(100).skill('Agility', 1).skill('Woodcutting', 1).skill('Thieving', 1).skill('Mining', 1).build();
    const ran: string[] = [];
    const putOff: PutOffLeg[] = [];
    const ledger: FailureLedger = {
        records: { ...records },
        set: (row, rec) => {
            if (rec) records[row] = rec;
            else delete records[row];
        },
    };
    const runLeg: RouteDeps['runLeg'] = async lr => {
        const name = lr.leg.name;
        const list = tries[name] ?? ['done'];
        const how = list[Math.min(ran.filter(r => r === name).length, list.length - 1)]!;
        ran.push(name);
        onRun?.(name);
        state = { ...state, tick: state.tick + 50 };
        const skill = { agility: 'Agility', wood: 'Woodcutting', thief: 'Thieving', mine: 'Mining' }[name];
        if (how === 'done' && skill) state = { ...world(state).skill(skill, 10).build(), tick: state.tick };
        const cap = lr.stops.find(s => s.kind === 'ticks');
        return {
            task: `plan:${name}`,
            bot: 'tester',
            runId: `${name}-${ran.length}`,
            status: how === 'done' || how === 'capped' ? 'done' : 'failed',
            reason: how === 'capped' && cap?.kind === 'ticks' ? `reached ${cap.ticks} ticks` : `${name} ${how}`,
            params: {},
            durationMs: 1,
            loops: 1,
            stepRuns: {},
            lastStep: null,
            xpGained: {},
            levelsGained: {},
            inventoryDelta: {},
            finalPos: null,
            hp: null,
            inCombat: null,
            screenshots: [],
            logFile: '',
            phases: [],
            recent: [],
            ...(how !== 'done' && end),
        } satisfies PlanResult;
    };
    const result: RouteResult = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        stops: [],
        plan: spec => planOf(spec.plan!),
        readState: () => state,
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        failures: ledger,
        fingerprintOf: () => 'same',
        goOn: { onPutOff: p => void putOff.push(p) },
        ...over,
    });
    return { result, ran, putOff, records };
}

describe('runRoute with goOn', () => {
    test('a failed leg is put off, the legs that need nothing of it play on, and it is tried again after them', async () => {
        const { result, ran, putOff } = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails', 'done'] } });
        expect(ran).toEqual(['agility', 'wood', 'thief', 'agility']);
        expect(result.stop.kind).toBe('complete');
        expect(result.putOff).toBeUndefined();
        expect(putOff).toEqual([{ leg: 'agility', kind: 'failed', reason: 'agility fails', tries: 1 }]);
    });

    test('without the flag the same failure stops the route', async () => {
        const { result, ran } = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { goOn: undefined },
        });
        expect(ran).toEqual(['agility']);
        expect(result.stop).toMatchObject({ kind: 'failed', leg: 'agility' });
    });

    test('a leg that needs what a blocked one gives waits, and the route ends naming both', async () => {
        const { result, ran } = await play([AGILITY, TROLL, WOOD], { tries: { agility: ['fails'] } });
        expect(ran).toEqual(['agility', 'wood', 'agility']);
        expect(result.status).toBe('failed');
        expect(result.stop).toMatchObject({ kind: 'put-off', leg: 'agility' });
        expect(result.stop.reason).toContain('waiting: troll (Agility levels of agility)');
        expect(result.putOff).toMatchObject([{ leg: 'agility', kind: 'repeat-failure', tries: 2 }]);
        expect(result.waiting).toEqual([{ leg: 'troll', for: 'agility', why: 'Agility levels' }]);
    });

    test('nothing is tried twice with no leg done between', async () => {
        const { ran, result } = await play([AGILITY, WOOD], { tries: { agility: ['fails'], wood: ['fails'] } });
        expect(ran).toEqual(['agility', 'wood']);
        expect(result.putOff?.map(p => p.leg)).toEqual(['agility', 'wood']);
    });

    test('a leg that has failed PROGRESS_CEILING times is tried no more, in this process or the next', async () => {
        const rec: LegFailure = {
            leg: 'agility',
            phase: 'plan',
            reason: 'agility fails',
            count: PROGRESS_CEILING - 1,
            planFingerprint: 'same',
            lastRunId: null,
        };
        const first = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails'] }, records: { agility: rec } });
        // refused at the start (twice the same), tried once nothing else is left, and that was the last
        expect(first.ran).toEqual(['wood', 'thief', 'agility']);
        expect(first.putOff[0]).toMatchObject({ kind: 'repeat-failure', tries: 0 });
        const second = await play([AGILITY, WOOD, THIEF], { records: first.records });
        expect(second.ran).toEqual(['wood', 'thief']);
        // a changed plan is a fresh try
        const fixed = await play([AGILITY, WOOD], { records: first.records, over: { fingerprintOf: () => 'new' } });
        expect(fixed.ran).toEqual(['agility', 'wood']);
        expect(fixed.result.stop.kind).toBe('complete');
    });

    test("a leg's own maxTicks puts it off; the route's until and a kill end the route", async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const capped = await play([slow, WOOD], { tries: { agility: ['capped'] } });
        expect(capped.ran).toEqual(['agility', 'wood', 'agility']);
        const until = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { stops: [{ kind: 'ticks', ticks: 50 }] },
        });
        expect(until.ran).toEqual(['agility']);
        expect(until.result.stop.kind).toBe('failed');
        let killed = false;
        const kill = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            over: { killed: () => killed, epilogue: () => void (killed = true) },
        });
        expect(kill.ran).toEqual(['agility']);
    });

    test('a failed leg whose epilogue did not leave the bot safe ends the route', async () => {
        for (const ended of ['timeout', 'poisoned']) {
            const { result, ran } = await play([AGILITY, WOOD], {
                tries: { agility: ['fails'] },
                end: { epilogue: { ended, actions: [] } } as unknown as Partial<PlanResult>,
            });
            expect(ran).toEqual(['agility']);
            expect(result.stop).toMatchObject({ kind: 'failed', leg: 'agility' });
        }
        const died = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end: { epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>,
        });
        expect(died.ran.slice(0, 2)).toEqual(['agility', 'wood']);
    });

    test('a leg is run twice at most, however many legs are done after it', async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const MINE = leg('mine', 'Mining');
        const { ran } = await play([slow, WOOD, THIEF, MINE], { tries: { agility: ['capped'] } });
        expect(ran.filter(r => r === 'agility')).toHaveLength(2);
    });

    test('a leg that died is not tried again, and a second death ends the route', async () => {
        const end = { code: 'died', epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const once = await play([AGILITY, WOOD], { tries: { agility: ['fails'] }, end });
        expect(once.ran).toEqual(['agility', 'wood']);
        const twice = await play([AGILITY, WOOD, THIEF], { tries: { agility: ['fails'], wood: ['fails'] }, end });
        expect(twice.ran).toEqual(['agility', 'wood']);
        expect(twice.result.stop).toMatchObject({ kind: 'put-off', code: 'died-twice' });
    });

    test('after a second death only the legs that need nothing lost are played, in the next process too', async () => {
        const end = { code: 'died', epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const SLAYER = leg('slayer', 'Slayer');
        // no level or quest says whether these fight: their plans do
        const SHOP: Leg = { name: 'shop', plan: 'shop', until: v => v.inv('Pot') > 0 };
        const HUNT: Leg = { name: 'hunt', plan: 'hunt', until: v => v.inv('Bones') > 0 };
        const MINE = leg('mine', 'Mining');
        const book = { count: 0, legs: [] as string[], lost: [] as string[] };
        const deaths = {
            ...book,
            died(name: string) {
                this.count++;
                this.legs.push(name);
                this.lost = ['Rune scimitar', 'Rune pickaxe'];
            },
        };
        const over = {
            plan: (spec: LegSpec) =>
                planOf(spec.plan!, {
                    ...(spec.name === 'mine' && { kit: [{ item: /pickaxe$/i, label: 'a pickaxe' }] }),
                    ...(spec.name === 'hunt' && { phases: [phase({ ...work, name: 'combat' }, {})] }),
                }),
            goOn: { deaths },
        };
        const legs = [AGILITY, WOOD, SLAYER, MINE, THIEF];
        const tries: Record<string, Try[]> = { agility: ['fails'], wood: ['fails'] };
        const first = await play(legs, { tries, end, over });
        expect(first.ran).toEqual(['agility', 'wood', 'thief']);
        expect(first.result.stop).toMatchObject({ kind: 'put-off', code: 'died-twice' });
        expect(first.result.stop.reason).toContain('slayer (may be a fight');
        expect(first.result.stop.reason).toContain('mine (item Rune pickaxe)');
        const next = await play(legs, { over });
        expect(next.ran).toEqual(['thief']);
        expect(next.result.stop).toMatchObject({ kind: 'put-off', leg: 'agility', code: 'died-twice' });
        // the pickaxe is back
        const start = world()
            .skill('Slayer', 1)
            .skill('Mining', 1)
            .skill('Thieving', 10)
            .inv('Rune pickaxe', 1, { id: 1275 });
        const plans = await play([HUNT, SHOP], { over });
        expect(plans.ran[0]).toBe('shop');
        expect(plans.ran).not.toContain('hunt');
        expect(plans.result.stop.reason).toContain('hunt (may be a fight');
        const again = await play([MINE, SLAYER], { over, start: start.build() });
        expect(again.ran).toEqual(['mine']);
    });

    test('a death in a leg that was done all the same, or was stopped by a kill, is told to the book', async () => {
        const end = { code: 'died', epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const told: string[] = [];
        const deaths = { count: 0, legs: [], lost: [], died: (name: string) => void told.push(name) };
        const again = { ...AGILITY, restartsOnDeath: 1 };
        const done = await play([again, WOOD], {
            tries: { agility: ['fails', 'done'] },
            end,
            over: { goOn: { deaths } },
        });
        expect(done.result.stop.kind).toBe('complete');
        expect(told).toEqual(['agility']);
        let killed = false;
        await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end,
            over: { goOn: { deaths }, killed: () => killed, epilogue: () => void (killed = true) },
        });
        expect(told).toEqual(['agility', 'agility']);
    });

    test('a death in the epilogue counts as one', async () => {
        const end = { epilogue: { ended: 'died', actions: [] } } as unknown as Partial<PlanResult>;
        const { ran, result } = await play([AGILITY, WOOD, THIEF], {
            tries: { agility: ['fails'], wood: ['fails'] },
            end,
        });
        expect(ran).toEqual(['agility', 'wood']);
        expect(result.stop.code).toBe('died-twice');
    });

    test('a cap that leaves the bot unfit is not the route reaching its own until, and the death is counted', async () => {
        const slow = { ...AGILITY, maxTicks: 50 };
        const { result } = await play([slow, WOOD], {
            tries: { agility: ['capped'] },
            end: { epilogue: { ended: 'logged out', actions: [] } } as unknown as Partial<PlanResult>,
        });
        expect(result.stop.kind).not.toBe('cap');
    });

    test("a silent client ends the route and leaves the leg's ledger alone", async () => {
        const { result, ran, records } = await play([AGILITY, WOOD], {
            tries: { agility: ['fails'] },
            end: { status: 'stuck', reason: 'client stopped publishing ticks for 30s' },
        });
        expect(ran).toEqual(['agility']);
        expect(result.stop).toMatchObject({ kind: 'stuck', leg: 'agility', code: 'client-gone' });
        expect(records).toEqual({});
    });

    test('three legs failing with none done between end the route, saying so while others could play', async () => {
        const fails: Try[] = ['fails'];
        const MINE = leg('mine', 'Mining');
        const tries = { agility: fails, wood: fails, thief: fails };
        const { ran, result } = await play([AGILITY, WOOD, THIEF, MINE], { tries });
        expect(ran).toEqual(['agility', 'wood', 'thief']);
        expect(result.stop).toMatchObject({ kind: 'put-off', code: 'failed-in-a-row' });
        const nothingLeft = await play([AGILITY, WOOD, THIEF], { tries });
        expect(nothingLeft.result.stop.code).toBeUndefined();
    });

    test('a reload asked for ends the route before the next leg, with what is put off', async () => {
        const seen: string[][] = [];
        const { result, ran } = await play([AGILITY, WOOD, THIEF], {
            tries: { agility: ['fails'] },
            over: {
                goOn: {
                    reload: specs => {
                        seen.push(specs.map(s => s.name));
                        return seen.length === 3 ? 'agility.ts has changed' : null;
                    },
                },
            },
        });
        expect(ran).toEqual(['agility', 'wood']);
        expect(seen).toEqual([[], ['agility'], ['agility']]);
        expect(result.stop).toMatchObject({ kind: 'reload', reason: 'agility.ts has changed' });
        expect(result.status).toBe('stopped');
        expect(result.putOff).toMatchObject([{ leg: 'agility' }]);
    });

    test('a leg already met and a placeholder hold nothing up', async () => {
        const start = world().tick(1).skill('Agility', 10).skill('Woodcutting', 1).skill('Mining', 1).build();
        const { ran, result } = await play([leg('mine', 'Mining'), AGILITY, { ...THIEF, skip: 'not built' }, WOOD], {
            tries: { mine: ['fails'] },
            start,
        });
        expect(ran).toEqual(['mine', 'wood', 'mine']);
        expect(result.waiting).toBeUndefined();
    });
});

const quest = (id: string): Leg => ({ name: id.replace('_', '-'), plan: id, until: v => v.questDone(id) });

/** A status lost once `after` answers have come. */
const lostAfter = (after: number) => {
    let asked = 0;
    const waits: (number | undefined)[] = [];
    const ironman = {
        ask: () => void asked++,
        lost: async (waitMs?: number) => {
            waits.push(waitMs);
            return asked > after ? 'the account is no Iron Man any more: ground_pickup' : null;
        },
        atRisk: () => null as string | null,
        legStarts: () => {},
        unanswered: () => false,
        notLive: async () => null as string | null,
    };
    return { ironman, asked: () => asked, waits };
};

describe("runRoute and the account's Iron Man status", () => {
    test('lost at the start: no leg is run', async () => {
        const { result, ran } = await play([WOOD, THIEF], { over: { ironman: lostAfter(0).ironman } });
        expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-lost', code: 'ironman-lost' } });
        expect(ran).toEqual([]);
    });

    test('lost in a leg: the next is not started, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { result, ran, putOff } = await play([WOOD, THIEF, AGILITY], {
                over: { ironman: lostAfter(1).ironman, goOn },
            });
            expect(result.stop).toMatchObject({ kind: 'ironman-lost', leg: 'thief' });
            expect(result.stop.reason).toContain('ground_pickup');
            expect(ran).toEqual(['wood']);
            expect(putOff).toEqual([]);
        }
    });

    test('lost in the last leg: the route is not complete', async () => {
        const { result } = await play([WOOD], { over: { ironman: lostAfter(1).ironman } });
        expect(result.stop.kind).toBe('ironman-lost');
    });

    test('a purchase in a leg could cost it: a stop of its own, for good, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { ironman } = lostAfter(Infinity);
            let legs = 0;
            const { result, ran, putOff } = await play([WOOD, THIEF], {
                over: { ironman: { ...ironman, atRisk: () => (legs++ ? 'not one Law rune bought' : null) }, goOn },
            });
            expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-at-risk', leg: 'thief' } });
            expect(ran).toEqual(['wood', 'thief']);
            expect(putOff).toEqual([]);
        }
    });

    test('a server that did not say what was saved: the leg is put off and tried again, and never refused for it', async () => {
        /** Silent through the first `times` tries at thieving. */
        const silentFor = (times: number) => {
            let tries = 0;
            let on = false;
            const ironman = {
                ...lostAfter(Infinity).ironman,
                legStarts: () => void (on = false),
                unanswered: () => on,
            };
            return { ironman, runs: () => (on = tries++ < times) };
        };
        const silent = async (times: number, more: Setup = {}, legs = [WOOD, THIEF, AGILITY]) => {
            const w = silentFor(times);
            const tries = { thief: [...Array.from({ length: times }, () => 'fails' as const), 'done' as const] };
            const state = { runs: 0 };
            const source = (spec: LegSpec) => {
                if (spec.name === 'thief') state.runs++;
                return '';
            };
            return play(legs, {
                tries,
                ...more,
                onRun: name => name === 'thief' && w.runs(),
                over: { ironman: w.ironman, fingerprintOf: source },
            });
        };
        const once = await silent(1);
        expect(once.ran).toEqual(['wood', 'thief', 'agility', 'thief']);
        expect(once.result.stop.kind).toBe('complete');
        // silent on: the rest is played, and the end says why
        const on = await silent(9);
        expect(on.ran).toEqual(['wood', 'thief', 'agility', 'thief']);
        expect(on.result.stop).toMatchObject({ kind: 'put-off', leg: 'thief', code: STATUS_IN_DOUBT_CODE });
        expect(on.records).toEqual({});
        // nor is it a repeat after many starts, and once the server is back the leg is played
        for (let i = 0; i < 6; i++) await silent(9, { records: on.records }, [THIEF]);
        expect(on.records).toEqual({});
        expect((await silent(0, { records: on.records }, [THIEF])).result.stop.kind).toBe('complete');
        // three such legs in a row say nothing of the bot
        const all = await play([WOOD, THIEF, AGILITY, leg('mine', 'Mining')], {
            tries: { wood: ['fails'], thief: ['fails'], agility: ['fails'] },
            over: { ironman: { ...lostAfter(Infinity).ironman, unanswered: () => true } },
        });
        expect(all.ran).toContain('mine');
    });

    test('a server that never answers from the live world: nothing is run', async () => {
        const ironman = { ...lostAfter(Infinity).ironman, notLive: async () => 'from its database only' };
        const { result, ran } = await play([WOOD], { over: { ironman } });
        expect(result).toMatchObject({ status: 'failed', stop: { kind: 'ironman-not-live' } });
        expect(ran).toEqual([]);
    });

    test('kept: asked for once at the start and once a leg, and the route completes', async () => {
        const kept = lostAfter(Infinity);
        const { result } = await play([WOOD, THIEF], { over: { ironman: kept.ironman } });
        expect(result.stop.kind).toBe('complete');
        expect(kept.asked()).toBe(3);
    });
});

describe("runRoute and the server's XP rate", () => {
    const WRONG = 'the server pays Woodcutting XP at about 10x';

    test('found wrong in a leg: the route ends there for good, the leg done or not, with --go-on as without', async () => {
        for (const goOn of [undefined, {}]) {
            const { result, ran, putOff } = await play([WOOD, THIEF], {
                over: { xpRate: { wrong: () => WRONG }, goOn },
            });
            expect(result).toMatchObject({ status: 'failed', stop: { kind: 'xp-rate', leg: 'wood', reason: WRONG } });
            expect(ran).toEqual(['wood']);
            expect(putOff).toEqual([]);
        }
    });

    test('a leg is given it as a stop, asked as it runs', () => {
        let why: string | null = null;
        const stops = [{ kind: 'halt' as const, why: () => why }];
        const s = world().build();
        expect(checkStops(stops, s, {}, 0, 0)).toBeNull();
        why = WRONG;
        expect(checkStops(stops, s, {}, 0, 0)).toBe(WRONG);
        // as a recording has it
        expect(checkStops([{ kind: 'halt' }], s, {}, 0, 0)).toBeNull();
    });

    test('right or not known yet: the route completes', async () => {
        const { result } = await play([WOOD, THIEF], { over: { xpRate: { wrong: () => null } } });
        expect(result.stop.kind).toBe('complete');
    });
});

describe('waitsFor', () => {
    const plans: Record<string, Partial<PlanDef>> = {};
    const text: Record<string, string> = {};
    const from = {
        plan: (s: { name: string }) => planOf(s.name, plans[s.name]),
        source: (s: { name: string }) => text[s.name],
    };
    const why = (later: Leg, blocked: Leg) => waitsFor(later, blocked, from);

    test('quests: what one asks for, by the table and not by what its plan says', () => {
        expect(why(quest('grail'), quest('arthur'))).toBe('quest arthur');
        expect(why(quest('elemental_workshop'), quest('squire'))).toBe('Smithing levels');
        expect(why(quest('waterfall'), quest('druid'))).toBeNull();
        expect(why(quest('waterfall'), quest('dragon'))).toBe('what dragon gives is not known');
        expect(why(quest('dragon'), quest('druid'))).toBe('what quest dragon asks for is not known');
    });

    test('combat levels hold up all but the legs that train a skill in peace', () => {
        const melee = leg('melee', 'Attack');
        expect(why(WOOD, melee)).toBeNull();
        expect(why(leg('slayer', 'Slayer'), melee)).toBe('Attack levels');
        expect(why({ name: 'kit', plan: 'kit', until: v => v.inv('Rope') > 0 }, melee)).toBe('Attack levels');
    });

    test('what training leaves behind counts: the food of the fishing, the ore of the mining', () => {
        const fish = leg('fish', 'Fishing');
        expect(why(quest('waterfall'), fish)).toBe('food');
        expect(why(WOOD, fish)).toBeNull();
        plans['smith'] = { bankNeeds: [{ item: 'Iron ore', count: 5 }] };
        expect(why(leg('smith', 'Smithing'), leg('mine', 'Mining'))).toBe('item / ore$/i');
    });

    test('a name in the plan counts wherever it stands, but not in a comment', () => {
        const rope: Leg = { name: 'rope', plan: 'rope', until: v => v.bank('Rope')! > 0 };
        text['wood'] = "const kit = ['Rope'];";
        expect(why(WOOD, rope)).toBe('item Rope');
        text['wood'] = '// no Rope needed';
        expect(why(WOOD, rope)).toBeNull();
        text['wood'] = "trains('Agility')";
        expect(why(WOOD, AGILITY)).toBe('Agility levels');
        delete text['wood'];
    });

    test('two legs on one stock keep their order, and a leg that alchs leaves coins', () => {
        for (const name of ['a', 'b']) plans[name] = { phases: [phase({ ...work, name: 'shop' }, {})] };
        const buys = (name: string, skill: string): Leg => ({ ...leg(name, skill) });
        expect(why(buys('a', 'Thieving'), buys('b', 'Fletching'))).toBe('Coins to spend');
        plans['c'] = plans['d'] = { needs: [{ item: 'Law rune', count: 1 }] };
        const casts = (name: string, skill: string): Leg => leg(name, skill);
        expect(why(casts('c', 'Thieving'), casts('d', 'Woodcutting'))).toBe('Law rune to spend');
        expect(why(buys('a', 'Thieving'), leg('magic-smithing-99', 'Fletching'))).toBe('Coins to spend');
    });

    test("a prep's needs are its leg's, and a leg that says nothing of what it gives holds all up", () => {
        plans['prep'] = { requires: { agile: level('Agility', 5) } };
        expect(why({ ...WOOD, prep: [{ name: 'prep', plan: 'prep', until: () => false }] }, AGILITY)).toBe(
            'Agility levels',
        );
        expect(why(WOOD, { name: 'walk', plan: 'walk', until: v => v.x > 3 })).toBe('what walk gives is not known');
    });
});
