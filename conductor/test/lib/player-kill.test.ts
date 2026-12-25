// A player's kill is counted apart from the deaths that bar a leg and end a route (lib/deaths.ts): the leg waits out the
// mark it leaves, and after three no leg goes to the Wilderness until somebody has looked.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { deathsWaitLine, PLAYER_KILL } from '../../lib/barred';
import { killLine, type RouteJob, wakeHost } from '../../lib/live-run/route';
import { restBeside, wakeStep } from '../../lib/plan/wake';
import { wakeMemory } from '../../lib/plan/wake-memory';
import type { TaskResult } from '../../lib/task';
import {
    type Death,
    deathBook,
    dropDeaths,
    killsLookedPath,
    killsLookedSince,
    killsOnFile,
    markLooked,
} from '../../lib/deaths';
import { definePlan, phase, type PlanResult } from '../../lib/plan';
import { freshAlarm, look } from '../../lib/run-alarm';
import { defineRoute, type Leg, type LegSpec } from '../../lib/route';
import { loadRoute, loadRoutePlans } from '../../lib/run-cli';
import { type LegRun, runRoute } from '../../lib/route-run';
import { goesWild, legGoesWild } from '../../lib/wild-leg';
import { routeView } from '../../lib/route-view';
import agility99 from '../../plans/agility-99';
import boneYard from '../../plans/bone-yard-prayer';
import junglePotion from '../../plans/jungle-potion';
import knights99 from '../../plans/knights-99';
import travelTask from '../../tasks/travel';
import waitTask from '../../tasks/wait';
import { SKILLS } from '../leg-walk';
import { type World, world } from '../world';

const dir = mkdtempSync(join(tmpdir(), 'kills-'));
const path = join(dir, 'deaths.json');
afterAll(() => rmSync(dir, { recursive: true }));
beforeEach(() => {
    dropDeaths(path);
    rmSync(killsLookedPath(path), { force: true });
});

const WILD_AT = { x: 3100, z: 3600 };
const RESPAWN = { x: 3221, z: 3218 };
const OUT = world()
    .skill('Agility', 1)
    .skill('Woodcutting', 1)
    .skill('Thieving', 1)
    .inv('Knife', 1, { id: 946 })
    .inv('Logs', 1, { id: 1511 });

/** A book on a bot whose states are handed in one by one. */
function follow(code = 'c1', onDeath?: (d: Death) => void, warn = (m: string): void => void expect(m).toBe('')) {
    let tick = 100;
    let respawns = 0;
    let state = OUT.tick(tick)
        .player({ at: { x: 3000, z: 3000 }, hp: 99, maxHp: 99 })
        .build();
    let listen: ((s: BotWorldState) => void) | undefined;
    const said: Death[] = [];
    const sdk = {
        getState: () => state,
        onStateUpdate: (l: (s: BotWorldState) => void) => {
            listen = l;
            return () => {};
        },
    };
    const book = deathBook(sdk, { path, code, warn, onDeath: onDeath ?? (d => void said.push(d)) });
    const show = (w: World) => {
        state = w.tick(tick).build();
        state.player!.respawnCount = respawns;
        listen?.(state);
        return state;
    };
    const live = (ticks: number, hp = 99) => {
        for (let i = 0; i < ticks; i += 10) {
            tick += Math.min(10, ticks - i);
            show(OUT.player({ at: { x: 3000, z: 3000 }, hp, maxHp: 99 }));
        }
    };
    /** The bot is hit where it stands and wakes in Lumbridge, `by` a player or an NPC. */
    const die = (by: 'player' | 'npc') => {
        const hit: CombatEvent = {
            tick,
            type: 'damage_taken',
            damage: 30,
            sourceType: by === 'player' ? 'other_player' : 'npc',
            sourceIndex: 4,
            targetType: 'player',
            targetIndex: 0,
        };
        tick++;
        const fight = OUT.player({ at: WILD_AT, hp: 9, maxHp: 99 }).otherPlayer('Some Name', 4).tick(tick).build();
        fight.combatEvents = [hit];
        show(world(fight));
        tick++;
        respawns++;
        // what a player leaves is 1 Hitpoint; so does anything inside the mark
        const hp = by === 'player' || book.kills > 0 ? 1 : 99;
        show(world().player({ at: RESPAWN, hp, maxHp: 99 }).inv('Knife', 1, { id: 946 }));
        tick += 4;
        show(world().player({ at: RESPAWN, hp, maxHp: 99 }).inv('Knife', 1, { id: 946 }));
    };
    const killed = (leg: string, by: 'player' | 'npc' = 'player') => {
        book.playing(leg, () => 'g');
        die(by);
        return book.died(leg);
    };
    return { book, said, live, die, killed, state: () => state };
}

