import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { CAST_CLICKS, TELEPORT_WAIT_TICKS } from '../../actions/teleport';
import { TimelineDriver } from '../../core/drivers/timeline';
import { COMBAT_FLAG_TICKS } from '../../lib/combat-flag';
import {
    EPILOGUE_GRACE_TICKS,
    EPILOGUE_TICKS,
    needsEpilogue,
    runEpilogue,
    epilogueSummary,
    SIGNAL_EPILOGUE_TICKS,
    withEpilogueResult,
} from '../../lib/epilogue';
import { escapeSpell } from '../../lib/epilogue/teleport-out';
import { fleeDestinations, FLEE_DISTANCE } from '../../lib/epilogue/ways-out';
import { MAX_FLEE_LEGS } from '../../lib/epilogue/keep-alive';
import { protectionAgainst, RANGED_REACH } from '../../lib/epilogue/styles';
import { safeSpotTracker, trackSafeSpot } from '../../lib/epilogue/safe-spot';
import { collisionPaths } from '../../actions/paths';
import { nearestBank } from '../../lib/banks';
import { isPoisoned, POISON_LASTS_TICKS } from '../../lib/poison';
import { countItems } from '../../lib/util';
import { prayerIndex } from '../../actions/prayer';
import { PLAYER_TARGET_OFFSET } from '../../lib/interrupts';
import { BLACK_DRAGONS, inBox, type Tile } from '../../lib/shunned';
import { fakePaths, noCrossings, straightPaths } from '../paths';
import { bankReact, walking } from '../react';
import { type BankContents, type World, world } from '../world';

const AT = { x: 3222, z: 3218 };
/** Fighting a goblin next to it, at `hp` of 40. */
const fighting = (hp: number) =>
    world().player({ hp, maxHp: 40, inCombat: true }).npcBeside('Goblin', { attacking: true });
const calm = (hp: number) => world().player({ hp, maxHp: 40, inCombat: false });

const at = (x: number, z: number) => world().player({ hp: 30, maxHp: 40, inCombat: true, at: { x, z } });

const spellBase = (hp: number) =>
    fighting(hp).skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);

const own = (hp: number) => {
    const w = world()
        .npcBeside('Goblin', { attacking: true, options: ['Attack'] })
        .player({ hp, maxHp: 40 });
    return w.fighting(w.build().nearbyNpcs[0]!.index);
};

/** A fight at 38/40 that follows, where every walk is blocked. */
const blocked = (retaliate: boolean) =>
    new TimelineDriver(
        fighting(38)
            .autoRetaliate(retaliate)
            .series(300, (w, i) => w.player({ hp: 38, lastDamageTick: i })),
        { react: walking(undefined, () => true) },
    );

/** The Lumbridge cast's end: the rune gone, the bot there. */
const landed = (w: World) =>
    w
        .skill('Magic', 31, 410)
        .inv('Law rune', 0)
        .player({ at: { x: 3221, z: 3218 }, inCombat: false });

/** Hit every tick at `hp` until it has teleported, every way blocked; the last hit is the one it cast under. A bite brings it to `fed`. */
const hitUntilAway = (start: World, hp: (i: number) => number, fed = 35) => {
    const walk = walking(undefined, () => true);
    return epilogueOf(
        start.series(400, (w, i) => w.player({ hp: hp(i), lastDamageTick: i })),
        {
            react: (a, s) => {
                const left = countItems(s, /^shrimps$/i) - 1;
                if (a.type === 'useInventoryItem')
                    return st => world(st).inv('Shrimps', left).player({ hp: fed }).build();
                if (a.type !== 'clickComponent') return walk(a, s);
                return st => landed(world(st)).player({ lastDamageTick: s.tick }).build();
            },
        },
    );
};

/** Under attack, every way blocked; the first `lost` casts do nothing. */
const castInEvent = async (start: World, lost = 1) => {
    let casts = 0;
    const walk = walking(undefined, () => true);
    const driver = new TimelineDriver(
        start.series(120, (w, i) => w.player({ lastDamageTick: i })),
        {
            react: (a, s) => {
                if (a.type === 'useInventoryItem') return st => world(st).inv('Shrimps', 0).player({ hp: 30 }).build();
                if (a.type !== 'clickComponent') return walk(a, s);
                return ++casts <= lost ? undefined : st => landed(world(st)).build();
            },
        },
    );
    const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
    return { epilogue, sends: driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : [])) };
};

/** Runs the epilogue on a timeline where sends move the bot (`walking`). */
async function run(
    timeline: BotWorldState[],
    opts: { safe?: { x: number; z: number; level: number } | null; onCast?: (w: World) => World } = {},
) {
    const walk = walking();
    const driver = new TimelineDriver(timeline, {
        react: (a, s) =>
            a.type === 'clickComponent' && opts.onCast ? st => opts.onCast!(world(st)).build() : walk(a, s),
    });
    const epilogue = await runEpilogue(driver, {
        safe: opts.safe ?? null,
        pathfinder: straightPaths(),
        walkWorld: noCrossings(),
    });
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    return { epilogue, sends, driver };
}

describe('needsEpilogue', () => {
    test('a done run follows too: the epilogue itself does nothing out of combat', () => {
        expect(needsEpilogue({ status: 'done', reason: 'reached 25 min' })).toBe(true);
    });
    test('failed, stuck and error runs do', () => {
        for (const status of ['failed', 'stuck', 'error'] as const)
            expect(needsEpilogue({ status, reason: 'no phase applies' })).toBe(true);
    });
    test('a vanished client gets none', () => {
        expect(needsEpilogue({ status: 'stuck', reason: 'client stopped publishing ticks for 30s' })).toBe(false);
        expect(needsEpilogue({ status: 'error', reason: 'the SDK disconnected' })).toBe(false);
    });
    test('a run that holds its dialog open gets none', () => {
        expect(needsEpilogue({ status: 'done', reason: 'dialog-open: dialog opened: a | b', holdsDialog: true })).toBe(
            false,
        );
    });
    test('a done run ending in a fight without a held dialog still gets one, and it acts', async () => {
        expect(needsEpilogue({ status: 'done', reason: 'reached 25 min' })).toBe(true);
        const { epilogue, sends } = await run(fighting(8).series(30, w => w));
        expect(epilogue).not.toBeNull();
        expect(sends.length).toBeGreaterThan(0);
    });
});

describe('epilogue: a done run', () => {
    test('ended mid-fight on its own target with HP fine: holds and finishes the fight, never walks', async () => {
        const { epilogue, sends } = await run(
            own(35).series(30, (w, i) => (i >= 20 ? w.player({ inCombat: false }) : w)),
        );
        expect(epilogue?.ended).toBe('safe');
        expect(epilogue?.actions).toEqual([]);
        expect(sends).toEqual([]);
    });
    test('ended out of combat: nothing done, no result', async () => {
        const { epilogue, sends } = await run(calm(40).series(3, w => w));
        expect(epilogue).toBeNull();
        expect(sends).toEqual([]);
    });
    test('a kill budget bounds it: still in the fight when the 20 s are up', async () => {
        const driver = new TimelineDriver(
            own(35).series(300, w => w),
            { react: walking() },
        );
        const e = await runEpilogue(driver, { budgetTicks: SIGNAL_EPILOGUE_TICKS });
        expect(e?.ended).toBe('timeout');
        expect(e?.ticks).toBeLessThanOrEqual(SIGNAL_EPILOGUE_TICKS + 2);
        expect(SIGNAL_EPILOGUE_TICKS).toBe(50);
    });
});

