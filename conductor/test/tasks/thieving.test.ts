import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    PICKPOCKET_ACK_TICKS,
    PICKPOCKET_RESOLVE_TICKS,
    PICKPOCKET_XP_TICKS,
    STUN_TICKS,
} from '../../actions/pickpocket';
import { WALK_MAX_TICKS } from '../../actions/walk';
import type { Effect } from '../../core/drivers/timeline';
import { stepBudgetTicks } from '../../lib/task';
import thieving, {
    AFTER_WALK_TICKS,
    ALCH_MISS_LIMIT,
    EAT_AFTER_STUN_TICKS,
    PICKPOCKET_NPCS,
    STUN_START_TICKS,
} from '../../tasks/thieving';
import { consume, eating, walking } from '../react';
import { simulate, logged } from '../simulate';
import { door, fakePaths, noCrossings } from '../paths';
import { type World, world } from '../world';
import { xpStop, noRoute, refusalReason } from '../stops';

const SPOT = { x: 3222, z: 3218 };
const AREA = { x: SPOT.x, z: SPOT.z, radius: 6 };
const PARAMS = { npc: 'Man', area: AREA };
const MAN = 5;
const PICK = 'Pickpocket Man';
const base = world().player({ at: SPOT }).skill('Thieving', 1, 0);
const manAt = (w: World, x = SPOT.x + 1, z = SPOT.z, index = MAN) =>
    w.npc('Man', x, z, { index, options: ['Talk-to', 'Attack', 'Pickpocket'] });
const castle = manAt(base);
const xp = xpStop('Thieving');

const text = (t: string) => ({ type: 0, text: t, sender: '', tick: 0, fromSelf: false }) as const;

const say = (s: BotWorldState, at: number, t: string) =>
    s.tick >= at && !s.gameMessages.some(m => m.tick === at && m.text === t)
        ? [...s.gameMessages, { ...text(t), tick: at }]
        : s.gameMessages;

type Outcome = 'success' | 'caught' | 'ignored' | 'combat' | 'dead';

/**
 * The server's side of a pickpocket: each interactNpc is answered by the next of `outcomes` (the last
 * repeats), as the real script does, but a send inside the stun of an earlier `caught` is dropped
 * silently. `sendTicks` records when each send arrived.
 */
function thief(outcomes: Outcome[], inner: (a: BotAction, s: BotWorldState) => Effect | undefined = consume) {
    const sendTicks: number[] = [];
    let n = 0;
    let total = 0;
    let stunnedUntil = -1;
    const react = (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type !== 'interactNpc') return inner(action, state);
        const from = state.tick;
        sendTicks.push(from);
        if (from < stunnedUntil) return undefined;
        const outcome = outcomes[Math.min(n++, outcomes.length - 1)]!;
        if (outcome === 'ignored') return undefined;
        if (outcome === 'combat')
            return st => ({ ...st, gameMessages: say(st, from + 1, "You can't pickpocket during combat.") });
        if (outcome === 'dead')
            return st => {
                const s = { ...st, gameMessages: say(st, from + 1, "You attempt to pick the man's pocket.") };
                return { ...s, gameMessages: say(s, from + 1, "Too late, they're dead.") };
            };
        if (outcome === 'caught') stunnedUntil = from + 3 + STUN_TICKS;
        else total += 8;
        const mine = total;
        return s => {
            let gameMessages = say(s, from + 1, "You attempt to pick the man's pocket.");
            if (outcome === 'caught') {
                const at = from + 3;
                const msgs =
                    s.tick >= at ? [...gameMessages, { ...text("You've been stunned!"), tick: at }] : gameMessages;
                gameMessages = msgs.filter((m, i) => msgs.findIndex(o => o.tick === m.tick && o.text === m.text) === i);
                return { ...s, gameMessages };
            }
            if (s.tick < from + 3) return { ...s, gameMessages };
            gameMessages = say({ ...s, gameMessages }, from + 3, "You pick the man's pocket.");
            const skills = world(s).skill('Thieving', 1, mine).build().skills;
            return { ...s, gameMessages, skills };
        };
    };
    return { react, sendTicks };
}

