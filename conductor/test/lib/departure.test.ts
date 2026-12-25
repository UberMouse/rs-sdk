// The end of a run with nothing to take the bot over (lib/epilogue.ts `leave`, lib/exposure.ts): when it may be left
// standing and when it is logged out. The two death states are c5fresh's, the last recorded before it was left
// (2026-12-22: Jogres in the Karamja pothole dungeon, fire giants in the Waterfall dungeon).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import {
    epilogueSummary,
    type Leave,
    needsEpilogue,
    runEpilogue,
    SIGNAL_EPILOGUE_TICKS,
    EPILOGUE_TICKS,
    EPILOGUE_GRACE_TICKS,
    HOLD_OUT_TICKS,
} from '../../lib/epilogue';
import { COMBAT_FLAG_TICKS } from '../../lib/combat-flag';
import { prayerIndex } from '../../actions/prayer';
import { LOGOUT_COMBAT_TICKS, LOGOUT_COMPONENT, LOGOUT_RETRY_TICKS } from '../../lib/epilogue/logout';
import { MAX_FLEE_LEGS } from '../../lib/epilogue/keep-alive';
import { type SafeSpot, safeSpotTracker } from '../../lib/epilogue/safe-spot';
import {
    ATTACK_MEMORY_TILES,
    attackWatch,
    contentHunters,
    exposedBy,
    FOLLOW_MEMORY_TICKS,
    GIVEN_UP_TICKS,
    type Hunters,
    TARGETED_MEMORY_TICKS,
} from '../../lib/exposure';
import { WaysOut } from '../../lib/epilogue/ways-out';
import { PLAYER_TARGET_OFFSET } from '../../lib/threat';
import type { Pathfinder } from '../../actions/paths';
import { fakePaths, noCrossings, straightPaths } from '../paths';
import { eating, prayerClicks, walking } from '../react';
import { loadFixture, type World, world } from '../world';

/** Not Lumbridge, where a teleport lands and a scripted world begins. */
const AT = { x: 2964, z: 3380 };
/** Attacks anyone, from 8 tiles. */
const hostile: Hunters = () => ({ spares: false, reach: 8 });
const peaceful: Hunters = () => null;
/** Spares a player of more than twice its level. */
const sparing: Hunters = () => ({ spares: true, reach: 8 });

type React = NonNullable<TimelineOptions['react']>;
const isLogout = (a: Parameters<React>[0]) => a.type === 'clickComponent' && a.componentId === LOGOUT_COMPONENT;
/** Walks move the bot; the logout button takes it out from press number `takes` on. */
function server(takes = 1, base: React = walking()): React {
    let presses = 0;
    return (a, s) => {
        if (!isLogout(a)) return base(a, s);
        return ++presses >= takes ? st => ({ ...st, inGame: false }) : undefined;
    };
}

const PRAYERS_OFF = { activePrayers: Array<boolean>(15).fill(false), prayerPoints: 40, prayerLevel: 43 };

async function leaveRun(
    timeline: BotWorldState[],
    opts: {
        hunters?: Hunters;
        react?: React;
        budgetTicks?: number;
        poisonedAt?: number;
        prayed?: string[];
        paths?: Pathfinder;
        safe?: SafeSpot;
    } = {},
) {
    const driver = new TimelineDriver(timeline, { react: opts.react ?? server() });
    const watch = attackWatch(() => opts.hunters ?? contentHunters());
    const leave: Leave = {
        exposed: s => {
            watch.observe(s);
            return exposedBy(s, watch.attacks(), opts.hunters ?? contentHunters());
        },
        ...(opts.hunters && { hunters: opts.hunters }),
    };
    const epilogue = await runEpilogue(driver, {
        leave,
        pathfinder: opts.paths ?? straightPaths(),
        walkWorld: noCrossings(),
        ...(opts.budgetTicks && { budgetTicks: opts.budgetTicks }),
        ...(opts.poisonedAt !== undefined && { poisonedAt: opts.poisonedAt }),
        ...(opts.prayed && { prayed: opts.prayed }),
        ...(opts.safe && { safe: opts.safe }),
    });
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    return { epilogue, sends, driver, presses: sends.filter(isLogout).length };
}

/** Every walk is refused: for a scripted world whose NPCs cannot follow the bot, the fight stays where it is. */
const walled = (takes = 1) =>
    server(
        takes,
        walking(undefined, () => true),
    );

/** A recorded state, repeated: nothing new hits the bot. */
const recorded = (name: string, n = 200) => world(loadFixture(name)).series(n);

describe("c5fresh's two deaths", () => {
    for (const name of ['jogres-death', 'fire-giants-death']) {
        test(`${name}: the recorded spot is exposed, and the bot ends logged out of it`, async () => {
            const state = loadFixture(name);
            expect(exposedBy(state)).toContain('attacks on sight');
            const { epilogue, driver } = await leaveRun(recorded(name), { react: walled() });
            expect(epilogue?.ended).toBe('logged out');
            expect(driver.state().inGame).toBe(false);
            expect(epilogue!.ticks).toBeLessThan(40);
            expect(epilogueSummary(epilogue!)).toContain('start its client');
        });
    }

    test('the combat flag still up (it lingers 8 s) does not hold the logout back once the hits have stopped', async () => {
        const state = loadFixture('fire-giants-death');
        expect(state.player!.combat.inCombat).toBe(true);
        const { sends } = await leaveRun(recorded('fire-giants-death'));
        expect(sends[0]).toMatchObject({ type: 'clickComponent', componentId: LOGOUT_COMPONENT });
    });
});

/** Every walk is blocked; a cast lands the bot somewhere empty. */
const home: React = (a, s) => {
    if (a.type === 'clickComponent' && !isLogout(a))
        return st =>
            world()
                .tick(Math.max(st.tick, s.tick + 1))
                .skill('Magic', 31, 410)
                .build();
    return walking(undefined, () => true)(a, s);
};

const rat = (w: World) => w.npc('Ogre', AT.x + 5, AT.z, { options: ['Attack'], combatLevel: 50 });
const calm = () => world().player({ at: AT, hp: 30, maxHp: 40, combatLevel: 40 });

