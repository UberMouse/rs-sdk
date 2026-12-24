import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import boneRoute, {
    COMPANY_TICKS,
    CROWDED_TICKS,
    DIRTY_TICKS,
    HIDDEN_TICKS,
    LEAVE_HP_FRACTION,
    MIN_HITPOINTS,
    RESPAWN_TICKS,
    UNPROVEN_TICKS,
} from '../../tasks/bone-route';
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
        const r = await run(both.series(1), PARAMS, UNPROVEN_TICKS + 40);
        expect(r.sends.slice(0, 4)).toEqual(['take Big bones', 'bury Big bones', 'take Bones', 'bury Bones']);
    });

    test('passes over a tile with nothing on it', async () => {
        const r = await run(reg(start).series(1), PARAMS, UNPROVEN_TICKS + 10);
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
            stops: [{ kind: 'ticks', ticks: UNPROVEN_TICKS + RESPAWN_TICKS.Bones - 5 }],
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
            stops: [{ kind: 'ticks', ticks: UNPROVEN_TICKS + RESPAWN_TICKS['Big bones'] + 20 }],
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
        const r = await run(start.series(1), PARAMS, UNPROVEN_TICKS + 700);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-bones');
        expect(r.result.reason).toContain('no bone to take anywhere on the route');
    });

    test('runs to a spawn out of view', async () => {
        const far = { x: 3263, z: 3735, item: 'Big bones' as const };
        const r = await run(
            start.ground(far.item, far.x, far.z).series(1),
            { route: [far, REG], leaveTo: LEAVE },
            UNPROVEN_TICKS + 40,
        );
        expect(r.sends[0]).toBe('to the next spawn');
        expect(takes(r.sends)).toEqual(['take Big bones']);
    });
});

/** The tick of the first take, counted from the first state. */
const firstTake = async (timeline: BotWorldState[], ticks: number, params: unknown = PARAMS, moves = true) => {
    const at: number[] = [];
    const t0 = timeline[0]!.tick;
    const react = (action: BotAction, state: BotWorldState) => {
        if (action.type === 'pickupItem') at.push(state.tick - t0);
        return game(action, state);
    };
    const r = await simulate(boneRoute, {
        params,
        timeline,
        react: moves ? walking(react) : react,
        stops: [{ kind: 'ticks', ticks }],
    });
    return { r, at };
};
/** `states` on one clock, from `from`. */
const clocked = (states: BotWorldState[], from = 0) => states.map((s, i) => ({ ...s, tick: from + i }));
/** What the client says of a respawn: put down for everyone while in view. */
const fresh = (w: World) => {
    const s = w.build();
    return world({ ...s, groundItems: s.groundItems.map(g => ({ ...g, origin: 'public' as const })) });
};