/** Caught once, then paid; the stun's hit is laid to no NPC. */
const caughtIn = (w: World, food: number) => {
    const t = thief(['caught', 'success']);
    return simulate(thieving, {
        params: { ...PARAMS, food: ['Shrimps'], eatBelow: 0.35 },
        timeline: (food ? w.inv('Shrimps', food) : w).series(1),
        react: (a, s) => {
            const used = t.react(a, s);
            if (a.type !== 'interactNpc' || !used) return used;
            const from = s.tick;
            return st => {
                const n = used(st);
                const combat = { ...n.player!.combat, inCombat: true, lastDamageTick: from + 3 };
                return n.tick < from + 3 ? { ...n } : { ...n, player: { ...n.player!, combat } };
            };
        },
        stops: xp(8),
    });
};

const mealOrder = async (eatAtOnce: boolean) => {
    let ate = false;
    const t = thief(['caught', 'success'], (a, s) => {
        const used = consume(a, s);
        if (a.type === 'useInventoryItem' && used) ate = true;
        return used;
    });
    const r = await simulate(thieving, {
        params: { ...PARAMS, food: ['Shrimps'], eatBelow: 0.65, eatAtOnce },
        timeline: castle
            .player({ hp: 9, maxHp: 10 })
            .inv('Shrimps', 2)
            .series(60, (w, i) => (i >= 4 ? w.player({ hp: ate ? 9 : 6, maxHp: 10 }) : w)),
        react: t.react,
        stops: xp(24),
    });
    return r.sends.slice(0, 3);
};

/** At 6 of 10 the bite is refused and the Paladin's catch takes 3; the next bite is refused too, the third heals 4. */
const refusedBites = async () => {
    let bites = 0;
    const picksAt: number[] = [];
    const t = thief(['caught', 'success'], (a, s) =>
        a.type === 'useInventoryItem' && ++bites < 3 ? undefined : eating(4)(a, s),
    );
    const r = await simulate(thieving, {
        params: { ...PARAMS, npc: 'Paladin', food: ['Shrimps'], eatBelow: 0.65, eatAtOnce: true },
        timeline: world()
            .player({ at: SPOT, hp: 6, maxHp: 10 })
            .skill('Thieving', 70, 0)
            .npc('Paladin', SPOT.x + 1, SPOT.z, { index: MAN, options: ['Pickpocket'] })
            .inv('Shrimps', 3)
            .series(1),
        react: (a, s) => {
            const used = t.react(a, s);
            if (a.type !== 'interactNpc') return used;
            picksAt.push(s.player!.hp);
            if (picksAt.length > 1 || !used) return used;
            const hit = s.tick + 3;
            return st => {
                const n = used(st);
                if (n.tick < hit) return n;
                const combat = { ...n.player!.combat, inCombat: true, lastDamageTick: hit };
                return { ...n, player: { ...n.player!, hp: n.player!.hp - 3, combat } };
            };
        },
        stops: xp(8),
    });
    return { picksAt, bites, reason: r.result.reason };
};

