// Steps that several quests take the same way.
import { phase, type PlanView } from '@conductor/lib/plan';
import type { Intent } from '@conductor/lib/intents';
import { isAttacked } from '@conductor/lib/interrupts';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import { stageStale } from '@conductor/lib/quest-stage';
import { exactName } from '@conductor/lib/util';
import { bankAt, F } from '@conductor/plans/lib/phases';
import { praying } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    type Cond,
    cont,
    type If,
    inCombat,
    not,
    type O,
    raw,
    stage,
    staged,
    started,
    type Step,
    task,
    toCond,
    wieldBest,
} from '@conductor/plans/lib/quest-steps';
import eat from '@conductor/tasks/eat';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import wait from '@conductor/tasks/wait';
import prayerTask from '@conductor/tasks/prayer';
import { TUTORIAL_FOOD } from '@conductor/plans/lib/named';
import thieving from '@conductor/tasks/thieving';

/** The phases `kitRoom` and `dressUp` add: constants, since the lint reads a literal against every plan importing this module. */
const KIT_ROOM = 'kit-room';
const GEAR = 'gear';

/**
 * Waits for the next page where a scene closes the dialog between two of them: two phases take turns by the game tick,
 * since one that ends done and is picked again at once ends the plan.
 */
export const betweenPages = (name: string, skip: number, when: Cond[]): Step[] =>
    [0, 1].map(parity =>
        cont(`${name}-${parity}`, [...when, v => Math.floor(v.state.tick / 4) % 2 === parity], { skip }),
    );

/** Coins from the Men around `[x, z, radius]`, until there are `enough`. */
export const coinsFromMen = (
    name: string,
    [x, z, radius]: readonly [number, number, number],
    when: If,
    enough: If,
): Step =>
    task(name, thieving, { npc: 'Man', area: { x, z, radius }, food: TUTORIAL_FOOD }, when, { until: toCond(enough) });

/** Switches `prayer` on where `when` holds and it is off. The next step starts under it (`handOver`). */
export const prayOn = (name: string, prayer: string, when: If = [], o?: O): Step =>
    task(name, prayerTask, { on: [prayer], handOver: true }, all(when, not(praying(prayer))), o);
/** Switches `prayers` off where `when` holds and one of them is on. */
export const prayOff = (name: string, prayers: string[], when: If = [], o?: O): Step =>
    task(name, prayerTask, { off: prayers }, all(when, any(...prayers.map(praying))), o);

/**
 * Banks what the pack holds beside `keep` and gear when a kit has no room: a bank phase that only withdraws takes nothing into
 * a full pack. `short`: the slots the kit still needs.
 */
export const kitRoom = (keep: (v: PlanView) => readonly string[], short: (v: PlanView) => number, when: If): Step => {
    const stays = (v: PlanView) => (i: PlanView['state']['inventory'][number]) =>
        keep(v).includes(i.name) || i.optionsWithIndex.some(o => /^(wear|wield)$/i.test(o.text));
    return raw(c =>
        bankAt(
            KIT_ROOM,
            undefined,
            v => ({ keep: [...new Set(v.state.inventory.filter(stays(v)).map(i => i.name))] }),
            staged(
                c,
                toCond(when),
                v => v.free < short(v),
                v => !v.state.inventory.every(stays(v)),
            ),
            F(2),
        ),
    );
};

/**
 * Weapon and armour again after a death, or after a quest that had the bot undress: a piece neither worn nor held comes from
 * the bank, once one has been open, and one held is put on. For the first of `gear`, the weapon, a bank is looked into anyway.
 * Before the kit, which fills the pack.
 */
export const dressUp = (gear: readonly Intent[], when: If): Step[] => {
    const gone = (v: PlanView) => gear.filter((g, i) => v.held(g) === 0 && (v.bank(g) ?? (i === 0 ? 1 : 0)) > 0);
    return [
        ...gear.map((g, i) => wieldBest(`dress-${i + 1}`, g, when, { skip: 2 })),
        raw(c =>
            bankAt(
                GEAR,
                undefined,
                v => ({ take: gone(v) }),
                staged(c, toCond(when), v => gone(v).length > 0),
                F(2),
            ),
        ),
    ];
};

