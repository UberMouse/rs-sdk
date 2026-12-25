import { MAX_XP } from '../../lib/xp';
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState, NearbyNpc } from '../../../sdk/types';
import type { Op } from '../../core/op';
import { ATTACK_WAIT_TICKS } from '../../actions/attack';
import { type Effect, TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { WALK_MAX_TICKS } from '../../actions/walk';
import { withoutInterim } from '../paths';
import type { StopCondition } from '../../lib/stop';
import { stepBudgetTicks } from '../../lib/task';
import { wildernessWorkRefusal } from '../../lib/wilderness';
import combat, { AFTER_WALK_TICKS, KILL_LOOT_WINDOW_TICKS, startsInCombat } from '../../tasks/combat';
import { DROP_LAG_TICKS, LOCKED_RETRY_TICKS, LONE_RETRY_TICKS } from '../../tasks/combat/params';
import { attackFailed, settleKill } from '../../tasks/combat/fight';
import { lootItems } from '../../tasks/combat/loot';
import {
    judgeAttack,
    noRefusals,
    noteAttack,
    SHOT_BLOCKED_TICKS,
    passedOverLine,
    REFUSED_AVOID_TICKS,
    TARGET_REFUSALS,
    withoutRefused,
} from '../../tasks/combat/refusals';
import type { Ctx } from '../../tasks/combat/params';
import { recentlyHit } from '../../lib/interrupts';
import { LOST_GIVE_UP_COUNT, LOST_GIVE_UP_TICKS } from '../../lib/lost';
import { pickTarget } from '../../tasks/combat/targets';
import { consume, said, takeOne, walking } from '../react';
import { simulate, type Simulation, logged } from '../simulate';
import { type World, world } from '../world';
import { noRoute, refusalReason } from '../stops';

const COOP = { x: 3231, z: 3295 };
const AREA = { x: COOP.x, z: COOP.z, radius: 8 };
const PARAMS = { target: 'Chicken', area: AREA };
const CHICKEN = 5;
const FEATHER = 314;
/** Unarmed, on Punch (trains Attack), standing in the coop. */
const base = world().player({ at: COOP }).skill('Attack', 1, 0).combatStyle(0);
const chickenAt = (w: World, x = COOP.x + 1, z = COOP.z, opts: NonNullable<Parameters<World['npc']>[3]> = {}) =>
    w.npc('Chicken', x, z, { index: CHICKEN, options: ['Attack'], ...opts });
const coop = chickenAt(base);
const ATTACK = 'Attack Chicken';
const xp = (amount: number, skill = 'Attack'): StopCondition[] => [{ kind: 'xp', skill, amount }];

/**
 * One kill: attacked on tick 0, the fight runs from tick 2 until `killAt`, when the chicken is gone and
 * 25 Attack xp is in. `during` varies the fight's ticks.
 */
const kill = (w: World, n = 20, killAt = 6, during: (w: World, i: number) => World = f => f) =>
    w.series(n, (f, i) => {
        if (i >= killAt) return f.fighting(false).skill('Attack', 1, 25);
        return i >= 2 ? during(f.fighting(CHICKEN), i) : f;
    });

/** In a fight with HP flickering (so the watchdog sees progress) on ticks `from` until `until`. */
const fightBetween = (from: number, until: number, w: World, i: number) =>
    i >= from && i < until ? w.fighting(CHICKEN).player({ hp: 10 - (i % 2) }) : w;

/** Five feathers dropped beside the bot. */
const feathersDropped = (w: World) => w.ground('Feather', COOP.x + 1, COOP.z, 5, { id: FEATHER });

/**
 * A fight from tick 2 to `killAt` with the chicken at COOP+1; whatever `drop` adds from the kill on lies where it died
 * (the bot's own drop, so loot takes it). `drop` applies from tick `killAt` only.
 */
const killedThenDrop = (drop: (w: World) => World, killAt = 6, n = 40) =>
    base.series(n, (w, i) => {
        if (i >= killAt) return drop(w.fighting(false).skill('Attack', 1, 25));
        return chickenAt(i >= 2 ? w.fighting(CHICKEN) : w);
    });

/** Food eaten heals `hp` on top of the scripted HP, besides leaving the inventory (`consume`). */
const healing =
    (hp: number): TimelineOptions['react'] =>
    (action, state) => {
        const used = consume(action, state);
        if (!used) return undefined;
        return s => {
            const p = s.player;
            const t = used(s);
            return p ? { ...t, player: { ...p, hp: Math.min(p.maxHp, p.hp + hp) } } : t;
        };
    };

/** Chicken 5 fought from tick 2 and at 0 HP from tick 6, still the client's target until tick 9; chicken 6 stands by. */
const besideDying = (after: (w: World, i: number) => World) =>
    base.series(30, (w, i) => {
        const next = w.npc('Chicken', COOP.x + 4, COOP.z, { index: 6, options: ['Attack'] });
        if (i < 2) return chickenAt(next);
        if (i < 6) return chickenAt(next).fighting(CHICKEN);
        const hit = next.skill('Attack', 1, 25);
        return after(i < 9 ? chickenAt(hit, COOP.x + 1, COOP.z, { hp: 0, maxHp: 3 }).fighting(CHICKEN) : hit, i);
    });
/** From tick 7 the bot fights the next chicken (`besideDying`). */
const nextOne = (w: World, i: number) => (i >= 7 ? w.fighting(6) : w);
/** What a run sends over `item`, which a kill leaves `dx` tiles off, as `lootNear`, with `pack` slots full. */
const nearSends = async (item: string, dx: number, pack: number) => {
    const full = base.inv('Lobster', pack, { id: 379 }).build().inventory;
    const r = await simulate(combat, {
        params: {
            ...PARAMS,
            lootNear: [item],
            food: ['Lobster'],
            lootMakeRoom: 'eat',
            handOver: true,
            maxTicks: 14,
        },
        timeline: besideDying((w, i) => {
            const next = nextOne(world({ ...w.build(), inventory: full }), i);
            return i >= 9 ? next.ground(item, COOP.x + dx, COOP.z, 1, { id: 592 }) : next;
        }),
    });
    return r.sends;
};
const takesAshes = async (dx: number, pack: number) => (await nearSends('Ashes', dx, pack)).some(x => /ashes/i.test(x));
/** What of Ashes `dx` tiles off, beside a kill just made there, a `lootNear` run would take. */
const lootNearAt = (dx: number, count = 1, more: object = {}) => {
    const x = COOP.x + dx;
    const state = base.ground('Ashes', x, COOP.z, count, { id: 592 }).build();
    const memory = { ...combat.memory!(), lootSkipped: new Map() };
    memory.ground.sites.push({ x, z: COOP.z, radius: 1, tick: state.tick });
    const params = {
        ...PARAMS,
        loot: [],
        lootNear: ['Ashes'],
        buryBones: false,
        skill: 'Attack',
        wilderness: false,
        ...more,
    };
    return lootItems({ params, memory, state: () => state, inventoryFull: () => false } as never).map(i => i.name);
};
/** The loot order of a run that wants Feathers, and Ashes when they are nearer than the Feathers. */
const nearAndFar = () => {
    const state = base
        .ground('Ashes', COOP.x, COOP.z, 1, { id: 592 })
        .ground('Feather', COOP.x + 2, COOP.z, 5, { id: FEATHER })
        .build();
    const memory = { ...combat.memory!(), lootSkipped: new Map() };
    memory.ground.sites.push({ x: COOP.x + 1, z: COOP.z, radius: 2, tick: state.tick });
    const params = { ...PARAMS, loot: ['Feather'], lootNear: ['Ashes'], buryBones: false, wilderness: false };
    return lootItems({ params, memory, state: () => state, inventoryFull: () => false } as never).map(i => i.name);
};
/** Every attack a run sends, as [NPC index, tick since the start]. */
const attacksSent = async (params: object, timeline: BotWorldState[]) => {
    const sent: [number, number][] = [];
    const t0 = timeline[0]!.tick;
    await simulate(combat, {
        params: { ...PARAMS, ...params },
        timeline,
        react: (a, state) => {
            if (a.type === 'interactNpc') sent.push([a.npcIndex, state.tick - t0]);
            return undefined;
        },
    });
    return sent;
};
/** Why a run against a level 60 chicken with no food ended. */
const strongChicken = async (more: object) =>
    (
        await simulate(combat, {
            params: { ...PARAMS, maxLevelGap: 100, ...more },
            timeline: base
                .series(5, w => chickenAt(w, COOP.x + 1, COOP.z, { combatLevel: 60 }))
                .map(state => prayerTab(state)),
        })
    ).result.reason;

describe('combat: fighting', () => {
    test('sends the published Attack op even when it sits at index 5 (the Chompy bird)', async () => {
        // Ops 1-4 unset (the client publishes only the set ones, with their index): Attack is the fifth.
        const patched = base.npc('Chompy bird', COOP.x + 1, COOP.z, {
            index: CHICKEN,
            options: ['', '', '', '', 'Attack'],
        });
        const r = await simulate(combat, {
            params: { target: 'Chompy bird', area: AREA },
            timeline: kill(patched),
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['Attack Chompy bird']);
        const sent = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'interactNpc' ? [c.action] : [],
        );
        expect(sent[0]).toMatchObject({ npcIndex: CHICKEN, optionIndex: 5 });
    });

    test('attacks the nearest free chicken in the area and waits for the kill', async () => {
        const far = chickenAt(base, COOP.x + 2, COOP.z);
        const busy = far.npc('Chicken', COOP.x, COOP.z + 1, { index: 9, options: ['Attack'], inCombat: true });
        const outside = busy.npc('Chicken', COOP.x + 9, COOP.z, { index: 10, options: ['Attack'] });
        const r = await simulate(combat, { params: PARAMS, timeline: kill(outside), stops: xp(25) });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK]);
        const targets = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [],
        );
        expect(targets).toEqual([CHICKEN]);
        expect(r.steps).toEqual(['fight']);
        expect(logged(r)).toEqual([]);
        expect(r.result.xpGained).toEqual({ Attack: 25 });
    });

    /** An area wide enough for a chicken beyond ATTACK_BY_OP_WITHIN: one the bot walks to before it clicks. */
    const WIDE = { ...PARAMS, area: { ...AREA, radius: 20 } };

    test('a chicken in reach is clicked from where the bot stands; one further than the op walks is walked to', async () => {
        const run = (off: number) =>
            simulate(combat, {
                params: WIDE,
                timeline: kill(chickenAt(base, COOP.x + off, COOP.z), 40, 14),
                react: walking(),
                stops: xp(25),
            });
        const near = await run(5);
        expect(near.result.reason).toBe('reached +25 Attack xp');
        expect(near.sends).toEqual([ATTACK]);
        const far = await run(13);
        expect(far.result.reason).toBe('reached +25 Attack xp');
        expect(far.sends).toEqual([`walk to (${COOP.x + 13}, ${COOP.z})`, ATTACK]);
    });

    test('the next target is clicked on the state that shows the last one at 0 HP, not when the client drops it', async () => {
        const sent = await attacksSent(
            { maxTicks: 12 },
            besideDying((w, i) => (i >= 7 ? w.fighting(6) : w)),
        );
        expect(sent).toEqual([
            [CHICKEN, 0],
            [6, 6],
        ]);
    });

    describe('a kill with loot wanted', () => {
        const loot = { loot: ['Bones'], maxTicks: 14 };

        test('is waited out for `loot`, but not for `lootNear`', async () => {
            const near = { ...loot, loot: [], lootNear: ['Bones'], handOver: true };
            expect((await attacksSent(near, besideDying(nextOne)))[1]).toEqual([6, 6]);
            const waited = (await attacksSent({ ...loot, handOver: true }, besideDying(nextOne)))[1];
            expect(waited === undefined || waited[1] > 6).toBe(true);
        });

        test('`lootNear` is taken from beside the bot with a slot free, and never else', async () => {
            expect(await takesAshes(1, 5)).toBe(true);
            expect(await takesAshes(1, 28)).toBe(false);
            // Within the kill's own reach but three tiles from the bot.
            expect(lootNearAt(3)).toEqual([]);
            expect(lootNearAt(2)).toEqual(['Ashes']);
            // a pile under its least (`lootLeast`, by the name in any case) is left
            expect(lootNearAt(2, 47, { lootLeast: { ashes: 48 } })).toEqual([]);
            expect(lootNearAt(2, 48, { lootLeast: { ashes: 48 } })).toEqual(['Ashes']);
            expect(lootNearAt(2, 1, { lootLeast: { Coins: 48 } })).toEqual(['Ashes']);
        });

        test('an emerald of a Slayer kill is picked up with a slot free; a full pack leaves it and eats nothing', async () => {
            const free = await nearSends('Uncut emerald', 1, 27);
            expect(free.some(x => /uncut emerald/i.test(x))).toBe(true);
            const full = await nearSends('Uncut emerald', 1, 28);
            expect(full.filter(x => /uncut emerald|lobster|eat/i.test(x))).toEqual([]);
        });
    });

    test('an attack the server refuses because the last death has not run yet is sent again', async () => {
        const sent = await attacksSent(
            { maxTicks: 14 },
            besideDying((w, i) => (i >= 7 ? w.fighting(6).message("I'm already under attack!") : w)),
        );
        expect(sent[1]).toEqual([6, 6]);
        expect(sent[2]?.[0]).toBe(6);
        expect(sent[2]?.[1]).toBeLessThanOrEqual(8);
    });

    test('an NPC that turns on the bot during the walk is the one attacked', async () => {
        const far = chickenAt(base, COOP.x + 13, COOP.z);
        const turned = far.npc('Chicken', COOP.x + 3, COOP.z, { index: 6, options: ['Attack'], attacking: true });
        const r = await simulate(combat, {
            params: WIDE,
            timeline: far.series(20, (w, i) => {
                const t = turned.player({ inCombat: true, lastDamageTick: 1 });
                if (i >= 10) return t.fighting(false).skill('Attack', 1, 25);
                return i >= 1 ? t.tick(w.build().tick) : w;
            }),
            react: walking(),
            stops: xp(25),
        });
        expect(r.sends[0]).toBe(`walk to (${COOP.x + 13}, ${COOP.z})`);
        expect(attacked(r)[0]).toBe(6);
    });

    test('a failed walk is a failed attack, with upstream wording', async () => {
        const r = await simulate(combat, {
            params: WIDE,
            timeline: chickenAt(base, COOP.x + 13, COOP.z).series(1),
            pathfinder: noRoute,
        });
        const walk = `Cannot reach Chicken: No path to (${COOP.x + 13}, ${COOP.z}) from (${COOP.x}, ${COOP.z}): no path`;
        expect(r.result.reason).toBe(`fight: 6 attacks in a row failed (last: ${walk})`);
        expect(r.sends).toEqual([]);
        expect(logged(r)).toEqual(Array<string>(6).fill(`attack Chicken failed: ${walk}`));
    });

    test("attacks on monsters that are somebody else's are no failures of the bot", async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(1),
            react: () => s => world(s).tick(s.tick).message('Someone else is fighting that.').build(),
            stops: [{ kind: 'ticks', ticks: 60 }],
        });
        expect(r.result.reason).toBe('reached 60 ticks');
        expect(logged(r).filter(l => l.includes('Someone else is fighting that.')).length).toBeGreaterThan(6);
    });

    test('six failed attacks in a row fail the run with the last reason, before the watchdog', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: coop.series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('fight: 6 attacks in a row failed (last: Timeout waiting to attack Chicken)');
        expect(r.sends).toEqual(Array<string>(6).fill(ATTACK));
        // Each attempt is the attack's wait and one tick before the next.
        expect(r.driver.state().tick).toBe(6 * ATTACK_WAIT_TICKS + 5);
    });

    test('a kill in between resets the count', async () => {
        // Sends 1-5 and 7-11 are refused; 6 and 12 start a fight that ends in a kill two ticks later.
        let sent = 0;
        let kills = 0;
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(1),
            respond: a => {
                if (a.type !== 'interactNpc') return undefined;
                sent++;
                return sent % 6 === 0 ? undefined : { success: false, message: 'not connected' };
            },
            react: (a: BotAction, s: BotWorldState): Effect | undefined => {
                if (a.type !== 'interactNpc') return undefined;
                const from = s.tick;
                const total = 25 * ++kills;
                return st =>
                    st.tick <= from + 2
                        ? world(st).fighting(CHICKEN).build()
                        : world(st)
                              .fighting(false)
                              .skill('Attack', 1, Math.max(total, st.skills[0]?.experience ?? 0))
                              .build();
            },
            stops: xp(50),
        });
        expect(r.result.reason).toBe('reached +50 Attack xp');
        expect(sent).toBe(12);
    });

    test('no free chicken waits, then fails after twenty looks', async () => {
        const taken = base.npc('Chicken', COOP.x + 1, COOP.z, { options: ['Attack'], inCombat: true });
        const r = await simulate(combat, { params: PARAMS, timeline: taken.series(1) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        // Nothing was attacked or killed: the code a plan leaves the spot on.
        expect(r.result.code).toBe('nothing-reached');
        expect(r.driver.state().tick).toBe(39 * 3);
        expect(r.sends).toEqual([]);
    });

    test('a chicken that turns up too strong fails the run', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: base.series(5, (w, i) => (i >= 1 ? chickenAt(w, COOP.x + 1, COOP.z, { combatLevel: 20 }) : w)),
        });
        expect(r.result.reason).toBe('fight: Chicken is level 20, above the no-food limit 5 (no food held; restock)');
    });

    test('a too-strong chicken with no food and a low combat-level limit gets the plain limit label', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, maxLevelGap: 0 },
            timeline: base.series(5, (w, i) => (i >= 1 ? chickenAt(w, COOP.x + 1, COOP.z, { combatLevel: 20 }) : w)),
        });
        expect(r.result.reason).toMatch(/^fight: Chicken is level 20, above the limit \d+$/);
    });

    test('a flicked protection stands in for the food a strong target needs', async () => {
        expect(await strongChicken({})).toContain('capped at');
        const flicked = { prayers: ['Protect from Melee'], flick: 'Protect from Melee' };
        // a flick alone says nothing of what the target hits with
        expect(await strongChicken(flicked)).toContain('capped at');
        expect(await strongChicken({ ...flicked, foodless: true })).not.toContain('above the limit');
        expect(await strongChicken({ foodless: true })).toContain('capped at');
        // an attack prayer stops no hit
        const attack = { prayers: ['Ultimate Strength'], flick: 'Ultimate Strength', foodless: true };
        expect(await strongChicken(attack)).toContain('capped at');
    });

    const lowInAFight = (more: object) =>
        simulate(combat, {
            params: { ...PARAMS, fightTicks: 20, ...more },
            timeline: coop
                .fighting(CHICKEN)
                .series(60, (w, i) => w.player({ hp: 3 - (i % 2), maxHp: 10, lastDamageTick: w.build().tick })),
        });

    test('a `lastStand` is fought at any level and Hitpoints with no food: nothing else ends it', async () => {
        expect(await strongChicken({ lastStand: true })).not.toContain('above the limit');
        expect((await lowInAFight({})).result.code).toBe('low-hp');
        expect((await lowInAFight({ lastStand: true })).result.code).toBe('fight-too-long');
    });

    test('a fight that never ends fails after `fightTicks`, 225 by default', async () => {
        // HP flickers so the watchdog sees progress; the chicken never dies.
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop
                .series(10, (w, i) => (i >= 2 ? w.fighting(CHICKEN) : w))
                .concat(coop.fighting(CHICKEN).series(300, (w, i) => w.tick(10 + i).player({ hp: 10 - (i % 2) }))),
        });
        expect(r.result.reason).toBe('fight: fight lasted over 225 ticks at (3231,3295)');
        // a code of its own: a `lone` phase must not take it for a target somebody else had
        expect(r.result.code).toBe('fight-too-long');
        // The fight is first seen on tick 2, and checked every 15-tick slice until past 225 ticks.
        expect(r.driver.state().tick).toBe(2 + 16 * 15);
        expect(r.sends).toEqual([ATTACK]);
    });

    test('`fightTicks` lets a long fight go on for longer', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, fightTicks: 600 },
            timeline: coop
                .series(10, (w, i) => (i >= 2 ? w.fighting(CHICKEN) : w))
                .concat(coop.fighting(CHICKEN).series(300, (w, i) => w.tick(10 + i).player({ hp: 10 - (i % 2) }))),
        });
        expect(r.result.reason).toBe('fight: fight lasted over 600 ticks at (3231,3295)');
    });

    test('the fight clock restarts with each kill when the next attacker is already on the bot', async () => {
        // Four chickens of 100 ticks each with no tick out of combat (the Wilderness druids hunt the bot): 400 ticks in
        // all, over the timeout, but never one target for that long.
        const r = await simulate(combat, {
            params: PARAMS,
            stops: xp(75),
            timeline: base.series(420, (w, i) => {
                const k = Math.min(3, Math.floor((i - 2) / 100));
                if (i < 2) return w;
                return chickenAt(
                    w
                        .fighting(CHICKEN + k)
                        .skill('Attack', 1, 25 * k)
                        .player({ hp: 10 - (i % 2) }),
                    COOP.x + 1,
                    COOP.z,
                    {
                        index: CHICKEN + k,
                    },
                );
            }),
        });
        expect(r.result.reason).toStartWith('reached +75 Attack xp');
        expect(r.result.status).toBe('done');
    });

    test('the fight clock restarts with each fight', async () => {
        // Two 150-tick fights back to back: each is under the timeout, together they are over it.
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(400, (w, i) => {
                const f = fightBetween(160, 310, fightBetween(2, 152, w, i), i);
                return i >= 310 ? f.skill('Attack', 1, 25) : f;
            }),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK, ATTACK]);
    });
});

describe('combat: after the kill', () => {
    test('the combat timer tail (inCombat with no target) does not hold the next attack or the loot back', async () => {
        const second = 6;
        const sentIn: { combat: boolean; target: number }[] = [];
        const w = chickenAt(chickenAt(base), COOP.x - 1, COOP.z + 1);
        const timeline = w.series(30, (f, i) => {
            // Killed on tick 6; the combat timer keeps inCombat on until tick 24 with the target gone.
            if (i >= 14) return feathersDropped(f).fighting(second).skill('Attack', 1, 50);
            if (i >= 6) return feathersDropped(f).fighting(false).player({ inCombat: true }).skill('Attack', 1, 25);
            return i >= 2 ? f.fighting(CHICKEN) : f;
        });
        const driver: TimelineDriver = new TimelineDriver(timeline, {
            respond: a => {
                if (a.type === 'pickupItem' || a.type === 'interactNpc') {
                    const c = driver.state().player?.combat;
                    sentIn.push({ combat: !!c?.inCombat, target: c?.targetIndex ?? -2 });
                }
                return undefined;
            },
        });
        const r = await simulate(combat, { params: { ...PARAMS, loot: ['Feather'] }, driver, stops: xp(50) });
        expect(r.sends.slice(0, 2)).toEqual([ATTACK, 'take Feather']);
        // The loot and the second attack went out during the tail, not after it.
        expect(sentIn.slice(1).every(s => s.combat && s.target === -1)).toBe(true);
        expect(driver.state().tick).toBeLessThan(24);
    });
});

// The bot is hit (tick 3) and has no target of its own; chicken 7 is free and nearer than chicken 6, which attacks it.
const hit = (w: World) => w.player({ inCombat: true, lastDamageTick: 3 });
const two = (w: World) =>
    w
        .npc('Chicken', COOP.x + 1, COOP.z, { index: 7, options: ['Attack'] })
        .npc('Chicken', COOP.x + 2, COOP.z, { index: 6, options: ['Attack'], attacking: true, inCombat: true });
const attacked = (r: Simulation) =>
    r.driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : []));

describe('combat: an NPC already attacking the bot', () => {
    test('is attacked back before any free NPC (the server refuses another target while one is on the bot)', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            // The engine refuses to start in combat: the chickens and the hit arrive on tick 3.
            timeline: base.series(10, (w, i) => {
                if (i >= 8) return hit(two(w)).fighting(false).skill('Attack', 1, 25);
                return i >= 3 ? hit(two(w)) : w;
            }),
            stops: xp(25),
        });
        expect(attacked(r)[0]).toBe(6);
    });

    test('without a recent hit, with another player in view, the attacker is left to others and the free NPC is chosen', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: two(base.otherPlayer('Bob')).series(8, (w, i) =>
                i >= 6 ? w.fighting(false).skill('Attack', 1, 25) : w,
            ),
            stops: xp(25),
        });
        expect(attacked(r)[0]).toBe(7);
    });
});

// A goblin (not the Chicken target) hits the bot from tick 3; a free chicken stands by.
const strayed = (w: World) =>
    w
        .player({ inCombat: true, lastDamageTick: 3 })
        .npc('Chicken', COOP.x + 1, COOP.z, { index: 7, options: ['Attack'] })
        .npc('Goblin', COOP.x + 2, COOP.z, { index: 6, options: ['Attack'], attacking: true, inCombat: true });

const runStray = (fightBack: boolean) =>
    simulate(combat, {
        params: { ...PARAMS, fightBack },
        timeline: base.series(12, (w, i) => {
            if (i >= 9) return strayed(w).fighting(false).skill('Attack', 1, 25);
            return i >= 3 ? strayed(w) : w;
        }),
        stops: xp(25),
    });

describe('combat: fightBack against an attacker that is not the target', () => {
    test('the stray is attacked first, within the level limit', async () => {
        expect(attacked(await runStray(true))[0]).toBe(6);
    });

    test('without it the bot keeps to its target, which the server refuses while the stray is on it', async () => {
        expect(attacked(await runStray(false))[0]).toBe(7);
    });
});

// The state conductor5 was stuck in on Death Plateau (2026-12-22, run 10-47-16-989Z, tick 147282): a Thrower Troll that
// followed it in, 10 tiles off, is the only NPC the server lets it attack ("I'm already under attack!" for the rest).
describe('combat: fightBack against a ranged stray that followed the bot (recorded on Death Plateau)', () => {
    const THROWER = 6842;
    const locked = world('troll-thrower-lock');
    const params = combat.params.parse({
        target: 'Mountain Troll',
        area: { x: 2872, z: 3584, radius: 6 },
        maxLevelGap: 60,
        food: ['Swordfish'],
        fightBack: true,
    });

    test('the Thrower Troll is picked before the free Mountain Trolls beside the bot', () => {
        expect(pickTarget(locked.build(), params).target?.index).toBe(THROWER);
    });

    test('without fightBack a Mountain Troll is picked, which the server refuses', () => {
        expect(pickTarget(locked.build(), { ...params, fightBack: false }).target?.name).toBe('Mountain Troll');
    });

    test('on the crossing a Thrower facing from afar does not pull the bot off its walk to the area', async () => {
        // The crossing tile, outside the area, with the Thrower two tiles off the path.
        // Not flagged in combat on this tick (the engine refuses to start a run so), with the recorded hits still recent.
        const crossing = locked.player({ at: { x: 2860, z: 3604 }, inCombat: false });
        const r = await simulate(combat, {
            params: { ...params, skill: 'Strength', allowMaxed: true },
            timeline: crossing.series(3),
        });
        expect(recentlyHit(crossing.build())).toBe(true);
        expect(r.sends[0]).toMatch(/walk/i);
        expect(r.sends.filter(reason => /attack/i.test(reason))).toEqual([]);
    });

    test('a Mountain Troll beside the bot that faces it: the Thrower comes first only while hits are landing', () => {
        const facing = locked.npcBeside('Mountain Troll', { attacking: true, options: ['Attack'], combatLevel: 69 });
        expect(pickTarget(facing.build(), params).target?.index).toBe(THROWER);
        const quiet = facing.tick(facing.build().tick + 100);
        expect(pickTarget(quiet.build(), params).target?.name).toBe('Mountain Troll');
    });
});

