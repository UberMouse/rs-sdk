import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import weed from '../../tasks/weed';
import { simulate } from '../simulate';
import { world } from '../world';

const AREA = { x: 2527, z: 3851, radius: 6 };
const HERB = { id: 5583, options: ['Weed'] };
const LINE = 'You manage to weed some herbs and give them to Gardener Gunnhild.';
const base = world()
    .player({ at: { x: 2527, z: 3851 } })
    .skill('Herblore', 46)
    .equipment({ name: 'Iron sickle', id: 3899 });
const garden = base.loc('Herbs', 2526, 3850, HERB).loc('Herbs', 2529, 3853, HERB).loc('Herbs', 2529, 3854, HERB);

/** Weed bares the herb five ticks on; `mine` says whether the line comes to the bot. */
const gardener =
    (mine: (n: number) => boolean) =>
    (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type !== 'interactLoc') return undefined;
        const [at, told] = [state.tick + 5, mine(++sent)];
        return s => {
            if (s.tick < at) return { ...s };
            const bare = {
                ...s,
                nearbyLocs: s.nearbyLocs.filter(l => l.x !== action.x || l.z !== action.z),
            };
            return told ? world(bare).message(LINE).build() : bare;
        };
    };
let sent = 0;
const run = (count: number, mine: (n: number) => boolean, timeline = garden.series(1)) => {
    sent = 0;
    return simulate(weed, { params: { count, area: AREA }, timeline, react: gardener(mine) });
};

describe('weed', () => {
    test('one herb after the other until the count is weeded', async () => {
        const r = await run(2, () => true);
        expect(r.result.reason).toBe('finish: weeded 2 herbs');
        expect(r.sends).toEqual(['Weed Herbs', 'Weed Herbs']);
    });

    test('a herb another player was first at does not count', async () => {
        const r = await run(1, n => n > 1);
        expect(r.result.reason).toBe('finish: weeded 1 herbs');
        expect(r.sends).toHaveLength(2);
    });

    test("the gardener's own herb is left alone, however near", async () => {
        const hers = garden.loc('Herbs', 2527, 3850, { ...HERB, id: 4675 });
        const r = await run(2, () => true, hers.series(1));
        expect(r.result.reason).toBe('finish: weeded 2 herbs');
        expect(r.sends).toHaveLength(2);
    });

    test('refused without a worn sickle, and under Herblore 35', async () => {
        const bare = await run(1, () => true, garden.equipment().series(1));
        expect(bare.result.reason).toContain('needs a worn sickle');
        const low = await run(1, () => true, garden.skill('Herblore', 34).series(1));
        expect(low.result.reason).toContain('needs Herblore 35');
        expect([...bare.sends, ...low.sends]).toEqual([]);
    });
});
