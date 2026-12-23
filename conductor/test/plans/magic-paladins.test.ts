// magic-paladins: what it casts with the runes held, how many Chaos runes it steals for that, and where it goes on from a
// restart in the middle of any step.
import { describe, expect, test } from 'bun:test';
import { PRAYERS } from '../../actions/prayer';
import { paceMemory, type PaceSpec } from '../../lib/pace';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import { xpForLevel } from '../../lib/xp';
import plan, { boltsCertain, chaosNeeded, nextCast } from '../../plans/magic-paladins';
import thieving, { PICKPOCKET_NPCS } from '../../tasks/thieving';
import combat from '../../tasks/combat';
import { simulate, simulatePlan } from '../simulate';
import { type World, world } from '../world';

const AIR = 'Staff of air' as const;
const FIRE = 'Staff of fire' as const;
const PROTECT = 'Protect from Melee';
type Held = Parameters<typeof nextCast>[0];
const held = (h: Partial<Held>): Held => ({ mind: 0, chaos: 0, air: 0, fire: 0, staves: [AIR], ...h });

const view = (w: World, last: string | null = null, ran: string[] = []) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: ran.includes(p.name) ? 1 : 0 }])) as never,
        last: (last === null ? null : { phase: last, status: 'done', reason: '' }) as never,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
type Args = [World, (string | null)?, string[]?];
const goes = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const pick = (...a: Args) => goes(view(...a));
const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const paramsOf = (name: string, w: World) => {
    const { params } = phaseOf(name);
    return typeof params === 'function' ? params(view(w)) : params;
};

const HALL = { x: 2585, z: 3289, level: 1 };
const BANK = { x: 2618, z: 3332 };
const AUBURY = { x: 3253, z: 3402 };
/** The public account: both staffs, the runes bought at Aubury's, 32 Hitpoints and Defence 1. */
const kit = world()
    .player({ at: BANK, hp: 32, maxHp: 32, combatLevel: 71 })
    .skill('Thieving', 99)
    .skill('Prayer', 47)
    .skill('Magic', 1, 0)
    .inv('Coins', 9_000)
    .inv('Mind rune', 15)
    .inv('Air rune', 330)
    .inv('Fire rune', 300)
    .inv(AIR, 1, { id: 1381 })
    .inv(FIRE, 1, { id: 1387 });
const fed = (w: World, n = 12) => w.inv('Salmon', n, { id: 329 });
const inHall = (w: World) => w.player({ at: HALL });
const magic = (w: World, level: number) => w.skill('Magic', level, xpForLevel(level));
const chaos = (w: World, n: number) => w.inv('Chaos rune', n, { id: 562 });
const points = (w: World, prayerPoints: number) => {
    const s = w.build();
    return world({ ...s, prayers: { ...s.prayers, prayerPoints } });
};
const on = (w: World) => {
    const s = w.build();
    const activePrayers = PRAYERS.map(p => p === 'Protect from Melee');
    return world({ ...s, prayers: { ...s.prayers, activePrayers } });
};
const account = points(kit, 47);
const boltEnds = (w: World) => phaseOf('fire-bolt-staff-air').until!(view(w.equipment({ name: AIR, id: 1381 })));
const beside = (w: World, at: { x: number; z: number; level?: number }) => w.player({ at }).otherPlayer('Zezima');
const hit = (w: World) => w.npcBeside('Paladin', { attacking: true, combatLevel: 62 }).player({ inCombat: true });

/** Not begun, with the bank as the route's record has it. */
const fromBank = (w: World, bank: Record<string, number>) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])) as never,
        last: null,
        bank: new Map(Object.entries({ Coins: 0, Salmon: 40, ...bank })),
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });

