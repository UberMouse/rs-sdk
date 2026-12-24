import { describe, expect, test } from 'bun:test';
import { configId } from '../../lib/packs';
import underground from '../../tasks/underground-pass';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const bot = (x: number, z: number, level = 0): World => world().player({ at: { x, z, level }, hp: 70, maxHp: 74 });
const locId = (name: string) => configId('loc', name)!;
const rock = (w: World) =>
    w.loc('Rockslide', 2478, 9721, { id: locId('rockslide2_obstacle_upass'), options: ['Climb-over'] });
const run = (states: ReturnType<World['build']>[], to: string) =>
    simulate(underground, { params: { to }, timeline: states });

describe('underground-pass', () => {
    test('climbs the first rockslide and is done in the section it asked for', async () => {
        const r = await run([rock(bot(2479, 9721)).build(), rock(bot(2477, 9721)).tick(3).build()], 'slide');
        expect(r.sends).toEqual(['Climb-over Rockslide']);
        expect(r.result).toMatchObject({ status: 'done', code: 'there' });
    });

    test('a slip is tried again', async () => {
        const start = rock(bot(2479, 9721));
        const slipped = start.tick(1).player({ hp: 67 }).message('...but you slip back down.');
        const over = rock(bot(2477, 9721));
        const r = await run(
            [
                start.build(),
                slipped.tick(1).build(),
                slipped.tick(2).build(),
                slipped.tick(3).build(),
                over.tick(5).build(),
            ],
            'slide',
        );
        expect(r.sends.length).toBe(2);
        expect(r.result).toMatchObject({ status: 'done', code: 'there' });
        expect(r.result.diagnostics).toMatchObject({ misses: { entrance: 1 } });
    });

    test('a missing Rope ends the walk by name, not in clicks', async () => {
        const w = bot(2462, 9699).loc('Rock', 2460, 9699, { id: locId('loc_2276') });
        const r = await run([w.build()], 'traps');
        expect(r.sends).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-item' });
    });

    test('the well before the orbs are burnt says so', async () => {
        const w = bot(2464, 9677).loc('Well', 2416, 9674, { id: locId('cave_well'), options: ['Climb-down'] });
        const blast = w.tick(1).message('... A mystical force seems to blast you out of the well!');
        const r = await run([w.build(), blast.tick(2).build()], 'cells');
        expect(r.result).toMatchObject({ status: 'failed', code: 'orbs' });
    });

    test('a fall on the grid is climbed out of, and that band is not tried again', async () => {
        const pit = bot(2395, 9561)
            .tick(1)
            .message("It's a trap!")
            .loc('Protruding rocks', 2395, 9560, { id: locId('upass_grilltrap_hand_holds'), options: ['Climb'] });
        const r = await run(
            [bot(2477, 9677).build(), pit.tick(1).build(), pit.tick(2).build(), bot(2477, 9677).tick(4).build()],
            'traps',
        );
        const walks = r.commands.flatMap(c => (c.type === 'send' && c.action.type === 'walkTo' ? [c.action] : []));
        expect(r.sends).toContain('Climb Protruding rocks');
        expect(walks[0]).toMatchObject({ x: 2474, z: 9677 });
        // band 3 is out: off to the row of a band beside it
        expect(walks[1]).toMatchObject({ x: 2477 });
        expect(walks[1]!.z).not.toBe(9677);
    });

    test('outside the Pass it does nothing', async () => {
        const r = await run([bot(2436, 3315).build()], 'traps');
        expect(r.sends).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'outside' });
    });
});