describe('the book', () => {
    test('a kill is counted apart, without a name, and bars nothing as two deaths would', () => {
        const { book, said, killed, live } = follow();
        expect(killed('agility')).toBe(true);
        expect(book).toMatchObject({ count: 0, kills: 1 });
        expect(said).toEqual([expect.objectContaining({ kill: true, by: 'a player', foe: 3, leg: 'agility' })]);
        expect(JSON.stringify(said)).not.toContain('Some Name');
        live(1000);
        expect(killed('agility')).toBe(true);
        expect(book).toMatchObject({ count: 0, kills: 2 });
        expect(book.refuses('agility')).toBeNull();
    });

    test('a normal death is none', () => {
        const { book, killed } = follow();
        expect(killed('slayer', 'npc')).toBe(false);
        expect(book).toMatchObject({ count: 1, kills: 0 });
    });

    test('a death inside the mark is the bot’s own, by an NPC or a player', () => {
        const { book, killed, live } = follow();
        killed('agility');
        live(500);
        expect(killed('wood', 'npc')).toBe(false);
        live(400);
        expect(killed('agility')).toBe(false);
        expect(book).toMatchObject({ count: 2, kills: 1 });
        // that player marked it anew
        expect(book.resting('agility')).toBe(1000);
    });

    test('the mark runs with time played, and not across a new client', () => {
        const { book, killed, live } = follow();
        killed('agility');
        expect(book.resting('agility')).toBeGreaterThan(990);
        expect(book.resting('wood')).toBe(0);
        live(600);
        const left = book.resting('agility');
        expect(left).toBeLessThanOrEqual(400);
        // the next process starts its ticks anew: what was left stands
        expect(follow().book.resting('agility')).toBeGreaterThanOrEqual(left);
        live(400);
        expect(book.resting('agility')).toBe(0);
    });

    test('the count outlives changed code and `--looked`; only the file made by hand opens it', () => {
        const first = follow();
        for (const leg of ['a', 'b', 'c']) {
            first.killed(leg);
            first.live(1000);
        }
        expect(first.book.heldByKills('agility', true)).toContain('kills-looked');
        expect(first.book.heldByKills('wood', false)).toBeNull();
        markLooked(path);
        const changed = follow('c2');
        expect(changed.book.kills).toBe(3);
        expect(killsOnFile(path)).toBe(3);
        writeFileSync(killsLookedPath(path), '');
        changed.book.takeKillsLooked();
        expect(changed.book.kills).toBe(0);
        expect(changed.book.heldByKills('agility', true)).toBeNull();
    });
});

describe('a Wilderness leg is told by its plan', () => {
    const view = routeView(OUT.player({ at: RESPAWN }).build(), null);
    test('the two the route trains in, and not those that stay out', () => {
        expect([agility99, boneYard].map(p => goesWild(p, view))).toEqual([true, true]);
        expect([knights99, junglePotion].map(p => goesWild(p, view))).toEqual([false, false]);
    });
    test('a walk out of it is no visit', () => {
        const out = phase(travelTask, { to: { x: 3094, z: 3492 }, wilderness: true, flee: true }, { name: 'out' });
        expect(goesWild(definePlan({ name: 'way', phases: [out] }), view)).toBe(false);
    });
});