const attackedBy = (name: string, index: number, level: number, hp = 10) =>
    base
        .player({ inCombat: true, lastDamageTick: 0, hp })
        .npc(name, COOP.x + 1, COOP.z, { index, options: ['Attack'], attacking: true, combatLevel: level });

describe('combat: an NPC facing the bot before its first hit', () => {
    // Elvarg targets the bot long before she hits: the bot is not hit, and the NPC is already inCombat.
    const facing = base
        .npc('Chicken', COOP.x + 1, COOP.z, { index: 20, options: ['Attack'], attacking: true, inCombat: true })
        .npc('Chicken', COOP.x + 2, COOP.z, { index: 21, options: ['Attack'] });

    test('is a valid target when no other player is in view', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: killOf(facing, 20), stops: xp(25) });
        expect(attacked(r)[0]).toBe(20);
    });

    test('is refused when it may be fighting another player in view (no hit on the bot yet)', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: facing
                .otherPlayer('Bob')
                .series(8, (w, i) => (i >= 6 ? w.fighting(false).skill('Attack', 1, 25) : w)),
            stops: xp(25),
        });
        expect(attacked(r)[0]).toBe(21);
    });

    test('is a valid target beside another player once it has hit the bot', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: killOf(facing.otherPlayer('Bob').player({ lastDamageTick: 0 }), 20),
            stops: xp(25),
        });
        expect(attacked(r)[0]).toBe(20);
    });
});

describe('combat: an NPC fighting a listed player', () => {
    test('is refused even after a hit on the bot; the NPC attacking the bot is taken', async () => {
        // Bob (index 1) is the target of chicken 20; chicken 21 faces the unlisted bot.
        const fightWorld = base
            .player({ lastDamageTick: 0 })
            .otherPlayer('Bob', 1)
            .npc('Chicken', COOP.x + 1, COOP.z, { index: 20, options: ['Attack'], attacking: true })
            .npc('Chicken', COOP.x + 2, COOP.z, { index: 21, options: ['Attack'] });
        const r = await simulate(combat, { params: PARAMS, timeline: killOf(fightWorld, 21), stops: xp(25) });
        expect(attacked(r)[0]).toBe(21);
    });
});

/** Whether it starts for a bot hit once by each of these NPCs, none of them on it now. */
const startsHitBy = (...by: number[]) =>
    startsInCombat(combat.params.parse(PARAMS), {
        ...coop
            .npc('Goblin', 3235, 3295, { index: 55, options: ['Attack'] })
            .player({ inCombat: true, lastDamageTick: 0 })
            .build(),
        combatEvents: by.map(sourceIndex => ({
            tick: 0,
            type: 'damage_taken' as const,
            damage: 1,
            sourceType: 'npc' as const,
            sourceIndex,
            targetType: 'player' as const,
            targetIndex: -1,
        })),
    });

describe('combat: starting in a fight', () => {
    test('starts when the attacker is one of its targets, and fights it first', async () => {
        const hurt = attackedBy('Chicken', CHICKEN, 1)
            .npc('Chicken', COOP.x + 2, COOP.z, { index: 7, options: ['Attack'] })
            .series(10, (f, i) =>
                i >= 6 ? f.fighting(false).skill('Attack', 1, 25) : f.player({ lastDamageTick: 0 }),
            );
        const k = await simulate(combat, { params: PARAMS, timeline: hurt, stops: xp(25) });
        expect(k.result.reason).toBe('reached +25 Attack xp');
        expect(attacked(k)[0]).toBe(CHICKEN);
    });

    test('starts against a winnable non-target attacker and waits out its auto-retaliate fight', async () => {
        const goblin = attackedBy('Goblin', 20, 2);
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: goblin.series(10, (f, i) => (i >= 5 ? f.fighting(false).skill('Attack', 1, 25) : f.fighting(20))),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(attacked(r)).toEqual([]);
    });

    test('is refused against a non-target attacker above the bot, as before', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: attackedBy('Hill giant', 20, 28).series(3) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('in combat at');
        expect(r.sends).toEqual([]);
    });

    test("starts in the bot's own fight with a target that faces nobody for a tick, not in one with another NPC", () => {
        // Hit this tick, the chicken's target cleared between two swings (a Slayer fight taken up again after a dose).
        const own = coop.fighting(CHICKEN).player({ lastDamageTick: 0 });
        expect(startsInCombat(combat.params.parse(PARAMS), own.build())).toBe(true);
        expect(startsInCombat(combat.params.parse({ ...PARAMS, target: 'Goblin' }), own.build())).toBe(false);
    });

    test('starts with a target that faces the bot from afar, whoever its hits are laid to; not when another NPC or a player hit it', () => {
        // The Dagannoth mother three tiles off on the tick she changes form: no target of the bot's, hits laid to nobody.
        const starts = (by: number, type: 'npc' | 'other_player' = 'npc', away = 4) => {
            const s = coop
                .npc('Chicken', COOP.x + away, COOP.z, { index: 8, options: ['Attack'], attacking: true })
                .npc('Goblin', COOP.x + 5, COOP.z, { index: 55, options: ['Attack'] })
                .player({ inCombat: true, lastDamageTick: 0 })
                .build();
            const laid = { tick: 0, type: 'damage_taken' as const, damage: 1, targetType: 'player' as const };
            return startsInCombat(combat.params.parse(PARAMS), {
                ...s,
                combatEvents: [{ ...laid, sourceType: type, sourceIndex: by, targetIndex: -1 }],
            });
        };
        expect([-1, 8, 55].map(by => starts(by))).toEqual([true, true, false]);
        // A player's hit, whatever faces the bot.
        expect([4, 12].map(away => starts(1, 'other_player', away))).toEqual([false, false]);
        // Bob's own fight, and a neighbour the task did not choose, start none.
        const hitBy = (w: typeof coop) =>
            startsInCombat(combat.params.parse(PARAMS), w.player({ inCombat: true, lastDamageTick: 0 }).build());
        const at = { index: 8, options: ['Attack'] };
        const bobs = coop.otherPlayer('Bob', 1).npc('Chicken', COOP.x + 4, COOP.z, { ...at, attacking: true });
        expect(hitBy(bobs)).toBe(false);
        expect(hitBy(coop.npc('Goblin', COOP.x + 4, COOP.z, { ...at, attacking: true }))).toBe(false);
    });

    test('starts right after a kill, the next target yet to turn: hit by targets, or by one that is gone', () => {
        const GONE = 999;
        expect([startsHitBy(CHICKEN), startsHitBy(GONE), startsHitBy(GONE, CHICKEN)]).toEqual([true, true, true]);
        // another NPC's, or one no NPC is known to have dealt
        expect([startsHitBy(), startsHitBy(55), startsHitBy(CHICKEN, 55), startsHitBy(CHICKEN, -1)]).toEqual([
            false,
            false,
            false,
            false,
        ]);
    });

    test("a hit on an NPC is none on the bot: its own spell landing after a bite does not read as a player's", () => {
        // As recorded: the mother faces the bot from afar and hits it, and the last Wind Blast lands on her while the bot faces nobody.
        const s = coop
            .npc('Chicken', COOP.x + 12, COOP.z, { index: 8, options: ['Attack'], attacking: true })
            .player({ inCombat: true, lastDamageTick: 0 })
            .build();
        const splat = { tick: 0, type: 'damage_taken' as const, damage: 13 };
        const landed = { ...splat, sourceType: 'other_player' as const, targetType: 'npc' as const, targetIndex: 8 };
        const taken = { ...splat, sourceType: 'npc' as const, targetType: 'player' as const, targetIndex: -1 };
        const starts = (...by: number[]) =>
            startsInCombat(combat.params.parse(PARAMS), {
                ...s,
                combatEvents: [{ ...landed, sourceIndex: -1 }, ...by.map(i => ({ ...taken, sourceIndex: i }))],
            });
        expect([starts(-1), starts(8), starts(-1, 8)]).toEqual([true, true, true]);
    });

    test('starts at low HP against a target attacker: the low-HP guard eats during the run, no refusal', async () => {
        const hurt = attackedBy('Chicken', CHICKEN, 1, 4).inv('Shrimps', 3);
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: hurt.series(12, (f, i) =>
                i >= 8 ? f.fighting(false).skill('Attack', 1, 25) : f.player({ lastDamageTick: 0, hp: i >= 2 ? 8 : 4 }),
            ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends[0]).toBe('Eat Shrimps');
    });

    test('food given as one string is the same as a one-item list', async () => {
        const hurt = attackedBy('Chicken', CHICKEN, 1, 4).inv('Shrimps', 3);
        const r = await simulate(combat, {
            params: { ...PARAMS, food: 'Shrimps' },
            timeline: hurt.series(12, (f, i) =>
                i >= 8 ? f.fighting(false).skill('Attack', 1, 25) : f.player({ lastDamageTick: 0, hp: i >= 2 ? 8 : 4 }),
            ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends[0]).toBe('Eat Shrimps');
    });

    test('at low HP with no food the run starts and the guard ends it (no "in combat" refusal)', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: attackedBy('Chicken', CHICKEN, 1, 4).series(6, f => f.player({ lastDamageTick: 0, hp: 4 })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).not.toStartWith('in combat at');
        expect(r.result.reason).toContain('no food');
    });

    test('starts when one of several attackers is a target, though another is stronger than the bot', async () => {
        const mixed = attackedBy('Chicken', CHICKEN, 1).npc('Hill giant', COOP.x - 1, COOP.z, {
            index: 21,
            options: ['Attack'],
            attacking: true,
            combatLevel: 28,
        });
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: mixed.series(10, (f, i) =>
                i >= 6 ? f.fighting(false).skill('Attack', 1, 25) : f.player({ lastDamageTick: 0 }),
            ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(attacked(r)[0]).toBe(CHICKEN);
    });

    test('a stale inCombat flag (no target, last hit 17 ticks ago, nobody attacking) does not refuse', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: chickenAt(base)
                .player({ inCombat: true, lastDamageTick: 0 })
                .tick(17)
                .series(10, (f, i) => (i >= 6 ? f.fighting(false).skill('Attack', 1, 25) : f.fighting(false))),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(attacked(r)[0]).toBe(CHICKEN);
    });

    test('an unknown attacker (hit just now, none beside the bot) is refused', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: base.player({ inCombat: true, lastDamageTick: 0 }).tick(5).series(3),
        });
        expect(r.result.reason).toStartWith('in combat at');
    });
});

describe('combat: guards mid-fight', () => {
    test('low HP mid-fight: the low-HP guard eats first, the eat step tops up to eatBelow', async () => {
        // HP drops to 4 of 10 on tick 4: under half, so the guard eats (+1 to 5), then the eat step (+1 to 6).
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: kill(coop.inv('Shrimps', 3), 30, 15, (w, i) => (i >= 4 ? w.player({ hp: 4 }) : w)),
            react: healing(1),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK, 'Eat Shrimps', 'Eat Shrimps']);
        // The guard runs inside the cancelled fight wait, so it shows as its log, not as a step.
        const order = r.events.flatMap(e =>
            e.type === 'step'
                ? [String(e.step)]
                : e.type === 'log' && String(e.msg).startsWith('low hp')
                  ? [String(e.msg)]
                  : [],
        );
        expect(order).toEqual(['fight', 'low hp: hp 4/10 at (3231,3295): ate Shrimps, +1 hp', 'eat', 'fight']);
        expect(r.result.stepRuns['interrupt:low-hp']).toBe(1);
    });

    test('HP under eatBelow but over half: only the eat step eats, and the fight goes on', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: kill(coop.inv('Shrimps', 2), 30, 15, (w, i) => (i >= 4 ? w.player({ hp: 5 }) : w)),
            react: healing(3),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK, 'Eat Shrimps']);
        expect(r.result.stepRuns).toEqual({ fight: 3, eat: 1 });
    });

    test('three failed eats in a row fail the run with the last reason', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: coop.player({ hp: 5 }).inv('Shrimps', 1, { options: [] }).series(1),
        });
        expect(r.result.reason).toBe('eat: could not eat Shrimps: No eat/drink option on Shrimps');
        expect(r.result.stepRuns).toEqual({ eat: 3 });
    });

    test('a level-up dialog mid-fight is cleared and the kill still counts', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: kill(coop, 20, 8, (w, i) => (i === 4 ? w.dialog({ options: ['Click here to continue'] }) : w)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK, 'continue dialog']);
        expect(logged(r)).toEqual([]);
    });

    test('death mid-fight fails the run', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: kill(coop, 20, 20, (w, i) =>
                i === 5 ? w.player({ hp: 0 }).message('Oh dear, you are dead!') : w,
            ),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^interrupt:death: died near \(3231,3295\), respawned at/);
        expect(r.result.code).toBe('died');
    });
});

describe('combat: style and equipment', () => {
    test('a skill at 99 is left for the next of `thenSkills` that is not, and is kept when all are', async () => {
        const params = { ...PARAMS, skill: 'Attack', allowMaxed: true, thenSkills: ['Strength', 'Attack', 'Defence'] };
        const styled = (attack: number, strength: number) => {
            const w = coop.skill('Attack', 99, attack).skill('Strength', 99, strength).skill('Defence', 99, MAX_XP);
            return simulate(combat, {
                params,
                timeline: kill(w, 20, 8, x => x.combatStyle(1)).map((s, i) =>
                    i === 1 ? world(s).combatStyle(1).build() : s,
                ),
                stops: xp(25),
            });
        };
        expect((await styled(MAX_XP, 900_000)).sends[0]).toBe('combat style Kick');
        expect((await styled(900_000, 900_000)).sends[0]).toBe(ATTACK);
        expect((await styled(MAX_XP, MAX_XP)).sends[0]).toBe(ATTACK);
    });

    test('sets the style that trains the skill before fighting', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, skill: 'Strength' },
            timeline: kill(coop, 20, 8, w => w.combatStyle(1)).map((s, i) =>
                i === 1 ? world(s).combatStyle(1).build() : s,
            ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual(['combat style Kick', ATTACK]);
        expect(logged(r)).toEqual(['combat style Kick (Aggressive) for Strength']);
    });

    test('a style that never takes fails after three tries', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, skill: 'Defence' }, timeline: coop.series(1) });
        expect(r.result.reason).toBe('set-style: could not set combat style Block for Defence');
        expect(r.sends).toEqual(Array<string>(3).fill('combat style Block'));
    });

    test('a weapon with no style for the skill fails at once', async () => {
        const stabOnly = [{ index: 0, name: 'Stab', type: 'Accurate', trainsSkills: ['Attack'], damageType: 'Stab' }];
        const r = await simulate(combat, {
            params: { ...PARAMS, skill: 'Defence' },
            timeline: coop.combatStyle(0, stabOnly).series(1),
        });
        expect(r.result.reason).toBe('set-style: no combat style trains Defence with current weapon');
    });

    test('a style list that never loads fails after three looks', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: coop.combatStyle(0, [], false).series(1) });
        expect(r.result.reason).toBe('set-style: combat style list never loaded');
        expect(r.result.stepRuns).toEqual({ 'set-style': 3 });
    });

    const sword = { options: [{ text: 'Wield', opIndex: 2 }] };
    const armed = coop.equipment({ name: 'Bronze sword' });

    test('wields the weapon from the inventory before fighting', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, weapon: 'Bronze sword' },
            timeline: [coop.inv('Bronze sword', 1, sword).build(), ...kill(armed).slice(1)],
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual(['Wield Bronze sword', ATTACK]);
        expect(r.steps).toEqual(['equip', 'fight']);
    });

    test('an intent is the best held one the bot can wield, whichever it is', async () => {
        const axes = coop.inv('Bronze axe', 1, { ...sword, id: 1351 }).inv('Rune axe', 1, { ...sword, id: 1359 });
        const wielding = coop.equipment({ name: 'Bronze axe', id: 1351 }).inv('Rune axe', 1, { ...sword, id: 1359 });
        const params = { ...PARAMS, weapon: { best: 'axe' } };
        const r = await simulate(combat, {
            params,
            timeline: [axes.build(), ...kill(wielding).slice(1)],
            stops: xp(25),
        });
        expect(r.sends).toEqual(['Wield Bronze axe', ATTACK]);
        expect(await refusal(coop, params)).toBe('preflight: no axe held that the bot can wield');
    });

    /** The unstrung bow shares the strung one's name and has no Wield option; it sits first in the pack. */
    const bowsWorld = (strung: boolean) => {
        const w = coop.build();
        const inventory = [
            { slot: 0, id: 72, name: 'Magic shortbow', count: 1, optionsWithIndex: [] },
            ...(strung
                ? [{ slot: 1, id: 861, name: 'Magic shortbow', count: 1, optionsWithIndex: sword.options }]
                : []),
        ];
        return { ...w, inventory };
    };

    test('with a staff in hand and a better melee weapon carried, wields it though no weapon is named', async () => {
        const trained = coop.skill('Attack', 5, 0);
        const held = trained
            .equipment({ name: 'Dramen staff', id: 772 })
            .inv('Steel scimitar', 1, { ...sword, id: 1325 });
        const armedHeld = trained
            .equipment({ name: 'Steel scimitar', id: 1325 })
            .inv('Dramen staff', 1, { ...sword, id: 772 });
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: [held.build(), ...kill(armedHeld).slice(1)],
            stops: xp(25),
        });
        expect(r.sends).toEqual(['Wield Steel scimitar', ATTACK]);
    });

    test('with a staff asked for in `wear`, leaves it in hand over a better weapon carried', async () => {
        const held = coop
            .skill('Attack', 5, 0)
            .equipment({ name: 'Staff of air', id: 1381 })
            .inv('Steel scimitar', 1, { ...sword, id: 1325 });
        const r = await simulate(combat, {
            params: { ...PARAMS, wear: ['Staff of air'] },
            timeline: kill(held),
            stops: xp(25),
        });
        expect(r.sends).toEqual([ATTACK]);
    });

    test('with an unstrung and a strung bow of one name, wields the strung one', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, weapon: 'Magic shortbow' },
            timeline: [bowsWorld(true), ...kill(coop.equipment({ name: 'Magic shortbow', id: 861 })).slice(1)],
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.commands[0]).toMatchObject({ action: { type: 'useInventoryItem', slot: 1 } });
    });

    test('with only the unstrung bow, preflight refuses it and sends nothing', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, weapon: 'Magic shortbow' },
            timeline: [bowsWorld(false), { ...bowsWorld(false), tick: 1 }],
        });
        expect(r.result.reason).toBe(
            'preflight: Magic shortbow in the inventory is unstrung (no Wield option) and none is worn',
        );
        expect(r.sends).toEqual([]);
    });

    test('a `wear` item with no equip option fails at once and sends nothing', async () => {
        const w = coop.inv('Rope', 1, { id: 954, options: [] });
        const r = await simulate(combat, {
            params: { ...PARAMS, wear: ['Rope'] },
            timeline: [w.build(), w.tick(1).build()],
        });
        expect(r.result.reason).toBe(
            'equip: cannot equip Rope: No equip option on Rope: it cannot be worn (an unstrung bow shares its name with the strung one)',
        );
        expect(r.sends).toEqual([]);
    });

    test('a weapon that never wields fails after three tries', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, weapon: 'Bronze sword' },
            timeline: coop.inv('Bronze sword', 1, sword).series(1),
        });
        expect(r.result.reason).toBe('equip: cannot equip Bronze sword: Failed to equip Bronze sword');
        expect(r.sends).toEqual(Array<string>(3).fill('Wield Bronze sword'));
    });
});

/** Nine feathers on the nine tiles around the chicken's. */
const nineFeathers = (w: World) => {
    let ground = w;
    for (let i = 0; i < 9; i++)
        ground = ground.ground('Feather', COOP.x + (i % 3), COOP.z - 1 + Math.floor(i / 3), 1, { id: FEATHER });
    return ground;
};

describe('combat: bones and loot', () => {
    const bury = { options: [{ text: 'Bury', opIndex: 1 }] };

    test('buries bones, then fights', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, buryBones: true },
            timeline: [coop.inv('Bones', 1, bury).build(), ...kill(coop).slice(1)],
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual(['Bury Bones', ATTACK]);
    });

    test('big bones (a giant drops them) are picked up and buried like bones', async () => {
        const picked = await simulate(combat, {
            params: { ...PARAMS, buryBones: true },
            timeline: killedThenDrop(w => w.ground('Big bones', COOP.x + 1, COOP.z + 1, 1, { id: 532 })),
            respond: a => (a.type === 'pickupItem' ? { success: false, message: 'stop here' } : undefined),
        });
        expect(picked.sends).toContain('take Big bones');
        const buried = await simulate(combat, {
            params: { ...PARAMS, buryBones: true },
            timeline: [coop.inv('Big bones', 1, bury).build(), ...kill(coop).slice(1)],
            stops: xp(25),
        });
        expect(buried.sends).toEqual(['Bury Big bones', ATTACK]);
    });

    test('baby dragon and dragon bones are picked up and buried', async () => {
        for (const name of ['Babydragon bones', 'Dragon bones']) {
            const picked = await simulate(combat, {
                params: { ...PARAMS, buryBones: true },
                timeline: killedThenDrop(w => w.ground(name, COOP.x + 1, COOP.z + 1, 1, { id: 534 })),
                respond: a => (a.type === 'pickupItem' ? { success: false, message: 'stop here' } : undefined),
            });
            expect(picked.sends).toContain(`take ${name}`);
            const buried = await simulate(combat, {
                params: { ...PARAMS, buryBones: true },
                timeline: [coop.inv(name, 1, { ...bury, id: 534 }).build(), ...kill(coop).slice(1)],
                stops: xp(25),
            });
            expect(buried.sends).toEqual([`Bury ${name}`, ATTACK]);
        }
    });

    test('without `buryBones` the step decides without the state: a replayed fight meets no read its recording lacks', () => {
        const step = combat.steps.find(s => s.name === 'bury-bones')!;
        const ctx = {
            params: { ...PARAMS, buryBones: false },
            state: () => {
                throw new Error('state read');
            },
        } as unknown as Parameters<typeof step.when>[0];
        expect(step.when(ctx)).toBe(false);
    });

    test('bones that never bury fail after three tries', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, buryBones: true },
            timeline: coop.inv('Bones', 1, bury).series(1),
        });
        expect(r.result.reason).toBe('bury-bones: bones did not bury');
        expect(r.sends).toEqual(Array<string>(3).fill('Bury Bones'));
    });

    test('bones without a Bury option fail at once', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, buryBones: true },
            timeline: coop.inv('Bones', 1).series(1),
        });
        expect(r.result.reason).toBe('bury-bones: bones have no Bury option');
    });

    test('loot dropped mid-fight waits until the fight is over', async () => {
        let inCombatAtPickup: boolean | undefined;
        const driver: TimelineDriver = new TimelineDriver(
            // Feathers drop on tick 4, mid-fight; the kill is on tick 8, a second kill's xp on tick 14.
            kill(coop, 20, 8, (w, i) => (i >= 4 ? feathersDropped(w) : w)).map((s, i) => {
                if (i >= 14) return world(s).inv('Feather', 5, { id: FEATHER }).skill('Attack', 1, 50).build();
                if (i >= 10) return world(s).inv('Feather', 5, { id: FEATHER }).build();
                return i >= 8 ? feathersDropped(world(s)).build() : s;
            }),
            {
                respond: a => {
                    if (a.type === 'pickupItem') inCombatAtPickup = driver.state().player?.combat.inCombat;
                    return undefined;
                },
            },
        );
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            driver,
            stops: xp(50),
        });
        expect(r.sends).toEqual([ATTACK, 'take Feather', ATTACK]);
        expect(inCombatAtPickup).toBe(false);
        expect(r.steps).toEqual(['fight', 'loot', 'fight']);
        expect(r.result.inventoryDelta).toEqual({ Feather: 5 });
    });

    test('loot that fails is skipped, and nine failures in a row fail the run', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: killedThenDrop(nineFeathers),
            respond: a => (a.type === 'pickupItem' ? { success: false, message: 'not connected' } : undefined),
        });
        expect(r.result.reason).toBe('loot: looting keeps failing (last: not connected)');
        expect(r.sends.filter(s => s === 'take Feather')).toHaveLength(9);
        expect(logged(r)).toEqual(Array<string>(9).fill('[loot-skip] Feather: pickup failed: not connected'));
    });
});

/** Where the k-th chicken stands: a second set of nine tiles after the ninth, as a pile that left view is not new within a grace. */
const chickenSpot = (k: number) => ({ x: COOP.x + 1 + 3 * Math.floor(k / 9), z: COOP.z });

/** The k-th feather's own tile, within one of where its chicken stands. */
const tile = (k: number) => {
    const c = chickenSpot(k);
    return { x: c.x + (k % 3) - 1, z: c.z + (Math.floor(k / 3) % 3) - 1 };
};

/** Ticks per feather in `spaced`: the chicken is fought on ticks 1 to 4 (long enough that no idle wait skips the fight) and the feather lies on the rest. */
const PERIOD = 10;

/** One kill and its feather per PERIOD ticks, each feather on its own tile; with `gained`, a feather is in the inventory after that one. */
const spaced = (items: number, gained?: { k: number }) =>
    base.series(items * PERIOD + 90, (w, i) => {
        const k = Math.floor(i / PERIOD);
        const phase = i % PERIOD;
        let out = w;
        if (gained && i > gained.k * PERIOD + 9) out = out.inv('Feather', 1, { id: FEATHER });
        if (k >= items) return out;
        if (phase < 5) return chickenAt(phase >= 1 ? out.fighting(CHICKEN) : out, chickenSpot(k).x, chickenSpot(k).z);
        const t = tile(k);
        return out.ground('Feather', t.x, t.z, 1, { id: FEATHER });
    });

describe('combat: loot failure limits', () => {
    test('failures separated by gaps in loot still reach the limit', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: spaced(12),
            respond: a => (a.type === 'pickupItem' ? { success: false, message: 'not connected' } : undefined),
        });
        expect(r.result.reason).toBe('loot: looting keeps failing (last: not connected)');
        expect(r.sends.filter(s => s === 'take Feather')).toHaveLength(9);
    });

    test('a successful pickup resets the count', async () => {
        const winner = tile(8);
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], respawnWaitTicks: 500 },
            timeline: spaced(17, { k: 8 }),
            react: walking(),
            stops: [{ kind: 'ticks', amount: 17 * PERIOD }] as unknown as StopCondition[],
            respond: a =>
                a.type === 'pickupItem' && !(a.x === winner.x && a.z === winner.z)
                    ? { success: false, message: 'not connected' }
                    : undefined,
        });
        expect(r.sends.filter(s => s === 'take Feather').length).toBeGreaterThanOrEqual(17);
        expect(r.result.reason).not.toContain('looting keeps failing');
    });

    test('a skipped item is lootable again after the skip window', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: killedThenDrop(feathersDropped, 6, 120),
            respond: a => (a.type === 'pickupItem' ? { success: false, message: 'not connected' } : undefined),
        });
        expect(r.sends.filter(s => s === 'take Feather').length).toBeGreaterThanOrEqual(2);
    });
});

/** Chicken 5 is fought on ticks 2-5; on tick 6 it is gone, its feathers lie on its tile, and the bot is already fighting chicken 6. */
const attackingNeighbour = (w: World) =>
    w.npc('Chicken', COOP.x, COOP.z + 1, { index: 6, options: ['Attack'], attacking: true });
const retaliated = () =>
    base.series(40, (w, i) => {
        if (i < 2) return chickenAt(w);
        if (i < 6) return attackingNeighbour(chickenAt(w.fighting(CHICKEN)));
        return feathersDropped(attackingNeighbour(w.fighting(6).player({ hp: 10 - (i % 2) })));
    });

/**
 * Chicken 5 shows 0 HP on ticks 6-8 while the bot already fights chicken 6, then leaves the list on tick 9, leaving
 * `drop`; `hp` is the bot's from tick 7 on.
 */