test('with no staff and too little Air, pack and bank together, it ends before the walk to Ardougne', () => {
    const bare = world()
        .player({ at: { x: 2809, z: 3441 } })
        .skill('Magic', 1, 0);
    const ends = (bank: Record<string, number>) => plan.deadEnds!['no-cast']!(fromBank(bare, bank));
    const first = (bank: Record<string, number>) =>
        plan.phases.find(p => !p.when || p.when(fromBank(bare, bank)))?.name;
    expect(ends({ 'Mind rune': 15, 'Air rune': 19 })).toBe(true);
    expect(first({ 'Mind rune': 15, 'Air rune': 19 })).toBe('no-kit');
    expect(ends({ 'Mind rune': 15, 'Air rune': 19, [AIR]: 1 })).toBe(false);
    expect(first({ 'Mind rune': 15, 'Air rune': 19, [AIR]: 1 })).toBe('pack');
});

describe('magic-paladins: the casts', () => {
    test('the Mind runes first, then Wind Bolt, then Fire Bolt from 35', () => {
        const all = held({ mind: 15, chaos: 99, air: 300, fire: 300 });
        expect(nextCast(all, 1)?.spell).toBe('Wind Strike');
        expect(nextCast(all, 13)?.spell).toBe('Fire Strike');
        expect(nextCast({ ...all, mind: 0 }, 17)?.spell).toBe('Wind Bolt');
        expect(nextCast(all, 35)?.spell).toBe('Fire Bolt');
        expect(nextCast({ ...all, mind: 0 }, 16)).toBeUndefined();
    });

    test('a Fire Bolt takes whichever staff has the other rune, the worn one first', () => {
        const both = held({ chaos: 9, staves: [AIR, FIRE] });
        expect(nextCast({ ...both, fire: 4, air: 3 }, 35)).toEqual({ spell: 'Fire Bolt', staff: AIR });
        expect(nextCast({ ...both, fire: 4, air: 3, staves: [FIRE, AIR] }, 35)?.staff).toBe(FIRE);
        expect(nextCast({ ...both, fire: 3, air: 3 }, 35)).toEqual({ spell: 'Fire Bolt', staff: FIRE });
        expect(nextCast({ ...both, fire: 3, air: 2 }, 35)).toEqual({ spell: 'Wind Bolt', staff: AIR });
    });

    test('a Wind spell takes the Staff of air, sparing the Air runes', () => {
        const both = held({ mind: 1, air: 9, staves: [FIRE, AIR] });
        expect(nextCast(both, 1)).toEqual({ spell: 'Wind Strike', staff: AIR });
        expect(nextCast({ ...both, staves: [FIRE] }, 1)?.staff).toBe(FIRE);
        expect(nextCast({ ...both, air: 0, staves: [FIRE] }, 1)).toBeUndefined();
        expect(nextCast({ ...both, staves: [] }, 1)).toEqual({ spell: 'Wind Strike' });
    });

    test('the Chaos runes to steal follow from the runes held', () => {
        const start = held({ mind: 15, air: 330, fire: 300, staves: [AIR, FIRE] });
        const [full, bare] = [chaosNeeded(start, 0)!, chaosNeeded(held({ mind: 15 }), 0)!];
        expect(full).toBeWithin(115, 135);
        // no Fire runes: Wind Bolt all the way
        expect(bare).toBeWithin(180, 205);
        expect(chaosNeeded(held({ mind: 15, fire: 200 }), 0)).toBeWithin(full, bare);
        expect(chaosNeeded(start, xpForLevel(66))).toBe(0);
    });

    test('no number of Chaos runes helps with nothing for the first levels, or no air', () => {
        expect(chaosNeeded(held({ mind: 0 }), 0)).toBeNull();
        expect(chaosNeeded(held({ mind: 15, air: 25, staves: [] }), 0)).toBeNull();
    });
});

