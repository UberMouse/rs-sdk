import { expect, test } from 'bun:test';
import type { NearbyLoc } from '../../../../sdk/types';
import { obstacle } from '../../../actions/obstacle';
import { itestTimeout, withFixtureBot } from '../harness';
import { runLive } from './live';

// The Gnome Stronghold course (server/content/maps/m38_53.jm2); no other test goes there.
const START = { x: 2474, z: 3436 };
/** The log balance sits on a bridge-flagged tile: the client never lists it, so the loc is built from the map. */
const LOG: NearbyLoc = {
    id: 2295,
    name: 'Log balance',
    x: 2474,
    z: 3435,
    level: 0,
    distance: 1,
    optionsWithIndex: [{ text: 'Walk-across', opIndex: 1 }],
    options: ['Walk-across'],
};

test(
    'obstacle walks the log balance and gains Agility XP on the far side',
    async () => {
        await withFixtureBot({ position: START, skills: { Agility: 1 } }, async ({ sdk }) => {
            const r = await runLive(sdk, ctx => obstacle(ctx, LOG, /^walk-across$/i));
            expect(r).toMatchObject({ ok: true });
            const s = sdk.getState()!;
            expect(s.skills.find(k => k.name === 'Agility')!.experience).toBeGreaterThan(0);
            expect(s.player!.worldZ).toBeLessThan(3432);
        });
    },
    itestTimeout({ taskMinutes: 1 }),
);
