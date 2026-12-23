import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import boneRoute, { DIRTY_TICKS, LEAVE_HP_FRACTION, MIN_HITPOINTS, RESPAWN_TICKS } from '../../tasks/bone-route';
import { consume, walking } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

// Two spawns of the Bone Yard, in view of each other; the bot starts on the first.
const BIG = { x: 3226, z: 3745, item: 'Big bones' as const };
const REG = { x: 3224, z: 3746, item: 'Bones' as const };
const SWORDFISH = { id: 373, options: [{ text: 'Eat', opIndex: 1 }] };
const LEAVE = { x: 3226, z: 3515 };
const PARAMS = { route: [BIG, REG], leaveTo: LEAVE };
const start = world().player({ at: BIG, hp: 70, maxHp: 70 }).autoRetaliate(false);
const big = (w: World) => w.ground(BIG.item, BIG.x, BIG.z);
const reg = (w: World) => w.ground(REG.item, REG.x, REG.z);
const both = reg(big(start));

/** The server's part: a take moves the ground item into the pack, a bury uses it up, the button sets the varp. */
function game(action: BotAction, state: BotWorldState): Effect | undefined {
    if (action.type === 'clickComponent') {
        const off = action.componentId === 151;
        return s => (s.autoRetaliateEnabled === !off ? s : { ...s, autoRetaliateEnabled: !off });
    }
    if (action.type === 'pickupItem') {
        const item = state.groundItems.find(g => g.x === action.x && g.z === action.z && g.id === action.itemId);
        if (!item) return undefined;
        let taken = false;
        return s => {
            const groundItems = s.groundItems.filter(g => !(g.x === item.x && g.z === item.z && g.name === item.name));
            if (taken) return groundItems.length === s.groundItems.length ? s : { ...s, groundItems };
            taken = true;
            const inventory = world(s)
                .inv(item.name, 1, { options: [{ text: 'Bury', opIndex: 1 }] })
                .build().inventory;
            return { ...s, groundItems, inventory };
        };
    }
    if (action.type === 'useInventoryItem') {
        const held = state.inventory.find(i => i.slot === action.slot);
        if (held?.name.toLowerCase().endsWith('bones'))
            return s => {
                const left = s.inventory.filter(i => i.name !== held.name);
                return left.length === s.inventory.length ? s : { ...s, inventory: left };
            };
    }
    return consume(action, state);
}

/** The take never lands, so the bone stays in view. */
const stuck = (action: BotAction, state: BotWorldState) =>
    action.type === 'pickupItem' ? undefined : game(action, state);
const noBury = (action: BotAction, state: BotWorldState) =>
    action.type === 'useInventoryItem' ? undefined : game(action, state);

/** Ticks enough to walk out from the Bone Yard: the run ends by itself. */
const OUT = 300;
const deaf = (action: BotAction, state: BotWorldState) =>
    action.type === 'clickComponent' ? undefined : game(action, state);

const run = (timeline: BotWorldState[], params: unknown = PARAMS, ticks = 40) =>
    simulate(boneRoute, { params, timeline, react: walking(game), stops: [{ kind: 'ticks', ticks }] });

const takes = (sends: string[]) => sends.filter(s => s.startsWith('take '));

/** Another player in view, skulled or not; the client publishes no combat target for one the bot has not hit. */
const stranger = (w: World, headicons: number) => {
    const s = w.otherPlayer('Killer').build();
    return world({ ...s, nearbyPlayers: s.nearbyPlayers.map(p => ({ ...p, headicons, combatLevel: 3 })) });
};
/** A hit on the bot now. */
const struck = (w: World, hp: number) => {
    const s = w.player({ hp }).build();
    return { ...s, player: { ...s.player!, combat: { ...s.player!.combat, lastDamageTick: s.tick } } };
};