/** A troll throwing from 5 tiles, hp falling, no food. */
const thrown = () =>
    world()
        .npc('Thrower Troll', AT.x + 5, AT.z, { attacking: true, inCombat: true })
        .player({ hp: 55, maxHp: 85, inCombat: true })
        .series(40, (w, i) => w.player({ hp: 55, lastDamageTick: i }));

describe('epilogue: field bug, ranged attacker and a death before it', () => {
    test('a ranged attacker out of melee reach is fled from, not reported safe', async () => {
        const walk = walking();
        const driver = new TimelineDriver(thrown(), { react: walk });
        const e = await runEpilogue(driver, {});
        expect(e?.actions.some(a => a.startsWith('walked'))).toBe(true);
        // Hits landed to tick 39; it is safe only once none has for RECENT_HIT_TICKS.
        expect(e?.ticks).toBeGreaterThanOrEqual(40);
    });
    test('out of combat but still being hit is not safe until the hits stop', async () => {
        const e = await runEpilogue(
            new TimelineDriver(
                calm(30)
                    .player({ lastDamageTick: 0, inCombat: true })
                    .series(40, (w, i) =>
                        i < 3 ? w.player({ inCombat: true, lastDamageTick: i }) : w.player({ inCombat: false }),
                    ),
                { react: walking() },
            ),
            {},
        );
        expect(e?.ticks).toBeGreaterThanOrEqual(10);
        expect(e?.ended).toBe('safe');
    });
    test('a won fight with a recent hit and no foe in view only waits it out: no walk, no teleport', async () => {
        const { epilogue, sends } = await run(
            own(35)
                .skill('Magic', 31, 0)
                .inv('Air rune', 3)
                .inv('Earth rune', 1)
                .inv('Law rune', 1)
                .series(40, (w, i) =>
                    i < 3 ? w : world().player({ hp: 35, maxHp: 40, inCombat: false, lastDamageTick: 2 }),
                ),
            // A safe spot to run to would be taken if the epilogue still fled.
            { safe: { x: AT.x - 10, z: AT.z, level: 0 } },
        );
        expect(epilogue?.ended).toBe('safe');
        expect(epilogue?.actions).toEqual([]);
        expect(sends).toEqual([]);
        expect(epilogue?.ticks).toBeGreaterThanOrEqual(10);
    });
    test('an NPC facing a player far beyond ranged reach is not the foe', () => {
        const far = world()
            .npc('Goblin', AT.x + RANGED_REACH + 5, AT.z, { attacking: true, inCombat: true })
            .player({ hp: 30, maxHp: 40, inCombat: true, lastDamageTick: 0 })
            .build();
        expect(fleeDestinations(far, null)).toEqual([]);
        const near = world()
            .npc('Goblin', AT.x + 5, AT.z, { attacking: true, inCombat: true })
            .player({ hp: 30, maxHp: 40, inCombat: true, lastDamageTick: 0 })
            .build();
        expect(fleeDestinations(near, null).length).toBeGreaterThan(0);
    });
    test('the bot died during the run: the respawn state (full HP, combat flag stale) is left alone', async () => {
        const startTick = 0;
        const timeline = world()
            .player({ hp: 85, maxHp: 85, inCombat: true })
            .message('Oh dear, you are dead!')
            .series(5, w => w);
        const driver = new TimelineDriver(timeline, { react: walking() });
        const e = await runEpilogue(driver, { runStartTick: startTick });
        expect(e?.ended).toBe('died');
        expect(e?.actions).toEqual([]);
        expect(driver.commands.filter(c => c.type === 'send')).toEqual([]);
    });

    test('what shows as danger is left alone the tick after a death, not later', async () => {
        const respawned = world()
            .player({ hp: 85, maxHp: 85, inCombat: true, lastDamageTick: 0 })
            .message('Oh dear, you are dead!');
        const after = (tick: number) =>
            runEpilogue(
                new TimelineDriver(
                    respawned.tick(tick).series(60, w => w),
                    { react: walking() },
                ),
                {
                    runStartTick: 0,
                    leave: { exposed: () => 'an attacker' },
                },
            );
        expect(await after(1)).toMatchObject({ ended: 'died', actions: [] });
        expect((await after(2))?.ended).not.toBe('died');
    });
});

