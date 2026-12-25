import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { chop } from '../../actions/chop';
import { mine } from '../../actions/mine';
import { pick } from '../../actions/pick';
import { type TimelineOptions } from '../../core/drivers/timeline';
import { type World, world } from '../world';
import { runOp } from './harness';

const COPPER = /^copper ore$/i;
const at = { x: 3285, z: 3365 };
const ROCK_ID = 2090;
const quarry = world().loc('Rocks', at.x, at.z, { id: ROCK_ID, options: ['Mine', 'Prospect'] });
const rock = quarry.build().nearbyLocs[0]!;
/** The rock is mined out: the depleted rock (another loc id) stands on its tile. */
const depleted = world().loc('Rocks', at.x, at.z, { id: 450, options: ['Mine', 'Prospect'] });

const run = (
    states: BotWorldState[],
    opts: TimelineOptions = {},
    target = rock,
    mining: Parameters<typeof mine>[3] = {},
) => runOp(states, ctx => mine(ctx, target, COPPER, mining), opts);

/** One state a tick, mined with `startTicks`. */
const go = (w: (i: number) => World) =>
    run(
        Array.from({ length: 40 }, (_, i) => w(i).tick(i).build()),
        {},
        rock,
        { startTicks: 5 },
    );

describe('mine', () => {
    test('ore gained as the rock depletes is still a success', async () => {
        const { result } = await run(quarry.series(10, (w, i) => (i >= 3 ? depleted.inv('Copper ore', 1).tick(i) : w)));
        expect(result).toEqual({ ok: true });
    });

    test('a gem in the last slot ends the wait at once', async () => {
        const packed = quarry.inv('Copper ore', 27);
        const { result, driver } = await run(
            packed.series(40, (w, i) => (i >= 3 ? w.inv('Uncut emerald', 1, { id: 1621 }).tick(i) : w)),
        );
        expect(result).toMatchObject({ ok: false, reason: 'pack-full' });
        expect(driver.state().tick).toBe(3);
    });

    test('a pack still full of what was sent to be dropped does not end the wait', async () => {
        const packed = quarry.inv('Copper ore', 27);
        const { result } = await run(
            packed
                .inv('Coins', 1680, { id: 995 })
                .series(20, (w, i) => (i >= 6 ? quarry.inv('Copper ore', 28).tick(i) : i >= 2 ? packed.tick(i) : w)),
        );
        expect(result).toEqual({ ok: true });
    });

    describe('with startTicks', () => {
        const SWING = 624;
        const beside = { x: at.x - 1, z: at.z };
        const far = { x: at.x - 9, z: at.z };
        const lost = { ok: false, reason: 'click-lost' };
        test('standing with no swing for that long is a lost click', async () => {
            const { result, driver } = await go(() => quarry.player({ at: beside }));
            expect(result).toMatchObject(lost);
            expect(driver.state().tick).toBe(5);
        });
        test('the animation of a cast before it is not a swing', async () => {
            const { result } = await go(i => quarry.player({ at: beside, animId: i === 1 ? 725 : -1 }));
            expect(result).toMatchObject(lost);
        });
        test('the run there does not count', async () => {
            const { result, driver } = await go(i => quarry.player({ at: i < 7 ? { ...far, x: far.x + i } : beside }));
            expect(result).toMatchObject(lost);
            expect(driver.state().tick).toBe(12);
        });
        test('once a swing has begun it waits for the ore, however long the swings show nothing', async () => {
            const { result } = await go(i =>
                quarry.player({ at: beside, animId: i === 3 ? SWING : -1 }).inv('Copper ore', i >= 20 ? 1 : 0),
            );
            expect(result).toEqual({ ok: true });
        });
    });

    test('ore sent to be dropped just before leaves the count first; the ore that replaces it is a gain', async () => {
        const carrying = quarry.inv('Copper ore', 1);
        const { result } = await run(
            carrying.series(20, (w, i) => (i >= 10 ? carrying.tick(i) : i >= 3 ? quarry.tick(i) : w)),
        );
        expect(result).toEqual({ ok: true });
    });
});

const bare = (s: BotWorldState) => ({ ...s, nearbyLocs: [] });
const ore = (s: BotWorldState, n: number) => world(s).inv('Copper ore', n).build();
const gathers = [
    { name: 'chop', option: 'Chop down', gone: 'felled-by-other', op: chop },
    { name: 'mine', option: 'Mine', gone: 'rock-gone', op: mine },
    { name: 'pick', option: 'Pick', gone: 'gone', op: pick },
];

describe.each(gathers)('$name', ({ option, gone, op }) => {
    const there = world()
        .loc('Thing', at.x, at.z, { options: [option] })
        .inv('Copper ore', 3);
    const loc = there.build().nearbyLocs[0]!;
    const runs = async (from3: (s: BotWorldState) => BotWorldState) =>
        runOp<{ ok: boolean }>(
            there.series(5000).map((s, i) => (i >= 3 ? from3(s) : s)),
            ctx => op(ctx, loc, COPPER),
        );

    test('one more held is a success; the loc gone, or nothing at all, with what was carried is none', async () => {
        const got = await runs(s => ore(s, 4));
        expect(got.result).toEqual({ ok: true });
        expect(got.sends).toMatchObject([{ type: 'interactLoc', ...at, locId: loc.id, optionIndex: 1 }]);
        expect((await runs(bare)).result).toMatchObject({ ok: false, reason: gone });
        expect((await runs(s => s)).result).toMatchObject({ ok: false, reason: 'timeout' });
    });
});