describe('bone-route: taking and burying', () => {
    test('takes each spawn in turn and buries it before the next', async () => {
        const r = await run(both.series(1));
        expect(r.sends.slice(0, 4)).toEqual(['take Big bones', 'bury Big bones', 'take Bones', 'bury Bones']);
    });

    test('passes over a tile with nothing on it', async () => {
        const r = await run(reg(start).series(1), PARAMS, 10);
        expect(takes(r.sends)).toEqual(['take Bones']);
    });

    test('leaves a tile holding two bones, and a bone of the wrong kind', async () => {
        const two = big(big(start)).ground('Bones', REG.x, REG.z).ground('Bones', REG.x, REG.z);
        expect(takes((await run(two.series(1))).sends)).toEqual([]);
        const wrong = start.ground('Bones', BIG.x, BIG.z);
        expect(takes((await run(wrong.series(1))).sends)).toEqual([]);
    });

    test('does not take from a tile it emptied until its longest respawn is over', async () => {
        // The Bones are back on the tile every state after the take: a drop as far as the bot can tell.
        let n = 0;
        const redrop = (action: BotAction, state: BotWorldState) => {
            if (action.type === 'pickupItem') n++;
            const effect = game(action, state);
            if (!effect || action.type !== 'pickupItem') return effect;
            let done = false;
            return (s: BotWorldState) => {
                if (done) return s;
                done = true;
                return { ...effect(s), groundItems: s.groundItems };
            };
        };
        const r = await simulate(boneRoute, {
            params: PARAMS,
            timeline: reg(start).series(1),
            react: walking(redrop),
            stops: [{ kind: 'ticks', ticks: RESPAWN_TICKS.Bones - 5 }],
        });
        expect(r.result.status).toBe('done');
        expect(n).toBe(1);
    });

    test('holds a tile it saw empty: the bone that shows up there may be a drop', async () => {
        const later = start.build().tick + 2;
        const timeline = [...start.series(2), ...both.tick(later).series(1)];
        const r = await run(timeline, PARAMS, RESPAWN_TICKS['Big bones'] - 5);
        expect(takes(r.sends)).toEqual([]);
    });

    test('holds a tile whose take failed', async () => {
        // The take never lands and the bone stays in view.
        const r = await simulate(boneRoute, {
            params: PARAMS,
            timeline: big(start).ground('Bones', 3200, 3700).series(1),
            react: walking(stuck),
            stops: [{ kind: 'ticks', ticks: RESPAWN_TICKS['Big bones'] + 20 }],
        });
        expect(takes(r.sends)).toEqual(['take Big bones']);
    });

    test('keeps off a tile another player was beside', async () => {
        const seen = both.otherPlayer('Stranger');
        const timeline = [...seen.series(2), ...both.tick(seen.build().tick + 2).series(1)];
        const r = await run(timeline, PARAMS, DIRTY_TICKS - 20);
        // The stranger stood beside the Big bones only.
        expect(takes(r.sends)).toEqual(['take Bones']);
    });

    test('fails no-bones when the route stays empty', async () => {
        const r = await run(start.series(1), PARAMS, 700);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-bones');
        expect(r.result.reason).toContain('no bone to take anywhere on the route');
    });

    test('runs to a spawn out of view', async () => {
        const far = { x: 3263, z: 3735, item: 'Big bones' as const };
        const r = await run(start.ground(far.item, far.x, far.z).series(1), { route: [far, REG], leaveTo: LEAVE });
        expect(r.sends[0]).toBe('to the next spawn');
        expect(takes(r.sends)).toEqual(['take Big bones']);
    });
});

