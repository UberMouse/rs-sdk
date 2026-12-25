// The poisoned, foodless bot beside the Seers bank (conductor5, 2026-12-22, tick 108463 of the slayer-chaeldar run, fixture
// seers-poisoned-no-food): its restock was refused "in combat ... handle the attacker first" until the poison killed it.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { isAttacked } from '../../lib/interrupts';
import { isPoisoned, poisonOnly, poisonPin, POISON_LASTS_TICKS } from '../../lib/poison';
import bank from '../../tasks/bank';
import { bankReact, walking } from '../react';
import { simulate } from '../simulate';
import { loadFixture, world } from '../world';

const recorded = () => loadFixture('seers-poisoned-no-food');
/** The same state after the buffer scrolled past "You have been poisoned!". */
const scrolled = (s: BotWorldState): BotWorldState => ({
    ...s,
    gameMessages: s.gameMessages.filter(m => !/poisoned/i.test(m.text)),
});
const RESTOCK = {
    area: { x: 2727, z: 3493, radius: 4, level: 0 },
    withdraw: [{ item: 'Swordfish', count: 16, upTo: true, fillTo: { items: ['Swordfish'], count: 16 } }],
};
/** An eaten fish leaves the pack and heals 14 (`consume` alone leaves HP where it was). */
const eating = (): NonNullable<Parameters<typeof simulate>[1]['react']> => {
    const inner = walking(bankReact([{ name: 'Swordfish', count: 40, id: 373 }]));
    let eaten = 0;
    return (action, state) => {
        const effect = inner(action, state);
        if (action.type !== 'useInventoryItem' || !effect) return effect;
        const healed = Math.min(99, state.player!.hp + 14 * ++eaten);
        return s => world(effect(s)).player({ hp: healed }).build();
    };
};
const restock = (start: BotWorldState) => simulate(bank, { params: RESTOCK, timeline: [start], react: eating() });

describe('poisoned with no food beside a bank', () => {
    test('the recorded state is not attacked: the hits are the poison', () => {
        expect(recorded().player?.combat.inCombat).toBe(true);
        expect(poisonOnly(recorded())).toBe(true);
        expect(isAttacked(recorded())).toBe(false);
    });

    test('the restock opens the bank and the bot eats', async () => {
        const r = await restock(recorded());
        expect(r.result.status).toBe('done');
        const eats = r.driver.commands.filter(c => c.type === 'send' && c.action.type === 'useInventoryItem');
        expect(eats.length).toBeGreaterThan(0);
    });

    test('with the message scrolled out the hits read as an attack, and the run is refused', async () => {
        expect(isAttacked(scrolled(recorded()))).toBe(true);
        const r = await restock(scrolled(recorded()));
        expect(r.result.reason).toContain('handle the attacker first');
    });

    test('the pin keeps the message once seen', async () => {
        const pin = poisonPin();
        pin(recorded());
        const later = pin({ ...scrolled(recorded()), tick: recorded().tick + 30 });
        expect(poisonOnly(later)).toBe(true);
        const r = await restock(later);
        expect(r.result.status).toBe('done');
    });

    test('the pin ends on an antipoison, a death, or a long quiet', () => {
        const s = recorded();
        for (const text of ['You drink some of your antipoison potion.', 'Oh dear, you are dead!']) {
            const pin = poisonPin();
            pin(s);
            const cured = world(scrolled(s)).message(text).build();
            expect(poisonOnly(pin(cured))).toBe(false);
            expect(poisonOnly(pin(scrolled(s)))).toBe(false);
        }
        const pin = poisonPin();
        pin(s);
        expect(poisonOnly(pin({ ...scrolled(s), tick: s.tick + POISON_LASTS_TICKS + 1 }))).toBe(false);
    });
});

/** A new client at `tick`: hits as tick, damage and whether they are the poison's. */
const freshClient = (tick: number, hits: [number, number, boolean][]): BotWorldState => ({
    ...world().tick(tick).build(),
    combatEvents: hits
        .filter(([t]) => t <= tick)
        .map(([t, dealt, poison]) => ({
            tick: t,
            type: 'damage_taken' as const,
            damage: dealt,
            ...(poison && { poison: true as const }),
            sourceType: 'npc' as const,
            sourceIndex: poison ? -1 : 8322,
            targetType: 'player' as const,
            targetIndex: -1,
        })),
});

/** One hit such as a poison's at a login, from a client that marks none. */
const unmarked = (t: number): BotWorldState => {
    const s = freshClient(t, [[32, 7, true]]);
    return { ...s, combatEvents: s.combatEvents.map(e => ({ ...e, poison: undefined })) };
};

/** The tick at which a poison the last process left is over, in a new client that takes `hits`. */
const overAt = (hits: [number, number, boolean][]) => {
    const pin = poisonPin(true);
    for (let t = 4; t < 200; t++) if (!isPoisoned(pin(freshClient(t, hits)))) return t;
    return null;
};

