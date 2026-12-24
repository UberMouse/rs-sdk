import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotWorldState } from '../../../sdk/types';
import { send, ticks } from '../../core/op';
import { configId } from '../../lib/packs';
import { PLAYER_QUIET_TICKS, PlayerAttack, playerStyles, weaponStyle, type WhenAttacked } from '../../lib/player-guard';
import { defineTask, type TaskDef } from '../../lib/task';
import boneRoute from '../../tasks/bone-route';
import disengage from '../../tasks/disengage';
import travel from '../../tasks/travel';
import { PvpDriver, type PvpOptions } from '../pvp';
import { runEpilogue } from '../../lib/epilogue';
import { noCrossings, straightPaths } from '../paths';
import { simulate as simulateIn, type SimulateOptions } from '../simulate';
import { world } from '../world';

/** Open ground: the walks of a fight are planned over nothing. */
const simulate = (task: TaskDef, o: SimulateOptions) => simulateIn(task, { walkWorld: noCrossings(), ...o });
const LAGS = [1, 2, 3];
const SEEDS = [1, 2];
const NAMES = { 12: 'Protect from Magic', 13: 'Protect from Missiles', 14: 'Protect from Melee' } as const;

/** Any work in the Wilderness: it stands there. */
const work = (whenAttacked?: WhenAttacked) =>
    defineTask({
        name: 'stand',
        description: 'Stands.',
        params: z.object({}),
        allowWilderness: () => true,
        startInCombat: () => true,
        ...(whenAttacked && { whenAttacked: () => whenAttacked }),
        steps: [
            {
                name: 'stand',
                when: () => true,
                *run() {
                    yield* ticks(5);
                },
            },
        ],
    });
const fight = async (o: PvpOptions, whenAttacked?: WhenAttacked, until = 600) => {
    const driver = new PvpDriver(o);
    const r = await simulate(work(whenAttacked), { driver, stops: [{ kind: 'ticks', ticks: until }] });
    const clicks = driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'togglePrayer' && c.action.reason.endsWith(' on')
            ? [c.action.prayerIndex as 12 | 13 | 14]
            : [],
    );
    return { ...r, driver, clicks: clicks.map(i => NAMES[i]) };
};
const HIT = { type: 'damage_taken', damage: 3, sourceType: 'npc' } as const;
const NEAR = { x: 3244, z: 3716 };
const whip = { at: NEAR, style: 'melee' as const };
const boxOpen: PvpOptions['edit'] = s => ({
    ...s,
    dialog: { ...s.dialog, isOpen: true, text: 'Congratulations, you just advanced an attack level.' },
});
/** Hits that came unprotected after the first, by when they came behind it. */
const bare = (d: PvpDriver) => d.hits.filter(h => !h.shielded).map(h => h.tick - d.hits[0]!.tick);
const left = (s: BotWorldState) => s.inventory.filter(i => i.name === 'Tuna').length;
const way = (p: object) => {
    const { to, ...rest } = travel.params.parse({ to: { x: 3094, z: 3491 }, ...p });
    return travel.whenAttacked!({ to, ...rest }, world().build());
};

