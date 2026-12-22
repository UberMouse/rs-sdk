import { describe, expect, test } from 'bun:test';
import { BEAT_DRY_TICKS, beat, beatIsDry, beatItems, type BeatProgress, SHAFTS_MAKE_ONE } from '../../actions/tick3';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import type { BotAction } from '../../../sdk/types';
import { world } from '../world';

const held = world().inv('Knife', 1).inv('Logs', 1);
const CLICK: BotAction = { type: 'interactNpc', npcIndex: 7, optionIndex: 1, reason: 'click' };

async function run(click: () => BotAction | null, refuseFirst = false) {
    let sends = 0;
    const driver = new TimelineDriver(held.series(5), {
        respond: () => (refuseFirst && sends++ === 0 ? { success: false, message: 'a modal' } : undefined),
    });
    const items = beatItems(driver.state());
    if (!items) throw new Error('no beat items');
    await interpret(beat(items, click), { driver });
    return driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
}

describe('beat', () => {
    test('uses the knife on the log, answers Make 1, drops the cut, then clicks, all on one tick', async () => {
        const sent = await run(() => CLICK);
        expect(sent.map(a => a.type)).toEqual(['useItemOnItem', 'clickComponent', 'closeModal', 'interactNpc']);
        expect(sent[1]).toMatchObject({ componentId: SHAFTS_MAKE_ONE });
    });

    test('with nothing to click the cut is still dropped', async () => {
        expect((await run(() => null)).map(a => a.type)).toEqual(['useItemOnItem', 'clickComponent', 'closeModal']);
    });

    test('a refused knife use answers no menu but still clicks', async () => {
        expect((await run(() => CLICK, true)).map(a => a.type)).toEqual(['useItemOnItem', 'interactNpc']);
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
