import { describe, expect, test } from 'bun:test';
import kebabs from '../../tasks/kebabs';
import { simulate } from '../simulate';
import { AT, kebabSeller, shopWorld, type SellerOptions } from '../kebab-seller';
import { consume, walking } from '../react';
import { world } from '../world';

async function run(coins: number, params: object = {}, seller: SellerOptions = {}, extra = {}) {
    const s = kebabSeller(seller);
    const r = await simulate(kebabs, {
        params,
        timeline: [shopWorld(coins, extra)],
        react: s.react,
        respond: s.respond,
    });
    return { ...r, seller: s };
}

const count = (r: { sends: string[] }, reason: string) => r.sends.filter(x => x === reason).length;

describe('kebabs', () => {
    test('fills the pack at one conversation a tick: a talk, then three answers and the next talk together', async () => {
        const r = await run(28);
        expect(r.result).toMatchObject({ status: 'done', reason: 'finish: 28 kebabs held' });
        expect(r.seller.bought()).toBe(28);
        expect(r.sends.slice(0, 5)).toEqual([
            'kebab: talk',
            'kebab: continue ahead',
            'kebab: yes please',
            'kebab: continue ahead',
            'kebab: talk',
        ]);
        // no talk after the last kebab
        expect(count(r, 'kebab: talk')).toBe(28);
        expect(r.sends.at(-1)).toBe('kebab: continue ahead');
        expect(r.driver.ticksElapsed).toBeLessThanOrEqual(31);
    });

    test('stops at `count`', async () => {
        const r = await run(100, { count: 3 });
        expect(r.result).toMatchObject({ status: 'done', reason: 'finish: 3 kebabs held' });
        expect(r.seller.bought()).toBe(3);
    });

    test('counts the kebabs already held toward `count`', async () => {
        const r = await run(10, { count: 3 }, {}, { kebabs: 2 });
        expect(r.seller.bought()).toBe(1);
    });

    test('never clicks past the free slots', async () => {
        const r = await run(100, {}, {}, { slots: 25 });
        expect(r.result).toMatchObject({ status: 'done' });
        // 25 Logs and the coins leave two slots
        expect(r.seller.bought()).toBe(2);
    });

    test('never clicks past the coins', async () => {
        const r = await run(2);
        expect(r.result).toMatchObject({ status: 'done', reason: 'finish: 2 kebabs held' });
        expect(r.seller.bought()).toBe(2);
    });

    test('coins running out short of `count` fails with no-coins', async () => {
        const r = await run(2, { count: 5 });
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'no-coins',
            reason: 'finish: the coins ran out with 2 kebabs held of 5',
        });
    });

    test('refuses without coins or room', async () => {
        expect((await run(0)).result.reason).toContain('no coins for a kebab');
        expect((await run(10, {}, {}, { slots: 27 })).result.reason).toContain('no room for a kebab');
    });

    test('lost clicks buy nothing twice: it makes that one a page at a time', async () => {
        // the second batch of clicks never reaches the server
        const r = await run(5, {}, { lost: n => n >= 6 && n <= 9 });
        expect(r.result).toMatchObject({ status: 'done' });
        expect(r.seller.bought()).toBe(5);
        expect(count(r, 'kebab: yes please')).toBe(6);
    });

    test('learns another "Yes please." component from the choice', async () => {
        const r = await run(4, {}, { yesComponent: 2472 });
        expect(r.result).toMatchObject({ status: 'done' });
        expect(r.seller.bought()).toBe(4);
        const components = r.commands.flatMap(c =>
            c.type === 'send' && c.action.type === 'clickComponent' ? [c.action.componentId] : [],
        );
        expect(components.at(-1)).toBe(2472);
    });

    test('a client with no continue ahead buys a page at a time', async () => {
        const r = await run(3, {}, { oldClient: true });
        expect(r.result).toMatchObject({ status: 'done' });
        expect(r.seller.bought()).toBe(3);
    });

    test('a seller who never answers fails the run', async () => {
        const r = await run(5, {}, { deaf: true });
        expect(r.result).toMatchObject({ status: 'failed' });
        expect(r.result.reason).toContain('4 tries in a row bought no kebab');
    });

    test('a seller the client cannot reach fails after 3 tries', async () => {
        const r = await simulate(kebabs, {
            timeline: [shopWorld(5)],
            respond: a =>
                a.type === 'interactNpc' ? { success: false, reason: 'cant_reach', message: 'no route' } : undefined,
        });
        expect(r.result).toMatchObject({ status: 'failed', reason: 'buy: Cannot reach the Kebab seller' });
        expect(count(r, 'kebab: talk')).toBe(3);
    });

    test('low HP mid-buy: the guard eats a fish, then the buying goes on', async () => {
        const s = kebabSeller();
        const start = world(shopWorld(6)).inv('Trout', 1, { id: 333, options: [{ text: 'Eat', opIndex: 1 }] });
        const r = await simulate(kebabs, {
            timeline: start.series(12, (w, i) => w.player({ hp: i === 3 ? 2 : 10, maxHp: 10 })),
            react: (a, state) => (a.type === 'useInventoryItem' ? consume(a, state) : s.react(a, state)),
            respond: s.respond,
        });
        expect(r.sends).toContain('Eat Trout');
        expect(r.result).toMatchObject({ status: 'done', reason: 'finish: 6 kebabs held' });
        expect(s.bought()).toBe(6);
    });

    test('walks to the spot when no seller is in view', async () => {
        const s = kebabSeller();
        const far = world()
            .player({ at: { x: 3269, z: 3167 } })
            .inv('Coins', 2);
        const seen = far.npc('Kebab seller', AT.x, AT.z, { index: 7, options: ['Talk-to'] });
        const r = await simulate(kebabs, {
            timeline: [far.build(), far.build(), far.build(), seen.build()],
            react: walking(s.react),
        });
        expect(r.sends[0]).toStartWith('walk to');
        expect(r.result.status).toBe('done');
    });

    test('no seller at the spot fails after the missing-target streak', async () => {
        const r = await simulate(kebabs, {
            timeline: [
                world()
                    .player({ at: { x: AT.x, z: AT.z } })
                    .inv('Coins', 2)
                    .build(),
            ],
        });
        expect(r.result).toMatchObject({ status: 'failed' });
        expect(r.result.reason).toContain('no Kebab seller in view');
    });
});
