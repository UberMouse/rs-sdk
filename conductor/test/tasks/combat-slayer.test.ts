// The combat task's Slayer features: the kill-count and task-complete stops, worn gear, the item finishers and the
// level-gap limit. The rest of the task is in combat.test.ts.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import combat, { FINISHERS, SLAYER_TASK_COMPLETE } from '../../tasks/combat';
import { simulate, logged } from '../simulate';
import { type World, world } from '../world';
import { consume } from '../react';

const SPOT = { x: 3231, z: 3295 };
const AREA = { ...SPOT, radius: 8 };
const CHICKEN = 5;
const FEATHER = 314;
const GARGOYLE = 7;
const ROCK_HAMMER = 4162;
const BAG_OF_SALT = 4161;
const EARMUFFS = 4166;
const NOSE_PEG = 4168;
const PARAMS = { target: 'Chicken', area: AREA };
const COMPLETE = "You've completed your task, return to a Slayer Master.";

const base = world().player({ at: SPOT }).skill('Attack', 1, 0).combatStyle(0);
const chickenAt = (w: World) => w.npc('Chicken', SPOT.x + 1, SPOT.z, { index: CHICKEN, options: ['Attack'] });

const rat = (w: World) => w.npc('Giant rat', SPOT.x + 1, SPOT.z, { index: 9, options: ['Attack'] });

const hat = (name: string, id: number) => ({ id, options: [{ text: 'Wear', opIndex: 2 }], name });

const gargoyleAt = (w: World, hp: number) =>
    w.npc('Gargoyle', SPOT.x + 1, SPOT.z, { index: GARGOYLE, options: ['Attack'], hp, maxHp: 105, combatLevel: 1 });

const slug = (w: World, hp: number) =>
    w.npc('Rockslug', SPOT.x + 1, SPOT.z, { index: 8, options: ['Attack'], hp, maxHp: 27 });

const fireGiantAt = (w: World) =>
    w.npc('Fire giant', SPOT.x + 1, SPOT.z, { index: 3, options: ['Attack'], combatLevel: 86 });

/**
 * Chicken kills, each fought on ticks [from, to) and gone from tick `to`; the next chicken stands from `to + 3`.
 * `after` varies the world once the last kill has landed.
 */
function kills(n: number, w: World = base, after: (w: World, i: number) => World = x => x) {
    const FIGHT = 4;
    const GAP = 3;
    return w.series(2 + n * (FIGHT + GAP) + 20, (f, i) => {
        for (let k = 0; k < n; k++) {
            const from = 2 + k * (FIGHT + GAP);
            const to = from + FIGHT;
            if (i < from) return chickenAt(f);
            if (i < to) return chickenAt(f).fighting(CHICKEN);
            if (i < to + GAP && k < n - 1) return f;
        }
        return after(f.fighting(false), i);
    });
}

/** A fight from tick 2; the gargoyle is at `hpAt(i)` HP, and gone from tick `deadAt`. */
const fight = (w: World, hpAt: (i: number) => number, deadAt = 9) =>
    w.series(14, (f, i) => {
        if (i >= deadAt) return f.fighting(false);
        return i >= 2 ? gargoyleAt(f, hpAt(i)).fighting(GARGOYLE) : gargoyleAt(f, hpAt(i));
    });

describe('combat: kills', () => {
    test('ends done after that many kills of the target, with its code', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, kills: 2 }, timeline: kills(2) });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('kills-reached: 2 kills of Chicken');
        expect(r.result.code).toBe('kills');
        expect(r.result.diagnostics?.kills).toBe(2);
    });

    test('one kill short does not stop: the run goes on to the next target', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, kills: 3 }, timeline: kills(2) });
        expect(r.result.code).not.toBe('kills');
        expect(r.result.diagnostics?.kills).toBe(2);
    });

    test("the last kill's own drop is picked up before the run ends", async () => {
        const timeline = kills(1, base, (w, i) =>
            i < 10 ? w.ground('Feather', SPOT.x + 1, SPOT.z, 5, { id: FEATHER }) : w.inv('Feather', 5, { id: FEATHER }),
        );
        const r = await simulate(combat, { params: { ...PARAMS, kills: 1, loot: ['Feather'] }, timeline });
        expect(r.result.code).toBe('kills');
        expect(r.steps).toEqual(['fight', 'loot', 'kills-reached']);
        expect(r.result.inventoryDelta).toEqual({ Feather: 5 });
    });

    test('an attacker of another kind that the bot fights back is no kill of the target', async () => {
        const timeline = base.series(30, (w, i) => {
            if (i < 3) return rat(w);
            if (i < 8) return rat(w).fighting(9);
            return w.fighting(false);
        });
        const r = await simulate(combat, {
            params: { ...PARAMS, kills: 1 },
            timeline: [...timeline.slice(0, 8), ...timeline.slice(8).map(s => ({ ...s }))],
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.result.code).not.toBe('kills');
    });
});

