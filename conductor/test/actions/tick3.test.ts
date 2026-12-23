import { describe, expect, test } from 'bun:test';
import {
    BEAT_DRY_TICKS,
    beat,
    beatIsDry,
    beatIsPoor,
    beatItems,
    type BeatProgress,
    type BeatScore,
    SHAFTS_MAKE_ONE,
} from '../../actions/tick3';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import type { BotAction } from '../../../sdk/types';
import { world } from '../world';

const held = world().inv('Knife', 1).inv('Logs', 1);
const CLICK: BotAction = { type: 'interactNpc', npcIndex: 7, optionIndex: 1, reason: 'click' };

/** A beat with `refuse`'s send refused: what was sent, what `beat` returned, and the ticks it took. */
async function run(click: () => BotAction | null, refuse?: BotAction['type']) {
    const driver = new TimelineDriver(held.series(5), {
        respond: a => (a.type === refuse ? { success: false, message: `no ${a.type}` } : undefined),
    });
    const items = beatItems(driver.state());
    if (!items) throw new Error('no beat items');
    const r = await interpret(beat(items, click), { driver });
    if (r.kind !== 'returned') throw new Error(`beat ${r.kind}`);
    const sent = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    return { sent, types: sent.map(a => a.type), refused: r.value, ticks: driver.ticksElapsed };
}

const ALL = ['useItemOnItem', 'clickComponent', 'closeModal', 'interactNpc'] as const;

describe('beat', () => {
    test('uses the knife on the log, answers Make 1, drops the cut, then clicks, all on one tick', async () => {
        const r = await run(() => CLICK);
        expect(r.types).toEqual([...ALL]);
        expect(r.sent[1]).toMatchObject({ componentId: SHAFTS_MAKE_ONE });
        expect(r).toMatchObject({ refused: null, ticks: 0 });
    });

    test('with nothing to click the cut is still dropped', async () => {
        expect((await run(() => null)).types).toEqual(['useItemOnItem', 'clickComponent', 'closeModal']);
    });

    test.each([...ALL])('a refused %s holds no other send back and is what the beat returns', async type => {
        const r = await run(() => CLICK, type);
        expect(r.types).toEqual([...ALL]);
        expect(r.refused).toBe(`no ${type}`);
    });

    test('nothing goes out before the middle of the tick', async () => {
        const driver = new TimelineDriver(held.series(5));
        const sentAtHold: number[] = [];
        const timed = Object.assign(driver, {
            midTick: async () => void sentAtHold.push(driver.commands.length),
        });
        await interpret(
            beat(beatItems(driver.state())!, () => CLICK),
            { driver: timed },
        );
        expect(sentAtHold).toEqual([0]);
        expect(driver.commands.length).toBe(4);
    });

    test('the click is chosen before the knife goes out', async () => {
        const driver = new TimelineDriver(held.series(5));
        let sentBefore: number | undefined;
        await interpret(
            beat(beatItems(driver.state())!, () => {
                sentBefore = driver.commands.length;
                return CLICK;
            }),
            { driver },
        );
        expect(sentBefore).toBe(0);
    });

    test('beatItems needs both the knife and plain Logs', () => {
        expect(beatItems(world().inv('Knife', 1).inv('Willow logs', 1, { id: 1519 }).build())).toBeNull();
        expect(beatItems(world().inv('Logs', 1).build())).toBeNull();
    });
});

/** The tick beats every `every` ticks first go dry, XP read from `xpAt`, or null by `until`. */
const beats = (xpAt: (tick: number) => number, every = 3, until = BEAT_DRY_TICKS + 30) => {
    const memory: { beats: BeatProgress | null } = { beats: null };
    for (let tick = 0; tick <= until; tick += every) if (beatIsDry(memory, xpAt(tick), tick)) return tick;
    return null;
};

describe('beatIsDry', () => {
    test('dry after BEAT_DRY_TICKS of beats with no XP', () => {
        expect(beats(() => 0)).toBe(BEAT_DRY_TICKS);
    });

    test('XP starts the count again', () => {
        expect(beats(tick => (tick >= 300 ? 10 : 0), 3, 850)).toBeNull();
        expect(beats(tick => (tick >= 300 ? 10 : 0), 3, 950)).toBe(300 + BEAT_DRY_TICKS);
    });

    test('a gap between beats starts the count again', () => {
        const memory = { beats: { xp: 0, gainTick: 0, beatTick: 500 } };
        expect(beatIsDry(memory, 0, 900)).toBe(false);
        expect(memory.beats.gainTick).toBe(900);
    });
});

/** The tick on which beats that catch every `gap` ticks are given up against `plain`, or null if never. */
const givenUpAt = (gap: number, plain: number, until = 3000) => {
    const memory: { score?: BeatScore } = {};
    for (let tick = 0; tick <= until; tick++) if (beatIsPoor(memory, Math.floor(tick / gap), plain, 1)) return tick;
    return null;
};

describe('beatIsPoor', () => {
    const plain = 0.056; // harpoon at Fishing 99: a catch every 18 ticks

    test('beats that catch nothing are given up in about 140 ticks', () => {
        expect(givenUpAt(100_000, plain)).toBe(143);
    });

    test('beats at the plain rate are given up, later', () => {
        const at = givenUpAt(18, plain)!;
        expect(at).toBeGreaterThan(450);
        expect(at).toBeLessThan(700);
    });

    test('beats at twice the plain rate are kept', () => {
        expect(givenUpAt(9, plain)).toBeNull();
    });
});