const lateDrop = (drop: (w: World) => World, hp = 10) =>
    base.inv('Shrimps', 1).series(40, (w, i) => {
        if (i < 2) return chickenAt(w);
        if (i < 6) return chickenAt(w.fighting(CHICKEN));
        const next = attackingNeighbour(w.fighting(6).player({ hp: i < 7 ? 10 : hp - (i % 2) }));
        if (i < 9) return chickenAt(next, COOP.x + 1, COOP.z, { healthPercent: 0 });
        // The XP the stop waits for, long after the step is over.
        return drop(i < 20 ? next : next.skill('Attack', 1, 25));
    });
const runLate = (timeline: BotWorldState[]) =>
    simulate(combat, {
        params: { ...PARAMS, loot: ['Feather'], food: ['Shrimps'], eatBelow: 0.6 },
        timeline,
        react: healing(3),
        stops: xp(25),
    });
const firstSendOf = (r: Simulation, type: string) =>
    r.commands.flatMap((c, i) => (c.type === 'send' && c.action.type === type ? [i] : []))[0];

describe('combat: takeDrop', () => {
    const stops = [{ kind: 'ticks', amount: 30 }] as unknown as StopCondition[];

    test("takes the kill's drop while the bot is already fighting the next NPC", async () => {
        const r = await simulate(combat, { params: { ...PARAMS, loot: ['Feather'] }, timeline: retaliated(), stops });
        expect(r.sends).toContain('take Feather');
        expect(r.steps).toContain('kill-drop');
    });

    test('off: the drop waits until nothing fights', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], takeDrop: false },
            timeline: retaliated(),
            stops,
        });
        expect(r.sends).not.toContain('take Feather');
    });

    test('waits for a drop that has not shown yet while another NPC attacks, and takes it from kill-drop', async () => {
        const r = await runLate(lateDrop(feathersDropped));
        expect(r.sends).toContain('take Feather');
        // The bot fights throughout, so `loot` cannot be what took it.
        expect(r.steps).toContain('kill-drop');
        expect(r.steps).not.toContain('loot');
        expect(r.steps.filter(s => s === 'kill-drop')).toHaveLength(1);
    });

    test('a kill that drops nothing wanted ends the step and the fight goes on', async () => {
        const r = await runLate(lateDrop(w => w));
        expect(r.sends).not.toContain('take Feather');
        expect(r.steps.filter(s => s === 'kill-drop')).toHaveLength(1);
        expect(r.steps.at(-1)).toBe('fight');
        expect(r.result).toMatchObject({ status: 'done' });
    });

    test('HP falling to eatBelow during the wait is eaten for, and the drop still taken', async () => {
        const r = await runLate(lateDrop(feathersDropped, 5));
        expect(firstSendOf(r, 'useInventoryItem')).toBeDefined();
        expect(firstSendOf(r, 'pickupItem')).toBeDefined();
    });
});

/** One kill per PERIOD ticks as in `spaced`, but every pile stays; `name(k)` is what kill `k` drops. */
const piling = (kills: number, name: (k: number) => string, length: number) =>
    base.series(length, (w, i) => {
        const k = Math.floor(i / PERIOD);
        let out = i > 9 ? w.inv('Feather', 1, { id: FEATHER }) : w;
        for (let j = 0; j <= Math.min(k, kills - 1); j++) {
            if (j === k && i % PERIOD < 5) break;
            const t = tile(j);
            if (j > 0) out = out.ground(name(j), t.x, t.z, 1, { id: name(j) === 'Feather' ? FEATHER : 995 });
            else if (i <= 9) out = out.ground(name(j), t.x, t.z, 1, { id: FEATHER });
        }
        if (k < kills && i % PERIOD < 5) {
            const c = chickenSpot(k);
            return chickenAt(i % PERIOD >= 1 ? out.fighting(CHICKEN) : out, c.x, c.z);
        }
        return out;
    });

/** The first pickup lands, every later one is refused. */
const refuseAfterFirst = () => {
    let takes = 0;
    return (a: { type: string }) =>
        a.type === 'pickupItem' && ++takes > 1 ? { success: false, message: 'not connected' } : undefined;
};

describe('combat: a failing item is given up', () => {
    test('after nine failures the fight goes on and the RESULT says which item was left', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: piling(13, () => 'Feather', 180),
            react: walking(),
            respond: refuseAfterFirst(),
        });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(r.sends.filter(s => s === 'take Feather')).toHaveLength(10);
        expect(r.result.diagnostics?.lootGivenUp).toEqual({ Feather: 1 });
        expect(r.result.warnings?.join()).toContain('lootGivenUp');
        expect(logged(r)).toContainEqual(expect.stringContaining('9 pickups in a row failed'));
    });

    test('nine more failures with nothing picked up since end the run loot-failing', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather', 'Coins'] },
            timeline: piling(19, k => (k < 10 ? 'Feather' : 'Coins'), 250),
            react: walking(),
            respond: refuseAfterFirst(),
        });
        expect(r.result.code).toBe('loot-failing');
        expect(r.result.reason).toContain('looting keeps failing (last: not connected)');
    });
});

/** A chicken fought from tick 2 on is gone at tick 10, its HP by tick as `hp` says; the ticks of `unseen` nobody saw. */
const killsWith = async (hp: (i: number) => number, unseen: number[] = []) => {
    const r = await simulate(combat, {
        params: { ...PARAMS, kills: 1 },
        timeline: base
            .series(80, (w, i) => {
                if (i >= 10) return w;
                const foe = chickenAt(w, COOP.x + 1, COOP.z, { hp: hp(i), maxHp: 90 });
                return i >= 2 ? foe.fighting(CHICKEN) : foe;
            })
            .filter((_, i) => !unseen.includes(i)),
    });
    return [r.result.status, r.result.diagnostics?.kills];
};

describe('combat: what is a kill', () => {
    test('one that goes at 0 HP, not one that goes with HP left', async () => {
        expect(await killsWith(i => (i < 8 ? 20 : 0))).toEqual(['done', 1]);
        expect(await killsWith(() => 21)).toEqual(['failed', 0]);
    });

    test('one whose last ticks nobody saw', async () => {
        expect(await killsWith(() => 21, [8, 9])).toEqual(['done', 1]);
    });

    /** What the bot is doing as the chicken goes: the run's params, the bot on each tick, and what its acts bring. */
    type Wait = { params?: object; on?: (w: World, i: number) => World; react?: TimelineOptions['react'] };
    const waits: Record<string, () => Wait> = {
        'an attack is not answered': () => ({ react: () => undefined }),
        'it waits after a refused attack': () => ({ react: unreachable }),
        'a cast and the delay after it run': () => ({
            params: MAGIC_PARAMS,
            on: (w: World, i: number) =>
                w
                    .inv('Air rune', 90)
                    .inv('Mind rune', 90)
                    .skill('Magic', 1, 5 * Math.floor(i / 5)),
        }),
        'it eats': () => ({
            params: { food: ['Shrimps'] },
            on: (w, i) => w.inv('Shrimps', 5).player({ hp: i < 4 ? 10 : 3, maxHp: 10 }),
        }),
    };
    for (const [when, how] of Object.entries(waits))
        test(`gone while ${when}: a kill only when it was seen dead, whichever tick that is`, async () => {
            const { params, on = w => w, react } = how();
            const kills = async (gone: number, hp: number) => {
                const timeline = base.series(60, (w, i) => {
                    const bot = on(i >= 2 && i < 4 ? w.fighting(CHICKEN) : w, i);
                    const last = { hp: i === gone - 1 ? hp : 3, maxHp: 3 };
                    return i < gone ? chickenAt(bot, COOP.x + 1, COOP.z, last) : bot;
                });
                const r = await simulate(combat, { params: { ...PARAMS, ...params, kills: 1 }, timeline, react });
                return r.result.diagnostics?.kills;
            };
            for (let gone = 6; gone < 13; gone++) {
                expect(await kills(gone, 3), `alive, gone at ${gone}`).toBe(0);
                expect(await kills(gone, 0), `dead, gone at ${gone}`).toBe(1);
            }
        });
});

describe('combat: the fight clock', () => {
    test('a counted kill ends the clock, so a fight auto-retaliate starts next is timed afresh', () => {
        // Chicken 5 is gone and the bot is out of combat: settled with no look at the next fight in between.
        const state = base.build();
        const memory = { fightTarget: { index: CHICKEN, name: 'Chicken' }, fightStartedAtTick: 1, kills: 0 };
        settleKill({ memory, params: PARAMS, state: () => state } as unknown as Ctx);
        expect(memory).toEqual({ fightTarget: null as never, fightStartedAtTick: null as never, kills: 1 });
    });
});

const refusal = refusalReason(combat, PARAMS);

describe('combat: preflight', () => {
    test('needs the weapon and shield worn or carried', async () => {
        expect(await refusal(coop, { ...PARAMS, weapon: 'Bronze sword' })).toBe(
            'preflight: Bronze sword is neither worn nor in the inventory',
        );
        expect(
            await refusal(coop.equipment({ name: 'Bronze sword' }), {
                ...PARAMS,
                weapon: 'Bronze sword',
                shield: 'Wooden shield',
            }),
        ).toBe('preflight: Wooden shield is neither worn nor in the inventory');
    });

    test('refuses a target above the level limit, capped without food', async () => {
        const strong = chickenAt(base, COOP.x + 1, COOP.z, { combatLevel: 7 });
        expect(await refusal(strong)).toBe(
            'preflight: Chicken is level 7, above the limit 5 (combat 3 + 5, capped at 5 without food)',
        );
        expect(await refusal(strong, { ...PARAMS, maxLevelGap: 2, food: ['Shrimps'] })).toBe(
            'preflight: Chicken is level 7, above the limit 5 (combat 3 + 2, capped at 5 without food)',
        );
        const fed = chickenAt(base.inv('Shrimps', 1), COOP.x + 1, COOP.z, { combatLevel: 9 });
        expect(await refusal(fed, { ...PARAMS, food: ['Shrimps'] })).toBe(
            'preflight: Chicken is level 9, above the limit 8 (combat 3 + 5)',
        );
    });

    test('refuses a maxed melee or ranged skill unless allowMaxed', async () => {
        const maxed = base.skill('Strength', 99, 998_458);
        for (const skill of ['Strength', 'Attack', 'Defence'] as const) {
            const w = base.skill(skill, 99, 998_458);
            expect(await refusal(w, { ...PARAMS, skill })).toBe(
                `preflight: ${skill} is level 99; pick an unmaxed skill (allowMaxed: true to override)`,
            );
        }
        expect(await refusal(maxed, { ...PARAMS, skill: 'Strength', allowMaxed: true })).not.toContain('is 99');
        expect(await refusal(maxed, PARAMS)).not.toContain('is 99');
        expect(await refusal(base.skill('Strength', 98, 900_000), { ...PARAMS, skill: 'Strength' })).not.toContain(
            'is 99',
        );
    });

    test('refuses an area reaching the Wilderness', async () => {
        expect(await refusal(coop, { ...PARAMS, area: { x: 3100, z: 3530, radius: 5 } })).toBe(
            'preflight: area (3100,3530) radius 5 reaches the Wilderness',
        );
    });
});

/** A run from `at` with no target anywhere. */
const emptyFrom = (at: { x: number; z: number }, params: object, over: Partial<Parameters<typeof simulate>[1]> = {}) =>
    simulate(combat, {
        params: { ...PARAMS, respawnWaitTicks: 0, ...params },
        timeline: world().player({ at }).skill('Attack', 1, 0).combatStyle(0).series(1),
        react: walking(),
        ...over,
    });
/** Tiles from `a` to where the run ended. */
const movedTo = (r: Simulation, a: { x: number; z: number }) => {
    const { worldX, worldZ } = r.driver.state().player!;
    return Math.max(Math.abs(worldX - a.x), Math.abs(worldZ - a.z));
};

describe('combat: return to area', () => {
    test('outside the area walks back before fighting', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, area: { x: 3300, z: 3300, radius: 4 } },
            timeline: coop.series(3),
            pathfinder: noRoute,
        });
        expect(r.steps[0]).toBe('return-to-area');
        expect(r.sends).toEqual([]);
    });

    describe('begun at the edge with no target in view', () => {
        // beside the south Hellhound room, beside the bears east of Falador, and inside the bears' but out of sight of their middle
        const hounds = { x: 2870, z: 9824, radius: 10 };
        const bears = { x: 2973, z: 3488, radius: 26 };
        const beside = { x: 2874, z: 9835 };
        for (const [name, at, area] of [
            ['two tiles outside', beside, hounds],
            ['two tiles outside a wide one', { x: 2945, z: 3488 }, bears],
            ['inside, its middle out of sight', { x: 2950, z: 3488 }, bears],
        ] as const)
            test(`${name}: it walks to the middle, and waits there`, async () => {
                const r = await emptyFrom(at, { area });
                expect(movedTo(r, area)).toBeLessThanOrEqual(3);
                expect(r.steps).not.toContain('return-to-area');
                expect(r.result.code).toBe('nothing-reached');
            });

        test('a middle no walk reaches is tried once, then it waits where it is', async () => {
            const r = await emptyFrom(beside, { area: hounds }, { pathfinder: noRoute });
            expect(movedTo(r, beside)).toBe(0);
            expect(logged(r).filter(l => l.startsWith('walk to area'))).toHaveLength(1);
            expect(r.result.code).toBe('nothing-reached');
        });

        test('it stays where the middle is in sight, and where it fights from a distance', async () => {
            const inside = { x: hounds.x + 8, z: hounds.z };
            expect(movedTo(await emptyFrom(inside, { area: hounds }), inside)).toBe(0);
            const archer = world()
                .player({ at: beside })
                .equipment({ name: 'Shortbow', id: 841 }, { name: 'Bronze arrow', id: 882, count: 50 });
            const shoots = { skill: 'Ranged', weapon: 'Shortbow', ammo: 'Bronze arrow', area: hounds };
            const r = await emptyFrom(beside, shoots, { timeline: archer.skill('Ranged', 1, 0).series(1) });
            expect(r.result.code).toBe('nothing-reached');
            expect(movedTo(r, beside)).toBe(0);
        });

        test('nor does it leave its place after a fight there', async () => {
            const edge = { x: COOP.x + AREA.radius + 1, z: COOP.z };
            const w = chickenAt(world().player({ at: edge }).skill('Attack', 1, 0).combatStyle(0), edge.x - 1);
            const timeline = kill(w).map(s => (s.tick >= 6 ? { ...s, nearbyNpcs: [] } : s));
            const r = await emptyFrom(edge, {}, { timeline });
            expect(r.sends).toEqual([ATTACK]);
            expect(movedTo(r, edge)).toBe(0);
        });
    });
});