describe('combat: stopOnTaskComplete', () => {
    test("ends done on the task completion message once the last kill's fight is over", async () => {
        const timeline = kills(1, base, (w, i) => (i >= 6 ? w.message(COMPLETE) : w));
        const r = await simulate(combat, { params: { ...PARAMS, stopOnTaskComplete: true }, timeline });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('task-complete');
        expect(r.result.reason).toBe('task-complete: Slayer task complete (Chicken)');
    });

    test('the message arriving mid-fight waits for the fight to end', async () => {
        // The message shows on the killing tick, which is the last tick of the fight.
        const timeline = base.series(20, (w, i) => {
            if (i < 2) return chickenAt(w);
            if (i < 8) return chickenAt(w).fighting(CHICKEN).message(COMPLETE);
            return w.fighting(false).message(COMPLETE);
        });
        const r = await simulate(combat, { params: { ...PARAMS, stopOnTaskComplete: true }, timeline });
        expect(r.result.code).toBe('task-complete');
        expect(r.sends).toEqual(['Attack Chicken']);
    });

    test('with `handOver` the message ends the run though the next target is already clicked', async () => {
        const timeline = kills(1, base, (w, i) => (i >= 6 ? chickenAt(w).fighting(CHICKEN).message(COMPLETE) : w));
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnTaskComplete: true, handOver: true },
            timeline,
        });
        expect(r.result.code).toBe('task-complete');
        expect(r.sends).toEqual(['Attack Chicken']);
    });

    test('a completion message from before the run does not stop it', async () => {
        const timeline = kills(1).map(s => ({
            ...s,
            tick: s.tick + 10,
            gameMessages: [{ type: 0, text: COMPLETE, sender: '', tick: 0, fromSelf: false }],
        }));
        const r = await simulate(combat, {
            params: { ...PARAMS, stopOnTaskComplete: true },
            timeline,
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.result.code).not.toBe('task-complete');
    });

    test('the message pattern is the game script text', () => {
        expect(SLAYER_TASK_COMPLETE.test(COMPLETE)).toBe(true);
        expect(SLAYER_TASK_COMPLETE.test('You are still hunting something.')).toBe(false);
    });
});