/** Eats `food`, the first kind held, to `to` Hitpoints where `when` holds and there are fewer than `below`. */
export const eatUp = (name: string, food: readonly string[], below: number, to: number, when: If): Step =>
    raw(c =>
        phase(eat, v => ({ food: food.find(f => v.inv(f) > 0)!, to: Math.min(1, to / v.hp.max) }), {
            name,
            when: staged(c, toCond(when), v => v.hp.current < Math.min(below, v.hp.max), any(...food)),
            ...F(3),
        }),
    );

/**
 * The journal read first, whatever else goes on, and `steps` only once it was: until then a restarted run knows no stage, and what
 * it would do is a guess. In a fight it is read between two blows. When it cannot be opened the wait has the runner leave the fight, or
 * close what is in the way.
 */
export const readFirst = (
    id: Parameters<typeof stageStale>[0],
    movers: readonly string[],
    ...steps: Step[]
): Step[] => {
    const unread: Cond = all(started(id), v => v.journalText(id) === undefined);
    return [
        task(
            'journal-fight',
            journal,
            { quest: id, inFight: true },
            [unread, inCombat, v => journalReadBlocker(v.state) === null],
            { skip: 3 },
        ),
        task('journal-read', journal, { quest: id }, [started(id), stageStale(id, movers)], { retry: 2 }),
        task('journal-wait', wait, { ticks: 3, orFail: true }, unread, { retry: 5 }),
        stage(not(unread), ...steps),
    ];
};

/** A bite is worth eating once so many Hitpoints are gone; with fewer it is dropped. */
const BITE_WORTH = 10;
const hurt: Cond = v => v.hp.max - v.hp.current >= BITE_WORTH;
/** What makes the room, in this order: `food` beyond `leave` pieces of it, `also` (a stack is one slot), and the food that is left. */
export interface RoomBy {
    /** The slots that must be free. */
    slots: (v: PlanView) => number;
    food: readonly string[];
    leave?: number;
    also?: readonly string[];
}
const dropsFor = (v: PlanView, { slots, food, leave = 0, also = [] }: RoomBy) => {
    let short = slots(v) - v.free;
    let spare = food.reduce((n, f) => n + v.inv(f), 0) - leave;
    const drops = new Map<string, number>();
    const drop = (item: string, most: number) => {
        const n = Math.min(short, most);
        if (n <= 0) return;
        drops.set(item, (drops.get(item) ?? 0) + n);
        short -= n;
    };
    for (const f of food) {
        const n = Math.min(v.inv(f), spare);
        drop(f, n);
        spare -= Math.max(0, n);
    }
    for (const i of also) drop(i, v.state.inventory.filter(x => x.name === i).length);
    for (const f of food) drop(f, v.inv(f) - (drops.get(f) ?? 0));
    return [...drops].map(([item, count]) => ({ item: exactName(item).source, count }));
};
/** Free slots for what comes next. A hurt bot eats for them; else things are dropped, no more than it takes. */
export const makeRoom = (name: string, by: RoomBy, when: If): Step[] => {
    // under attack the scripts' clicks are refused too, and the runner leaves the fight first
    const short = all(when, v => v.free < by.slots(v) && !isAttacked(v.state));
    const first = (v: PlanView) => by.food.find(f => v.inv(f) > 0)!;
    return [
        raw(c =>
            phase(eat, v => ({ food: first(v), to: (v.hp.current + 1) / v.hp.max }), {
                name: `${name}-eat`,
                when: staged(c, short, hurt, any(...by.food)),
                ...F(3),
            }),
        ),
        task(name, items, v => ({ drop: dropsFor(v, by) }), [short, v => dropsFor(v, by).length > 0], { retry: 3 }),
    ];
};
/** A free slot where scripts give things: what finds none falls to the floor, or is not given. */
export const keepSlot = (name: string, food: readonly string[], when: If): Step[] =>
    makeRoom(name, { slots: () => 1, food }, when);