/** Both tiles known, then `away` ticks out of their view, then back with a Big bones there. */
const back = (away: number, company: 'none' | 'seen' | 'long-ago') => {
    const there = big(start);
    const other = { x: BIG.x + 5, z: BIG.z + 5 };
    const early = company === 'long-ago' ? there.otherPlayer('Stranger', 7, other) : there;
    const late = company === 'seen' ? there.otherPlayer('Stranger', 7, other) : there;
    const gone = start.player({ at: { x: BIG.x + 40, z: BIG.z } });
    const known = [...early.series(5), ...there.series(COMPANY_TICKS + 5), ...late.series(2)];
    return { known: known.length, timeline: clocked([...known, ...gone.series(away), ...there.series(1)]) };
};
const takenAfterReturn = async (away: number, company: 'none' | 'seen' | 'long-ago') => {
    const { known, timeline } = back(away, company);
    const home = known + away;
    // the script alone says where it stands
    const { at } = await firstTake(timeline, home + UNPROVEN_TICKS + 60, PARAMS, false);
    return at.filter(t => t >= home)[0]! - home;
};
const lasts = async (timeline: BotWorldState[]) => (await run(clocked(timeline), PARAMS, 2_000)).driver.ticksElapsed;
describe('bone-route: a bone that may be a drop nobody saw made', () => {
    test('lying there at the first look, it is left as long as the longest drop lies', async () => {
        const { at } = await firstTake(big(start).series(1), UNPROVEN_TICKS + 20);
        expect(at[0]).toBeGreaterThanOrEqual(UNPROVEN_TICKS);
        expect(at[0]).toBeLessThan(UNPROVEN_TICKS + 5);
    });
    test('its respawn seen proves the tile: taken once the respawn time is over', async () => {
        const w = clocked([...start.series(30), ...fresh(big(start)).series(1)]);
        const { at } = await firstTake(w, UNPROVEN_TICKS);
        expect(at[0]).toBeGreaterThanOrEqual(RESPAWN_TICKS['Big bones']);
        expect(at[0]).toBeLessThan(RESPAWN_TICKS['Big bones'] + 5);
    });
    test('one that shows on an empty tile without being put down in view proves nothing', async () => {
        const { at } = await firstTake(clocked([...start.series(30), ...big(start).series(1)]), UNPROVEN_TICKS + 20);
        expect(at[0]).toBeGreaterThanOrEqual(UNPROVEN_TICKS);
    });
    test('another client, which saw nothing of the ticks before it, knows no tile', async () => {
        // the hold of the first look would end at tick 300 of the old clock
        const before = clocked(big(start).series(250));
        const after = clocked(big(start).series(1), 260).map(s => ({ ...s, clientSince: 260 }));
        const { at } = await firstTake([...before, ...after], 250 + UNPROVEN_TICKS * 2);
        expect(at[0]).toBeGreaterThanOrEqual(UNPROVEN_TICKS + 260);
    });
    test('a long way in does not count towards finding no bone', async () => {
        const away = start.player({ at: { x: 3100, z: 3515 } });
        const { r, at } = await firstTake([...away.series(400), ...big(start).series(1)], 1000);
        expect(at.length).toBeGreaterThan(0);
        expect(r.result.code).not.toBe('no-bones');
    });

    test('back on a tile out of view for long: left again if another player was about, else taken', async () => {
        // what is left of the hold after its own last take there
        const own = RESPAWN_TICKS['Big bones'];
        const away = HIDDEN_TICKS + 5;
        expect(await takenAfterReturn(away, 'none')).toBeLessThan(own);
        expect(await takenAfterReturn(away, 'long-ago')).toBeLessThan(own);
        // made by the 5th tick away and opened by the last, it lies 300 from there
        expect(await takenAfterReturn(away, 'seen')).toBeGreaterThanOrEqual(UNPROVEN_TICKS - HIDDEN_TICKS);
        expect(await takenAfterReturn(HIDDEN_TICKS - 20, 'seen')).toBeLessThan(own);
    }, 60_000);
    test('made in one short time out of view and opened in the next', async () => {
        const there = big(start);
        const gone = start.player({ at: { x: BIG.x + 40, z: BIG.z } });
        const taken = async (between: World, seen: boolean) => {
            const last = seen ? there.otherPlayer('Stranger', 7, { x: BIG.x + 5, z: BIG.z + 5 }) : there;
            const known = [...there.series(COMPANY_TICKS + 5), ...last.series(2)];
            const twice = [...known, ...gone.series(40), ...between.series(50), ...gone.series(40)];
            const { at } = await firstTake(
                clocked([...twice, ...there.series(1)]),
                twice.length + UNPROVEN_TICKS + 60,
                PARAMS,
                false,
            );
            return at.filter(t => t >= twice.length)[0]! - twice.length;
        };
        const own = RESPAWN_TICKS['Big bones'];
        const long = UNPROVEN_TICKS - 40 - 50 - 40;
        expect(await taken(start, true)).toBeGreaterThanOrEqual(long);
        // a bone lay there in between: it may have been taken since, and the drop have opened
        expect(await taken(there, true)).toBeGreaterThanOrEqual(long);
        expect(await taken(start, false)).toBeLessThan(own);
    }, 60_000);
    test('a drop still hidden when the respawn is seen may open later, once the map bone is gone', async () => {
        const other = { x: BIG.x + 5, z: BIG.z + 5 };
        const gone = start.player({ at: { x: BIG.x + 40, z: BIG.z } });
        const at = async (last: World) => {
            const past = [
                ...start.series(COMPANY_TICKS),
                ...last.series(2),
                ...gone.series(80),
                ...start.series(10),
                ...fresh(big(start)).series(10),
                ...gone.series(60),
            ];
            const r = await firstTake(clocked([...past, ...big(start).series(1)]), past.length + 300, PARAMS, false);
            return r.at.filter(t => t >= past.length)[0]! - past.length;
        };
        expect(await at(start.otherPlayer('Stranger', 7, other))).toBeGreaterThan(100);
        expect(await at(start)).toBeLessThan(RESPAWN_TICKS['Big bones']);
    }, 60_000);
    test('a player who passes through is waited out; one who stays ends the run', async () => {
        const visit = start.otherPlayer('Stranger', 7, { x: BIG.x + 5, z: BIG.z + 5 });
        // 500 with nothing after the first look, and the walk out
        const alone = UNPROVEN_TICKS + 500 + 150;
        expect(await lasts(start.series(1))).toBeLessThan(alone);
        expect(await lasts([...start.series(200), ...visit.series(1)])).toBeLessThan(alone);
        const passed = [...start.series(200), ...visit.series(100), ...start.series(1)];
        expect(await lasts(passed)).toBeGreaterThan(300 + COMPANY_TICKS + UNPROVEN_TICKS);
        const stays = await run(clocked([...start.series(200), ...visit.series(CROWDED_TICKS + 40)]), PARAMS, 2_000);
        expect(stays.result.code).toBe('no-bones');
        expect(stays.result.reason).toContain('another player about for 3');
        expect(stays.driver.ticksElapsed).toBeLessThan(200 + CROWDED_TICKS + 200);
    }, 60_000);
    test('a White berry that lies there at the first look is taken once it has lain alone for a respawn', async () => {
        const berries = { x: BIG.x, z: BIG.z, item: 'White berries' as const };
        const params = { route: [berries, { ...berries, x: berries.x + 3 }], leaveTo: LEAVE, count: 5 };
        const { at } = await firstTake(
            start.ground('White berries', BIG.x, BIG.z, 1, { id: 239 }).series(1),
            20,
            params,
        );
        expect(at[0]).toBeGreaterThan(RESPAWN_TICKS['White berries']);
        expect(at[0]).toBeLessThan(RESPAWN_TICKS['White berries'] + 6);
    });

    test("a player's White berry on a taken spawn is left: the map's own comes back beside it", async () => {
        const berries = { x: BIG.x, z: BIG.z, item: 'White berries' as const };
        const params = { route: [berries, { ...berries, x: berries.x + 3 }], leaveTo: LEAVE, count: 5 };
        const his = start.ground('White berries', BIG.x, BIG.z, 1, { id: 239 });
        // Taken just before the bot looked, so the respawn is as late as it can be.
        const returns = RESPAWN_TICKS['White berries'];
        const { at } = await firstTake(
            his.series(60, (w, i) => (i < returns ? w : w.ground('White berries', BIG.x, BIG.z, 1, { id: 239 }))),
            50,
            params,
        );
        expect(at).toEqual([]);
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
        const r = await run(timeline, PARAMS, UNPROVEN_TICKS + 20);
        expect(r.sends[0]).toMatch(/swordfish/i);
        expect(takes(r.sends).length).toBeGreaterThan(0);
    });

    test('fails attacked on a hit with a skulled player near', async () => {
        const calm = stranger(both, 1);
        const hit = struck(calm.tick(calm.build().tick + 2), 50);
        const r = await run([...calm.series(2), hit], PARAMS, OUT);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(/a level-3 player \(melee\) attacked at/);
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
            stops: [{ kind: 'ticks', ticks: UNPROVEN_TICKS + 60 }],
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
