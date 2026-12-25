import { describe, expect, test } from 'bun:test';
import pickup, { LOST_CASTS_LIMIT, RIVAL_TICKS } from '../../tasks/pickup';
import { StateDecoder } from '../../core/drivers/recording';
import leaveFixture from '../fixtures/goutweed-leave-dragons.json';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { isAttacked } from '../../lib/interrupts';
import type { TimelineOptions } from '../../core/drivers/timeline';
import { collisionPaths } from '../../actions/paths';
import { fakePaths } from '../paths';
import { walking } from '../react';
import { simulate, logged } from '../simulate';
import { type World, world } from '../world';

const AREA = { x: 3224, z: 3202, radius: 4 };
const KNIFE = { x: 3224, z: 3202 };
const PARAMS = { area: AREA, items: [{ item: 'Knife', count: 1 }] };
const TAKE = 'take Knife';
const CANT_REACH = "I can't reach that!";
const NO_SPACE = "You don't have enough inventory space to hold that item.";
/** The bot stands in the area. */
const inside = world().player({ at: KNIFE });
const spawn = inside.ground('Knife', KNIFE.x, KNIFE.z);
/** The knife is in the inventory (the test removes it from the ground by building from `inside`). */
const taken = (w: World) => w.inv('Knife', 1);
/** A game message that arrives afresh every tick from tick 1, so each pickup sees its own. */
const refusedWith = (text: string) => spawn.series(40, (w, i) => (i >= 1 ? w.message(text) : w));

