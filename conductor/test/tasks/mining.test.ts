import { DROPS_PER_TICK } from '../../actions/drop';
import { describe, expect, test } from 'bun:test';
import mining from '../../tasks/mining';
import { heatingIron } from '../../tasks/spell-items';
import { TimelineDriver } from '../../core/drivers/timeline';
import { fakePaths } from '../paths';
import { walking } from '../react';
import { simulate, logged } from '../simulate';
import { attackedFrom, LUMBRIDGE, type World, world } from '../world';
import { xpStop, refusalReason } from '../stops';

const ROCK = { x: 3224, z: 3220 };
const COPPER = 2090;
const TIN = 2094;
/** A mined-out rock: plainrock (another loc id) keeps its Mine option. */
const DEPLETED = 450;
const base = world().skill('Mining', 1, 0).inv('Bronze pickaxe', 1);
const rocks = (w: World, id: number, x = ROCK.x, z = ROCK.z) =>
    w.loc('Rocks', x, z, { id, options: ['Mine', 'Prospect'] });
const quarry = rocks(base, COPPER);
const mined = rocks(base, DEPLETED);
/** There for 4 ticks, then somebody else has it for 2, over and over. */
const contested = (w: World, i: number) => (i % 6 < 4 ? w : mined.tick(i));
const PARAMS = { rock: 'copper' };
/** `n` copper ore mined since the start: the ore, and 25 xp each. */
const ore = (w: World, n: number) => w.inv('Copper ore', n).skill('Mining', 1, 25 * n);
const xp = xpStop('Mining');
const MINE = 'Mine Rocks';

/** The sends of one full batch of `name` ore drops. */
const dropBatch = (name: string) => Array(DROPS_PER_TICK).fill(`drop ${name} ore`);