describe('thieving: pickpocketing', () => {
    // the public server, 2026-12-23: in 41 of 257 looks every knight in view was fighting another thief, and the bot stood
    test('a Man in a fight with somebody else is picked like any other', async () => {
        const far = manAt(base, SPOT.x + 3, SPOT.z, 8);
        const busy = far.npc('Man', SPOT.x, SPOT.z + 1, { index: 9, options: ['Pickpocket'], inCombat: true });
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: busy.series(1),
            react: thief(['success']).react,
            stops: xp(8),
        });
        expect(r.result.status).toBe('done');
        expect(targets(r)[0]).toBe(9);
    });

    test('picks the nearest reachable Man in the area, repeatedly', async () => {
        const far = manAt(castle, SPOT.x + 3, SPOT.z, 8);
        const outside = far.npc('Man', SPOT.x + 9, SPOT.z, { index: 10, options: ['Pickpocket'] });
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: outside.series(1),
            react: t.react,
            stops: xp(24),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +24 Thieving xp');
        expect(r.sends).toEqual([PICK, PICK, PICK]);
        const targets = r.driver.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : [],
        );
        expect(targets).toEqual([MAN, MAN, MAN]);
        expect(r.steps.every(s => s === 'pickpocket')).toBe(true);
        expect(logged(r)).toEqual([]);
    });

    test('of two Men a tile off, the one beside the bot is picked, not the diagonal one', async () => {
        const two = manAt(manAt(base, SPOT.x + 1, SPOT.z + 1, 8), SPOT.x + 1, SPOT.z);
        const t = thief(['success']);
        const r = await simulate(thieving, { params: PARAMS, timeline: two.series(1), react: t.react, stops: xp(8) });
        const sent = r.driver.commands.find(c => c.type === 'send')!;
        expect(sent.type === 'send' && sent.action.type === 'interactNpc' && sent.action.npcIndex).toBe(MAN);
    });

    test('a Man a few tiles off gets the op at once: the server walks the bot after him', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: manAt(base, SPOT.x + 5, SPOT.z).series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).toEqual([PICK]);
    });

    test('a caught attempt waits out the stun before the next send', async () => {
        const t = thief(['caught', 'success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).toEqual([PICK, PICK]);
        // Resolved 3 ticks after the first send; nothing goes out until STUN_TICKS later.
        expect(t.sendTicks[1]! - t.sendTicks[0]!).toBeGreaterThanOrEqual(3 + STUN_TICKS);
        expect(r.steps).toEqual(['pickpocket', 'stunned', 'pickpocket']);
        expect(logged(r)).toEqual([]);
    });

    test('marks somebody else kills first do not end the run', async () => {
        const t = thief([...Array<Outcome>(8).fill('dead'), 'success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(t.sendTicks).toHaveLength(9);
        expect(logged(r)[0]).toBe('pickpocket Man failed: Man died before the attempt');
    });

    describe('caught at 37 of 60 Hitpoints beside three men who fight another player', () => {
        const DIRS = [
            { x: 0, z: 1 },
            { x: 0, z: -1 },
            { x: -1, z: 0 },
        ];
        const crowd = DIRS.reduce(
            (w, d, i) =>
                w.npc('Man', SPOT.x + d.x, SPOT.z + d.z, {
                    index: 20 + i,
                    options: ['Talk-to', 'Attack', 'Pickpocket'],
                    attacking: true,
                }),
            castle.player({ hp: 37, maxHp: 60 }),
        );
        const beside = crowd.otherPlayer('Rival', 1, { x: SPOT.x + 2, z: SPOT.z });

        test('it goes on, with nothing to eat', async () => {
            const r = await caughtIn(beside, 0);
            expect(r.result.reason).toStartWith('reached +8 Thieving xp');
        });

        test('and eats nothing it has', async () => {
            const r = await caughtIn(beside, 3);
            expect(r.result.reason).toStartWith('reached +8 Thieving xp');
            expect(r.sends).toEqual([PICK, PICK]);
        });

        test('with no other player in view they may be on the bot: it stops', async () => {
            const r = await caughtIn(crowd, 0);
            expect(r.result.code).toBe('low-hp');
        });
    });

    test('a guard abort mid-stun (low HP, eat) resumes the stun wait, not an early send', async () => {
        const t = thief(['caught', 'success'], (a, s) => consume(a, s));
        // HP falls to 4 of 10 on the stun's damage; the eat heals 3.
        const heal: typeof t.react = (a, s) => {
            const used = t.react(a, s);
            if (a.type !== 'useInventoryItem' || !used) return used;
            return st => {
                const u = used(st);
                return u.player ? { ...u, player: { ...u.player, hp: Math.min(u.player.maxHp, u.player.hp + 3) } } : u;
            };
        };
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle.inv('Shrimps', 2).series(80, (w, i) => (i >= 4 ? w.player({ hp: 4 }) : w)),
            react: heal,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).toContain('Eat Shrimps');
        const picks = t.sendTicks;
        expect(picks.length).toBe(2);
        expect(picks[1]! - picks[0]!).toBeGreaterThanOrEqual(3 + STUN_TICKS);
    });

    test('nothing is eaten inside a stun: the meal goes with a pick once the stale delay has passed', async () => {
        const eatTicks: number[] = [];
        const t = thief(['caught', 'success'], (a, s) => {
            const used = consume(a, s);
            if (a.type !== 'useInventoryItem' || !used) return used;
            eatTicks.push(s.tick);
            return st => {
                const u = used(st);
                return u.player ? { ...u, player: { ...u.player, hp: 20 } } : u;
            };
        });
        // HP 14 of 23 is over eatBelow (0.6); the stun's damage, on tick 4, puts it under.
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle
                .player({ hp: 14, maxHp: 23 })
                .inv('Shrimps', 2)
                .series(60, (w, i) => (i >= 4 ? w.player({ hp: eatTicks.length ? 20 : 12, maxHp: 23 }) : w)),
            react: t.react,
            stops: xp(24),
        });
        expect(r.result.reason).toBe('reached +24 Thieving xp');
        expect(r.sends.filter(x => x === 'Eat Shrimps')).toEqual(['Eat Shrimps']);
        const second = t.sendTicks[1]!;
        // Stunned from the first pick: STUN_TICKS from the fail message, two ticks after the send.
        expect(eatTicks[0]!).toBeGreaterThanOrEqual(second + EAT_AFTER_STUN_TICKS);
        expect(eatTicks[0]!).toBe(t.sendTicks[r.sends.indexOf('Eat Shrimps')]!);
    });

    // the engine's low-HP guard, for every task: under half its Hitpoints the bot does nothing but eat
    test('a bite refused with one catch from death: no pick before one has landed', async () => {
        const { picksAt, bites, reason } = await refusedBites();
        expect(reason).toBe('reached +8 Thieving xp');
        expect(bites).toBe(3);
        expect(picksAt[0]).toBe(6);
        expect(Math.min(...picksAt.slice(1))).toBe(7);
    });

    test('`eatAtOnce`: after a catch no pick goes out before the meal', async () => {
        expect(await mealOrder(true)).toEqual([PICK, 'Eat Shrimps', PICK]);
        expect(await mealOrder(false)).toEqual([PICK, PICK, 'Eat Shrimps']);
    });

    test('no eat is sent inside the delay of the last one, where it would count as failed', async () => {
        const eatTicks: number[] = [];
        const t = thief(['success'], (a, s) => {
            if (a.type === 'useInventoryItem') eatTicks.push(s.tick);
            return consume(a, s);
        });
        await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            // Under eatBelow (0.6), over the low-HP guard's half.
            timeline: castle.player({ hp: 13, maxHp: 23 }).inv('Shrimps', 2).message('You eat the shrimps.').series(60),
            react: t.react,
            stops: xp(24),
        });
        expect(eatTicks[0]).toBeGreaterThanOrEqual(2);
    });

    test('a food that is never used up fails the run after three eats', async () => {
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle.inv('Shrimps', 2).series(1, w => w.player({ hp: 5 })),
            react: thief(['success'], () => undefined).react,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pickpocket: could not eat Shrimps: nothing was used up');
    });

    test('an eat the client refuses to send three times fails the run with its message', async () => {
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle.inv('Shrimps', 2).series(1, w => w.player({ hp: 5 })),
            react: thief(['success']).react,
            respond: a => (a.type === 'useInventoryItem' ? { success: false, message: 'no such slot' } : undefined),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pickpocket: could not eat Shrimps: no such slot');
    });

    test('a stop on the XP of a success cuts in before the next pick, the XP published after the message', async () => {
        const t = thief(['success']);
        // The XP arrives one tick after "You pick ...", as the client publishes it.
        const lateXp: typeof t.react = (a, s) => {
            const effect = t.react(a, s);
            if (a.type !== 'interactNpc' || !effect) return effect;
            const before = s.skills;
            const sent = s.tick;
            return st => {
                const next = effect(st);
                return st.tick <= sent + 3 ? { ...next, skills: before } : next;
            };
        };
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            react: lateXp,
            externalStop: s => (s.skills.find(k => k.name === 'Thieving')!.experience >= 8 ? 'until met' : null),
        });
        expect(r.result.reason).toBe('until met');
        expect(r.sends).toEqual([PICK]);
    });

    test('HP under eatBelow but over half: the eat goes out with a pick, costing no tick', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle
                .inv('Shrimps', 2)
                .series(1)
                .map(s => world(s).player({ hp: 5 }).build()),
            react: t.react,
            stops: xp(8),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Eat Shrimps', PICK]);
        // The pick is not a tick behind the eat.
        expect(t.sendTicks[0]).toBe(0);
    });

    test('without food and in combat (targeting the Man), low HP waits to regenerate instead of failing', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(120, (w, i) => w.player({ hp: i < 40 ? 5 : 8, inCombat: i >= 3 })),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.steps[0]).toBe('regen');
        expect(t.sendTicks[0]!).toBeGreaterThanOrEqual(40);
        expect(logged(r)).toEqual(['no food, hp 5/10: waiting to regenerate']);
    });

    test('the regen line is per NPC: a Knight hits 3, so HP one hit above the engine line waits', async () => {
        const knights = castle
            .skill('Thieving', 55, 0)
            .npc('Knight of Ardougne', SPOT.x + 1, SPOT.z + 1, { index: 12, options: ['Pickpocket'] });
        const at = (npc: string) =>
            simulate(thieving, {
                params: { npc, area: AREA },
                // 7 of 10 HP: under 5 + 3 for a Knight, not under 5 + 1 for a Man.
                timeline: knights.series(3, w => w.player({ hp: 7 })),
            });
        expect((await at('Knight of Ardougne')).steps[0]).toBe('regen');
        expect((await at('Man')).steps[0]).toBe('pickpocket');
    });

    test('a caught Hero is waited out for his longer stun', async () => {
        const t = thief(['caught', 'success']);
        const hero = base
            .skill('Thieving', 80, 0)
            .npc('Hero', SPOT.x + 1, SPOT.z, { index: 13, options: ['Pickpocket'] });
        const r = await simulate(thieving, {
            params: { npc: 'Hero', area: AREA },
            timeline: hero.series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(t.sendTicks[1]! - t.sendTicks[0]!).toBeGreaterThanOrEqual(3 + PICKPOCKET_NPCS.hero!.stun);
        expect(r.sends.length).toBe(2);
    });

    test('without food, HP that never regenerates fails with a clear reason', async () => {
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(5, (w, i) => w.player({ hp: 5, inCombat: i >= 3 })),
            stops: xp(8),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('regen: no food, hp 5/10, not regenerating after 800 ticks');
        expect(r.sends).toEqual([]);
    });

    test('with food held, HP just above the engine line does not trigger the regen wait', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: { ...PARAMS, food: ['Shrimps'] },
            timeline: castle.inv('Shrimps', 1).series(1, w => w.player({ hp: 6 })),
            react: t.react,
            stops: xp(8),
        });
        expect(r.steps).not.toContain('regen');
    });

    test('with no area, a Man in the Wilderness is never picked', async () => {
        const r = await simulate(thieving, {
            params: { npc: 'Man' },
            timeline: base.npc('Man', 3222, 3600, { index: 11, options: ['Pickpocket'] }).series(1),
            react: consume,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/no free reachable Man in view/);
        expect(r.sends).toEqual([]);
    });
});