describe('epilogue: under attack at the end of a run', () => {
    test('low HP with food: eats, then walks away until out of the fight', async () => {
        // The goblin's reach is lost once the bot has walked off; HP is back up from the second tick (the eat).
        const { epilogue, sends } = await run(
            fighting(10)
                .inv('Shrimps', 3)
                .series(40, (w, i) => (i >= 1 ? w.player({ hp: 25 }) : w)),
        );
        expect(epilogue?.actions[0]).toStartWith('ate');
        expect(epilogue?.actions.some(a => a.startsWith('walked'))).toBe(true);
        expect(epilogue?.ended).toBe('safe');
        expect(epilogue?.hpBefore).toBe(10);
        expect(epilogue?.hpAfter).toBe(25);
        // Eat first, then away from the goblin (it stands east): west. Never an attack or a pickup.
        expect(sends[0]).toMatchObject({ type: 'useInventoryItem', reason: 'Eat Shrimps' });
        expect(sends.every(s => s.type === 'useInventoryItem' || s.type === 'walkTo')).toBe(true);
        const walk = sends.find(s => s.type === 'walkTo');
        expect((walk as { x: number }).x).toBeLessThan(AT.x);
    });

    test('not under attack: does nothing at all', async () => {
        const { epilogue, sends } = await run(calm(10).inv('Shrimps', 3).series(5));
        expect(epilogue).toBeNull();
        expect(sends).toEqual([]);
    });

    test('in combat with nothing hitting it (a stale flag) is not under attack', async () => {
        const { epilogue, sends } = await run(world().player({ hp: 10, maxHp: 40, inCombat: true }).series(5));
        expect(epilogue).toBeNull();
        expect(sends).toEqual([]);
    });

    test('healthy: walks away without eating', async () => {
        const { epilogue, sends } = await run(fighting(38).inv('Shrimps', 3).series(30));
        expect(epilogue?.actions).toEqual(['walked']);
        expect(epilogue?.ended).toBe('safe');
        expect(sends.some(s => s.type === 'useInventoryItem')).toBe(false);
    });

    test('low HP and no food: teleports at once when the runes are held', async () => {
        const base = fighting(10).skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        const { epilogue, sends } = await run(
            base.series(20, (w, i) =>
                i >= 5
                    ? calm(10)
                          .skill('Magic', 31, 410)
                          .player({ at: { x: 3221, z: 3218 } })
                    : w,
            ),
        );
        expect(sends[0]).toMatchObject({ type: 'clickComponent', reason: 'cast Lumbridge Teleport' });
        expect(epilogue?.actions).toEqual(['teleported lumbridge']);
        expect(epilogue?.ended).toBe('safe');
    });

    test('HP still falling after a walk leg: teleports', async () => {
        // A foe that follows keeps hitting: the hit tick stays recent, so the bot stays under attack away from it.
        const base = fighting(30).skill('Magic', 37, 0).inv('Air rune', 3).inv('Water rune', 1).inv('Law rune', 1);
        const tl = base.series(80, (w, i) => w.player({ hp: Math.max(25, 38 - i), lastDamageTick: i }));
        const { epilogue, sends } = await run(tl, {
            onCast: w =>
                w
                    .skill('Magic', 37, 700)
                    .inv('Law rune', 0)
                    .player({ at: { x: 2965, z: 3378 }, inCombat: false }),
        });
        const types = sends.map(s => s.type);
        expect(types[0]).toBe('walkTo');
        expect(types.indexOf('clickComponent')).toBeGreaterThan(types.indexOf('walkTo'));
        expect(epilogue?.actions.at(-1)).toBe('teleported falador');
        expect(epilogue?.ended).toBe('safe');
    });

    test('a foe that follows: walks a few legs, then stands and eats as HP falls', async () => {
        // The hit tick stays recent, so the bot is under attack wherever it walks.
        const tl = fighting(30)
            .inv('Shrimps', 4)
            .series(200, (w, i) => w.player({ hp: Math.max(5, 30 - Math.floor(i / 3)), lastDamageTick: i }));
        const { epilogue, sends } = await run(tl);
        const types = sends.map(s => s.type);
        expect(types.filter(x => x === 'walkTo').length).toBeGreaterThan(0);
        // At most MAX_FLEE_LEGS away from the foe; the walks after them make for the bank, far to the north.
        const flee = sends.filter(a => a.type === 'walkTo' && a.z <= AT.z + FLEE_DISTANCE);
        expect(flee.length).toBeLessThanOrEqual(MAX_FLEE_LEGS);
        const eatAt = types.indexOf('useInventoryItem');
        expect(eatAt).toBeGreaterThan(types.indexOf('walkTo'));
        expect(epilogue?.ended).toBe('timeout');
        expect(epilogue?.actions.some(a => a.startsWith('ate'))).toBe(true);
    });

    describe('a random event is due as it casts (the click does nothing, without a word)', () => {
        test('without food it clicks again the next tick, and is away', async () => {
            const { epilogue, sends } = await castInEvent(spellBase(10));
            expect(sends.slice(0, 2)).toEqual(['clickComponent', 'clickComponent']);
            expect(epilogue?.actions).toContain('teleported lumbridge');
        });

        test('with food it eats first when low, then casts, and is away', async () => {
            const { epilogue, sends } = await castInEvent(spellBase(10).inv('Shrimps', 1).autoRetaliate(false));
            expect(sends[0]).toBe('useInventoryItem');
            expect(sends.filter(t => t === 'clickComponent')).toHaveLength(2);
            expect(epilogue?.actions).toContain('teleported lumbridge');
        });
    });

    test('HP that falls under the eat line between two clicks is eaten back before the next', async () => {
        const tl = spellBase(30)
            .inv('Shrimps', 1)
            .autoRetaliate(false)
            .series(120, (w, i) => w.player({ hp: i < 4 ? 30 : 8, lastDamageTick: i }));
        const driver = new TimelineDriver(tl, { react: walking(undefined, () => true) });
        await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        const types = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        const eat = types.indexOf('useInventoryItem');
        expect(types.slice(0, eat).filter(t => t === 'clickComponent').length).toBeLessThan(CAST_CLICKS);
        expect(types.slice(eat)).toContain('clickComponent');
    });

    test('broken off to eat with the rune seen gone only later: no second cast', async () => {
        for (const lag of [2, 3]) {
            // From the cast on: under the eat line at once, the rune gone `lag` ticks late, no jump seen.
            const cast = (castAt: number) => (s: BotWorldState) =>
                world(s)
                    .player({ hp: 8 })
                    .inv('Law rune', s.tick >= castAt + lag ? 1 : 2)
                    .build();
            const start = spellBase(30).inv('Law rune', 2).inv('Shrimps', 1).autoRetaliate(false);
            const driver = new TimelineDriver(
                start.series(120, (w, i) => w.player({ lastDamageTick: i })),
                {
                    react: (a, s) =>
                        a.type === 'clickComponent' ? cast(s.tick) : walking(undefined, () => true)(a, s),
                },
            );
            await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
            const types = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
            expect(types.filter(t => t === 'clickComponent')).toHaveLength(1);
            expect(types.slice(types.indexOf('clickComponent'))).toContain('useInventoryItem');
        }
    });

    test('a teleport is cast once, however the fight goes', async () => {
        const base = fighting(10).skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        const { sends } = await run(base.series(300));
        // Its clicks, a tick apart, while no law rune goes.
        expect(sends.filter(s => s.type === 'clickComponent')).toHaveLength(CAST_CLICKS);
    });

    test('no way to leave: bounded by the time budget', async () => {
        const driver = new TimelineDriver(fighting(30).series(1), { react: walking(undefined, () => true) });
        const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(epilogue).not.toBeNull();
        expect(epilogue!.ticks).toBeLessThanOrEqual(EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS);
        expect(epilogue!.ended).toBe('timeout');
        expect(epilogue!.inCombat).toBe(true);
    });

    test('the cut-off holds even when a cast is too late to start', async () => {
        // No food and runes, but fewer ticks left than the cast needs: no cast.
        const base = fighting(10).skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        const driver = new TimelineDriver(
            base.series(1).map(s => ({ ...s, tick: 0 })),
            { react: walking(undefined, () => true) },
        );
        const r = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(r!.ticks).toBeLessThanOrEqual(EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS + TELEPORT_WAIT_TICKS);
    });

    test('a client that is gone gives no epilogue', async () => {
        const driver = new TimelineDriver(fighting(10).series(1));
        driver.state = () => {
            throw new Error('no world state from client');
        };
        expect(await runEpilogue(driver)).toBeNull();
    });
});

describe('fleeDestinations', () => {
    const s = fighting(30).build();

    test('directly away from the foe first', () => {
        const [first] = fleeDestinations(s, null);
        expect(first).toEqual({ x: AT.x - FLEE_DISTANCE, z: AT.z });
    });

    test('the remembered safe spot comes first when it lies away from the foe', () => {
        const safe = { x: AT.x - 20, z: AT.z + 3, level: 0 };
        expect(fleeDestinations(s, safe)[0]).toEqual({ x: safe.x, z: safe.z });
    });

    test('a safe spot past the foe, on another plane or too near is not run to', () => {
        for (const safe of [
            { x: AT.x + 20, z: AT.z, level: 0 },
            { x: AT.x - 20, z: AT.z, level: 1 },
            { x: AT.x - 2, z: AT.z, level: 0 },
        ])
            expect(fleeDestinations(s, safe)[0]).toEqual({ x: AT.x - FLEE_DISTANCE, z: AT.z });
    });

    test('a remembered safe spot beyond twice the flee distance is dropped', () => {
        const far = { x: AT.x - FLEE_DISTANCE * 2 - 1, z: AT.z, level: 0 };
        const near = { x: AT.x - FLEE_DISTANCE * 2, z: AT.z, level: 0 };
        expect(fleeDestinations(s, far)[0]).toEqual({ x: AT.x - FLEE_DISTANCE, z: AT.z });
        expect(fleeDestinations(s, near)[0]).toEqual({ x: near.x, z: near.z });
    });

    test('turned alternatives follow', () => {
        expect(fleeDestinations(s, null)).toHaveLength(5);
    });
});