describe('mining: rune essence', () => {
    test('mines the essence rock (id 2491) in the essence mine until the inventory is full', async () => {
        const essence = base.loc('Rune Essence', ROCK.x, ROCK.z, { id: 2491, options: ['Mine', 'Prospect'] });
        const r = await simulate(mining, {
            params: { rock: 'essence', onFull: 'stop' },
            timeline: essence.series(12, (w, i) =>
                i >= 6 ? w.inv('Rune essence', 27) : i >= 3 ? w.inv('Rune essence', 1) : w,
            ),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('stop-full: inventory full: 27 ores');
        expect(r.sends[0]).toBe('Mine Rune Essence');
    });
});

describe('mining: essence without an area', () => {
    const FAR = { x: 2900, z: 4830 };
    const rock = { x: 2925, z: 4848 };
    const mine = world().skill('Mining', 1, 0).inv('Bronze pickaxe', 1).player({ at: FAR });

    test('with no rock in view it walks to the nearest known essence rock', async () => {
        const r = await simulate(mining, {
            params: { rock: 'essence', onFull: 'stop' },
            timeline: mine.series(4),
            react: walking(),
        });
        expect(r.sends[0]).toMatch(/^walk/i);
        expect(r.steps[0]).toBe('mine');
    });

    test('rock essence with onFull drop is refused', async () => {
        const r = await simulate(mining, { params: { rock: 'essence' }, timeline: mine.series(3) });
        expect(r.result.reason).toBe('preflight: rune essence must be mined with onFull "stop" ("drop" would drop it)');
    });

    test('with the rock in view it mines at once', async () => {
        const r = await simulate(mining, {
            params: { rock: 'essence', onFull: 'stop' },
            timeline: mine
                .player({ at: { x: rock.x - 2, z: rock.z } })
                .loc('Rune Essence', rock.x, rock.z, { id: 2491, options: ['Mine'] })
                .series(3),
        });
        expect(r.sends[0]).toBe('Mine Rune Essence');
    });
});

describe('mining: mining', () => {
    test('mines the nearest rock of the listed type, and again after each ore', async () => {
        const nearer = rocks(rocks(base, TIN, ROCK.x - 1, ROCK.z), COPPER, ROCK.x + 3, ROCK.z);
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: nearer.series(20, (w, i) => ore(w, i >= 8 ? 2 : i >= 4 ? 1 : 0)),
            stops: xp(50),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('reached +50 Mining xp');
        expect(r.sends).toEqual([MINE, 'drop Copper ore', MINE]);
        // The tin rock is nearer but not listed.
        const targets = r.driver.commands.flatMap(c => (c.type === 'send' && 'x' in c.action ? [c.action.x] : []));
        expect(targets).toEqual([ROCK.x + 3, ROCK.x + 3]);
        expect(r.result.inventoryDelta).toEqual({ 'Copper ore': 1 });
        expect(logged(r)).toEqual([]);
    });

    test('a list of rock types mines any of them', async () => {
        const r = await simulate(mining, {
            params: { rock: ['copper', 'tin'] },
            timeline: rocks(base, TIN).series(20, (w, i) => (i >= 4 ? w.inv('Tin ore', 1).skill('Mining', 1, 25) : w)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([MINE]);
    });

    test('a rock mined out by another player is logged; the bot waits for the respawn', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(20, (w, i) => ore(i >= 3 && i < 10 ? mined.tick(i) : w, i >= 14 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(logged(r)).toEqual([
            'mine failed: rock at (3224,3220) was mined out by someone else',
            'no copper rock available, waiting for a respawn',
        ]);
        expect(r.sends).toEqual([MINE, MINE]);
    });

    test('rocks lost to others are no failure: 12 in a row, then an ore', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(100, (w, i) => ore(i >= 74 ? w : contested(w, i), i >= 78 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(logged(r).filter(l => l.includes('someone else')).length).toBeGreaterThan(8);
    });

    test('the only rock, lost to a player on the same tile, is left to him for a while and then tried again', async () => {
        const shared = quarry.otherPlayer('Rival', 2, LUMBRIDGE);
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: shared.series(40, (w, i) => (i >= 4 && i < 6 ? mined.tick(i) : ore(w, i >= 25 ? 1 : 0))),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([MINE, MINE]);
    });

    test('with every rock lost for 500 ticks the run fails, saying so', async () => {
        const r = await simulate(mining, { params: PARAMS, timeline: quarry.series(700, contested) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toMatch(
            /^mine: \d+ in a row went to others or were gone, over 5\d\d ticks \(last: rock at \(3224,3220\)/,
        );
        expect(r.driver.state().tick).toBeGreaterThanOrEqual(500);
        expect(r.driver.state().tick).toBeLessThan(520);
    });

    test('eight timed-out attempts in a row fail the run with the last reason, before the watchdog', async () => {
        const r = await simulate(mining, { params: PARAMS, timeline: quarry.series(1) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('mine: 8 attempts in a row failed (last: timed out waiting for ore from rock)');
        expect(r.sends).toHaveLength(8);
        expect(r.driver.state().tick).toBe(8 * 75);
    });

    test('eight refused sends in a row fail the run with the last reason', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(1),
            respond: () => ({ success: false, message: 'not connected' }),
        });
        expect(r.result.reason).toBe('mine: 8 attempts in a row failed (last: not connected)');
        expect(r.sends).toHaveLength(8);
    });

    test('a success in between resets the count', async () => {
        // Sends 1-7 and 9-15 are refused, 8 and 16 go through: 14 failures, never 8 in a row.
        let sent = 0;
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(10, (w, i) => ore(w, i >= 4 ? 2 : i >= 2 ? 1 : 0)),
            respond: () => {
                sent++;
                return sent % 8 === 0 ? undefined : { success: false, message: 'not connected' };
            },
            stops: xp(50),
        });
        expect(r.result.reason).toBe('reached +50 Mining xp');
        expect(sent).toBe(16);
    });

    test('low HP mid-mine aborts the mine and eats, then mining resumes', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry
                .inv('Shrimps', 1)
                .series(20, (w, i) => ore(w.player({ hp: i === 3 ? 4 : 10 }), i >= 8 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([MINE, 'Eat Shrimps', MINE]);
        expect(r.result.stepRuns).toEqual({ mine: 2, 'interrupt:low-hp': 1 });
    });

    test('a level-up dialog mid-mine is cleared and the ore still counts', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(20, (w, i) => {
                if (i >= 6) return ore(w, 1);
                return i === 3 ? w.dialog({ options: ['Click here to continue'] }) : w;
            }),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([MINE, 'continue dialog']);
        expect(logged(r)).toEqual([]);
    });
});

/** `n` ore in the inventory with `total` ores' worth of xp. */
const held = (n: number, total: number) => quarry.inv('Copper ore', n).skill('Mining', 1, 25 * total);

describe('mining: drop as you go', () => {
    test('the ore just mined is dropped before the next click, and the next ore still counts', async () => {
        // First ore at tick 4; the drop lands at tick 6; the second ore at tick 12.
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(30, (w, i) =>
                i >= 12 ? held(1, 2) : i >= 6 ? held(0, 1) : i >= 4 ? held(1, 1) : w,
            ),
            stops: xp(50),
        });
        expect(r.sends).toEqual([MINE, 'drop Copper ore', MINE]);
        expect(r.result.reason).toBe('reached +50 Mining xp');
        expect(r.result.stepRuns.mine).toBe(2);
    });

    test('onFull stop keeps the ore: nothing is dropped', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, onFull: 'stop' },
            timeline: quarry.series(20, (w, i) => (i >= 4 ? held(1, 1) : w)),
            stops: xp(25),
        });
        expect(r.sends).toEqual([MINE]);
    });

    test('with no rock to mine the held ore is still dropped while waiting for a respawn', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: mined.series(10, (w, i) => (i >= 6 ? quarry.tick(i) : w.inv('Copper ore', 1))),
            stops: xp(25),
        });
        expect(r.sends[0]).toBe('drop Copper ore');
    });
});

