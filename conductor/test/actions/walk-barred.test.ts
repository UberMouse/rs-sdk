// walkTo and a door whose script turns the account away (lib/barred-doors.ts): King Lathas's training ground gate,
// which a guard holds shut until Biohazard is done (combat_training_camp.rs2:39).
import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotWorldState } from '../../../sdk/types';
import { walkTo } from '../../actions/walk';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { barredDoors } from '../../lib/barred-doors';
import { sameTile } from '../../lib/connectors';
import { WORLD } from '../../lib/world-index';
import { fakePaths } from '../paths';
import { walking } from '../react';
import { world } from '../world';

const GATE_DOOR = { level: 0, x: 2517, z: 3356, shape: 0, angle: 1, blockrange: true };
const SOUTH = { x: 2517, z: 3352 };
const NORTH = { x: 2517, z: 3362 };

const at = (quest: 'none' | 'started' | 'done') =>
    world()
        .player({ at: SOUTH })
        .quests(quest === 'none' ? {} : { biohazard: quest })
        .loc('Gate', GATE_DOOR.x, GATE_DOOR.z, { options: ['Open'] })
        .build();

const barredTiles = (s: BotWorldState, met?: string[]) =>
    barredDoors(s, met)
        .filter(d => d.z === GATE_DOOR.z && (d.x === 2517 || d.x === 2518))
        .map(d => d.x);

async function walk(quest: 'none' | 'done') {
    // The route runs through the gate unless the walk walls it, and then there is none.
    const paths = fakePaths(
        (_from, to, avoid) =>
            avoid.some(d => d.x === GATE_DOOR.x && d.z === GATE_DOOR.z)
                ? { success: false, waypoints: [], error: 'no route' }
                : {
                      success: true,
                      reachedDestination: true,
                      waypoints: [
                          { x: 2517, z: 3356, level: 0 },
                          { ...to, level: 0 },
                      ],
                  },
        [GATE_DOOR],
    );
    const driver = new TimelineDriver([at(quest)], { react: walking() });
    const run = await interpret(
        walkTo({ ...OP_ALONE, state: () => driver.state(), pathfinder: paths }, NORTH.x, NORTH.z, 0),
        {
            driver,
        },
    );
    if (run.kind !== 'returned') throw new Error('walk did not return');
    const opens = driver.commands.filter(c => c.type === 'send' && c.action.type === 'interactLoc');
    return { result: run.value, opens: opens.length };
}

/** Whether the walker door of `loc` is barred to the bot in `s`. */
const bars = (loc: string, s: BotWorldState) => {
    const tiles = WORLD.gates.filter(g => g.trigger === `oploc1,${loc}`).map(g => g.tile);
    return barredDoors(s).some(d => tiles.some(t => sameTile(t, d)));
};

const mining = (level: number) => world().skill('Mining', level).build();

describe('a gate the account may not pass', () => {
    test('a skill door is barred under its level, a worn-item door without the item worn', () => {
        expect(bars('miningguilddoor', mining(59))).toBe(true);
        expect(bars('miningguilddoor', mining(60))).toBe(false);
        expect(bars('_ball_irongate', world().build())).toBe(true);
        // Boosted past the level, the door may open: the guild script reads the current level.
        const boosted = world().skill('Mining', 59).build();
        boosted.skills.find(s => s.name === 'Mining')!.level = 62;
        expect(bars('miningguilddoor', boosted)).toBe(false);
    });

    test('a door checked only on the way in is never walled: the way out stays open', () => {
        expect(bars('_sheepherder_gate', world().quests({}).build())).toBe(false);
        expect(bars('hauntedmine_rewarddoor_l', world().build())).toBe(false);
    });

    test('is barred until its quest is done', () => {
        expect(barredTiles(at('none'))).toEqual([2517, 2518]);
        expect(barredTiles(at('done'))).toEqual([]);
        // A started quest may be at the stage that opens a gate, and the caller may know it is done.
        expect(barredTiles(at('started'))).toEqual([]);
        expect(barredTiles(at('none'), ['quest:biohazard'])).toEqual([]);
    });

    test('the walk neither routes through it nor sends it Open', async () => {
        const w = await walk('none');
        expect(w.result).toMatchObject({ ok: false, reason: 'no-path' });
        expect(w.opens).toBe(0);
    });

    test('with the quest done the walk opens it', async () => {
        expect((await walk('done')).opens).toBeGreaterThan(0);
    });
});