describe('pickup: picking up', () => {
    test('takes the ground item and finishes holding it', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.series(10, (w, i) => (i >= 4 ? taken(inside.tick(i)) : w)),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE]);
        expect(r.result.inventoryDelta).toEqual({ Knife: 1 });
        expect(logged(r)).toEqual([]);
    });

    test('with `telegrab` casts on the item, also one on a blocked tile, without walking beside it', async () => {
        const blocked = inside.ground('Knife', KNIFE.x, KNIFE.z, 1, { reachable: false });
        const r = await simulate(pickup, {
            params: { ...PARAMS, telegrab: true },
            timeline: blocked.series(10, (w, i) => (i >= 4 ? taken(inside.tick(i)) : w)),
        });
        expect(r.result.status).toBe('done');
        expect(r.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []))).toEqual(['spellOnGroundItem']);
    });

    test('a cast refused for want of a line is tried again from beside the item', async () => {
        const blocked = inside
            .player({ at: { x: KNIFE.x, z: KNIFE.z - 3 } })
            .ground('Knife', KNIFE.x, KNIFE.z, 1, { reachable: false });
        const r = await simulate(pickup, {
            params: { ...PARAMS, telegrab: true },
            timeline: blocked.series(30, (w, i) => (i >= 1 && i <= 2 ? w.message(CANT_REACH) : w)),
            react: walking(),
        });
        const types = r.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(types.slice(0, 2)).toEqual(['spellOnGroundItem', 'walkTo']);
        // north is the first side walked to
        expect(r.commands.find(c => c.type === 'send' && c.action.type === 'walkTo')).toMatchObject({
            action: { x: KNIFE.x, z: KNIFE.z + 1 },
        });
        expect(types.filter(t => t === 'spellOnGroundItem').length).toBeGreaterThan(1);
    });

    test('takes each wanted item in turn, the nearest of a kind first', async () => {
        const two = spawn.ground('Knife', 3224, 3200);
        const r = await simulate(pickup, {
            params: { area: AREA, items: [{ item: 'Knife', count: 2 }] },
            timeline: two.series(20, (w, i) =>
                i >= 8
                    ? inside.tick(i).inv('Knife', 2)
                    : i >= 4
                      ? inside.tick(i).ground('Knife', 3224, 3200).inv('Knife', 1)
                      : w,
            ),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE, TAKE]);
        expect(r.result.inventoryDelta).toEqual({ Knife: 2 });
    });

    test('with `tiles` takes only a lone item on one of them: a drop beside it, or on top of it, is left', async () => {
        const items = [{ item: 'Knife', count: 1, tiles: [KNIFE] }];
        const beside = inside.ground('Knife', KNIFE.x + 1, KNIFE.z);
        const stacked = spawn.ground('Knife', KNIFE.x, KNIFE.z);
        for (const [lying, x] of [
            [beside, KNIFE.x + 1],
            [stacked, KNIFE.x],
        ] as const) {
            const r = await simulate(pickup, {
                params: { area: AREA, items, maxWaitTicks: 25 },
                timeline: lying.series(1),
            });
            expect(r.sends).toEqual([]);
            expect(r.result.reason).toBe(
                `pickup: no Knife appeared in the area within 10s (the one at (${x}, ${KNIFE.z}) is left: not a lone item on a spawn tile)`,
            );
        }
        const r = await simulate(pickup, {
            params: { area: AREA, items },
            timeline: beside
                .ground('Knife', KNIFE.x, KNIFE.z)
                .series(10, (w, i) => (i >= 4 ? taken(inside.tick(i)) : w)),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([TAKE]);
    });

    test('with `own` leaves one that was not laid for the bot, though it is no other player drop', async () => {
        const items = [{ item: 'Bones', id: 281, own: true, count: 1 }] as const;
        const r = await simulate(pickup, {
            params: { area: AREA, items, maxWaitTicks: 25 },
            timeline: inside.ground('Bones', KNIFE.x, KNIFE.z, 1, { id: 281, origin: 'public' }).series(1),
        });
        expect(r.sends).toEqual([]);
        expect(r.result.reason).toContain('is left: not laid for the bot');
    });

    test('in the Wilderness takes `own` ones where nothing spawns', async () => {
        const at = { x: 3088, z: 9941 };
        const den = world()
            .player({ at: { x: 3088, z: 9940, level: 0 } })
            .inv('Lobster', 5, { id: 379 });
        const items = [{ item: 'Bones', id: 281, own: true, count: 1 }] as const;
        const run = (origin: 'own' | 'public') =>
            simulate(pickup, {
                params: { area: { ...at, radius: 5 }, items, maxWaitTicks: 25, wilderness: true },
                timeline: den
                    .ground('Bones', at.x, at.z, 1, { id: 281, origin })
                    .series(10, (w, i) => (i >= 4 && origin === 'own' ? den.inv('Bones', 1, { id: 281 }).tick(i) : w)),
            });
        expect((await run('own')).result.status).toBe('done');
        expect((await run('public')).sends).toEqual([]);
        const grown = await simulate(pickup, {
            params: { area: { ...at, radius: 5 }, items, maxWaitTicks: 25, wilderness: true },
            timeline: den.ground('Bones', at.x, at.z, 2, { id: 281, origin: 'own' }).series(1),
        });
        expect(grown.sends).toEqual([]);
    });

    describe('in the Wilderness beside another player', () => {
        const at = { x: 3088, z: 9941 };
        const PIECE = { id: 781, origin: 'own' } as const;
        const own = { item: 'Crest part', id: 781, own: true, count: 1 } as const;
        const TAKES = ['take Crest part'];
        const den = world()
            .player({ at: { x: 3088, z: 9940, level: 0 }, hp: 40, maxHp: 60 })
            .inv('Lobster', 5, { id: 379 })
            .otherPlayer('Bob');
        const lying = den.ground('Crest part', at.x, at.z, 1, PIECE);
        const got = den.inv('Crest part', 1, { id: 781 });
        const run = (timeline: BotWorldState[], items: readonly object[] = [own]) =>
            simulate(pickup, {
                params: { area: { ...at, radius: 5 }, items, maxWaitTicks: 25, wilderness: true } as never,
                timeline,
            });

        const his = (w: World) => w.ground('Crest part', at.x, at.z, 1, { id: 780, origin: 'revealed' });

        test('takes what was laid for the bot alone', async () => {
            const r = await run(lying.series(20, (w, i) => (i >= 4 ? got.tick(i) : w)));
            expect([r.result.status, r.sends]).toEqual(['done', TAKES]);
        });

        test('leaves it once it is no longer the own one, look by look', async () => {
            for (const origin of ['revealed', 'public', 'unseen'] as const) {
                const open = den.ground('Crest part', at.x, at.z, 1, { ...PIECE, origin });
                const r = await run(open.series(60));
                expect([origin, r.result.code, r.sends]).toEqual([origin, 'players-near', []]);
            }
            const later = await run(den.series(60, (w, i) => (i < 6 ? w : i < 14 ? lying.tick(i) : got.tick(i))));
            expect([later.result.status, later.sends]).toEqual(['done', TAKES]);
        });

        test('one entry without `own` keeps the old rule for the whole run', async () => {
            const r = await run(lying.series(60), [own, { item: 'Knife', count: 1 }]);
            expect([r.result.code, r.sends]).toEqual(['players-near', []]);
        });

        test('a player fighting, or HP falling beside one, still ends it', async () => {
            const fights = lying.series(20).map(s => ({
                ...s,
                nearbyPlayers: s.nearbyPlayers.map(o => ({ ...o, combatTargetType: 'player' as const })),
            }));
            const r = await run(fights);
            expect([r.result.code, r.sends]).toEqual(['attacked', []]);
            const hurt = await run(den.series(30, (w, i) => (i < 3 ? w : lying.player({ hp: 36 }).tick(i))));
            expect([hurt.result.code, hurt.sends]).toEqual(['attacked', []]);
        });

        test("another player's Crest part on the same tile is left", async () => {
            // of the same id a take gets the oldest: neither is touched, as the client marks both
            for (const origin of ['own', 'revealed'] as const) {
                const two = lying.ground('Crest part', at.x, at.z, 1, { id: 781, origin });
                const r = await run(two.series(60));
                expect([r.result.code, r.sends]).toEqual(['players-near', []]);
            }
            const r = await run(his(lying).series(20, (w, i) => (i >= 4 ? his(got).tick(i) : w)));
            expect(r.result.status).toBe('done');
            const took = r.commands.flatMap(c => (c.type === 'send' && 'itemId' in c.action ? [c.action.itemId] : []));
            expect(took).toEqual([781]);
        });
    });

    test('with `id` takes that kind of a name others share, whatever of the name is held', async () => {
        const items = [{ item: 'Bones', id: 281, own: true, count: 1 }] as const;
        const lying = inside
            .inv('Bones', 1, { id: 280 })
            .ground('Bones', KNIFE.x + 1, KNIFE.z, 1, { id: 526, origin: 'own' });
        const both = lying.ground('Bones', KNIFE.x, KNIFE.z, 1, { id: 281, origin: 'own' });
        const r = await simulate(pickup, {
            params: { area: AREA, items },
            timeline: both.series(10, (w, i) => (i >= 4 ? lying.inv('Bones', 1, { id: 281 }).tick(i) : w)),
        });
        expect(r.result.status).toBe('done');
        const took = r.commands.flatMap(c => (c.type === 'send' && 'itemId' in c.action ? [c.action.itemId] : []));
        expect(took).toEqual([281]);
    });

    test('ignores items outside the area', async () => {
        const r = await simulate(pickup, {
            params: { ...PARAMS, maxWaitTicks: 25 },
            timeline: inside.ground('Knife', 3224, 3207).series(1),
        });
        expect(r.sends).toEqual([]);
        expect(r.result.reason).toBe('pickup: no Knife appeared in the area within 10s');
    });

    test('takes an item that routes before one on a blocked tile', async () => {
        const both = inside.ground('Knife', 3225, 3202, 1, { reachable: false }).ground('Knife', 3222, 3202);
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: both.series(10, (w, i) => (i >= 4 ? taken(inside.tick(i)) : w)),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE]);
    });
});

/** The top floor of Draynor Manor, its stairs down in sight. */
const manorTop = (x: number, z: number) =>
    world()
        .player({ at: { x, z, level: 2 } })
        .loc('Staircase', 3105, 3363, { options: ['Climb-down'] });

