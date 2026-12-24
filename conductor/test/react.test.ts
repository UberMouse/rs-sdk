import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../sdk/types';
import { prayerActive, prayerIndex } from '../actions/prayer';
import { TimelineDriver } from '../core/drivers/timeline';
import { prayerClicks } from './react';
import { world } from './world';

const MELEE = prayerIndex('Protect from Melee')!;
const MAGIC = prayerIndex('Protect from Magic')!;
const click = (index: number) => ({ type: 'togglePrayer', prayerIndex: index, reason: 'test' }) as const;
const praying = (...on: number[]): BotWorldState => {
    const s = world().build();
    return { ...s, prayers: { ...s.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => on.includes(i)) } };
};
/** Whether Protect from Melee is on at each tick of `script`, with `clicks` made at tick 0. */
async function melee(script: BotWorldState[], ...clicks: number[]): Promise<boolean[]> {
    const driver = new TimelineDriver(script, { react: prayerClicks });
    const seen = [prayerActive(driver.state(), MELEE)];
    for (const c of clicks) await driver.send(click(c));
    while (seen.length < script.length) seen.push(prayerActive(await driver.nextTick(), MELEE));
    return seen;
}

describe('prayerClicks', () => {
    test('a click holds when the script puts the prayer on by itself later', async () => {
        const script = [praying(), praying(), praying(MELEE), praying(MELEE)];
        expect(await melee(script, MELEE)).toEqual([false, true, true, true]);
    });

    test('once the script has shown it, the script may put it off again', async () => {
        const script = [praying(), praying(), praying(MELEE), praying()];
        expect(await melee(script, MELEE)).toEqual([false, true, true, false]);
    });

    test('off and on again within one tick, a flick, leaves it on', async () => {
        const script = [praying(MELEE), praying(MELEE), praying(MELEE)];
        expect(await melee(script, MELEE, MELEE)).toEqual([true, true, true]);
    });

    test('another overhead prayer that goes on puts it off', async () => {
        const script = [praying(MELEE), praying(MELEE), praying(MELEE)];
        expect(await melee(script, MAGIC)).toEqual([true, false, false]);
    });
});