describe('magic-paladins: Magic 17 before the first pocket', () => {
    test('15 Mind runes reach it though every strike splashes, with the Fire runes or a Staff of fire', () => {
        const both: Held['staves'] = [AIR, FIRE];
        expect(boltsCertain(held({ mind: 15, fire: 141, air: 31, staves: both }), 0)).toBe(true);
        expect(boltsCertain(held({ mind: 14, fire: 9 }), 0)).toBe(true);
        expect(boltsCertain(held({ mind: 13, fire: 141 }), 0)).toBe(false);
        // Wind Strikes alone take 17
        expect(boltsCertain(held({ mind: 15 }), 0)).toBe(false);
        expect(boltsCertain(held({ mind: 17 }), 0)).toBe(true);
        expect(boltsCertain(held({}), xpForLevel(17))).toBe(true);
    });

    test('not certain, the Mind runes are cast before a pocket is picked, and ending short it stops there', () => {
        const few = fed(inHall(account)).inv('Mind rune', 10);
        expect(pick(few)).toBe('wind-strike-staff-air');
        const out = magic(few, 14).inv('Mind rune', 0);
        expect(pick(out)).toBe('no-cast');
        expect(plan.deadEnds!['no-cast']!(view(out))).toBe(true);
        expect(pick(magic(few, 17).inv('Mind rune', 0))).toBe('steal');
    });
});

describe('magic-paladins: the steps', () => {
    test('from Aubury: food for the mountain, the walk, the pack, then the pockets', () => {
        const at = account.player({ at: AUBURY });
        expect(pick(at)).toBe('crossing-food');
        // the Varrock bank had none: it walks all the same
        expect(pick(at, 'crossing-food', ['crossing-food'])).toBe('to-ardougne');
        expect(pick(fed(at))).toBe('to-ardougne');
        expect(pick(account.player({ at: { x: 3094, z: 3492 } }))).toBe('crossing-food');
        expect(pick(fed(account))).toBe('pack');
        expect(pick(fed(account), 'pack', ['pack'])).toBe('steal');
    });

    // As agility-99 leaves the public account: nothing worn or held, the staffs, runes and fish in the bank.
    test('started bare, both bank stops take the staffs and every rune, and the first cast wields the staff', () => {
        const bare = world()
            .player({ at: { x: 3094, z: 3492 }, hp: 32, maxHp: 32, combatLevel: 71 })
            .skill('Thieving', 99)
            .skill('Prayer', 47)
            .skill('Magic', 1, 0);
        expect(pick(bare)).toBe('crossing-food');
        for (const stop of ['crossing-food', 'pack', 'restock']) {
            const { withdraw } = paramsOf(stop, bare) as { withdraw: { item?: string; upTo?: boolean }[] };
            const taken = withdraw.filter(x => x.upTo).map(x => x.item);
            expect(taken).toEqual(['Mind rune', 'Chaos rune', 'Air rune', 'Fire rune', AIR, FIRE]);
        }
        expect(paramsOf('wind-strike-staff-air', bare)).toMatchObject({ weapon: AIR });
    });

    test('steals to the count and some over, then casts to the last rune before it steals again', () => {
        const w = fed(inHall(account));
        const need = chaosNeeded(held({ mind: 15, air: 330, fire: 300, staves: [AIR, FIRE] }), 0)!;
        const until = (n: number) => phaseOf('steal').until!(view(chaos(w, n)));
        expect([until(need), until(need + 6)]).toEqual([false, true]);
        expect(pick(chaos(w, need - 1))).toBe('steal');
        expect(pick(chaos(w, need))).toBe('wind-strike-staff-air');
        // splashes: short of the count again in the middle of the casts
        const bolts = magic(w.inv('Mind rune', 0), 40).inv('Chaos rune', 20, { id: 562 });
        expect(pick(bolts, 'fire-bolt-staff-air')).toBe('fire-bolt-staff-air');
        expect(pick(bolts, 'steal')).toBe('steal');
    });

    test('a spell or staff that stops being the best ends its phase', () => {
        const w = magic(fed(inHall(account)).inv('Mind rune', 0).inv('Chaos rune', 90, { id: 562 }), 40);
        expect(boltEnds(w)).toBe(false);
        expect(boltEnds(w.inv('Fire rune', 3))).toBe(true);
        expect(boltEnds(fed(w, 1))).toBe(true);
    });

    test('every cast is flicked, and with no points left the altar comes first, out of the fight before that', () => {
        const w = chaos(fed(inHall(account)), 140);
        for (const c of ['wind-strike-staff-air', 'fire-bolt-staff-fire'])
            expect(paramsOf(c, w)).toMatchObject({ flick: 'Protect from Melee', keepPrayersOn: 'next-fight' });
        expect(pick(points(w, 5))).toBe('wind-strike-staff-air');
        expect(pick(points(w, 4))).toBe('pray');
        expect(pick(points(fed(account), 0), 'pack', ['pack'])).toBe('pray');
        expect(pick(points(hit(w), 0))).toBe('leave-hall');
        const until = phaseOf('wind-strike-staff-air').until!;
        expect([until(view(points(w, 5))), until(view(points(w, 4)))]).toEqual([false, true]);
    });

    test('with fewer points than the casts take it prays on the way in, not in the middle of them', () => {
        expect(pick(points(fed(account), 24), 'pack', ['pack'])).toBe('pray');
        expect(pick(points(fed(account), 25), 'pack', ['pack'])).toBe('steal');
        expect(pick(points(magic(fed(account), 66), 0), 'pack', ['pack'])).not.toBe('pray');
        expect(pick(points(fed(inHall(account)), 24))).toBe('steal');
    });

    test('the prayer stays up between casts, and goes off before a walk, a bank or a pocket, never in a fight', () => {
        const w = chaos(fed(inHall(account)), 140);
        expect(pick(on(w))).toBe('wind-strike-staff-air');
        expect(pick(on(chaos(w, 3)))).toBe('prayer-off');
        expect(pick(on(magic(w, 66)))).toBe('prayer-off');
        expect(pick(on(fed(w, 1)))).toBe('prayer-off');
        expect(pick(on(account))).toBe('prayer-off');
        expect(pick(on(magic(hit(w), 66)))).toBe('leave-hall');
    });

    test('robs no stall and opens no shop, which is what turns a Paladin on a thief', () => {
        expect(new Set(plan.phases.map(p => p.task.name))).toEqual(
            new Set(['travel', 'prayer', 'interact', 'bank', 'combat', 'thieving', 'wait']),
        );
        expect(PICKPOCKET_NPCS.paladin).toEqual({ level: 70, damage: 3, stun: 8 });
        expect(thieving.params.safeParse(phaseOf('steal').params).success).toBe(true);
    });
});

