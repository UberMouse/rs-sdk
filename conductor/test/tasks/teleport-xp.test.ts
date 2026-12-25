import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import teleportXp from '../../tasks/teleport-xp';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const CAMELOT = { x: 2757, z: 3478 };
const kit = (laws: number, magic = 66, at = CAMELOT): World =>
    world()
        .player({ at })
        .skill('Magic', magic, 1_000)
        .equipment({ name: 'Staff of air', id: 1381 })
        .inv('Law rune', laws, { id: 563 });
/** An accepted cast takes a Law rune and pays at once; the bot stands at the place already. */
const pays = (a: BotAction) =>
    a.type === 'clickComponent'
        ? (s: BotWorldState): BotWorldState => ({
              ...s,
              skills: s.skills.map(k => (k.name === 'Magic' ? { ...k, experience: k.experience + 1_388 } : k)),
              inventory: s.inventory.map(i => (i.name === 'Law rune' ? { ...i, count: i.count - 1 } : i)),
          })
        : undefined;
const params = { spell: 'camelot', casts: 3 } as const;

describe('teleport-xp', () => {
    test('casts as often as asked, where it stands', async () => {
        const r = await simulate(teleportXp, { params, timeline: kit(9).series(1), react: pays });
        expect(r.result.reason).toBe('stop: 3 casts of Camelot Teleport');
        expect(r.result.inventoryDelta).toEqual({ 'Law rune': -3 });
    });

    test('with none to begin with it fails by code; done at 99; refused under the level', async () => {
        const none = await simulate(teleportXp, { params, timeline: kit(0).series(1) });
        expect(none.result.code).toBe('no-runes');
        const done = await simulate(teleportXp, { params, timeline: kit(9, 99).series(1) });
        expect([done.result.status, done.sends]).toEqual(['done', []]);
        const low = await simulate(teleportXp, { params, timeline: kit(9, 44).series(1) });
        expect([low.result.status, low.sends]).toEqual(['failed', []]);
    });

    test('three casts that take nothing end it', async () => {
        const r = await simulate(teleportXp, { params, timeline: kit(9).series(200) });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('teleports in a row failed');
    });
});
