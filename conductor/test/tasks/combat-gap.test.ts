// combat `lootInGap`: the next target is attacked at once, and the last kill's drop is taken between two swings of that fight.
import { describe, expect, test } from 'bun:test';
import combat from '../../tasks/combat';
import { BONES, FightDriver, type FightOptions, type Foe } from '../fight-world';
import { simulate } from '../simulate';
import { world } from '../world';

const SPOT = { x: 3231, z: 3295 };
const base = world().player({ at: SPOT }).skill('Attack', 1, 0).combatStyle(0);
const PARAMS = { target: 'Chicken', area: { ...SPOT, radius: 12 }, loot: ['Feather', 'Herb'] };
const FIRST = 5;
const NEXT = 6;
const first = (more: Partial<Foe> = {}): Foe => ({ index: FIRST, x: SPOT.x + 1, z: SPOT.z, hp: 2, ...more });
const next = (dx: number, more: Partial<Foe> = {}): Foe => ({ index: NEXT, x: SPOT.x + dx, z: SPOT.z, hp: 8, ...more });

const run = async (
    foes: Foe[],
    { params = {}, ticks = 60, ...opts }: FightOptions & { params?: object; ticks?: number },
) => {
    const driver = new FightDriver(base, SPOT, foes, opts);
    const r = await simulate(combat, {
        params: { ...PARAMS, lootInGap: true, ...params },
        driver,
        stops: [{ kind: 'ticks', amount: ticks } as never],
    });
    return { ...r, driver };
};
/** The gaps between the bot's swings at one NPC, in ticks. */
const pace = (d: FightDriver, index: number) => {
    const at = d.swings.filter(w => w.index === index).map(w => w.tick);
    return at.slice(1).map((t, i) => t - at[i]!);
};

/** The NPCs attacked, in order, each run of one once. */
const attacked = (d: FightDriver) =>
    d.commands
        .flatMap(c => (c.type === 'send' && c.action.type === 'interactNpc' ? [c.action.npcIndex] : []))
        .filter((n, i, all) => n !== all[i - 1]);

/** What a run did, to set beside another's. */
const did = ({ swings, taken, buried }: FightDriver) => ({ swings, taken, buried });
const never = () => false;

// Slayer's rule for a full pack: a fish is given up for a herb, never for a feather.
const FULL = { food: ['Lobster'], eatBelow: 0.3, lootMakeRoom: 'eat', roomFor: ['Herb'], roomFood: 1 };
const packed = (lobsters: number) => [
    ...Array<string>(28 - lobsters).fill('Vial'),
    ...Array<string>(lobsters).fill('Lobster'),
];