describe('pickup: an item on a blocked tile (a spawn on a Table)', () => {
    const TABLE = { x: 3224, z: 3202 };
    const start = world().player({ at: { x: 3224, z: 3207 } });
    const onTable = start.ground('Knife', TABLE.x, TABLE.z, 1, { reachable: false });

    test('walks beside it and takes it from the north side', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            react: walking(),
            timeline: onTable.series(60, (w, i) => (i >= 30 ? taken(start.tick(i)) : w)),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        // The walk to the north stand tile comes first; every send after it is a take (a timed-out take is sent again).
        expect(r.sends[0]).toBe('walk to (3224, 3203)');
        expect(r.sends.slice(1).length).toBeGreaterThan(0);
        expect(r.sends.slice(1).every(m => m === TAKE)).toBe(true);
    });

    test('a take refused from one side is tried from the next; the fourth refusal fails the run', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            react: walking(),
            timeline: onTable.series(400, (w, i) => (i >= 1 ? w.message(CANT_REACH) : w)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pickup: 4 pickups in a row failed (last: Cannot reach Knife - path blocked)');
        const walks = r.sends.filter(m => m.startsWith('walk to'));
        expect(walks[0]).toBe('walk to (3224, 3203)');
        expect(walks).toContain('walk to (3225, 3202)');
        expect(walks).toContain('walk to (3224, 3201)');
        expect(walks).toContain('walk to (3223, 3202)');
        expect(r.sends.filter(m => m === TAKE)).toHaveLength(4);
    });

    test('sides that cannot be walked to fail the run with the walk message', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
            timeline: onTable.series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('pickup: 4 sides beside Knife failed (last: ');
        expect(r.sends).not.toContain(TAKE);
    });

    test('a blocked item from an unwalkable side is skipped to a side that works', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            react: walking(),
            pathfinder: fakePaths((from, to) =>
                to.x === 3224 && to.z === 3203
                    ? { success: false, waypoints: [], error: 'table' }
                    : { success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] },
            ),
            timeline: onTable.series(80, (w, i) => (i >= 40 ? taken(start.tick(i)) : w)),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        const walks = r.sends.filter(m => m.startsWith('walk to'));
        // The north side has no route, so nothing is sent for it and the east side is walked to.
        expect(walks[0]).toBe('walk to (3225, 3202)');
        expect(walks).not.toContain('walk to (3224, 3203)');
    });

    test('upstairs a side blocked there but walkable on the ground is skipped, not walked to by the stairs', async () => {
        // Holy Grail's whistle on Draynor Manor's top floor, on the real map: only its west side can be stood on
        const whistle = { x: 3107, z: 3359 };
        const area = { ...whistle, level: 2, radius: 2 };
        const whistleRoom = manorTop(3106, 3361).ground('Magic whistle', whistle.x, whistle.z, 1, {
            id: 16,
            reachable: false,
        });
        const walk = walking();
        const r = await simulate(pickup, {
            params: { area, items: [{ item: 'Magic whistle' }] },
            timeline: whistleRoom.series(80),
            pathfinder: collisionPaths,
            react: (action, state) =>
                action.type === 'pickupItem'
                    ? s => ({
                          ...manorTop(s.player!.worldX, s.player!.worldZ).inv('Magic whistle', 1, { id: 16 }).build(),
                          tick: s.tick,
                      })
                    : walk(action, state),
        });
        expect(r.result.status).toBe('done');
        const sent = r.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
        expect(sent.filter(a => a.type === 'interactLoc')).toEqual([]);
        expect(sent.at(-1)).toMatchObject({ type: 'pickupItem' });
        const took = r.commands.findIndex(c => c.type === 'send' && c.action.type === 'pickupItem');
        expect(r.commands.slice(0, took).findLast(c => c.type === 'send')).toMatchObject({
            action: { type: 'walkTo', x: 3106, z: 3359 },
        });
    });

    test('the side that works is kept for the next one there, however many go to others', async () => {
        let walked = 0;
        const r = await simulate(pickup, {
            params: PARAMS,
            react: walking(),
            pathfinder: fakePaths((from, to) => {
                walked++;
                return to.z >= TABLE.z && to.x >= TABLE.x
                    ? { success: false, waypoints: [], error: 'table' }
                    : { success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] };
            }),
            // on the table 10 ticks of every 40, and the bot's the fifth time
            timeline: start
                .player({ at: { x: TABLE.x, z: TABLE.z - 1 } })
                .series(240, (w, i) =>
                    i >= 205
                        ? taken(w)
                        : i % 40 < 10
                          ? w.ground('Knife', TABLE.x, TABLE.z, 1, { reachable: false })
                          : w,
                ),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(logged(r).filter(l => l.startsWith('walk beside'))).toHaveLength(2);
        expect(r.sends.filter(m => m === TAKE).length).toBeGreaterThanOrEqual(4);
        expect(walked).toBeLessThan(20);
    });
});

