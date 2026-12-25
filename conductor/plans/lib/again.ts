// What a death takes from a quest already begun, got again from where the bot stands: the prep that made it runs no more.
// The coins for it, two Iron bars, a pickaxe.
import { exact, PICKAXE } from '@conductor/lib/intents';
import { KIT_SHOPS } from '@conductor/lib/plan/kit-shops';
import type { PlanView } from '@conductor/lib/plan';
import { nearestMan } from '@conductor/plans/leg-coins';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import { one, topUp } from '@conductor/plans/lib/phases';
import { all, type Cond, raw, stage, staged, type Step, task } from '@conductor/plans/lib/quest-steps';
import { shopping } from '@conductor/plans/lib/shelves';
import bank from '@conductor/tasks/bank';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';
import thieving from '@conductor/tasks/thieving';

/** The deposits that leave so many slots free. */
export type RoomBy = (v: PlanView, slots: number) => { item: string }[];

/** `slots` free before what is bought or picked from a pocket: a shop gives nothing to a full pack. */
export const roomFor = (name: string, roomBy: RoomBy, slots: (v: PlanView) => number): Step =>
    task(
        name,
        bank,
        v => ({ deposit: roomBy(v, slots(v)) }),
        v => v.free < slots(v) && roomBy(v, slots(v)).length > 0,
        { retry: 3 },
    );

/** Taken from a bank that has them. */
const PURSE = 100;
/** Coins for what costs `cost` now: `coins` is the bank visit, the bank's own or none; `man` a Man's pocket. */
export const coinsFor = (
    [coins, man]: readonly [coins: string, man: string],
    cost: (v: PlanView) => number,
    roomBy: RoomBy,
    slots: (v: PlanView) => number,
): Step => {
    const poor: Cond = v => v.coins < cost(v);
    return stage(
        poor,
        // the coins of a Man want a slot too
        task(
            coins,
            bank,
            v => ({ deposit: roomBy(v, slots(v) + 1), withdraw: [topUp('Coins', PURSE)] }),
            v => v.bank('Coins') !== 0,
            { retry: 3 },
        ),
        task(man, thieving, v => ({ npc: 'Man', area: { ...nearestMan(v), level: 0 }, food: TUTORIAL_FOOD }), {
            until: v => !poor(v),
            retry: 5,
        }),
    );
};

const [BAR, ORE] = ['Iron bar', 'Iron ore'] as const;
/** Smithing to smelt iron, and Mining for the ore. */
const LEVEL = 15;
/** The account can make iron bars. */
export const smelts = (v: PlanView): boolean => v.level('Smithing') >= LEVEL && v.level('Mining') >= LEVEL;
/** Every other ore is lost in the furnace: of so many one time in thirty leaves fewer than two bars. */
const ORES = 8;
/** With fewer slots than this a bank first; of four ore two times in three are enough. */
const LEAST_ROOM = 4;
/**
 * Iron bars while `due`, from the ore up: no shop has any (Drogo's shelf of them starts empty). Rimmington's rocks and
 * Falador's furnace: 6 ticks round on the walk from Thurgo's to Falador's castle; the Dwarven Mine is 83, Al Kharid's rocks
 * and Lumbridge's furnace 316 (planWay, 2026-12-25). `due` holds until there are enough.
 */
export const smeltBars = (due: Cond, roomBy: RoomBy): Step =>
    stage(
        due,
        task(
            'bars-smelt',
            smithing,
            { mode: 'smelt', bar: 'iron', area: { x: 2975, z: 3368, radius: 5, level: 0 } },
            v => v.inv(ORE) > 0,
            { until: v => !due(v), retry: 3, obtains: [BAR] },
        ),
        task(
            'bars-room',
            bank,
            v => ({ deposit: roomBy(v, ORES) }),
            v => v.free < LEAST_ROOM && roomBy(v, ORES).length > 0,
            { retry: 3 },
        ),
        task(
            'bars-ore',
            mining,
            { rock: 'iron', onFull: 'stop', area: { x: 2980, z: 3240, radius: 14, level: 0 } },
            {
                until: v => v.inv(ORE) >= ORES,
                retry: 5,
                obtains: [ORE],
            },
        ),
    );

const BRONZE_PICKAXE = exact('Bronze pickaxe', 'one coin, on the shelf beside where a death leaves the bot');
const BRONZE = KIT_SHOPS.find(s => s.item === BRONZE_PICKAXE)!;
/** Any pickaxe while `due`: the bank's, or a bronze one of Bob's, beside where a death leaves the bot. */
export const pickaxeAgain = (due: Cond, roomBy: RoomBy): Step => {
    const none = all(due, v => v.held(PICKAXE) === 0);
    return stage(
        none,
        task(
            'pickaxe-bank',
            bank,
            v => ({ deposit: roomBy(v, 1), withdraw: [{ fill: PICKAXE, count: 1 }] }),
            v => v.bank(PICKAXE) !== 0,
            { retry: 3 },
        ),
        // the coins of a Man want a slot too
        roomFor('pickaxe-room', roomBy, v => (v.coins > 0 ? 1 : 2)),
        coinsFor(
            ['pickaxe-coins', 'pickaxe-man'],
            () => BRONZE.price,
            roomBy,
            () => 1,
        ),
        raw(c =>
            shopping(
                { npc: BRONZE.npc, at: { ...BRONZE.at, level: 0 }, buy: one(BRONZE.item) },
                { name: 'pickaxe-buy', when: staged(c), obtains: [BRONZE.item], onFail: 'retry', maxFails: 3 },
            ),
        ),
    );
};
