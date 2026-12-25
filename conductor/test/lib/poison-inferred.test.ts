// A poison no message announced (saved with the player; a login restarts its timer without a word) is read from its
// hits (lib/poison.ts hitRhythm). Fixture poisoned-login: c5slay in Falador, 2026-12-22 (slayer-chaeldar run
// 14-26-26), whose plan settled twice on the poison's combat flag and ended "nothing left to do".
import { describe, expect, test } from 'bun:test';
import type { BotWorldState, CombatEvent } from '../../../sdk/types';
import { safeSpotTracker } from '../../lib/epilogue/safe-spot';
import { isAttacked } from '../../lib/interrupts';
import { clientClock } from '../../lib/client-clock';
import { INFERRED_POISON_MESSAGE, LOGIN_POISON_HIT_TICK, poisonedAt, poisonOnly, poisonPin } from '../../lib/poison';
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
    test('its first hit proves it, and combat is judged without the flag', () => {
        const pin = poisonPin();
        const states = recorded();
        expect(states[0]!.tick).toBeLessThan(62);
        for (const raw of states) {
            const s = pin(raw);
            expect(raw.player?.combat.inCombat).toBe(true);
            // the third hit makes it sure
            expect(poisonedAt(s)).toBe(raw.tick < 92 ? LOGIN_POISON_HIT_TICK : 92);
            expect(poisonOnly(s)).toBe(true);
            expect(isAttacked(s)).toBe(false);
            expect(inCombat({ state: s } as PlanView)).toBe(false);
        }
    });

    test("the run's safe-spot tracker reads it too", () => {
        const tracker = safeSpotTracker();
        for (const s of recorded()) tracker.observe(s);
        // Proven at 92, then renewed by the later beats.
        expect(tracker.poisonedAt!()).toBe(152);
    });
});

/** One bot's states through the driver's clock and pin, as a run's tracker is fed. */
const run = () => {
    let ms = 0;
    const clock = clientClock(poisonPin(), () => (ms += 400));
    const tracker = safeSpotTracker();
    let revision = 0;
    const show = (w: World, more: Partial<BotWorldState> = {}) => {
        const s = clock.read({ ...w.build(), ...more, revision: ++revision });
        tracker.observe(s);
        return { poisonedAt: tracker.poisonedAt!(), tick: s.tick };
    };
    /** The clients' own ticks `from` to `to`, a hit of 4 at each of `hits`. */
    const play = (from: number, to: number, hits: number[] = []) => {
        const events: CombatEvent[] = [];
        let out = { poisonedAt: null as number | null, tick: -1 };
        for (let tick = from; tick <= to; tick++) {
            if (hits.includes(tick)) events.push(hitOf({ at: tick, damage: 4 }));
            const lastDamageTick = hits.findLast(h => h <= tick) ?? -1;
            out = show(
                world()
                    .tick(tick)
                    .player({ inCombat: lastDamageTick >= 0, lastDamageTick }),
                {
                    combatEvents: events.filter(e => tick - e.tick < 50),
                },
            );
        }
        return out;
    };
    const relogin = () => void (revision = 0);
    return { play, show, relogin };
};