describe('pickup: failed pickups', () => {
    test('three refused pickups in a row fail the run with the last message', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: refusedWith(CANT_REACH) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pickup: 3 pickups in a row failed (last: Cannot reach Knife - path blocked)');
        expect(r.sends).toEqual([TAKE, TAKE, TAKE]);
        expect(logged(r)).toEqual(
            Array(3).fill('pickup of Knife at (3224,3202) failed: Cannot reach Knife - path blocked'),
        );
    });

    test('a full inventory ends the run at the first refusal, with its own code', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: refusedWith(NO_SPACE) });
        expect(r.result.reason).toBe('pickup: Inventory is full');
        expect(r.result.code).toBe('pack-full');
        expect(r.sends).toEqual([TAKE]);
    });

    test('no pickup within the wait is a timeout', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: spawn.series(1) });
        expect(r.result.reason).toBe('pickup: 3 pickups in a row failed (last: Timed out waiting for pickup)');
        expect(r.sends).toHaveLength(3);
        expect(r.driver.state().tick).toBe(75);
    });

    test('a success in between resets the count', async () => {
        const second = spawn.ground('Knife', 3224, 3200);
        // Two refusals, a take (tick 3), two more refusals, a take (tick 6): four refusals in all.
        const r = await simulate(pickup, {
            params: { area: AREA, items: [{ item: 'Knife', count: 2 }] },
            timeline: second.series(20, (w, i) => {
                if (i >= 6) return inside.tick(i).inv('Knife', 2);
                if (i >= 3) {
                    const one = inside.tick(i).ground('Knife', 3224, 3200).inv('Knife', 1);
                    return i === 3 ? one : one.message(CANT_REACH);
                }
                return i >= 1 ? w.message(CANT_REACH) : w;
            }),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toHaveLength(6);
    });

    test('an item taken by someone else is a failed pickup; the bot then waits for a respawn', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.series(30, (w, i) =>
                i >= 12 ? taken(inside.tick(i)) : i >= 2 && i < 8 ? inside.tick(i) : w,
            ),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(logged(r)).toEqual([
            'pickup of Knife at (3224,3202) failed: Knife was taken by someone else',
            'no Knife in the area, waiting for a respawn',
        ]);
        // The spawn is back at tick 8 and taken at 12.
        expect(r.sends).toEqual([TAKE, TAKE]);
    });
});

describe('pickup: company', () => {
    test('a spawn others take five times running is no failure', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.series(80, (w, i) => (i >= 64 ? taken(inside.tick(i)) : i % 12 >= 6 ? inside.tick(i) : w)),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(logged(r).filter(l => l.includes('taken by someone else'))).toHaveLength(5);
    });
});

/** Another Knife shows every 12 ticks; the bot has the ones shown at `mine`, somebody else the rest. */
const contested = (mine: number[]) =>
    spawn.series(400, (_, i) => {
        const got = mine.filter(m => i >= m + 3).length;
        const w = inside.tick(i);
        const mineNow = mine.some(m => i >= m && i < m + 3);
        const shown = mineNow || i % 12 < 3 ? w.ground('Knife', KNIFE.x, KNIFE.z) : w;
        return got > 0 ? shown.inv('Knife', got) : shown;
    });

describe('pickup: maxGapTicks', () => {
    const params = { area: AREA, items: [{ item: 'Knife', count: 4 }], maxGapTicks: 60 };
    test('leaves with nothing when nobody lets it have one', async () => {
        const r = await simulate(pickup, { params, timeline: contested([]) });
        expect(r.result).toMatchObject({ status: 'done', code: 'slow', inventoryDelta: {} });
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(60);
        expect(r.driver.state().tick).toBeLessThan(80);
    });

    test('each one taken starts the count again, and it leaves with those it has', async () => {
        const r = await simulate(pickup, { params, timeline: contested([48, 96]) });
        expect(r.result).toMatchObject({ status: 'done', code: 'slow', inventoryDelta: { Knife: 2 } });
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(159);
        expect(r.driver.state().tick).toBeLessThan(180);
    });

    test('a bare spawn counts like a contested one, and a full count ends as ever', async () => {
        const bare = await simulate(pickup, { params, timeline: inside.series(200) });
        expect(bare.result).toMatchObject({ status: 'done', code: 'slow' });
        const all = await simulate(pickup, { params, timeline: contested([0, 12, 24, 36]) });
        expect(all.result.reason).toBe('finish: holding every requested item');
        expect(all.result.code).toBeUndefined();
    });
});

test('pickup: firstGapTicks holds until the first one is taken, maxGapTicks from then on', async () => {
    const params = { area: AREA, items: [{ item: 'Knife', count: 4 }], maxGapTicks: 60, firstGapTicks: 120 };
    const left = async (mine: number[]) => {
        const r = await simulate(pickup, { params, timeline: contested(mine) });
        expect(r.result).toMatchObject({ status: 'done', code: 'slow' });
        return [r.result.inventoryDelta.Knife ?? 0, Math.floor(r.driver.state().tick / 20)];
    };
    expect([await left([]), await left([96])]).toEqual([
        [0, 6],
        [1, 8],
    ]);
});

describe('pickup: nothing to pick up', () => {
    test('fails after maxWaitTicks with no item, logging the wait once', async () => {
        const r = await simulate(pickup, { params: { ...PARAMS, maxWaitTicks: 25 }, timeline: inside.series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pickup: no Knife appeared in the area within 10s');
        expect(logged(r)).toEqual(['no Knife in the area, waiting for a respawn']);
        // 10 s is 25 ticks, checked every 5.
        expect(r.driver.state().tick).toBe(25);
    });

    test('a respawn inside the wait is picked up', async () => {
        const r = await simulate(pickup, {
            params: { ...PARAMS, maxWaitTicks: 25 },
            timeline: inside.series(30, (w, i) => (i >= 16 ? taken(inside.tick(i)) : i >= 12 ? spawn.tick(i) : w)),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE]);
    });

    test('a full inventory with nothing to take fails at once', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: inside.series(5, (w, i) => w.inv('Logs', i >= 2 ? 28 : 27)),
        });
        expect(r.result.reason).toBe('pack-full: no inventory slot for 1 of the wanted items: Knife');
        expect(r.result.code).toBe('pack-full');
    });

    test('just outside the area, walks in rather than waiting', async () => {
        const outside = world().player({ at: { x: 3224, z: 3207 } });
        const r = await simulate(pickup, {
            params: { ...PARAMS, maxWaitTicks: 25 },
            timeline: outside.series(1),
            react: walking(),
        });
        expect(r.sends).toEqual([`walk to (${AREA.x}, ${AREA.z})`]);
        expect(r.result.reason).toBe('pickup: no Knife appeared in the area within 10s');
    });

    test('three failed walks in a row fail the run', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
            timeline: world()
                .player({ at: { x: 3224, z: 3207 } })
                .series(1),
        });
        expect(r.result.reason).toBe(
            `pickup: can't walk to area (No path to (${AREA.x}, ${AREA.z}) from (3224, 3207): blocked)`,
        );
    });
});