describe('combat: targetRange visible', () => {
    const VISIBLE = { ...PARAMS, targetRange: 'visible' };
    /** The bot stands in the coop; the only chicken is 12 tiles away, beyond the area (radius 8). */
    const outside = chickenAt(base, COOP.x + 12, COOP.z);

    test('a chicken in view beyond the area is attacked; the default mode ignores it', async () => {
        const seen = await simulate(combat, {
            params: VISIBLE,
            timeline: kill(outside),
            react: walking(),
            stops: xp(25),
        });
        expect(seen.result.reason).toBe('reached +25 Attack xp');
        expect(seen.sends).toEqual([ATTACK]);
        const ignored = await simulate(combat, { params: PARAMS, timeline: outside.series(1) });
        expect(ignored.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(ignored.sends).toEqual([]);
    });

    test('the nearest visible target wins, in or out of the area', async () => {
        const w = outside.npc('Chicken', COOP.x - 4, COOP.z, { index: 11, options: ['Attack'] });
        const r = await simulate(combat, { params: VISIBLE, timeline: kill(w), react: walking(), stops: xp(25) });
        const targets = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [],
        );
        expect(targets).toEqual([11]);
    });

    test('still free and reachable only', async () => {
        const w = base
            .npc('Chicken', COOP.x + 12, COOP.z, { index: 9, options: ['Attack'], inCombat: true })
            .npc('Chicken', COOP.x + 13, COOP.z, { index: 10, options: ['Attack'], reachable: false });
        const r = await simulate(combat, { params: VISIBLE, timeline: w.series(1) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in view');
        expect(r.sends).toEqual([]);
    });

    describe('the Wilderness', () => {
        const EDGE = { x: 3100, z: 3490 };
        const edgeParams = { target: 'Chicken', targetRange: 'visible', area: { ...EDGE, radius: 4 } };
        const edge = world().player({ at: EDGE }).skill('Attack', 1, 0).combatStyle(0);

        test('a target inside it, or within three tiles of it, is never picked', async () => {
            for (const z of [3522, 3518]) {
                const w = edge.npc('Chicken', EDGE.x, z, { index: CHICKEN, options: ['Attack'] });
                const r = await simulate(combat, { params: edgeParams, timeline: w.series(1), react: walking() });
                expect(r.result.reason).toBe('fight: no free reachable Chicken in view');
                expect(r.sends).toEqual([]);
            }
        });

        test('a target further from it is picked', async () => {
            const w = edge.npc('Chicken', EDGE.x, 3512, { index: CHICKEN, options: ['Attack'] });
            const r = await simulate(combat, {
                params: edgeParams,
                timeline: w.series(1),
                react: walking(),
                respond: a => (a.type === 'interactNpc' ? { success: false, message: 'stop' } : undefined),
            });
            expect(withoutInterim(r.sends)[0]).toBe(`walk to (${EDGE.x}, 3512)`);
        });

        test('an attacker beside it is still fought back, while a free one there is refused', async () => {
            const z = 3518;
            const npcs = (w: World) =>
                w
                    .npc('Chicken', EDGE.x, z, { index: 7, options: ['Attack'] })
                    .npc('Chicken', EDGE.x + 1, z, { index: 6, options: ['Attack'], attacking: true, inCombat: true });
            const r = await simulate(combat, {
                params: { ...edgeParams, area: { ...EDGE, z: 3512, radius: 4 } },
                // Hit on tick 0 but not yet in combat, as the engine requires to start.
                timeline: npcs(edge.player({ at: { x: EDGE.x, z: 3516 }, lastDamageTick: 0 })).series(8),
                react: walking(),
                respond: a => (a.type === 'interactNpc' ? { success: false, message: 'stop' } : undefined),
            });
            expect(attacked(r)[0]).toBe(6);
        });

        test('loot beside it is not picked up', async () => {
            const w = edge.ground('Feather', EDGE.x, 3519, 1, { id: FEATHER });
            const r = await simulate(combat, { params: { ...edgeParams, loot: ['Feather'] }, timeline: w.series(1) });
            expect(r.sends).toEqual([]);
        });
    });

    describe('return to area', () => {
        const FAR = { x: COOP.x + 40, z: COOP.z };
        const away = world().player({ at: FAR }).skill('Attack', 1, 0).combatStyle(0);

        test('walks back when no target is in view', async () => {
            const r = await simulate(combat, {
                params: VISIBLE,
                timeline: away.series(3),
                pathfinder: noRoute,
            });
            expect(r.steps[0]).toBe('return-to-area');
        });

        test('does not walk back while a target is in view; the default mode does', async () => {
            const w = chickenAt(away, FAR.x + 6, FAR.z);
            const visible = await simulate(combat, { params: VISIBLE, timeline: w.series(3), pathfinder: noRoute });
            expect(visible.steps[0]).toBe('fight');
            const area = await simulate(combat, { params: PARAMS, timeline: w.series(3), pathfinder: noRoute });
            expect(area.steps[0]).toBe('return-to-area');
        });

        test('loot outside the area is picked up in visible mode only', async () => {
            const w = away.series(40, (f, i) =>
                i >= 6
                    ? f.fighting(false).ground('Feather', FAR.x + 2, FAR.z, 1, { id: FEATHER })
                    : chickenAt(i >= 2 ? f.fighting(CHICKEN) : f, FAR.x + 1, FAR.z),
            );
            const params = { ...VISIBLE, loot: ['Feather'] };
            const visible = await simulate(combat, {
                params,
                timeline: w,
                respond: a => (a.type === 'pickupItem' ? { success: false, message: 'stop here' } : undefined),
            });
            expect(visible.steps).toContain('loot');
            expect(visible.sends).toContain('take Feather');
            const area = await simulate(combat, {
                params: { ...PARAMS, loot: ['Feather'] },
                timeline: w,
                pathfinder: noRoute,
            });
            expect(area.steps[0]).toBe('return-to-area');
        });
    });
});

describe('combat: the step budget', () => {
    test('the fight step fits its longest walk, the attack and the retry wait', () => {
        expect(AFTER_WALK_TICKS).toBe(1 + ATTACK_WAIT_TICKS + LOCKED_RETRY_TICKS);
        expect(stepBudgetTicks(combat.stepTimeoutMs ?? 0)).toBeGreaterThanOrEqual(WALK_MAX_TICKS + AFTER_WALK_TICKS);
    });
});

const BOW_STYLES = [
    { index: 0, name: 'Accurate', type: 'Accurate', trainsSkills: ['Ranged'], damageType: 'Ranged' },
    { index: 1, name: 'Rapid', type: 'Rapid', trainsSkills: ['Ranged'], damageType: 'Ranged' },
    { index: 2, name: 'Longrange', type: 'Longrange', trainsSkills: ['Ranged', 'Defence'], damageType: 'Ranged' },
];
const ARROW = 'Bronze arrow';
const BOW_PARAMS = { ...PARAMS, skill: 'Ranged', weapon: 'Shortbow', ammo: ARROW };
const wield = { options: [{ text: 'Wield', opIndex: 2 }] };
/**
 * The archer's world on tick `i` while the pile of its own arrows under the chicken at `at` grows by `grow` arrows
 * (one arrow fired for each, unless `extra` more land than were fired): one arrow, then `1 + grow`.
 */
const growingPileWorld = (i: number, at: number, extra = 0): World => {
    const pile = (w: World, n: number) => w.ground(ARROW, at, COOP.z, n, { id: 882 });
    if (i === 0) return chickenAt(archerAlone(5), at);
    if (i < 3) return chickenAt(archerAlone(4).fighting(CHICKEN), at);
    if (i < 5) return pile(chickenAt(archerAlone(3).fighting(CHICKEN), at), 1);
    if (i < 7) return pile(chickenAt(archerAlone(2).fighting(CHICKEN), at), 2 + extra);
    if (i < 12) return pile(archerAlone(2), 2 + extra);
    return archerAlone(2, 3);
};

// The pile of the bot's own arrows under the chicken grows with every shot; the chicken dies on tick 7.
const growingPile = (other: 'none' | 'now' | 'earlier', extra = 0) =>
    base.series(60, (_, i) => {
        const w = growingPileWorld(i, COOP.x + 2, extra);
        // "earlier": a bystander is in view for one look only, while the pile is the bot's and small.
        return other === 'now' || (other === 'earlier' && i === 4) ? w.otherPlayer('Bystander') : w;
    });

/** The archer with no chicken around. */
const archerAlone = (arrows: number, carriedArrows = 0) => {
    let w = base
        .skill('Ranged', 1, 0)
        .combatStyle(1, BOW_STYLES)
        .equipment({ name: 'Shortbow' }, ...(arrows > 0 ? [{ name: ARROW, count: arrows }] : []));
    if (carriedArrows > 0) w = w.inv(ARROW, carriedArrows, wield);
    return w;
};
const archer = (arrows: number, carriedArrows = 0) => {
    let w = chickenAt(base.skill('Ranged', 1, 0).combatStyle(1, BOW_STYLES)).equipment(
        { name: 'Shortbow' },
        ...(arrows > 0 ? [{ name: ARROW, count: arrows }] : []),
    );
    if (carriedArrows > 0) w = w.inv(ARROW, carriedArrows, wield);
    return w;
};
const shot = (w: World, n = 20, killAt = 6, fightAt = 2) =>
    w.series(n, (f, i) =>
        i >= killAt ? f.fighting(false).skill('Ranged', 1, 100) : i >= fightAt ? f.fighting(CHICKEN) : f,
    );

describe('combat: Ranged', () => {
    test('with overFence a target no path reaches is shot from where the bot stands; without it, or in melee, it is not', async () => {
        const penned = archerAlone(50).npc('Chicken', COOP.x + 5, COOP.z, {
            index: CHICKEN,
            options: ['Attack'],
            reachable: false,
        });
        const run = (over: object) =>
            simulate(combat, { params: { ...BOW_PARAMS, ...over }, timeline: penned.series(3), react: walking() });
        const shots = await run({ overFence: true });
        expect(new Set(shots.sends)).toEqual(new Set(['Attack Chicken'])); // no walk
        expect((await run({})).sends).not.toContain('Attack Chicken');
        const melee = await simulate(combat, { params: { ...PARAMS, overFence: true }, timeline: penned.series(1) });
        expect(melee.result.reason).toContain('overFence');
        expect(melee.sends).toEqual([]);
    });

    test('with overFence a shot that never leaves (something in its way) is given up for another target', async () => {
        const pen = (w: World) =>
            w
                .npc('Chicken', COOP.x + 3, COOP.z, { index: CHICKEN, options: ['Attack'], reachable: false })
                .npc('Chicken', COOP.x + 5, COOP.z, { index: CHICKEN + 1, options: ['Attack'], reachable: false });
        // The client shows a fight with the first from tick 2 on; no arrow leaves.
        const timeline = pen(archerAlone(50)).series(20, (w, i) => (i >= 2 ? w.fighting(CHICKEN) : w));
        const targets = async (overFence: boolean) =>
            (
                await simulate(combat, { params: { ...BOW_PARAMS, overFence }, timeline, react: walking() })
            ).driver.commands.flatMap(c =>
                c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [],
            );
        expect((await targets(true)).slice(0, 2)).toEqual([CHICKEN, CHICKEN + 1]);
        expect(await targets(false)).toEqual([]);
    });

    test('with overFence a blocked target alone is left soon after another appears', async () => {
        const one = archerAlone(50).npc('Chicken', COOP.x + 3, COOP.z, {
            index: CHICKEN,
            options: ['Attack'],
            reachable: false,
        });
        const other = { index: CHICKEN + 1, options: ['Attack'], reachable: false };
        const timeline = one.series(60, (w, i) =>
            i < 2 ? w : (i < 25 ? w : w.npc('Chicken', COOP.x + 5, COOP.z, other)).fighting(CHICKEN),
        );
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, overFence: true },
            timeline,
            react: walking(),
            stops: [{ kind: 'ticks', ticks: 25 + 2 * SHOT_BLOCKED_TICKS }],
        });
        const taken = r.driver.commands.findIndex(
            c => c.type === 'send' && c.action.type === 'interactNpc' && c.action.npcIndex === CHICKEN + 1,
        );
        expect(taken).toBeGreaterThan(0);
    });

    test('wields the bow and the arrows, then attacks as for melee', async () => {
        const carrying = chickenAt(base.skill('Ranged', 1, 0).combatStyle(1, BOW_STYLES))
            .inv('Shortbow', 1, wield)
            .inv(ARROW, 200, wield);
        const bowWorn = chickenAt(base.skill('Ranged', 1, 0).combatStyle(1, BOW_STYLES))
            .equipment({ name: 'Shortbow' })
            .inv(ARROW, 200, wield);
        const r = await simulate(combat, {
            params: BOW_PARAMS,
            timeline: [carrying.build(), bowWorn.build(), ...shot(archer(200), 20, 9, 5).slice(2)],
            stops: xp(100, 'Ranged'),
        });
        expect(r.result.reason).toBe('reached +100 Ranged xp');
        expect(r.sends).toEqual(['Wield Shortbow', `Wield ${ARROW}`, ATTACK]);
        expect(r.steps).toEqual(['equip', 'fight']);
    });

    test('sets the Rapid style for Ranged (a tick faster, same XP per hit)', async () => {
        const r = await simulate(combat, {
            params: BOW_PARAMS,
            timeline: shot(archer(50).combatStyle(2, BOW_STYLES)).map((s, i) =>
                i >= 1 ? world(s).combatStyle(1, BOW_STYLES).build() : s,
            ),
            stops: xp(100, 'Ranged'),
        });
        expect(r.sends).toEqual(['combat style Rapid', ATTACK]);
    });

    test('with no arrows left the run fails, naming the ammo', async () => {
        const r = await simulate(combat, {
            params: BOW_PARAMS,
            timeline: [archer(1).build(), ...shot(archer(0), 20, 99)],
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(`out-of-ammo: out of ${ARROW}`);
    });

    test('the last arrow fired mid-fight waits for the kill, then loots the fallen arrows', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: [
                ...shot(archer(1)).slice(0, 4),
                ...shot(archer(0).ground(ARROW, COOP.x + 2, COOP.z, 1, { id: 882 })).slice(4),
            ],
        });
        // The fight is waited out and the arrow taken before the run gives up on the ammo.
        expect(r.steps.indexOf('loot')).toBeGreaterThan(-1);
        expect(r.steps.indexOf('loot')).toBeLessThan(r.steps.indexOf('out-of-ammo'));
        expect(r.sends).toContain(`take ${ARROW}`);
    });

    test('out of arrows in a fight that does not end fails as out of ammo after a short grace, not the fight timeout', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: [...shot(archer(1), 4, 999).slice(0, 4), ...shot(archer(0), 120, 999).slice(4)],
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(`fight: out of ${ARROW}`);
    });

    test('the last arrow fired mid-fight fails the run when arrows are not on the loot list', async () => {
        const r = await simulate(combat, {
            params: BOW_PARAMS,
            timeline: [...shot(archer(1)).slice(0, 4), ...shot(archer(0)).slice(4)],
        });
        expect(r.result.reason).toBe(`out-of-ammo: out of ${ARROW}`);
    });

    test('arrows on the ground are looted before giving up, then wielded again', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            // The last arrow is shot on tick 6 and lands beside the chicken, which dies on tick 8; the pickup lands on tick 11.
            timeline: base.series(60, (_, i) => {
                const at = COOP.x + 2;
                if (i < 2) return chickenAt(archerAlone(1), at);
                if (i < 6) return chickenAt(archerAlone(1).fighting(CHICKEN), at);
                if (i < 8) return chickenAt(archerAlone(0).fighting(CHICKEN), at);
                if (i < 11) return archerAlone(0).ground(ARROW, at, COOP.z, 1, { id: 882 });
                return i < 13 ? archerAlone(0, 1) : archerAlone(1);
            }),
        });
        expect(r.sends).toContain(`take ${ARROW}`);
        expect(r.sends).toContain(`Wield ${ARROW}`);
        expect(r.sends.indexOf(`take ${ARROW}`)).toBeLessThan(r.sends.indexOf(`Wield ${ARROW}`));
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
    });

    test("a pile of the bot's own arrows that grew under the target is still looted", async () => {
        const r = await simulate(combat, { params: { ...BOW_PARAMS, loot: [ARROW] }, timeline: growingPile('none') });
        expect(r.sends).toContain(`take ${ARROW}`);
    });

    test('a growing pile of arrows with another player in view is not looted', async () => {
        const r = await simulate(combat, { params: { ...BOW_PARAMS, loot: [ARROW] }, timeline: growingPile('now') });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('a pile that grew after another player was in view is not looted', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: growingPile('earlier'),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('a pile that grew by more arrows than the bot fired is not looted', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: growingPile('none', 3),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('a pile first seen with another player in view is not looted, though it later grows by arrows fired', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: base.series(60, (_, i) => {
                const w = growingPileWorld(i, COOP.x + 2);
                return i === 3 ? w.otherPlayer('Bystander') : w;
            }),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('a pile first seen bigger than the arrows fired since the last look is not looted', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: base.series(60, (_, i) => {
                const at = COOP.x + 2;
                const pile = (w: World, n: number) => w.ground(ARROW, at, COOP.z, n, { id: 882 });
                if (i === 0) return chickenAt(archerAlone(5), at);
                if (i < 3) return chickenAt(archerAlone(4).fighting(CHICKEN), at);
                if (i < 7) return pile(chickenAt(archerAlone(3).fighting(CHICKEN), at), 4);
                if (i < 12) return pile(archerAlone(3), 4);
                return archerAlone(3, 4);
            }),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('a pile first seen as two entries is not looted, though its size matches the arrows fired', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            timeline: base.series(60, (_, i) => {
                const at = COOP.x + 2;
                const pile = (w: World) =>
                    w.ground(ARROW, at, COOP.z, 1, { id: 882 }).ground(ARROW, at, COOP.z, 1, { id: 882 });
                if (i === 0) return chickenAt(archerAlone(5), at);
                if (i < 3) return chickenAt(archerAlone(4).fighting(CHICKEN), at);
                if (i < 7) return pile(chickenAt(archerAlone(3).fighting(CHICKEN), at));
                if (i < 12) return pile(archerAlone(3));
                return archerAlone(3, 3);
            }),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('an arrow pile in a state newer than the last look (the fallback) is not looted, other items are', () => {
        const at = COOP.x + 2;
        const state = archerAlone(4)
            .ground(ARROW, at, COOP.z, 1, { id: 882 })
            .ground('Feather', at, COOP.z, 1, { id: 314 })
            .build();
        const memory = { ...combat.memory!(), lootSkipped: new Map() };
        memory.ground.sites.push({ x: at, z: COOP.z, radius: 1, tick: state.tick });
        const params = { ...BOW_PARAMS, loot: [ARROW, 'Feather'], lootNear: [] };
        const ctx = { params, memory, state: () => state, inventoryFull: () => false } as never;
        expect(lootItems(ctx).map(i => i.name)).toEqual(['Feather']);
    });

    test('a pile that grows with no fight or kill beside it is not looted', async () => {
        const r = await simulate(combat, {
            params: { ...BOW_PARAMS, loot: [ARROW] },
            // The pile is first seen beside the chicken, then the chicken stands 4 tiles off when the pile grows.
            timeline: base.series(60, (_, i) => {
                const at = COOP.x + 2;
                const pile = (w: World, n: number) => w.ground(ARROW, at, COOP.z, n, { id: 882 });
                if (i === 0) return chickenAt(archerAlone(5), at);
                if (i < 3) return chickenAt(archerAlone(4).fighting(CHICKEN), at);
                if (i < 5) return pile(chickenAt(archerAlone(3).fighting(CHICKEN), at), 1);
                if (i < 7) return pile(chickenAt(archerAlone(2).fighting(CHICKEN), at + 4), 2);
                if (i < 12) return pile(archerAlone(2), 2);
                return archerAlone(2, 3);
            }),
        });
        expect(r.sends).not.toContain(`take ${ARROW}`);
    });

    test('carried arrows are wielded on top of a worn stack', async () => {
        const r = await simulate(combat, {
            params: BOW_PARAMS,
            timeline: [archer(10, 5).build(), ...shot(archer(15)).slice(1)],
            stops: xp(100, 'Ranged'),
        });
        expect(r.sends).toEqual([`Wield ${ARROW}`, ATTACK]);
    });

    test('is refused without a bow or arrows named, or not held', async () => {
        const w = archer(50);
        expect(await refusal(w, { ...PARAMS, skill: 'Ranged', ammo: ARROW })).toBe(
            'preflight: Ranged needs `weapon` (a bow) and `ammo`',
        );
        expect(await refusal(w, { ...PARAMS, skill: 'Ranged', weapon: 'Shortbow' })).toBe(
            'preflight: Ranged needs `weapon` (a bow) and `ammo`',
        );
        expect(await refusal(archer(0), BOW_PARAMS)).toBe(`preflight: ${ARROW} is neither worn nor in the inventory`);
    });
});

const SPELL = 'Wind Strike';
const MAGIC_PARAMS = { ...PARAMS, skill: 'Magic', spell: SPELL };
const CAST = `cast ${SPELL} on Chicken`;
const NO_AIR = 'You do not have enough Air Runes to cast this spell.';
/** A mage with the runes, a chicken to cast at, and the Magic skill. */
const deserted = base.skill('Magic', 1, 0).inv('Air rune', 20).inv('Mind rune', 20);
const mage = chickenAt(deserted);

describe('combat: Magic', () => {
    test('casts at the chicken, waits out the delay and casts again until it dies', async () => {
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            // Each cast pays Magic xp a tick later; the chicken, fighting the bot, dies with the second.
            timeline: mage.series(30, (w, i) =>
                i >= 7
                    ? deserted.tick(w.build().tick).skill('Magic', 1, 110)
                    : w.skill('Magic', 1, i >= 1 ? 55 : 0).fighting(i >= 2 && CHICKEN),
            ),
            stops: xp(110, 'Magic'),
        });
        expect(r.result.reason).toBe('reached +110 Magic xp');
        expect(r.sends).toEqual([CAST, CAST]);
        expect(r.steps.every(s => s === 'cast')).toBe(true);
        expect(
            r.driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'spellOnNpc' ? [c.action] : []))[0],
        ).toMatchObject({
            npcIndex: CHICKEN,
            spellComponent: 1152,
        });
    });

    // The state shows a fight for the tick of the xp or not at all (recorded at the Tai Bwo Wannai monkeys); the hit comes with
    // it, or some ticks later.
    test.each([
        [0, false],
        [3, false],
        [3, true],
        [4, true],
    ])(
        'takes the drop of an NPC one cast killed, its hit %i ticks after the xp, a fight shown: %p',
        async (flight, shown) => {
            const xpAt = 2;
            const dead = xpAt + flight;
            const r = await simulate(combat, {
                params: { ...MAGIC_PARAMS, loot: ['Feather'], kills: 1 },
                timeline: deserted.series(40, (w, i) => {
                    const cast = i >= xpAt ? w.skill('Magic', 1, 55) : w;
                    if (shown && i === xpAt) return chickenAt(cast).fighting(CHICKEN);
                    if (i < dead) return chickenAt(cast);
                    if (i < dead + 3) return chickenAt(cast, COOP.x + 1, COOP.z, { healthPercent: 0 });
                    return feathersDropped(cast);
                }),
            });
            expect(r.sends.slice(0, 2)).toEqual([CAST, 'take Feather']);
        },
    );

    test('does not set a combat style, whatever the weapon', async () => {
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: mage.combatStyle(2).series(30, (w, i) => (i >= 1 ? w.skill('Magic', 1, 55) : w)),
            stops: xp(55, 'Magic'),
        });
        expect(r.sends).toEqual([CAST]);
    });

    test('runes that run out fail the run with the server message', async () => {
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: [mage.build(), mage.tick(2).message(NO_AIR).build()],
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(`cast: out of runes for ${SPELL}: ${NO_AIR}`);
        expect(r.result.code).toBe('out-of-runes');
        expect(r.sends).toEqual([CAST]);
    });

    test('a Magic level that is too low fails the run', async () => {
        const msg = 'Your Magic level is not high enough for this spell.';
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: [mage.build(), mage.tick(2).message(msg).build()],
        });
        expect(r.result.reason).toBe(`cast: ${msg}`);
    });

    test('six failed casts in a row fail the run, a success in between resets the count', async () => {
        const stuck = await simulate(combat, { params: MAGIC_PARAMS, timeline: mage.series(1) });
        expect(stuck.result.reason).toBe(
            `cast: 6 casts in a row failed (last: Timeout waiting for ${SPELL} on Chicken)`,
        );
        expect(stuck.sends).toEqual(Array<string>(6).fill(CAST));
        expect(logged(stuck)).toEqual(
            Array<string>(6).fill(`cast ${SPELL} on Chicken failed: Timeout waiting for ${SPELL} on Chicken`),
        );
    });

    test('a target that never dies is given up on after forty casts', async () => {
        let magic = 0;
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: mage.series(3, (w, i) => (i >= 2 ? w.fighting(CHICKEN) : w)),
            react: a => {
                if (a.type !== 'spellOnNpc') return undefined;
                magic += 55;
                const total = magic;
                return s => ({
                    ...s,
                    skills: s.skills.map(k => (k.name === 'Magic' ? { ...k, experience: total } : k)),
                });
            },
        });
        expect(r.result.reason).toBe('cast: 40 casts did not kill Chicken at (3232,3295)');
        expect(r.result.code).toBe('fight-too-long');
    });

    test('is refused without a spell, below its level, or without its runes', async () => {
        expect(await refusal(mage, { ...PARAMS, skill: 'Magic' })).toBe(
            'preflight: Magic needs `spell` (e.g. "Wind Strike")',
        );
        expect(await refusal(mage, { ...MAGIC_PARAMS, spell: 'Fire Strike' })).toBe(
            'preflight: Fire Strike needs Magic 13, the bot has 1',
        );
        const lvl = chickenAt(base.skill('Magic', 13, 0).inv('Air rune', 5).inv('Mind rune', 5));
        expect(await refusal(lvl, { ...MAGIC_PARAMS, spell: 'Fire Strike' })).toBe(
            'preflight: Fire Strike needs 3 Fire rune, the bot has 0',
        );
        expect(await refusal(chickenAt(base.skill('Magic', 1, 0).inv('Air rune', 5)), MAGIC_PARAMS)).toBe(
            'preflight: Wind Strike needs 1 Mind rune, the bot has 0',
        );
    });

    test('a staff stands in for its rune, so the runes are not required', async () => {
        const staffed = chickenAt(
            base.skill('Magic', 1, 0).equipment({ name: 'Staff of air', id: 1381 }).inv('Mind rune', 5),
        );
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: staffed.series(30, (w, i) => (i >= 1 ? w.skill('Magic', 1, 55) : w)),
            stops: xp(55, 'Magic'),
        });
        expect(r.result.reason).toBe('reached +55 Magic xp');
    });

    test('a staff covers only its own element: Staff of air with no Mind runes is refused', async () => {
        const w = chickenAt(base.skill('Magic', 1, 0).equipment({ name: 'Staff of air', id: 1381 }).inv('Air rune', 5));
        expect(await refusal(w, MAGIC_PARAMS)).toBe('preflight: Wind Strike needs 1 Mind rune, the bot has 0');
    });

    test('a Staff of fire does not stand in for the Air rune of Wind Strike', async () => {
        const w = chickenAt(
            base.skill('Magic', 1, 0).equipment({ name: 'Staff of fire', id: 1387 }).inv('Mind rune', 5),
        );
        expect(await refusal(w, MAGIC_PARAMS)).toBe('preflight: Wind Strike needs 1 Air rune, the bot has 0');
    });

    test('a carried (not worn) staff covers nothing', async () => {
        const w = chickenAt(base.skill('Magic', 1, 0).inv('Staff of air', 1, { id: 1381 }).inv('Mind rune', 5));
        expect(await refusal(w, MAGIC_PARAMS)).toBe('preflight: Wind Strike needs 1 Air rune, the bot has 0');
    });

    test('a carried staff named as `weapon` covers its rune: the run wields it before it casts', async () => {
        const w = chickenAt(
            base
                .skill('Magic', 1, 0)
                .inv('Staff of air', 1, { id: 1381, options: [{ text: 'Wield', opIndex: 2 }] })
                .inv('Mind rune', 5),
        );
        // past preflight, at the wield this world does not answer
        expect(await refusal(w, { ...MAGIC_PARAMS, weapon: 'Staff of air' })).not.toStartWith('preflight');
    });

    test('the cast count restarts when the counted NPC is gone, so a respawn reusing its index is not accumulated', async () => {
        let magic = 0;
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            // The chicken vanishes for a tick every 10 ticks (dies and respawns under the same index).
            timeline: mage
                .series(1000, (w, i) => w.fighting(i >= 2 && CHICKEN))
                .map((s, i) => (i % 10 === 9 ? { ...s, nearbyNpcs: [] } : s)),
            react: a => {
                if (a.type !== 'spellOnNpc') return undefined;
                magic += 55;
                const total = magic;
                return s => ({
                    ...s,
                    skills: s.skills.map(k => (k.name === 'Magic' ? { ...k, experience: total } : k)),
                });
            },
            stops: xp(55 * 60, 'Magic'),
        });
        // The stop may land mid-fight, which adds the settle to the reason.
        expect(r.result.reason).toStartWith(`reached +${55 * 60} Magic xp`);
    });

    test('with no chicken in the area it fails after twenty looks', async () => {
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: base.skill('Magic', 1, 0).inv('Air rune', 5).inv('Mind rune', 5).series(1),
        });
        expect(r.result.reason).toBe('cast: no free reachable Chicken in the area');
    });
});

/** The prayer tab as the client publishes it: 15 flags, points and the base level. */
const prayerTab = (
    s: BotWorldState,
    p: { active?: number[]; points?: number; level?: number } = {},
): BotWorldState => ({
    ...s,
    prayers: {
        activePrayers: Array.from({ length: 15 }, (_, i) => p.active?.includes(i) ?? false),
        prayerPoints: p.points ?? 30,
        prayerLevel: p.level ?? 43,
    },
});
const MELEE = 14;
/** A toggle flips the prayer's flag from the next tick on, as the client does. */
const prayerReact: TimelineOptions['react'] = (action, state) => {
    if (action.type !== 'togglePrayer') return undefined;
    const next = !state.prayers.activePrayers[action.prayerIndex];
    return s => ({
        ...s,
        prayers: {
            ...s.prayers,
            activePrayers: s.prayers.activePrayers.map((v, i) => (i === action.prayerIndex ? next : v)),
        },
    });
};

const MONK = 'Monk of Zamorak';
const MONK_AREA = { x: 3413, z: 3488, radius: 6 };
const monkParams = { target: MONK, area: MONK_AREA, food: ['Shrimps'] };
/** Three monks of one name, the nearest the weakest, and the bot well above all of them. */
const monks = world()
    .player({ at: { x: 3413, z: 3488 }, combatLevel: 40 })
    .skill('Attack', 40, 0)
    .combatStyle(0)
    .inv('Shrimps', 2)
    .npc(MONK, 3414, 3488, { index: 20, combatLevel: 17, options: ['Attack'] })
    .npc(MONK, 3415, 3488, { index: 21, combatLevel: 22, options: ['Attack'] })
    .npc(MONK, 3415, 3489, { index: 22, combatLevel: 30, options: ['Attack'] });
/** A fight with NPC `index` from tick 2, the kill (and 25 xp) at tick 6. */
const killOf = (w: World, index: number, n = 20) =>
    w.series(n, (f, i) => (i >= 6 ? f.fighting(false).skill('Attack', 40, 25) : i >= 2 ? f.fighting(index) : f));

describe('combat: level filter', () => {
    test('`level` attacks only the NPC of that level, though others of the name stand nearer', async () => {
        const r = await simulate(combat, {
            params: { ...monkParams, level: 30 },
            timeline: killOf(monks, 22),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(attacked(r)).toEqual([22]);
    });

    test('`minLevel` and `maxLevel` bound a range', async () => {
        const r = await simulate(combat, {
            params: { ...monkParams, minLevel: 20, maxLevel: 25 },
            timeline: killOf(monks, 21),
            stops: xp(25),
        });
        expect(attacked(r)).toEqual([21]);
    });

    test('with no NPC of the level around, the run fails after looking, naming the level', async () => {
        const weak = world()
            .player({ at: { x: 3413, z: 3488 }, combatLevel: 40 })
            .skill('Attack', 40, 0)
            .combatStyle(0)
            .inv('Shrimps', 2)
            .npc(MONK, 3414, 3488, { index: 20, combatLevel: 17, options: ['Attack'] });
        const r = await simulate(combat, { params: { ...monkParams, level: 30 }, timeline: weak.series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('fight: no free reachable Monk of Zamorak (level 30) in the area');
        expect(r.sends).toEqual([]);
    });

    test('a monk of another level that is already attacking the bot is fought first', async () => {
        const attacking = monks.npc(MONK, 3414, 3489, {
            index: 23,
            combatLevel: 22,
            options: ['Attack'],
            attacking: true,
        });
        const r = await simulate(combat, {
            params: { ...monkParams, level: 30 },
            timeline: killOf(attacking.player({ lastDamageTick: 0 }).fighting(23), 23),
            stops: xp(25),
        });
        expect(attacked(r)).toEqual([]);
        expect(r.result.reason).toBe('reached +25 Attack xp');
    });
});

describe('combat: stopOnDialog', () => {
    const choice = ['No. He deserves to die.', 'Tell me how to untrap Merlin and I might.'];
    /** A fight that ends on tick 6 with Morgan Le Faye's choice open (the last state repeats). */
    const mordredFalls = coop.series(8, (w, i) => {
        if (i >= 6) return w.fighting(false).dialog({ options: choice });
        return i >= 2 ? w.fighting(CHICKEN) : w;
    });

    test('ends done as the dialog opens and answers nothing, leaving it open', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, stopOnDialog: true }, timeline: mordredFalls });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toMatch(/^dialog-open: dialog opened: No\. He deserves to die\. \| Tell me how/);
        expect(r.sends).toEqual([ATTACK]);
        expect(r.driver.state().dialog.isOpen).toBe(true);
        expect(r.result.stepRuns['interrupt:dialog']).toBeUndefined();
        expect(r.result.holdsDialog).toBe(true);
    });

    test('a run that holds no dialog has no holdsDialog key', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(8, (w, i) => (i >= 2 ? w.fighting(CHICKEN) : w)),
            stops: xp(25),
        });
        expect('holdsDialog' in r.result).toBe(false);
    });

    /** Mordred's "death": the dialog opens with food held, and the fight is still on (he is healed). */
    const stillFightingAt = (hp: number) =>
        coop
            .inv('Shrimps', 3)
            .player({ maxHp: 40, hp: 40 })
            .series(40, (w, i) =>
                i >= 6
                    ? w.fighting(CHICKEN).player({ hp }).dialog({ options: choice })
                    : i >= 2
                      ? w.fighting(CHICKEN)
                      : w,
            );

    // maxHp 40: the eat window is below 20, the hold's floor is 10 (HOLD_HP_FLOOR_FRACTION).
    test('just above the HP floor with the fight still on: no eat, no settle wait, the dialog is still open', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: stillFightingAt(11),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([ATTACK]);
        expect(r.result.reason).not.toMatch(/settled|still in combat/);
        expect(r.result.stepRuns['interrupt:low-hp']).toBeUndefined();
        expect(r.driver.state().dialog.isOpen).toBe(true);
        expect(r.driver.state().tick).toBeLessThan(12);
    });

    test('at the HP floor the dialog does not hold: the guard eats', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: stillFightingAt(10),
        });
        expect(r.sends).toContain('Eat Shrimps');
    });

    test('below the HP floor the end-of-run settle and eat run even with the dialog open', async () => {
        // The dialog opens at tick 6 and ends the run; the fight goes on, so finish() settles and eats.
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: stillFightingAt(5),
        });
        expect(r.sends).toContain('Eat Shrimps');
    });

    test('below the HP floor the dialog is not held, so the result does not say so', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: stillFightingAt(5),
        });
        expect('holdsDialog' in r.result).toBe(false);
    });

    test('just above the HP floor the result says the dialog is held', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: stillFightingAt(11),
        });
        expect(r.result.holdsDialog).toBe(true);
    });

    test('low HP in a fight with no dialog open still eats', async () => {
        const noDialog = coop
            .inv('Shrimps', 3)
            .series(40, (w, i) => (i >= 2 ? w.fighting(CHICKEN).player({ hp: 3 }) : w));
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: noDialog,
            stops: xp(25),
        });
        expect(r.sends).toContain('Eat Shrimps');
    });

    test('the fight ending a tick or two before the dialog shows does not send a second attack', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(12, (w, i) =>
                i >= 8
                    ? w.fighting(false).dialog({ options: choice })
                    : i >= 6
                      ? w.fighting(false)
                      : i >= 2
                        ? w.fighting(CHICKEN)
                        : w,
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([ATTACK]);
        expect(r.driver.state().dialog.isOpen).toBe(true);
    });

    test('without it the dialog guard declines the choice nobody took (the decline that kills Mordred)', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: mordredFalls });
        expect(r.sends).toContain('decline stray choice');
    });

    test('a level-up box mid-fight is clicked away and the fight goes on', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: kill(coop, 20, 8, (w, i) =>
                i === 4
                    ? w.dialog({
                          text: 'Congratulations, you just advanced an attack level.',
                          options: ['Click here to continue'],
                      })
                    : w,
            ),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK, 'continue level-up dialog']);
    });

    test('the unlock page after a level-up click is clicked away too; a real quest dialog after it ends the run', async () => {
        const levelUp = {
            text: 'Congratulations, you just advanced an attack level.',
            options: ['Click here to continue'],
        };
        const unlock = { text: 'You can now wield Steel Weaponry!', options: ['Click here to continue'] };
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(16, (w, i) => {
                if (i >= 10) return w.fighting(false).dialog({ options: ['No. He deserves to die.', 'Ok then.'] });
                if (i >= 8) return w.fighting(CHICKEN).dialog(unlock);
                if (i >= 6) return w.fighting(CHICKEN).dialog(levelUp);
                return i >= 2 ? w.fighting(CHICKEN) : w;
            }),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('dialog-open: dialog opened: No. He deserves to die. | Ok then.');
        expect(r.result.code).toBe('dialog');
        expect(r.sends).toEqual([ATTACK, 'continue level-up dialog', 'continue level-up dialog']);
    });

    test('an "advanced" wording is needed: bare "Congratulations" from a quest NPC ends the run', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(8, (w, i) =>
                i >= 6
                    ? w.fighting(false).dialog({ text: 'Congratulations, you have done it!', options: ['Thanks'] })
                    : i >= 2
                      ? w.fighting(CHICKEN)
                      : w,
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toContain('Congratulations, you have done it!');
        expect(r.sends).toEqual([ATTACK]);
    });

    test('an unlock-wording dialog with no level-up click before it is a quest dialog', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(8, (w, i) =>
                i >= 6
                    ? w.fighting(false).dialog({ text: 'You can now go through the door.', options: ['Ok'] })
                    : i >= 2
                      ? w.fighting(CHICKEN)
                      : w,
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([ATTACK]);
    });

    test('a dialog open before any fight fails the run instead of ending it done', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(3, w => w.dialog({ options: ['Yes', 'No'] })),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('dialog-open: dialog open before any fight: Yes | No');
        expect(r.result.code).toBeUndefined();
        expect(r.sends).toEqual([]);
    });

    test('a level-up in front of the quest dialog is clicked once, and the quest dialog is left open', async () => {
        const levelUp = {
            text: 'Congratulations, you just advanced a strength level.',
            options: ['Click here to continue'],
        };
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop.series(14, (w, i) => {
                if (i >= 8) return w.fighting(false).dialog({ options: ['No. He deserves to die.', 'Ok then.'] });
                if (i >= 6) return w.fighting(false).dialog(levelUp);
                return i >= 2 ? w.fighting(CHICKEN) : w;
            }),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('dialog-open: dialog opened: No. He deserves to die. | Ok then.');
        expect(r.sends).toEqual([ATTACK, 'continue level-up dialog']);
    });
});

/** Toggles prayers on, but ignores a toggle off. */
const onOnly: TimelineOptions['react'] = (a, s) =>
    a.type === 'togglePrayer' && s.prayers.activePrayers[a.prayerIndex] ? undefined : prayerReact(a, s);

const tab = (ws: BotWorldState[], p?: Parameters<typeof prayerTab>[1]) => ws.map(s => prayerTab(s, p));