describe('leaving a bot', () => {
    test('a quiet spot: nothing done, no ticks', async () => {
        const { epilogue, sends } = await leaveRun(calm().series(5), { hunters: hostile });
        expect(epilogue).toBeNull();
        expect(sends).toEqual([]);
    });

    test('a quiet spot just after a won fight with something that will not start another costs nothing', async () => {
        const won = rat(calm().player({ lastDamageTick: 0 }));
        expect((await leaveRun(won.series(5), { hunters: peaceful })).epilogue).toBeNull();
    });

    test('a monster in reach that attacks on sight: logged out, with no hit ever taken', async () => {
        const { epilogue, presses } = await leaveRun(rat(calm()).series(20), { hunters: hostile });
        expect(epilogue?.ended).toBe('logged out');
        expect(presses).toBe(1);
    });

    test('a refused logout is pressed again until it takes', async () => {
        const { epilogue, presses } = await leaveRun(rat(calm()).series(60), { hunters: hostile, react: server(3) });
        expect(epilogue?.ended).toBe('logged out');
        expect(presses).toBe(3);
    });

    test('a logout that never takes is bounded and reported as exposed', async () => {
        const { epilogue, presses } = await leaveRun(rat(calm()).series(200), {
            hunters: hostile,
            react: server(1000),
            budgetTicks: 30,
        });
        expect(epilogue?.ended).toBe('exposed');
        expect(presses).toBeGreaterThan(2);
        expect(epilogue!.ticks).toBeLessThanOrEqual(36);
    });

    test('the server refuses for 16 ticks after a hit: the button waits for it', async () => {
        const hit = rat(calm().tick(5).player({ lastDamageTick: 5 }));
        const { epilogue, driver } = await leaveRun(hit.series(60), { hunters: hostile, react: walled() });
        expect(epilogue?.ended).toBe('logged out');
        expect(driver.state().tick - 5).toBeGreaterThanOrEqual(LOGOUT_COMBAT_TICKS);
    });

    test('a chaser that keeps hitting and no teleport: keeps trying to get clear, eats, then logs out', async () => {
        const chased = rat(calm().player({ inCombat: true })).npcBeside('Ogre', { attacking: true });
        const timeline = chased
            .inv('Shrimps', 4)
            .series(200, (w, i) =>
                i < 60
                    ? w.player({ hp: i > 20 ? 15 : 30, lastDamageTick: i })
                    : w.player({ hp: 25, inCombat: false, lastDamageTick: 59 }),
            );
        const stuck = walking(undefined, () => true);
        const { epilogue, sends } = await leaveRun(timeline, { hunters: hostile, react: server(1, stuck) });
        const between = await runEpilogue(new TimelineDriver(timeline, { react: stuck }), {
            pathfinder: straightPaths(),
            walkWorld: noCrossings(),
        });
        expect(between?.ended).toBe('safe');
        // Past the legs a bot that stays in the game stands and fights; one to be left goes on trying.
        expect(sends.filter(s => s.type === 'walkTo').length).toBeGreaterThan(MAX_FLEE_LEGS);
        expect(sends.some(s => s.type === 'useInventoryItem')).toBe(true);
        expect(epilogue?.ended).toBe('logged out');
    });

    test('a fight it cannot shake is teleported out of when the bot can, at any HP', async () => {
        const chased = calm()
            .player({ inCombat: true })
            .npcBeside('Ogre', { attacking: true })
            .npcBeside('Ogre', { attacking: true })
            .skill('Magic', 31, 0)
            .inv('Air rune', 3)
            .inv('Earth rune', 1)
            .inv('Law rune', 1);
        const timeline = chased.series(200, (w, i) => w.player({ lastDamageTick: i }));
        const { epilogue, presses } = await leaveRun(timeline, { hunters: hostile, react: home });
        expect(epilogue?.actions).toContain('teleported lumbridge');
        expect(epilogue?.ended).toBe('safe');
        expect(presses).toBe(0);
    });

    // The bot's own target is one that attacks on sight and keeps hitting: holding that fight would never end in a
    // spot it can be left in.
    const ownHunter = calm().player({ inCombat: true }).npcBeside('Ogre', { index: 9, attacking: true }).fighting(9);

    test('its own target hunts it and keeps hitting: no holding, it walks away', async () => {
        const fight = ownHunter.series(200, (w, i) => w.player({ lastDamageTick: i }));
        const { epilogue, sends } = await leaveRun(fight, { hunters: hostile, react: walled() });
        expect(sends.filter(a => a.type === 'walkTo').length).toBeGreaterThan(MAX_FLEE_LEGS);
        expect(epilogue?.ended).toBe('timeout');
        // between legs the same fight is the bot's to finish
        const held = new TimelineDriver(fight, { react: walking() });
        await runEpilogue(held, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(held.commands.some(c => c.type === 'send' && c.action.type === 'walkTo')).toBe(false);
    });

    test('its own target hunts it and keeps hitting, with a teleport: cast, not held', async () => {
        const armed = ownHunter.skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        const fight = armed.series(200, (w, i) => w.player({ lastDamageTick: i }));
        const { epilogue } = await leaveRun(fight, { hunters: hostile, react: home });
        expect(epilogue?.actions).toContain('teleported lumbridge');
        expect(epilogue?.ended).toBe('safe');
    });

    test('hit lately with nothing on it now, in an exposed spot: walks rather than waits for the next one', async () => {
        const idle = rat(calm().tick(5).player({ lastDamageTick: 5 }));
        const { sends } = await leaveRun(idle.series(60), { hunters: hostile });
        expect(sends[0]).toMatchObject({ type: 'walkTo' });
    });

    test('a failed walk past the leg cap tries another way each time', async () => {
        const chased = rat(calm().player({ inCombat: true })).npcBeside('Ogre', { attacking: true });
        const fight = chased.series(200, (w, i) => w.player({ lastDamageTick: i }));
        const driver = new TimelineDriver(fight, { react: walking(undefined, () => true) });
        const asked: string[] = [];
        await runEpilogue(driver, {
            leave: { exposed: s => exposedBy(s, [], hostile) },
            pathfinder: straightPaths(),
            walkWorld: noCrossings(),
        });
        for (const c of driver.commands)
            if (c.type === 'send' && c.action.type === 'walkTo') asked.push(`${c.action.x},${c.action.z}`);
        expect(new Set(asked).size).toBeGreaterThan(3);
        expect(new Set(asked.slice(-4)).size).toBeGreaterThan(1);
    });

    test('clear only shortly before the budget runs out: waited on past it, and logged out', async () => {
        // hits until tick 25 of a 30 tick budget: the server takes the button from tick 42
        const late = rat(calm()).series(80, (w, i) => w.player({ lastDamageTick: Math.min(i, 25) }));
        const { epilogue, driver } = await leaveRun(late, { hunters: hostile, budgetTicks: 30, react: walled() });
        expect(epilogue?.ended).toBe('logged out');
        expect(driver.state().tick).toBeGreaterThanOrEqual(25 + LOGOUT_COMBAT_TICKS);
    });

    test('poisoned with nothing to eat and no bank in reach: logged out, where poison waits', async () => {
        const stranded = world()
            .player({ hp: 9, maxHp: 40, at: { x: 2856, z: 9849 } })
            .message('You have been poisoned!');
        const { epilogue } = await leaveRun(stranded.series(20), { hunters: peaceful });
        expect(epilogue?.ended).toBe('logged out');
    });

    test('a death earlier in the run does not excuse a bot that is exposed again', async () => {
        const back = rat(calm().message('Oh dear, you are dead!').tick(10));
        const driver = new TimelineDriver(back.series(20), { react: server() });
        const e = await runEpilogue(driver, {
            runStartTick: 0,
            leave: { exposed: s => exposedBy(s, [], hostile) },
        });
        expect(e?.ended).toBe('logged out');
    });

    test('between legs (no `leave`) the same spot is left as it is: the next leg takes over', async () => {
        const driver = new TimelineDriver(rat(calm()).series(5), { react: server() });
        expect(await runEpilogue(driver, {})).toBeNull();
        expect(driver.commands).toEqual([]);
    });

    test('a lite client that just stops after the press is reported logged out', async () => {
        let pressed = false;
        const driver = new TimelineDriver(rat(calm()).series(50), { react: server(1000) });
        const e = await runEpilogue(driver, {
            leave: {
                exposed: s => exposedBy(s, [], hostile),
                loggingOut: () => {
                    pressed = true;
                },
                gone: () => pressed,
            },
        });
        expect(e?.ended).toBe('logged out');
    });

    test('a client that stops ticking after the press, the driver closed under it, is reported logged out', async () => {
        const driver = new TimelineDriver(rat(calm()).series(50), { react: server(1000) });
        let gone = false;
        const next = driver.nextTick.bind(driver);
        driver.nextTick = () => (gone ? Promise.reject(new Error('driver closed')) : next());
        const e = await runEpilogue(driver, {
            leave: {
                exposed: s => exposedBy(s, [], hostile),
                loggingOut: () => {
                    gone = true;
                },
                gone: () => gone,
            },
        });
        expect(e).toMatchObject({ ended: 'logged out' });
        expect(e?.cutShort).toBeUndefined();
    });

    test('a held dialog is respected only while another run is to answer it', () => {
        const held = { status: 'done' as const, reason: 'dialog-open', holdsDialog: true as const };
        expect(needsEpilogue(held)).toBe(false);
        expect(needsEpilogue(held, true)).toBe(true);
    });

    /** Just after Sir Mordred's scripted death: Morgan's choice open, Mordred still facing the bot, the timer running. */
    const morgan = world()
        .player({ at: AT, hp: 30, maxHp: 40, inCombat: true, lastDamageTick: 0 })
        .npcBeside('Sir Mordred', { index: 5, options: ['Attack'], attacking: true })
        .dialog({ options: ['Tell me how to untrap Merlin and I might.', 'No. He deserves to die.', 'Ok then.'] });

    const heldRun = async (timeline: BotWorldState[], hunters: Hunters = peaceful) => {
        const driver = new TimelineDriver(timeline, { react: walled() });
        const epilogue = await runEpilogue(driver, {
            leave: { exposed: s => exposedBy(s, [], hunters), holdsDialog: true },
            pathfinder: straightPaths(),
            walkWorld: noCrossings(),
        });
        return { epilogue, sends: driver.commands.filter(c => c.type === 'send') };
    };

    test('a held dialog is left open while nothing hits the bot, though the fight still reads as one', async () => {
        const r = await heldRun(morgan.series(40));
        expect(r.epilogue).toBeNull();
        expect(r.sends).toEqual([]);
    });

    test('a held dialog that starts quiet and takes a hit during the watch is looked after', async () => {
        const quiet = world()
            .player({ at: AT, hp: 30, maxHp: 40 })
            .dialog({ options: ['Tell me how to untrap Merlin and I might.', 'No. He deserves to die.'] });
        const attacked = quiet
            .player({ hp: 25, inCombat: true, lastDamageTick: 4 })
            .npcBeside('Sir Mordred', { index: 5, options: ['Attack'], attacking: true });
        const r = await heldRun(quiet.series(40, (w, i) => (i >= 4 ? attacked.tick(w.build().tick) : w)));
        expect(r.epilogue).toMatchObject({ hpBefore: 25 });
        expect(r.sends.length).toBeGreaterThan(0);
    });

    test.each([
        [
            'a hit lands',
            morgan.series(40).map((s, i) => ({
                ...s,
                player: { ...s.player!, combat: { ...s.player!.combat, lastDamageTick: i < 4 ? 0 : s.tick } },
            })),
            peaceful,
        ],
        ['the spot is exposed', morgan.series(40), hostile],
    ])('a held dialog gives way when %s', async (_name, timeline, hunters) => {
        const r = await heldRun(timeline, hunters);
        expect(r.epilogue).not.toBeNull();
        expect(r.sends.length).toBeGreaterThan(0);
    });
});

const damage = (tick: number, sourceIndex: number): CombatEvent => ({
    tick,
    type: 'damage_taken',
    damage: 1,
    sourceType: 'npc',
    sourceIndex,
    targetType: 'player',
    targetIndex: -1,
});
const hitBy = (w: World, tick: number, index: number): BotWorldState => ({
    ...w.tick(tick).build(),
    combatEvents: [damage(tick, index)],
});

/** What the content's hunters say of one NPC `dx` tiles from a player of combat `level`. */
const seenBy = (level: number, npc: string, id: number, npcLevel: number, dx = 2) =>
    exposedBy(
        world()
            .player({ at: AT, combatLevel: level })
            .npc(npc, AT.x + dx, AT.z, { id, options: ['Attack'], combatLevel: npcLevel })
            .build(),
    );

describe('exposure', () => {
    const cow = calm().npc('Cow', AT.x + 1, AT.z, { index: 7, options: ['Attack'], combatLevel: 2 });

    test('a fight the bot started with something that never starts one is not remembered', () => {
        const watch = attackWatch(() => peaceful);
        const fighting = cow.fighting(7);
        watch.observe(fighting.build());
        watch.observe(hitBy(fighting, 1, 7));
        expect(watch.attacks()).toEqual([]);
    });

    test('a hit it did not ask for is remembered, once, and makes the spots around it unsafe', () => {
        const watch = attackWatch(() => peaceful);
        watch.observe(cow.build());
        watch.observe(hitBy(cow, 1, 7));
        watch.observe(hitBy(cow, 1, 7));
        expect(watch.attacks()).toEqual([{ x: AT.x, z: AT.z, level: 0, by: 'Cow' }]);
        const away = (dx: number, level = 0) =>
            exposedBy(
                calm()
                    .player({ at: { x: AT.x + dx, z: AT.z, level } })
                    .build(),
                watch.attacks(),
                peaceful,
            );
        expect(away(ATTACK_MEMORY_TILES)).toContain('Cow attacked near');
        expect(away(ATTACK_MEMORY_TILES + 1)).toBeNull();
        expect(away(0, 1)).toBeNull();
    });

    test('a hunter the bot picked that spares its level is not remembered, outside the Wilderness', () => {
        for (const [combatLevel, remembered] of [
            [57, 0],
            [56, 1],
        ] as const) {
            const watch = attackWatch(() => sparing);
            const fighting = calm()
                .player({ combatLevel })
                .npc('Hill giant', AT.x + 1, AT.z, { index: 7, options: ['Attack'], combatLevel: 28 })
                .fighting(7);
            watch.observe(fighting.build());
            watch.observe(hitBy(fighting, 1, 7));
            expect(watch.attacks()).toHaveLength(remembered);
        }
    });

    test('a monster that attacks on sight is remembered even when the bot picked the fight', () => {
        const watch = attackWatch(() => hostile);
        const fighting = cow.fighting(7);
        watch.observe(fighting.build());
        watch.observe(hitBy(fighting, 1, 7));
        expect(watch.attacks()).toHaveLength(1);
    });

    test('a fight whose facing flickers to none as the hit lands is still the one the bot started', () => {
        const watch = attackWatch(() => peaceful);
        watch.observe(cow.tick(1).fighting(7).build());
        watch.observe(cow.tick(2).build());
        watch.observe(hitBy(cow, 3, 7));
        expect(watch.attacks()).toEqual([]);
    });

    test('a target the bot let go long before, or faces only as the hit lands, does not invite it', () => {
        const late = attackWatch(() => peaceful);
        late.observe(cow.tick(1).fighting(7).build());
        late.observe(cow.tick(2).build());
        late.observe(hitBy(cow, 2 + TARGETED_MEMORY_TICKS, 7));
        expect(late.attacks()).toHaveLength(1);
        const faced = attackWatch(() => peaceful);
        faced.observe(cow.tick(1).build());
        faced.observe(hitBy(cow.fighting(7), 2, 7));
        expect(faced.attacks()).toHaveLength(1);
    });

    test('damage no attackable NPC dealt (poison, a fall, a stun from someone without Attack) is not an attack', () => {
        const watch = attackWatch(() => hostile);
        const stall = calm().npc('Baker', AT.x + 1, AT.z, { index: 7, options: ['Talk-to'] });
        watch.observe(stall.build());
        watch.observe(hitBy(stall, 1, 7));
        watch.observe(hitBy(stall, 2, -1));
        expect(watch.attacks()).toEqual([]);
    });

    test('a hit that shows as the bot lands from a teleport is filed where it left, unless its source is there', () => {
        const dog = (w: World) => w.npc('Wild Dog', AT.x + 1, AT.z, { index: 9, options: ['Attack'] });
        const before = calm().tick(1);
        const landed = { x: AT.x + 500, z: AT.z + 500 };
        for (const later of [0, 1]) {
            const watch = attackWatch(() => peaceful);
            watch.observe(dog(before).build());
            const there = before.tick(2).player({ at: landed });
            if (later) watch.observe(there.build());
            watch.observe(hitBy(there.tick(2 + later), 2 + later, 9));
            expect(watch.attacks()).toEqual([{ x: AT.x, z: AT.z, level: 0, by: 'Wild Dog' }]);
        }
        const watch = attackWatch(() => peaceful);
        watch.observe(before.build());
        const met = before
            .tick(2)
            .player({ at: landed })
            .npc('Troll', landed.x + 1, landed.z, {
                index: 9,
                options: ['Attack'],
            });
        watch.observe(hitBy(met, 2, 9));
        expect(watch.attacks()).toEqual([{ x: landed.x, z: landed.z, level: 0, by: 'Troll' }]);
    });

    test('a recorded teleport out of a fight files the landing hit where the bot left', () => {
        // conductor4w9, 2026-12-22T13-00-08Z: Falador Teleport from the Brimhaven wild dogs; the dog's hit showed on
        // the landing state and was filed as an attack at (3221,3219).
        const dec = new StateDecoder();
        const watch = attackWatch();
        for (const r of readRecording(join(import.meta.dir, '../fixtures/teleport-landing-hit.ticks.ndjson.gz'))
            .records)
            if (r.k === 'p') watch.observe(dec.decode(r.d, r.x));
        expect(watch.attacks()).toEqual([{ x: 2658, z: 9502, level: 0, by: 'Wild Dog' }]);
    });

    test('the run tracker carries the attacks', () => {
        const t = safeSpotTracker();
        t.observe(cow.build());
        t.observe(hitBy(cow, 1, 7));
        expect(t.attacks!()).toEqual([{ x: AT.x, z: AT.z, level: 0, by: 'Cow' }]);
    });

    test("the content's hunters: level spares, reach, the never-spared and the peaceful", () => {
        // Jogre (npc.pack 113): huntmode cowardly, huntrange 2, wanderrange 3
        expect(seenBy(106, 'Jogre', 113, 53)).toContain('Jogre');
        expect(seenBy(107, 'Jogre', 113, 53)).toBeNull();
        expect(seenBy(50, 'Jogre', 113, 53, 15)).toBeNull();
        // Grizzly bear (1195): huntmode cowardly but no huntrange, so the engine never hunts with it
        expect(seenBy(3, 'Grizzly bear', 1195, 24)).toBeNull();
        // Man (1): no huntmode
        expect(seenBy(3, 'Man', 1, 2)).toBeNull();
    });

    test('the Wilderness is never a place to leave a bot', () => {
        const s = world()
            .player({ at: { x: 3100, z: 3600 } })
            .build();
        expect(exposedBy(s, [], peaceful)).toBe('in the Wilderness');
    });
});

/**
 * The Dagannoth mother (Horror from the Deep), who hunts nobody. Runs killed beside her on 2026-12-25 ended `safe` as she fell out
 * of view 14 tiles behind; she was back a tick or three later, and the bot died with its prayer off.
 */
const mother = (w: World, npc: Parameters<World['npc']>[3] = {}, tiles = 14) =>
    w.npc('Dagannoth mother', AT.x + tiles, AT.z, {
        index: 7,
        id: 1351,
        options: ['Attack'],
        attacking: true,
        ...npc,
    });
/** Why the bot may not be left after these states, one run's. */
const after = (...worlds: World[]) => {
    const watch = attackWatch(() => peaceful);
    for (const w of worlds) watch.observe(w.build());
    return exposedBy(worlds.at(-1)!.build(), watch.attacks(), peaceful);
};

describe('a foe that is still after the bot', () => {
    const struck = calm().tick(100).player({ inCombat: true, lastDamageTick: 100 });
    const hurt = { healthPercent: 78 };

    test('goes out of view behind the bot: logged out, not left', async () => {
        const seen = mother(struck.tick(112)).build();
        const driver = [seen, ...struck.tick(113).series(40)];
        const { epilogue } = await leaveRun(driver, { hunters: peaceful });
        expect(epilogue?.ended).toBe('logged out');
        expect(epilogue!.ticks).toBeLessThanOrEqual(LOGOUT_COMBAT_TICKS);
    });

    for (const gone of [1, 2]) {
        test(`${gone} tick(s) out of view, 16 after its last hit: not safe`, () => {
            const missing = [...Array(gone).keys()].map(i => struck.tick(116 + i));
            expect(after(mother(struck.tick(115), hurt), ...missing)).toContain('still after the bot');
        });
    }

    test('counts in view and out of it, hurt or not when seen again, whatever its form', () => {
        expect(after(mother(struck.tick(112)))).toContain('still after the bot');
        expect(after(mother(calm(), hurt), calm().tick(1))).toContain('still after the bot');
        expect(after(mother(calm(), hurt), calm().tick(1), mother(calm().tick(2), { id: 1352 }))).toContain(
            'after the bot',
        );
        const long = [...Array(COMBAT_FLAG_TICKS * 2).keys()].map(i => mother(calm().tick(1 + i)));
        expect(after(mother(calm(), hurt), ...long)).toContain('still after the bot');
    });

    test('until it is dead, the bot is carried away from it, or it has shown nothing for long', () => {
        expect(after(mother(calm(), hurt), mother(calm().tick(1), { healthPercent: 0 }), calm().tick(2))).toBeNull();
        const far = calm()
            .tick(1)
            .player({ at: { x: AT.x + 500, z: AT.z } });
        expect(after(mother(calm(), hurt), mother(far, hurt), far.tick(2))).toBeNull();
        // Knocked back, it is not away.
        const back = calm()
            .tick(1)
            .player({ at: { x: AT.x + 6, z: AT.z } });
        expect(after(mother(calm(), hurt, 1), mother(back, hurt, 1))).toContain('still after the bot');
        expect(after(mother(calm(), hurt), calm().tick(FOLLOW_MEMORY_TICKS))).toContain('still after the bot');
        expect(after(mother(calm(), hurt), calm().tick(FOLLOW_MEMORY_TICKS + 1))).toBeNull();
    });

    test('until it has stood in view for a while without facing the bot', () => {
        const turned = (n: number) =>
            [...Array(n).keys()].map(i => mother(calm().tick(1 + i), { ...hurt, attacking: false }));
        expect(after(mother(calm(), hurt), ...turned(GIVEN_UP_TICKS))).toContain('still after the bot');
        expect(after(mother(calm(), hurt), ...turned(GIVEN_UP_TICKS + 1))).toBeNull();
        // Out of view it may be on its way.
        const gone = [...Array(GIVEN_UP_TICKS + 5).keys()].map(i => calm().tick(5 + i));
        expect(after(mother(calm(), hurt), ...turned(4), ...gone)).toContain('still after the bot');
    });

    // Beside it a run may show as a fight still on, further off it does not.
    for (const tiles of [3, 12])
        test(`${tiles} tiles behind on the way: no leg is walked out once the server would take the logout`, async () => {
            for (const since of [1, 4, 8, 11, 14]) {
                const chased = Array.from({ length: 60 }, (_, i) =>
                    mother(struck.tick(100 + since + i), hurt, tiles).build(),
                );
                const { epilogue, sends, driver } = await leaveRun(chased, { hunters: peaceful });
                expect(epilogue?.ended).toBe('logged out');
                expect(sends[0]?.type).toBe('walkTo');
                expect(driver.state().tick - 100).toBeGreaterThanOrEqual(LOGOUT_COMBAT_TICKS);
                expect(driver.state().tick - 100).toBeLessThanOrEqual(LOGOUT_COMBAT_TICKS + 1);
            }
        });

    describe('hit once more on the tick the budget runs out, the foe too far off to be fought', () => {
        // Before the server would take the logout after the hit at tick 99.
        const BUDGET = 14;
        /** `hp` after that hit, `food` in the pack, the prayer points only past the budget; `out`: ticks from the hit to the logout. */
        const past = async (hp: number, food: number, { bite = eating(12), prayerPoints = 0, tiles = 12 } = {}) => {
            const at = 100 + BUDGET;
            const timeline = calm()
                .inv('Lobster', food, { id: 379 })
                .series(80, (w, i) => {
                    const tick = 100 + i;
                    const hit = { hp: tick < at ? 38 : hp, inCombat: true, lastDamageTick: tick < at ? 99 : at };
                    return mother(w.tick(tick).player(hit), hurt, tiles);
                })
                .map(s => ({ ...s, prayers: { ...PRAYERS_OFF, prayerPoints: s.tick < at + 2 ? 0 : prayerPoints } }));
            const run = await leaveRun(timeline, {
                hunters: peaceful,
                react: server(
                    1,
                    walking(bite, () => true),
                ),
                budgetTicks: BUDGET,
            });
            return {
                ...run,
                out: run.driver.state().tick - at,
                bites: run.sends.filter(a => a.type === 'useInventoryItem'),
            };
        };

        test('it eats what it holds, and is out no later for it', async () => {
            const fed = await past(12, 3);
            expect(fed.bites.length).toBeGreaterThan(0);
            expect(fed.driver.state().player!.hp).toBeGreaterThan(12);
            const hungry = await past(12, 0);
            expect(hungry.bites).toEqual([]);
            for (const run of [fed, hungry]) {
                expect(run.epilogue?.ended).toBe('logged out');
                expect(run.out).toBe(LOGOUT_COMBAT_TICKS + 1);
            }
        });

        test('it prays what keeps the foe off, and is out no later for it', async () => {
            const run = await past(30, 0, { prayerPoints: 40, tiles: 8 });
            expect(run.sends.filter(a => a.type === 'togglePrayer').length).toBeGreaterThan(0);
            expect(run.epilogue?.ended).toBe('logged out');
            expect(run.out).toBe(LOGOUT_COMBAT_TICKS + 1);
        });

        test('bites the server drops make the press no later', async () => {
            let bites = 0;
            const bite: React = (a, s) => (bites++ > 1 ? undefined : eating(1)(a, s));
            const run = await past(12, 3, { bite });
            expect(run.bites.length).toBeGreaterThan(2);
            expect(run.epilogue?.ended).toBe('logged out');
            expect(run.out).toBe(LOGOUT_COMBAT_TICKS + 1);
        });
    });

    describe('a foe in reach as the budget runs out, HP low', () => {
        const BUDGET = 14;
        const END = 100 + BUDGET;
        /** Hit every fourth tick up to `until`; with food, or none. */
        const beside = (until: number, food: number) =>
            leaveRun(
                calm()
                    .inv('Lobster', food, { id: 379 })
                    .series(120, (w, i) => {
                        const tick = 100 + i;
                        const lastDamageTick = Math.min(until, tick - (tick % 4));
                        return mother(w.tick(tick).player({ hp: 12, inCombat: true, lastDamageTick }), hurt, 1);
                    }),
                {
                    hunters: peaceful,
                    react: server(
                        1,
                        walking(eating(1), () => true),
                    ),
                    budgetTicks: BUDGET,
                },
            );

        test('it eats on and is out once the hits have stopped for long enough', async () => {
            const { epilogue, sends, driver } = await beside(END + 2, 28);
            expect(epilogue?.ended).toBe('logged out');
            expect(driver.state().tick).toBe(END + 2 + LOGOUT_COMBAT_TICKS + 1);
            expect(sends.filter(a => a.type === 'useInventoryItem').length).toBeGreaterThan(5);
        });

        test('hit to the end, it stops inside the grace', async () => {
            const { epilogue } = await beside(400, 28);
            expect(epilogue?.ended).toBe('timeout');
            expect(epilogue!.ticks).toBeGreaterThan(BUDGET + 2);
            expect(epilogue!.ticks).toBeLessThanOrEqual(BUDGET + HOLD_OUT_TICKS + EPILOGUE_GRACE_TICKS);
        });

        test('with no food it walks and presses all the same, while a press is still to come', async () => {
            const { epilogue, sends } = await beside(END + 2, 0);
            expect(epilogue?.ended).toBe('logged out');
            expect(sends.some(a => a.type === 'useInventoryItem')).toBe(false);
            const { epilogue: hit } = await beside(400, 0);
            expect(hit?.ended).toBe('timeout');
            expect(hit!.ticks).toBeLessThan(BUDGET + HOLD_OUT_TICKS + EPILOGUE_GRACE_TICKS - 10);
        });
    });

    test('a hit during the wait for the pressed logout: it eats at once', async () => {
        const HIT = 102;
        const timeline = calm()
            .inv('Lobster', 5, { id: 379 })
            .series(60, (w, i) => {
                const hit = 100 + i >= HIT;
                const s = w.tick(100 + i).player({ hp: hit ? 12 : 38, inCombat: hit, lastDamageTick: hit ? HIT : 50 });
                return hit ? mother(s, hurt, 1) : rat(s);
            });
        const bites: number[] = [];
        const eats: React = (a, s) => {
            if (a.type === 'useInventoryItem') bites.push(s.tick);
            return eating(12)(a, s);
        };
        const { epilogue } = await leaveRun(timeline, {
            hunters: hostile,
            react: server(
                2,
                walking(eats, () => true),
            ),
        });
        expect(epilogue?.ended).toBe('logged out');
        expect(bites[0]).toBe(HIT);
    });

    test("one only talked to, one that never faced the bot, or another player's, is not", () => {
        expect(after(mother(calm()))).toBeNull();
        expect(after(mother(calm(), { ...hurt, attacking: false }))).toBeNull();
        expect(after(mother(calm(), hurt).otherPlayer('Zezima', 1))).toBeNull();
    });

    test('while a fight shows, the epilogue may finish it', () => {
        expect(after(mother(calm().player({ inCombat: true }), hurt, 1).fighting(7))).toBeNull();
    });

    test('one that attacks on sight strikes as the logout is pressed, all prayers off: protected until it is out', async () => {
        const HIT = 1;
        const strikes = (w: World) => w.player({ inCombat: true, lastDamageTick: HIT });
        const timeline = calm()
            .series(80, (w, i) =>
                i < HIT
                    ? rat(w)
                    : strikes(w).npcBeside('Ogre', { attacking: true, options: ['Attack'], combatLevel: 50 }),
            )
            .map(s => ({ ...s, prayers: PRAYERS_OFF }));
        // The first press comes with the blow; the server takes one again once its refusal is over.
        const { epilogue, sends, driver } = await leaveRun(timeline, {
            hunters: hostile,
            react: server(
                2,
                walking(prayerClicks, () => true),
            ),
        });
        expect(epilogue?.ended).toBe('logged out');
        expect(driver.state().tick - HIT).toBeGreaterThanOrEqual(LOGOUT_COMBAT_TICKS);
        const acts = sends.filter(a => isLogout(a) || a.type === 'togglePrayer');
        expect(acts.map(a => (isLogout(a) ? 'logout' : 'prayer'))).toEqual(['logout', 'prayer', 'logout']);
        expect(driver.state().prayers.activePrayers).toContain(true);
    });

    test('what holds it off stays on while no logout takes', async () => {
        const fight = mother(calm().player({ inCombat: true, lastDamageTick: 0 }), {}, 1);
        const timeline = fight
            .series(200, (w, i) => (i < 40 ? w : calm().player({ inCombat: true, lastDamageTick: 0 }).tick(i)))
            .map(s => ({ ...s, prayers: PRAYERS_OFF }));
        const { epilogue, driver } = await leaveRun(timeline, {
            hunters: peaceful,
            react: server(1000, walking(prayerClicks)),
            budgetTicks: 30,
        });
        expect(epilogue?.ended).toBe('exposed');
        expect(driver.state().prayers.activePrayers).toContain(true);
    });
});

/** Two killed runs beside the Dagannoth mother (2026-12-25), from the signal on: the ticks she hit on, HP 72 and food to the end. */
describe('a killed run whose foe hits it past the budget', () => {
    const REFUSED = "You can't log out until 10 seconds after the end of combat.";
    interface Blows {
        start: number;
        /** What the client recorded, and what only took HP. */
        seen: number[];
        unseen?: number;
        /** The HP the unseen blow took is back on the same tick: nothing shows of it. */
        hidden?: boolean;
    }
    const run = async ({ start, seen, unseen = -1, hidden = false }: Blows) => {
        const presses: number[] = [];
        const told = new Set<number>();
        const blowAt = (tick: number) => Math.max(...[...seen, unseen].filter(b => b <= tick));
        const stuck = walking(eating(12), () => true);
        /** World.ts processLogouts: refused for 16 ticks after a blow, and told of it once for each. */
        const react: React = (a, s) => {
            if (!isLogout(a)) return stuck(a, s);
            presses.push(s.tick);
            const blow = blowAt(s.tick);
            if (s.tick >= blow + LOGOUT_COMBAT_TICKS) return st => ({ ...st, inGame: false });
            if (told.has(blow)) return undefined;
            told.add(blow);
            const { gameMessages } = world()
                .tick(s.tick + 1)
                .message(REFUSED)
                .build();
            return st => ({ ...st, gameMessages: [...st.gameMessages, ...gameMessages] });
        };
        const timeline = calm()
            .inv('Lobster', 15, { id: 379 })
            .series(150, (w, i) => {
                const tick = start + i;
                const hp = unseen >= 0 && tick >= unseen && !hidden ? 34 : 44;
                const lastDamageTick = Math.max(...seen.filter(b => b <= tick));
                return mother(
                    w.tick(tick).player({ hp, maxHp: 72, inCombat: true, lastDamageTick }),
                    { attacking: true },
                    1,
                );
            });
        const { epilogue, driver } = await leaveRun(timeline, {
            hunters: peaceful,
            react,
            budgetTicks: SIGNAL_EPILOGUE_TICKS,
        });
        return { epilogue, presses, out: driver.state().tick };
    };
    const zr3 = { start: 44, seen: [42, 46, 51, 55, 64, 73, 76, 85, 89, 93, 100] };
    const zr4 = { start: 43, seen: [41, 45, 49, 53, 60, 63, 67, 72, 76, 84, 87], unseen: 91 };

    test('the logout comes free a tick after the old limit: it is still there to press it', async () => {
        const { epilogue, presses } = await run(zr3);
        expect(epilogue?.ended).toBe('logged out');
        expect(presses).toEqual([100 + LOGOUT_COMBAT_TICKS]);
    });

    test('a blow that only shows in the HP holds the press back like any other', async () => {
        const { epilogue, presses } = await run(zr4);
        expect(epilogue?.ended).toBe('logged out');
        expect(presses).toEqual([zr4.unseen + LOGOUT_COMBAT_TICKS]);
    });

    test('one that shows nowhere: refused once, it is out a few ticks after the server would take it', async () => {
        const { epilogue, presses, out } = await run({ ...zr4, hidden: true });
        expect(epilogue?.ended).toBe('logged out');
        expect(presses[0]).toBe(87 + LOGOUT_COMBAT_TICKS);
        expect(presses.length).toBeGreaterThan(1);
        for (const [i, at] of presses.slice(1).entries())
            expect(at - presses[i]!).toBeGreaterThanOrEqual(LOGOUT_RETRY_TICKS);
        expect(out).toBeLessThanOrEqual(zr4.unseen + LOGOUT_COMBAT_TICKS + LOGOUT_RETRY_TICKS + 1);
    });

    for (const points of [0, 40])
        test(`hit on past the budget with a teleport held and ${points} Prayer points: it casts before it waits`, async () => {
            const hits = calm()
                .inv('Lobster', 15, { id: 379 })
                .skill('Magic', 31, 0)
                .inv('Air rune', 3)
                .inv('Earth rune', 1)
                .inv('Law rune', 1)
                .series(200, (w, i) => {
                    // Not before the budget is over: until then it holds its own.
                    const on = i >= SIGNAL_EPILOGUE_TICKS - 2;
                    const s = w.player({ hp: 38, inCombat: on, lastDamageTick: on ? i - (i % 4) : 0 });
                    return on ? mother(s, { attacking: true }, 1) : rat(s);
                })
                .map(s => ({ ...s, prayers: { ...PRAYERS_OFF, prayerPoints: points } }));
            const { sends } = await leaveRun(hits, {
                hunters: hostile,
                react: server(1000, home),
                budgetTicks: SIGNAL_EPILOGUE_TICKS,
            });
            expect(sends.some(a => a.type === 'clickComponent' && !isLogout(a))).toBe(true);
        });

    test('low on HP with no answer to its presses: it eats within a few ticks of the first', async () => {
        const bites: number[] = [];
        const pressed: number[] = [];
        const low = calm()
            .inv('Lobster', 5, { id: 379 })
            .player({ hp: 6 })
            .series(200, w => rat(w).npcBeside('Ogre', { attacking: true }));
        const eats: React = (a, s) => {
            if (a.type === 'useInventoryItem') bites.push(s.tick);
            return walking(eating(1), () => true)(a, s);
        };
        const never: React = (a, s) => {
            if (isLogout(a)) pressed.push(s.tick);
            return server(1000, eats)(a, s);
        };
        await leaveRun(low, { hunters: hostile, react: never, budgetTicks: 1 });
        const past = pressed.filter(t => t > 1);
        expect(past.length).toBeGreaterThan(0);
        expect(bites.some(t => t > past[0]! && t <= past[0]! + 3)).toBe(true);
    });

    test("a poison's hits, which hold no logout, put no press off", async () => {
        const falls = calm().series(60, (w, i) =>
            rat(w.player({ hp: i < 2 ? 30 : 26 })).npcBeside('Ogre', { attacking: true }),
        );
        const { epilogue } = await leaveRun(falls, {
            hunters: hostile,
            react: walled(2),
            poisonedAt: 0,
        });
        expect(epilogue?.ended).toBe('logged out');
        expect(epilogue!.ticks).toBeLessThan(LOGOUT_COMBAT_TICKS);
    });
});

const same = (a: { x: number; z: number }, b: { x: number; z: number }) => a.x === b.x && a.z === b.z;

/**
 * A killed run at the Thrower Trolls of Death Plateau (2026-12-25): 5 Hitpoints, no food, the ones that hit it 12 tiles behind. The way
 * to the bank (2947,3368) turns back east past one more, that has not seen it.
 */
describe('the ones that hit it left behind, no food, and the logout some ticks off', () => {
    const START = 25;
    const HIT = 31;
    const VIEW = 15;
    const REACH = 9;
    /** Another player in view, by index. */
    const OTHER = 5;
    const THROWER = { options: ['Attack'], combatLevel: 68 };
    const NEXT = { x: 2851, z: 3588 };
    /** As the ground pathfinder has it from there (actions/paths.ts). */
    const TURNS = [
        { x: 2844, z: 3600 },
        { x: 2838, z: 3596 },
        { x: 2838, z: 3589 },
        { x: 2844, z: 3583 },
        { x: 2845, z: 3583 },
        { x: 2860, z: 3568 },
    ];
    /** The turns still ahead of `at` on the way to the bank; elsewhere straight. */
    const turns = (to: { x: number; z: number }, at: { x: number; z: number }) =>
        to.z >= 3590 ? [] : TURNS.filter(t => t.z < at.z && t.z > to.z);
    const paths = (via = turns) =>
        fakePaths((from, to) => ({
            success: true,
            reachedDestination: true,
            waypoints: [...via(to, from), to].map(({ x, z }) => ({ x, z, level: from.level })),
        }));
    /** The columns the two it fought came along behind it, from START. */
    const FIRST = [2863, 2861, 2859];
    const SECOND = [2863, 2863, 2863, 2863, 2862, 2861, 2860];
    const timeline = (next: { x: number; z: number }) =>
        world()
            .player({
                at: { x: 2859, z: 3604 },
                hp: 10,
                maxHp: 72,
                combatLevel: 70,
                inCombat: true,
                lastDamageTick: 24,
            })
            .tick(START)
            .series(120, (w, i) =>
                (START + i < HIT ? w : w.player({ hp: 5, lastDamageTick: HIT }))
                    .npc('Thrower Troll', FIRST[i] ?? 2859, 3604, {
                        ...THROWER,
                        id: 1101,
                        index: 6834,
                        attacking: true,
                    })
                    .npc('Thrower Troll', SECOND[i] ?? 2860, 3604, {
                        ...THROWER,
                        id: 1103,
                        index: 6842,
                        attacking: true,
                    })
                    .npc('Thrower Troll', next.x, next.z, { ...THROWER, id: 1105, index: 6832 }),
            );
    const play = async ({
        follows = false,
        others = false,
        next = NEXT,
        via = turns,
        ...opts
    }: {
        follows?: boolean;
        others?: boolean;
        next?: typeof NEXT;
        via?: typeof turns;
        poisonedAt?: number;
        safe?: SafeSpot;
    } = {}) => {
        let nearest = Infinity;
        const at = new Map<number, { x: number; z: number }>();
        const walk = walking(undefined, undefined, via);
        const seen = (s: BotWorldState): BotWorldState => {
            const { worldX: x, worldZ: z } = s.player!;
            const from = (n: { x: number; z: number }) => Math.max(Math.abs(n.x - x), Math.abs(n.z - z));
            nearest = Math.min(nearest, from(next));
            at.set(s.tick, { x, z });
            const behind = { x: x + 12, z, tileX: x + 12, tileZ: z };
            const theirs = { x: x - 8, z, tileX: x - 8, tileZ: z, targetIndex: PLAYER_TARGET_OFFSET + OTHER };
            const nearbyNpcs = s.nearbyNpcs
                .map(n => (follows && s.tick > HIT && n.index === 6842 ? { ...n, ...behind } : n))
                .map(n => (others && s.tick >= HIT && n.index === 6842 ? { ...n, ...theirs } : n))
                .map(n => ({ ...n, distance: from(n) }))
                .filter(n => n.distance <= VIEW);
            const { nearbyPlayers } = others ? world().otherPlayer('Zezima', OTHER).build() : s;
            return { ...s, nearbyNpcs, nearbyPlayers };
        };
        const react: React = (a, s) => {
            if (isLogout(a)) return s.tick >= HIT + LOGOUT_COMBAT_TICKS ? st => ({ ...st, inGame: false }) : undefined;
            const effect = walk(a, s);
            return effect && (st => seen(effect(st) as BotWorldState));
        };
        const { epilogue } = await leaveRun(
            timeline(next).map(s => (s.tick === START ? seen(s) : s)),
            { react, paths: paths(via), budgetTicks: SIGNAL_EPILOGUE_TICKS, ...opts },
        );
        const tiles = [...at.values()];
        /** The tiles gone after it had come to stand. */
        const again = tiles.slice(tiles.findIndex((a, i) => i > 0 && same(a, tiles[i - 1]!)) + 1);
        const stood = tiles.filter((a, i) => i > 0 && same(a, tiles[i - 1]!)).length;
        return {
            epilogue,
            nearest,
            stood,
            resumed: again.some(a => !same(a, again[0]!)),
            southmost: Math.min(...tiles.map(a => a.z)),
        };
    };

    test('it does not walk to the next foe: it waits out of its reach, and logs out', async () => {
        const { epilogue, nearest } = await play();
        expect(epilogue?.ended).toBe('logged out');
        expect(nearest).toBeGreaterThan(REACH);
        expect(epilogue!.ticks).toBeLessThanOrEqual(HIT - START + LOGOUT_COMBAT_TICKS + 1);
    });

    test("another player's fight close by changes nothing of that", async () => {
        const { epilogue, nearest } = await play({ others: true });
        expect(epilogue?.ended).toBe('logged out');
        expect(nearest).toBeGreaterThan(REACH);
    });

    test('none in view any more: it stays where it has got to, and does not go back to where it last was safe', async () => {
        const safe = { x: 2852, z: 3596, level: 0 };
        const { epilogue, resumed } = await play({ next: { x: 2900, z: 3560 }, safe });
        expect(epilogue?.ended).toBe('logged out');
        expect(resumed).toBe(false);
    });

    test('one of them coming on: it goes on away from it, and not to the next either', async () => {
        const { epilogue, nearest } = await play({ follows: true });
        expect(nearest).toBeGreaterThan(REACH);
        expect(epilogue?.ended).toBe('logged out');
    });

    test('one of them coming on, and every way past the next: it goes, and does not stand', async () => {
        const next = { x: 2851, z: 3592 };
        const { stood } = await play({ follows: true, next, via: () => [{ x: 2845, z: 3594 }] });
        expect(stood).toBeLessThanOrEqual(2);
    });

    test('a foe that spares it outside the Wilderness counts on the tiles inside', () => {
        const ways = new WaysOut(straightPaths());
        /** Straight north from z `from` to z `to`, one skeleton at z `foe`; the Wilderness begins at z 3520. */
        const leads = (from: number, to: number, foe: number) =>
            ways.leadsToHunter(
                { x: 3100, z: to },
                world()
                    .player({ at: { x: 3100, z: from }, combatLevel: 70 })
                    .npc('Skeleton', 3100, foe, { options: ['Attack'], combatLevel: 21 })
                    .build(),
                sparing,
            );
        expect(leads(3530, 3540, 3545)).toBe(true);
        expect(leads(3510, 3525, 3527)).toBe(true);
        expect(leads(3510, 3518, 3525)).toBe(false);
    });

    test('poisoned: it leaves for the bank as before', async () => {
        expect((await play({ poisonedAt: HIT })).southmost).toBeLessThan(3590);
    });
});

const besideMother = (hp: number, hit: number) =>
    mother(calm().player({ hp, inCombat: true, lastDamageTick: hit }), {}, 1);

describe('a bot that dies in the epilogue', () => {
    const HIT = 20;
    const RESPAWN = HIT + 6;
    /** Killed at tick HIT with the foe beside it, told so and standing in Lumbridge from RESPAWN on. */
    const killed = Array.from({ length: 300 }, (_, i) => {
        if (i < HIT) return besideMother(7, 0).tick(i).build();
        if (i < RESPAWN) return besideMother(0, HIT).tick(i).build();
        const back = world().player({ hp: 40, maxHp: 40, inCombat: true, lastDamageTick: HIT });
        return back.tick(RESPAWN).message('Oh dear, you are dead!').tick(i).build();
    });
    /** The end of a run given so many ticks. */
    const endOf = async (budgetTicks: number) =>
        (await leaveRun(killed, { hunters: peaceful, react: walled(1000), budgetTicks })).epilogue?.ended;

    test('while it presses for the logout: died, not the end its respawn looks like', async () => {
        expect(await endOf(HIT - 1)).toBe('died');
        expect(await endOf(HIT + 3)).toBe('died');
        expect(await endOf(RESPAWN + 30)).toBe('died');
    });

    test('cut short as it lies dead: died', async () => {
        const driver = new TimelineDriver(killed, { react: walled(1000) });
        const next = driver.nextTick.bind(driver);
        driver.nextTick = () => (driver.state().tick < HIT + 2 ? next() : Promise.reject(new Error('driver closed')));
        const epilogue = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(epilogue).toMatchObject({ ended: 'died', hpAfter: 0 });
        expect(epilogue).not.toHaveProperty('cutShort');
    });
});

/** A goblin the bot attacked, which never starts a fight and never stops hitting. */
const goblin = () =>
    calm()
        .npc('Goblin', AT.x + 1, AT.z, { index: 7, options: ['Attack'], inCombat: true })
        .player({ inCombat: true })
        .fighting(7)
        .series(300, (w, i) => w.player({ lastDamageTick: i }));
const walks = (sends: Parameters<React>[0][]) => sends.filter(a => a.type === 'walkTo').length;
const held = (driver: TimelineDriver) =>
    driver.commands.some(c => c.type === 'log' && c.msg.includes('holding position'));

const casts = (sends: Parameters<React>[0][]) => sends.filter(a => a.type === 'clickComponent' && !isLogout(a));

describe('leaving a bot: its own fight, and a refused logout', () => {
    for (const budgetTicks of [EPILOGUE_TICKS, SIGNAL_EPILOGUE_TICKS]) {
        test(`held while time allows, then walked from (${budgetTicks} ticks)`, async () => {
            const { epilogue, sends, driver } = await leaveRun(goblin(), { hunters: peaceful, budgetTicks });
            expect(walks(sends)).toBeGreaterThan(0);
            expect(driver.commands.some(c => c.type === 'log' && c.msg.includes('holding position'))).toBe(true);
            expect(epilogue?.actions.some(a => a.startsWith('walked'))).toBe(true);
        });
    }

    test('without leave the fight is held to the end', async () => {
        const driver = new TimelineDriver(goblin(), { react: walking() });
        const e = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
        expect(e?.ended).toBe('timeout');
        expect(driver.commands.filter(c => c.type === 'send')).toEqual([]);
    });

    test('a refused press with no hit is made again every few ticks, walking in between', async () => {
        const pressed: number[] = [];
        const walked: number[] = [];
        const refusing: React = (a, s) => {
            if (!isLogout(a)) {
                if (a.type === 'walkTo') walked.push(s.tick);
                return walking(undefined, () => true)(a, s);
            }
            pressed.push(s.tick);
            const at = s.tick + 1;
            return st => ({
                ...st,
                gameMessages: [
                    ...st.gameMessages,
                    ...world().tick(at).message("You can't log out until 10 seconds after the end of combat.").build()
                        .gameMessages,
                ],
            });
        };
        await leaveRun(rat(calm()).series(200), { hunters: hostile, react: refusing, budgetTicks: 60 });
        expect(pressed.length).toBeGreaterThan(1);
        expect(pressed[1]! - pressed[0]!).toBe(LOGOUT_RETRY_TICKS);
        expect(walked.some(t => t > pressed[0]! && t < pressed[1]!)).toBe(true);
    });
});

/**
 * The Stone Circle: a low-level bot with no food under a level 20 Dark wizard it also targets (auto-retaliate), more
 * around. Spells land while it is within SPELL_RANGE; the wall keeps it within the wizards' exposure reach.
 */
describe('leaving a bot: its own fight with something stronger, and no food', () => {
    const WIZARD = { x: AT.x + 1, z: AT.z };
    const SPELL_RANGE = 8;
    const WALL = 10;
    const from = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - WIZARD.x), Math.abs(t.z - WIZARD.z));
    const wizard = { id: 172, combatLevel: 20, options: ['Attack'] };
    const circle = (hp: number, runes: boolean) => {
        let w = calm()
            .player({ hp, maxHp: 30, combatLevel: 15, inCombat: true })
            .npc('Dark wizard', WIZARD.x, WIZARD.z, { ...wizard, index: 7, attacking: true })
            .npc('Dark wizard', AT.x + 4, AT.z + 2, { ...wizard, index: 8 })
            .npc('Dark wizard', AT.x + 3, AT.z - 3, { ...wizard, index: 9 })
            .fighting(7);
        if (runes) w = w.skill('Magic', 31, 0).inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);
        return w.series(300, (s, i) => s.player({ hp, lastDamageTick: i }));
    };
    /** The server: spells stop out of range, and the client's distances follow the bot. */
    const stoneCircle = (): React => {
        const walk = walking(undefined, (_, to) => from(to) > WALL);
        let lastHit = 0;
        let started = 0;
        const seen = (s: BotWorldState): BotWorldState => {
            const p = s.player!;
            const here = { x: p.worldX, z: p.worldZ };
            const nearbyNpcs = s.nearbyNpcs.map(n => ({
                ...n,
                distance: Math.max(Math.abs(n.x - here.x), Math.abs(n.z - here.z)),
            }));
            if (from(here) <= SPELL_RANGE) {
                lastHit = s.tick;
                return { ...s, nearbyNpcs };
            }
            const combat = { ...p.combat, inCombat: false, targetType: 'none' as const, targetIndex: -1 };
            return {
                ...s,
                player: { ...p, combat: { ...combat, lastDamageTick: lastHit } },
                nearbyNpcs: nearbyNpcs.map(n => ({ ...n, targetIndex: -1, inCombat: false })),
            };
        };
        return (a, s) => {
            if (isLogout(a)) return st => ({ ...st, inGame: false });
            if (a.type === 'clickComponent') return st => world().tick(st.tick).skill('Magic', 31, 410).build();
            const effect = walk(a, s);
            if (!effect) return undefined;
            const id = ++started;
            // Only the newest walk's state is the server's: a retired one passes the script's through.
            return st => (id === started ? seen(effect(st) as BotWorldState) : (effect(st) as BotWorldState));
        };
    };

    const noWalking: React = (a, s) => (a.type === 'walkTo' ? undefined : stoneCircle()(a, s));

    for (const hp of [20, 8]) {
        test(`no runes, ${hp}/30 hp: walks out of spell range and logs out once quiet, never holding`, async () => {
            const { epilogue, sends, driver } = await leaveRun(circle(hp, false), { react: stoneCircle() });
            expect(held(driver)).toBe(false);
            expect(sends[0]).toMatchObject({ type: 'walkTo' });
            expect(epilogue?.ended).toBe('logged out');
            expect(epilogue!.ticks).toBeLessThan(60);
        });
    }

    test('runes and low hp: teleports at once', async () => {
        const { epilogue, sends, driver } = await leaveRun(circle(8, true), { react: stoneCircle() });
        expect(held(driver)).toBe(false);
        expect(casts(sends)).toHaveLength(1);
        expect(sends[0]).toBe(casts(sends)[0]!);
        expect(epilogue?.actions).toEqual(['teleported lumbridge']);
        expect(epilogue?.ended).toBe('safe');
    });

    test('runes, hp above the eat line, and every way walled: teleports rather than stands', async () => {
        const { epilogue, sends, driver } = await leaveRun(circle(20, true), { react: noWalking });
        expect(held(driver)).toBe(false);
        expect(casts(sends)).toHaveLength(1);
        expect(epilogue?.ended).toBe('safe');
    });
});

describe('a protection the run left on', () => {
    const MELEE = 'Protect from Melee';
    const index = prayerIndex(MELEE)!;
    const praying = { ...PRAYERS_OFF, activePrayers: PRAYERS_OFF.activePrayers.map((_, i) => i === index) };
    const end = (w: World, hunters: Hunters) =>
        leaveRun(
            w.series(60).map(s => ({ ...s, prayers: praying })),
            { hunters, react: server(1, walking(prayerClicks)), prayed: [MELEE] },
        );

    test('one that attacks on sight is near: on until the bot is out', async () => {
        const { epilogue, sends, driver } = await end(rat(calm()), hostile);
        expect(epilogue?.ended).toBe('logged out');
        expect(sends.filter(a => a.type === 'togglePrayer')).toEqual([]);
        expect(driver.state().prayers.activePrayers[index]).toBe(true);
    });

    test('what it was left on for has gone since: off', async () => {
        const { epilogue, driver } = await end(calm(), peaceful);
        expect(epilogue).toBeNull();
        expect(driver.state().prayers.activePrayers[index]).toBe(false);
    });
});