describe('combat: wear', () => {
    const earmuffs = { id: EARMUFFS, options: [{ text: 'Wear', opIndex: 2 }] };
    const peg = { id: NOSE_PEG, options: [{ text: 'Wear', opIndex: 2 }] };

    test('wears each listed item from the inventory before the fight', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, wear: ['Earmuffs', 'Nose peg'] },
            timeline: kills(1, base.inv('Earmuffs', 1, earmuffs).inv('Nose peg', 1, peg)),
            stops: [{ kind: 'xp', skill: 'Attack', amount: 25 }],
            react: consume,
        });
        expect(r.sends.slice(0, 2)).toEqual(['Wear Earmuffs', 'Wear Nose peg']);
        expect(r.steps[0]).toBe('equip');
    });

    test('an item already worn is left alone', async () => {
        const r = await simulate(combat, {
            params: { ...PARAMS, wear: ['Earmuffs'] },
            timeline: kills(1, base.equipment({ name: 'Earmuffs', id: EARMUFFS })),
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.sends).not.toContain('Wear Earmuffs');
    });

    test('is refused at preflight when an item is neither worn nor carried', async () => {
        const r = await simulate(combat, { params: { ...PARAMS, wear: ['Earmuffs'] }, timeline: base.series(1) });
        expect(r.result.reason).toBe('preflight: Earmuffs is neither worn nor in the inventory');
    });

    test('an item that never goes on fails after three tries', async () => {
        const w = chickenAt(base).inv('Earmuffs', 1, earmuffs);
        const r = await simulate(combat, { params: { ...PARAMS, wear: ['Earmuffs'] }, timeline: w.series(1) });
        expect(r.result.reason).toBe('equip: cannot equip Earmuffs: Failed to equip Earmuffs');
        expect(r.sends).toEqual(Array<string>(3).fill('Wear Earmuffs'));
    });

    test('items of one slot that keep replacing each other end the run', async () => {
        // Two helmets: each wear puts the other back in the pack (the inventory keeps both, one worn at a time).
        let onHead = '';
        const states = (): BotWorldState => {
            let w = chickenAt(base);
            for (const [n, id] of [['Earmuffs', EARMUFFS] as const, ['Nose peg', NOSE_PEG] as const])
                if (onHead === n) w = w.equipment({ name: n, id });
                else w = w.inv(n, 1, hat(n, id));
            return w.build();
        };
        const r = await simulate(combat, {
            params: { ...PARAMS, wear: ['Earmuffs', 'Nose peg'] },
            timeline: [states()],
            respond: a => {
                if (a.type === 'useInventoryItem') onHead = a.reason.replace('Wear ', '');
                return undefined;
            },
            react: () => () => states(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('keep replacing each other');
    });
});

describe('combat: finisher', () => {
    const hammer = base.inv('Rock hammer', 1, { id: ROCK_HAMMER });
    const params = { target: 'Gargoyle', area: AREA, finisher: true };

    test('uses the rock hammer the tick the gargoyle falls to 8 HP, mid-fight', async () => {
        const timeline = fight(hammer, i => (i < 5 ? 30 : 8));
        const swung = timeline.map((s, i) =>
            i >= 6 && i < 9
                ? {
                      ...s,
                      gameMessages: [
                          { type: 0, text: 'The gargoyle cracks apart.', sender: '', tick: i, fromSelf: false },
                      ],
                  }
                : s,
        );
        const r = await simulate(combat, {
            params,
            timeline: swung,
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.sends).toEqual(['Attack Gargoyle', 'use Rock hammer on Gargoyle']);
        expect(r.steps).toEqual(['fight', 'finish', 'fight']);
        expect(logged(r)).toEqual(['Rock hammer used on Gargoyle at 8 HP']);
        expect(r.result.diagnostics?.kills).toBe(1);
    });

    test('does not use it above the threshold, nor on an HP the server has not shown', async () => {
        const high = await simulate(combat, {
            params,
            timeline: fight(hammer, () => 9),
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(high.sends).toEqual(['Attack Gargoyle']);
        const unknown = fight(hammer, () => 5).map(s => ({
            ...s,
            nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, hp: null })),
        }));
        const hidden = await simulate(combat, { params, timeline: unknown, stops: [{ kind: 'minutes', minutes: 1 }] });
        expect(hidden.sends).toEqual(['Attack Gargoyle']);
    });

    test('a gargoyle or rockslug target without `finisher` is refused at preflight', async () => {
        const g = await simulate(combat, {
            params: { ...params, finisher: false },
            timeline: fight(hammer, () => 3),
        });
        expect(g.result.status).toBe('failed');
        expect(g.result.reason).toBe('preflight: Gargoyle is finished by item (Rock hammer): set `finisher: true`');
        const r = await simulate(combat, {
            params: { target: 'rockslug', area: AREA },
            timeline: fight(hammer, () => 3),
        });
        expect(r.result.reason).toBe('preflight: rockslug is finished by item (Bag of salt): set `finisher: true`');
    });

    test('a bag of salt goes on a rockslug at 4 HP or less', async () => {
        const salt = base.inv('Bag of salt', 3, { id: BAG_OF_SALT });
        const timeline = salt.series(14, (w, i) => {
            if (i >= 9) return w.fighting(false).inv('Bag of salt', 2, { id: BAG_OF_SALT });
            const f = slug(w, i < 5 ? 20 : 4);
            return i >= 2 ? f.fighting(8) : f;
        });
        const r = await simulate(combat, {
            params: { target: 'Rockslug', area: AREA, finisher: true },
            timeline,
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.sends).toEqual(['Attack Rockslug', 'use Bag of salt on Rockslug']);
        expect(FINISHERS.rockslug).toEqual({ item: 'Bag of salt', hp: 4 });
    });

    test('the item gone while the target is at finishing HP fails with its code', async () => {
        // Carried at the start (preflight), used up (or lost) when the gargoyle is low: tick 4 has none.
        const timeline = fight(hammer, i => (i < 5 ? 30 : 8)).map((s, i) =>
            i >= 4 ? { ...s, inventory: s.inventory.filter(it => it.name !== 'Rock hammer') } : s,
        );
        const r = await simulate(combat, { params, timeline });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-finisher');
        expect(r.result.reason).toBe('finish: out of Rock hammer with a Gargoyle at 8 HP');
    });

    test('three uses with no effect in a row fail the run', async () => {
        const r = await simulate(combat, {
            params,
            timeline: fight(hammer, () => 6, 400)
                .slice(0, 2)
                .concat(fight(hammer, () => 6, 400).slice(2)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('finish');
        expect(r.sends.filter(s => s.startsWith('use Rock hammer'))).toHaveLength(3);
    });

    test('preflight refuses a target with no finisher and a missing item', async () => {
        const chicken = await simulate(combat, {
            params: { ...PARAMS, finisher: true },
            timeline: chickenAt(base).series(1),
        });
        expect(chicken.result.reason).toBe('preflight: `finisher` has no item for Chicken (known: gargoyle, rockslug)');
        const none = await simulate(combat, { params, timeline: gargoyleAt(base, 30).series(1) });
        expect(none.result.reason).toBe('preflight: Rock hammer (the finisher for Gargoyle) is not in the inventory');
    });
});

describe('combat: maxLevelGap', () => {
    const strong = base.player({ combatLevel: 80 }).inv('Shrimps', 5);
    const params = { target: 'Fire giant', area: AREA, food: ['Shrimps'] };

    test('the default refuses a monster 6 or more levels above the bot, naming the limit', async () => {
        const r = await simulate(combat, { params, timeline: fireGiantAt(strong).series(1) });
        expect(r.result.reason).toBe('preflight: Fire giant is level 86, above the limit 85 (combat 80 + 5)');
    });

    test('a plan that raises it fights the monster', async () => {
        const r = await simulate(combat, {
            params: { ...params, maxLevelGap: 10 },
            timeline: fireGiantAt(strong).series(3),
            stops: [{ kind: 'minutes', minutes: 1 }],
        });
        expect(r.sends).toContain('Attack Fire giant');
    });

    test('a raised gap does not lift the cap without food', async () => {
        const bare = base.player({ combatLevel: 80 });
        const r = await simulate(combat, {
            params: { target: 'Fire giant', area: AREA, maxLevelGap: 40 },
            timeline: fireGiantAt(bare).series(1),
        });
        expect(r.result.reason).toBe(
            'preflight: Fire giant is level 86, above the limit 5 (combat 80 + 40, capped at 5 without food)',
        );
    });

    test('a monster that comes into view too strong ends the run with the too-strong code', async () => {
        const r = await simulate(combat, {
            params,
            timeline: strong.series(6, (w, i) => (i >= 2 ? fireGiantAt(w) : w)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('too-strong');
        expect(r.result.reason).toBe('fight: Fire giant is level 86, above the limit 85');
    });
});

// Chicken 6 attacks the bot from tick 3 (the engine refuses to start in combat) and is killed at tick 9; chicken 7 stands free beside it.
const attacker = (w: World) =>
    w
        .player({ inCombat: true, lastDamageTick: 3 })
        .npc('Chicken', SPOT.x + 1, SPOT.z, { index: 6, options: ['Attack'], attacking: true, inCombat: true });
const free = (w: World) => w.npc('Chicken', SPOT.x + 2, SPOT.z, { index: 7, options: ['Attack'] });
const sentAt = (r: Awaited<ReturnType<typeof simulate>>) => r.sends.filter(s => s.startsWith('Attack'));

describe('combat: onlyAttackers', () => {
    test('fights the attacker, then ends done with its code and never attacks the free one', async () => {
        const timeline = base.series(20, (w, i) => {
            if (i < 3) return free(w);
            if (i < 9) return free(attacker(w)).fighting(6);
            return free(w).fighting(false);
        });
        const r = await simulate(combat, { params: { ...PARAMS, onlyAttackers: true }, timeline });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('no-attackers');
        expect(sentAt(r).length).toBeLessThanOrEqual(1);
        expect(sentAt(r)).not.toContain('Attack Chicken 7');
    });

    test('a second attacker turning on the bot within the grace ticks is fought too', async () => {
        const timeline = base.series(24, (w, i) => {
            if (i < 8) return free(attacker(w)).fighting(6);
            // The first fell; chicken 7 starts attacking three ticks later.
            if (i < 11) return free(w).fighting(false);
            if (i < 18)
                return w
                    .player({ inCombat: true, lastDamageTick: i })
                    .npc('Chicken', SPOT.x + 2, SPOT.z, {
                        index: 7,
                        options: ['Attack'],
                        attacking: true,
                        inCombat: true,
                    })
                    .fighting(7);
            return w.fighting(false);
        });
        const r = await simulate(combat, { params: { ...PARAMS, onlyAttackers: true }, timeline });
        expect(r.result.code).toBe('no-attackers');
        // Not ended at the kill (tick 8): the run lasted through the second fight (to tick 18).
        expect(r.driver.ticksElapsed).toBeGreaterThanOrEqual(18);
    });

    test('with no attacker at all it ends at once, though a free target stands in the area', async () => {
        const timeline = base.series(6, w => free(w));
        const r = await simulate(combat, { params: { ...PARAMS, onlyAttackers: true }, timeline });
        expect(r.result.code).toBe('no-attackers');
        expect(r.sends).toEqual([]);
    });

    test('without it the free target is attacked', async () => {
        const timeline = base.series(8, w => free(w));
        const r = await simulate(combat, {
            params: PARAMS,
            timeline,
            stops: [{ kind: 'ticks', ticks: 6 }],
        });
        expect(sentAt(r)).toContain('Attack Chicken');
    });
});

describe('combat: a finishing fight among attackers that keep arriving', () => {
    const PERIOD = 8;
    /** From tick 3 a chicken is on the bot; it falls after `PERIOD - 2` ticks and the next one turns on the bot, for good. */
    const stream = (dies: boolean) =>
        base.series(120, (w, i) => {
            if (i < 3) return free(w);
            const k = dies ? Math.floor((i - 3) / PERIOD) : 0;
            const falling = dies && (i - 3) % PERIOD >= PERIOD - 2;
            const hit = w.player({ inCombat: true, lastDamageTick: i });
            if (falling) return hit.fighting(false);
            const index = 6 + k;
            return hit
                .npc('Chicken', SPOT.x + 1, SPOT.z, { index, options: ['Attack'], attacking: true, inCombat: true })
                .fighting(index);
        });
    const FINISH = { ...PARAMS, onlyAttackers: true, kills: 1, maxTicks: 60 };

    test('handOver: ends at the first kill with the next attacker already on the bot, and does not wait it out', async () => {
        const r = await simulate(combat, { params: { ...FINISH, handOver: true }, timeline: stream(true) });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('kills');
        expect(r.driver.ticksElapsed).toBeLessThan(2 * PERIOD + 4);
    });

    test('an attacker that never falls: maxTicks ends the run, done, with the time-up code', async () => {
        const r = await simulate(combat, { params: { ...FINISH, handOver: true }, timeline: stream(false) });
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('time-up');
        expect(r.driver.ticksElapsed).toBeLessThan(70);
    });

    test('without handOver the run is settled after time-up, as any done run in a fight', async () => {
        const r = await simulate(combat, { params: FINISH, timeline: stream(false) });
        expect(r.result.code).toBe('time-up');
        expect(r.driver.ticksElapsed).toBeGreaterThan(100);
    });
});

describe('combat: a task-complete message with something else still on the bot', () => {
    /** A goblin attacks the bot (which fights nothing) until tick 30; the message comes while it does. */
    const timeline = base.series(150, (w, i) => {
        const said = i < 3 ? w : w.message(COMPLETE);
        if (i < 1 || i >= 30) return said.player({ inCombat: false });
        return said
            .player({ inCombat: true, lastDamageTick: i })
            .npc('Goblin', SPOT.x + 1, SPOT.z, { index: 3, options: [], attacking: true });
    });
    const params = { ...PARAMS, stopOnTaskComplete: true };

    test('handOver ends the run at once; without it the fight is waited out', async () => {
        const handed = await simulate(combat, { params: { ...params, handOver: true }, timeline });
        expect(handed.result).toMatchObject({ code: 'task-complete' });
        expect(handed.driver.ticksElapsed).toBeLessThan(10);
        const settled = await simulate(combat, { params, timeline });
        expect(settled.result.code).toBe('task-complete');
        expect(settled.result.reason).toContain('fight settled');
        expect(settled.driver.ticksElapsed).toBeGreaterThanOrEqual(29);
    });
});