describe('combat: stopOnDialog failures and wording', () => {
    const levelUp = {
        text: 'Congratulations, you just advanced an attack level.',
        options: ['Click here to continue'],
    };
    const levelUpWorld = coop.series(30, (w, i) =>
        i >= 6 ? w.fighting(false).dialog(levelUp) : i >= 2 ? w.fighting(CHICKEN) : w,
    );

    test('a level-up page whose click is rejected three times fails with the send message', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: levelUpWorld,
            respond: a => (a.type === 'clickDialogOption' ? { success: false, message: 'not connected' } : undefined),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('dialog-open: level-up dialog would not clear: not connected');
        expect(r.sends.filter(s => s === 'continue level-up dialog')).toHaveLength(3);
    });

    test('a level-up page that never changes after three clicks fails without a suffix', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, stopOnDialog: true }, timeline: levelUpWorld });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('dialog-open: level-up dialog would not clear');
    });

    test("the reason names what the NPC says, not the page's continue button (Mordred's Morgan)", async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnDialog: true },
            timeline: coop
                .series(10, (w, i) =>
                    i >= 6
                        ? w.fighting(false).dialog({ options: ['Click here to continue'] })
                        : i >= 2
                          ? w.fighting(CHICKEN)
                          : w,
                )
                .map((s, i) =>
                    i < 6
                        ? s
                        : {
                              ...s,
                              dialog: {
                                  ...s.dialog,
                                  allComponents: [
                                      'Morgan Le Faye',
                                      'STOP! Please... spare my son.',
                                      'Click here to continue',
                                  ].map((text, id) => ({ id, type: 4, buttonType: 0, option: '', text })),
                              },
                          },
                ),
        });
        expect(r.result.reason).toBe('dialog-open: dialog opened: Morgan Le Faye | STOP! Please... spare my son.');
    });
});

/** Toggles keep a running flag, as the game does for two toggles in one tick (the scripted states are one per tick). */
const flickReact = (): TimelineOptions['react'] => {
    const on = new Map<number, boolean>();
    return (action, state) => {
        if (action.type !== 'togglePrayer') return undefined;
        const next = !(on.get(action.prayerIndex) ?? state.prayers.activePrayers[action.prayerIndex]);
        on.set(action.prayerIndex, next);
        return s => ({
            ...s,
            prayers: {
                ...s.prayers,
                activePrayers: s.prayers.activePrayers.map((v, i) => (i === action.prayerIndex ? next : v)),
            },
        });
    };
};

/** The scripted states with the prayer reading off on ticks `from` to `until`, as if the server turned it off. */
const prayerOffBetween = (ws: BotWorldState[], from: number, until: number) =>
    ws.map(s =>
        s.tick >= from && s.tick < until
            ? { ...s, prayers: { ...s.prayers, activePrayers: s.prayers.activePrayers.map(() => false) } }
            : s,
    );

const flicks = (sends: string[]) => sends.filter(s => s.includes('flick'));

describe('combat: prayer flick', () => {
    const params = { ...PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee' };

    test('flicks the prayer off and on every few ticks through the fight, turns it on once and off at the end', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        const f = flicks(r.sends);
        expect(f.length).toBeGreaterThanOrEqual(6);
        f.forEach((s, i) => expect(s).toBe(`Protect from Melee flick ${i % 2 === 0 ? 'off' : 'on'}`));
        expect(r.sends.filter(s => s === 'Protect from Melee on')).toHaveLength(1);
        expect(r.sends.at(-1)).toBe('Protect from Melee off');
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(false);
    });

    test('two attack prayers are flicked together where there is no protection, off and on in one tick', async () => {
        const set = ['Ultimate Strength', 'Incredible Reflexes'];
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: set, flick: 'Ultimate Strength' },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        const f = flicks(r.sends);
        expect(f.length).toBeGreaterThanOrEqual(8);
        // the first may find only one of them on yet
        expect(f.slice(-4)).toEqual(['off', 'on'].flatMap(verb => set.map(p => `${p} flick ${verb}`)));
        expect(r.driver.state().prayers.activePrayers.some(Boolean)).toBe(false);
    });

    test('without `flick` the prayer is never switched on the schedule', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Protect from Melee'] },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(flicks(r.sends)).toEqual([]);
    });

    test('the prayer is turned on once by the prayer-on step; the flicks are not counted as turning it on', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.steps.filter(s => s === 'prayer-on')).toHaveLength(1);
    });

    test('onEnd turns the prayer off even when a flick fired within the settle window', async () => {
        // The run stops on tick 7 right after a flick on tick 6; the state then still shows the prayer off.
        const r = await simulate(combat, {
            params,
            timeline: prayerOffBetween(tab(kill(coop, 40, 24)), 7, 9),
            react: flickReact(),
            stops: [{ kind: 'ticks', amount: 7 }] as unknown as StopCondition[],
        });
        expect(r.sends.at(-1)).toBe('Protect from Melee off');
    });

    test('the flick goes on in the settle after a stop while the fight is still on', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(
                base.series(60, (w, i) =>
                    i >= 2 ? chickenAt(w.fighting(CHICKEN)).skill('Attack', 1, i >= 8 ? 25 : 0) : chickenAt(w),
                ),
            ),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.reason).toContain('still in combat after');
        // Ticks 3 to 8 allow two flicks (4 sends); the rest of the 100-tick settle is a fight too.
        expect(flicks(r.sends).length).toBeGreaterThan(10);
    });

    test('onEnd turns the prayer off again when a late flick on switched it back on', async () => {
        // The first off lands, then it reads as on again two ticks after the send (the flick's late on); the second sticks.
        const sentAt: number[] = [];
        const flick = flickReact();
        const react: TimelineOptions['react'] = (action, state) => {
            if (action.type !== 'togglePrayer' || action.reason !== 'Protect from Melee off')
                return flick?.(action, state);
            const sent = state.tick;
            sentAt.push(sent);
            const first = () => sentAt.length === 1;
            return s => ({
                ...s,
                prayers: {
                    ...s.prayers,
                    activePrayers: s.prayers.activePrayers.map((v, i) =>
                        i === action.prayerIndex ? first() && s.tick >= sent + 2 : v,
                    ),
                },
            });
        };
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 40, 24)),
            react,
            stops: xp(25),
        });
        expect(r.sends.filter(s => s === 'Protect from Melee off')).toHaveLength(2);
        expect(r.driver.state().prayers.activePrayers.some(Boolean)).toBe(false);
    });

    test('a flick of three or more prayers warns that the third comes back late', async () => {
        const three = ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'];
        const r = await simulate(combat, {
            params: { ...params, prayers: three },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.warnings?.some(w => w.includes('the third and the re-attack land a tick late'))).toBe(true);
        const pair = await simulate(combat, {
            params: { ...params, prayers: ['Protect from Melee', 'Ultimate Strength'] },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(pair.result.warnings?.some(w => w.includes('third comes back'))).toBeFalsy();
    });

    test('keepPrayersOn leaves it on after the last flick', async () => {
        const r = await simulate(combat, {
            params: { ...params, keepPrayersOn: true },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
    });

    const endsInFight = (taken: boolean, onAtStart = false) =>
        simulate(combat, {
            params: { ...params, keepPrayersOn: 'next-fight' },
            timeline: tab(kill(coop, 40, 24)).map(s =>
                onAtStart
                    ? {
                          ...s,
                          prayers: {
                              ...s.prayers,
                              activePrayers: s.prayers.activePrayers.map((_, i) => i === MELEE),
                          },
                      }
                    : s,
            ),
            react: flickReact(),
            externalStop: s => (s.tick >= 14 ? 'until met' : null),
            handsOver: () => taken,
            prayersGoOn: taken,
        });

    describe("keepPrayersOn: 'next-fight'", () => {
        test('the next phase takes the fight: it stays on', async () => {
            const r = await endsInFight(true);
            expect(r.result.reason).toBe('until met');
            expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
        });

        test('nobody takes it (a stop, the end of the plan): it goes off, also one found on', async () => {
            for (const onAtStart of [false, true])
                expect((await endsInFight(false, onAtStart)).driver.state().prayers.activePrayers.some(Boolean)).toBe(
                    false,
                );
        });
    });

    test('a set of prayers is flicked together: every one off, then every one on, in each flick', async () => {
        const set = ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'];
        const r = await simulate(combat, {
            params: { ...params, prayers: set },
            timeline: tab(kill(coop, 40, 24)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        const f = flicks(r.sends);
        expect(f.length).toBeGreaterThanOrEqual(12);
        const one = [...set.map(n => `${n} flick off`), ...set.map(n => `${n} flick on`)];
        // The first flick comes with only Protect from Melee on (the others are turned on after it); the rest are whole.
        const whole = f.slice(2);
        expect(whole.length % 6).toBe(0);
        for (let i = 0; i < whole.length; i += 6) expect(whole.slice(i, i + 6)).toEqual(one);
        for (const n of set) expect(r.sends.filter(s => s === `${n} on`)).toHaveLength(1);
        for (const n of set) expect(r.sends).toContain(`${n} off`);
        expect(r.driver.state().prayers.activePrayers.some(Boolean)).toBe(false);
    });

    test('prayers that switch each other off are still refused with `flick`', async () => {
        const r = await simulate(combat, {
            params: { ...params, prayers: ['Protect from Melee', 'Ultimate Strength', 'Burst of Strength'] },
            timeline: tab(kill(coop, 10, 6)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('switch each other off');
    });

    test('`flick` must be one of `prayers`', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, flick: 'Protect from Melee' },
            timeline: tab(kill(coop, 10, 6)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('`flick` must also be named in `prayers`');
    });

    test('only a protection prayer can be flicked', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Thick Skin'], flick: 'Thick Skin' },
            timeline: tab(kill(coop, 10, 6)),
            react: flickReact(),
            stops: xp(25),
        });
        expect(r.result.status).toBe('error');
    });
});

/** A kill with the prayer points running out under it at tick 8. */
const drained = (w: World) =>
    kill(w, 30, 20).map((s, i) => prayerTab(s, { active: i < 8 ? [MELEE] : [], points: i < 8 ? 3 : 0 }));

describe('combat: prayers', () => {
    const params = { ...PARAMS, prayers: ['Protect from Melee'] };

    test('turns the prayer on as the target comes within reach, and off when the run ends', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 20, 6)),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual(['Protect from Melee on', ATTACK, 'Protect from Melee off']);
        expect(r.steps.slice(0, 2)).toEqual(['prayer-on', 'fight']);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(false);
    });

    test('a far target gets the prayer before the attack that walks to it, so the first hit lands protected', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(chickenAt(base, COOP.x + 5, COOP.z), 30, 10)),
            react: walking(prayerReact),
            stops: xp(25),
        });
        expect(r.sends).toEqual(['Protect from Melee on', ATTACK, 'Protect from Melee off']);
    });

    test('keepPrayersOn leaves the prayer on when the run ends', async () => {
        const r = await simulate(combat, {
            params: { ...params, keepPrayersOn: true },
            timeline: tab(kill(coop, 20, 6)),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual(['Protect from Melee on', ATTACK]);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
        expect(JSON.stringify(r.events)).toContain('keepPrayersOn: Protect from Melee stays on');
    });

    describe('a run cut off while a prayer is on its way switches it off again', () => {
        const [STRENGTH, REFLEXES] = [10, 11];
        const attack = { ...params, prayers: ['Ultimate Strength', 'Incredible Reflexes'] };
        const cut = (over: object, react: TimelineOptions['react'], when: (s: BotWorldState) => boolean) =>
            simulate(combat, {
                params: { ...attack, ...over },
                timeline: tab(kill(coop, 40, 24)),
                react,
                externalStop: s => (when(s) ? 'cut off' : null),
            });
        const left = (r: Awaited<ReturnType<typeof cut>>) =>
            r.driver.state().prayers.activePrayers.flatMap((on, i) => (on ? [i] : []));

        for (const [how, over] of Object.entries({ held: {}, flicked: { flick: 'Ultimate Strength' } })) {
            test(`${how}: by the state that shows it on (the target gone in that tick)`, async () => {
                const r = await cut(over, flickReact(), s => s.prayers.activePrayers[STRENGTH] === true);
                expect(r.sends).toContain('Ultimate Strength on');
                expect(left(r)).toEqual([]);
            });

            test(`${how}: between the first and the second, which lands after the end`, async () => {
                // the second click is under way as the first shows; its effect comes a tick later than usual
                let sent: number | undefined;
                const toggles = flickReact()!;
                const late: TimelineOptions['react'] = (a, s) => {
                    if (a.type !== 'togglePrayer' || a.prayerIndex !== REFLEXES || sent !== undefined)
                        return toggles(a, s);
                    sent = s.tick;
                    const shows = toggles(a, s)!;
                    // a copy meanwhile: an effect that changes nothing is over (TimelineDriver)
                    return now => (now.tick >= sent! + 2 ? shows(now) : { ...now });
                };
                const r = await cut(over, late, s => sent !== undefined && s.tick > sent);
                expect(r.sends).toContain('Incredible Reflexes on');
                expect(r.sends).toContain('Incredible Reflexes off');
                expect(left(r)).toEqual([]);
            });
        }
    });

    test('a prayer already on is left alone, and not ours to turn off at the end', async () => {
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 20, 6), { active: [MELEE] }),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.sends).toEqual([ATTACK]);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
    });

    test('stopOnDialog leaves the prayer on under the open quest dialog and names it in the reason', async () => {
        const choice = ['No. He deserves to die.', 'Tell me how to untrap Merlin and I might.'];
        const timeline = tab(
            coop.series(10, (w, i) => {
                if (i >= 6) return w.fighting(false).dialog({ options: choice });
                return i >= 2 ? w.fighting(CHICKEN) : w;
            }),
        );
        const r = await simulate(combat, {
            params: { ...params, stopOnDialog: true },
            timeline,
            react: prayerReact,
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe(
            `dialog-open: dialog opened: ${choice.join(' | ')}; prayers still on: Protect from Melee`,
        );
        expect(r.sends).toEqual(['Protect from Melee on', ATTACK]);
        expect(r.driver.state().dialog.isOpen).toBe(true);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(true);
    });

    test('Protect Item is the game spelling, and the sdk spelling is accepted too', async () => {
        for (const prayers of [['Protect Item'], ['Protect Items']]) {
            const r = await simulate(combat, {
                params: { ...PARAMS, prayers },
                timeline: tab(kill(coop, 20, 6), { level: 20 }),
            });
            expect(r.result.reason).toMatch(/^preflight: Protect Items? needs Prayer 25, the bot has 20$/);
        }
    });

    test('a toggle that will not turn the prayer off at the end is logged', async () => {
        const r = await simulate(combat, { params, timeline: tab(kill(coop, 40, 6)), react: onOnly, stops: xp(25) });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        const clicks = r.sends.filter(s => s === 'Protect from Melee off').length;
        expect(clicks).toBeGreaterThan(2);
        expect(logged(r)).toContain(`Protect from Melee is still on: off again (click ${clicks})`);
        expect(logged(r)).toContain('prayers still on after the run: Protect from Melee');
    });

    test('a level-up page open when the run stops does not keep the prayer on', async () => {
        const levelUp = {
            text: 'Congratulations, you just advanced an attack level.',
            options: ['Click here to continue'],
        };
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 20, 6, (w, i) => (i === 5 ? w.dialog(levelUp) : w))),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.sends.at(-1)).toBe('Protect from Melee off');
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(false);
    });

    test('the unlock page after a level-up click does not keep the prayer on either', async () => {
        const levelUp = {
            text: 'Congratulations, you just advanced an attack level.',
            options: ['Click here to continue'],
        };
        const unlock = { text: 'You can now wield Steel Weaponry!', options: ['Click here to continue'] };
        const r = await simulate(combat, {
            params: { ...params, stopOnDialog: true },
            timeline: tab(
                coop.series(20, (w, i) => {
                    if (i >= 9) return w.fighting(false).dialog(unlock).skill('Attack', 1, 25);
                    if (i >= 8) return w.fighting(false).dialog(unlock);
                    if (i >= 6) return w.fighting(CHICKEN).dialog(levelUp);
                    return i >= 2 ? w.fighting(CHICKEN) : w;
                }),
            ),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.sends).toEqual([
            'Protect from Melee on',
            ATTACK,
            'continue level-up dialog',
            'continue level-up dialog',
            'Protect from Melee off',
        ]);
        expect(r.driver.state().prayers.activePrayers[MELEE]).toBe(false);
    });

    test('two prayers that switch each other off are an invalid param', async () => {
        for (const prayers of [
            ['Protect from Melee', 'Protect from Missiles'],
            ['Thick Skin', 'Steel Skin'],
            ['Burst of Strength', 'Ultimate Strength'],
            ['Clarity of Thought', 'Improved Reflexes'],
        ]) {
            const r = await simulate(combat, { params: { ...PARAMS, prayers }, timeline: coop.series(1) });
            expect(r.result.status).toBe('error');
            expect(r.result.reason).toContain('prayers switch each other off');
        }
        const ok = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Thick Skin', 'Burst of Strength', 'Clarity of Thought'] },
            timeline: tab(coop.series(1), { level: 20 }),
        });
        expect(ok.result.reason).not.toContain('switch each other off');
    });

    test('running out of prayer points mid-fight fails the run, and the prayer is turned off', async () => {
        const w = kill(coop, 30, 20);
        const timeline = w.map((s, i) => prayerTab(s, { active: i < 8 ? [MELEE] : [], points: i < 8 ? 3 : 0 }));
        const r = await simulate(combat, { params, timeline, react: prayerReact });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('prayer-on: out of prayer points');
        expect(r.result.code).toBe('out-of-prayer');
    });

    /** Food enough to fight the Chicken unprotected: a full HP bar of heals. */
    const fed = coop.inv('Shark', 3, { id: 385 });

    test('out of points with the unprotected hits survivable, the fight goes on and the RESULT warns', async () => {
        const r = await simulate(combat, {
            params: { ...params, food: ['Shark'] },
            timeline: drained(fed),
            react: prayerReact,
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.warnings?.join()).toContain('noPrayer');
    });

    test('out of points with a prayer potion held, it is drunk', async () => {
        const w = coop.skill('Prayer', 43).inv('Prayer potion(2)', 1, { id: 141 });
        const timeline = drained(w).map((s, i) => ({
            ...s,
            skills: s.skills.map(k => (k.name === 'Prayer' && i >= 8 ? { ...k, level: 0 } : k)),
        }));
        const r = await simulate(combat, { params, timeline, react: prayerReact, stops: xp(25) });
        expect(r.sends.some(a => a.includes('Prayer potion'))).toBe(true);
    });

    test('a protection click that does not take twice ends the run when the fight is not safe without it', async () => {
        const r = await simulate(combat, { params, timeline: tab(coop.series(1)) });
        expect(r.result.code).toBe('out-of-prayer');
        expect(r.sends).toEqual(Array<string>(2).fill('Protect from Melee on'));
    });

    test('one dropped protection click is retried and does not fail the run', async () => {
        let dropped = false;
        const r = await simulate(combat, {
            params,
            timeline: tab(kill(coop, 60, 40)),
            react: (action, state) => {
                if (!dropped && action.type === 'togglePrayer') {
                    dropped = true;
                    return undefined;
                }
                return prayerReact(action, state);
            },
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends.slice(0, 2)).toEqual(Array<string>(2).fill('Protect from Melee on'));
    });

    test('a strength prayer that will not turn on only counts toward the streak, never `out-of-prayer`', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Ultimate Strength'] },
            timeline: tab(coop.series(1)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).not.toBe('out-of-prayer');
        expect(r.sends).toEqual(Array<string>(3).fill('Ultimate Strength on'));
    });

    test('a failing toggle fails the run after three tries where the fight is safe', async () => {
        const r = await simulate(combat, {
            params: { ...params, food: ['Shark'] },
            timeline: tab(coop.inv('Shark', 3, { id: 385 }).series(1)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(
            /^prayer-on: could not turn Protect from Melee on: Protect from Melee did not turn on$/,
        );
        expect(r.sends).toEqual(Array<string>(3).fill('Protect from Melee on'));
    });

    test('preflight refuses a prayer the level does not allow, and an empty prayer tab', async () => {
        const low = await simulate(combat, { params, timeline: tab(coop.series(1), { level: 20 }) });
        expect(low.result.reason).toBe('preflight: Protect from Melee needs Prayer 43, the bot has 20');
        const dry = await simulate(combat, { params, timeline: tab(coop.series(1), { points: 0 }) });
        expect(dry.result.reason).toBe('preflight: no prayer points left for prayers');
    });

    test('an unknown prayer name is an invalid param', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Protect from Fire'] },
            timeline: coop.series(1),
        });
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toContain('not a prayer name');
    });
});

/** No chicken until tick `at`, then one beside the bot. */
const respawns = (at: number) => base.series(at + 10, (w, i) => (i >= at ? chickenAt(w) : w).fighting(false));
const kills = (at: number) =>
    base.series(at + 20, (w, i) => {
        if (i < at) return w;
        const f = chickenAt(w);
        return i >= at + 14 ? f.fighting(false).skill('Attack', 1, 25) : i >= at + 8 ? f.fighting(CHICKEN) : f;
    });

describe('combat: level params', () => {
    test('minLevel above maxLevel, and `level` with a range, are invalid params', async () => {
        for (const extra of [
            { minLevel: 30, maxLevel: 20 },
            { level: 30, minLevel: 20 },
            { level: 30, maxLevel: 40 },
        ]) {
            const r = await simulate(combat, { params: { ...PARAMS, ...extra }, timeline: coop.series(1) });
            expect(r.result.status).toBe('error');
        }
        const ok = await simulate(combat, {
            params: { ...PARAMS, minLevel: 1, maxLevel: 5 },
            timeline: kill(coop),
            stops: xp(25),
        });
        expect(ok.result.status).toBe('done');
    });
});

/** The world of the `prefer` tests: the bot at `x` in the coop's row, its chickens, and what the bot then sent. */
const henAt = (x: number) =>
    world()
        .player({ at: { x, z: COOP.z } })
        .skill('Attack', 1, 0)
        .combatStyle(0);
const hen = (w: ReturnType<typeof world>, x: number, index: number, inCombat = false) =>
    w.npc('Chicken', x, COOP.z, { index, options: ['Attack'], inCombat });
type Sim = Awaited<ReturnType<typeof simulate>>;
const picks = (r: Sim) =>
    r.driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : []));
const walksOf = (r: Sim) =>
    r.driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'walkTo' ? [c.action] : []));

describe('combat: prefer', () => {
    const PART = { x: COOP.x + 9, z: COOP.z, radius: 4 };
    const params = { ...PARAMS, area: { ...AREA, radius: 14 }, prefer: PART };

    test('a target in the preferred part comes before a nearer one outside it', async () => {
        const w = hen(hen(henAt(COOP.x), COOP.x + 1, 5), PART.x, 6);
        const r = await simulate(combat, { params, timeline: w.series(30), react: walking() });
        expect(picks(r)[0]).toBe(6);
        const plain = await simulate(combat, {
            params: { ...params, prefer: undefined },
            timeline: w.series(30),
            react: walking(),
        });
        expect(picks(plain)[0]).toBe(5);
    });

    test('with those taken by other players, the nearest of the others is fought', async () => {
        const w = hen(hen(henAt(COOP.x), COOP.x + 1, 5), PART.x, 6, true);
        const r = await simulate(combat, { params, timeline: w.series(30), react: walking() });
        expect(picks(r)[0]).toBe(5);
    });

    test('with no free target in view it goes to the centre of the area, once, and waits there', async () => {
        const w = hen(henAt(PART.x), PART.x + 1, 6, true);
        const r = await simulate(combat, { params, timeline: w.series(40), react: walking() });
        expect(picks(r)).toEqual([]);
        expect(walksOf(r).length).toBeGreaterThan(0);
        for (const a of walksOf(r)) expect(Math.hypot(a.x - AREA.x, a.z - AREA.z)).toBeLessThanOrEqual(5);
        const home = await simulate(combat, { params, timeline: hen(henAt(COOP.x), PART.x, 6, true).series(40) });
        expect(walksOf(home)).toEqual([]);
    });

    test('from outside the area the walk goes to the preferred part', async () => {
        const w = hen(henAt(COOP.x + 30), PART.x, 6);
        const r = await simulate(combat, { params, timeline: w.series(10), react: walking() });
        expect(walksOf(r)[0]!.x).toBeGreaterThanOrEqual(PART.x - 3);
    });

    test('a preferred part whose centre lies outside the area is refused', () => {
        const far = combat.params.safeParse({ ...params, prefer: { ...PART, x: COOP.x + 40 } });
        expect(far.success).toBe(false);
    });
});

describe('combat: respawnWaitTicks', () => {
    test('by default a target that returns after 100 ticks (the server default respawn) is waited for', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: kills(100), stops: xp(25) });
        expect(r.result.reason).toBe('reached +25 Attack xp');
    });

    test('by default a target that never returns fails the run after the default wait', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: respawns(400) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(110);
        expect(r.driver.state().tick).toBeLessThan(140);
    });

    test('a respawnWaitTicks under the shortest wait still takes the usual looks', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, respawnWaitTicks: 2 }, timeline: respawns(400) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(r.driver.state().tick).toBeLessThan(70);
    });

    test('with respawnWaitTicks the loop waits for the target and then fights it', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, respawnWaitTicks: 150 },
            timeline: kills(100),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Attack xp');
        expect(r.sends).toEqual([ATTACK]);
    });

    test('and fails once the wait is used up', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, respawnWaitTicks: 150 }, timeline: respawns(400) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(140);
        expect(r.driver.state().tick).toBeLessThan(170);
    });

    test('is capped, so a huge wait is an invalid param', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, respawnWaitTicks: 5000 }, timeline: coop.series(1) });
        expect(r.result.status).toBe('error');
    });
});

/** 49 max HP, `n` Chickens (the target) all fighting the bot, at `hp`; the fight dies out at tick 8. */
const swarm = (n: number, hp: number) => {
    let w = base.player({ maxHp: 49, hp, inCombat: true, lastDamageTick: 0 }).inv('Shrimps', 6);
    for (let k = 0; k < n; k++)
        w = w.npc('Chicken', COOP.x + 1, COOP.z + k, {
            index: CHICKEN + k,
            options: ['Attack'],
            attacking: true,
            combatLevel: 1,
        });
    return w.series(12, (f, i) =>
        i >= 8 ? f.fighting(false).skill('Attack', 1, 25) : f.player({ lastDamageTick: 0 }),
    );
};

describe('combat: the low-HP line rises with the attackers on the bot', () => {
    test('three attackers at 30/49 (61%): the guard eats before the first attack', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'], eatBelow: 0.1 },
            timeline: swarm(3, 30),
            react: healing(5),
            stops: xp(25),
        });
        expect(r.sends[0]).toBe('Eat Shrimps');
    });

    test('a single attacker at 30/49 is not over-eaten: it fights on', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'], eatBelow: 0.1 },
            timeline: swarm(1, 30),
            stops: xp(25),
        });
        expect(r.sends).not.toContain('Eat Shrimps');
        expect(r.result.reason).toBe('reached +25 Attack xp');
    });
});