/** What a Fire Bolt phase is held to here. */
const specAt = (at: { x: number; z: number; level?: number }) =>
    phaseOf('fire-bolt-staff-air').pace!(view(kit.player({ at })));

/** Every room slow, at a third of its pace. */
const outpaced = () => ({ why: 'slow' as const, measured: 52, ticks: 300, others: 1, at: 0 });

describe('magic-paladins: in company', () => {
    const GIANTS = { x: 3107, z: 9834 };
    const NORTH = { x: 2584, z: 3304, level: 1 };
    const ready = chaos(fed(account), 140);
    /** The last cast phase failed. */
    const stuck = (w: World, status = 'failed') =>
        plan.phases.find(p => p.when!({ ...view(w), last: { phase: CAST, status, reason: '' } as never }))?.name;
    const CAST = 'wind-strike-staff-air';

    test('every Paladin in others\u2019 fights: the runes go to the next room, the giants, and round again', () => {
        expect(stuck(beside(ready, HALL))).toBe('to-north');
        expect(stuck(beside(ready, NORTH))).toBe('to-giants');
        expect(stuck(beside(ready, GIANTS))).toBe('to-hall');
    });

    test('crowded out of the hall and the north room, it walks to the giants with the prayer off and points left', async () => {
        const armed = beside(ready.inv(AIR, 0).equipment({ name: AIR, id: 1381 }), NORTH);
        // the hall's is still on at the door of the north room: the run there takes it over
        expect(pick(on(armed), 'to-north')).toBe(CAST);

        // free as it comes in, then in a rival's fight
        const s = armed.build();
        const paladin = (inCombat: boolean) =>
            armed.npcBeside('Paladin', { inCombat, combatLevel: 62, options: ['Attack', 'Pickpocket'] }).build();
        const index = PRAYERS.indexOf(PROTECT);
        const r = await simulate(combat, {
            params: paramsOf(CAST, armed),
            timeline: Array.from({ length: 11 }, (_, i) => ({
                ...paladin(i > 1),
                tick: s.tick + i,
                prayers: { ...on(armed).build().prayers, prayerLevel: 47 },
            })),
            react: a =>
                a.type === 'togglePrayer'
                    ? now => {
                          const activePrayers = now.prayers.activePrayers.map((was, i) => was !== (i === index));
                          return { ...now, prayers: { ...now.prayers, activePrayers } };
                      }
                    : undefined,
            stops: [{ kind: 'ticks', ticks: 1_000 }],
        });
        expect(r.result.status).toBe('failed');
        const after = r.driver.state();
        expect(after.prayers.activePrayers.some(Boolean)).toBe(false);
        expect(after.prayers.prayerPoints).toBeGreaterThan(5);
        expect(stuck(world(after))).toBe('to-giants');
    });

    test('over the mountain to the giants only with food: from the bank when the pack is short, not at all with none', () => {
        const fish = (n: number, w = beside(fed(chaos(account, 140), n), NORTH)) => w;
        const failed = { phase: CAST, status: 'failed', reason: '' } as never;
        const from = (w: World, salmon: number | undefined, last: object = failed) =>
            goes({
                ...view(w),
                last: last as never,
                bank: item => (salmon === undefined ? undefined : typeof item === 'object' ? salmon : 0),
                lastDone: (...names) =>
                    names.includes((last as { phase: string; status: string }).phase) && last !== failed,
            });
        for (const n of [2, 3, 5]) {
            expect(from(fish(n), 40)).toBe('giants-food');
            expect(from(fish(n), undefined)).toBe('giants-food');
            expect(from(fish(n), 0)).toBe(CAST);
        }
        // a room only slow asks for the same food
        const slowly = (n: number) =>
            goes({ ...view(magic(fish(n), 45), 'fire-bolt-staff-air'), bank: () => 40, outpaced });
        expect([slowly(2), slowly(5), slowly(6)]).toEqual(['giants-food', 'giants-food', 'to-giants']);
        expect(from(fish(6), 0)).toBe('to-giants');
        const fetched = { phase: 'giants-food', status: 'done', reason: '' };
        expect(from(fed(chaos(account, 140), 20), 20, fetched)).toBe('to-giants');
        expect(from(fed(chaos(account, 140), 4), 0, fetched)).not.toBe('to-giants');
    });

    test('a cast that failed under attack, for low HP, is no crowd', () => {
        const w = beside(ready, HALL)
            .npcBeside('Paladin', { attacking: true, combatLevel: 62 })
            .player({ inCombat: true });
        expect(stuck(w)).toBe(CAST);
    });

    test('a cast that failed with nobody about, or ended done, is cast again where it stands', () => {
        expect(stuck(ready.player({ at: HALL }))).toBe(CAST);
        expect(stuck(beside(ready, HALL), 'done')).toBe(CAST);
    });

    describe('a half-full room, where a Paladin still comes free now and then', () => {
        const NEXT = 'fire-bolt-staff-air';
        /** Magic 45 with runes in the pack, and the rooms other players hold with the Magic XP a tick made there. */
        const slow = (
            at: { x: number; z: number; level?: number },
            rooms: Record<string, number>,
            w = magic(ready, 45),
        ) => ({
            ...view(w.player({ at }), NEXT),
            outpaced: (spec: PaceSpec) => {
                const room = Object.keys(rooms).find(r => spec.key.includes(r));
                return room && spec.key.endsWith('Fire Bolt')
                    ? { why: 'slow' as const, measured: rooms[room]!, ticks: 300, others: 1, at: 0 }
                    : undefined;
            },
        });
        const ends = (v: PlanView) => phaseOf(NEXT).until!(v);

        test('the hall is left for the north room, and that for the giants while the walk there pays', () => {
            expect(ends(slow(HALL, {}))).toBe(false);
            expect(ends(slow(HALL, { hall: 52 }))).toBe(true);
            expect(goes(slow(HALL, { hall: 52 }))).toBe('to-north');
            expect(goes(slow(NORTH, { hall: 52 }))).toBe(NEXT);
            expect(goes(slow(NORTH, { hall: 52, north: 52 }))).toBe('to-giants');
        });

        test('close to 66 the walk to the giants costs more than it saves', () => {
            const late = magic(ready, 63);
            expect(goes(slow(NORTH, { hall: 52, north: 52 }, late))).toBe(NEXT);
            expect(goes(slow(HALL, { hall: 52, north: 52 }, late))).toBe(NEXT);
            expect(goes(slow(HALL, { hall: 52 }, late))).toBe('to-north');
        });

        test('never back and forth: with both rooms slow no walk leads from one to the other and back', () => {
            for (const level of [45, 55, 63]) {
                const w = magic(ready, level);
                const rooms = { hall: 52, north: 52 };
                expect(goes(slow(NORTH, rooms, w))).not.toBe('to-hall');
                expect(goes(slow(GIANTS, rooms, w))).toBe(NEXT);
            }
        });

        test('a crowd found on one spell does not send another away', () => {
            const strike = {
                ...slow(NORTH, {}),
                outpaced: (spec: PaceSpec) =>
                    spec.key === 'paladins north: Fire Strike' || spec.key === 'paladins hall: Fire Strike'
                        ? { why: 'slow' as const, measured: 30, ticks: 300, others: 1, at: 0 }
                        : undefined,
            };
            expect(ends(strike)).toBe(false);
            expect(goes(strike)).toBe(NEXT);
        });

        test('back from the giants, taken too, each room is cast in again and left on what is seen there now', () => {
            const crowd = { why: 'slow' as const, measured: 52, ticks: 300, others: 1, at: Date.now() };
            const keys = [HALL, NORTH].map(at => specAt(at)!.key);
            const memory = paceMemory({ spots: {}, crowds: Object.fromEntries(keys.map(k => [k, crowd])) });
            const w = magic(points(chaos(fed(kit), 140), 47), 45).otherPlayer('Zezima');
            const runs = new Map<string, number>([['pack', 1]]);
            let last: { phase: string; status: string; reason: string } | null = null;
            let at: { x: number; z: number; level?: number } = GIANTS;
            const now = (): PlanView => ({
                ...view(w.player({ at })),
                last: last as never,
                runs: name => runs.get(name) ?? 0,
                lastFailed: () => false,
                lastDone: (...names) => last?.status === 'done' && names.includes(last.phase),
                outpaced: spec => memory.crowd(spec.key),
            });
            /** What it does next, done or failed, as the runner notes it. */
            const plays = (status = 'done', to?: typeof at) => {
                const name = goes(now())!;
                if (phaseOf(name).forgetsPace) memory.forget();
                runs.set(name, (runs.get(name) ?? 0) + 1);
                last = { phase: name, status, reason: '' };
                at = to ?? at;
                return name;
            };
            let tick = 0;
            /** 350 ticks of casts here at a third of the pace, a rival at a Paladin. */
            const slowHere = () => {
                memory.begin(specAt(at));
                for (let i = 0; i < 350; i++) {
                    const s = world(
                        w
                            .player({ at })
                            .skill('Magic', 45, 70_000 + tick * 52)
                            .build(),
                    )
                        .tick(++tick)
                        .npcBeside('Paladin', { index: 9, inCombat: true })
                        .build();
                    const rival = { combatTargetType: 'npc' as const, combatTargetIndex: 9 };
                    memory.observe({ ...s, nearbyPlayers: s.nearbyPlayers.map(o => ({ ...o, ...rival })) });
                }
                memory.begin(undefined);
            };
            const ran = [plays('failed'), plays('done', HALL)];
            expect(ends(now())).toBe(false);
            ran.push(plays());
            slowHere();
            expect(ends(now())).toBe(true);
            ran.push(plays('done', NORTH));
            expect(ends(now())).toBe(false);
            ran.push(plays());
            slowHere();
            // the giants were taken: it stays with what this room pays, and goes only when it pays nothing
            expect(ends(now())).toBe(false);
            ran.push(plays('failed'), plays('done', GIANTS));
            expect(ran).toEqual([NEXT, 'to-hall', NEXT, 'to-north', NEXT, NEXT, 'to-giants']);
        });

        test('a crowd remembered from before the run still sends it past a room, until it has been to the giants', () => {
            expect(goes(slow(NORTH, { hall: 52, north: 52 }))).toBe('to-giants');
            for (const name of ['to-hall', 'to-ardougne']) expect(phaseOf(name).forgetsPace).toBe(true);
            for (const name of ['to-north', 'to-giants', 'restock', 'pack'])
                expect(phaseOf(name).forgetsPace).toBeUndefined();
        });

        test('not in the middle of a fight, and not again when the walk there failed', () => {
            expect(ends(slow(HALL, { hall: 52 }, hit(magic(ready, 45).player({ at: HALL }))))).toBe(false);
            const barred = {
                ...slow(HALL, { hall: 52 }),
                lastFailed: (...names: string[]) => names.includes('to-north'),
            };
            expect(ends(barred)).toBe(false);
            expect(goes(barred)).toBe(NEXT);
        });

        test('each room is measured by its own spell, the giants not at all', () => {
            expect(specAt(HALL)).toMatchObject({ key: 'paladins hall: Fire Bolt', slow: { window: 300, lost: 120 } });
            expect(specAt(NORTH)).toMatchObject({ key: 'paladins north: Fire Bolt', area: { z: 3304 } });
            expect(specAt(GIANTS)).toBeUndefined();
        });
    });

    test('casts to the last rune in each place, also after a restart there', () => {
        const few = chaos(ready, 9);
        const at = (spot: { x: number; z: number; level?: number }) => paramsOf(CAST, few.player({ at: spot }));
        expect(at(NORTH)).toMatchObject({ target: 'Paladin', area: { z: 3304 }, lone: true });
        expect(at(GIANTS)).toMatchObject({ target: 'Hill giant', area: { z: 9834 }, lone: true });
        expect(pick(few.player({ at: NORTH }), 'to-north')).toBe(CAST);
        expect(pick(few.player({ at: GIANTS }))).toBe(CAST);
    });

    test('out of runes or food among the giants it goes back to steal, by a bank for food', () => {
        const spent = magic(ready, 40).inv('Mind rune', 0).inv('Chaos rune', 0).player({ at: GIANTS });
        expect(pick(spent)).toBe('to-ardougne');
        expect(pick(fed(hit(spent)))).toBe('leave-giants');
        expect(pick(fed(ready, 1).player({ at: GIANTS }))).toBe('crossing-food');
        expect(pick(fed(ready, 1).player({ at: GIANTS }), 'crossing-food', ['crossing-food'])).toBe('to-ardougne');
    });

    test('one number says when it stays, restocks and goes: the fish it stays with do not send it to a bank', () => {
        const casts = (n: number, at: typeof GIANTS) => pick(fed(chaos(account, 140), n).player({ at }));
        for (const at of [GIANTS, HALL, NORTH]) for (const n of [2, 3, 12]) expect(casts(n, at)).toBe(CAST);
        expect(casts(1, GIANTS)).toBe('crossing-food');
        expect(phaseOf('restock').when!(view(fed(account, 1)))).toBe(true);
        expect(phaseOf('restock').when!(view(fed(account, 2)))).toBe(false);
    });

    test('back over the mountain from taken giants with food too: Edgeville first when the pack is short', () => {
        expect(stuck(beside(fed(chaos(account, 140), 5), GIANTS))).toBe('crossing-food');
        expect(stuck(beside(fed(chaos(account, 140), 6), GIANTS))).toBe('to-hall');
    });

    test('at 66 among the giants it banks at Edgeville and is done there', () => {
        const done = magic(ready, 66).player({ at: GIANTS });
        expect(pick(done)).toBe('end-bank-east');
        const bare = world().player({ at: { x: 3094, z: 3492 }, hp: 32, maxHp: 32 });
        expect(plan.until!(view(magic(bare, 66)))).toBe(true);
    });
});