describe('player-guard', () => {
    test('a whip: Protect from Melee behind the first hit, once, and out alive', async () => {
        for (const lag of LAGS)
            for (const seed of SEEDS) {
                const r = await fight({ foes: [whip], lag, seed });
                expect([lag, seed, r.driver.diedAt]).toEqual([lag, seed, null]);
                expect([lag, seed, r.clicks]).toEqual([lag, seed, ['Protect from Melee']]);
                expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(lag);
                expect([r.result.status, r.result.code]).toEqual(['failed', 'attacked']);
            }
    });

    test('an archer or a mage beside a monster that hits too is noticed by his weapon', async () => {
        const wolf = { name: 'White wolf', at: NEAR, style: 'melee', max: 5, range: 1, leash: 6 } as const;
        for (const lag of LAGS)
            for (const [style, clicks] of [
                ['ranged', 'Protect from Missiles'],
                ['magic', 'Protect from Magic'],
            ] as const) {
                const foe = { at: { x: 3249, z: 3720 }, style, level: 80, max: 22 };
                const r = await fight({ foes: [foe], monsters: [wolf], lag, maxHp: 49, combat: 60 });
                expect([lag, style, r.clicks[0], r.driver.diedAt]).toEqual([lag, style, clicks, null]);
            }
    });

    test('Magic between two holds while it runs, but Melee where it stands beside the blade', () => {
        const s = new PvpDriver({ foes: [{ ...whip, faces: true }] }).state();
        const foe = { ...s.nearbyPlayers[0]!, distance: 1 };
        const attack = new PlayerAttack();
        const see = (tick: number, x: number, animId = -1) => {
            const player = { ...s.player!, worldX: x };
            const now = { ...s, tick, player, nearbyPlayers: [{ ...foe, animId }] };
            return attack.note(now).wanted(now);
        };
        see(1000, 3243, 1161);
        expect([see(1030, 3241), see(1031, 3239), see(1032, 3239)]).toEqual([12, 12, 12]);
        expect([see(1034, 3239), see(1050, 3239)]).toEqual([14, 14]);
        expect(see(1051, 3237)).toBe(12);
    });

    describe('a skulled bowman in reach', () => {
        const base = new PvpDriver({ foes: [{ at: { x: 3249, z: 3720 }, style: 'ranged', idle: true }] }).state();
        const { tick } = base;
        /**
         * Reads the ticks after `base`, each with his animation, the bot's last hit, a message, the spot animation on the bot
         * (which stays) and what a monster that is after it shows; whether it is an attack in the end.
         */
        type Tick = { shows?: number; hit?: true; says?: string; graphic?: number; wolfShows?: number };
        const read = (
            states: Record<number, Tick>,
            monster = false,
            him: Partial<BotWorldState['nearbyPlayers'][number]> = {},
        ) => {
            const attack = new PlayerAttack();
            const wolf = world({ ...base })
                .npcBeside('White wolf', { attacking: true })
                .build().nearbyNpcs;
            let hitAt = -1;
            let spotanimId = -1;
            const gameMessages: BotWorldState['gameMessages'] = [];
            let on = false;
            for (let i = 0; i <= Math.max(...Object.keys(states).map(Number)); i++) {
                const { shows = -1, hit, says, graphic, wolfShows = -1 } = states[i] ?? {};
                spotanimId = graphic ?? spotanimId;
                if (hit) hitAt = tick + i;
                if (says) gameMessages.push({ text: says, tick: tick + i, type: 0, sender: '', fromSelf: false });
                on = attack.on({
                    ...base,
                    tick: tick + i,
                    player: {
                        ...base.player!,
                        spotanimId,
                        combat: { ...base.player!.combat, lastDamageTick: hitAt },
                    },
                    nearbyPlayers: base.nearbyPlayers.map(o => ({ ...o, ...him, animId: shows })),
                    nearbyNpcs: monster && i < 2 ? wolf.map(n => ({ ...n, animId: wolfShows })) : [],
                    gameMessages: [...gameMessages],
                });
            }
            return on;
        };
        const SHOT = { shows: 426 };

        test('is not whose hit it is beside a monster, nor a few ticks after it was left behind', () => {
            expect(read({ 1: { hit: true } }, true)).toBe(false);
            expect(read({ 4: { hit: true } }, true)).toBe(false);
            expect(read({ 1: SHOT, 4: { hit: true } }, true)).toBe(true);
        });

        test("is not whose hit the bot's own fall is", () => {
            const says = 'You slip and fall to the pit below.';
            expect(read({ 3: { hit: true, says } })).toBe(false);
            expect(read({ 3: { hit: true } })).toBe(true);
        });

        test('has his spell counted that misses, or that only weakens, in the tick of the cast', () => {
            const casts = [710, 1161, 711, 1162, 727, 1167, 708, 811, 1576, 724, 1166];
            for (const shows of casts) expect([shows, read({ 1: { shows, graphic: 85 } })]).toEqual([shows, true]);
            for (const graphic of [104, 107, 110, 169, 172, 175])
                expect([graphic, read({ 1: { shows: 716, graphic } })]).toEqual([graphic, true]);
            expect(read({ 1: { shows: 710, graphic: 85 } }, true)).toBe(true);
        });

        test('is still attacking while every cast misses, and no longer 10 ticks after the last', () => {
            const cast = { shows: 710, graphic: 85 };
            // recorded 2026-12-25: nine in a row, 5 ticks apart, the graphic on throughout
            expect(read({ 1: cast, 6: cast, 11: cast, 16: cast, 21: cast, 30: {} })).toBe(true);
            expect(read({ 1: cast, 6: cast, 16: {} })).toBe(false);
        });

        test('is not whose spell it is that a monster missed with, nor one cast at somebody else', () => {
            const cast = { shows: 710, graphic: 85 };
            expect(read({ 1: { graphic: 85 }, 3: {} }, true)).toBe(false);
            expect(read({ 1: { graphic: 85, wolfShows: 711 }, 5: { shows: 710 } }, true)).toBe(false);
            expect(read({ 1: { ...cast, wolfShows: 711 } }, true)).toBe(false);
            expect(read({ 1: { ...cast, wolfShows: 75 } }, true)).toBe(true);
            expect(read({ 1: { shows: 710 }, 5: {} })).toBe(false);
            expect(read({ 1: { shows: 426, graphic: 85 } })).toBe(false);
            expect(read({ 1: cast }, false, { combatTargetType: 'npc', combatTargetIndex: 60 })).toBe(false);
            expect(read({ 1: cast }, false, { headicons: 0 })).toBe(false);
        });

        test('has a hold counted that lands with the hit of a fall still the last', () => {
            const says = 'You slip and fall to the pit below.';
            const hold = { shows: 710, graphic: 179 };
            expect(read({ 3: { hit: true, says }, 9: hold })).toBe(true);
            expect(read({ 3: { hit: true, says, ...hold } })).toBe(true);
            expect(read({ 3: { hit: true, says, graphic: 179 } })).toBe(false);
        });

        test('whose holds all miss is fled from at the first, beside no hit at all', async () => {
            for (const lag of LAGS) {
                const foe = { at: { x: 3249, z: 3720 }, style: 'ranged' as const, holds: true, splashes: true, max: 0 };
                const r = await fight({ foes: [foe], lag }, undefined, 60);
                expect([lag, r.clicks.length > 0, r.driver.at.z < 3700]).toEqual([lag, true, true]);
                const cast = r.driver.seen.find(s => s.player!.spotanimId === 85)!;
                expect(r.driver.seen.find(s => s.player!.worldZ < 3715)!.tick - cast.tick).toBeLessThanOrEqual(lag + 1);
            }
        });

        test('has an arrow counted that an obstacle held back, once, and none long after it landed', () => {
            // shot as the bot stepped onto the ridge, landed at its end 16 ticks later (recorded 2026-12-25)
            expect(read({ 1: SHOT, 17: { hit: true } }, true)).toBe(true);
            expect(read({ 1: SHOT, 30: { hit: true } }, true)).toBe(true);
            expect(read({ 0: SHOT, 1: { hit: true }, 20: {} }, true)).toBe(false);
        });

        test('who only stands there starts nothing in a whole fight with a monster', async () => {
            const wolf = { name: 'White wolf', at: NEAR, style: 'melee', max: 5, range: 1, leash: 6 } as const;
            for (const style of ['ranged', 'magic'] as const) {
                const r = await fight(
                    { foes: [{ at: { x: 3249, z: 3720 }, style, idle: true }], monsters: [wolf] },
                    undefined,
                    100,
                );
                expect(r.driver.hits.length).toBeGreaterThan(5);
                expect([style, r.clicks, r.result.code]).toEqual([style, [], undefined]);
            }
        });
    });

    test('on a late line it still bites every third tick', async () => {
        // Two strong attackers: without it 151 of 200 such fights end in a death at lag 3, with it 16.
        const foes = [
            { ...whip, max: 28 },
            { at: { x: 3249, z: 3720 }, style: 'melee' as const, max: 20 },
        ];
        const { driver } = await fight({ foes, lag: 3, points: 84 });
        const eaten = driver.seen.filter((s, i, all) => i > 0 && left(s) < left(all[i - 1]!)).map(s => s.tick);
        expect(eaten.slice(1).map((t, i) => t - eaten[i]!)).toContain(3);
    });

    test('a whip and holds: no swing lands unprotected after the first, and the holds after the first are halved', async () => {
        for (const lag of LAGS)
            for (const seed of SEEDS) {
                const { driver } = await fight({ foes: [{ ...whip, holds: true }], lag, seed });
                expect(Math.max(...bare(driver))).toBeLessThanOrEqual(lag);
                const [, ...later] = driver.holds;
                expect([lag, seed, later.filter(h => !h.halved).length]).toEqual([lag, seed, 0]);
            }
    }, 60_000);

    // The Bone Yard death: 99 HP, 84 points unused, 26 Tuna, whip and Entangle from a level 126.
    test('the recorded death as a script: fewer die with the prayers than without', async () => {
        const at = { x: 3243, z: 3715 };
        const died = { with: 0, without: 0 };
        for (const lag of LAGS)
            for (const seed of SEEDS) {
                const o = { at, foes: [{ ...whip, holds: true }], lag, seed };
                if ((await fight({ ...o, points: 84 })).driver.diedAt) died.with++;
                if ((await fight({ ...o, points: 0 })).driver.diedAt) died.without++;
            }
        expect(died.with).toBeLessThan(died.without);
    }, 120_000);

    test('two attackers: it stays on the protection against the stronger and does not switch to and fro', async () => {
        for (const lag of LAGS) {
            const foes = [
                { at: NEAR, style: 'magic' as const, level: 110, max: 20 },
                { at: { x: 3242, z: 3716 }, style: 'melee' as const },
            ];
            const r = await fight({ foes, lag });
            expect(r.clicks.length).toBeLessThanOrEqual(2);
            expect(r.clicks.at(-1)).toBe('Protect from Melee');
        }
    });

    test('held by one who has walked off, it walks as soon as he is out of the reach of his hold', async () => {
        for (const lag of LAGS) {
            const foes = [{ ...whip, at: { x: 3247, z: 3715 }, holds: true, leaves: true }];
            const { driver } = await fight({ foes, lag, seed: 2 }, undefined, 60);
            const [hold] = driver.holds;
            const where = (tick: number) => driver.seen.find(s => s.tick === tick)?.player?.worldZ;
            const moved = driver.seen.find(s => s.tick > hold!.from && s.player!.worldZ !== where(hold!.from))!;
            // 6 tiles at most till he is past it, at 2 a tick, then a try every second tick
            expect(moved.tick - hold!.from).toBeLessThanOrEqual(6 + lag);
            expect(moved.tick).toBeLessThan(hold!.until);
        }
    });

    test('a fatal blow, the respawn 1 to 6 ticks behind it: the run and the epilogue both end', async () => {
        for (let diesIn = 1; diesIn <= 6; diesIn++) {
            const o = { foes: [{ ...whip, max: 400 }], hp: 20, points: 0, food: undefined, seed: 5, diesIn };
            const r = await fight(o, undefined, 60);
            expect([diesIn, r.result.status, r.driver.at.z]).toEqual([diesIn, 'failed', 3218]);
            const driver = new PvpDriver(o);
            while (driver.state().player!.hp > 0) await driver.nextTick();
            const e = await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
            expect([diesIn, e?.ended]).toEqual([diesIn, 'died']);
        }
    });

    test("bone-route's own walk out, after the run's end, answers an attack like any other", async () => {
        const route = [3214, 3218].map(x => ({ x, z: 3809, item: 'Bones' as const }));
        const params = { route, leaveTo: { x: 3094, z: 3494 } };
        const driver = new PvpDriver({ foes: [{ ...whip, at: { x: 3247, z: 3715 } }], food: undefined });
        const r = await simulate(boneRoute as unknown as TaskDef, {
            driver,
            params,
            stops: [{ kind: 'ticks', ticks: 1 }],
        });
        expect([r.result.status, r.result.reason]).toEqual(['done', 'reached 1 ticks']);
        const clicks = driver.commands.filter(c => c.type === 'send' && c.action.type === 'togglePrayer');
        expect(clicks.length).toBeGreaterThan(0);
        expect(driver.hits.filter(h => !h.shielded).length).toBeLessThanOrEqual(1);
        expect(driver.diedAt).toBeNull();
    });

    test('auto-retaliate left on goes off with the first answer, in the epilogue too', async () => {
        for (const lag of LAGS) {
            const driver = new PvpDriver({ foes: [whip], lag, edit: s => ({ ...s, autoRetaliateEnabled: true }) });
            while (driver.hits.length === 0) await driver.nextTick();
            const hit = driver.state().tick;
            await runEpilogue(driver, { pathfinder: straightPaths(), walkWorld: noCrossings() });
            expect(driver.seen.find(s => !s.autoRetaliateEnabled)!.tick - hit).toBeLessThanOrEqual(lag + 1);
        }
    });

    test("another's click on the same prayer that has not shown yet is not undone", async () => {
        const task = defineTask({
            name: 'prays',
            description: 'Clicks once, then stands.',
            params: z.object({}),
            allowWilderness: () => true,
            memory: () => ({ sent: false }),
            steps: [
                {
                    name: 'pray',
                    when: () => true,
                    *run(ctx) {
                        if (!ctx.memory.sent)
                            yield* send({ type: 'togglePrayer', prayerIndex: 14, reason: 'by the task' });
                        ctx.memory.sent = true;
                        yield* ticks(1);
                    },
                },
            ],
        });
        for (const lag of LAGS) {
            const driver = new PvpDriver({ foes: [whip], lag });
            await simulate(task, { driver, stops: [{ kind: 'ticks', ticks: 12 }] });
            const clicks = driver.commands.filter(c => c.type === 'send' && c.action.type === 'togglePrayer');
            expect([lag, clicks.length, driver.seen[12]!.prayers.activePrayers[14]]).toEqual([lag, 1, true]);
        }
    });

    test("a monster's hit beside a skulled player starts nothing, unless he shows that he attacks too", () => {
        const at = { x: 3243, z: 3715 };
        const s = world().player({ at, hp: 50, maxHp: 99 }).npc('Skeleton', 3243, 3716).build();
        const skeleton = s.nearbyNpcs[0]!;
        const state = (player: object) => {
            const o = {
                kind: 'player',
                index: 7,
                name: 'Foe',
                combatLevel: 120,
                x: 3246,
                z: 3715,
                distance: 3,
                animId: -1,
                spotanimId: -1,
                headicons: 1,
                weaponName: 'Magic shortbow',
                combatTargetType: 'none',
                combatTargetIndex: -1,
                ...player,
            } as BotWorldState['nearbyPlayers'][number];
            const combat = { ...s.player!.combat, inCombat: true, lastDamageTick: s.tick };
            return {
                ...s,
                player: { ...s.player!, combatLevel: 110, combat },
                nearbyNpcs: [{ ...skeleton, targetIndex: 32768 + 1, distance: 1 }],
                combatEvents: [{ ...HIT, tick: s.tick, sourceIndex: skeleton.index }],
                nearbyPlayers: [o],
            } as BotWorldState;
        };
        const beside = (player: object) => {
            const now = state(player);
            return [new PlayerAttack().on(now), playerStyles(now)];
        };
        expect(beside({ weaponName: 'Abyssal whip' })).toEqual([false, []]);
        // A bow in hand says nothing, nor do a block of the skeleton's blow and a bite beside the bot.
        for (const o of [{}, { animId: 424, distance: 1 }, { animId: 829, distance: 1 }])
            expect([o, new PlayerAttack().on(state(o))]).toEqual([o, false]);
        expect(beside({ animId: 426 })).toEqual([true, ['ranged']]);
        expect(beside({ combatTargetType: 'npc', combatTargetIndex: 3, animId: 426, distance: 1 })).toEqual([
            false,
            [],
        ]);
        expect(beside({ combatTargetType: 'player', combatTargetIndex: 99 })).toEqual([true, ['ranged']]);
        expect(beside({ animId: 1658, distance: 1, weaponName: 'Abyssal whip' })).toEqual([true, ['melee']]);
        expect(beside({ animId: 1161 })[0]).toBe(true);
    });

    test('a mage: Protect from Magic; an archer: Protect from Missiles', async () => {
        for (const lag of LAGS) {
            const mage = await fight({ foes: [{ at: NEAR, style: 'magic' }], lag });
            expect([lag, mage.clicks, mage.driver.diedAt]).toEqual([lag, ['Protect from Magic'], null]);
            const archer = await fight({ foes: [{ at: NEAR, style: 'ranged' }], lag });
            expect([lag, archer.clicks, archer.driver.diedAt]).toEqual([lag, ['Protect from Missiles'], null]);
        }
    });

    test('a change of weapon: the other protection, with no off for the first', async () => {
        for (const lag of LAGS) {
            const foes = [{ at: NEAR, style: 'ranged' as const, changes: { after: 12, to: 'melee' as const } }];
            const r = await fight({ foes, lag });
            expect([lag, r.clicks]).toEqual([lag, ['Protect from Missiles', 'Protect from Melee']]);
            expect(r.driver.diedAt).toBeNull();
        }
    });

    test('a lost click is sent again; none undoes one that is only late', async () => {
        for (const lag of LAGS) {
            const r = await fight({ foes: [whip], lag, loses: n => n === 1 });
            expect([lag, r.clicks.length]).toEqual([lag, 2]);
            expect(r.driver.seen.at(-1)!.prayers.prayerPoints).toBeLessThan(80);
            expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(3 + lag);
        }
    });

    test('no points: no click, it eats and runs', async () => {
        const r = await fight({ foes: [whip], points: 0 });
        expect(r.clicks).toEqual([]);
        expect(r.sends.some(x => x.startsWith('Eat'))).toBe(true);
        expect(r.result.code).toBe('attacked');
    });

    test("the rabbit carried for Regicide's guard is no bite", async () => {
        const rabbit = { name: 'Cooked rabbit', id: configId('obj', 'cooked_rabbit')!, heals: 5, count: 3 };
        const r = await fight({ foes: [whip], points: 0, food: rabbit });
        expect(r.driver.lowest).toBeLessThan(50);
        expect(r.sends.filter(x => x.startsWith('Eat'))).toEqual([]);
    });

    test('a box open: the click closes it and the attack is answered as fast', async () => {
        for (const lag of LAGS) {
            const r = await fight({ foes: [whip], lag, edit: boxOpen });
            expect([lag, r.clicks, r.driver.diedAt]).toEqual([lag, ['Protect from Melee'], null]);
            expect(Math.max(...bare(r.driver))).toBeLessThanOrEqual(lag + 1);
        }
    });

    test('runes held: a teleport at level 20 and not before, a hold or not', async () => {
        const items = [
            { name: 'Law rune', count: 1 },
            { name: 'Air rune', count: 5 },
        ];
        for (const lag of LAGS) {
            const foes = [{ ...whip, at: { x: 3240, z: 3692 }, holds: true }];
            const r = await fight({ at: { x: 3240, z: 3690 }, foes, items, magic: 60, lag, seed: 2 });
            expect([lag, r.driver.diedAt, r.driver.at]).toEqual([lag, null, { x: 2757, z: 3478 }]);
            const cast = r.driver.commands.findIndex(c => c.type === 'send' && c.action.type === 'clickComponent');
            expect(cast).toBeGreaterThan(0);
        }
    });

    test('a passer-by with no skull, and a skulled one out of his level range, change nothing', async () => {
        const r = await fight({ foes: [{ at: NEAR, style: 'melee', level: 40 }], combat: 125 }, undefined, 40);
        expect([r.clicks, r.result.status]).toEqual([[], 'done']);
    });

    test("a protection of the failed run's still landing is not clicked again by the flight after it", async () => {
        for (const lag of [2, 3]) {
            const driver = new PvpDriver({ foes: [{ ...whip, faces: true }], lag });
            const reason = 'Protect from Melee on';
            await driver.send({ type: 'togglePrayer', prayerIndex: 14, reason });
            const landing = [{ name: 'Protect from Melee', at: driver.state().tick }];
            await simulate(disengage, {
                driver,
                params: { prayed: ['Protect from Melee'], landing },
                stops: [{ kind: 'ticks', ticks: 12 }],
            });
            const on = driver.seen.map(s => s.prayers.activePrayers[14]);
            expect([lag, on.slice(lag).every(Boolean)]).toEqual([lag, true]);
        }
    });

    test('a walk that leads out ends as itself, not one with a waypoint left in the Wilderness', () => {
        expect(way({})).toBe('goes-on');
        expect(way({ waypoints: [{ x: 3100, z: 3510 }] })).toBe('goes-on');
        expect(way({ waypoints: [{ x: 3100, z: 3700 }] })).toBe('ends');
        expect(way({ to: { x: 3100, z: 3700 } })).toBe('ends');
    });

    test('goes-on: the run goes on once he is shaken off; own-way: the walk is left to the task', async () => {
        const on = await fight({ foes: [whip] }, 'goes-on', 200);
        expect(on.result.status).toBe('done');
        expect(on.driver.diedAt).toBeNull();
        const own = await fight({ foes: [whip] }, 'own-way', 60);
        expect(own.driver.commands.some(c => c.type === 'send' && c.action.type === 'walkTo')).toBe(false);
        expect(own.clicks).toEqual(['Protect from Melee']);
    });

    test('the protection left on is told to the next run', async () => {
        const r = await fight({ foes: [whip] });
        expect(r.driver.seen.at(-1)!.tick - r.driver.hits.at(-1)!.tick).toBeGreaterThanOrEqual(PLAYER_QUIET_TICKS - 1);
        expect(r.driver.seen.at(-1)!.prayers.activePrayers[14]).toBe(false);
    });
});