describe('mining: a full inventory', () => {
    const full = quarry.inv('Copper ore', 27);

    test('onFull drop drops the ore and keeps mining', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, onFull: 'drop' },
            timeline: [full.build(), ...quarry.series(20, (w, i) => ore(w, i >= 5 ? 1 : 0)).slice(1)],
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([...Array(DROPS_PER_TICK).fill('drop Copper ore'), MINE]);
        expect(r.steps).toEqual(['drop-ores', 'mine']);
        expect(r.result.inventoryDelta).toEqual({ 'Copper ore': -26 });
    });

    test('onFull drop drops every listed ore, one item type at a time', async () => {
        const both = quarry.inv('Copper ore', 14).inv('Tin ore', 13);
        const r = await simulate(mining, {
            params: { rock: ['copper', 'tin'] },
            // The copper is gone the tick after its drop, the tin the tick after its own.
            timeline: quarry.series(20, (w, i) => {
                if (i === 0) return both;
                return i === 1 ? w.inv('Tin ore', 13) : ore(w, i >= 6 ? 1 : 0);
            }),
            stops: xp(25),
        });
        expect(r.sends).toEqual([...dropBatch('Copper'), ...dropBatch('Tin'), MINE]);
    });

    test('onFull drop fails when the inventory is full of other items', async () => {
        const junk = quarry.inv('Logs', 27);
        const r = await simulate(mining, { params: PARAMS, timeline: junk.series(2) });
        // Every slot is named: only a stacked slot reads "xN".
        expect(r.result.reason).toBe(
            `drop-ores: inventory full of non-ore items: ${['Bronze pickaxe', ...Array<string>(27).fill('Logs')].join(', ')}`,
        );
        expect(r.sends).toEqual([]);
    });

    test('onFull drop reports the drop errors when the drop leaves the ore in place', async () => {
        const r = await simulate(mining, { params: PARAMS, timeline: full.series(5), react: () => undefined });
        expect(r.result.reason).toBe(
            'drop-ores: inventory full of non-ore items: Bronze pickaxe; drop errors: Drop of Copper ore (slot 1) was not observed',
        );
    });

    test('onFull stop ends the run done, holding the ore', async () => {
        const r = await simulate(mining, { params: { ...PARAMS, onFull: 'stop' }, timeline: full.series(1) });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('stop-full: inventory full: 27 ores');
        expect(r.sends).toEqual([]);
    });

    test('a full inventory without the ore fails', async () => {
        const r = await simulate(mining, {
            params: { rock: ['copper', 'tin'], onFull: 'stop' },
            timeline: quarry.inv('Logs', 27).series(1),
        });
        expect(r.result.reason).toBe('stop-full: inventory full with no Copper ore/Tin ore');
    });
});

