// The rule for targets others got first (lib/lost.ts), and which rock is taken with company (lib/gather.ts).
import { describe, expect, test } from 'bun:test';
import { uncontestedTarget } from '../../lib/gather';
import { gainedOne, LOST_GIVE_UP_COUNT, LOST_GIVE_UP_TICKS, lostInARow, lostOne } from '../../lib/lost';
import { world } from '../world';

const run = () => {
    let tick = 0;
    return { memory: {}, state: () => ({ tick }), at: (t: number) => (tick = t) };
};

describe('lostOne', () => {
    test('many losses in a short time are no failure', () => {
        const ctx = run();
        for (let t = 0; t < LOST_GIVE_UP_TICKS; t += 5) {
            ctx.at(t);
            expect(lostOne(ctx, 'gone')).toBeUndefined();
        }
        ctx.at(LOST_GIVE_UP_TICKS);
        expect(lostOne(ctx, 'gone')?.fail).toContain('101 in a row');
    });
    test('few losses over a long time are none either: a rock that takes 800 ticks to come back', () => {
        const ctx = run();
        for (let i = 0; i < LOST_GIVE_UP_COUNT - 1; i++) {
            ctx.at(i * 800);
            expect(lostOne(ctx, 'gone')).toBeUndefined();
        }
        ctx.at(LOST_GIVE_UP_COUNT * 800);
        expect(lostOne(ctx, 'gone')).toBeDefined();
    });
    test('a gain starts it over, and each run counts its own', () => {
        const [ctx, other] = [run(), run()];
        lostOne(ctx, 'gone');
        lostOne(ctx, 'gone');
        expect([lostInARow(ctx), lostInARow(other)]).toEqual([2, 0]);
        gainedOne(ctx);
        expect(lostInARow(ctx)).toBe(0);
    });
});

describe('uncontestedTarget', () => {
    const AT = { x: 3200, z: 3200 };
    const mine = world()
        .player({ at: AT })
        .loc('Rocks', AT.x + 2, AT.z, { options: ['Mine'] })
        .loc('Rocks', AT.x + 4, AT.z, { options: ['Mine'] })
        .loc('Rocks', AT.x - 6, AT.z, { options: ['Mine'] });
    const pick = (w: ReturnType<typeof world>, lost = 0) => {
        const l = uncontestedTarget(w.build(), t => t.name === 'Rocks', undefined, lost);
        return l && l.x - AT.x;
    };
    const beside = (...dxs: number[]) =>
        dxs.reduce((w, dx, i) => w.otherPlayer(`P${i}`, i + 2, { x: AT.x + dx, z: AT.z + 1 }), mine);

    test('alone: the nearest, lost ones or not', () => expect([pick(mine), pick(mine, 5)]).toEqual([2, 2]));
    test('a rock with a player beside it comes after the free ones', () => expect(pick(beside(2))).toBe(4));
    test('with somebody at each, the nearest', () => expect(pick(beside(2, 4, -6))).toBe(2));
    test('two lost in a row: away from the player on the same round', () => {
        const near = beside(6);
        expect(pick(near, 1)).toBe(2);
        expect(pick(near, 2)).toBe(-6);
    });
});