describe('three kills on routes/ironman.ts', () => {
    test('hold the legs with a Wilderness of their own, not those that only have the way out of it', async () => {
        const { def } = await loadRoute('ironman');
        const { plans, errors } = await loadRoutePlans(def);
        expect(errors).toEqual([]);
        const view = routeView(OUT.player({ at: RESPAWN }).build(), null);
        const { book, killed, live } = follow();
        for (let i = 0; i < 3; i++) {
            killed('between');
            live(1000);
        }
        expect(book.kills).toBe(3);
        const held = def.legs.filter(
            l =>
                l.skip === undefined &&
                book.heldByKills(
                    l.name,
                    legGoesWild(l, spec => plans.get(spec)?.def, view),
                ),
        );
        expect(held.map(l => l.name)).toEqual([
            'agility-99',
            'merlins-crystal',
            'lost-city',
            'buy-dragon-dagger',
            'dramen-staff',
            'bone-yard-prayer',
        ]);
        const free = def.legs.find(l => l.name === 'knights-99')!;
        expect(free.prep?.map(p => p.plan)).toContain('way-out');
        expect(
            book.heldByKills(
                free.name,
                legGoesWild(free, spec => plans.get(spec)?.def, view),
            ),
        ).toBeNull();
    }, 120_000);
});

const killJob = (state: BotWorldState, session: object, legs: Leg[], plans: Map<Leg, unknown>) =>
    ({
        session,
        sdk: {
            getState: () => state,
            onStateUpdate: () => () => {},
            getConnectionState: () => 'connected',
            onConnectionStateChange: () => () => {},
        },
        route: { def: { legs }, plans },
    }) as never;

const waits = (reason: string) => deathsWaitLine('tester', reason, null);
const wildPlan = (name: string) =>
    definePlan({
        name,
        phases: [phase(travelTask, { to: WILD_AT, wilderness: true }, { name: 'in' })],
    });
const calm = (name: string) => definePlan({ name, phases: [phase(waitTask, { ticks: 1 }, { name: 'sit' })] });
const leg = (name: string, skill: string): Leg => ({
    name,
    plan: name,
    trains: [skill],
    until: v => v.level(skill) >= 10,
});
const AGILITY = leg('agility', 'Agility');
const WOOD = leg('wood', 'Woodcutting');
const THIEF = leg('thief', 'Thieving');

/** `kills` says how often a player gets each leg before it is done. */
async function play(legs: Leg[], kills: Record<string, number>, wild = ['agility'], cut = false, bot = follow()) {
    const ran: string[] = [];
    const rests: number[] = [];
    const skills = { agility: 'Agility', wood: 'Woodcutting', thief: 'Thieving' } as Record<string, string>;
    let done = world(bot.state());
    const runLeg = async (lr: LegRun): Promise<PlanResult> => {
        const name = lr.leg.name;
        ran.push(name);
        const base = { task: `plan:${name}`, phases: [], recent: [], xpGained: {}, runId: 'r' };
        if ((kills[name] ?? 0) > 0) {
            kills[name]!--;
            bot.die('player');
            return { ...base, status: 'failed', code: 'died', reason: 'died' } as unknown as PlanResult;
        }
        bot.live(50);
        done = done.skill(skills[name]!, 10);
        return { ...base, status: 'done', reason: 'stub' } as unknown as PlanResult;
    };
    const result = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        tickMs: 600,
        stops: [],
        plan: (spec: LegSpec) => (wild.includes(spec.name) ? wildPlan : calm)(spec.name),
        readState: () => ({ ...done.build(), tick: bot.state().tick }),
        bank: new Map(),
        openBank: async () => ({ bank: new Map(), result: {} as never }),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        killed: () => false,
        writeStatus: () => {},
        failures: { records: {}, set: () => {} },
        fingerprintOf: () => 'f',
        goOn: {
            deaths: bot.book,
            rest: async (ticks: number) => {
                rests.push(ticks);
                bot.live(cut ? 10 : ticks);
                return !cut;
            },
        },
    } as never);
    return { result, ran, rests, book: bot.book };
}