describe('mining: count and makeRoom', () => {
    test('count ends the run after that many ores mined in it, whatever was held', async () => {
        const start = quarry.inv('Copper ore', 5);
        const r = await simulate(mining, {
            params: { ...PARAMS, onFull: 'stop', count: 1 },
            timeline: start.series(20, (w, i) => (i >= 4 ? w.inv('Copper ore', 6).skill('Mining', 1, 25) : w)),
        });
        expect(r.result.reason).toBe('stop-count: mined 1 ores');
        expect(r.sends).toEqual([MINE]);
    });

    test('a full pack drops what makeRoom names with the next click, and stops full once it is all ore', async () => {
        const packed = quarry.inv('Copper ore', 26).inv('Coins', 1680, { id: 995 });
        const r = await simulate(mining, {
            params: { ...PARAMS, onFull: 'stop', makeRoom: ['^coins$'] },
            timeline: packed.series(20, (w, i) =>
                i >= 5 ? quarry.inv('Copper ore', 27).skill('Mining', 1, 25) : i >= 1 ? w.inv('Coins', 0) : w,
            ),
        });
        expect(r.sends).toEqual(['drop Coins for room', MINE]);
        expect(r.result.reason).toBe('stop-full: inventory full: 27 ores');
    });
});

/** One ore short of a full load, the coins in the last slot. */
const packed = (w: World) => w.inv('Copper ore', 26).inv('Coins', 1680, { id: 995 });
const bars = (n: number) => quarry.inv('Iron bar', n);