describe('thieving: an alch inside the stun', () => {
    const BOW = 856;
    const ALCH = 'alch 856: cast on Yew longbow';
    const kit = (bows: number, natures = 100) =>
        castle
            .skill('Magic', 55, 0)
            .inv('Yew longbow', bows, { id: BOW })
            .inv('Nature rune', natures, { id: 561 })
            .inv('Coins', 1);
    /** Casts go through as on the server: a bow and a rune less, one tick after the send. `casts` holds the send ticks. */
    const caster = (outcomes: Outcome[], takes = true) => {
        const casts: number[] = [];
        const t = thief(outcomes, (a, s) => {
            if (a.type !== 'spellOnItem') return consume(a, s);
            casts.push(s.tick);
            const bows = s.inventory.find(i => i.id === BOW)!.count;
            if (!takes) return undefined;
            return st => ({
                ...st,
                inventory: st.inventory.flatMap(i =>
                    i.id !== BOW || i.count < bows ? [i] : bows > 1 ? [{ ...i, count: bows - 1 }] : [],
                ),
            });
        });
        return { ...t, casts };
    };
    const run = (t: ReturnType<typeof caster>, w: World, gained = 8) =>
        simulate(thieving, {
            params: { ...PARAMS, alch: [BOW] },
            timeline: w.series(1),
            react: t.react,
            stops: xp(gained),
        });

    test('one goes out as soon as the stun begins, and the next pick is no later for it', async () => {
        const plain = caster(['caught', 'success']);
        await run(plain, castle);
        const t = caster(['caught', 'success']);
        const r = await run(t, kit(5));
        expect(r.sends).toEqual([PICK, ALCH, PICK]);
        // `thief` shows the fail message 3 ticks after the send.
        expect(t.casts).toEqual([t.sendTicks[0]! + 3 + STUN_START_TICKS]);
        expect(t.sendTicks).toEqual(plain.sendTicks);
        expect(t.sendTicks[1]! - t.casts[0]!).toBeGreaterThanOrEqual(5);
    });

    test('with no bow, no rune or too little Magic the stun is only waited out', async () => {
        for (const w of [castle, kit(5, 0), kit(5).skill('Magic', 54, 0)]) {
            const t = caster(['caught', 'success']);
            const r = await run(t, w);
            expect(r.sends).toEqual([PICK, PICK]);
        }
    });

    test('a stun step held up past the point where the cast would end with the stun sends none', async () => {
        const t = caster(['caught', 'success']);
        // A dialog over the start of the stun: the guard clears it inside the step's wait, which ends late.
        const r = await simulate(thieving, {
            params: { ...PARAMS, alch: [BOW] },
            timeline: kit(5).series(40, (w, i) => (i >= 4 && i <= 10 ? w.dialog({ text: 'Well done.' }) : w)),
            react: t.react,
            stops: xp(8),
        });
        expect(r.sends.filter(s => s === PICK)).toHaveLength(2);
        expect(t.casts).toEqual([]);
    });

    test('casts that use nothing up end the alching after three, not the run', async () => {
        const t = caster(['caught', 'caught', 'caught', 'caught', 'caught', 'success'], false);
        const r = await run(t, kit(5));
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(t.casts).toHaveLength(ALCH_MISS_LIMIT);
        expect(logged(r)).toEqual(['3 alchs in a row used nothing up: no more this run']);
    });
});