describe('combat: an eat the server ignored under fire', () => {
    test('is sent again after a short wait, not after the full eat wait', async () => {
        let ignored = false;
        const healingReact = healing(20)!;
        const react: TimelineOptions['react'] = (action, state) => {
            if (!ignored && action.type === 'useInventoryItem') {
                ignored = true; // the server's 2-tick eat delay: no message, no effect
                return undefined;
            }
            return healingReact(action, state);
        };
        const hurt = swarm(3, 10);
        const r = await simulate(combat, {
            params: { ...PARAMS, food: ['Shrimps'], eatBelow: 0.1 },
            timeline: hurt,
            react,
            stops: xp(25),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Eat Shrimps', 'Eat Shrimps']);
        expect(r.result.reason).toBe('reached +25 Attack xp');
    });
});

/** A fight from tick 2 to `killAt`; the chicken is gone after it (a corpse is gone by then), and `extra` shapes every tick. */
const fightThenGone = (killAt: number, extra: (w: World, i: number) => World = w => w, n = 30) =>
    coop.series(n, (w, i) => {
        if (i >= killAt) return extra(base.fighting(false).skill('Attack', 1, 25), i);
        return extra(i >= 2 ? w.fighting(CHICKEN) : w, i);
    });
const fullPack = (w: World) => {
    let f = w;
    for (let i = 0; i < 28; i++) f = f.inv(`Junk ${i}`, 1, { id: 9000 + i });
    return f;
};

describe('combat: kills, loot and full-pack diagnostics', () => {
    const COW = 11;
    test('kills counts the target dying, not another NPC leaving or a fight that broke off', async () => {
        // A cow vanishes mid-fight (another player's kill): it is not ours.
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: fightThenGone(6, (w, i) => (i < 4 ? w.npc('Cow', COOP.x, COOP.z + 2, { index: COW }) : w)),
            stops: xp(25),
        });
        expect(r.result.diagnostics?.kills).toBe(1);
        // The fight ends with the chicken still standing alive: no kill.
        const broke = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(30, (w, i) => (i >= 2 && i < 6 ? w.fighting(CHICKEN) : w)),
            stops: [{ kind: 'ticks', amount: 12 }] as unknown as StopCondition[],
        });
        expect(broke.result.diagnostics?.kills).toBe(0);
    });

    test('a kill whose stop fires while still fighting counts; an engaged NPC still alive at the end does not', async () => {
        // The chicken is gone on the killing blow but the fight state lingers (inCombat stays true).
        const lingering = coop.series(12, (w, i) => {
            if (i < 2) return w;
            return i >= 6 ? base.fighting(CHICKEN).skill('Attack', 1, 25) : w.fighting(CHICKEN);
        });
        const gone = await simulate(combat, { params: PARAMS, timeline: lingering, stops: xp(25) });
        expect(gone.result.diagnostics?.kills).toBe(1);
        // XP target reached with the chicken still standing and fought: no kill.
        const alive = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(12, (w, i) => (i >= 2 ? w.fighting(CHICKEN).skill('Attack', 1, i >= 6 ? 25 : 0) : w)),
            stops: xp(25),
        });
        expect(alive.result.diagnostics?.kills).toBe(0);
    });

    test('a new fight beginning before the old target is seen gone still counts the old kill', async () => {
        const SECOND = 12;
        const tl = coop.series(14, (w, i) => {
            if (i < 2) return w;
            if (i < 6) return w.fighting(CHICKEN);
            // Chicken 1 is gone; the bot has already turned on a second chicken.
            return base.npc('Chicken', COOP.x + 1, COOP.z + 1, { index: SECOND, options: ['Attack'] }).fighting(SECOND);
        });
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: tl,
            stops: [{ kind: 'ticks', amount: 12 }] as unknown as StopCondition[],
        });
        // The first chicken died (counted when the second fight began); the second is alive at the end.
        expect(r.result.diagnostics?.kills).toBe(1);
    });

    test('lootPicked counts the pickups', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: [
                ...fightThenGone(6, (w, i) => (i < 6 ? w : feathersDropped(w)), 12),
                ...fightThenGone(6, w => w.inv('Feather', 5, { id: FEATHER }), 12).slice(11),
            ],
            stops: [],
        });
        expect(r.sends).toContain('take Feather');
        expect(r.result.diagnostics?.lootPicked).toBe(1);
        expect(r.result.diagnostics?.kills).toBe(1);
    });

    test('fullPackTicks grows while loot lies in reach and the pack is full; a free slot stops it', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'ignore' },
            // The feathers drop with the kill on tick 8, and the pack is full from then on.
            timeline: fightThenGone(8, (w, i) => (i >= 8 ? fullPack(feathersDropped(w)) : w)),
            stops: [{ kind: 'ticks', amount: 16 }] as unknown as StopCondition[],
        });
        expect(r.result.diagnostics?.fullPackTicks).toBeGreaterThan(0);
        expect(r.result.diagnostics?.lootPicked).toBe(0);
        const open = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'ignore' },
            timeline: fightThenGone(8, (w, i) => (i >= 8 ? feathersDropped(w) : w)),
            stops: xp(25),
        });
        expect(open.result.diagnostics?.fullPackTicks).toBe(0);
        expect(open.result.warnings).toBeUndefined();
    });

    test('a full pack that left wanted loot warns once per distinct drop, naming the item', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'ignore' },
            timeline: fightThenGone(8, (w, i) => (i >= 8 ? fullPack(feathersDropped(w)) : w)),
            stops: [{ kind: 'ticks', amount: 16 }] as unknown as StopCondition[],
        });
        expect(r.result.warnings).toHaveLength(1);
        const line = r.result.warnings?.[0] ?? '';
        expect(line).toContain('Feather');
        expect(line).toContain('1 distinct drop,');
        expect(line).toContain('fullPackTicks');
        expect(line).toContain('onFull: "stop"');
    });

    test('onFull stop ends done after the fight, naming the full pack', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], onFull: 'stop' },
            // The pack fills and the feathers drop on tick 4, mid-fight.
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? fullPack(feathersDropped(w)) : w)),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toContain('pack full');
        // Never walked off mid-fight: the one attack, then the end once the fight was over.
        expect(r.sends).toEqual([ATTACK]);
        expect(r.steps.at(-1)).toBe('pack-full');
        expect(r.result.diagnostics?.kills).toBe(1);
    });

    test('without onFull stop the run goes on, and a full pack with nothing to loot does not end it', async () => {
        const off = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'ignore' },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? fullPack(feathersDropped(w)) : w)),
        });
        expect(off.steps).not.toContain('pack-full');
        expect(off.result.reason).toBe('fight: no free reachable Chicken in the area');
        const nothing = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], onFull: 'stop' },
            timeline: fightThenGone(8, w => fullPack(w)),
        });
        expect(nothing.steps).not.toContain('pack-full');
    });
});

const full = (w: World) => feathersDropped(fullPack(w));
const heldStackFullPack = (w: World) => {
    let f = w.inv('Feather', 9, { id: FEATHER });
    for (let i = 0; i < 27; i++) f = f.inv(`Junk ${i}`, 1, { id: 9000 + i });
    return f;
};
/** A full pack holding `trout` Trout (separate slots) and Junk for the rest but `spare` slots. */
const fullWithFood = (w: World, trout = 2, spare = 0) => {
    let f = w;
    for (let i = 0; i < 28 - trout - spare; i++) f = f.inv(`Junk ${i}`, 1, { id: 9000 + i });
    return f.inv('Trout', trout, { id: 333 });
};

/** A full pack holding two Trout and one `name`. */
const twoTroutAnd = (name: string, id: number) => (w: World) =>
    fullWithFood(w, 2, 1).inv(name, 1, { id, ...(name === 'Kebab' && { options: [{ text: 'Eat', opIndex: 1 }] }) });

/** An `eat` run with a full `pack` (three Trout in it) that keeps `roomFood` of the food. */
const keeping = (roomFood: number, pack: (w: World) => World = w => fullWithFood(w, 3)) =>
    simulate(combat, {
        params: {
            ...PARAMS,
            loot: ['Feather'],
            lootMakeRoom: 'eat',
            food: ['Trout', 'Kebab'],
            lootJunk: ['Vial'],
            roomFood,
        },
        timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(pack(w)) : w)),
        react: consume,
    });

/** A full-pack `eat` run whose first `ignored` eats the server drops. */
const eatIgnoring = (ignored: number) => {
    let eats = 0;
    return simulate(combat, {
        params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'eat', food: ['Trout'] },
        timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(fullWithFood(w)) : w)),
        react: (a, s) => (a.type === 'useInventoryItem' && ++eats <= ignored ? undefined : consume(a, s)),
    });
};
describe('combat: loot order', () => {
    test('a nearer `lootNear` item comes after `loot`, so it takes no slot made for that', () => {
        expect(nearAndFar()).toEqual(['Feather', 'Ashes']);
    });
});

/** What an `eat` run burying Big bones does after a kill beside `drop`, its pack holding 3 Trout and `spare` free slots. */
const boneRun = (spare: number, drop: (w: World) => World, roomFood = 1) =>
    simulate(combat, {
        params: {
            ...PARAMS,
            loot: ['Herb'],
            buryBones: true,
            bones: ['Big bones'],
            boneSlot: true,
            lootMakeRoom: 'eat',
            food: ['Trout'],
            roomFood,
        },
        timeline: killedThenDrop(w => fullWithFood(drop(w), 3, spare)),
        react: consume,
        stops: [{ kind: 'ticks', amount: 20 }] as unknown as StopCondition[],
    });
/** A pickup moves the item into the pack's first free slot and a bury takes the bone out, on top of what `consume` does. */
const packing: TimelineOptions['react'] = (action, state) => {
    if (action.type === 'pickupItem')
        return s => {
            const slot = Array.from({ length: 28 }, (_, i) => i).find(i => !s.inventory.some(h => h.slot === i));
            const lies = s.groundItems.find(g => g.id === action.itemId && g.x === action.x && g.z === action.z);
            if (!lies || slot === undefined) return s;
            const optionsWithIndex = /bones/i.test(lies.name) ? [{ text: 'Bury', opIndex: 1 }] : [];
            const item = { slot, id: lies.id, name: lies.name, count: 1, optionsWithIndex };
            return { ...s, groundItems: s.groundItems.filter(g => g !== lies), inventory: [...s.inventory, item] };
        };
    const used = action.type === 'useInventoryItem' && state.inventory.find(i => i.slot === action.slot);
    if (used && /bones/i.test(used.name)) return takeOne(used.id, used.slot);
    return consume(action, state);
};
const herbDrop = (w: World) => w.ground('Herb', COOP.x + 1, COOP.z + 1, 1, { id: 199 });
const boneDrop = (name: string) => (w: World) => w.ground(name, COOP.x + 1, COOP.z + 1, 1, { id: 532 });

const countOf = (sends: string[], what: string) => sends.filter(x => x === what).length;

const withRoomFor = (roomFor: string[] | undefined, spare: number) =>
    simulate(combat, {
        params: {
            ...PARAMS,
            loot: ['Herb', 'Chaos rune'],
            lootMakeRoom: 'eat',
            food: ['Trout'],
            roomFood: 1,
            ...(roomFor && { roomFor }),
        },
        timeline: killedThenDrop(w =>
            fullWithFood(w.ground('Chaos rune', COOP.x + 1, COOP.z + 1, 4, { id: 562 }), 3, spare),
        ),
        react: consume,
        stops: [{ kind: 'ticks', amount: 20 }] as unknown as StopCondition[],
    });

describe('combat: loot with a full pack', () => {
    test('a full pack with wanted loot in reach fails, naming the item, once the fight is over', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'fail' },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? full(w) : w)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain("pack full: can't loot Feather");
        expect(r.result.code).toBe('pack-full');
        expect(r.steps.at(-1)).toBe('no-room');
        expect(r.events.some(e => JSON.stringify(e).includes('[loot-skip] Feather at'))).toBe(true);
    });

    test('lootMakeRoom eat eats a food item, then picks the loot up', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'eat', food: ['Trout'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(fullWithFood(w)) : w)),
            react: consume,
        });
        expect(r.sends).toContain('Eat Trout');
        expect(r.sends).toContain('take Feather');
    });

    test('lootMakeRoom eat sends an ignored eat again, and fails when none lands', async () => {
        const once = await eatIgnoring(1);
        expect(once.sends.filter(x => x === 'Eat Trout').length).toBe(2);
        expect(once.sends).toContain('take Feather');
        const never = await eatIgnoring(Infinity);
        expect(never.result.code).toBe('pack-full');
        expect(never.result.reason).toContain('eat Trout failed: Failed to eat Trout');
    });

    test('lootMakeRoom eat with no food fails; drop-junk drops the listed item', async () => {
        const none = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'eat', food: ['Trout'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? full(w) : w)),
        });
        expect(none.result.code).toBe('pack-full');
        const junk = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'drop-junk', lootJunk: ['Junk 3'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? full(w) : w)),
            react: consume,
        });
        expect(junk.sends).toContain('drop Junk 3');
        expect(junk.sends).toContain('take Feather');
    });

    test('roomFood keeps that many: the loot is left and the fight goes on; one more is eaten for it', async () => {
        const kept = await keeping(3);
        expect(kept.sends.some(x => /trout/i.test(x))).toBe(false);
        expect(kept.result.code).not.toBe('pack-full');
        expect((await keeping(2)).sends.some(x => /trout/i.test(x))).toBe(true);
    });

    test('an empty vial goes before any food, whatever roomFood keeps, and a Kebab before the Trout', async () => {
        const vial = await keeping(9, twoTroutAnd('Vial', 229));
        expect(vial.sends.some(x => /drop vial/i.test(x))).toBe(true);
        expect(vial.sends.some(x => /^eat /i.test(x))).toBe(false);
        const kebab = await keeping(2, twoTroutAnd('Kebab', 1971));
        const bites = kebab.sends.filter(x => /^eat /i.test(x));
        expect(bites[0]).toMatch(/kebab/i);
    });

    test('lootMakeRoom eat keeps the last food: one Trout is never eaten', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'eat', food: ['Trout'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(fullWithFood(w, 1)) : w)),
            react: consume,
        });
        expect(r.sends).not.toContain('Eat Trout');
        expect(r.result.code).toBe('pack-full');
        expect(r.result.reason).toContain('no spare food (reserve 1, 1 held');
        expect(r.result.reason).toContain('28 slots used');
    });

    test('lootMakeRoom drop-junk with nothing to drop names the lootJunk param and the pack', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'], lootMakeRoom: 'drop-junk', lootJunk: ['Rubbish'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? full(w) : w)),
        });
        expect(r.result.code).toBe('pack-full');
        expect(r.result.reason).toContain('no junk to drop (lootJunk ["Rubbish"])');
        expect(r.result.reason).toContain('28 slots used');
    });

    test('bones for buryBones on the ground with a full pack never trigger make-room or the fail', async () => {
        for (const lootMakeRoom of ['fail', 'eat', 'drop-junk'] as const) {
            const r = await simulate(combat, {
                params: { ...PARAMS, buryBones: true, lootMakeRoom, food: ['Trout'], lootJunk: ['Junk 3'] },
                timeline: killedThenDrop(w => fullWithFood(w.ground('Bones', COOP.x + 1, COOP.z + 1, 1, { id: 526 }))),
                stops: [{ kind: 'ticks', amount: 20 }] as unknown as StopCondition[],
            });
            expect(r.result.code, lootMakeRoom).not.toBe('pack-full');
            expect(r.steps, lootMakeRoom).not.toContain('make-room');
            expect(r.steps, lootMakeRoom).not.toContain('no-room');
            expect(r.events.some(e => JSON.stringify(e).includes('[loot-skip]'))).toBe(false);
        }
    });

    test('boneSlot: the last slot is for a bone; other loot makes its own room above roomFood, else it stays', async () => {
        const taken = await boneRun(1, boneDrop('Big bones'));
        expect(taken.sends).toContain('take Big bones');
        expect(taken.sends).not.toContain('Eat Trout');
        const paid = await boneRun(1, herbDrop);
        expect(paid.sends.indexOf('Eat Trout')).toBeGreaterThanOrEqual(0);
        expect(paid.sends.indexOf('take Herb')).toBeGreaterThan(paid.sends.indexOf('Eat Trout'));
        const left = await boneRun(1, herbDrop, 3);
        expect(left.sends).not.toContain('Eat Trout');
        expect(left.sends).not.toContain('take Herb');
        expect((await boneRun(2, herbDrop, 3)).sends).toContain('take Herb');
    });

    test('roomFor: no food is given up for the loot it leaves out, which a free slot still takes', async () => {
        expect((await withRoomFor(undefined, 0)).sends).toContain('Eat Trout');
        const kept = await withRoomFor(['Herb'], 0);
        expect(kept.sends).not.toContain('Eat Trout');
        expect(kept.result.code).not.toBe('pack-full');
        expect((await withRoomFor(['Herb'], 1)).sends).toContain('take Chaos rune');
    });

    test('boneSlot: a full pack makes room for a wanted bone, never for one it leaves nor under roomFood', async () => {
        const made = await boneRun(0, boneDrop('Big bones'));
        expect(made.sends.indexOf('take Big bones')).toBeGreaterThan(made.sends.indexOf('Eat Trout'));
        expect(made.sends).toContain('Eat Trout');
        expect((await boneRun(0, boneDrop('Big bones'), 3)).sends).not.toContain('Eat Trout');
        const plain = await boneRun(0, boneDrop('Bones'));
        expect(plain.sends).not.toContain('Eat Trout');
        expect((await boneRun(2, boneDrop('Bones'))).sends).not.toContain('take Bones');
    });

    test('a 28-slot pack takes bone after bone and the herbs its food allows, and keeps the bones their slot', async () => {
        // Four Trout, two of them to keep. Four kills drop a bone each, two of them a herb beside it.
        const drops = [8, 24, 40, 56];
        const look = (at0: World, tick: number) => {
            let w = fullWithFood(at0, 4)
                .fighting(false)
                .skill('Attack', 1, 25 * drops.filter(at => tick >= at).length);
            drops.forEach((at, n) => {
                if (tick < at) return;
                w = w.ground('Big bones', COOP.x + (n % 2), COOP.z + (n < 2 ? 1 : -1), 1, { id: 532 });
                if (n % 2 === 0) w = w.ground('Herb', COOP.x + 1, COOP.z + (n < 2 ? 1 : -1), 1, { id: 199 });
            });
            // Its chicken stands there again ten ticks after each kill, and is fought for four.
            const next = drops.find(at => tick < at);
            if (next === undefined || tick < next - 6) return w;
            return chickenAt(tick >= next - 4 ? w.fighting(CHICKEN) : w);
        };
        const r = await simulate(combat, {
            params: {
                ...PARAMS,
                loot: ['Herb'],
                buryBones: true,
                bones: ['Big bones'],
                boneSlot: true,
                lootMakeRoom: 'eat',
                food: ['Trout'],
                roomFood: 2,
                respawnWaitTicks: 60,
            },
            timeline: base.series(90, look),
            react: packing,
            stops: [{ kind: 'ticks', amount: 80 }] as unknown as StopCondition[],
        });
        const n = (what: string) => r.sends.filter(x => x === what).length;
        expect(n('take Big bones')).toBe(4);
        expect(n('Bury Big bones')).toBe(4);
        // Two of the four Trout pay for the bones' slot and the first herb's; the second herb lies, for the last slot is the bones'.
        expect(n('Eat Trout')).toBe(2);
        expect(n('take Herb')).toBe(1);
    });

    test('roomFor: with bones to bury the food goes for them and the herb, not for the runes that dropped before it', async () => {
        // Three kills with a full pack and three Trout to give: bone + Chaos rune, bone + Blood rune, bone + Herb.
        const drops = [
            { at: 8, name: 'Chaos rune', id: 562 },
            { at: 24, name: 'Blood rune', id: 565 },
            { at: 40, name: 'Herb', id: 199 },
        ];
        const look = (at0: World, tick: number) => {
            let w = fullWithFood(at0, 5)
                .fighting(false)
                .skill('Attack', 1, 25 * drops.filter(d => tick >= d.at).length);
            drops.forEach(({ at, name, id }, n) => {
                if (tick < at) return;
                w = w
                    .ground('Big bones', COOP.x + (n % 2), COOP.z + (n < 2 ? 1 : -1), 1, { id: 532 })
                    .ground(name, COOP.x + (n % 2), COOP.z + (n < 2 ? 1 : -1), 1, { id });
            });
            const next = drops.find(d => tick < d.at)?.at;
            if (next === undefined || tick < next - 6) return w;
            return chickenAt(tick >= next - 4 ? w.fighting(CHICKEN) : w);
        };
        const sends = async (roomFor?: string[]) =>
            (
                await simulate(combat, {
                    params: {
                        ...PARAMS,
                        loot: ['Chaos rune', 'Blood rune', 'Herb'],
                        ...(roomFor && { roomFor }),
                        buryBones: true,
                        bones: ['Big bones'],
                        boneSlot: true,
                        lootMakeRoom: 'eat',
                        food: ['Trout'],
                        roomFood: 2,
                        respawnWaitTicks: 60,
                    },
                    timeline: base.series(75, look),
                    react: packing,
                    stops: [{ kind: 'ticks', amount: 65 }] as unknown as StopCondition[],
                })
            ).sends;
        const all = await sends();
        expect([countOf(all, 'Eat Trout'), countOf(all, 'take Herb')]).toEqual([3, 0]);
        const kept = await sends(['Herb']);
        expect([countOf(kept, 'Eat Trout'), countOf(kept, 'take Herb')]).toEqual([2, 1]);
        expect(countOf(kept, 'Bury Big bones')).toBe(3);
    });

    test('a free slot loots as before, and a held stack takes the item with a full pack', async () => {
        const open = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(w) : w)),
        });
        expect(open.sends).toContain('take Feather');
        expect(open.result.code).not.toBe('pack-full');
        const stack = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? feathersDropped(heldStackFullPack(w)) : w)),
        });
        expect(stack.sends).toContain('take Feather');
        expect(stack.result.code).not.toBe('pack-full');
    });

    test('the default ignores a full pack: no failure, a rate-limited [loot-skip] line per item', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Feather'] },
            timeline: fightThenGone(8, (w, i) => (i >= 4 ? full(w) : w)),
            stops: [{ kind: 'ticks', amount: 40 }] as unknown as StopCondition[],
        });
        expect(r.result.code).not.toBe('pack-full');
        const lines = r.events.filter(e => JSON.stringify(e).includes('[loot-skip] Feather at'));
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.length).toBeLessThan(4);
    });
});

describe('combat: seenOutsideArea diagnostic', () => {
    /** The only chicken stands 12 tiles out, beyond the area (radius 8). */
    const outside = chickenAt(base, COOP.x + 12, COOP.z);
    /** Forty looks of three ticks (the default respawnWaitTicks), the last one ends the run. */
    const IDLE = 39 * 3;

    test('a free chicken in view outside the area while idle warns, naming its tile', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: outside.series(1) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in the area');
        expect(r.result.diagnostics).toEqual({
            kills: 0,
            lootPicked: 0,
            fullPackTicks: 0,
            idleTicks: IDLE,
            seenOutsideAreaTicks: IDLE,
            nearestOutsideArea: { name: 'Chicken', x: COOP.x + 12, z: COOP.z },
        });
        expect(r.result.warnings).toHaveLength(1);
        expect(r.result.warnings?.[0]).toContain('seenOutsideArea');
        expect(r.result.warnings?.[0]).toContain(`(${COOP.x + 12},${COOP.z})`);
        expect(r.result.warnings?.[0]).toContain('widen the area to radius 12');
        expect(r.sends).toEqual([]);
    });

    test('the warning needs more than a tenth of the idle ticks', async () => {
        // Seen for the first 3 of 117 idle ticks (one look, 3%), then gone.
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: base.series(30, (w, i) => (i < 3 ? chickenAt(w, COOP.x + 12, COOP.z) : w)),
        });
        expect(r.result.diagnostics?.idleTicks).toBe(IDLE);
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(3);
        expect(r.result.warnings).toBeUndefined();
        // Four looks (12 of 117 idle ticks, 10.3%) cross the line.
        const more = await simulate(combat, {
            params: PARAMS,
            timeline: base.series(30, (w, i) => (i < 12 ? chickenAt(w, COOP.x + 12, COOP.z) : w)),
        });
        expect(more.result.diagnostics?.seenOutsideAreaTicks).toBe(12);
        expect(more.result.warnings).toHaveLength(1);
    });

    test('nothing outside the area: counts idle ticks, no warning', async () => {
        const taken = base.npc('Chicken', COOP.x + 1, COOP.z, { options: ['Attack'], inCombat: true });
        const r = await simulate(combat, { params: PARAMS, timeline: taken.series(1) });
        expect(r.result.diagnostics).toEqual({
            kills: 0,
            lootPicked: 0,
            fullPackTicks: 0,
            idleTicks: IDLE,
            seenOutsideAreaTicks: 0,
        });
        expect(r.result.warnings).toBeUndefined();
    });

    test('an outside chicken that is busy, unreachable or of another kind does not count', async () => {
        const w = base
            .npc('Chicken', COOP.x + 12, COOP.z, { index: 9, options: ['Attack'], inCombat: true })
            .npc('Chicken', COOP.x + 13, COOP.z, { index: 10, options: ['Attack'], reachable: false })
            .npc('Cow', COOP.x + 14, COOP.z, { index: 11, options: ['Attack'] });
        const r = await simulate(combat, { params: PARAMS, timeline: w.series(1) });
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(0);
        expect(r.result.warnings).toBeUndefined();
    });

    test('a successful kill with no idling reports nothing', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: fightThenGone(6),
            react: walking(),
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
        // No idling: the area report is empty, the counts are all there is.
        expect(r.result.diagnostics).toEqual({ kills: 1, lootPicked: 0, fullPackTicks: 0 });
        expect(r.result.warnings).toBeUndefined();
    });

    test('visible mode takes those targets, so nothing is counted', async () => {
        const w = base.npc('Chicken', COOP.x + 12, COOP.z, { index: 9, options: ['Attack'], inCombat: true });
        const r = await simulate(combat, { params: { ...PARAMS, targetRange: 'visible' }, timeline: w.series(1) });
        expect(r.result.reason).toBe('fight: no free reachable Chicken in view');
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(0);
        expect(r.result.warnings).toBeUndefined();
    });

    describe('near the Wilderness', () => {
        const EDGE = { x: 3100, z: 3490 };
        const edgeParams = { target: 'Chicken', area: { ...EDGE, radius: 4 } };
        const edge = world().player({ at: EDGE }).skill('Attack', 1, 0).combatStyle(0);

        test('a chicken within three tiles of it is not counted; a further one is', async () => {
            const near = edge.npc('Chicken', EDGE.x, 3518, { index: CHICKEN, options: ['Attack'] });
            const a = await simulate(combat, { params: edgeParams, timeline: near.series(1) });
            expect(a.result.diagnostics?.seenOutsideAreaTicks).toBe(0);
            expect(a.result.warnings).toBeUndefined();
            const far = edge.npc('Chicken', EDGE.x, 3512, { index: CHICKEN, options: ['Attack'] });
            const b = await simulate(combat, { params: edgeParams, timeline: far.series(1) });
            expect(b.result.warnings).toHaveLength(1);
        });
    });
});

const takes = (r: Simulation) => r.sends.filter(s => s.startsWith('take'));

const stack = (n: number) => (w: World) => w.ground('Feather', COOP.x + 1, COOP.z, n, { id: FEATHER });

// Fight 2-5, drop 6-9, picked up (gone) 10-15, fight again 16-19, second drop from 20.
const rekill = (second: boolean) =>
    base.series(60, (w, i) => {
        if (i < 2) return chickenAt(w);
        if (i < 6) return chickenAt(w.fighting(CHICKEN));
        if (i < 10) return stack(1)(w.fighting(false));
        if (i < 16) return w.fighting(false);
        if (second && i < 20) return chickenAt(w.fighting(CHICKEN));
        return second && i >= 20 ? stack(1)(w.fighting(false)) : w.fighting(false);
    });