describe('a --go-on route', () => {
    test('the killed leg is put off for the mark, the others go on, and it is played again', async () => {
        const { result, ran, rests } = await play([AGILITY, WOOD, THIEF], { agility: 1 });
        expect(ran).toEqual(['agility', 'wood', 'thief', 'agility']);
        // the two legs took 100 ticks of the mark
        expect(rests).toHaveLength(1);
        expect(rests[0]).toBeGreaterThan(850);
        expect(result.stop.kind).toBe('complete');
    });

    test('alone, it waits in the game and does not spin', async () => {
        const { result, ran, rests } = await play([AGILITY], { agility: 2 });
        expect(ran).toEqual(['agility', 'agility', 'agility']);
        expect(rests).toHaveLength(2);
        expect(result.stop.kind).toBe('complete');
    });

    test('after three kills only what stays out is played, and the route ends naming the command', async () => {
        const { result, ran, rests, book } = await play([AGILITY, WOOD], { agility: 9 });
        expect(ran).toEqual(['agility', 'wood', 'agility', 'agility']);
        // none for the third: the leg is held whatever the mark does
        expect(rests).toHaveLength(2);
        expect(book).toMatchObject({ kills: 3, count: 0 });
        expect(result.stop).toMatchObject({ kind: 'put-off', code: 'deaths' });
        expect(result.stop.reason).toContain('kills-looked');
    });

    test('a wait cut short is the last one; the next process waits again and plays the leg', async () => {
        const { result, ran, rests } = await play([AGILITY], { agility: 1 }, ['agility'], true);
        expect(ran).toEqual(['agility']);
        expect(rests).toHaveLength(1);
        // no look is waited for: the mark runs down by itself, and the supervisor starts the route again
        expect(result.stop.kind).toBe('put-off');
        expect(result.stop.code).toBeUndefined();
        const bot = follow();
        bot.killed('agility');
        bot.live(10);
        const first = await play([AGILITY], {}, ['agility'], true, bot);
        expect([first.ran, first.result.stop.code]).toEqual([[], undefined]);
        const next = await play([AGILITY], {}, ['agility'], false, bot);
        expect([next.rests.length, next.ran, next.result.stop.kind]).toEqual([1, ['agility'], 'complete']);
    });
});

describe('the cure a kill asks for', () => {
    test('asked for until the bot has been fit once; hurt again later asks for none', () => {
        const { book, killed, live } = follow();
        expect(book.owesCure()).toBe(false);
        killed('agility');
        live(50, 84);
        expect(book.owesCure()).toBe(true);
        live(10, 85);
        expect(book.owesCure()).toBe(false);
        live(50, 1);
        expect(book.owesCure()).toBe(false);
    });

    test('a normal death asks for none', () => {
        const { book, killed, live } = follow();
        killed('slayer', 'npc');
        live(10, 1);
        expect(book.owesCure()).toBe(false);
    });

    test('a restart goes on with it, and the time played before counts to its end', () => {
        const first = follow();
        first.killed('agility');
        first.live(600, 1);
        const next = follow();
        expect(next.book.owesCure()).toBe(true);
        next.live(380, 1);
        expect(next.book.owesCure()).toBe(true);
        next.live(30, 1);
        expect(next.book.owesCure()).toBe(false);
        expect(follow().book.owesCure()).toBe(false);
    });

    test.each(['before it was fit', 'after'])('killed again inside the mark %s: from the new one', when => {
        const { book, killed, live } = follow();
        killed('agility');
        live(800, 1);
        if (when === 'after') live(10);
        killed('agility');
        live(800, 1);
        expect([book.kills, book.owesCure()]).toEqual([1, true]);
    });

    test('a kill kept by older code asks for none', () => {
        const kill = { leg: 'agility', tile: null, by: 'a player', lost: [], kill: true, said: true };
        writeFileSync(path, JSON.stringify({ code: 'c1', deaths: [], looked: 0, lost: [], kills: [kill], mark: 500 }));
        const { book, live } = follow();
        live(10, 1);
        expect([book.kills, book.owesCure()]).toEqual([1, false]);
    });

    test('the route’s cure asks the book', () => {
        const { book, killed, state } = follow();
        const job = killJob(state(), { bot: 'x', keptBank: null }, [], new Map()) as RouteJob;
        expect(wakeHost(job).owes()).toBe(false);
        job.deaths = book;
        expect(wakeHost(job).owes()).toBe(false);
        killed('agility');
        expect(wakeHost(job).owes()).toBe(true);
    });
});