describe('pickup: preflight', () => {
    test('a pack with no slot for a wanted item fails pack-full before the walk', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: spawn.inv('Logs', 28).series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('pack-full: no inventory slot for 1 of the wanted items: Knife');
        expect(r.result.code).toBe('pack-full');
        expect(r.sends).toEqual([]);
    });

    test('refuses an area reaching the Wilderness', async () => {
        const r = await simulate(pickup, {
            params: { area: { x: 3200, z: 3600, radius: 5 }, items: PARAMS.items },
            timeline: spawn.series(1),
        });
        expect(r.result.reason).toBe('preflight: area (3200,3600) radius 5 reaches the Wilderness');
    });
});

describe('pickup: guards', () => {
    test('fails at once when attacked', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.series(10, (w, i) =>
                i < 3 ? w : w.player({ inCombat: true }).npcBeside('Goblin', { attacking: true, inCombat: true }),
            ),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('attacked: attacked while picking up at (3224,3202)');
        expect(r.result.code).toBe('attacked');
    });

    test('a combat flag left up by a fight just won does not stop the pickup', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: spawn.player({ inCombat: true }).series(10) });
        expect(r.result.code).not.toBe('attacked');
        expect(r.sends).toContain('take Knife');
    });

    test('ignoreAttackers takes the item while something fights the bot', async () => {
        const r = await simulate(pickup, {
            params: { ...PARAMS, ignoreAttackers: true },
            timeline: spawn.series(12, (w, i) =>
                i >= 6 ? taken(inside.tick(i)).player({ inCombat: true }) : w.player({ inCombat: i >= 3 }),
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([TAKE]);
    });

    test('low HP mid-pickup aborts it and eats, then picking up resumes', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.inv('Shrimps', 1).series(20, (w, i) => {
                const hp = i === 3 ? 4 : 10;
                return i >= 9 ? inside.tick(i).inv('Shrimps', 1).inv('Knife', 1).player({ hp }) : w.player({ hp });
            }),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE, 'Eat Shrimps', TAKE]);
    });

    test('a level-up dialog mid-pickup is cleared and the pickup completes', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: spawn.series(20, (w, i) => {
                if (i >= 8) return taken(inside.tick(i));
                return i === 3 ? w.dialog({ options: ['Click here to continue'] }) : w;
            }),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual([TAKE, 'continue dialog']);
    });
});

