import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import type { TimelineOptions } from '../../core/drivers/timeline';
import { LOST_GIVE_UP_TICKS } from '../../lib/lost';
import { isRefusal, REFUSED_LIMIT, refusedRail } from '../../lib/refused';
import combat from '../../tasks/combat';
import { said } from '../react';
import { simulate } from '../simulate';
import { world } from '../world';

const HELPLESS = 'You have no reason to attack a helpless dog!';
const base = world().skill('Attack', 1, 0).combatStyle(0);

/** The rail fed one state a tick; `edit` varies each. The index of the state it trips on, or -1. */
const tripsAt = (n: number, edit: (i: number) => ReturnType<typeof world>) => {
    const rail = refusedRail(edit(0).build());
    for (let i = 1; i <= n; i++) if (rail(edit(i).tick(i).build())) return i;
    return -1;
};

/** The same refusal arriving on every tick up to `i`, `messages[i % n]` on tick i. */
const saying = (i: number, ...messages: string[]) => {
    let w = base;
    for (let t = 1; t <= i; t++) w = w.tick(t).message(messages[t % messages.length]!);
    return w;
};

/** Another player saying the refusal's words, once a tick. */
const playerChat = (i: number) => {
    let w = base;
    for (let t = 1; t <= i; t++) w = w.tick(t).message(HELPLESS, 2);
    return w;
};

describe('refusedRail', () => {
    test('trips on the limit-th arrival of one refusal', () => {
        expect(tripsAt(40, i => saying(i, HELPLESS))).toBe(REFUSED_LIMIT);
    });

    test('counts each message by itself', () => {
        const two = ["I can't reach that!", 'The door is locked.'];
        expect(tripsAt(60, i => saying(i, ...two))).toBe(2 * REFUSED_LIMIT - 1);
    });

    test("somebody else's fight counts only once it has lasted", () => {
        const theirs = 'Someone else is fighting that.';
        expect(tripsAt(REFUSED_LIMIT + 5, i => saying(i, theirs))).toBe(-1);
        expect(tripsAt(LOST_GIVE_UP_TICKS + 20, i => saying(i, theirs))).toBeGreaterThanOrEqual(LOST_GIVE_UP_TICKS);
    });

    test('XP or an inventory change starts the count over', () => {
        expect(tripsAt(40, i => saying(i, HELPLESS).skill('Attack', 1, Math.floor(i / 15)))).toBe(-1);
        expect(tripsAt(40, i => saying(i, HELPLESS).inv('Coins', 1 + Math.floor(i / 15)))).toBe(-1);
    });

    test('messages already there as the run starts are not its own', () => {
        const old = saying(REFUSED_LIMIT + 5, HELPLESS);
        expect(tripsAt(40, () => old)).toBe(-1);
    });

    test('ordinary repeats and player chat are no refusal', () => {
        for (const text of [
            "I'm already under attack!",
            "You fail to pick the man's pocket.",
            "You've been stunned!",
            "You can't do that while you're stunned!",
            'There is currently no ore available in this rock.',
            'You attempt to catch a fish.',
            'You swing your axe at the tree.',
        ])
            expect(isRefusal(text)).toBe(false);
        expect(tripsAt(40, playerChat)).toBe(-1);
    });
});

describe('a recorded run against a guard dog', () => {
    // conductor4w9, 2026-12-22T13-45-09Z: a combat run on Temple guardians' ground that the server answered "helpless dog".
    const dec = new StateDecoder();
    const states = readRecording(join(import.meta.dir, '../fixtures/refused-dog.ticks.ndjson.gz')).records.flatMap(r =>
        r.k === 'p' ? [dec.decode(r.d, r.x)] : [],
    );

    test('trips the rail on the live refusals', () => {
        const rail = refusedRail(states[0]!);
        const tripped = states.map(rail).find(r => r !== null);
        expect(tripped).toEqual({ message: HELPLESS, times: REFUSED_LIMIT });
    });
});

/** As the live server answers a dog: the bot faces it for a tick, with the refusal. */
const refusing: TimelineOptions['react'] = (action, state) =>
    action.type === 'interactNpc'
        ? s => said(HELPLESS, state.tick + 1)(s.tick === state.tick + 1 ? world(s).fighting(5).build() : s)
        : undefined;

describe('the engine ends a run that is refused over and over', () => {
    const COOP = { x: 3231, z: 3295 };
    const dogs = world()
        .player({ at: COOP })
        .skill('Attack', 1, 0)
        .combatStyle(0)
        .npc('Guard dog', COOP.x + 1, COOP.z, { index: 5, options: ['Attack'] });
    test('failed, code refused, naming the message and the target', async () => {
        const r = await simulate(combat, {
            params: { target: 'Guard dog', area: { ...COOP, radius: 8 } },
            timeline: [dogs.build()],
            react: refusing,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('refused');
        expect(r.result.reason).toContain(HELPLESS);
        expect(r.result.reason).toContain('Attack Guard dog');
    });
});