describe("combat: loot is limited to the bot's own kills (Iron Man safety)", () => {
    const FAR_TILE = { x: COOP.x - 3, z: COOP.z + 3 };
    const params = { ...PARAMS, loot: ['Feather'] };
    const run = (timeline: ReturnType<typeof killedThenDrop>) =>
        simulate(combat, { params, timeline, stops: [{ kind: 'ticks', amount: 30 }] as unknown as StopCondition[] });

    test('an item that appears on the kill tile after the kill is looted', async () => {
        const r = await run(killedThenDrop(feathersDropped));
        expect(takes(r)).toContain('take Feather');
    });

    test('an item already on the ground before the kill is not looted, even on the kill tile', async () => {
        const r = await run(killedThenDrop(w => w, 6).map(s => feathersDropped(world(s)).build()));
        expect(takes(r)).toEqual([]);
    });

    test('an item that appears far from any kill tile after the kill is not looted', async () => {
        const r = await run(killedThenDrop(w => w.ground('Feather', FAR_TILE.x, FAR_TILE.z, 1, { id: FEATHER })));
        expect(takes(r)).toEqual([]);
    });

    test('an item that appears long after the kill is not looted', async () => {
        const r = await run(
            killedThenDrop(w => w, 6).map((s, i) =>
                i >= 6 + KILL_LOOT_WINDOW_TICKS + 2 ? feathersDropped(world(s)).build() : s,
            ),
        );
        expect(takes(r)).toEqual([]);
    });

    test('a stack added to on the kill tile (already in view before) is not looted', async () => {
        // One feather lay there already; the kill adds more to the same item id and tile: it is one shared stack.
        const tl = killedThenDrop(w => w.ground('Feather', COOP.x + 1, COOP.z, 6, { id: FEATHER })).map((s, i) =>
            i < 6
                ? world(s)
                      .ground('Feather', COOP.x + 1, COOP.z, 1, { id: FEATHER })
                      .build()
                : s,
        );
        const r = await run(tl);
        expect(takes(r)).toEqual([]);
    });

    test('a fight that stops with the NPC alive leaves loot rights for the window only', async () => {
        // Fighting from tick 2, broken off on tick 6 with the chicken still standing; a pile shows up 60 ticks later.
        const alive = base.series(100, (w, i) => chickenAt(i >= 2 && i < 6 ? w.fighting(CHICKEN) : w));
        const late = alive.map((s, i) => (i >= 66 ? feathersDropped(world(s)).build() : s));
        const r = await simulate(combat, {
            params,
            timeline: late,
            stops: [{ kind: 'ticks', amount: 90 }] as unknown as StopCondition[],
        });
        expect(takes(r)).toEqual([]);
    });

    test('fighting that flickers off for a look before the kill does not lose its loot', async () => {
        // Fighting 2-5, a look at tick 6 where it reads off with the chicken alive, the chicken gone from tick 7.
        const tl = base.series(40, (w, i) => {
            if (i < 2) return chickenAt(w);
            if (i < 6) return chickenAt(w.fighting(CHICKEN));
            if (i === 6) return chickenAt(w);
            return i >= 9 ? feathersDropped(w) : w;
        });
        const r = await run(tl);
        expect(takes(r)).toContain('take Feather');
    });

    test('a pile that leaves view for a tick and returns beside a fresh kill is not looted', async () => {
        const tl = killedThenDrop(w => w, 6).map((s, i) => (i < 4 || i >= 8 ? feathersDropped(world(s)).build() : s));
        const r = await run(tl);
        expect(takes(r)).toEqual([]);
    });

    test('a stack that grows after it became ours stops being ours', async () => {
        const grew = killedThenDrop(w => w, 6).map((s, i) => (i >= 8 ? stack(i >= 12 ? 8 : 5)(world(s)).build() : s));
        const steady = killedThenDrop(w => w, 6).map((s, i) => (i >= 8 ? stack(5)(world(s)).build() : s));
        const a = await run(grew);
        const b = await run(steady);
        expect(takes(b).length).toBeGreaterThan(0);
        expect(takes(a).length).toBeLessThan(takes(b).length);
    });

    test('a second kill on the same tile soon after the first drop was picked up is looted', async () => {
        const a = await run(rekill(true));
        const b = await run(rekill(false));
        expect(takes(b).length).toBeGreaterThan(0);
        expect(takes(a).length).toBeGreaterThan(takes(b).length);
    });

    test('an item joining our non-stackable item on its tile (a second entry) stops being ours', async () => {
        const joined = killedThenDrop(w => w, 6).map((s, i) =>
            i >= 8 ? stack(1)(stack(1)(world(s))).build() : i >= 6 ? stack(1)(world(s)).build() : s,
        );
        const alone = killedThenDrop(w => w, 6).map((s, i) => (i >= 6 ? stack(1)(world(s)).build() : s));
        const a = await run(joined);
        const b = await run(alone);
        expect(takes(b).length).toBeGreaterThan(0);
        expect(takes(a).length).toBeLessThan(takes(b).length);
    });

    test('an item dropped beside the chicken mid-fight (arrows) counts once the fight is observed', async () => {
        const r = await run(
            killedThenDrop(w => w, 12, 40).map((s, i) => (i >= 4 ? feathersDropped(world(s)).build() : s)),
        );
        expect(takes(r)).toContain('take Feather');
    });
});

/** The ticks of each attack send (the commands carry none), with the react that records them. */
const attackTicker = () => {
    const ticks: number[] = [];
    const react: TimelineOptions['react'] = (action, state) => {
        if (action.reason === ATTACK) ticks.push(state.tick);
        return consume(action, state);
    };
    return { ticks, react };
};

describe('combat: the drop trails the kill (conductor5 imp 452, ticks 107266-107267)', () => {
    const WIDE = { x: COOP.x, z: COOP.z, radius: 20 };
    const params = { target: 'Chicken', area: WIDE, loot: ['Feather'] };
    const SECOND = 6;
    const stop = [{ kind: 'ticks', amount: 40 }] as unknown as StopCondition[];
    const longStop = [{ kind: 'ticks', amount: 58 }] as unknown as StopCondition[];
    const second = (w: World, dx = 8) => w.npc('Chicken', COOP.x + dx, COOP.z, { index: SECOND, options: ['Attack'] });
    // Fight 2-5; tick 6: the bot is out of combat and chicken 5 is listed at 0 HP, no drop yet; from tick 7 it is gone
    // and the feathers lie on its tile. A free second chicken stands 8 tiles off throughout.
    const lagged = (dropAt: number | null, n = 40) =>
        base.series(n, (w, i) => {
            if (i < 2) return second(chickenAt(w));
            if (i < 6) return second(chickenAt(w.fighting(CHICKEN)));
            const f = second(w.fighting(false).skill('Attack', 1, 25));
            if (dropAt === null || i < dropAt)
                return i < 6 + 4 + 40 ? chickenAt(f, COOP.x + 1, COOP.z, { healthPercent: 0 }) : f;
            return feathersDropped(f);
        });

    test('the bot waits out the 0-HP corpse and takes the drop before attacking the next chicken', async () => {
        const r = await simulate(combat, { params, timeline: lagged(7), stops: stop });
        const take = r.sends.indexOf('take Feather');
        const attackAgain = r.sends.findIndex((x, i) => i > 0 && x === ATTACK);
        expect(take).toBeGreaterThanOrEqual(0);
        expect(attackAgain === -1 || take < attackAgain).toBe(true);
    });

    test('a kill that never drops costs at most DROP_LAG_TICKS before the next target', async () => {
        const { ticks: attackTicks, react } = attackTicker();
        await simulate(combat, { params, timeline: lagged(null), stops: stop, react });
        expect(attackTicks.length).toBeGreaterThan(1);
        // The kill is seen on tick 6; the second attack is sent within DROP_LAG_TICKS (+ the step loop's tick).
        expect(attackTicks[1]! - 6).toBeLessThanOrEqual(DROP_LAG_TICKS + 2);
    });

    test('with no loot configured the next target is attacked at once', async () => {
        const { ticks: attackTicks, react } = attackTicker();
        await simulate(combat, { params: { ...params, loot: [] }, timeline: lagged(null), stops: stop, react });
        expect(attackTicks[1]! - 6).toBeLessThanOrEqual(2);
    });

    // The bot killed chicken 5 beside it, then stands 14 tiles off (it was pulled away or chased another target) with
    // the drop in view: an owned item anywhere in the client's scan is picked up, one that is not ours is not.
    const far = (owned: boolean) =>
        base.series(60, (w, i) => {
            if (i < 10) return chickenAt(w);
            if (i < 30) return chickenAt(w.fighting(CHICKEN));
            const away = w
                .player({ at: { x: COOP.x - 13, z: COOP.z } })
                .fighting(false)
                .skill('Attack', 1, 25);
            return owned ? feathersDropped(away) : away.ground('Feather', COOP.x - 13, COOP.z + 5, 1, { id: FEATHER });
        });

    test('an owned drop 14 tiles away, nothing fighting, is taken', async () => {
        const r = await simulate(combat, { params, timeline: far(true), stops: longStop, react: walking() });
        expect(takes(r)).toContain('take Feather');
    });

    test('a drop that is not ours, 14 tiles away, is left', async () => {
        const r = await simulate(combat, { params, timeline: far(false), stops: longStop, react: walking() });
        expect(takes(r)).toEqual([]);
    });
});

describe('combat: loot after a recorded chicken kill (conductor4 ticks 1263-1284)', () => {
    const RAW = { id: 2138 };
    const OLD = { x: COOP.x - 4, z: COOP.z };
    const SECOND = 6;
    // Chicken 5 dies on tick 6 (the corpse stays listed at 0 HP for ticks), its drop appears three ticks later on its tile,
    // by when the bot has already turned on a second chicken; that fight ends on tick 16. A pile from an earlier kill lies
    // in view from the start and is never the bot's.
    const timeline = base.series(40, (w, i) => {
        let f = w.ground('Raw chicken', OLD.x, OLD.z, 1, RAW);
        if (i >= 9) f = f.ground('Raw chicken', COOP.x + 1, COOP.z, 1, RAW);
        if (i < 2) return chickenAt(f);
        if (i < 6) return chickenAt(f.fighting(CHICKEN));
        if (i < 9) {
            const dying = chickenAt(f.fighting(i >= 8 ? SECOND : -1), COOP.x + 1, COOP.z, { healthPercent: 0 });
            return i >= 8
                ? dying.npc('Chicken', COOP.x + 2, COOP.z + 1, { index: SECOND, options: ['Attack'] })
                : dying;
        }
        const corpse = chickenAt(f, COOP.x + 1, COOP.z, { healthPercent: 0 });
        return i < 16
            ? corpse.npc('Chicken', COOP.x + 2, COOP.z + 1, { index: SECOND, options: ['Attack'] }).fighting(SECOND)
            : corpse;
    });

    test('the bot loots its own drop that appears after the next fight began, and never the old pile', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, loot: ['Raw chicken'] },
            timeline,
            stops: [{ kind: 'ticks', amount: 30 }] as unknown as StopCondition[],
        });
        expect(takes(r)).toContain('take Raw chicken');
        expect(r.commands.filter(c => c.type === 'send' && c.action.type === 'pickupItem')).toEqual(
            expect.arrayContaining([expect.objectContaining({ action: expect.objectContaining({ x: COOP.x + 1 }) })]),
        );
        expect(r.commands.some(c => c.type === 'send' && c.action.type === 'pickupItem' && c.action.x === OLD.x)).toBe(
            false,
        );
    });
});

describe('combat: setup audit (L1)', () => {
    test('preflight reports setup faults as setupWarnings and runs on', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, skill: 'Attack', allowMaxed: true },
            timeline: kill(chickenAt(base).skill('Attack', 99, 0)),
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.diagnostics?.setupWarnings).toEqual([expect.objectContaining({ code: 'style-at-99' })]);
    });

    test('no faults leave setupWarnings out of the RESULT', async () => {
        const r = await simulate(combat, { params: PARAMS, timeline: kill(coop), stops: xp(25) });
        expect(r.result.diagnostics).not.toHaveProperty('setupWarnings');
    });
});

describe('combat: the underground Wilderness opt-in', () => {
    const DRUID = 8;
    const AREA_EDGE = { x: 3113, z: 9936, radius: 23 };
    const EDGE = { target: 'Chaos druid', skill: 'Strength' as const, allowMaxed: true, area: AREA_EDGE };
    const edgeBase = world()
        .player({ at: { x: 3110, z: 9934 } })
        .skill('Strength', 99, 13_034_431)
        .combatStyle(1)
        .inv('Shrimps', 3);
    const druidAt = (w: World) => w.npc('Chaos druid', 3111, 9934, { index: DRUID, options: ['Attack'] });
    const edgeRefusal = refusalReason(combat, EDGE);

    test('without the flag the area is refused and the Wilderness guard ends a run there', async () => {
        expect(await edgeRefusal(druidAt(edgeBase))).toBe(
            'preflight: area (3113,9936) radius 23 reaches the Wilderness',
        );
    });

    test('with it an area within Wilderness level 5 and food held starts', async () => {
        expect(await edgeRefusal(druidAt(edgeBase), { ...EDGE, wilderness: true })).not.toContain('preflight');
    });

    test('with it a kill underground in the Wilderness is done: the guard stands down', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, wilderness: true, kills: 1 },
            timeline: edgeBase.series(20, (w, i) => {
                if (i >= 6) return w.fighting(false).skill('Strength', 99, 13_036_431);
                return druidAt(i >= 2 ? w.fighting(DRUID) : w);
            }),
            react: walking(consume),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('kills');
    });

    // the player-fight guard turned it off: turning it on again here would take turns with it
    test('with it auto-retaliate found off in the Wilderness stays off, and the druid is attacked all the same', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, wilderness: true },
            timeline: druidAt(edgeBase).autoRetaliate(false).series(8),
            react: walking(consume),
        });
        expect(attacked(r)[0]).toBe(DRUID);
        expect(r.sends.filter(s => s.startsWith('auto retaliate'))).toEqual([]);
    });

    test('with it the run turns it off before it goes in, and never on again on the way', async () => {
        const south = world(edgeBase.build()).player({ at: { x: 3096, z: 9900 } });
        for (const [on, clicks] of [
            [true, ['auto retaliate off']],
            [false, []],
        ] as const) {
            const r = await simulate(combat, {
                params: { ...EDGE, wilderness: true },
                timeline: south.autoRetaliate(on).series(12),
                react: walking((a, s) =>
                    a.type === 'clickComponent'
                        ? n => (n.autoRetaliateEnabled ? { ...n, autoRetaliateEnabled: false } : n)
                        : consume(a, s),
                ),
            });
            expect(r.sends.filter(s => s.startsWith('auto retaliate'))).toEqual([...clicks]);
            expect(r.sends.length).toBeGreaterThan(clicks.length);
        }
    });

    test('with it the druid casting from range is fought first, not a nearer free one', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, wilderness: true },
            timeline: edgeBase.series(6, (w, i) =>
                i < 1
                    ? w
                    : w
                          .npc('Chaos druid', 3111, 9934, { index: 20, options: ['Attack'] })
                          .npc('Chaos druid', 3116, 9934, { index: 21, options: ['Attack'], attacking: true }),
            ),
            react: walking(consume),
        });
        // The caster (6 tiles off), not the free druid beside it.
        expect(attacked(r)[0]).toBe(21);
    });

    test('with it a fight with no XP for 40 ticks (a druid casting across a rock) steps back to the area centre', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, wilderness: true },
            timeline: edgeBase
                .player({ at: { x: 3104, z: 9941 } })
                .series(120, (w, i) =>
                    (i >= 1 ? w.fighting(DRUID) : w)
                        .npc('Chaos druid', 3105, 9941, { index: DRUID, options: ['Attack'] })
                        .player({ hp: 90 - (i % 2) }),
                ),
            react: walking(consume),
        });
        expect(r.sends).toContain('walk to (3113, 9936)');
    });

    test('the stall breaker stays quiet while the combat XP rises', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, wilderness: true },
            timeline: edgeBase.player({ at: { x: 3104, z: 9941 } }).series(300, (w, i) =>
                (i >= 1 ? w.fighting(DRUID) : w)
                    .npc('Chaos druid', 3105, 9941, { index: DRUID, options: ['Attack'] })
                    .skill('Strength', 99, 13_034_431 + 10 * i)
                    .player({ hp: 90 - (i % 2) }),
            ),
            react: walking(consume),
        });
        expect(r.sends).not.toContain('walk to (3113, 9936)');
    });

    test('without the flag no fight steps back to the centre', async () => {
        const r = await simulate(combat, {
            params: { ...EDGE, area: { x: 3113, z: 9900, radius: 3 }, targetRange: 'area' },
            timeline: world()
                .player({ at: { x: 3113, z: 9901 } })
                .skill('Strength', 99, 13_034_431)
                .combatStyle(1)
                .inv('Shrimps', 3)
                .series(120, (w, i) =>
                    (i >= 1 ? w.fighting(DRUID) : w).npc('Chaos druid', 3113, 9902, {
                        index: DRUID,
                        options: ['Attack'],
                    }),
                ),
            react: walking(consume),
        });
        expect(r.sends).not.toContain('walk to (3113, 9900)');
    });

    test('minFood 0 still needs one food, and minFood 5 needs five', async () => {
        const none = druidAt(
            world()
                .player({ at: { x: 3110, z: 9934 } })
                .skill('Strength', 99, 13_034_431),
        );
        expect(await edgeRefusal(none, { ...EDGE, wilderness: true, minFood: 0 })).toBe(
            'preflight: a Wilderness fight needs 1 food (minFood), bot has 0',
        );
        expect(await edgeRefusal(druidAt(edgeBase), { ...EDGE, wilderness: true, minFood: 5 })).toBe(
            'preflight: a Wilderness fight needs 5 food (minFood), bot has 3',
        );
    });

    test('with it an area deeper than Wilderness level 5 is refused', async () => {
        expect(
            await edgeRefusal(druidAt(edgeBase), { ...EDGE, wilderness: true, area: { x: 3113, z: 9940, radius: 23 } }),
        ).toBe('preflight: area (3113,9940) radius 23 reaches z 9963, deeper than Wilderness level 5 (z 9959)');
    });

    test('with it an area on the surface Wilderness is refused', async () => {
        expect(await edgeRefusal(coop, { ...PARAMS, wilderness: true, area: { x: 3100, z: 3530, radius: 5 } })).toBe(
            'preflight: area (3100,3530) radius 5 reaches the surface Wilderness; only the underground one is allowed',
        );
    });

    test('with it the run needs food, and the visible range is refused', async () => {
        expect(
            await edgeRefusal(
                druidAt(
                    world()
                        .player({ at: { x: 3110, z: 9934 } })
                        .skill('Strength', 99, 13_034_431),
                ),
                { ...EDGE, wilderness: true },
            ),
        ).toBe('preflight: a Wilderness fight needs 3 food (minFood), bot has 0');
        expect(await edgeRefusal(druidAt(edgeBase), { ...EDGE, wilderness: true, targetRange: 'visible' })).toBe(
            'preflight: `wilderness` needs targetRange "area" so the fight stays inside its bounded area',
        );
    });
});

describe('wildernessWorkRefusal', () => {
    test('a surface-reaching area is refused', () => {
        expect(wildernessWorkRefusal({ x: 3100, z: 3530, radius: 5 })).toContain('reaches the surface Wilderness');
    });
    test('deeper than Wilderness level 5 is refused', () => {
        expect(wildernessWorkRefusal({ x: 3113, z: 9940, radius: 23 })).toContain('deeper than Wilderness level 5');
    });
    test('the chaos druid area is allowed', () => {
        expect(wildernessWorkRefusal({ x: 3113, z: 9936, radius: 23 })).toBeNull();
    });
});

const parse = (p: object) => combat.params.safeParse({ ...PARAMS, ...p });
const issue = (p: object) => (parse(p).error?.issues ?? []).map(i => i.message).join('; ');

describe('combat: lootMakeRoom param checks', () => {
    test('drop-junk needs lootJunk and eat needs food', () => {
        expect(issue({ lootMakeRoom: 'drop-junk' })).toContain('needs `lootJunk`');
        expect(issue({ lootMakeRoom: 'eat' })).toContain('needs `food`');
        expect(parse({ lootMakeRoom: 'drop-junk', lootJunk: ['Logs'] }).success).toBe(true);
        expect(parse({ lootMakeRoom: 'eat', food: ['Trout'] }).success).toBe(true);
        expect(parse({}).success).toBe(true);
    });

    test('lootJunk must not overlap what the run loots, eats, wields or wears (case-insensitive)', () => {
        const mode = { lootMakeRoom: 'drop-junk' };
        for (const extra of [
            { loot: ['feather'], lootJunk: ['Feather'] },
            { food: ['Trout'], lootJunk: ['trout'] },
            { weapon: 'Bronze sword', lootJunk: ['bronze sword'] },
            { shield: 'Wooden shield', lootJunk: ['Wooden shield'] },
            { ammo: 'Bronze arrow', lootJunk: ['Bronze arrow'] },
            { wear: ['Earmuffs'], lootJunk: ['Earmuffs'] },
            { buryBones: true, lootJunk: ['Bones'] },
        ])
            expect(issue({ ...mode, ...extra }), JSON.stringify(extra)).toContain('`lootJunk` must not name');
    });
});

/** Whether the flick of a run with `over` params re-attacks, in a chicken fight at `hp` of 10 with Shrimps held. */
const retargets = (over: Record<string, unknown>, hp: number) => {
    const params = { ...PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee', food: ['Shrimps'] };
    const [guard] = combat.guardsFor!(combat.params.parse({ ...params, eatBelow: 0.8, ...over }));
    const w = coop.fighting(CHICKEN).player({ hp, maxHp: 10 }).inv('Shrimps', 1).build();
    const op = guard!.run(prayerTab(w, { active: [MELEE] }), undefined as never, {}) as Op<unknown>;
    const sent: string[] = [];
    const state = prayerTab(w, { active: [MELEE] });
    for (
        let r = op.next();
        !r.done;
        r = op.next(r.value.type === 'wait' ? { state } : { success: true, message: 'ok' })
    )
        if (r.value.type === 'send') sent.push(r.value.action.type);
    return sent.includes('interactNpc');
};

describe('combat: the flick re-attack', () => {
    const params = { ...PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee', food: ['Shrimps'] };

    test('is sent in a fight, and held back with an eat due or on a Magic run', () => {
        expect(retargets({}, 10)).toBe(true);
        expect(retargets({}, 7)).toBe(false);
        expect(retargets({ skill: 'Magic', spell: 'Wind Strike' }, 10)).toBe(false);
        // The low-HP guard's eat: food not listed in `food`, or an `eatBelow` under the guard's line.
        expect(retargets({ food: [] }, 4)).toBe(false);
        expect(retargets({ eatBelow: 0.2 }, 4)).toBe(false);
        expect(retargets({ food: [] }, 7)).toBe(true);
    });

    test('is held back while return-to-area walks the bot out of a fight', async () => {
        const away = chickenAt(
            base.player({ at: { x: COOP.x + 20, z: COOP.z } }).inv('Shrimps', 1),
            COOP.x + 20,
            COOP.z + 1,
        ).fighting(CHICKEN);
        const r = await simulate(combat, {
            params,
            timeline: tab(
                away.series(40, f => f),
                { active: [MELEE] },
            ),
            react: flickReact(),
            stops: [{ kind: 'ticks', amount: 12 }] as unknown as StopCondition[],
        });
        const walked = r.sends.findIndex(s => s.startsWith('walk to'));
        expect(walked, r.sends.join('\n')).toBeGreaterThanOrEqual(0);
        expect(flicks(r.sends.slice(walked)).length).toBeGreaterThan(0);
        expect(r.sends.slice(walked).filter(s => s.startsWith(ATTACK))).toEqual([]);
    });
});

describe('combat: the flick re-take', () => {
    test('a flick during a loot walk sends the take again', async () => {
        // The take never completes, so flicks fall inside its wait.
        const drop = base.series(30, (w, i) =>
            i >= 6
                ? w.fighting(false).ground('Feather', COOP.x + 1, COOP.z, 5, { id: FEATHER })
                : chickenAt(i >= 2 ? w.fighting(CHICKEN) : w),
        );
        const r = await simulate(combat, {
            params: { ...PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee', loot: ['Feather'] },
            timeline: tab(drop, { active: [MELEE] }),
            react: flickReact(),
            stops: [{ kind: 'ticks', amount: 20 }] as unknown as StopCondition[],
        });
        const sentTakes = r.sends.filter(s => s.startsWith('take Feather'));
        expect(sentTakes[0], r.sends.join('\n')).toBe('take Feather');
        expect(sentTakes.slice(1).length, r.sends.join('\n')).toBeGreaterThan(1);
        expect(sentTakes[1], r.sends.join('\n')).toBe('take Feather (retake)');
    });
});

/**
 * The server's side of a flicked run with burying, replayed over the sends. A send made on the state of tick s is read
 * on s+1. A bury read on T delays the player until the packets of T+1 are read, so a click read after it on either tick
 * does nothing; the drain timer a flick starts fires 5 ticks later.
 */
function buryServer(initial: { bones?: number } = {}) {
    const sends: { tick: number; action: BotAction }[] = [];
    const prayers = flickReact()!;
    const bone = { id: 526, name: 'Bones', count: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] };
    let nextSlot = initial.bones ?? 0;
    const react: TimelineOptions['react'] = (action, state) => {
        sends.push({ tick: state.tick, action });
        // The bone leaves the pack on T+1, which the state two ticks after the send shows.
        const due = state.tick + 2;
        if (action.type === 'useInventoryItem')
            return s => {
                if (!s.inventory.some(i => i.slot === action.slot)) return s;
                if (s.tick < due) return { ...s };
                return { ...s, inventory: s.inventory.filter(i => i.slot !== action.slot) };
            };
        if (action.type === 'pickupItem') {
            const slot = 20 + nextSlot++;
            let taken = false;
            return s => {
                if (s.tick < due) return { ...s };
                const inventory = taken ? s.inventory : [...s.inventory, { ...bone, slot }];
                taken = true;
                return { ...s, inventory, groundItems: s.groundItems.filter(g => g.id !== action.itemId) };
            };
        }
        return prayers(action, state);
    };
    /** The ticks the flicks that did something were read on. */
    const effective = () => {
        let buried = -Infinity;
        const ticks: number[] = [];
        for (const { tick, action } of sends) {
            if (action.type === 'useInventoryItem') buried = tick + 1;
            else if (action.type === 'togglePrayer' && action.reason.endsWith('flick on') && tick + 1 > buried + 1)
                ticks.push(tick + 1);
        }
        return ticks;
    };
    const gaps = () => effective().flatMap((t, i, all) => (i === 0 ? [] : [t - all[i - 1]!]));
    const buries = () => sends.filter(s => s.action.type === 'useInventoryItem');
    return { react, sends, gaps, buries };
}

const reasonsAt = (sends: { tick: number; action: BotAction }[], tick: number) =>
    sends.filter(s => s.tick === tick).map(s => s.action.reason);

describe('combat: burying under a flick', () => {
    const params = { ...PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee', buryBones: true };
    const stops = [{ kind: 'ticks', amount: 40 }] as unknown as StopCondition[];
    test('several bones in a row: each bury leaves after a flick in its tick, and no flick is more than 5 ticks late', async () => {
        const server = buryServer();
        const w = base.inv('Bones', 8, { options: [{ text: 'Bury', opIndex: 1 }] });
        await simulate(combat, {
            params,
            timeline: tab(
                w.series(50, f => f),
                { active: [MELEE] },
            ),
            react: server.react,
            stops,
        });
        expect(server.buries()).toHaveLength(8);
        for (const b of server.buries())
            expect(reasonsAt(server.sends, b.tick).slice(-3)).toEqual([
                'Protect from Melee flick off',
                'Protect from Melee flick on',
                'Bury Bones',
            ]);
        expect(Math.max(...server.gaps()), server.gaps().join()).toBeLessThanOrEqual(5);
    });

    test('a re-taken drop buried between flicks: no flick is more than 5 ticks late', async () => {
        for (const dropAt of [6, 7, 8]) {
            const server = buryServer();
            const drop = base.series(60, (w, i) =>
                i >= dropAt
                    ? w.fighting(false).ground('Bones', COOP.x + 1, COOP.z, 1, { id: 526 })
                    : chickenAt(i >= 2 ? w.fighting(CHICKEN) : w),
            );
            await simulate(combat, {
                params: { ...params, loot: ['Bones'] },
                timeline: tab(drop, { active: [MELEE] }),
                react: server.react,
                stops,
            });
            expect(server.buries().length, `drop at ${dropAt}`).toBeGreaterThan(0);
            expect(Math.max(...server.gaps()), `drop at ${dropAt}: ${server.gaps()}`).toBeLessThanOrEqual(5);
        }
    });
});

/** The server cannot reach anything the bot clicks. */
const unreachable: TimelineOptions['react'] = (action, state) =>
    action.type === 'interactNpc' ? said("I can't reach that!", state.tick + 1) : undefined;

/** The memory after TARGET_REFUSALS refused attacks on the chicken, the last judged on `s`'s tick. */
const refusedChicken = (s: ReturnType<World['build']>) => {
    const m = noRefusals();
    const passedOver = Array.from({ length: TARGET_REFUSALS }, () => {
        noteAttack(m, s, { index: CHICKEN, name: 'Chicken' });
        return judgeAttack(m, s, true)?.passedOver;
    });
    expect(passedOver).toEqual([undefined, undefined, 'Chicken']);
    return m;
};
const indexes = (m: ReturnType<typeof noRefusals>, w: World) =>
    withoutRefused(m, w.build()).nearbyNpcs.map(n => n.index);

describe('combat: a target that refuses', () => {
    test('after three refusals another is taken', async () => {
        const pair = chickenAt(base).npc('Chicken', COOP.x - 1, COOP.z, { index: 8, options: ['Attack'] });
        const react: TimelineOptions['react'] = (action, state) =>
            action.type === 'interactNpc' && action.npcIndex === CHICKEN
                ? said("I can't reach that!", state.tick + 1)
                : undefined;
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: [pair.build()],
            react,
            stops: [{ kind: 'ticks', ticks: 120 }],
        });
        const picked = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [],
        );
        expect(picked.slice(0, TARGET_REFUSALS + 1)).toEqual([CHICKEN, CHICKEN, CHICKEN, 8]);
        expect(logged(r).filter(m => m === passedOverLine('Chicken'))).not.toEqual([]);
    });

    test('a cast target refused three times is left for another', async () => {
        const pair = mage.npc('Chicken', COOP.x - 1, COOP.z, { index: 8, options: ['Attack'] });
        const react: TimelineOptions['react'] = (action, state) =>
            action.type === 'spellOnNpc' && action.npcIndex === CHICKEN
                ? said("I can't reach that!", state.tick + 1)
                : undefined;
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: [pair.build()],
            react,
            stops: [{ kind: 'ticks', ticks: 120 }],
        });
        const picked = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'spellOnNpc' ? [c.action.npcIndex] : [],
        );
        expect(picked.slice(0, TARGET_REFUSALS + 1)).toEqual([CHICKEN, CHICKEN, CHICKEN, 8]);
        expect(logged(r)).toContain(passedOverLine('Chicken'));
    });

    test("another player's quest monster is left for good after its first no", async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: [coop.build()],
            react: (action, state) =>
                action.type === 'interactNpc' ? said('That is not your opponent!', state.tick + 1) : undefined,
            stops: [{ kind: 'ticks', ticks: 60 }],
        });
        expect(r.sends).toEqual([ATTACK]);
    });

    test('a lone refused NPC is still picked', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: [coop.build()],
            react: unreachable,
            stops: [{ kind: 'ticks', ticks: 60 }],
        });
        expect(r.sends.length).toBeGreaterThan(TARGET_REFUSALS);
        expect(new Set(r.sends)).toEqual(new Set([ATTACK]));
    });

    test('a passed-over NPC is picked again after REFUSED_AVOID_TICKS', () => {
        const m = refusedChicken(coop.build());
        expect(indexes(m, coop.tick(REFUSED_AVOID_TICKS - 1))).toEqual([]);
        expect(indexes(m, coop.tick(REFUSED_AVOID_TICKS))).toEqual([CHICKEN]);
    });

    test('a refused NPC attacking the bot is still picked', () => {
        const m = refusedChicken(coop.build());
        const onMe = chickenAt(base.player({ inCombat: true }), COOP.x + 1, COOP.z, { attacking: true });
        expect(indexes(m, onMe)).toEqual([CHICKEN]);
    });
});