describe('mining: a gem and a mined-out rock on the last ore', () => {
    const GEM = '^uncut ';
    const params = { ...PARAMS, onFull: 'stop', count: 1, makeRoom: ['^coins$', GEM] };

    test('a gem in the slot just made is dropped with the next click, with no wait and no failed try', async () => {
        const ores = quarry.inv('Copper ore', 26);
        const r = await simulate(mining, {
            params,
            timeline: ores.inv('Coins', 1680, { id: 995 }).series(30, (w, i) => {
                if (i >= 8) return quarry.inv('Copper ore', 27).skill('Mining', 1, 25).tick(i);
                if (i >= 5) return ores.tick(i);
                if (i >= 3) return ores.inv('Uncut emerald', 1, { id: 1621 }).tick(i);
                return i >= 1 ? ores.tick(i) : w;
            }),
        });
        expect(r.sends).toEqual(['drop Coins for room', MINE, 'drop Uncut emerald for room', MINE]);
        expect(r.result.reason).toBe('stop-count: mined 1 ores');
        expect(logged(r).join(' ')).not.toContain('mine failed');
        expect(r.result.status).toBe('done');
    });

    test('a gem in the last slot of a pack whose ore was all made bars of ends the run done', async () => {
        // 1 ore gained and heated, 25 bars held before, then the gem
        const r = await simulate(mining, {
            params: { ...PARAMS, onFull: 'stop' },
            timeline: bars(25).series(30, (w, i) => {
                if (i >= 9) return bars(26).skill('Mining', 1, 25).inv('Uncut emerald', 1, { id: 1621 }).tick(i);
                if (i >= 5) return bars(26).skill('Mining', 1, 25).tick(i);
                return i >= 3 ? w.inv('Copper ore', 1).skill('Mining', 1, 25) : w;
            }),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('stop-full: inventory full: 1 ores');
    });

    test('with every rock mined out nothing is dropped until one is back', async () => {
        const empty = packed(rocks(base, 450)).series(20, (w, i) => (i >= 9 ? packed(quarry).tick(i) : w));
        const sentAt: number[] = [];
        const driver: TimelineDriver = new TimelineDriver(empty, {
            respond: () => {
                sentAt.push(driver.state().tick);
                return undefined;
            },
        });
        const r = await simulate(mining, { params, driver });
        expect(r.sends.slice(0, 2)).toEqual(['drop Coins for room', MINE]);
        expect(sentAt[0]).toBe(9);
    });
});

describe('mining: casts carried between the rocks', () => {
    const IRON = 2092;
    /** An iron ore to heat, with the level, the runes and a pack with room. */
    const heating = base.skill('Mining', 60, 0).skill('Magic', 60, 0).inv('Iron ore', 1, { id: 440 });
    const fuelled = heating.inv('Nature rune', 50, { id: 561 });
    const params = { rock: 'iron', onFull: 'stop', count: 1 };
    const run = async (w: World) => {
        const sentAt: number[] = [];
        // running to the rock: 2 tiles a tick from the click on it
        const driver: TimelineDriver = new TimelineDriver(w.series(1), {
            react: a => {
                if (a.type !== 'interactLoc') return undefined;
                const from = driver.state().tick;
                const at = driver.state().player!.worldX;
                return s =>
                    world(s)
                        .player({ at: { x: Math.min(a.x - 1, at + 2 * (s.tick - from)), z: ROCK.z } })
                        .build();
            },
            respond: () => {
                sentAt.push(driver.state().tick);
                return undefined;
            },
        });
        return { ...(await simulate(mining, { params, driver, carry: heatingIron() })), sentAt };
    };
    const HEAT = 'superheat 440';

    test('with the next rock far enough it clicks the rock, casts on the run, then clicks the rock again', async () => {
        const r = await run(rocks(fuelled, IRON, ROCK.x + 5));
        expect(r.steps[0]).toBe('cast-on-the-way');
        expect(r.sends.slice(0, 3)).toEqual([MINE, expect.stringContaining(HEAT), MINE]);
        const [, cast, again] = r.sentAt;
        expect(again! - cast!).toBe(3);
    });
    test('the click after the cast began no swing: it clicks again within 5 ticks of standing there', async () => {
        const r = await run(rocks(fuelled, IRON, ROCK.x + 5));
        const [, , again, third] = r.sentAt;
        expect(r.sends[3]).toBe(MINE);
        expect(third! - again!).toBeLessThanOrEqual(7);
    });
    test("with a map square's edge on the run it does not cast", async () => {
        // x 3264 is the next square
        const w = rocks(fuelled.player({ at: { x: 3260, z: 3220 } }), IRON, 3266, 3220);
        expect((await run(w)).steps[0]).toBe('mine');
    });
    test('beside the rock it mines and does not cast', async () => {
        const r = await run(rocks(fuelled, IRON, 3223, 3218));
        expect(r.steps[0]).toBe('mine');
        expect(r.sends[0]).toBe(MINE);
    });
    test('with every rock mined out it casts standing', async () => {
        const r = await run(rocks(fuelled, DEPLETED));
        expect(r.steps[0]).toBe('cast-on-the-way');
        expect(r.sends[0]).toContain(HEAT);
    });
    test('with no Nature rune it only mines', async () => {
        const r = await run(rocks(heating, IRON, ROCK.x + 5));
        expect(r.steps[0]).toBe('mine');
    });
});

describe('mining: no rock', () => {
    test('with an area, fails "area depleted" once the give-up budget is spent; rocks outside do not count', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, area: { x: 3222, z: 3218, radius: 5 } },
            timeline: rocks(mined, COPPER, 3240, 3218).series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('mine: area depleted: no reachable copper rock in radius 5 for 120s');
        expect(r.driver.state().tick).toBe(300);
        expect(r.sends).toEqual([]);
    });

    test('without an area the reason says nearby, and names every listed rock', async () => {
        const r = await simulate(mining, { params: { rock: ['copper', 'tin'] }, timeline: mined.series(1) });
        expect(r.result.reason).toBe('mine: no reachable copper/tin rock nearby for 120s');
    });

    test('the budget follows the slowest listed rock', async () => {
        const r = await simulate(mining, {
            params: { rock: ['copper', 'mithril'] },
            timeline: mined.skill('Mining', 55, 0).series(1),
        });
        expect(r.result.reason).toBe('mine: no reachable copper/mithril rock nearby for 190s');
        expect(r.driver.state().tick).toBe(475);
    });

    test('the slowest rock (adamantite) gives up with the area-depleted reason, not a step overrun', async () => {
        const r = await simulate(mining, {
            params: { rock: 'adamantite', area: { x: 3222, z: 3218, radius: 5 } },
            timeline: mined.skill('Mining', 70, 0).series(1),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe('mine: area depleted: no reachable adamantite rock in radius 5 for 350s');
        expect(r.driver.state().tick).toBe(875);
    });

    test('rocks that cannot be reached or mined do not count', async () => {
        const stuck = mined.loc('Rocks', 3225, 3220, { id: COPPER, options: ['Mine'], reachable: false });
        const r = await simulate(mining, { params: PARAMS, timeline: stuck.series(1) });
        expect(r.result.reason).toBe('mine: no reachable copper rock nearby for 120s');
        expect(r.sends).toEqual([]);
    });
});

const refusal = refusalReason(mining, PARAMS);

describe('mining: preflight', () => {
    test('refuses runite', async () => {
        expect(await refusal(quarry, { rock: ['copper', 'runite'] })).toBe(
            "preflight: runite respawns too slowly for this task's progress watchdog",
        );
    });

    test('needs a usable pickaxe', async () => {
        expect(await refusal(quarry.inv('Bronze pickaxe', 0))).toBe('preflight: no pickaxe held');
        expect(await refusal(quarry.inv('Bronze pickaxe', 0).inv('Steel pickaxe', 1, { id: 1269 }))).toBe(
            'preflight: no pickaxe held: Steel pickaxe held needs mining 6, have 1',
        );
    });

    test('needs the level for every listed rock', async () => {
        expect(await refusal(quarry, { rock: ['copper', 'iron'] })).toBe('preflight: iron needs mining 15, bot has 1');
    });

    test('needs the Mining skill in state', async () => {
        expect(await refusal(world().inv('Bronze pickaxe', 1))).toBe('preflight: no Mining skill in state');
    });

    test('refuses an area reaching the Wilderness', async () => {
        expect(await refusal(quarry, { ...PARAMS, area: { x: 3100, z: 3530, radius: 5 } })).toBe(
            'preflight: area (3100,3530) radius 5 reaches the Wilderness',
        );
    });
});

describe('mining: return to area', () => {
    test('too far from the area walks back before mining', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, area: { x: 3300, z: 3300, radius: 4 } },
            timeline: quarry.series(3),
            pathfinder: fakePaths(() => ({ success: false, waypoints: [], error: 'no path' })),
        });
        expect(r.steps[0]).toBe('return-to-area');
        expect(r.sends).toEqual([]);
        expect(r.result.reason).toStartWith("return-to-area: can't walk to area (No path to (3300, 3300) from");
    });
});