describe('escapeSpell and safeSpotTracker', () => {
    test('needs the level and every rune', () => {
        const base = world().skill('Magic', 31, 0);
        expect(escapeSpell(base.inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1).build())).toBe('lumbridge');
        expect(escapeSpell(base.inv('Air rune', 3).inv('Law rune', 1).build())).toBeNull();
        expect(escapeSpell(world().skill('Magic', 10, 0).inv('Air rune', 9).inv('Law rune', 1).build())).toBeNull();
    });

    test('no teleport above Wilderness level 20', () => {
        const w = world()
            .skill('Magic', 31, 0)
            .inv('Air rune', 3)
            .inv('Earth rune', 1)
            .inv('Law rune', 1)
            .player({ at: { x: 3100, z: 3700 } });
        expect(escapeSpell(w.build())).toBeNull();
    });

    test('remembers the last tile out of combat only', () => {
        const t = safeSpotTracker();
        expect(t.spot()).toBeNull();
        t.observe(
            calm(30)
                .player({ at: { x: 3200, z: 3200 } })
                .build(),
        );
        t.observe(
            fighting(30)
                .player({ at: { x: 3210, z: 3210 } })
                .build(),
        );
        expect(t.spot()).toEqual({ x: 3200, z: 3200, level: 0 });
    });

    test('a combat flag held up only by an old hit is out of combat', () => {
        const t = safeSpotTracker();
        t.observe(
            calm(30)
                .tick(100)
                .player({ inCombat: true, lastDamageTick: 100 - COMBAT_FLAG_TICKS - 1, at: { x: 3200, z: 3200 } })
                .build(),
        );
        expect(t.spot()).toEqual({ x: 3200, z: 3200, level: 0 });
    });
});

/** The epilogue's result and walk sends on the blocked fight. */
const countWalks = async (retaliate: boolean) => {
    const driver = blocked(retaliate);
    const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
    const walks = driver.commands.filter(c => c.type === 'send' && c.action.type === 'walkTo').length;
    return { epilogue, walks };
};

const amongDragons = (d: { x: number; z: number }) => inBox(BLACK_DRAGONS, 0, d);

/** The client's own way to a click, on the real map. */
const clientWay = (click: Tile, here: Tile) =>
    collisionPaths.findPath({ ...here, level: 0 }, click, []).waypoints.slice(0, -1);

/** The tiles an escape from a Hellhound on `foe` runs over, on the real map with a client that runs each click its own way. */
const escape = async (from: Tile, foe: Tile): Promise<Tile[]> => {
    const on: Tile[] = [];
    const driver = new TimelineDriver(
        at(from.x, from.z)
            .npc('Hellhound', foe.x, foe.z, { attacking: true })
            .series(120, (w, i) => w.player({ hp: 30, lastDamageTick: i })),
        {
            react: walking(
                undefined,
                (_, next) => {
                    on.push(next);
                    return false;
                },
                clientWay,
            ),
        },
    );
    await runEpilogue(driver, { pathfinder: collisionPaths, walkWorld: noCrossings() });
    return on;
};

describe('fleeDestinations and shunned ground', () => {
    test('no escape from a Hellhound runs in among the black dragons beside its room', () => {
        // The hound stands east of the bot: straight away from it is their ground.
        const s = at(2854, 9834).npc('Hellhound', 2855, 9834, { attacking: true }).build();
        const out = fleeDestinations(s, { x: 2840, z: 9826, level: 0 });
        expect(amongDragons({ x: 2854 - FLEE_DISTANCE, z: 9834 })).toBe(true);
        expect(out.length).toBeGreaterThan(0);
        expect(out.some(amongDragons)).toBe(false);
    });

    test('a bot that is among them already runs from them whichever way leads off', () => {
        const s = at(2836, 9820).npc('Black dragon', 2836, 9821, { attacking: true }).build();
        const out = fleeDestinations(s, null);
        expect(out[0]).toEqual({ x: 2836, z: 9820 - FLEE_DISTANCE });
        expect(out).toHaveLength(5);
    });

    test('nor does one end among them where the route to a goal beyond them stops short', async () => {
        const [from, foe] = [
            { x: 2847, z: 9831 },
            { x: 2848, z: 9830 },
        ];
        // The first goal is off their ground, the end of the route to it is not.
        const goal = fleeDestinations(
            at(from.x, from.z).npc('Hellhound', foe.x, foe.z, { attacking: true }).build(),
            null,
        )[0]!;
        expect(amongDragons(goal)).toBe(false);
        expect(amongDragons(collisionPaths.findPath({ ...from, level: 0 }, goal, []).waypoints.at(-1)!)).toBe(true);
        const on = await escape(from, foe);
        expect(on.length).toBeGreaterThan(FLEE_DISTANCE / 2);
        expect(on.filter(amongDragons)).toEqual([]);
    });

    test('nor is a goal behind them run for, on whichever side: the next direction is', async () => {
        const [from, foe] = [
            { x: 2846, z: 9826 },
            { x: 2847, z: 9826 },
        ];
        const goal = fleeDestinations(
            at(from.x, from.z).npc('Hellhound', foe.x, foe.z, { attacking: true }).build(),
            null,
        )[0]!;
        expect(goal.z).toBeLessThan(BLACK_DRAGONS.minZ);
        const on = await escape(from, foe);
        expect(on.filter(amongDragons)).toEqual([]);
        expect(on.length).toBeGreaterThan(FLEE_DISTANCE / 2);
        expect(Math.min(...on.map(t => t.z))).toBeGreaterThanOrEqual(from.z);
    });
});

describe('fleeDestinations and the Wilderness', () => {
    test('outside it, never into it: a foe to the south at the border leaves only tame ways', () => {
        const s = at(3100, 3515).npc('Skeleton', 3100, 3514, { attacking: true }).build();
        const out = fleeDestinations(s, null);
        expect(out.length).toBeGreaterThan(0);
        expect(out.every(d => d.z < 3520)).toBe(true);
        // A safe spot inside it is dropped too.
        expect(fleeDestinations(s, { x: 3100, z: 3530, level: 0 }).every(d => d.z < 3520)).toBe(true);
    });

    test('inside it, only toward a lower level', () => {
        // Level 3 at z 3540; the foe stands north, so away is south (lower), and north-ward turns are dropped.
        const s = at(3100, 3540).npc('Skeleton', 3100, 3541, { attacking: true }).build();
        const out = fleeDestinations(s, null);
        expect(out[0]).toEqual({ x: 3100, z: 3540 - FLEE_DISTANCE });
        expect(out.every(d => d.z < 3540)).toBe(true);
    });
});

