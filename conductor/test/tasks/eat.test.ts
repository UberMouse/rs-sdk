import { describe, expect, test } from 'bun:test';
import type { TimelineOptions } from '../../core/drivers/timeline';
import eat from '../../tasks/eat';
import { simulate } from '../simulate';
import { world } from '../world';

const EAT = 'Eat Swordfish';
const hurt = (hp: number, food = 3) =>
    world()
        .player({ hp, maxHp: 99 })
        .inv('Swordfish', food, { id: 373, options: [{ text: 'Eat', opIndex: 1 }] });
/** A Swordfish eaten is gone the next tick and heals 14. */
const heals: TimelineOptions['react'] = action =>
    action.type !== 'useInventoryItem'
        ? undefined
        : s => ({
              ...s,
              inventory: s.inventory.filter(i => i.slot !== action.slot),
              player: { ...s.player!, hp: s.player!.hp + 14 },
          });
const run = (timeline: Parameters<typeof simulate>[1]['timeline'], params: object = { food: 'swordfish' }) =>
    simulate(eat, { params, timeline, react: heals });

describe('eat', () => {
    test('eats until HP reaches `to`, then ends done', async () => {
        const r = await run(hurt(60).series(1));
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toBe('enough: hp 88');
        expect(r.sends).toEqual([EAT, EAT]);
    });

    test('the next bite waits out the food delay, inside which the server drops an eat', async () => {
        let ready = 0;
        const r = await simulate(eat, {
            params: { food: 'Swordfish' },
            timeline: hurt(50).series(1),
            react: (a, s) => {
                // consume.rs2: dropped while `%eat_delay >= map_clock`; a send lands in the tick after
                if (s.tick + 1 < ready) return undefined;
                ready = s.tick + 4;
                const eaten = heals(a, s)!;
                const said = { type: 0, text: 'You eat the swordfish.', sender: '', tick: s.tick + 1, fromSelf: false };
                return st => ({ ...eaten(st), gameMessages: [...st.gameMessages, said] });
            },
        });
        expect(r.result.reason).toBe('enough: hp 92');
        expect(r.sends).toEqual([EAT, EAT, EAT]);
        expect(r.driver.ticksElapsed).toBeLessThan(10);
    });

    test('eats nothing at or above `to`', async () => {
        const r = await run(hurt(90).series(1), { food: 'Swordfish', to: 0.9 });
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual([]);
    });

    test('out of food under `to` ends done with `no-food`', async () => {
        const r = await run(hurt(60, 1).series(1));
        expect(r.result.status).toBe('done');
        expect(r.result.code).toBe('no-food');
    });

    test('three eats in a row with no effect fail', async () => {
        const r = await simulate(eat, {
            params: { food: 'Swordfish' },
            timeline: [hurt(60).build()],
            react: () => undefined,
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('could not eat Swordfish');
    });
});
