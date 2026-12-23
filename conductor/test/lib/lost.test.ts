// The rule for targets others got first (lib/lost.ts), and which rock is taken with company (lib/gather.ts).
import { describe, expect, test } from 'bun:test';
import { uncontestedTarget } from '../../lib/gather';
import { gainedOne, LOST_GIVE_UP_COUNT, LOST_GIVE_UP_TICKS, lastLoss, lostOne } from '../../lib/lost';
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
        ctx.at(7);
        lostOne(ctx, 'gone');
        expect([lastLoss(ctx), lastLoss(other)]).toEqual([7, undefined]);
        gainedOne(ctx);
        expect(lastLoss(ctx)).toBeUndefined();
    });
});

describe('uncontestedTarget', () => {
    const AT = { x: 3200, z: 3200 };
    const mine = world()
        .player({ at: AT })
        .loc('Rocks', AT.x + 2, AT.z, { options: ['Mine'] })
        .loc('Rocks', AT.x + 4, AT.z, { options: ['Mine'] })
        .loc('Rocks', AT.x - 6, AT.z, { options: ['Mine'] });
    const pick = (w: ReturnType<typeof world>, lost?: number) => {
        const l = uncontestedTarget(w.build(), t => t.name === 'Rocks', undefined, lost);
        return l && l.x - AT.x;
    };
    const beside = (...dxs: number[]) =>
        dxs.reduce((w, dx, i) => w.otherPlayer(`P${i}`, i + 2, { x: AT.x + dx, z: AT.z + 1 }), mine);

    test('alone: the nearest, lost ones or not', () => expect([pick(mine), pick(mine, 0)]).toEqual([2, 2]));
    test('a rock somebody else reaches first comes after the ones the bot does', () =>
        expect(pick(beside(2))).toBe(-6));
    test('a player farther off than the bot changes nothing', () => expect(pick(beside(7))).toBe(2));
    test('none the bot reaches first: the nearest with nobody beside it, after a loss the second', () => {
        const onTile = beside(0);
        expect([pick(onTile), pick(onTile, 0)]).toEqual([2, 4]);
        expect(pick(beside(2, -5))).toBe(4);
    });
    test('only one left, as near to somebody else: left to him for a while after a loss', () => {
        const one = world()
            .player({ at: AT })
            .loc('Rocks', AT.x + 4, AT.z, { options: ['Mine'] })
            .otherPlayer('P', 2, AT);
        expect([pick(one), pick(one.tick(5), 0), pick(one.tick(30), 0)]).toEqual([4, undefined, 4]);
    });
    test('with somebody at each, the nearest', () => expect(pick(beside(2, 4, -6))).toBe(2));
});