describe('thieving: failure streaks', () => {
    test('attempts the server ignores wait a stun and fail after four', async () => {
        const t = thief(['ignored']);
        const r = await simulate(thieving, { params: PARAMS, timeline: castle.series(1), react: t.react });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/^pickpocket: 4 pickpockets in a row refused \(last: Pickpocket never started/);
        // Each attempt is its send and the one resend; the next waits a stun.
        expect(r.sends).toEqual(Array<string>(8).fill(PICK));
        expect(t.sendTicks[2]! - t.sendTicks[0]!).toBeGreaterThanOrEqual(PICKPOCKET_ACK_TICKS + STUN_TICKS);
    });

    test('a refused combat message counts the same way', async () => {
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(400, (w, i) => (i % 2 ? w.message("You can't pickpocket during combat.") : w)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(
            /^pickpocket: 4 pickpockets in a row refused \(last: Cannot pickpocket Man during combat/,
        );
    });

    test('six refused sends in a row fail the run', async () => {
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            respond: () => ({ success: false, message: 'not connected' }),
        });
        expect(r.result.reason).toBe('pickpocket: 6 pickpockets in a row failed (last: not connected)');
        expect(r.sends).toEqual(Array<string>(6).fill(PICK));
    });

    test('a success in between resets the count', async () => {
        // Sends 1-5 and 7-11 are refused, 6 and 12 go through and pay.
        let sent = 0;
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            respond: a => {
                if (a.type !== 'interactNpc') return undefined;
                sent++;
                return sent % 6 === 0 ? undefined : { success: false, message: 'not connected' };
            },
            react: t.react,
            stops: xp(16),
        });
        expect(r.result.reason).toBe('reached +16 Thieving xp');
        expect(sent).toBe(12);
    });

    test('the Man walking off mid-attempt is a failed attempt; the bot picks again when he is back', async () => {
        const t = thief(['ignored', 'success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            // Gone from tick 1 to 14, then back.
            timeline: castle.series(60, (w, i) => (i >= 1 && i < 14 ? base : w)),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(logged(r)[0]).toBe('pickpocket Man failed: Man left view before the attempt');
    });

    test('no Man in the area waits, then fails after fifty looks', async () => {
        const r = await simulate(thieving, { params: PARAMS, timeline: base.series(1) });
        expect(r.result.reason).toBe('pickpocket: no free reachable Man in the area after 50 looks');
        expect(r.driver.state().tick).toBe(49 * 3);
        expect(r.sends).toEqual([]);
    });

    test('a Man that wanders back into the area after a long gap is picked, not a failure', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: base.series(200, (w, i) => (i >= 130 ? manAt(w) : w)),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).toContain(PICK);
    });

    test('waiting away from the area centre walks back to it, then picks the Man who arrives', async () => {
        const edge = { x: SPOT.x + 5, z: SPOT.z };
        const t = thief(['success'], walking());
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: world()
                .player({ at: edge })
                .skill('Thieving', 1, 0)
                .series(120, (w, i) => (i >= 100 ? manAt(w, SPOT.x + 1, SPOT.z) : w)),
            react: walking(t.react),
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(logged(r).some(m => String(m).includes('walking back toward the area centre'))).toBe(true);
        expect(r.driver.state().player?.worldX).toBeLessThan(edge.x);
    });

    test('a Man outside the area is no target', async () => {
        const w = manAt(base, SPOT.x + 9, SPOT.z);
        const r = await simulate(thieving, { params: PARAMS, timeline: w.series(1) });
        expect(r.result.reason).toBe('pickpocket: no free reachable Man in the area after 50 looks');
    });
});