describe('mining: under attack', () => {
    test('with auto-retaliate off, that will not turn on, fails as soon as the bot is attacked', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(10, (w, i) => attackedFrom(w.autoRetaliate(i < 3), i)),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toBe(
            'interrupt:under-attack: attacked by Goblin (level 2) with auto-retaliate off at (3222,3218): auto retaliate on did not take',
        );
        expect(r.sends).toEqual([MINE, ...Array<string>(4).fill('auto retaliate on')]);
    });

    test('auto-retaliate that never turns on does not stop the mining between the tries', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.series(60, (w, i) => ore(w.autoRetaliate(i < 2), Math.floor(i / 4))),
            stops: xp(25 * 12),
        });
        expect(r.result.status).toBe('done');
        // Each try takes 6 ticks, and 10 of work follow it.
        expect(r.sends.filter(s => s === MINE).length).toBeGreaterThanOrEqual(8);
        expect(r.sends.filter(s => s === 'auto retaliate on').length).toBeLessThanOrEqual(8);
    });

    test('with auto-retaliate on, stops mining until the fight is over', async () => {
        const r = await simulate(mining, {
            params: PARAMS,
            timeline: quarry.autoRetaliate(true).series(30, (w, i) => ore(attackedFrom(w, i, 10), i >= 15 ? 1 : 0)),
            stops: xp(25),
        });
        expect(r.result.reason).toBe('reached +25 Mining xp');
        expect(r.sends).toEqual([MINE, MINE]);
        // One run a tick, ticks 3 to 9.
        expect(r.result.stepRuns).toEqual({ mine: 2, 'interrupt:under-attack': 7 });
    });
});

describe('mining: seenOutsideArea diagnostic', () => {
    test('a minable rock in view outside the area while waiting warns, naming its tile', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, area: { x: 3222, z: 3218, radius: 5 } },
            timeline: rocks(mined, COPPER, 3240, 3218)
                .loc('Rocks', 3238, 3218, { id: COPPER, options: ['Mine'] })
                .series(1),
        });
        expect(r.result.diagnostics).toMatchObject({ idleTicks: 300, seenOutsideAreaTicks: 300 });
        expect(r.result.warnings?.[0]).toContain('seenOutsideArea');
        expect(r.result.warnings?.[0]).toContain('(3238,3218)');
    });

    test('only mined-out rocks outside: no warning', async () => {
        const r = await simulate(mining, {
            params: { ...PARAMS, area: { x: 3222, z: 3218, radius: 5 } },
            timeline: rocks(mined, DEPLETED, 3240, 3218).series(1),
        });
        expect(r.result.diagnostics).toEqual({ idleTicks: 300, seenOutsideAreaTicks: 0 });
        expect(r.result.warnings).toBeUndefined();
    });
});
