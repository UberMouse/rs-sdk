import { describe, expect, test } from 'bun:test';
import { EPILOGUE_TICKS, MAX_FLEE_LEGS } from '../../lib/epilogue';
import disengage from '../../tasks/disengage';
import { walking } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const AT = { x: 3222, z: 3218 };
const calm = (hp = 30) => world().player({ hp, maxHp: 40, inCombat: false, at: AT });
/** A Goblin next to the bot, fighting it. */
const attacked = (hp = 30) =>
    world().player({ hp, maxHp: 40, inCombat: true, at: AT }).npcBeside('Goblin', { attacking: true });
/** Attacked until tick `until`, then alone. */
const until = (tick: number, base: (w: World) => World = w => w) =>
    attacked().series(tick + 60, (w, i) => base(i < tick ? w : calm()));

const lobsters = (w: World) => w.inv('Lobster', 3, { id: 379 });
/** In its own fight with the Goblin beside it, which hits it: `level` is the Goblin's. */
const ownFight = (hp: number, level = 2) =>
    world()
        .player({ hp, maxHp: 40, inCombat: true, combatLevel: 20, at: AT })
        .npcBeside('Goblin', { attacking: true, combatLevel: level })
        .fighting(1);
const walked = (sends: string[]) => sends.some(a => a.startsWith('walk to'));
const heldOwn = 'epilogue: fighting its own target with HP fine; holding position';

describe('disengage', () => {
    test('walks away from an attacker and ends done once nothing attacks', async () => {
        const r = await simulate(disengage, { params: {}, timeline: until(8), react: walking() });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toStartWith('disengage: out of the fight:');
        expect(r.sends.some(a => a.startsWith('walk to'))).toBe(true);
    });

    test('a hit with nothing in view to flee from is waited out where it stands', async () => {
        const hit = calm().player({ inCombat: true, lastDamageTick: 0 });
        const r = await simulate(disengage, { params: {}, timeline: hit.series(60, w => w), react: walking() });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([]);
    });

    test('out of combat it ends done at once', async () => {
        const r = await simulate(disengage, { params: {}, timeline: calm().series(5) });
        expect(r.result).toMatchObject({ status: 'done', reason: 'disengage: not under attack' });
        expect(r.sends).toEqual([]);
    });

    test('still under attack when the budget runs out is failed with code still-attacked', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: attacked().series(EPILOGUE_TICKS + 60, (w, i) => w.player({ lastDamageTick: i })),
            react: walking(undefined, () => true),
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'still-attacked' });
        expect(r.result.reason).toBe('disengage: still under attack: waited; hp 30/40');
    });

    test('its own fight with HP fine and nothing stronger is held', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: ownFight(30).series(60, (w, i) => (i < 10 ? w : calm())),
            react: walking(),
        });
        expect(r.result.status).toBe('done');
        expect(walked(r.sends)).toBe(false);
        expect(r.events.map(e => e.msg)).toContain(heldOwn);
    });

    test('its own fight it was low in is walked away from, also once healed', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: lobsters(ownFight(8)).series(80, (w, i) =>
                i < 3 ? w : i < 20 ? lobsters(ownFight(30)) : calm(),
            ),
            react: walking(),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends.some(a => a === 'Eat Lobster')).toBe(true);
        expect(walked(r.sends)).toBe(true);
        expect(r.events.map(e => e.msg)).not.toContain(heldOwn);
    });

    test('its own fight with a stronger attacker is walked away from', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: ownFight(30, 50).series(60, (w, i) => (i < 10 ? w : calm())),
            react: walking(),
        });
        expect(walked(r.sends)).toBe(true);
        expect(r.events.map(e => e.msg)).not.toContain(heldOwn);
    });

    test('once low it never stands: it keeps walking past the leg cap', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: ownFight(8).series(EPILOGUE_TICKS + 60, (w, i) => w.player({ lastDamageTick: i })),
            react: walking(undefined, () => true),
        });
        expect(r.sends.filter(a => a.startsWith('walk to')).length).toBeGreaterThan(MAX_FLEE_LEGS);
        const logs = r.events.map(e => e.msg);
        expect(logs).not.toContain('epilogue: could not shake the attacker; holding position');
        expect(logs).not.toContain(heldOwn);
    });

    test('attacked again while the combat flag is waited out is failed with code still-attacked', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: attacked(8).series(200, (w, i) =>
                i < 4 ? w : i < 20 ? calm(8).player({ inCombat: true }) : w.player({ lastDamageTick: i }),
            ),
            react: walking(),
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'still-attacked' });
        expect(r.result.reason).toMatch(/^disengage: still under attack: walked x\d+; hp 8\/40$/);
    });

    test('a death during it ends the run at the death guard', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: attacked().series(80, (w, i) => (i < 5 ? w : calm(40).tick(i).message('Oh dear, you are dead!'))),
            react: walking(),
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'died' });
        expect(r.result.reason).toBe(
            'interrupt:death: died near (3222,3218), respawned at (3212,3218); last messages: Oh dear, you are dead!',
        );
    });

    test('a player gone from the state is failed, naming how the escape ended', async () => {
        const gone = { ...attacked().build(), player: null };
        const r = await simulate(disengage, {
            params: {},
            timeline: attacked().series(80, (w, i) => (i < 5 ? w : world({ ...gone, tick: i }))),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('disengage: disengage ended no player in state: waited; hp null/null');
    });

    test('poisoned with nothing to cure it ends failed with code poisoned', async () => {
        // No bank within reach of this tile and no teleport: the poison stays.
        const far = { x: 2500, z: 3800 };
        const start = calm()
            .player({ inCombat: true, at: far })
            .npcBeside('Goblin', { attacking: true })
            .message('You have been poisoned!');
        const r = await simulate(disengage, {
            params: {},
            timeline: start.series(EPILOGUE_TICKS + 60, (w, i) => (i < 4 ? w : w.player({ inCombat: false }))),
            react: walking(),
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'poisoned' });
        expect(r.result.reason).toBe('disengage: still poisoned: walked; hp 30/40');
    });

    test('at low HP with no food it ends only once the combat flag is down', async () => {
        const r = await simulate(disengage, {
            params: {},
            timeline: attacked(8).series(80, (w, i) =>
                i < 4 ? w : i < 20 ? calm(8).player({ inCombat: true }) : calm(8),
            ),
            react: walking(),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inCombat).toBe(false);
    });

    test('at low HP with food it eats, itself: no low-hp guard cuts in', async () => {
        const start = attacked(8).inv('Lobster', 3, { id: 379 });
        const r = await simulate(disengage, {
            params: {},
            timeline: start.series(80, (w, i) => (i < 10 ? w : calm(20).inv('Lobster', 2, { id: 379 }))),
            react: walking(),
        });
        expect(r.result.status).toBe('done');
        expect(Object.keys(r.result.stepRuns)).toEqual(['disengage']);
    });
});