describe('pickup: seenOutsideArea diagnostic', () => {
    test('the item on the ground outside the area while waiting warns, naming its tile', async () => {
        const r = await simulate(pickup, {
            params: PARAMS,
            timeline: inside.ground('Knife', KNIFE.x + 10, KNIFE.z).series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(r.result.diagnostics?.idleTicks);
        expect(r.result.warnings?.[0]).toContain('seenOutsideArea');
        expect(r.result.warnings?.[0]).toContain(`(${KNIFE.x + 10},${KNIFE.z})`);
    });

    test('nothing on the ground: idle ticks, no warning', async () => {
        const r = await simulate(pickup, { params: PARAMS, timeline: inside.series(1) });
        expect(r.result.diagnostics?.seenOutsideAreaTicks).toBe(0);
        expect(r.result.warnings).toBeUndefined();
    });
});

describe('pickup: the underground Wilderness', () => {
    const EGGS = { x: 3118, z: 9948 };
    const area = { x: 3122, z: 9951, radius: 8 };
    const params = { area, items: [{ item: "Red spiders' eggs", count: 1 }], wilderness: true };
    const EGG = { id: 223 };
    const base = world().player({ at: EGGS }).inv('Shrimps', 3);
    const dungeon = base.ground("Red spiders' eggs", EGGS.x, EGGS.z, 1, EGG);
    const got = base.inv("Red spiders' eggs", 1, EGG);

    test('takes the spawn in the Edgeville dungeon, even while a druid is on the bot', async () => {
        const r = await simulate(pickup, {
            params,
            timeline: dungeon.series(12, (w, i) =>
                i >= 6 ? got.tick(i).player({ inCombat: true }) : w.player({ inCombat: i >= 3 }),
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(["take Red spiders' eggs"]);
    });

    test('starts while a monster is hitting the bot (wilderness), but not without the opt-in', async () => {
        const hit = dungeon.player({ inCombat: true });
        const on = await simulate(pickup, { params, timeline: hit.series(3, (w, i) => (i >= 2 ? got.tick(i) : w)) });
        expect(on.result.status).toBe('done');
        const off = await simulate(pickup, {
            params: { ...PARAMS, area: AREA },
            timeline: spawn.player({ inCombat: true }).series(2),
        });
        expect(off.result.status).not.toBe('done');
    });

    test('refuses without food', async () => {
        const r = await simulate(pickup, { params, timeline: world().player({ at: EGGS }).series(1) });
        expect(r.result.reason).toBe('preflight: a Wilderness pickup needs 1 food (minFood), bot has 0');
    });

    test('refuses an area deeper than Wilderness level 5', async () => {
        const r = await simulate(pickup, {
            params: { ...params, area: { x: 3122, z: 9960, radius: 8 } },
            timeline: dungeon.series(1),
        });
        expect(r.result.reason).toContain('deeper than Wilderness level 5');
    });

    test('without `wilderness` the same area is refused', async () => {
        const r = await simulate(pickup, { params: { ...params, wilderness: false }, timeline: dungeon.series(1) });
        expect(r.result.reason).toBe('preflight: area (3122,9951) radius 8 reaches the Wilderness');
    });

    const spawns = [EGGS];
    const stray = { x: 3120, z: 9950 };

    test("never takes an egg on a tile that is not a spawn (another player's drop)", async () => {
        const r = await simulate(pickup, {
            params: { ...params, spawns, maxWaitTicks: 20 },
            timeline: base.ground("Red spiders' eggs", stray.x, stray.z, 1, EGG).series(1),
        });
        expect(r.sends).toEqual([]);
        expect(r.result.reason).toContain("no Red spiders' eggs appeared");
    });

    test('without `spawns` the tiles are those the item stood on at the first look; a later drop elsewhere is left', async () => {
        const dropped = base.ground("Red spiders' eggs", stray.x, stray.z, 1, EGG);
        const r = await simulate(pickup, {
            params: { ...params, maxWaitTicks: 30 },
            timeline: dungeon.series(30, (w, i) => (i >= 1 ? dropped.tick(i) : w)),
        });
        // Tick 0 looked at the spawn tile only; the later egg on another tile is never taken.
        expect(r.sends.length).toBeLessThanOrEqual(1);
        expect(r.result.reason).toContain("no Red spiders' eggs appeared");
    });

    test('a stack on a spawn tile is not taken', async () => {
        const r = await simulate(pickup, {
            params: { ...params, spawns, maxWaitTicks: 20 },
            timeline: base.ground("Red spiders' eggs", EGGS.x, EGGS.z, 5, EGG).series(1),
        });
        expect(r.sends).toEqual([]);
    });

    test('takes nothing while another player is in view, and fails players-near if one stays', async () => {
        const r = await simulate(pickup, {
            params: { ...params, spawns },
            timeline: dungeon.otherPlayer('Pker').series(40),
        });
        expect(r.sends).toEqual([]);
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('players-near');
    });

    test('takes the spawn once a passing player has left', async () => {
        const r = await simulate(pickup, {
            params: { ...params, spawns },
            timeline: dungeon.series(30, (w, i) => (i < 8 ? w.otherPlayer('Passer') : i >= 14 ? got.tick(i) : w)),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(["take Red spiders' eggs"]);
    });

    test('fails attacked when HP falls beside a player', async () => {
        const r = await simulate(pickup, {
            params: { ...params, spawns },
            timeline: dungeon.series(30, (w, i) => (i >= 3 ? w.otherPlayer('Pker').player({ hp: 5 }) : w)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('attacked');
    });
});

/** Protect from Magic is prayer index 12. */
const MAGIC = 12;
/** A prayer tab with points, and a react that sets the prayer as each toggle's reason says (a flick is off then on). */
const tab = (states: BotWorldState[], points = 40): BotWorldState[] =>
    states.map(s => ({
        ...s,
        prayers: { activePrayers: Array.from({ length: 15 }, () => false), prayerPoints: points, prayerLevel: 43 },
    }));
const praying: TimelineOptions['react'] = action => {
    if (action.type !== 'togglePrayer') return undefined;
    const next = !action.reason.endsWith(' off');
    return s => ({
        ...s,
        prayers: {
            ...s.prayers,
            activePrayers: s.prayers.activePrayers.map((v, i) => (i === action.prayerIndex ? next : v)),
        },
    });
};
/** `praying`, with a flick's on held back one state: until then the prayer reads off. */
const lateFlickOn: TimelineOptions['react'] = (action, state) => {
    const effect = praying(action, state);
    if (action.type !== 'togglePrayer' || !action.reason.endsWith('flick on') || !effect) return effect;
    const lands = state.tick + 2;
    // A new state each time, or the driver retires the effect before it lands.
    return s => (s.tick < lands ? { ...s } : effect(s));
};
const PROTECT = { ...PARAMS, protect: 'Protect from Magic', maxWaitTicks: 200 };
const ON = 'Protect from Magic on';

describe('pickup: protect', () => {
    test('prays at the area, flicks while it waits, and turns it off at the end', async () => {
        const r = await simulate(pickup, {
            params: PROTECT,
            react: praying,
            timeline: tab(inside.series(30, (w, i) => (i >= 16 ? taken(w) : i >= 12 ? spawn.tick(i) : w))),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends[0]).toBe(ON);
        expect(r.sends).toContain('Protect from Magic flick off');
        expect(r.sends).toContain('Protect from Magic flick on');
        expect(r.sends.at(-1)).toBe('Protect from Magic off');
        expect(r.driver.state().prayers.activePrayers[MAGIC]).toBeFalse();
    });

    test('a flick whose on lands a state late is not answered with a second on', async () => {
        let onSent = 0;
        const r = await simulate(pickup, {
            params: PROTECT,
            react: (action, state) => {
                if (action.type === 'togglePrayer' && action.reason === ON) onSent++;
                return lateFlickOn(action, state);
            },
            timeline: tab(inside.series(30, (w, i) => (i >= 20 ? taken(w) : w))),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toContain('Protect from Magic flick on');
        expect(onSent).toBe(1);
    });

    test('a take pending across a flick is sent again', async () => {
        const r = await simulate(pickup, {
            params: PROTECT,
            react: praying,
            timeline: tab(spawn.series(30, (w, i) => (i >= 16 ? taken(inside.tick(i)) : w))),
        });
        expect(r.result.status).toBe('done');
        expect(r.sends).toContain('take Knife (retake)');
    });

    test('with leaveAtOnce the prayer stays on and the run does not wait for the fight', async () => {
        const hit = inside.npc('Blue dragon', 3225, 3202, { index: 4, options: ['Attack'] }).fighting(4);
        const r = await simulate(pickup, {
            params: { ...PROTECT, ignoreAttackers: true, leaveAtOnce: true },
            react: praying,
            timeline: tab(hit.series(10, (w, i) => (i >= 4 ? taken(w) : w.ground('Knife', KNIFE.x, KNIFE.z)))),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.driver.state().tick - hit.build().tick).toBeLessThan(10);
        expect(r.driver.state().prayers.activePrayers[MAGIC]).toBeTrue();
    });

    test('without leaveAtOnce a done run in a fight waits for it to settle', async () => {
        const hit = inside.npc('Blue dragon', 3225, 3202, { index: 4, options: ['Attack'] }).fighting(4);
        const r = await simulate(pickup, {
            params: { ...PARAMS, ignoreAttackers: true },
            timeline: hit.series(40, (w, i) =>
                i >= 30 ? taken(inside.tick(i)) : i >= 4 ? taken(hit.tick(i)) : w.ground('Knife', KNIFE.x, KNIFE.z),
            ),
        });
        expect(r.result.reason).toContain('fight settled');
    });

    test('does not pray away from the area', async () => {
        const far = world().player({ at: { x: 3224, z: 3230 } });
        const r = await simulate(pickup, {
            params: { ...PROTECT, maxWaitTicks: 5 },
            react: walking(praying),
            timeline: tab(far.series(3)),
        });
        expect(r.sends[0]).not.toBe(ON);
    });

    test('no prayer points fails the run', async () => {
        const r = await simulate(pickup, { params: PROTECT, react: praying, timeline: tab(spawn.series(5), 0) });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('no-prayer');
    });
});

/**
 * The live failure (conductor4w1, 2026-12-22T14-00-20-649Z-pickup, then `eat` refused "in combat"): ticks
 * 3004-3013 of that run's recording, the last scale taken on 3005, the teleport landing on 3009 with a dragon's hit
 * and the prayer showing off on 3012. After tick 3013 the last state repeats and the hit ages.
 */
const recorded = () => {
    const decoder = new StateDecoder();
    return leaveFixture.map(f => decoder.decode(f.d, (f as { x?: string[] }).x));
};

/** A run in the room whose first `refusals` prayer clicks the client does not send. */
const refusedClicks = (refusals: number) => {
    let clicks = 0;
    return simulate(pickup, {
        params: { ...PROTECT, ignoreAttackers: true, leaveAtOnce: true, leaveBy: 'falador' },
        respond: action =>
            action.type === 'togglePrayer' && ++clicks <= refusals
                ? { success: false, message: 'no prayer tab' }
                : undefined,
        react: praying,
        timeline: tab(
            inside
                .skill('Magic', 60)
                .inv('Law rune', 1)
                .inv('Water rune', 1)
                .inv('Air rune', 3)
                .series(60, (w, i) => (i >= 50 ? taken(w) : w)),
        ),
    });
};

test('a prayer click the client refuses ten times in a row teleports the run out; nine and then one that works goes on', async () => {
    const never = await refusedClicks(Infinity);
    expect(never.result).toMatchObject({ status: 'failed', code: 'no-prayer' });
    expect(never.result.reason).toContain('could not be clicked in 10 tries (last: no prayer tab)');
    expect(never.sends.slice(0, 10)).toEqual(Array(10).fill(ON));
    expect(never.sends.slice(10).join()).toMatch(/falador/i);
    const late = await refusedClicks(9);
    expect(late.sends.slice(0, 10)).toEqual(Array(10).fill(ON));
    expect(late.result.status).toBe('done');
});

// The server drops a click while the player is held; nothing on screen says so.
test('a prayer that does not come on is clicked twice, then the run teleports out', async () => {
    let clicks = 0;
    const run = (takes: number) => {
        clicks = 0;
        return simulate(pickup, {
            params: { ...PROTECT, ignoreAttackers: true, leaveAtOnce: true, leaveBy: 'falador' },
            react: (action, state) => {
                if (action.type !== 'togglePrayer') return undefined;
                return ++clicks >= takes ? praying(action, state) : undefined;
            },
            timeline: tab(
                inside
                    .skill('Magic', 60)
                    .inv('Law rune', 1)
                    .inv('Water rune', 1)
                    .inv('Air rune', 3)
                    .series(60, (w, i) => (i >= 50 ? taken(w) : w)),
            ),
        });
    };
    const off = await run(Infinity);
    expect(off.result).toMatchObject({ status: 'failed', code: 'no-prayer' });
    expect(off.sends.slice(0, 2)).toEqual([ON, ON]);
    expect(off.sends.slice(2).join()).toMatch(/falador/i);
    expect(off.commands.findIndex(c => c.type === 'send' && /falador/i.test(c.action.reason))).toBeGreaterThan(0);
    // one dropped click is no reason to leave
    const late = await run(2);
    expect(late.result.code).not.toBe('no-prayer');
});

describe('pickup: leaveBy', () => {
    const CAST = 'cast Falador Teleport';
    const FALADOR = { x: 2965, z: 3378 };
    /** `praying`, plus a teleport that spends the law rune and lands in Falador. */
    const teleporting: TimelineOptions['react'] = (action, state) => {
        if (action.type !== 'clickComponent') return praying(action, state);
        return s => ({ ...world(s).player({ at: FALADOR }).build(), inventory: [] });
    };
    const LEAVE = { ...PROTECT, ignoreAttackers: true, leaveAtOnce: true, leaveBy: 'falador' };
    const runed = inside.inv('Law rune', 1);
    const waiting = runed.ground('Knife', KNIFE.x, KNIFE.z);

    const left = (r: Awaited<ReturnType<typeof simulate>>) => {
        const s = r.driver.state();
        expect(r.sends).toContain(CAST);
        expect(r.sends.indexOf(CAST)).toBeLessThan(r.sends.lastIndexOf('Protect from Magic off'));
        expect([s.player?.worldX, s.player?.worldZ]).toEqual([FALADOR.x, FALADOR.z]);
        expect(s.prayers.activePrayers[MAGIC]).toBeFalse();
    };

    test('a stop inside the room teleports out, then switches the prayer off', async () => {
        const r = await simulate(pickup, {
            params: LEAVE,
            react: teleporting,
            // Nothing on the ground: the run waits for a respawn until the stop.
            timeline: tab(runed.series(3)),
            stops: [{ kind: 'ticks', ticks: 8 }],
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).not.toContain('holding every');
        left(r);
        expect(r.result.warnings).toBeUndefined();
    });

    test('a normal completion teleports out', async () => {
        const r = await simulate(pickup, {
            params: LEAVE,
            react: teleporting,
            timeline: tab(waiting.series(10, (w, i) => (i >= 4 ? taken(runed.tick(i)) : w))),
        });
        expect(r.result.reason).toBe('finish: holding every requested item');
        left(r);
    });

    for (const protect of ['Protect from Magic', undefined]) {
        test(`the recorded leave ${protect ? 'switches the prayer off at once, then ' : 'without protect '}waits out the last hit`, async () => {
            let offTick: number | undefined;
            const r = await simulate(pickup, {
                params: {
                    area: { x: 2906, z: 9803, radius: 9 },
                    items: [{ item: 'Blue dragon scale', count: 19 }],
                    ignoreAttackers: true,
                    leaveAtOnce: true,
                    leaveBy: 'falador',
                    protect,
                },
                // The recording already holds what the cast and the prayer click did.
                react: (action, state) => {
                    if (action.reason === 'Protect from Magic off') offTick ??= state.tick;
                    return undefined;
                },
                timeline: recorded(),
            });
            expect(r.result.reason).toBe('finish: holding every requested item');
            expect(r.sends).toContain(CAST);
            if (protect) expect(offTick).toBeLessThanOrEqual(3012);
            else expect(offTick).toBeUndefined();
            // The engine refuses the next phase's start on this.
            expect(isAttacked(r.driver.state())).toBeFalse();
        });
    }

    test('a failed cast is warned of in the result and leaves the prayer on', async () => {
        const r = await simulate(pickup, {
            params: LEAVE,
            react: praying,
            timeline: tab(waiting.series(10, (w, i) => (i >= 4 ? taken(runed.tick(i)) : w))),
        });
        expect(r.sends).toContain(CAST);
        expect(r.result.status).toBe('done');
        expect(r.result.warnings).toEqual([
            expect.stringMatching(
                /^left in the area: could not leave by Falador Teleport \(.+\); Protect from Magic still on$/,
            ),
        ]);
        expect(r.driver.state().prayers.activePrayers[MAGIC]).toBeTrue();
    });

    test('casts nothing when the run ends away from the area', async () => {
        const r = await simulate(pickup, {
            params: { ...LEAVE, maxWaitTicks: 5 },
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'blocked' })),
            timeline: tab(
                world()
                    .player({ at: { x: 3224, z: 3260 } })
                    .series(3),
            ),
            stops: [{ kind: 'ticks', ticks: 3 }],
        });
        expect(r.sends).not.toContain(CAST);
    });
});

/** Runes for `laws` casts, and those of Falador Teleport. */
const casting = (laws: number) => inside.inv('Law rune', laws).inv('Air rune', 100).inv('Water rune', 5);
/** The server takes a Law rune for each cast, and `got` of them (by number, from 1) bring the knife too. */
const server = (laws: number, got: (cast: number) => boolean = () => false) => {
    let casts = 0;
    let knives = 0;
    const react: TimelineOptions['react'] = (action: BotAction) => {
        if (action.type !== 'spellOnGroundItem') return undefined;
        const now = ++casts;
        if (got(now)) knives++;
        const have = knives;
        return s => {
            const w = world(s).inv('Law rune', laws - now);
            return (have ? w.inv('Knife', have) : w).build();
        };
    };
    return { react, casts: () => casts };
};
/** A knife lies there 3 ticks out of 20, then somebody has it. */
const raced = (w: World, n = 1400) => w.series(n, (f, i) => (i % 20 < 3 ? f.ground('Knife', KNIFE.x, KNIFE.z) : f));

describe('pickup: telegrab with other players about', () => {
    const many = { area: AREA, items: [{ item: 'Knife', count: 9 }], telegrab: true };

    test('ends `outraced` once it lost LOST_CASTS_LIMIT more runes than it got items', async () => {
        const all = server(20);
        const r = await simulate(pickup, { params: many, timeline: raced(casting(20)), react: all.react });
        expect(r.result.code).toBe('outraced');
        expect(all.casts()).toBe(LOST_CASTS_LIMIT);

        const half = server(20, n => n % 2 === 0);
        const shared = await simulate(pickup, { params: many, timeline: raced(casting(20)), react: half.react });
        expect(shared.result.reason).toBe('finish: holding every requested item');
    });

    test('never casts the runes `leaveBy` needs', async () => {
        const some = server(3, () => true);
        const r = await simulate(pickup, {
            params: { ...many, leaveBy: 'falador' },
            timeline: raced(casting(3), 200),
            react: some.react,
        });
        expect([r.result.status, r.result.code, some.casts()]).toEqual(['done', 'runes-kept', 2]);

        const none = server(1);
        const last = await simulate(pickup, {
            params: { ...many, leaveBy: 'falador' },
            timeline: raced(casting(1), 200),
            react: none.react,
        });
        expect([last.result.status, last.result.code, none.casts()]).toEqual(['failed', 'runes-kept', 0]);

        // Without the Water rune there is no way out to keep them for.
        const stranded = server(1, () => true);
        await simulate(pickup, {
            params: { ...PARAMS, telegrab: true, leaveBy: 'falador' },
            timeline: raced(inside.inv('Law rune', 1).inv('Air rune', 100), 60),
            react: stranded.react,
        });
        expect(stranded.casts()).toBe(1);
    });

    test('leaves the item to a player beside it for a moment, and casts if he does not want it', async () => {
        const beside = (w: World) => w.otherPlayer('Rival', 2, { x: KNIFE.x + 1, z: KNIFE.z });
        const taking = server(20);
        const r = await simulate(pickup, {
            params: many,
            timeline: raced(beside(casting(20))),
            react: taking.react,
            stops: [{ kind: 'ticks', ticks: 300 }],
        });
        expect([r.result.reason, taking.casts()]).toEqual(['reached 300 ticks', 0]);

        const idle = server(20, () => true);
        const got = await simulate(pickup, {
            params: { ...PARAMS, telegrab: true },
            timeline: beside(casting(20)).ground('Knife', KNIFE.x, KNIFE.z).series(30),
            react: idle.react,
        });
        expect([got.result.status, idle.casts()]).toEqual(['done', 1]);
        expect(got.driver.state().tick).toBeGreaterThan(RIVAL_TICKS);
    });
});