// UberBot3, 2026-12-25, ticks 73422 to 74006: bitten again and again by Cave crawlers, 1,275 ticks after the one message. The plan's
// question said no from tick 73812 on, and the bot set out for the master.
describe('a poison bitten afresh, which nothing announces', () => {
    const MESSAGE = 72_731;
    const [FROM, TO] = [73_422, 74_006];
    /** Tick, damage and whom the bot faced; the poison's are those over 0, one of them three ticks late. */
    const HITS = [
        [73422, 8, -1], [73452, 7, -1], [73482, 7, -1], [73512, 7, -1], [73542, 7, -1], [73572, 7, -1], [73602, 6, -1],
        [73626, 0, 8322], [73632, 6, 8322], [73655, 0, 8326], [73662, 8, 8324], [73683, 0, 8322], [73692, 7, 8319],
        [73711, 0, 8318], [73722, 7, -1], [73742, 0, 8328], [73752, 7, 8324], [73773, 0, 8322], [73782, 8, -1],
        [73804, 0, 8326], [73812, 8, 8324], [73835, 0, 8328], [73845, 8, -1], [73872, 7, -1], [73902, 7, -1],
        [73932, 7, -1], [73962, 7, -1], [73992, 7, -1],
    ] as const; // prettier-ignore
    const stateAt = (tick: number, marked: boolean, hits: readonly (readonly [number, number, number])[] = HITS) => {
        const taken = hits.filter(([at]) => at <= tick);
        return {
            ...world()
                .tick(tick)
                .player({ inCombat: true, lastDamageTick: taken.at(-1)?.[0] ?? -1 })
                .build(),
            gameMessages: [{ type: 0, text: 'You have been poisoned!', sender: '', tick: MESSAGE, fromSelf: false }],
            combatEvents: taken
                .filter(([at]) => tick - at < 50)
                .map(([at, damage, sourceIndex]) => ({
                    tick: at,
                    type: 'damage_taken' as const,
                    damage,
                    ...(marked && damage > 0 && { poison: true as const }),
                    sourceType: 'npc' as const,
                    sourceIndex,
                    targetType: 'player' as const,
                    targetIndex: -1,
                })),
        };
    };
    /** The ticks of `from` to `to` at which the memory says no. */
    const missed = (from: number, to: number, marked: boolean) => {
        const pin = poisonPin();
        const out: number[] = [];
        for (let t = from; t <= to; t++) if (!isPoisoned(pin(stateAt(t, marked)))) out.push(t);
        return out;
    };

    test.each([true, false])('is known all the way (the client marks its hits: %p)', marked => {
        expect(missed(FROM, TO, marked)).toEqual([]);
        // A process, or a watchdog, that starts in the middle.
        expect(missed(73_963, TO, marked)).toEqual([]);
    });

    test('is over when its marked hits stop, though the old line is still in the buffer', () => {
        const pin = poisonPin();
        for (let t = FROM; t <= 74_054; t++) expect(isPoisoned(pin(stateAt(t, true)))).toBe(true);
        expect(poisonOnly(pin(stateAt(74_055, true)))).toBe(false);
    });

    test("a monster's blows on the same beat are none of it", () => {
        const pin = poisonPin();
        const blows = Array.from({ length: 80 }, (_, i) => [74_000 + 5 * i, 4, 8324] as const);
        let s: BotWorldState = stateAt(FROM, true);
        for (let t = FROM; t <= 74_390; t++) {
            const own = stateAt(t, true);
            const more = stateAt(t, false, blows).combatEvents;
            s = pin({ ...own, combatEvents: [...own.combatEvents, ...more] });
        }
        expect(isPoisoned(s)).toBe(false);
    });

    test('goes over to a client that takes the place of a dead one, and to a new process', () => {
        const pin = poisonPin();
        for (let t = FROM; t <= TO; t++) pin(stateAt(t, true));
        expect(isPoisoned(pin(world().tick(4).build()))).toBe(true);
        expect(isPoisoned(poisonPin(true)(world().tick(4).build()))).toBe(true);
        expect(isPoisoned(poisonPin()(world().tick(4).build()))).toBe(false);
    });

    // The server deals no poison hit while a main window or a chat box is open (Player.ts processTimers): it waits for the closing.
    test.each([
        ['a bank', { modalOpen: true }],
        ['a chat box', { dialog: { isOpen: true, options: [], isWaiting: false } }],
    ])('the ticks with %s open are no quiet', (_, open) => {
        const over = (pin: ReturnType<typeof poisonPin>, from: number, state: (t: number) => BotWorldState) => {
            for (let t = from; t < from + 300; t++) {
                const shut = t > from + 10 && t <= from + 110;
                if (!isPoisoned(pin({ ...state(t), ...(shut && open) }))) return t - from;
            }
            return null;
        };
        const marked = poisonPin();
        for (let t = FROM; t <= TO; t++) marked(stateAt(t, true));
        // The last hit is 14 ticks old at TO; one more tick each way is taken for the opening and the closing.
        expect(over(marked, TO, t => stateAt(t, true))).toBe(150);
        // A login's word alone, and its first hit from a client that marks none.
        expect(over(poisonPin(true), 4, t => world().tick(t).build())).toBe(164);
        expect(over(poisonPin(), 32, unmarked)).toBe(164);
    });

    // A process and its client killed together: nothing in the new client says that it marks a poison's hits until the first one.
    test.each([
        ['a 0', 0],
        ['a hard blow', 20],
    ])('%s from a monster does not end a poison the last process left', (_, damage) => {
        // No hit of its own: believed for as long as one may be late, and no longer.
        expect(overAt([[10, damage, false]])).toBe(67);
        // Its hit at tick 32 speaks for it from there.
        expect(overAt([[10, damage, false], [32, 7, true]])).toBe(95); // prettier-ignore
    });
});