describe('bone-route: the Wilderness', () => {
    test('turns auto-retaliate off, then walks out and leaves it to the next run', async () => {
        const r = await run(both.autoRetaliate(true).series(1), PARAMS, 12);
        expect(r.sends[0]).toBe('auto retaliate off');
        expect(r.sends).not.toContain('auto retaliate on');
        expect(r.result.finalPos?.z).toBeLessThan(3520);
    });

    test('ends low-hp with no food and walks out', async () => {
        const hurt = both.player({ hp: Math.floor(70 * LEAVE_HP_FRACTION) - 1 });
        const r = await run(hurt.series(1), PARAMS, OUT);
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('low-hp');
        expect(takes(r.sends)).toEqual([]);
        expect(r.result.finalPos?.z).toBeLessThan(3520);
    });

    test('eats held food at low HP and carries on', async () => {
        const hurt = both.inv('Swordfish', 1, SWORDFISH).player({ hp: 20 });
        const timeline = [
            hurt.build(),
            ...hurt
                .tick(hurt.build().tick + 1)
                .player({ hp: 60 })
                .series(1),
        ];
        const r = await run(timeline, PARAMS, 20);
        expect(r.sends[0]).toMatch(/swordfish/i);
        expect(takes(r.sends).length).toBeGreaterThan(0);
    });

    test('fails attacked on a hit with a skulled player near', async () => {
        const calm = stranger(both, 1);
        const hit = struck(calm.tick(calm.build().tick + 2), 50);
        const r = await run([...calm.series(2), hit], PARAMS, OUT);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('a player attacks at');
        expect(r.result.code).toBe('attacked');
    });

    test('a hit with no skulled player near is a monster, which it ignores', async () => {
        const calm = stranger(both, 0);
        const hit = struck(calm.tick(calm.build().tick + 2), 60);
        const r = await run([...calm.series(2), hit], PARAMS, 12);
        expect(r.result.status).toBe('done');
    });

    test('eats on the way out', async () => {
        const hurt = both.inv('Swordfish', 2, SWORDFISH).player({ hp: 20 });
        const attacker = stranger(hurt, 1);
        const r = await run([struck(attacker, 20)], PARAMS, OUT);
        expect(r.result.code).toBe('attacked');
        expect(r.sends.filter(s => /swordfish/i.test(s)).length).toBeGreaterThan(0);
        expect(r.result.finalPos?.z).toBeLessThan(3520);
    });

    test('warns when it could not get out', async () => {
        const r = await simulate(boneRoute, {
            params: PARAMS,
            timeline: both.series(1),
            react: game,
            stops: [{ kind: 'ticks', ticks: 5 }],
        });
        expect(r.result.warnings?.join()).toContain('left in the Wilderness');
    }, 120_000);

    test('ends low-hp, not on the shared guard, when HP is under half with no food', async () => {
        const r = await run(both.player({ hp: 20 }).series(1), PARAMS, OUT);
        expect(r.result.code).toBe('low-hp');
    });

    test('fails when a bone will not bury', async () => {
        const r = await simulate(boneRoute, {
            params: PARAMS,
            timeline: both.inv('Big bones', 1, { options: [{ text: 'Bury', opIndex: 1 }] }).series(1),
            react: walking(noBury),
            stops: [{ kind: 'ticks', ticks: 600 }],
        });
        expect(r.result.reason).toContain('Big bones did not bury');
    });

    test('refuses an account under the Hitpoints floor', async () => {
        const low = both.player({ hp: MIN_HITPOINTS - 1, maxHp: MIN_HITPOINTS - 1 });
        const r = await run(low.series(1));
        expect(r.result.reason).toContain(`needs ${MIN_HITPOINTS} Hitpoints`);
        expect(takes(r.sends)).toEqual([]);
    });

    test('refuses a full inventory', async () => {
        const r = await run(both.inv('Swordfish', 28, SWORDFISH).series(1));
        expect(r.result.reason).toContain('inventory is full');
        expect(takes(r.sends)).toEqual([]);
    });

    test('refuses to carry anything a death would drop', async () => {
        const r = await run(both.inv('Coins', 100).series(1));
        expect(r.result.reason).toContain('would take Coins into the Wilderness');
        expect(takes(r.sends)).toEqual([]);
    });

    test('leaves on an attack even when already low enough to eat', async () => {
        const low = stranger(both.inv('Swordfish', 5, SWORDFISH).player({ hp: 20 }), 1);
        const hit = struck(low, 20);
        const healed = world(hit)
            .tick(hit.tick + 3)
            .player({ hp: 60 })
            .build();
        const r = await run([hit, hit, hit, healed], PARAMS, OUT);
        expect(r.result.code).toBe('attacked');
        expect(takes(r.sends)).toEqual([]);
    });

    test('a death on the way out is reported', async () => {
        const calm = stranger(both, 1);
        const hit = struck(calm, 50);
        const dead = world(hit)
            .tick(hit.tick + 3)
            .player({ at: { x: 3222, z: 3218 } })
            .message('Oh dear you are dead!')
            .build();
        const r = await run([hit, hit, hit, dead], PARAMS, OUT);
        expect(r.result.code).toBe('died');
    });

    test('goes on when auto-retaliate will not turn off in there', async () => {
        const r = await simulate(boneRoute, {
            params: PARAMS,
            timeline: both.autoRetaliate(true).series(1),
            react: walking(deaf),
            stops: [{ kind: 'ticks', ticks: 60 }],
        });
        expect(takes(r.sends).length).toBeGreaterThan(0);
    });
});