describe('epilogue: auto-retaliate off', () => {
    test('at the hold point it teleports at once, even at healthy HP', async () => {
        const tl = spellBase(38)
            .autoRetaliate(false)
            .series(60, (w, i) => w.player({ lastDamageTick: i }));
        const { epilogue, sends } = await run(tl, {
            onCast: w =>
                w
                    .skill('Magic', 31, 410)
                    .inv('Law rune', 0)
                    .player({ at: { x: 3221, z: 3218 }, inCombat: false }),
        });
        // Legs first; once the walk stalled (HP fell) or the legs ran out, the cast.
        expect(epilogue?.actions).toContain('retaliate off');
        expect(epilogue?.actions.some(a => a.startsWith('teleported'))).toBe(true);
        expect(sends.some(s => s.type === 'clickComponent')).toBe(true);
    });

    test('with no spell it keeps walking past the leg cap instead of holding', async () => {
        // Every way is blocked: retaliate on would hold once the directions are spent.
        const off = await countWalks(false);
        const on = await countWalks(true);
        expect(off.epilogue?.actions).toContain('retaliate off');
        expect(off.walks).toBeGreaterThan(on.walks);
        expect(on.epilogue?.actions).not.toContain('retaliate off');
    });

    test('retaliate on holds after the legs', async () => {
        const tl = fighting(38).series(200, (w, i) => w.player({ hp: 38, lastDamageTick: i }));
        const { epilogue, sends } = await run(tl);
        expect(sends.filter(s => s.type === 'walkTo').length).toBeLessThanOrEqual(MAX_FLEE_LEGS);
        expect(epilogue?.actions).not.toContain('retaliate off');
    });
});

describe("epilogue: the bot's own fight", () => {
    test('HP fine and the only foe is its own target: holds, never walks', async () => {
        const tl = own(35).series(40, (w, i) => w.player({ lastDamageTick: i }));
        const { epilogue, sends } = await run(tl);
        expect(sends.filter(s => s.type === 'walkTo')).toEqual([]);
        expect(epilogue?.ended).toBe('timeout');
    });

    test('below the eat line it eats on', async () => {
        const tl = own(10)
            .inv('Shrimps', 2)
            .series(40, (w, i) => w.player({ lastDamageTick: i }));
        const { sends } = await run(tl);
        expect(sends[0]).toMatchObject({ type: 'useInventoryItem', reason: 'Eat Shrimps' });
    });
});

describe('epilogue: a leg that does not shake the fight', () => {
    test('HP fell and the foe is still on it: one leg away from it, then for the nearest bank', async () => {
        const tl = fighting(38)
            .inv('Shrimps', 4)
            .series(100, (w, i) => w.player({ hp: Math.max(30, 38 - i), lastDamageTick: i }));
        const { sends } = await run(tl);
        const walks = sends.flatMap(s => (s.type === 'walkTo' ? [s] : []));
        // West, away from the goblin; after it, every walk is north, to Varrock's bank.
        expect(walks[0]!.x).toBeLessThan(AT.x);
        expect(walks.slice(1).every(w => w.z > AT.z + FLEE_DISTANCE)).toBe(true);
        expect(walks.length).toBeGreaterThan(1);
    });
});

describe('epilogue: teleport on losing', () => {
    test('a one-point drop after a leg is not losing', async () => {
        const base = fighting(38).skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        const tl = base.series(60, (w, i) => w.player({ hp: i >= 2 ? 37 : 38, lastDamageTick: i }));
        const { sends } = await run(tl);
        expect(sends.filter(s => s.type === 'clickComponent')).toEqual([]);
    });
});

describe('epilogue: death', () => {
    test('a death message during it is `died`, not `safe`', async () => {
        const tl = fighting(10)
            .inv('Shrimps', 1)
            .series(20, (w, i) =>
                i >= 4
                    ? calm(40)
                          .message('Oh dear, you are dead!')
                          .player({ at: { x: 3222, z: 3218 } })
                    : w.player({ lastDamageTick: i }),
            );
        const { epilogue } = await run(tl);
        expect(epilogue?.ended).toBe('died');
    });
});

describe('a cut-short epilogue keeps its record', () => {
    test('out of time keeps the actions so far and hpBefore', async () => {
        // The clock jumps past the budget while the bot holds after its walk legs.
        const tl = fighting(30)
            .series(60, (w, i) => w.player({ lastDamageTick: i }))
            .map((s, i) => ({ ...s, tick: i < 14 ? i : 2 * EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS + 20 }));
        const { epilogue } = await run(tl);
        expect(epilogue?.ended).toBe('out of time');
        expect(epilogue?.hpBefore).toBe(30);
        expect(epilogue?.actions.some(a => a.startsWith('walked'))).toBe(true);
    });
});

describe('a driver that throws mid-epilogue', () => {
    test('keeps hpBefore and the actions, with the error as cutShort and null hp when state is unreadable', async () => {
        const driver = new TimelineDriver(fighting(30).series(1), { react: walking(undefined, () => true) });
        const real = driver.state.bind(driver);
        let calls = 0;
        driver.state = () => {
            if (++calls > 12) throw new Error('SDK disconnected mid-run');
            return real();
        };
        const r = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(r).not.toBeNull();
        expect(r!.ended).toBe('cut short');
        expect(r!.cutShort).toContain('SDK disconnected');
        expect(r!.hpBefore).toBe(30);
        expect(r!.hpAfter).toBeNull();
        expect(r!.inCombat).toBeNull();
    });
});

describe('a cut epilogue', () => {
    test('a closed driver is logged as a cut, not a failure', async () => {
        const driver = new TimelineDriver(fighting(30).series(1), { react: walking(undefined, () => true) });
        const real = driver.state.bind(driver);
        let calls = 0;
        driver.state = () => {
            if (++calls === 13) throw new Error('driver closed');
            return real();
        };
        await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
        expect(logs).toContain('epilogue cut');
        expect(logs.some(m => m.startsWith('epilogue failed'))).toBe(false);
    });
});

describe('result helpers', () => {
    const e = {
        actions: ['ate'],
        ended: 'safe' as const,
        hpBefore: 10,
        hpAfter: 30,
        maxHp: 40,
        inCombat: false,
        ticks: 12,
    };
    const result = {
        status: 'failed' as const,
        reason: 'x',
        durationMs: 5,
        hp: { current: 10, max: 40 },
        inCombat: true,
        finalPos: { x: 1, z: 2, level: 0 },
    } as unknown as Parameters<typeof withEpilogueResult>[0];

    test('merges the epilogue and the bot as it now stands, keeping status and reason', () => {
        const s = calm(30)
            .player({ at: { x: 3200, z: 3201 } })
            .build();
        const r = withEpilogueResult(result, e, s);
        expect(r).toMatchObject({
            status: 'failed',
            reason: 'x',
            durationMs: 5,
            epilogue: e,
            finalPos: { x: 3200, z: 3201, level: 0 },
            hp: { current: 30, max: 40 },
            inCombat: false,
        });
    });

    test('without a state it only adds the epilogue', () => {
        expect(withEpilogueResult(result, e, null)).toEqual({ ...result, epilogue: e });
    });

    test('summary line carries the ended value and any cut-short text', () => {
        expect(epilogueSummary(e)).toBe('epilogue: ate (safe), hp 30/40, inCombat false');
        expect(epilogueSummary({ ...e, actions: [], ended: 'cut short', cutShort: 'aborted by x' })).toContain(
            'nothing done (cut short: aborted by x)',
        );
    });

    test('trackSafeSpot seeds from the current state and follows updates until stopped', () => {
        const listeners: ((s: BotWorldState) => void)[] = [];
        let unsubscribed = false;
        const t = trackSafeSpot({
            getState: () =>
                calm(30)
                    .player({ at: { x: 3200, z: 3200 } })
                    .build(),
            onStateUpdate: l => {
                listeners.push(l);
                return () => {
                    unsubscribed = true;
                };
            },
        });
        expect(t.spot()).toEqual({ x: 3200, z: 3200, level: 0 });
        listeners[0]!(
            fighting(30)
                .player({ at: { x: 3210, z: 3210 } })
                .build(),
        );
        expect(t.spot()).toEqual({ x: 3200, z: 3200, level: 0 });
        t.stop();
        expect(unsubscribed).toBe(true);
    });
});