describe('thieving: inventory, guards and area', () => {
    test('onFull stop ends the run done on a full inventory; without it the run carries on', async () => {
        let full = base;
        for (let i = 0; i < 28; i++) full = full.inv(`Junk ${i}`, 1, { id: 2000 + i });
        const r = await simulate(thieving, {
            params: { ...PARAMS, onFull: 'stop' },
            timeline: manAt(full).series(1),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('stop-full: inventory full');
        expect(r.sends).toEqual([]);
        const t = thief(['success']);
        const more = await simulate(thieving, {
            params: PARAMS,
            timeline: manAt(full).series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(more.result.reason).toBe('reached +8 Thieving xp');
    });

    test('refused for combat: waits a stun-length, then picks again once the fight is over', async () => {
        const t = thief(['combat', 'success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).toEqual([PICK, PICK]);
        expect(t.sendTicks[1]! - t.sendTicks[0]!).toBeGreaterThanOrEqual(1 + STUN_TICKS);
        expect(logged(r)).toEqual(['pickpocket Man failed: Cannot pickpocket Man during combat']);
    });

    test('a level-up dialog after a success is cleared and the run goes on', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: castle.series(30, (w, i) => (i === 5 ? w.dialog({ options: ['Click here to continue'] }) : w)),
            react: t.react,
            stops: xp(16),
        });
        expect(r.result.reason).toBe('reached +16 Thieving xp');
        expect(r.sends).toContain('continue dialog');
    });

    test('outside the area walks back before picking', async () => {
        const r = await simulate(thieving, {
            params: { ...PARAMS, area: { x: 3300, z: 3300, radius: 4 } },
            timeline: castle.series(3),
            pathfinder: noRoute,
        });
        expect(r.steps[0]).toBe('return-to-area');
        expect(r.sends).toEqual([]);
    });

    test('without an area any Man in view is picked', async () => {
        const t = thief(['success']);
        const r = await simulate(thieving, {
            params: { npc: 'man' },
            timeline: manAt(base, SPOT.x + 1, SPOT.z).series(1),
            react: t.react,
            stops: xp(8),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
    });
});

const refusal = refusalReason(thieving, PARAMS);

describe('thieving: preflight', () => {
    test('refuses an NPC above the Thieving level', async () => {
        expect(await refusal(castle, { npc: 'Farmer' })).toBe('preflight: Farmer needs thieving 10, bot has 1');
        expect(await refusal(castle.skill('Thieving', 9, 500), { npc: 'farmer' })).toBe(
            'preflight: farmer needs thieving 10, bot has 9',
        );
        expect(await refusal(castle.skill('Thieving', 80, 0), { npc: 'Hero' })).not.toMatch(/^preflight/);
    });

    test('refuses an NPC with no pickpocket config', async () => {
        expect(await refusal(castle, { npc: 'Chicken' })).toMatch(/^preflight: Chicken has no pickpocket config/);
    });

    test('refuses an area reaching the Wilderness', async () => {
        expect(await refusal(castle, { npc: 'Man', area: { x: 3100, z: 3530, radius: 5 } })).toBe(
            'preflight: area (3100,3530) radius 5 reaches the Wilderness',
        );
    });
});

/** A numeric `data=` line of one dbrow block. */
const dbValue = (block: string, key: string) => Number(new RegExp(`^data=${key},(\\d+)$`, 'm').exec(block)?.[1]);

describe('thieving: tables and budget', () => {
    test("every row of PICKPOCKET_NPCS is the engine config's, and the config has no other but the Vikings", () => {
        const dbrow = readFileSync(
            new URL(
                '../../../server/content/scripts/skill_thieving/configs/pickpocking/pickpocket.dbrow',
                import.meta.url,
            ),
            'utf8',
        );
        // Our display names, each with a config name of the dbrow block it belongs to.
        const configName: Record<string, string> = {
            man: 'man',
            woman: 'woman',
            farmer: 'farmer1',
            'warrior woman': 'warrior_woman',
            'al-kharid warrior': 'al_kharid_warrior',
            rogue: 'rogue',
            guard: 'guard1',
            'knight of ardougne': 'knight_of_ardougne',
            watchman: 'yanille_watchman',
            paladin: 'paladin',
            gnome: 'gnome',
            hero: 'hero',
        };
        const blocks = dbrow.split(/^(?=\[)/m).filter(b => b.startsWith('['));
        const used = new Set<string>();
        expect(Object.keys(configName).sort()).toEqual(Object.keys(PICKPOCKET_NPCS).sort());
        for (const [name, ours] of Object.entries(PICKPOCKET_NPCS)) {
            const block = blocks.find(b => b.includes(`data=npc,${configName[name]}\n`))!;
            used.add(block);
            expect({ name, ...ours }).toEqual({
                name,
                level: dbValue(block, 'level'),
                damage: dbValue(block, 'stun_damage'),
                stun: dbValue(block, 'stun_ticks'),
            });
        }
        expect(blocks.filter(b => !used.has(b)).map(b => b.split('\n')[0])).toEqual(['[pickpocket_viking]']);
    });

    test('the pickpocket step fits its longest walk and the attempt after it', () => {
        expect(AFTER_WALK_TICKS).toBeGreaterThanOrEqual(
            1 + PICKPOCKET_ACK_TICKS + PICKPOCKET_RESOLVE_TICKS + PICKPOCKET_XP_TICKS,
        );
        expect(stepBudgetTicks(thieving.stepTimeoutMs ?? 0)).toBeGreaterThanOrEqual(WALK_MAX_TICKS + AFTER_WALK_TICKS);
    });
});

describe('thieving: seenOutsideArea diagnostic', () => {
    test('a free Man in view outside the area while waiting warns, naming its tile', async () => {
        const r = await simulate(thieving, { params: PARAMS, timeline: manAt(base, SPOT.x + 12, SPOT.z).series(1) });
        expect(r.result.diagnostics?.idleTicks).toBeGreaterThan(0);
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(r.result.diagnostics?.idleTicks);
        expect(r.result.warnings?.[0]).toContain('seenOutsideArea');
        expect(r.result.warnings?.[0]).toContain(`(${SPOT.x + 12},${SPOT.z})`);
    });
});

/** The door leaves its tile and every Man can be routed to. */
const opened = (s: BotWorldState): BotWorldState => ({
    ...s,
    nearbyLocs: [],
    nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, reachable: true })),
});
const targets = (r: Awaited<ReturnType<typeof simulate>>) =>
    r.driver.commands.flatMap(c => (c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : []));

describe('thieving: a Man behind a shut door', () => {
    /** A wall runs north-south just east of this column, with the door in it. */
    const DOOR = { x: SPOT.x + 2, z: SPOT.z };
    const throughDoor = () =>
        fakePaths(
            (from, to) => ({
                success: true,
                reachedDestination: true,
                // Only a route to the far side of the wall passes the door.
                waypoints: [...(to.x > DOOR.x ? [DOOR] : []), to].map(w => ({ x: w.x, z: w.z, level: from.level })),
            }),
            [door(DOOR.x, DOOR.z)],
        );
    const shut = base
        .loc('Door', DOOR.x, DOOR.z, { options: ['Open'] })
        .npc('Man', SPOT.x + 3, SPOT.z, { index: MAN, options: ['Pickpocket'], reachable: false });
    test('the only Man is behind a shut door: it is opened and his pocket picked', async () => {
        const t = thief(['success'], walking());
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: shut.series(1),
            react: (action, state) => (action.type === 'interactLoc' ? opened : t.react(action, state)),
            stops: xp(8),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends[0]).toBe('Open Door');
        expect(r.sends.at(-1)).toBe(PICK);
        expect(targets(r)).toEqual([MAN]);
    });

    test('a reachable Man further off is preferred: the door stays shut', async () => {
        const t = thief(['success'], walking());
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: shut.npc('Man', SPOT.x - 4, SPOT.z, { index: 8, options: ['Pickpocket'] }).series(1),
            react: t.react,
            stops: xp(8),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.reason).toBe('reached +8 Thieving xp');
        expect(r.sends).not.toContain('Open Door');
        expect(targets(r)).toEqual([8]);
    });

    test('a door that never gives way fails after six walks, not after the looks', async () => {
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: shut.series(1),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('pickpocket: 6 pickpockets in a row failed');
        expect(targets(r)).toEqual([]);
    });

    test('a penned Man with no door on the way is not walked to', async () => {
        const r = await simulate(thieving, {
            params: PARAMS,
            timeline: base
                .npc('Man', SPOT.x + 3, SPOT.z, { index: MAN, options: ['Pickpocket'], reachable: false })
                .series(1),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.reason).toBe('pickpocket: no free reachable Man in the area after 50 looks');
        expect(r.sends).toEqual([]);
    });
});
