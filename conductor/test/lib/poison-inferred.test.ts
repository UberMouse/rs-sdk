// A poison no message announced (saved with the player; a login restarts its timer without a word) is read from its
// hits (lib/poison.ts hitRhythm). Fixture poisoned-login: c5slay in Falador, 2026-12-22 (slayer-chaeldar run
// 14-26-26), whose plan settled twice on the poison's combat flag and ended "nothing left to do".
import { describe, expect, test } from 'bun:test';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { safeSpotTracker } from '../../lib/epilogue';
import { isAttacked } from '../../lib/interrupts';
import { INFERRED_POISON_MESSAGE, poisonedAt, poisonOnly, poisonPin } from '../../lib/poison';
import { inCombat } from '../../lib/slayer/rules';
import type { PlanView } from '../../lib/plan';
import recording from '../fixtures/poisoned-login.json';
import { type World, world } from '../world';

interface Change {
    tick: number;
    hp: number;
    lastDamageTick: number;
    combatEvents: CombatEvent[];
}

/** The recorded states, one a change in the hits. */
function recorded(): BotWorldState[] {
    const base = recording.base as unknown as BotWorldState;
    const later = (recording.changes as Change[]).map(c => ({
        ...base,
        tick: c.tick,
        combatEvents: c.combatEvents,
        player: { ...base.player!, hp: c.hp, combat: { ...base.player!.combat, lastDamageTick: c.lastDamageTick } },
    }));
    return [base, ...later];
}

describe('the recorded poisoned login', () => {
    test('the third hit on the beat proves it, and combat is judged without the flag', () => {
        const pin = poisonPin();
        for (const raw of recorded()) {
            const s = pin(raw);
            expect(raw.player?.combat.inCombat).toBe(true);
            expect(poisonedAt(s)).toBe(raw.tick < 92 ? null : 92);
            expect(poisonOnly(s)).toBe(raw.tick >= 92);
            // Hit this tick: an attack until proven, and a fight to the plans; nothing between the hits is.
            if (raw.player?.combat.lastDamageTick === raw.tick) expect(isAttacked(s)).toBe(raw.tick < 92);
            expect(inCombat({ state: s } as PlanView)).toBe(isAttacked(s));
        }
    });

    test("the run's safe-spot tracker reads it too", () => {
        const tracker = safeSpotTracker();
        for (const s of recorded()) tracker.observe(s);
        // Proven at 92, then renewed by the later beats.
        expect(tracker.poisonedAt!()).toBe(152);
    });
});

interface Hit {
    at: number;
    damage?: number;
    /** The NPC the bot faced when it landed. */
    source?: number;
    /** The world as the hit shows. */
    edit?: (w: World) => World;
}

/** `hits` fed to one pin, each in the state of its tick, with every earlier hit still listed (50 ticks, as the client). */
function feed(hits: Hit[], pin = poisonPin()): BotWorldState {
    let events: CombatEvent[] = [];
    let out: BotWorldState | undefined;
    for (const h of hits) {
        const e: CombatEvent = {
            tick: h.at,
            type: 'damage_taken',
            damage: h.damage ?? 1,
            sourceType: 'npc',
            sourceIndex: h.source ?? -1,
            targetType: 'player',
            targetIndex: -1,
        };
        events = [...events.filter(x => h.at - x.tick < 50), e];
        const w = world().tick(h.at).player({ inCombat: true, lastDamageTick: h.at });
        out = pin({ ...(h.edit?.(w) ?? w).build(), combatEvents: events });
    }
    return out!;
}

const every = (gap: number, n: number, damage = 1): Hit[] =>
    Array.from({ length: n }, (_, i) => ({ at: 100 + gap * i, damage }));
const BEAT = every(30, 3);
const edit = (i: number, change: Partial<Hit>) => BEAT.map((h, j) => (i === j ? { ...h, ...change } : h));

