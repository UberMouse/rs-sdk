import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { configId } from '../../lib/packs';
import iban from '../../tasks/iban';
import { consume } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const ARM = configId('seq', 'sitting_throne_attack')!;
const FIRST_ARM = 3;
const inTemple = (x = 2142, hp = 61): World =>
    world()
        .player({ at: { x, z: 4647, level: 1 }, hp, maxHp: 61 })
        .inv('Doll of iban', 1, { id: configId('obj', 'ibandoll')! })
        .inv('Lobster', 1, { id: 379 })
        .inv('Lobster', 1, { id: 379 });
/** `n` ticks of the temple: his arm goes up on every tenth. */
const temple = (w: World, n = 80): BotWorldState[] =>
    w
        .npc('Lord Iban', 2133, 4647, { id: configId('npc', 'iban')! })
        .series(n)
        .map((s, i) => ({
            ...s,
            nearbyNpcs: s.nearbyNpcs.map(npc => ({ ...npc, animId: i % 10 === FIRST_ARM ? ARM : -1 })),
        }));
/** `s` with the bot at `x`, and what the game says. */
const at = (s: BotWorldState, x: number, said?: string): BotWorldState => ({
    ...s,
    player: { ...s.player!, worldX: x },
    ...(said && {
        gameMessages: [...s.gameMessages, { text: said, tick: s.tick, type: 0, sender: '' } as never],
    }),
});
/** The server answers `late` ticks after a click; the first `missed` throws are stopped by a bolt. */
const server = (first: number, { late = 1, missed = 0 } = {}) => {
    const throws: number[] = [];
    const walks: number[] = [];
    const react = (a: BotAction, sent: BotWorldState) => {
        if (a.type === 'walkTo') {
            walks.push(sent.tick - first);
            return (s: BotWorldState) => at(s, 2142);
        }
        if (a.type !== 'useItemOnLoc') return consume(a, sent);
        throws.push(sent.tick - first);
        const hits = throws.length > missed;
        return (s: BotWorldState) => {
            const past = s.tick - sent.tick - late;
            if (past < 0) return { ...s }; // the same state would end the effect
            if (past === 0) return at(s, 2140);
            if (!hits) return at(s, 2141);
            return past < 6 ? at(s, 2138, 'You throw the doll of Iban into the pit...') : at(s, 2482);
        };
    };
    return { throws, walks, react };
};
const play = async (w: World, o?: Parameters<typeof server>[1]) => {
    const timeline = temple(w);
    const sim = server(timeline[0]!.tick, o);
    const r = await simulate(iban, { params: {}, timeline, react: sim.react });
    return { ...r, ...sim };
};

describe('iban', () => {
    test('sets off as his last bolts fall: its first step shows seven ticks after his arm', async () => {
        const r = await play(inTemple());
        expect(r.throws).toEqual([FIRST_ARM + 6]);
        expect(r.result).toMatchObject({ status: 'done', code: 'dead' });
    });

    test('a bolt that stops it: back to the doors, and again in his next pause', async () => {
        const r = await play(inTemple(), { missed: 1 });
        expect(r.walks.length).toBe(1);
        expect(r.throws.map(t => (t - FIRST_ARM) % 10)).toEqual([6, 6]);
        expect(r.result).toMatchObject({ status: 'done', code: 'dead' });
    });

    test('a server that answers late is clicked earlier the next time', async () => {
        const r = await play(inTemple(), { missed: 1, late: 3 });
        expect(r.throws.map(t => (t - FIRST_ARM) % 10)).toEqual([6, 4]);
    });

    test('hurt in his field, it goes to the doors before it eats', async () => {
        const r = await play(inTemple(2139, 40));
        expect(r.sends.slice(0, 2)).toEqual(["out of the bolts' reach", 'Eat Lobster']);
        // the food gone and still short: no throw
        expect(r.throws.length).toBe(0);
    });

    test('nothing to eat: it rests by the doors until it can take his bolts', async () => {
        const w = world()
            .player({ at: { x: 2142, z: 4647, level: 1 }, hp: 58, maxHp: 64 })
            .inv('Doll of iban', 1, { id: configId('obj', 'ibandoll')! });
        const timeline = temple(w, 120).map((s, i) => ({
            ...s,
            player: { ...s.player!, hp: 58 + Math.floor(i / 20) },
        }));
        const sim = server(timeline[0]!.tick);
        const r = await simulate(iban, { params: {}, timeline, react: sim.react });
        expect(sim.throws.length).toBe(1);
        expect(sim.throws[0]).toBeGreaterThan(40);
        expect(r.result).toMatchObject({ status: 'done', code: 'dead' });
    });

    test('steps that show too late turn back to the doors, and set off earlier in his next pause', async () => {
        const r = await play(inTemple(), { late: 3 });
        expect(r.walks.length).toBe(1);
        expect(r.throws.map(t => (t - FIRST_ARM) % 10)).toEqual([6, 4]);
    });

    test('says so without the doll, and outside the temple', async () => {
        const bare = world().player({ at: { x: 2142, z: 4647, level: 1 }, hp: 61, maxHp: 61 });
        expect((await play(bare)).result).toMatchObject({ status: 'failed', code: 'no-item' });
        expect((await play(inTemple(2150))).result).toMatchObject({ status: 'failed', code: 'outside' });
    });
});