describe('combat: the special attack', () => {
    const tough = base.equipment({ name: 'Dragon dagger', id: 1215 }).npc('Chicken', COOP.x + 1, COOP.z, {
        index: CHICKEN,
        options: ['Attack'],
        hp: 100,
    });
    const specials = async (special: boolean) => {
        const r = await simulate(combat, {
            params: { ...PARAMS, special },
            timeline: kill(tough, 20, 15).map(s => ({ ...s, specialEnergy: 100, specialActive: false })),
            react: a =>
                a.type === 'setSpecialAttack' ? (s: BotWorldState) => ({ ...s, specialActive: true }) : undefined,
        });
        return r.driver.commands.filter(c => c.type === 'send' && c.action.type === 'setSpecialAttack').length;
    };

    test('switches the special on in the fight with `special`, and never without', async () => {
        expect(await specials(true)).toBeGreaterThan(0);
        expect(await specials(false)).toBe(0);
    });
});

const shade = (w: World, name: string) => w.npc(name, COOP.x + 1, COOP.z, { index: CHICKEN, options: ['Attack'] });

describe('combat: an NPC that changes name in the fight', () => {
    test('a Loar Shadow risen as a Loar Shade is one target and one kill', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, target: 'Loar Shadow', kills: 1 },
            timeline: base.series(30, (w, i) => {
                if (i >= 10) return w.fighting(false).skill('Attack', 1, 25);
                return shade(i >= 2 ? w.fighting(CHICKEN) : w, i >= 4 ? 'Loar Shade' : 'Loar Shadow');
            }),
        });
        expect(r.result.reason).toBe('kills-reached: 1 kills of Loar Shadow');
        expect(r.sends.filter(s => s.startsWith('Attack'))).toEqual(['Attack Loar Shadow']);
    });
});

/** The buttons set the value; a cast pays Magic XP on the first tick the server may cast (every 5th). */
const magicServer = () => {
    const casts: number[] = [];
    const sends: number[] = [];
    let next = 0;
    const react = (a: BotAction, sentOn: BotWorldState): Effect | undefined => {
        if (a.type === 'clickComponent' && (a.componentId === 150 || a.componentId === 151)) {
            const on = a.componentId === 150;
            return s => (s.autoRetaliateEnabled === on ? s : { ...s, autoRetaliateEnabled: on });
        }
        if (a.type !== 'spellOnNpc') return undefined;
        // It lands on the tick after the send, or waits out the server's delay.
        const at = Math.max(next, sentOn.tick + 1);
        next = at + 5;
        casts.push(at);
        sends.push(sentOn.tick);
        const total = casts.length * 55;
        return s => {
            if (s.tick < at) return { ...s };
            if (s.skills.some(k => k.name === 'Magic' && k.experience >= total)) return s;
            return {
                ...s,
                skills: s.skills.map(k => (k.name === 'Magic' ? { ...k, experience: total } : k)),
            };
        };
    };
    return { react, casts, sends };
};
const castGaps = (ticks: number[]) => ticks.slice(1).map((t, i) => t - ticks[i]!);

const runMage = async (start: World, params: object, casts: number) => {
    const srv = magicServer();
    const r = await simulate(combat, {
        params,
        timeline: start.series(200, w => w),
        react: srv.react,
        stops: xp(55 * casts, 'Magic'),
    });
    return { ...r, casts: srv.casts, sentOn: srv.sends };
};

describe('combat: whom the next cast is at', () => {
    const OTHER = CHICKEN + 1;
    const FOE = CHICKEN + 2;
    const RAT = CHICKEN + 3;
    /** What the server does from the first cast on: OTHER, free and nearer, comes in, and `then` what the cast left behind. */
    const after = (then: (w: World) => World, struck: Partial<NearbyNpc> | null, refused = false) => {
        const srv = magicServer();
        let casts = 0;
        return (a: BotAction, sentOn: BotWorldState): Effect | undefined => {
            if (a.type === 'spellOnNpc' && ++casts === 2 && refused) return said(THEIRS, sentOn.tick + 1);
            const paid = srv.react(a, sentOn);
            if (!paid || casts !== 1) return paid;
            return s => {
                const nearbyNpcs = s.nearbyNpcs.flatMap(n =>
                    n.index !== CHICKEN ? [n] : struck ? [{ ...n, inCombat: true, ...struck }] : [],
                );
                const w = world({ ...paid(s), nearbyNpcs });
                return then(w.npc('Chicken', COOP.x + 1, COOP.z, { index: OTHER, options: ['Attack'] })).build();
            };
        };
    };
    /** Whom two casts go at, the first at CHICKEN. */
    const twoCasts = async (then: (w: World) => World, struck: Partial<NearbyNpc> | null = {}) => {
        const r = await simulate(combat, {
            params: MAGIC_PARAMS,
            timeline: chickenAt(deserted, COOP.x + 3).series(60),
            react: after(then, struck),
            stops: xp(110, 'Magic'),
        });
        return clicked(r);
    };

    test('the one that was hit and never turns on the bot is cast at until it dies', async () => {
        expect(await twoCasts(w => w)).toEqual([CHICKEN, CHICKEN]);
    });

    const foe = (w: World) => w.npc('Chicken', COOP.x, COOP.z + 1, { index: FOE, attacking: true });
    test.each<[string, number, (w: World) => World, Partial<NearbyNpc> | null]>([
        ['an attacker comes first', FOE, w => foe(w.player({ inCombat: true, lastDamageTick: w.build().tick })), {}],
        ['an attacker that has not hit yet too', FOE, foe, {}],
        [
            'something else hits the bot',
            OTHER,
            w =>
                w
                    .player({ inCombat: true, lastDamageTick: w.build().tick })
                    .npc('Rat', COOP.x, COOP.z + 1, { index: RAT, attacking: true }),
            {},
        ],
        ['a player in view may be the one who hits it', OTHER, w => w.otherPlayer('Someone'), {}],
        ['it is dead', OTHER, w => w, { hp: 0, maxHp: 3 }],
        ['it is gone', OTHER, w => w, null],
        ['no way leads to it', OTHER, w => w, { reachable: false }],
    ])('%s: the next cast is chosen afresh', async (_, at, then, struck) => {
        expect(await twoCasts(then, struck)).toEqual([CHICKEN, at]);
    });

    test('a refusal ends it: the next is another', async () => {
        const r = await simulate(combat, {
            params: { ...MAGIC_PARAMS, maxTicks: 40 },
            timeline: chickenAt(deserted, COOP.x + 3).series(60),
            react: after(w => w, {}, true),
        });
        expect(clicked(r).slice(0, 3)).toEqual([CHICKEN, CHICKEN, OTHER]);
    });
});

describe('combat: auto-retaliate and the cast rate', () => {
    const AUTO = ['auto retaliate off', 'auto retaliate on'];

    test('casts every five ticks, the next one sent only when the server may cast it', async () => {
        const r = await runMage(mage, MAGIC_PARAMS, 4);
        expect(castGaps(r.casts)).toEqual([5, 5, 5]);
        // Each lands the tick after it was sent: none waited in the server's queue.
        expect(r.casts.slice(1).map((t, i) => t - r.sentOn[i + 1]!)).toEqual([1, 1, 1]);
    });

    test('a Magic run turns it off before the first cast and on again as it ends', async () => {
        const r = await runMage(mage.autoRetaliate(true), MAGIC_PARAMS, 3);
        expect(r.sends[0]).toBe('auto retaliate off');
        expect(r.sends.at(-1)).toBe('auto retaliate on');
        expect(r.sends.filter(s => AUTO.includes(s))).toHaveLength(2);
    });

    test('a run started again after one that was killed leaves it off, and turns it on at the end', async () => {
        const r = await runMage(mage.autoRetaliate(false), MAGIC_PARAMS, 3);
        expect(r.sends[0]).toBe(CAST);
        expect(r.sends.filter(s => AUTO.includes(s))).toEqual(['auto retaliate on']);
    });

    test('a Magic run that ends in a fight turns it on before the engine waits the fight out', async () => {
        const srv = magicServer();
        const r = await simulate(combat, {
            params: { ...MAGIC_PARAMS, maxTicks: 12 },
            // The fight ends only once the bot hits back.
            timeline: mage
                .autoRetaliate(true)
                .fighting(CHICKEN)
                .series(200, w => w),
            react: (a, s) => {
                const paid = srv.react(a, s);
                if (a.type !== 'clickComponent' || a.componentId !== 150) return paid;
                return st => {
                    const on = paid!(st);
                    if (!on.player?.combat.inCombat) return on;
                    return {
                        ...on,
                        player: { ...on.player, combat: { ...on.player.combat, inCombat: false, targetIndex: -1 } },
                    };
                };
            },
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toContain('fight settled in');
        expect(r.sends.filter(s => AUTO.includes(s))).toEqual(['auto retaliate off', 'auto retaliate on']);
    });

    test('a melee run that finds it off turns it on before it attacks', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.autoRetaliate(false).series(6, w => w),
            react: magicServer().react,
        });
        expect(r.sends[0]).toBe('auto retaliate on');
        expect(r.sends).toContain(ATTACK);
    });

    test('three clicks that do not take fail the run', async () => {
        const r = await simulate(combat, { params: MAGIC_PARAMS, timeline: mage.autoRetaliate(true).series(40) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('clicks to set auto retaliate');
        expect(r.sends).not.toContain(CAST);
    });
});

describe('combat: Magic under a flicked prayer', () => {
    test('no prayer is clicked while a cast waits to reach its target', async () => {
        let magic = 0;
        const clicks: number[] = [];
        const casts: { sent: number; paid: number }[] = [];
        const flicked = flickReact()!;
        const r = await simulate(combat, {
            params: { ...MAGIC_PARAMS, prayers: ['Protect from Melee'], flick: 'Protect from Melee' },
            timeline: tab(mage.fighting(CHICKEN).series(200, w => w)),
            react: (a, s) => {
                if (a.type === 'togglePrayer') clicks.push(s.tick);
                if (a.type !== 'spellOnNpc') return flicked(a, s);
                // The walk into range takes six ticks.
                const paid = s.tick + 6;
                casts.push({ sent: s.tick, paid });
                const total = (magic += 55);
                return st => {
                    if (st.tick < paid) return { ...st };
                    if (st.skills.some(k => k.name === 'Magic' && k.experience >= total)) return st;
                    return {
                        ...st,
                        skills: st.skills.map(k => (k.name === 'Magic' ? { ...k, experience: total } : k)),
                    };
                };
            },
            stops: xp(55 * 4, 'Magic'),
        });
        expect(r.result.status).toBe('done');
        expect(casts.length).toBeGreaterThanOrEqual(4);
        for (const c of casts) expect(clicks.filter(t => t > c.sent && t < c.paid)).toEqual([]);
    });
});

/**
 * A server that turns the bot to the NPC it attacks or casts at and answers `text` on the next tick, as the recordings
 * have it, and still shows the target a tick or two; an attack on NPC `but` begins a fight instead.
 */
const refusing =
    (text: string, but?: number): TimelineOptions['react'] =>
    (action, state) => {
        if (action.type !== 'interactNpc' && action.type !== 'spellOnNpc') return undefined;
        const { npcIndex } = action;
        return s => {
            if (s.tick > state.tick + 6) return s;
            if (npcIndex === but) return world(s).fighting(npcIndex).build();
            const w = s.tick <= state.tick + 3 ? world(s).fighting(npcIndex) : world(s);
            return said(text, state.tick + 1)(w.build());
        };
    };
/** Whom the run attacked or cast at, in order. */
const clicked = (r: Simulation) =>
    r.driver.commands.flatMap(c =>
        c.type === 'send' && (c.action.type === 'interactNpc' || c.action.type === 'spellOnNpc')
            ? [c.action.npcIndex]
            : [],
    );
const MINE = "I'm already under attack!";
const THEIRS = 'Someone else is fighting that.';

/** Whether 20 losses to other players, 100 ticks apart with `xpEach` between, end the run. */
function losing(xpEach: number): boolean {
    let s = coop.build();
    const ctx = {
        params: PARAMS,
        memory: { refusals: noRefusals() },
        state: () => s,
        streak: () => ({ reset() {} }),
        task: combat,
    };
    return Array.from({ length: 20 }, (_, i) => {
        s = coop
            .tick(100 * i)
            .skill('Attack', 1, xpEach * i)
            .build();
        return attackFailed(ctx as unknown as Ctx, true, THEIRS);
    }).some(f => f !== undefined);
}

describe("combat: single-way combat's refusals, which come while the bot faces the target", () => {
    const WOLF = 9;
    /** A stray that is no target of the run hits the bot, which loses a hitpoint now and then. */
    const strayOn = (w: World, combatLevel: number, name = 'Wolf') =>
        w
            .npc(name, COOP.x - 1, COOP.z, { index: WOLF, options: ['Attack'], attacking: true, combatLevel })
            .series(900, (f, i) =>
                i < 2
                    ? w.tick(f.build().tick)
                    : f.player({
                          hp: 90 - Math.floor(i / 30),
                          maxHp: 99,
                          inCombat: true,
                          lastDamageTick: f.build().tick,
                      }),
            );

    test('the stray that locks the bot out is fought, without `fightBack`, from the second refusal on', async () => {
        for (const [w, params] of [
            [coop, PARAMS],
            [mage, MAGIC_PARAMS],
        ] as const) {
            const r = await simulate(combat, {
                params,
                timeline: strayOn(w, 2),
                react: refusing(MINE, WOLF),
                stops: [{ kind: 'ticks', ticks: 40 }],
            });
            expect(clicked(r).slice(0, 3)).toEqual([CHICKEN, CHICKEN, WOLF]);
        }
    });

    test('of two of the target that face the bot, the one just refused is not the one hitting it', async () => {
        for (const [w, params] of [
            [base, PARAMS],
            [deserted, MAGIC_PARAMS],
        ] as const) {
            const r = await simulate(combat, {
                params,
                timeline: strayOn(
                    w.npc('Chicken', COOP.x, COOP.z, { index: CHICKEN, options: ['Attack'], attacking: true }),
                    2,
                    'Chicken',
                ),
                react: refusing(MINE, WOLF),
                stops: [{ kind: 'ticks', ticks: 40 }],
            });
            expect(clicked(r).slice(0, 3)).toEqual([CHICKEN, CHICKEN, WOLF]);
        }
    });

    test('one the bot may not fight ends the run at once, hit all the while', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: strayOn(coop, 300),
            react: refusing(MINE),
            stops: [{ kind: 'ticks', ticks: 850 }],
        });
        expect(r.result.reason).toBe(`fight: 6 attacks in a row failed (last: ${MINE})`);
        expect(new Set(clicked(r))).toEqual(new Set([CHICKEN]));
        expect(r.driver.state().tick).toBeLessThan(40);
    });

    test('a lock that passes by itself is outlasted', async () => {
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(100, (w, i) => (i > 14 ? w.fighting(CHICKEN).skill('Attack', 1, 25) : w)),
            react: (a, st) => (st.tick < 13 ? refusing(MINE)!(a, st) : undefined),
            stops: xp(25),
        });
        expect(r.result.status).toBe('done');
    });

    test('refusals with XP between them, as auto-retaliate wins it from a stray, never add up', async () => {
        let won = 0;
        const r = await simulate(combat, {
            params: PARAMS,
            timeline: coop.series(100),
            // The XP lands before the next attack goes out, so it is no attack's own.
            react: (a, st) => {
                const no = refusing(MINE)!(a, st);
                if (!no) return undefined;
                const total = 200 * ++won;
                return s => {
                    const next = (no as (b: BotWorldState) => BotWorldState)(s);
                    return s.tick >= st.tick + 2 ? world(next).skill('Attack', 1, total).build() : next;
                };
            },
            stops: [{ kind: 'ticks', ticks: 80 }],
        });
        expect(r.result.reason).toContain('reached 80 ticks');
        expect(clicked(r).length).toBeGreaterThan(12);
    });

    test('losses to other players with XP between them do not add up either', () => {
        expect([losing(0), losing(200)]).toEqual([true, false]);
    });

    test("another player's fights end the run only after the lost rule's ticks", async () => {
        for (const [w, params] of [
            [coop, PARAMS],
            [mage, MAGIC_PARAMS],
        ] as const) {
            const r = await simulate(combat, {
                params,
                timeline: w.series(900),
                react: refusing(THEIRS),
                stops: [{ kind: 'ticks', ticks: 850 }],
            });
            // The engine's rail for one message said over and over ends it as late (lib/refused.ts).
            expect(r.result.reason).toMatch(/in a row went to others or were gone|refused \d+ times/);
            expect(r.result.reason).toContain(THEIRS);
            expect(clicked(r).length).toBeGreaterThan(LOST_GIVE_UP_COUNT);
            expect(r.driver.state().tick).toBeGreaterThan(LOST_GIVE_UP_TICKS);
        }
    });

    test('an attack that began is judged by what comes of it: XP, a late refusal, or the NPC gone', () => {
        const s = coop.build();
        const after = (w: World) => {
            const m = noRefusals();
            noteAttack(m, s, { index: CHICKEN, name: 'Chicken' });
            return [judgeAttack(m, w.build())?.kind, judgeAttack(m, w.build())?.kind];
        };
        const later = coop.tick(6);
        expect(after(later.fighting(CHICKEN))).toEqual([undefined, undefined]);
        expect(after(later.skill('Attack', 1, 25))).toEqual(['gained', undefined]);
        expect(after(later.message(MINE))).toEqual(['under-attack', undefined]);
        expect(after(later.message(THEIRS))).toEqual(['lost', undefined]);
        expect(after(base.tick(6))).toEqual(['lost', undefined]);
    });
});

const forTicks = (n: number): StopCondition[] => [{ kind: 'ticks', ticks: n }];
const fights = (a: BotAction): Effect | undefined =>
    a.type === 'interactNpc' ? s => world(s).fighting(CHICKEN).build() : undefined;

describe('combat: `lone`, a target the server has one of', () => {
    const LONE = { ...PARAMS, lone: true };
    const RIVAL = { x: COOP.x + 2, z: COOP.z };
    /** The one chicken, in a rival's fight or only facing them as they talk: the client shows both alike. */
    const busy = chickenAt(base, COOP.x + 1, COOP.z, { inCombat: true }).otherPlayer('Rival', 7, RIVAL);
    const onBusy = (params: object) =>
        simulate(combat, { params, timeline: busy.series(1), stops: forTicks(30), react: fights });
    /** Runs `LONE` and gives the ticks of its attacks besides; `react` as the world answers them. */
    const attacks = async (timeline: BotWorldState[], n: number, react?: (a: BotAction) => Effect | undefined) => {
        const at: number[] = [];
        const r = await simulate(combat, {
            params: { ...LONE, respawnWaitTicks: 200 },
            timeline,
            stops: forTicks(n),
            react: (a, s) => {
                if (a.type === 'interactNpc') at.push(s.tick);
                return react?.(a);
            },
        });
        return { r, at };
    };

    test('one that shows as busy is attacked all the same, where a run without it waits', async () => {
        expect((await onBusy(LONE)).sends).toContain(ATTACK);
        expect((await onBusy(PARAMS)).sends).toEqual([]);
    });

    test('one really fought is tried again and again, with ticks between, and never the player', async () => {
        const { r, at } = await attacks(busy.series(1), 100, () => s => world(s).tick(s.tick).message(THEIRS).build());
        expect(r.result.reason).toBe('reached 100 ticks');
        expect(at.length).toBeGreaterThan(8);
        for (const [i, t] of at.slice(1).entries()) expect(t - at[i]!).toBeGreaterThanOrEqual(LONE_RETRY_TICKS);
        expect(new Set(r.sends)).toEqual(new Set([ATTACK]));
    });

    describe('with several of them, all busy', () => {
        const pair = chickenAt(busy, COOP.x - 2, COOP.z, { index: 6, inCombat: true });
        const run = (but?: number, ticks = 400) =>
            simulate(combat, {
                params: LONE,
                timeline: pair.series(1),
                stops: forTicks(ticks),
                react: refusing(THEIRS, but),
            });

        test('the one in nobody\u2019s fight is come to, past one that refuses', async () => {
            const r = await run(6, 60);
            expect(clicked(r).slice(0, TARGET_REFUSALS + 1)).toEqual([CHICKEN, CHICKEN, CHICKEN, 6]);
        });

        test('with each one refusing, the run ends for the plan to go elsewhere', async () => {
            const r = await run();
            expect(new Set(clicked(r))).toEqual(new Set([CHICKEN, 6]));
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('no free reachable');
            expect(r.driver.state().tick).toBeLessThan(200);
        });

        test('attacks that land start the wait for a free one anew', async () => {
            const EACH = 40;
            const r = await simulate(combat, {
                params: LONE,
                // both killed and back every 40 ticks, never seen free
                timeline: pair.series(401, (w, i) => (i % EACH < 8 ? w : world({ ...w.build(), nearbyNpcs: [] }))),
                stops: forTicks(400),
                react: (a, { tick }) => {
                    if (a.type !== 'interactNpc') return undefined;
                    const until = tick - (tick % EACH) + 8;
                    return s => {
                        const w = world(s).skill('Attack', 1, 8 * (1 + Math.floor(tick / EACH)));
                        return (s.tick < until ? w.fighting(a.npcIndex) : w.fighting(false)).build();
                    };
                },
            });
            expect(r.result.reason).toBe('reached 400 ticks');
            expect(clicked(r).length).toBeGreaterThanOrEqual(9);
        });
    });

    test('dead, it is waited for and attacked as it is back', async () => {
        const { r, at } = await attacks(
            base.series(130, (w, i) => (i < 120 ? w : chickenAt(w))),
            128,
            fights,
        );
        expect(at[0]).toBeGreaterThanOrEqual(120);
        expect(r.sends[0]).toBe(ATTACK);
    });

    test("dead at a rival's hand after the bot hit it, the next one is attacked", async () => {
        const { at } = await attacks(
            base.series(100, (w, i) => {
                const struck = w.skill('Attack', 1, i >= 4 ? 8 : 0).otherPlayer('Rival', 7, RIVAL);
                if (i < 2) return chickenAt(struck);
                if (i < 8) return chickenAt(struck).fighting(CHICKEN);
                return i < 70 ? struck.fighting(false) : chickenAt(struck, COOP.x + 1, COOP.z, { index: 6 });
            }),
            80,
        );
        expect(at[0]).toBeLessThan(5);
        expect(at.some(t => t >= 70)).toBe(true);
        expect(at.filter(t => t > 10 && t < 70)).toEqual([]);
    });
});

const rooster = (w: World) => w.npc('Rooster', COOP.x + 1, COOP.z, { index: CHICKEN, options: ['Attack'] });
const farHen = (w: World) => chickenAt(w, COOP.x + 4, COOP.z, { index: 9 });

/** The rooster beside the bot is fought from tick 2 and gone on tick 6; `more` stand there all the time. */
const killed = (more: (w: World) => World = w => w) =>
    base.series(20, (w, i) =>
        i >= 6 ? more(w).skill('Attack', 1, 25) : more(rooster(i >= 2 ? w.fighting(CHICKEN) : w)),
    );

describe('combat: alsoTargets', () => {
    const also = { ...PARAMS, alsoTargets: ['rooster'], kills: 1 };
    test('one of them is fought and its kill counts, without the name it is left alone', async () => {
        const r = await simulate(combat, { params: also, timeline: killed() });
        expect(r.result).toMatchObject({ status: 'done', code: 'kills' });
        expect(r.sends).toContain('Attack Rooster');
        const none = await simulate(combat, { params: { ...PARAMS, kills: 1 }, timeline: killed() });
        expect(none.sends).not.toContain('Attack Rooster');
    });

    test('the nearest of them all is taken, whichever its name', async () => {
        const r = await simulate(combat, { params: also, timeline: killed(farHen) });
        expect(r.sends[0]).toBe('Attack Rooster');
    });
});