describe('what is read as a poison', () => {
    test('three hits 30 ticks apart, the damage steady or falling by one, the slack of two included', () => {
        for (const hits of [
            BEAT,
            [
                { at: 100, damage: 8 },
                { at: 132, damage: 7 },
                { at: 160, damage: 7 },
            ],
        ])
            expect(poisonOnly(feed(hits))).toBe(true);
    });

    const attacks: [string, Hit[]][] = [
        ['two hits on the beat', every(30, 2)],
        ['an attacker hitting every 4 ticks', every(4, 30)],
        ['a slow attacker every 7 ticks', every(7, 20)],
        ['a beat of 27 ticks', every(27, 4)],
        ['a beat of 33 ticks', every(33, 4)],
        ['traps or falls at odd times', [{ at: 100 }, { at: 130 }, { at: 171 }, { at: 201 }]],
        ['a 0 splat between', [BEAT[0]!, { at: 115, damage: 0 }, BEAT[1]!, BEAT[2]!]],
        ['0 splats on the beat', every(30, 4, 0)],
        ['dragonfire-sized hits', every(30, 4, 12)],
        ['rising damage', edit(2, { damage: 2 })],
        [
            'damage falling by two',
            [
                { at: 100, damage: 5 },
                { at: 130, damage: 5 },
                { at: 160, damage: 3 },
            ],
        ],
        ['a fight the bot faces (safespot)', BEAT.map(h => ({ ...h, source: 7 }))],
        [
            'an NPC facing the bot from far off',
            edit(2, { edit: w => w.npc('Goblin', 3230, 3230, { attacking: true }) }),
        ],
        ['a spell landing on the bot', edit(2, { edit: w => w.player({ spotanimId: 85 }) })],
    ];
    test.each(attacks)('%s is combat', (_, hits) => {
        const s = feed(hits);
        expect(poisonedAt(s)).toBeNull();
        expect(isAttacked(s)).toBe(true);
    });

    test('an NPC facing the bot between two hits starts the count again', () => {
        const pin = poisonPin();
        feed(BEAT.slice(0, 2), pin);
        pin(world().tick(145).npc('Goblin', 3230, 3230, { attacking: true }).build());
        expect(poisonedAt(feed(BEAT.slice(2), pin))).toBeNull();
    });

    test('two hits on one tick start the count again: two sources', () => {
        const pin = poisonPin();
        feed(BEAT.slice(0, 1), pin);
        const events = feed([BEAT[1]!, BEAT[1]!]).combatEvents;
        const s = world().tick(130).player({ inCombat: true, lastDamageTick: 130 }).build();
        pin({ ...s, combatEvents: events });
        expect(poisonedAt(feed(BEAT.slice(2), pin))).toBeNull();
    });

    test('states too far apart to hold every hit start the count again', () => {
        const pin = poisonPin();
        for (const at of [100, 160, 220]) pin({ ...world().tick(at).build() });
        expect(poisonedAt(feed([{ at: 100 }, { at: 160 }], pin))).toBeNull();
    });

    test('a hit the event list does not hold breaks the run', () => {
        const pin = poisonPin();
        feed(BEAT.slice(0, 2), pin);
        pin(world().tick(145).player({ inCombat: true, lastDamageTick: 145 }).build());
        expect(poisonedAt(feed(BEAT.slice(2), pin))).toBeNull();
    });
});

describe('a proven poison', () => {
    test('is dropped by a hit off the beat: that one is an attack', () => {
        const s = feed([...BEAT, { at: 175 }]);
        expect(poisonedAt(s)).toBeNull();
        expect(isAttacked(s)).toBe(true);
    });

    test('keeps the bot poisoned while something fights it, whose hits still count', () => {
        const pin = poisonPin();
        feed(BEAT, pin);
        const faced = pin(world().tick(170).npc('Goblin', 3230, 3218, { attacking: true }).build());
        expect(poisonedAt(faced)).toBe(160);
        expect(poisonOnly(faced)).toBe(false);
    });

    test('keeps its message while the hits go on, at the tick that proved it', () => {
        const s = feed(every(30, 8));
        expect(s.gameMessages.filter(m => m.text === INFERRED_POISON_MESSAGE).map(m => m.tick)).toEqual([160]);
    });

    test('ends on an antipoison drink, and the hits before it are not counted again', () => {
        const pin = poisonPin();
        feed(BEAT, pin);
        const drunk = world().tick(170).message('You drink some of your antipoison potion.').build();
        expect(poisonedAt(pin({ ...drunk, combatEvents: feed(BEAT).combatEvents }))).toBeNull();
        expect(poisonedAt(pin(world().tick(175).build()))).toBeNull();
    });
});