describe('epilogue: a bank left open', () => {
    test('is closed before any eat or walk', async () => {
        const opened = fighting(10).bank([{ name: 'Coins', count: 5 }]);
        const driver = new TimelineDriver(
            opened.series(60, (w, i) => w.player({ hp: 10, lastDamageTick: i })),
            {
                react: (a, s) => (a.type === 'closeModal' ? st => world(st).bank(false).build() : walking()(a, s)),
            },
        );
        await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings(), budgetTicks: 20 });
        const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(sends[0]).toBe('closeModal');
        expect(sends.length).toBeGreaterThan(1);
    });
});

describe('a poisoned bot with no food', () => {
    const POISONED = 'You have been poisoned!';
    const falador = { x: 2946, z: 3368 };
    const booth = (w: World) => w.loc('Bank booth', falador.x, falador.z - 1, { options: ['Use-quickly'] });
    const poisoned = (hp: number) => calm(hp).message(POISONED);
    const bank: BankContents = [{ name: 'Shrimps', count: 9, id: 315 }];

    /** The Falador cast works; the bank's booth is in view. */
    const lands = (st: BotWorldState) =>
        booth(
            world(st)
                .inv('Law rune', 0)
                .player({ at: { x: 2965, z: 3378 } }),
        ).build();

    async function recover(start: World, contents: BankContents = bank) {
        const walk = walking((a, s) => bankReact(contents)(a, s));
        const driver = new TimelineDriver([start.build()], {
            // An eat also heals.
            react: (a, s) => {
                const effect = walk(a, s);
                if (!effect || !a.reason.startsWith('Eat ')) return effect;
                return st => world(effect(st)).player({ hp: 30 }).build();
            },
        });
        const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        const reasons = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        return { epilogue, reasons, state: driver.state() };
    }

    test('drinks a held antipoison and ends safe', async () => {
        const { epilogue, reasons } = await recover(
            poisoned(12).inv('Antipoison(1)', 1, { id: 179, options: [{ text: 'Drink', opIndex: 1 }] }),
        );
        expect(reasons).toContain('Drink Antipoison(1)');
        expect(epilogue).toMatchObject({ actions: ['drank antipoison'], ended: 'safe' });
    });

    test('takes food from a bank in reach and eats it', async () => {
        const start = booth(poisoned(12).player({ at: { x: falador.x + 10, z: falador.z } }));
        const { epilogue, state } = await recover(start);
        expect(epilogue?.actions).toContain('withdrew Shrimps');
        expect(epilogue?.actions).toContain('ate');
        // Fed, but not cured: still poisoned.
        expect(epilogue?.ended).toBe('poisoned');
        expect(state.bank.isOpen).toBe(false);
    });

    test('a bank with only kebabs has recovery food', async () => {
        const start = booth(poisoned(12).player({ at: falador }));
        const { epilogue } = await recover(start, [{ name: 'Kebab', count: 9, id: 1971 }]);
        expect(epilogue?.actions).toContain('withdrew Kebab');
    });

    test('reports poisoned when the bank holds no food', async () => {
        const start = booth(poisoned(12).player({ at: falador }));
        const { epilogue } = await recover(start, []);
        expect(epilogue).toMatchObject({ ended: 'poisoned', actions: [] });
    });

    test('reports poisoned when no bank is in reach', async () => {
        const { epilogue } = await recover(poisoned(12).player({ at: { x: 2856, z: 9849 } }));
        expect(epilogue).toMatchObject({ ended: 'poisoned', actions: [] });
    });

    test('a poison the earlier states saw counts once the message is gone', async () => {
        const driver = new TimelineDriver([
            calm(12)
                .player({ at: { x: 2856, z: 9849 } })
                .tick(500)
                .build(),
        ]);
        const r = await runEpilogue(driver, { poisonedAt: 400, pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(r?.ended).toBe('poisoned');
    });

    test('a poisoned bot at half HP or more, with no food, goes to the bank too', async () => {
        const { epilogue } = await recover(booth(poisoned(38).player({ at: falador })));
        expect(epilogue?.actions).toContain('withdrew Shrimps');
        expect(epilogue?.ended).toBe('poisoned');
    });

    test('no bank in reach and a random event due at the cast: it clicks again and recovers at the bank', async () => {
        let casts = 0;
        const start = poisoned(12)
            .player({ at: { x: 2856, z: 9849 } })
            .skill('Magic', 37, 0)
            .inv('Air rune', 3)
            .inv('Water rune', 1)
            .inv('Law rune', 1);
        const walk = walking((a, s) => bankReact(bank)(a, s));
        const driver = new TimelineDriver([start.build()], {
            react: (a, s) =>
                a.type === 'clickComponent' && a.reason.startsWith('cast')
                    ? ++casts === 1
                        ? undefined
                        : lands
                    : walk(a, s),
        });
        const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(casts).toBe(2);
        expect(epilogue?.actions).toContain('teleported falador');
        expect(epilogue?.actions).toContain('withdrew Shrimps');
    });

    test('with food held and no antipoison it makes no bank trip and ends poisoned', async () => {
        const start = booth(poisoned(38).inv('Shrimps', 2, { id: 315 }).player({ at: falador }));
        const { epilogue, reasons } = await recover(start);
        expect(reasons).toEqual([]);
        expect(epilogue).toMatchObject({ ended: 'poisoned', actions: [] });
    });

    test('with food and a held antipoison it drinks, eats and ends safe', async () => {
        const start = poisoned(12)
            .inv('Shrimps', 1, { id: 315 })
            .inv('Antipoison(1)', 1, { id: 179, options: [{ text: 'Drink', opIndex: 1 }] });
        const { epilogue } = await recover(start);
        expect(epilogue).toMatchObject({ actions: ['drank antipoison', 'ate'], ended: 'safe' });
    });

    test('a full pack is deposited from before the food is withdrawn', async () => {
        const full = booth(poisoned(12).player({ at: falador })).inv('Bones', 28, { id: 526 });
        const { epilogue } = await recover(full);
        expect(epilogue?.actions).toContain('deposited Bones');
        expect(epilogue?.actions).toContain('withdrew Shrimps');
        expect(epilogue?.actions).toContain('ate');
    });

    /** A poisoning seen at tick 0, gone from the messages; hits land at `hits` with nothing facing the bot. */
    const tracked = (hits: number[]) => {
        const t = safeSpotTracker();
        t.observe(calm(30).message(POISONED).build());
        for (const hit of hits)
            t.observe(
                calm(30)
                    .tick(hit + 1)
                    .player({ lastDamageTick: hit })
                    .build(),
            );
        return t.poisonedAt!();
    };
    const LATE = POISON_LASTS_TICKS + 500;

    test('one orphan hit after the wear-off time does not revive a poisoning', () => {
        expect(tracked([LATE])).toBe(0);
        const late = calm(30).message(POISONED).tick(LATE);
        expect(isPoisoned(late.player({ lastDamageTick: late.build().tick - 1 }).build())).toBe(false);
    });

    test('two unfaced hits a poison tick apart revive it', () => {
        expect(tracked([LATE, LATE + 30])).toBe(LATE + 30);
        expect(tracked([LATE, LATE + 31])).toBe(LATE + 31);
    });

    test('hits at another spacing do not, and the next pair on the rhythm does', () => {
        expect(tracked([LATE, LATE + 12])).toBe(0);
        expect(tracked([LATE, LATE + 45])).toBe(0);
        expect(tracked([LATE, LATE + 12, LATE + 42])).toBe(LATE + 42);
    });

    test('a hit taken from an NPC facing the bot, or seen long after it landed, is no evidence', () => {
        const t = safeSpotTracker();
        t.observe(calm(30).message(POISONED).build());
        t.observe(fighting(30).tick(LATE).player({ lastDamageTick: LATE }).build());
        t.observe(
            calm(30)
                .tick(LATE + 30)
                .player({ lastDamageTick: LATE + 30 })
                .build(),
        );
        t.observe(
            calm(30)
                .tick(LATE + 90)
                .player({ lastDamageTick: LATE + 60 })
                .build(),
        );
        expect(t.poisonedAt!()).toBe(0);
    });

    test('nothing to do for a poison that has worn off or one cured', async () => {
        const worn = new TimelineDriver([calm(12).tick(5000).build()]);
        expect(await runEpilogue(worn, { poisonedAt: 5000 - POISON_LASTS_TICKS - 1 })).toBeNull();
        const cured = poisoned(12).message('You drink some of your antipoison potion.');
        expect(await runEpilogue(new TimelineDriver([cured.build()]))).toBeNull();
        const died = poisoned(38).message('Oh dear, you are dead!');
        expect(await runEpilogue(new TimelineDriver([died.build()]))).toBeNull();
    });

    test('an antipoison from the bank is withdrawn and drunk, and it ends safe', async () => {
        const start = booth(poisoned(12).player({ at: falador }));
        const stock: BankContents = [...bank, { name: 'Antipoison(4)', count: 1, id: 2446 }];
        const { epilogue, reasons } = await recover(start, stock);
        expect(epilogue?.actions).toContain('withdrew Antipoison(4)');
        expect(epilogue?.actions).toContain('drank antipoison');
        expect(reasons).toContain('Drink Antipoison(4)');
        expect(epilogue?.ended).toBe('safe');
    });

    test('attacked with an antipoison and no food it does not teleport out, and drinks once clear', async () => {
        const dose = { id: 179, options: [{ text: 'Drink', opIndex: 1 }] };
        const start = own(30).skill('Magic', 45, 0).inv('Air rune', 3).inv('Water rune', 1).inv('Law rune', 1);
        const held = start.inv('Antipoison(1)', 1, dose).message(POISONED);
        const timeline = held.series(40, (w, i) => (i < 5 ? w : w.fighting(false).player({ inCombat: false })));
        const { epilogue, driver } = await run(timeline);
        const reasons = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(reasons.join()).not.toContain('Falador');
        expect(epilogue).toMatchObject({ actions: ['drank antipoison'], ended: 'safe' });
    });

    test('under attack with no food it teleports to Falador, by its bank, rather than to Lumbridge', async () => {
        const start = fighting(8).skill('Magic', 45, 0).inv('Air rune', 3).inv('Water rune', 1).inv('Earth rune', 1);
        const { driver } = await run([start.inv('Law rune', 1).message(POISONED).build()]);
        const reasons = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(reasons.join()).toContain('Falador');
    });

    test('its own fight with HP to spare is not held: it teleports out', async () => {
        const start = own(30).skill('Magic', 45, 0).inv('Air rune', 3).inv('Water rune', 1).inv('Law rune', 1);
        const { driver } = await run([start.message(POISONED).build()]);
        const reasons = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(reasons.join()).toContain('Falador');
    });

    test('a death during the recovery is reported as a death, not as poisoned', async () => {
        const dead = booth(poisoned(12).player({ at: falador }));
        const driver = new TimelineDriver(
            dead.series(40, (w, i) => (i >= 1 ? w.player({ hp: 40 }).message('Oh dear, you are dead!') : w)),
            { react: walking() },
        );
        const r = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(r?.ended).toBe('died');
    });

    test('the tracker keeps the last poisoning until an antipoison is drunk', () => {
        const t = safeSpotTracker();
        t.observe(poisoned(30).tick(7).build());
        const first = t.poisonedAt!();
        expect(first).not.toBeNull();
        t.observe(calm(30).tick(9).build());
        expect(t.poisonedAt!()).toBe(first);
        t.observe(calm(30).tick(12).message('You drink some of your antipoison potion.').build());
        expect(t.poisonedAt!()).toBeNull();
    });
});

/** The bot `over` ticks of a fight that follows wherever it walks, its hits kept recent. */
const followed = (w: World, ticks: number, hp: number) =>
    w.series(ticks, (x, i) => x.player({ hp, lastDamageTick: i }));

const epilogueOf = async (
    timeline: BotWorldState[],
    opts: { eatBelow?: number; paths?: ReturnType<typeof fakePaths>; react?: ReturnType<typeof walking> } = {},
) => {
    const driver = new TimelineDriver(timeline, { react: opts.react ?? walking() });
    const epilogue = await runEpilogue(driver, {
        pathfinder: opts.paths ?? straightPaths(),
        walkWorld: noCrossings(),
        eatBelow: opts.eatBelow,
    });
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    return { epilogue: epilogue!, sends, driver };
};

/** As recorded: every way out of the pocket stops a few tiles short of where it was asked. */
const short = () =>
    fakePaths(() => ({ success: true, reachedDestination: false, waypoints: [{ x: 2870, z: 3601, level: 0 }] }));

// The last state of the fight a run stopped at 4500 ticks in the Death Plateau troll pocket (c5troll, 2026-12-22,
// run 13-50-19-368Z-combat), at the 52 HP its epilogue began with and died from.
describe('epilogue: the recorded stop in the troll pocket', () => {
    const pocket = world('troll-pocket-stop');
    test('prays against what is hitting it before anything else', async () => {
        const index = protectionAgainst(pocket.build());
        expect([prayerIndex('Protect from Missiles'), prayerIndex('Protect from Melee')]).toContain(index!);
        const { sends } = await epilogueOf(pocket.series(40), { paths: short() });
        expect(sends[0]).toMatchObject({ type: 'togglePrayer', prayerIndex: index });
    });

    test('a way with no route costs no tick: nothing is walked toward it', async () => {
        const paths = short();
        const { sends } = await epilogueOf(followed(pocket, 60, 90), { paths });
        const walked = sends.flatMap(a => (a.type === 'walkTo' ? [`${a.x},${a.z}`] : []));
        // Only the exit's own walk may ask the recorded refused tiles; no flee destination is walked to.
        expect(walked.every(t => t === '2870,3601')).toBe(true);
    });

    test('eats when due while still hit', async () => {
        const { epilogue } = await epilogueOf(followed(pocket, 40, 30), { paths: short() });
        expect(epilogue.actions[0]).toStartWith('ate');
    });
});

describe('epilogue: the run eat line, the way out and giving up', () => {
    const hurt = fighting(22).inv('Shrimps', 3);

    test('eats below the run eat line, above the shared one', async () => {
        const atLine = await epilogueOf(followed(hurt, 30, 22), { eatBelow: 0.6 });
        expect(atLine.sends.some(a => a.type === 'useInventoryItem')).toBe(true);
        const shared = await epilogueOf(followed(hurt, 30, 22));
        expect(shared.sends.some(a => a.type === 'useInventoryItem')).toBe(false);
    });

    test('still hit with the ways off spent: walks for the nearest bank', async () => {
        const stand = nearestBank({ level: 0, x: AT.x, z: AT.z })!.stand;
        const paths = straightPaths();
        await epilogueOf(followed(fighting(38), 200, 38), { paths });
        expect(paths.queries.some(q => q.to.x === stand.x && q.to.z === stand.z)).toBe(true);
    });

    test('still hit with food at the end of its budget: it goes on rather than give up', async () => {
        const { epilogue } = await epilogueOf(followed(fighting(38).inv('Shrimps', 3), 400, 38), {
            react: walking(undefined, () => true),
        });
        expect(epilogue.ticks).toBeGreaterThan(EPILOGUE_TICKS);
        expect(epilogue.ticks).toBeLessThanOrEqual(2 * EPILOGUE_TICKS + EPILOGUE_GRACE_TICKS);
    });

    describe('still hit past its budget, every way blocked, with the runes of a teleport', () => {
        test('the last food gone, it teleports', async () => {
            const { epilogue } = await hitUntilAway(spellBase(38).inv('Shrimps', 1), i =>
                i < EPILOGUE_TICKS + 10 ? 38 : 15,
            );
            expect(epilogue.actions.slice(-2)).toEqual(['ate', 'teleported lumbridge']);
            expect(epilogue.ended).toBe('safe');
            expect(epilogue.ticks).toBeLessThan(EPILOGUE_TICKS + 30);
        });

        test('bites that do not lift HP over the line do not take the time of the cast', async () => {
            const low = 2 * EPILOGUE_TICKS - 30;
            const { epilogue } = await hitUntilAway(spellBase(38).inv('Shrimps', 20), i => (i < low ? 38 : 15), 15);
            expect(epilogue.actions).toContain('teleported lumbridge');
            expect(epilogue.ended).toBe('safe');
        });

        test('with food left it teleports before the time is up', async () => {
            const { epilogue } = await hitUntilAway(spellBase(38).inv('Shrimps', 3), () => 38);
            expect(epilogue.actions.at(-1)).toBe('teleported lumbridge');
            expect(epilogue.ended).toBe('safe');
            expect(epilogue.ticks).toBeGreaterThan(2 * EPILOGUE_TICKS - 20);
        });
    });

    test('a timeout under attack says so', async () => {
        const { epilogue } = await epilogueOf(followed(fighting(38), 400, 38), {
            react: walking(undefined, () => true),
        });
        expect(epilogueSummary(epilogue)).toContain('GAVE UP STILL UNDER ATTACK');
    });

    test('what it prayed goes off once nothing attacks it', async () => {
        const points = { activePrayers: Array<boolean>(15).fill(false), prayerPoints: 40, prayerLevel: 43 };
        const timeline = fighting(38)
            .series(60, (w, i) => (i < 5 ? w : calm(38)))
            .map(x => ({ ...x, prayers: points }));
        const { sends } = await epilogueOf(timeline, { react: walking(toggles) });
        expect(sends.filter(a => a.type === 'togglePrayer')).toHaveLength(2);
    });
});

/** A toggle flips the prayer's flag from the next tick on. */
const toggles: Parameters<typeof walking>[0] = (action, state) => {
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

const PRAYING = { activePrayers: Array<boolean>(15).fill(false), prayerPoints: 40, prayerLevel: 43 };

describe('epilogue: protection, legs that break off, and where the way out may not go', () => {
    test('a far Thrower is prayed against though the hit is put on the melee troll the bot faces', () => {
        const state = world()
            .player({ hp: 55, maxHp: 99, inCombat: true })
            .npcBeside('Mountain Troll', { attacking: true })
            .npc('Thrower Troll', AT.x + 5, AT.z, { attacking: true })
            .build();
        const hit = {
            tick: state.tick,
            type: 'damage_taken' as const,
            damage: 9,
            sourceType: 'npc' as const,
            sourceIndex: 1,
            targetType: 'player' as const,
            targetIndex: -1,
        };
        const s = { ...state, prayers: PRAYING, combatEvents: [hit] };
        expect(protectionAgainst(s)).toBe(prayerIndex('Protect from Missiles')!);
        // The same Thrower facing another listed player is not the bot's to pray against.
        const theirs = {
            ...s,
            nearbyNpcs: s.nearbyNpcs.map(n =>
                n.name === 'Thrower Troll' ? { ...n, targetIndex: PLAYER_TARGET_OFFSET + 7 } : n,
            ),
            nearbyPlayers: [{ index: 7 } as BotWorldState['nearbyPlayers'][number]],
        };
        expect(protectionAgainst(theirs)).toBe(prayerIndex('Protect from Melee')!);
    });

    test('a walk leg breaks off for the eat that falls due during it', async () => {
        const timeline = fighting(38)
            .inv('Shrimps', 3)
            .series(40, (w, i) => w.player({ hp: i < 3 ? 38 : 8, lastDamageTick: i }));
        const eatenAt: number[] = [];
        const walk = walking();
        await epilogueOf(timeline, {
            react: (a, s) => {
                if (a.type === 'useInventoryItem') eatenAt.push(s.tick);
                return walk(a, s);
            },
        });
        expect(eatenAt[0]).toBeLessThanOrEqual(4);
    });

    test('from deep in the Wilderness the way out never heads north to a bank', async () => {
        const deep = { x: 3100, z: 3900 };
        expect(nearestBank({ level: 0, ...deep })!.stand.z).toBeGreaterThan(deep.z);
        const paths = straightPaths();
        const { sends } = await epilogueOf(followed(fighting(38).player({ at: deep }), 120, 38), { paths });
        expect(sends.every(a => a.type !== 'walkTo' || a.z <= deep.z + FLEE_DISTANCE * MAX_FLEE_LEGS)).toBe(true);
        const stand = nearestBank({ level: 0, ...deep })!.stand;
        expect(paths.queries.some(q => q.to.x === stand.x && q.to.z === stand.z)).toBe(false);
    });

    test('clear only past the budget: it waits out the last hit and ends safe', async () => {
        const last = EPILOGUE_TICKS + 20;
        const timeline = fighting(38)
            .inv('Shrimps', 3)
            .series(EPILOGUE_TICKS + 80, (w, i) =>
                i < last ? w.player({ lastDamageTick: i }) : calm(38).player({ lastDamageTick: last }),
            );
        const { epilogue } = await epilogueOf(timeline, { react: walking(undefined, () => true) });
        expect(epilogue.ended).toBe('safe');
    });
});
