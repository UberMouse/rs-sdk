// The thieving task over states a live run published (conductor4w3, 2026-12-22, default publish), trimmed to what it
// reads, with the real collision pathfinder: fixtures/thieving-castle-door.json holds ticks 176 to 186, each entry the
// keys that changed since the one before.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { collisionPaths } from '../../actions/paths';
import thieving from '../../tasks/thieving';
import { simulate } from '../simulate';
import { xpStop } from '../stops';

const patches = JSON.parse(
    readFileSync(join(import.meta.dir, '../fixtures/thieving-castle-door.json'), 'utf8'),
) as Partial<BotWorldState>[];
let previous = {} as BotWorldState;
const recorded = patches.map(p => (previous = { ...previous, ...p }));

test('opens the shut castle door to the Men behind it, and stops on the late XP before picking again', async () => {
    const r = await simulate(thieving, {
        // The area that run had: the one free Man outside the castle stands just past it.
        params: { npc: 'Man', area: { x: 3222, z: 3218, radius: 13 } },
        timeline: recorded,
        pathfinder: collisionPaths,
        stops: xpStop('Thieving')(200),
    });
    expect(r.result.reason).toBe('reached +200 Thieving xp');
    // The recording's bot stands three ticks behind the door before its attempt, so the click goes out once more
    // (PICKPOCKET_RESEND_TICKS); nothing is picked after the success while its XP is still to come.
    expect(r.sends).toEqual(['Open Large door', 'Pickpocket Man', 'Pickpocket Man']);
});