describe('resting out a mark', () => {
    const at = OUT.player({ at: RESPAWN, hp: 99, maxHp: 99 }).inv('Knife', 1, { id: 946 });
    async function rest(ends: (task: string, n: number) => { status?: string; attacked?: boolean }) {
        const played: [string, unknown][] = [];
        let state = at.build();
        const done = await restBeside(
            {
                owes: () => false,
                state: () => state,
                bank: new Map(),
                stopping: () => false,
                play: async (task, params) => {
                    played.push([task.name, params]);
                    const how = ends(task.name, played.length);
                    state = at.build();
                    if (how.attacked)
                        state = at.player({ inCombat: true }).npcBeside('Goblin', { attacking: true }).build();
                    return { status: how.status ?? 'done', reason: '' } as TaskResult;
                },
            },
            250,
        );
        return { done, played };
    }

    test('beside a bank, keeping all it carries', async () => {
        const { done, played } = await rest(() => ({}));
        expect(done).toBe(true);
        expect(played).toEqual([
            ['bank', { toRead: true, depositAllExcept: ['Logs', 'Knife'] }],
            ['wait', { ticks: 100 }],
            ['wait', { ticks: 100 }],
            ['wait', { ticks: 50 }],
        ]);
    });

    test.each([
        ['the walk fails', 1, { status: 'failed' }],
        ['a wait fails', 2, { status: 'failed' }],
        ['a wait ends in a fight', 2, { attacked: true }],
    ])('%s: no other wait is begun', async (_, last, how) => {
        const { done, played } = await rest((__, n) => (n === last ? how : {}));
        expect(done).toBe(false);
        expect(played).toHaveLength(last);
    });
});

test('the file that opens the Wilderness is news only to what started before it', () => {
    expect(killsLookedSince(path, 0)).toBe(false);
    writeFileSync(killsLookedPath(path), '');
    utimesSync(killsLookedPath(path), 1000, 1000);
    expect([killsLookedSince(path, 999_000), killsLookedSince(path, 1_001_000)]).toEqual([true, false]);
});

test('a prep that goes in holds its leg', () => {
    const view = routeView(OUT.player({ at: RESPAWN }).build(), null);
    const prepped = {
        name: 'x',
        plan: 'calm',
        prep: [{ name: 'p', plan: 'wild', until: () => true }],
        until: () => true,
    };
    expect(legGoesWild(prepped, spec => (spec.name === 'p' ? wildPlan : calm)(spec.name), view)).toBe(true);
});

test('a wait for lost things names the reload, though kills are named too', () => {
    expect(waits('held back by deaths: agility (3 player kills: no Wilderness leg)')).not.toContain('route-reload');
    expect(waits('held back by deaths: a (player kills: 3), mine (without Rune pickaxe)')).toContain('route-reload');
});

test('the line of a kill names what it cost and the legs held for want of it', () => {
    const mine = leg('mine', 'Mining');
    const plan = definePlan({
        name: 'mine',
        needs: [{ item: 'Rune pickaxe' }, { item: 'Vial' }],
        phases: calm('mine').phases,
    });
    const state = OUT.skill('Mining', 1).player({ at: RESPAWN }).build();
    const line = killLine(
        {
            session: { bot: 'no-such-bot-onehp', keptBank: new Map([['Rope', 1]]) },
            sdk: {
                getState: () => state,
                onStateUpdate: () => () => {},
                getConnectionState: () => 'connected',
                onConnectionStateChange: () => () => {},
            },
            route: {
                def: { legs: [mine, WOOD] },
                plans: new Map([
                    [mine, { def: plan }],
                    [WOOD, { def: calm('wood') }],
                ]),
            },
        } as never,
        { kill: true, leg: 'wood', lost: ['Rune pickaxe', 'Vial'], tile: null } as never,
    );
    expect(line).toContain('lost: Rune pickaxe, Vial');
    expect(line).toContain('until a route-reload: mine (without Rune pickaxe, Vial)');
});