describe('combat: lootInGap', () => {
    test('off, the next swing waits for the drop and its pickup', async () => {
        const { driver } = await run([first({ drop: ['Feather'] }), next(3)], { params: { lootInGap: false } });
        expect(driver.taken).toHaveLength(1);
        expect(driver.gapAfter(FIRST)).toBeGreaterThan(5);
    });

    // The bot stands beside the first; the next one's tile sets how far the fight stands from the drop.
    for (const [where, dx] of [
        ['under the bot', 2],
        ['two tiles away', 4],
        ['behind the monster', -2],
    ] as const)
        test(`a drop ${where} is taken in a gap, and no swing comes late`, async () => {
            const { driver } = await run([first({ drop: ['Feather'] }), next(dx)], {});
            expect(driver.gapAfter(FIRST)).toBe(4);
            expect(driver.taken).toHaveLength(1);
            expect(pace(driver, NEXT)).toEqual([4, 4, 4, 4, 4, 4, 4]);
            expect(driver.taken[0]!.tick).toBeLessThan(driver.swings.at(-1)!.tick);
        });

    test('a drop five tiles from the next fight is left until that fight is over, then taken', async () => {
        const foes = [first({ x: SPOT.x - 1, drop: ['Feather'] }), next(5, { hp: 3 })];
        const { driver } = await run(foes, {});
        expect(driver.gapAfter(FIRST)).toBeLessThanOrEqual(5);
        expect(pace(driver, NEXT)).toEqual([4, 4]);
        expect(driver.taken[0]!.tick).toBeGreaterThan(driver.swings.at(-1)!.tick);
        expect(driver.lying).toEqual([]);
    });

    test('a next monster far off is not gone on to: the drop is waited for', async () => {
        const { driver } = await run([first({ drop: ['Feather'] }), next(9)], {});
        expect(driver.taken[0]!.tick).toBeLessThan(driver.swings.find(w => w.index === NEXT)!.tick);
    });

    test('two items take two gaps', async () => {
        const { driver } = await run([first({ drop: ['Feather', 'Herb'] }), next(2)], {});
        expect(driver.taken.map(t => t.name).sort()).toEqual(['Feather', 'Herb']);
        expect(pace(driver, NEXT)).toEqual([4, 4, 4, 4, 4, 4, 4]);
    });

    test('bones are taken and buried in gaps, with no swing late', async () => {
        const { driver } = await run([first({ drop: [BONES] }), next(2)], {
            params: { buryBones: true, bones: [BONES] },
        });
        expect(driver.buried).toHaveLength(1);
        expect(driver.lying).toEqual([]);
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(pace(driver, NEXT)).toEqual([4, 4, 4, 4, 4, 4, 4]);
    });

    test('one drop at a time is owed: the second kill waits while the first drop still lies there', async () => {
        const foes = [
            first({ x: SPOT.x - 1, drop: ['Feather'] }),
            next(5, { hp: 2, drop: ['Herb'] }),
            { index: 7, x: SPOT.x + 7, z: SPOT.z, hp: 4 },
        ];
        const { driver } = await run(foes, {});
        const third = driver.swings.find(w => w.index === 7)!.tick;
        // The first drop is taken while the second monster is dying, not after its drop shows.
        expect(driver.taken[0]!.tick - driver.swings.findLast(w => w.index === NEXT)!.tick).toBeLessThanOrEqual(5);
        expect(driver.taken).toHaveLength(2);
        expect(driver.taken.every(t => t.tick < third)).toBe(true);
    });

    test('a full pack does not hold the next fight up', async () => {
        const pack = Array<string>(28).fill('Vial');
        const { driver } = await run([first({ drop: ['Herb'] }), next(2)], { pack });
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(driver.taken).toEqual([]);
        expect(pace(driver, NEXT)).toEqual([4, 4, 4, 4, 4, 4, 4]);
    });

    test('a full pack: the herb is owed, a fish makes room for it before the third fight', async () => {
        const foes = [
            first({ drop: ['Feather', 'Herb'] }),
            next(2, { hp: 3 }),
            { index: 7, x: SPOT.x + 4, z: SPOT.z, hp: 4 },
        ];
        const { driver } = await run(foes, { pack: packed(5), params: FULL });
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(driver.taken.map(t => t.name)).toEqual(['Herb']);
        expect(driver.eaten).toHaveLength(1);
        expect(driver.taken[0]!.tick).toBeLessThan(driver.swings.find(w => w.index === 7)!.tick);
    });

    // The Fire giants' case (2026-12-23): the next one turns on the bot at once, so there is never a moment with nothing attacking.
    for (const [gift, pack, params] of [
        ['a fish', packed(5), FULL],
        [
            'an empty vial',
            [...Array<string>(27).fill('Lobster'), 'Vial'],
            { ...FULL, lootJunk: ['Vial'], roomFood: 27 },
        ],
    ] as const)
        test(`a full pack among monsters that attack: ${gift} makes room for the herb in a gap`, async () => {
            const foes = [first({ drop: ['Feather', 'Herb'] }), next(2, { aggressive: true })];
            const { driver } = await run(foes, { pack: [...pack], params });
            expect(driver.gapAfter(FIRST)).toBe(4);
            expect(driver.taken.map(t => t.name)).toEqual(['Herb']);
            expect(driver.eaten).toHaveLength(gift === 'a fish' ? 1 : 0);
            expect(driver.taken[0]!.tick).toBeLessThan(driver.swings.at(-1)!.tick);
        });

    test('a full pack with no fish to spare owes nothing: no fight waits for the herb', async () => {
        const foes = [first({ drop: ['Herb'] }), next(2, { hp: 3 }), { index: 7, x: SPOT.x + 4, z: SPOT.z, hp: 4 }];
        const { driver } = await run(foes, { pack: packed(1), params: FULL });
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(driver.gapAfter(NEXT)).toBeLessThanOrEqual(5);
        expect(driver.eaten).toEqual([]);
    });

    test('one slot free: the herb is taken, not the feather beside it', async () => {
        const { driver } = await run([first({ drop: ['Feather', 'Herb'] }), next(2)], {
            pack: packed(5).slice(1),
            params: { ...FULL, roomFood: 5 },
        });
        expect(driver.taken.map(t => t.name)).toEqual(['Herb']);
    });

    test('low HP as the monster dies: the bot eats before it starts on the next', async () => {
        const { driver } = await run([first({ drop: ['Feather'] }), next(3)], {
            pack: ['Lobster'],
            params: { food: ['Lobster'], eatBelow: 0.7 },
            hp: t => (t >= 6 ? 6 : 10),
        });
        expect(driver.eaten).toHaveLength(1);
        expect(driver.eaten[0]!).toBeLessThan(driver.swings.find(w => w.index === NEXT)!.tick);
        expect(driver.taken).toHaveLength(1);
    });

    test('low HP in the gap: the eat comes before the drop, which is taken in a later one', async () => {
        const { driver } = await run([first({ drop: ['Feather'] }), next(2)], {
            pack: ['Lobster'],
            params: { food: ['Lobster'], eatBelow: 0.7 },
            hp: t => (t >= 9 ? 6 : 10),
        });
        expect(driver.eaten).toHaveLength(1);
        expect(driver.taken[0]!.tick).toBeGreaterThan(driver.eaten[0]!);
    });

    test('the next monster taken by another player at T+2: the drop is waited for, then a third is fought', async () => {
        const lethal = (await run([first(), next(3)], {})).driver.swings.findLast(w => w.index === FIRST)!.tick;
        const foes = [
            first({ drop: ['Feather'] }),
            next(3, { takenAt: lethal + 2 }),
            { index: 7, x: SPOT.x + 6, z: SPOT.z, hp: 4 },
        ];
        const { driver } = await run(foes, {});
        expect(driver.swings.some(w => w.index === NEXT)).toBe(false);
        expect(driver.taken).toHaveLength(1);
        expect(driver.swings.filter(w => w.index === 7)).toHaveLength(4);
    });

    test('a third monster on the tile of the drop does not keep the bot from it', async () => {
        const foes = [first({ drop: ['Feather'] }), next(2), { index: 7, x: SPOT.x + 1, z: SPOT.z, hp: 4, takenAt: 0 }];
        const { driver } = await run(foes, {});
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(driver.taken).toHaveLength(1);
    });

    test("another player's drop beside the fight is never taken", async () => {
        const theirs = { x: SPOT.x + 2, z: SPOT.z + 1 };
        const { driver, sends } = await run([first(), next(2)], {
            more: (w, t) => (t >= 12 ? w.ground('Feather', theirs.x, theirs.z, 1, { id: 314, origin: 'revealed' }) : w),
        });
        expect(driver.taken).toEqual([]);
        expect(sends.filter(s => /take/i.test(s))).toEqual([]);
    });

    const SLAYER = { stopOnTaskComplete: true, handOver: true };
    // The message comes with the kill's Slayer XP, a tick after the death or later: until then any kill may be the last.
    for (const late of [0, 2])
        test(`the task's last kill, credited ${late} ticks late: no swing and no click at the next, and its drop is taken`, async () => {
            const { driver, result } = await run([first({ drop: ['Feather'] }), next(3)], {
                params: SLAYER,
                slayer: { left: 1, late },
            });
            expect(result.code).toBe('task-complete');
            expect(attacked(driver)).toEqual([FIRST]);
            expect(driver.swings.filter(w => w.index === NEXT)).toEqual([]);
            expect(driver.taken).toHaveLength(1);
        });

    test("a kill that was not the task's last is gone on from as its credit shows, before the drop", async () => {
        const { driver } = await run([first({ drop: ['Feather'] }), next(3)], { params: SLAYER, slayer: { left: 9 } });
        expect(driver.gapAfter(FIRST)).toBe(4);
        expect(driver.taken).toHaveLength(1);
        expect(pace(driver, NEXT).filter(t => t > 4)).toEqual([]);
    });

    test('the task ends with a kill made while a drop is taken: both drops come along, nothing more is attacked', async () => {
        const foes = [
            first({ drop: ['Feather'] }),
            next(3, { hp: 1, drop: ['Herb'] }),
            { index: 7, x: SPOT.x + 5, z: SPOT.z, hp: 4 },
        ];
        const { driver, result } = await run(foes, { params: SLAYER, slayer: { left: 2 } });
        expect(result.code).toBe('task-complete');
        expect(driver.taken.map(t => t.name)).toEqual(['Feather', 'Herb']);
        expect(attacked(driver)).toEqual([FIRST, NEXT]);
    });

    test('the last of `kills` dies while a drop is taken: its own drop is waited for', async () => {
        const foes = [first({ drop: ['Feather'] }), next(3, { hp: 1, drop: ['Herb'] })];
        const { driver, result } = await run(foes, { params: { kills: 2 } });
        expect(result.code).toBe('kills');
        expect(driver.taken.map(t => t.name)).toEqual(['Feather', 'Herb']);
    });

    test('the foe goes to another player while the drop is taken: it is not attacked again', async () => {
        const plain = (await run([first({ drop: ['Feather'] }), next(3)], {})).driver;
        const took = plain.taken[0]!.tick;
        const foes = [
            first({ drop: ['Feather'] }),
            next(3, { takenAt: took }),
            { index: 7, x: SPOT.x + 5, z: SPOT.z, hp: 4 },
        ];
        const { driver } = await run(foes, {});
        expect(driver.taken).toHaveLength(1);
        expect(attacked(driver)).toEqual([FIRST, NEXT, 7]);
        expect(driver.swings.filter(w => w.index === 7)).toHaveLength(4);
        expect(driver.refused).toBe(0);
    });

    describe('another player in view', () => {
        const third: Foe = { index: 7, x: SPOT.x + 5, z: SPOT.z, hp: 4 };
        const foes = () => [first({ drop: [BONES, 'Feather'] }), next(3, { hp: 3, drop: ['Herb'] }), third];
        const params = { ...SLAYER, buryBones: true, bones: [BONES] };
        const play = (seen: (tick: number) => boolean, lootInGap = true) =>
            run(foes(), {
                params: { ...params, lootInGap },
                slayer: { left: 9 },
                more: (w, t) => (seen(t) ? w.otherPlayer('Bob') : w),
            }).then(r => r.driver);
        const lethal = async (index: number) => (await play(never)).swings.findLast(w => w.index === index)!.tick;

        test('alone, the kill is gone on from', async () => {
            expect((await play(never)).gapAfter(FIRST)).toBe(4);
        });

        test('as the monster dies: every kill is waited out, as without the option', async () => {
            const driver = await play(() => true);
            expect(did(driver)).toEqual(did(await play(never, false)));
            expect(driver.taken).toHaveLength(3);
        });

        test('from the tick it dies on, its credit still to come: the kill is waited out', async () => {
            const at = (await lethal(FIRST)) + 1;
            expect(did(await play(t => t >= at))).toEqual(did(await play(never, false)));
        });

        test('once the next one is attacked, the drop still to show: that fight goes on, and the drop is taken and buried in it', async () => {
            const at = (await lethal(FIRST)) + 4;
            const driver = await play(t => t >= at);
            expect(attacked(driver)).toEqual([FIRST, NEXT, 7]);
            expect(driver.gapAfter(FIRST)).toBe(4);
            expect(pace(driver, NEXT)).toEqual([4, 4]);
            const end = driver.swings.findLast(w => w.index === NEXT)!.tick;
            expect(driver.taken[0]!.tick).toBeLessThan(end);
            expect(driver.buried).toHaveLength(1);
            expect(driver.taken).toHaveLength(3);
            expect(driver.lying).toEqual([]);
        });

        test('gone again after the first kill: the next one is gone on from', async () => {
            const at = await lethal(FIRST);
            const driver = await play(t => t <= at + 5);
            expect(driver.gapAfter(FIRST)).toBeGreaterThan(5);
            expect(driver.gapAfter(NEXT)).toBeLessThanOrEqual(5);
            expect(driver.taken).toHaveLength(3);
        });

        for (const [period, phase] of [
            [2, 0],
            [2, 1],
            [4, 0],
            [4, 1],
            [4, 2],
            [4, 3],
        ] as const)
            test(`at the edge of view, seen one tick in ${period} (from ${phase}): the kills are waited out all the same`, async () => {
                const driver = await play(t => t % period === phase);
                expect(did(driver)).toEqual(did(await play(never, false)));
            });
    });

    // It shows 0 HP, heals to 1 and lives on: not a kill to wait a drop out for, which would pass the salt by at every swing.
    for (const lootInGap of [true, false])
        test(`a rockslug hit to 0 HP by every swing gets its salt (lootInGap ${lootInGap})`, async () => {
            const foes = [first({ hp: 9, finisher: 'Bag of salt' }), next(2, { hp: 9, finisher: 'Bag of salt' })];
            const { driver, result } = await run(foes, {
                name: 'Rockslug',
                damage: 9,
                pack: Array<string>(3).fill('Bag of salt'),
                params: { ...SLAYER, target: 'Rockslug', finisher: true, lootInGap },
                slayer: { left: 2 },
                ticks: 100,
            });
            expect(result.code).toBe('task-complete');
            expect(driver.swings.length).toBeLessThanOrEqual(6);
        });

    test('the last of `kills` waits for its drop', async () => {
        const { driver, result } = await run([first({ drop: ['Feather'] }), next(3)], { params: { kills: 1 } });
        expect(result.code).toBe('kills');
        expect(driver.taken).toHaveLength(1);
    });

    test('with prayers flicked every third tick the drop and the bury still fit, and the timer never drains', async () => {
        const { driver } = await run([first({ drop: [BONES, 'Feather'] }), next(3)], {
            prayers: ['Protect from Melee', 'Ultimate Strength'],
            params: {
                buryBones: true,
                bones: [BONES],
                flick: 'Protect from Melee',
                prayers: ['Protect from Melee', 'Ultimate Strength'],
            },
        });
        expect(driver.taken).toHaveLength(2);
        expect(driver.buried).toHaveLength(1);
        expect(driver.drained).toBe(0);
        expect(driver.gapAfter(FIRST)).toBeLessThanOrEqual(5);
        expect(pace(driver, NEXT).filter(t => t > 4)).toEqual([]);
    });
});
