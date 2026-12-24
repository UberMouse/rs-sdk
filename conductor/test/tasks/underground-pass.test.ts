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

const atBridge = () => bot(2448, 9716).npc('Koftik', 2447, 9716, { options: ['Talk-to'] });
const spades = { id: configId('obj', 'spade')! };

const fed = (x: number, z: number, hp: number) =>
    bot(x, z)
        .player({ hp, maxHp: 64 })
        .inv('Swordfish', 2, { id: configId('obj', 'swordfish')!, options: [{ text: 'Eat', opIndex: 1 }] });

describe('underground-pass', () => {
    test('climbs the first rockslide and is done in the section it asked for', async () => {
        const r = await run([rock(bot(2479, 9721)).build(), rock(bot(2477, 9721)).tick(3).build()], 'slide');
        expect(r.sends).toEqual(['Climb-over Rockslide']);
        expect(r.result).toMatchObject({ status: 'done', code: 'there' });
    });

    test('with the unicorn dead the way to the boulder ends in the ruins, where the pipe comes out', async () => {
        const pipe = bot(2419, 9605).loc('Pipe', 2417, 9605, {
            id: locId('upass_pipe6'),
            options: ['Squeeze-through'],
        });
        const r = await run([pipe.build(), bot(2387, 9605).tick(8).build()], 'boulder');
        expect(r.sends).toEqual(['Squeeze-through Pipe']);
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

    test('a full pack eats a fish before Koftik is asked for his cloth', async () => {
        const w = atBridge()
            .inv('Swordfish', 2, { id: configId('obj', 'swordfish')! })
            .inv('Spade', 26, spades);
        const r = await run([w.build(), w.tick(4).build()], 'rope');
        expect(r.sends.slice(0, 2)).toEqual(['Eat Swordfish', 'Talk-to Koftik']);
        expect(r.result.status).toBe('failed');
    });

    test('a full pack eats a fish before the arrow is wrapped', async () => {
        const w = atBridge()
            .inv('Swordfish', 2, { id: configId('obj', 'swordfish')! })
            .inv('Damp cloth', 1, { id: configId('obj', 'damp_cloth')! })
            .inv('Spade', 25, spades);
        expect((await run([w.build()], 'rope')).sends[0]).toBe('Eat Swordfish');
    });

    test('the lit arrow goes on before the bow, which may need its slot for a shield', async () => {
        const w = atBridge()
            .inv('Lit arrow', 1, { id: configId('obj', 'litarrow')!, options: [{ text: 'Wield', opIndex: 2 }] })
            .inv('Willow shortbow', 1, {
                id: configId('obj', 'willow_shortbow')!,
                options: [{ text: 'Wield', opIndex: 2 }],
            })
            .inv('Spade', 26, spades);
        expect((await run([w.build(), w.tick(4).build()], 'rope')).sends[0]).toMatch(/arrow/i);
    });

    test('a full pack with nothing to eat ends the walk by name', async () => {
        const r = await run([atBridge().inv('Spade', 28, spades).build()], 'rope');
        expect(r.sends).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'no-room' });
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
            [bot(2477, 9677).build(), ...[1, 2, 3, 4].map(t => pit.tick(t).build()), bot(2477, 9677).tick(6).build()],
            'traps',
        );
        const walks = r.commands.flatMap(c => (c.type === 'send' && c.action.type === 'walkTo' ? [c.action] : []));
        expect(r.sends).toContain('Climb Protruding rocks');
        expect(walks[0]).toMatchObject({ x: 2474, z: 9677 });
        // band 3 is out: off to the row of a band beside it
        expect(walks[1]).toMatchObject({ x: 2477 });
        expect(walks[1]!.z).not.toBe(9677);
    });

    test('it eats in the pit though the damage of the fall shows a tick late', async () => {
        const pit = (tick: number, hp: number) =>
            fed(2395, 9561, hp)
                .tick(tick)
                .message("It's a trap!")
                .loc('Protruding rocks', 2395, 9560, { id: locId('upass_grilltrap_hand_holds'), options: ['Climb'] })
                .build();
        const r = await run([fed(2477, 9677, 46).build(), pit(1, 46), pit(2, 31), pit(3, 31)], 'traps');
        expect(r.sends.filter(x => /Swordfish|Climb/.test(x))[0]).toMatch(/Swordfish/);
    });

    test('the next walk of the same character knows the band that dropped it', async () => {
        const r = await run([bot(2477, 9677).build()], 'traps');
        const walks = r.commands.flatMap(c => (c.type === 'send' && c.action.type === 'walkTo' ? [c.action] : []));
        expect(walks[0]!.z).not.toBe(9677);
    });

    test('in the pit it keeps the rabbit that Regicide brings for a guard', async () => {
        const w = bot(2395, 9561)
            .player({ hp: 40, maxHp: 74 })
            .loc('Protruding rocks', 2395, 9560, { id: locId('upass_grilltrap_hand_holds'), options: ['Climb'] })
            .inv('Cooked rabbit', 1, { id: configId('obj', 'cooked_rabbit')!, options: [{ text: 'Eat', opIndex: 1 }] });
        const r = await run([w.build()], 'traps');
        expect(r.sends[0]).toBe('Climb Protruding rocks');
    });

    test('outside the Pass it does nothing', async () => {
        const r = await run([bot(2436, 3315).build()], 'traps');
        expect(r.sends).toEqual([]);
        expect(r.result).toMatchObject({ status: 'failed', code: 'outside' });
    });
});