describe('what the run remembers of a poison (safeSpotTracker)', () => {
    test('a false alarm of a login ends with the pin', () => {
        const { play } = run();
        expect(play(5, 94, [32]).poisonedAt).toBe(32);
        expect(play(95, 95).poisonedAt).toBeNull();
    });

    test('a poison its hits proved is kept after the pin has let it go', () => {
        const { play } = run();
        expect(play(5, 140, [32, 62, 92, 105]).poisonedAt).toBe(92);
    });

    test('from a client that marks its hits it is over when the pin says so', () => {
        const tracker = safeSpotTracker();
        const hit = { ...hitOf({ at: 32, damage: 7 }), poison: true as const };
        const at = (tick: number) => {
            tracker.observe({ ...world().tick(tick).build(), combatEvents: tick - 32 < 50 ? [hit] : [] });
            return tracker.poisonedAt!();
        };
        for (let t = 32; t <= 94; t++) expect(at(t)).toBe(32);
        expect(at(95)).toBeNull();
    });

    test('of a poison from before a new client it keeps what the hits there show', () => {
        const { play, relogin } = run();
        play(5, 170, [32, 62, 92, 122, 152]);
        relogin();
        const back = play(5, 60);
        expect(back.poisonedAt).toBe(back.tick - 55);
        expect(play(61, 68).poisonedAt).toBeNull();
    });

    test('a cure in the new client ends it', () => {
        const { play, show, relogin } = run();
        play(5, 170, [32, 62, 92, 122, 152]);
        relogin();
        expect(play(5, 9).poisonedAt).not.toBeNull();
        const cure = world().tick(10).message('You drink some of your antipoison potion.');
        expect(show(cure).poisonedAt).toBeNull();
        expect(show(world().tick(11)).poisonedAt).toBeNull();
    });

    test('fed the clients own ticks it does the same', () => {
        const tracker = safeSpotTracker();
        tracker.observe(world().tick(900).message('You have been poisoned!').build());
        tracker.observe(world().tick(12).build());
        expect(tracker.poisonedAt!()).toBe(12);
        tracker.observe(world().tick(20).message('You drink some of your antipoison potion.').build());
        expect(tracker.poisonedAt!()).toBeNull();
    });
});

interface Hit {
    at: number;
    damage?: number;
    /** The NPC, or the player, the bot faced when it landed. */
    source?: number;
    byPlayer?: boolean;
    /** The world as the hit shows. */
    edit?: (w: World) => World;
}

const hitOf = (h: Hit): CombatEvent => ({
    tick: h.at,
    type: 'damage_taken',
    damage: h.damage ?? 1,
    sourceType: h.byPlayer ? 'other_player' : 'npc',
    sourceIndex: h.source ?? -1,
    targetType: 'player',
    targetIndex: -1,
});