const of = (weaponName: string) => weaponStyle({ weaponName });
test('weaponStyle reads what he holds', () => {
    for (const n of ['Magic shortbow', 'Crossbow', 'Rune knife(p)', 'Adamnt thrownaxe', 'Black dart'])
        expect(of(n)).toBe('ranged');
    for (const n of ['Staff of saradomin', 'Mystic fire staff', 'Air battlestaff']) expect(of(n)).toBe('magic');
    for (const n of ['Abyssal whip', 'Dragon dagger(p++)', 'Rune battleaxe', 'Unarmed']) expect(of(n)).toBe('melee');
});

/** A flee from the edge of the Wilderness with an attacker beside the bot. */
const fleeTo = async (to: { x: number; z: number }) => {
    const driver = new PvpDriver({
        at: { x: 3105, z: 3560 },
        foes: [{ at: { x: 3106, z: 3561 }, style: 'melee' }],
    });
    const params = { to, wilderness: true, flee: true, tolerance: 4 };
    const r = await simulate(travel as unknown as TaskDef, { driver, params, stops: [{ kind: 'ticks', ticks: 200 }] });
    return { ...r.result, at: driver.at };
};

test('travel to a place outside the Wilderness goes on to it after an attack; one that leads in ends', async () => {
    const out = await fleeTo({ x: 3094, z: 3492 });
    expect([out.status, out.reason]).toEqual(['done', expect.stringContaining('arrived')]);
    const into = await fleeTo({ x: 3105, z: 3700 });
    expect([into.status, into.code]).toEqual(['failed', 'attacked']);
    expect(into.at.z).toBeLessThan(3560);
});