describe('magic-paladins: a restart, or a fight, in the middle', () => {
    test('on the mountain it walks on, and in the hall it goes on with what is held', () => {
        expect(pick(fed(account.player({ at: { x: 2870, z: 3480 } })))).toBe('to-ardougne');
        const w = fed(inHall(account));
        expect(pick(chaos(w, 40))).toBe('steal');
        expect(pick(chaos(w, 140))).toBe('wind-strike-staff-air');
        expect(pick(inHall(account))).toBe('pack');
    });

    test('attacked with runes to cast it casts, and leaves the fight before a bank or a pocket', () => {
        const w = fed(hit(inHall(account)));
        expect(pick(chaos(w, 3))).toBe('wind-strike-staff-air');
        const spent = magic(w.inv('Mind rune', 0), 40);
        expect(pick(spent)).toBe('leave-hall');
        expect(paramsOf('leave-hall', w)).toMatchObject({ flee: true, to: { x: 2572, level: 1 } });
        expect(pick(chaos(fed(hit(inHall(account)), 1), 140))).toBe('leave-hall');
        expect(pick(magic(chaos(w, 9), 66))).toBe('leave-hall');
    });

    test('low on food it restocks', () => {
        expect(pick(chaos(fed(account, 1), 50), 'steal', ['pack'])).toBe('restock');
    });

    test('at 66 it banks everything, and only then is it done', () => {
        const at66 = magic(account, 66);
        expect(pick(at66)).toBe('end-bank');
        expect(plan.until!(view(at66))).toBe(false);
        // no coins, but runes left over
        expect(plan.until!(view(chaos(at66.inv('Coins', 0), 11)))).toBe(false);
        const empty = magic(world().player({ at: BANK, hp: 32, maxHp: 32 }), 66);
        expect(plan.until!(view(empty))).toBe(true);
        expect(plan.until!(view(magic(world().player({ at: HALL }), 66)))).toBe(false);
    });

    test('with no way to a first spell it says so once the bank was looked in', async () => {
        const w = fed(points(world(), 47).player({ at: BANK, hp: 32, maxHp: 32, combatLevel: 71 }))
            .skill('Thieving', 99)
            .skill('Prayer', 47)
            .skill('Magic', 1, 0)
            .inv(AIR, 1, { id: 1381 });
        const dead = plan.deadEnds!['no-cast']!;
        expect(dead(view(w))).toBe(false);
        expect(dead(view(w, 'pack', ['pack']))).toBe(true);
        const r = await simulatePlan(
            { ...plan, phases: plan.phases.filter(p => p.name !== 'pack'), deadEnds: { 'no-cast': () => true } },
            { timeline: [w.build()], stops: [{ kind: 'ticks', ticks: 50 }] },
        );
        expect(r.result.status).not.toBe('done');
        expect(r.runs.map(x => x.phase)).not.toContain('steal');
    });
});