/** `hits` fed to one pin, each in the state of its tick, with every earlier hit still listed (50 ticks, as the client). */
function feed(hits: Hit[], pin = poisonPin()): BotWorldState {
    let events: CombatEvent[] = [];
    let out: BotWorldState | undefined;
    for (const h of hits) {
        events = [...events.filter(x => h.at - x.tick < 50), hitOf(h)];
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

describe('the first hit after a login', () => {
    const at = LOGIN_POISON_HIT_TICK;

    test('at the tick a kept poison hits first it is the poison, at once', () => {
        for (const damage of [1, 4, 8]) {
            const s = feed([{ at, damage }]);
            expect(poisonedAt(s)).toBe(at);
            expect(isAttacked(s)).toBe(false);
        }
    });

    const attacks: [string, Hit[]][] = [
        ['a tick early', [{ at: at - 1 }]],
        ['a tick late', [{ at: at + 1 }]],
        ['a 0', [{ at, damage: 0 }]],
        ['harder than a poison', [{ at, damage: 9 }]],
        ['a fight the bot faces', [{ at, source: 7 }]],
        ['an NPC facing the bot', [{ at, edit: w => w.npc('Goblin', 3230, 3230, { attacking: true }) }]],
        ['a spell landing on the bot', [{ at, edit: w => w.player({ spotanimId: 85 }) }]],
        ['not the first hit', [{ at: at - 4, damage: 0 }, { at }]],
    ];
    test.each(attacks)('%s is combat', (_, hits) => {
        const s = feed(hits);
        expect(poisonedAt(s)).toBeNull();
        expect(isAttacked(s)).toBe(true);
    });

    test('the poison is believed for two beats, and no longer when no second hit comes', () => {
        const pin = poisonPin();
        feed([{ at }], pin);
        const later = (tick: number) => poisonedAt(pin(world().tick(tick).build()));
        expect([60, 94, 95, 130].map(later)).toEqual([at, at, null, null]);
    });

    test('a second hit held up by an open bank keeps it, one before its time is an attack', () => {
        const late = [{ at }, { at: at + 38 }, { at: at + 68 }];
        expect(poisonedAt(feed(late.slice(0, 2)))).toBe(at);
        expect(poisonedAt(feed(late))).toBe(at + 68);
        expect(poisonedAt(feed([{ at }, { at: at + 20 }]))).toBeNull();
        // proven by three hits it keeps to the beat, as one no login began
        expect(poisonedAt(feed([...late, { at: at + 106 }]))).toBeNull();
    });

    test('counts from the login of the client that takes the place of a dead one', () => {
        const pin = poisonPin();
        feed(BEAT.slice(0, 1), pin);
        expect(poisonedAt(pin(world().tick(5).build()))).toBeNull();
        expect(poisonedAt(feed([{ at }], pin))).toBe(at);
    });

    test('a login no hit follows is left as it is', () => {
        const pin = poisonPin();
        for (let tick = 2; tick < 200; tick++) {
            const s = world().tick(tick).build();
            expect(pin(s)).toBe(s);
        }
    });
});

const proven = () => {
    const pin = poisonPin();
    feed(BEAT, pin);
    return pin;
};
/** Announced at 10, and hitting on far past that. */
const announced = () => {
    const pin = poisonPin();
    pin(world().tick(10).message('You have been poisoned!').build());
    pin(world().tick(130).player({ inCombat: true, lastDamageTick: 130 }).build());
    return pin;
};
const idle = (pin: ReturnType<typeof poisonPin>, tick: number) => pin(world().tick(tick).build());

const inWilderness = (w: World) => w.player({ at: { x: 3100, z: 3700 } }).otherPlayer('Attacker', 5);

describe('a poison known when its client dies', () => {
    test.each([
        ['proven', proven],
        ['announced', announced],
    ])('%s: is known at once in the next one, and keeps the beat it had', (_, known) => {
        const pin = known();
        expect(poisonOnly(idle(pin, 12))).toBe(true);
        for (const at of [19, 49, 79, 109]) {
            const s = feed([{ at }], pin);
            expect(poisonedAt(s)).toBe(at < 79 ? 19 : at);
            expect(isAttacked(s)).toBe(false);
        }
    });

    test.each([
        ['proven', proven],
        ['announced', announced],
    ])('%s: is over when no hit comes for two beats', (_, known) => {
        const pin = known();
        expect([12, 50, 74, 75, 90].map(tick => poisonedAt(idle(pin, tick)))).toEqual([12, 12, 12, null, null]);
    });

    test('a hit that is none of its own neither renews nor ends it', () => {
        const hits: Hit[] = [
            { at: 19, damage: 9 },
            { at: 19, damage: 0 },
            { at: 19, damage: 5, source: 7 },
            { at: 19, damage: 5, edit: w => w.npc('Goblin', 3230, 3230, { attacking: true }) },
            { at: 19, damage: 5, edit: w => w.player({ spotanimId: 85 }) },
            // a player who attacks, faced and not
            { at: 12, damage: 5, source: 5, byPlayer: true, edit: w => w.otherPlayer('Attacker', 5) },
            { at: 12, damage: 5, edit: inWilderness },
        ];
        for (const h of hits)
            for (const known of [proven, announced]) {
                const pin = known();
                expect(poisonOnly(idle(pin, 8))).toBe(true);
                expect(poisonedAt(feed([h], pin))).toBe(8);
                expect([40, 70, 71].map(tick => poisonedAt(idle(pin, tick)))).toEqual([8, 8, null]);
            }
    });

    test('a player in view who may not attack is no doubt', () => {
        const pin = proven();
        idle(pin, 8);
        expect(poisonedAt(feed([{ at: 12, damage: 5, edit: w => w.otherPlayer('Other', 5) }], pin))).toBe(12);
    });

    test('until three hits stand each must be without doubt; after them who faces whom no longer counts', () => {
        const at = LOGIN_POISON_HIT_TICK;
        for (const hits of [[{ at }], [{ at }, { at: at + 30 }]]) {
            const next = at + 30 * hits.length;
            expect(poisonOnly(feed([...hits, { at: next }]))).toBe(true);
            expect(poisonedAt(feed([...hits, { at: next, source: 7 }]))).toBeNull();
        }
        const three = [{ at }, { at: at + 30 }, { at: at + 60 }];
        expect(poisonedAt(feed([...three, { at: at + 90, source: 7 }]))).toBe(at + 60);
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