test('with no record of the bank the legs are named all the same', () => {
    const mine = leg('mine', 'Mining');
    const plan = definePlan({ name: 'mine', needs: [{ item: 'Vial' }], phases: calm('mine').phases });
    const state = OUT.skill('Mining', 1).player({ at: RESPAWN }).build();
    const job = killJob(state, { bot: 'no-such-bot-onehp', keptBank: null }, [mine], new Map([[mine, { def: plan }]]));
    expect(killLine(job, { kill: true, lost: ['Vial'], tile: null } as never)).toContain('mine (without Vial)');
});

test('a cure in mid-route fetches food banked after the process started', () => {
    const state = OUT.player({ at: RESPAWN, hp: 1, maxHp: 99, combatLevel: 90 }).build();
    const session = { bot: 'x', keptBank: new Map([['Rope', 1]]), seenBank: () => new Map([['Shark', 40]]) };
    const { bank } = wakeHost(killJob(state, session, [], new Map()));
    expect(wakeStep(state, bank, new Map(), wakeMemory())?.key).toBe('food');
});

test('alarm.json has the last kills', () => {
    const line = 'WATCHDOG tester player-kill agility: at (3100,3600,0)';
    expect(PLAYER_KILL.test(line)).toBe(true);
    const state = look(
        freshAlarm(0),
        { now: 0, log: [`2026-12-26T00:00:00Z ${line}`], revived: null, diskFreeGb: 50 },
        'tester',
    );
    expect(state.playerKills).toEqual([expect.stringContaining(line)]);
});

test('a kill that took gear on routes/ironman.ts is told with the legs held for it, its task preps read', async () => {
    const { def } = await loadRoute('ironman');
    const { plans } = await loadRoutePlans(def);
    expect(def.legs.some(l => l.prep?.some(p => p.task !== undefined))).toBe(true);
    // the plans ask for many skills, and a real bot has them all
    const state = SKILLS.reduce((w, name) => w.skill(name, 1), OUT.player({ at: RESPAWN })).build();
    const job = killJob(state, { bot: 'no-such-bot-onehp', keptBank: new Map() }, def.legs, plans);
    const line = killLine(job, { kill: true, lost: ['Rune scimitar', 'Rune pickaxe', 'Knife'], tile: null } as never);
    expect(line).toContain('held for want of it until a route-reload:');
    expect(line).not.toContain('not known');
});

test('a reckoning that throws still rings', () => {
    const mine = leg('mine', 'Mining');
    const state = OUT.player({ at: RESPAWN }).build();
    // no plan of the leg: asking for it throws
    const job = killJob(state, { bot: 'no-such-bot-onehp', keptBank: new Map() }, [mine], new Map());
    const line = killLine(job, { kill: true, lost: ['Vial'], tile: null } as never);
    expect(line).toStartWith('WATCHDOG no-such-bot-onehp player-kill');
    expect(line).toContain('lost: Vial; held legs not known');
});

test('a process that dies between a kill and its line: the next one rings', () => {
    let onDisk = '';
    const first = follow('c1', () => void (onDisk = readFileSync(path, 'utf8')));
    first.killed('agility');
    // as the process left it, the line not out yet
    writeFileSync(path, onDisk);
    expect(follow().said).toEqual([expect.objectContaining({ kill: true, leg: 'agility' })]);
    expect(follow().said).toEqual([]);
});

test('a line that fails does not end the route, and the next process says it', () => {
    let warned = '';
    const first = follow(
        'c1',
        () => {
            throw new Error('no line');
        },
        m => void (warned = m),
    );
    expect(first.killed('agility')).toBe(true);
    expect([first.book.kills, warned]).toEqual([1, 'death not said: no line']);
    expect(follow().said).toEqual([expect.objectContaining({ kill: true })]);
});