const prays = (action: BotAction, state: BotWorldState): Effect | undefined => {
    if (action.type === 'togglePrayer') {
        const on = !state.prayers.activePrayers[action.prayerIndex];
        return s => {
            const activePrayers = [...s.prayers.activePrayers];
            activePrayers[action.prayerIndex] = on;
            return { ...s, prayers: { ...s.prayers, activePrayers } };
        };
    }
    // A take adds one more berry to the pack; the fixture's `inv` would replace those held.
    if (action.type === 'pickupItem') {
        const item = state.groundItems.find(g => g.x === action.x && g.z === action.z && g.id === action.itemId);
        if (!item) return undefined;
        let held: number | null = null;
        return s => {
            held ??= s.inventory.length;
            const groundItems = s.groundItems.filter(g => !(g.x === item.x && g.z === item.z));
            if (s.inventory.length > held) return { ...s, groundItems };
            const one = world().inv('White berries', 1, { id: 239 }).build().inventory[0]!;
            return { ...s, groundItems, inventory: [...s.inventory, { ...one, slot: s.inventory.length }] };
        };
    }
    return game(action, state);
};
/** `passed`: where the wall is behind the bot. */
const walled = (passed: (p: { worldX: number; worldZ: number }) => boolean) => {
    const move = walking(prays);
    return (action: BotAction, state: BotWorldState): Effect | undefined => {
        const effect = move(action, state);
        if (!effect) return undefined;
        return s => {
            const next = effect(s);
            const open = passed(next.player!);
            if (next.groundItems.every(g => (g.reachable !== false) === open)) return next;
            return { ...next, groundItems: next.groundItems.map(g => ({ ...g, reachable: open })) };
        };
    };
};
describe('bone-route: kept items and protection', () => {
    const A = { x: 3214, z: 3809, item: 'White berries' as const };
    const B = { x: 3218, z: 3814, item: 'White berries' as const };
    const berry = {
        route: [A, B],
        leaveTo: { x: 3214, z: 3515 },
        count: 2,
        protect: 'Protect from Magic' as const,
        atRisk: ['Staff of air'],
    };
    const there = world()
        .player({ at: A, hp: 99, maxHp: 99 })
        .autoRetaliate(false)
        .equipment({ name: 'Staff of air', id: 1381 });
    const praying = () => {
        const s = there.build();
        return world({ ...s, prayers: { activePrayers: Array(15).fill(false), prayerPoints: 99, prayerLevel: 99 } });
    };
    const stocked = praying()
        .ground('White berries', A.x, A.z, 1, { id: 239 })
        .ground('White berries', B.x, B.z, 1, { id: 239 });
    const go = (w: World, params: unknown = berry, ticks = OUT + 200) =>
        simulate(boneRoute, {
            params,
            timeline: w.series(1),
            react: walking(prays),
            stops: [{ kind: 'ticks', ticks }],
        });

    test('prays, keeps the berries, ends stocked and walks out with the prayer off', async () => {
        const r = await go(stocked);
        expect(r.result).toMatchObject({ status: 'done', code: 'stocked' });
        expect(takes(r.sends)).toEqual(['take White berries', 'take White berries']);
        expect(r.sends.filter(s => s.startsWith('bury'))).toEqual([]);
        const toggles = r.sends.filter(s => s.startsWith('togglePrayer') || s.includes('Protect'));
        expect(toggles.length).toBe(2);
        expect(r.driver.state().player!.worldZ).toBeLessThan(3520);
    });

    /** The berries as the client shows them from `at`: beyond the wall south of them, out of reach until it is passed. */
    const behindWall = (at: { x: number; z: number }) =>
        world(praying().player({ at, hp: 99, maxHp: 99 }).build())
            .ground('White berries', A.x, A.z, 1, { id: 239, reachable: false })
            .ground('White berries', B.x, B.z, 1, { id: 239, reachable: false });
    // Where the failed run stood: 12 tiles from the berries, the wall between
    const SOUTH = { x: 3221, z: 3797 };

    test('walks round the wall south of the berries and clicks none before it can be reached', async () => {
        const r = await simulate(boneRoute, {
            params: berry,
            timeline: behindWall(SOUTH).series(1),
            react: walled(p => p.worldZ >= 3803),
            stops: [{ kind: 'ticks', ticks: OUT + 400 }],
        });
        expect(r.result).toMatchObject({ status: 'done', code: 'stocked' });
        expect(takes(r.sends)).toEqual(['take White berries', 'take White berries']);
        expect(r.sends.findIndex(s => s.startsWith('take '))).toBeGreaterThan(0);
    });

    test('berries that stay out of reach are never clicked, and the run ends no-bones', async () => {
        const r = await simulate(boneRoute, {
            params: berry,
            timeline: behindWall(SOUTH).series(1),
            react: walled(() => false),
            stops: [{ kind: 'ticks', ticks: 2000 }],
        });
        expect(takes(r.sends)).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-bones' });
        expect(r.result.reason).toContain('way to White berries');
    });

    test('a full pack of berries is done, on a restart too', async () => {
        let full = praying();
        full = full.inv('White berries', 28, { id: 239 });
        const r = await go(full, { ...berry, count: 40 });
        expect(r.result).toMatchObject({ status: 'done', code: 'stocked' });
    });

    test('a prayer that does not come on is clicked twice, then it walks out', async () => {
        const r = await simulate(boneRoute, {
            params: berry,
            timeline: stocked.series(1),
            react: walking(),
            stops: [{ kind: 'ticks', ticks: OUT + 200 }],
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-prayer' });
        expect(r.sends.filter(s => s.includes('Protect'))).toHaveLength(2);
        expect(r.driver.state().player!.worldZ).toBeLessThan(3520);
    });

    test('refuses what is worn or held unless it is named at risk', async () => {
        const r = await go(stocked, { ...berry, atRisk: [] });
        expect(r.result.reason).toContain('would take Staff of air into the Wilderness');
    });
});
