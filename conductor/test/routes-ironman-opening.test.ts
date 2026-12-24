// The fast opening route (conductor/routes/ironman-opening.ts): it lints clean, a fresh account starts at its first leg,
// and what a later leg spends does not send the account back to an earlier one.
import { describe, expect, test } from 'bun:test';
import { REPO_ROOT } from '../lib/env';
import { planView } from '../lib/plan/view';
import { nextLeg, routeReadsBank } from '../lib/route-start';
import { routeView } from '../lib/route-view';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import waterfallRush from '../plans/waterfall-rush';
import { ended } from './view';
import { type World, world } from './world';

const { def: route } = await loadRoute('ironman-opening', REPO_ROOT);
const legAt = (w: World) => nextLeg(route.legs, routeView(w.build(), new Map())).pending[0]?.name;

describe('ironman-opening', () => {
    test('every leg plan loads and the route lints clean', async () => {
        const { plans, errors } = await loadRoutePlans(route, REPO_ROOT);
        expect(errors).toEqual([]);
        expect(lintRoute(route, plans, { live: true }).errors).toEqual([]);
    }, 120_000);

    test('each leg follows from what the one before gives, its coins spent', () => {
        const fresh = ['Attack', 'Strength', 'Prayer', 'Thieving'].reduce((w, s) => w.skill(s, 1), world());
        expect(legAt(fresh)).toBe('first-coins');
        expect(legAt(fresh.inv('Coins', 12, { id: 995 }).skill('Thieving', 8))).toBe('restless-ghost');
        const ghost = fresh.skill('Thieving', 8).skill('Prayer', 47);
        expect(legAt(ghost)).toBe('waterfall-rush');
        const waterfall = ghost.skill('Attack', 83).skill('Strength', 83);
        expect(legAt(waterfall)).toBe('fight-arena');
        expect(legAt(waterfall.skill('Thieving', 57))).toBe('knights-99');
        expect(legAt(waterfall.skill('Thieving', 99))).toBeUndefined();
    });
});

// hostr1, 2026-12-24: killed in the Restless Ghost with 12 coins, the route opened a bank behind the Al Kharid gate (10
// coins) before it went on, and the Waterfall plan then refused its start for good: nothing earned coins any more.
describe('a restart in the opening', async () => {
    const { def: start } = await loadRoute('ironman-1-start', REPO_ROOT);
    const KIT: Record<string, number> = { 'Air rune': 6, 'Water rune': 6, 'Earth rune': 4 };
    const fresh = (coins: number, thieving: number, prayer: number, at = { x: 3222, z: 3218 }) =>
        Object.entries({ ...KIT, Coins: coins }).reduce(
            (w, [name, n], i) => (n > 0 ? w.inv(name, n, { id: 10 + i }) : w),
            ['Attack', 'Strength']
                .reduce((w, s) => w.skill(s, 1), world().player({ at }))
                .skill('Thieving', thieving)
                .skill('Prayer', prayer),
        );
    const LEGS = [
        ['first-coins', 1, 1],
        ['restless-ghost', 5, 1],
        ['waterfall-rush', 5, 47],
    ] as const;
    const cases = LEGS.flatMap(l => [0, 5, 12].flatMap(pack => [0, 17, 25].map(bank => [...l, pack, bank] as const)));

    test.each(cases)(
        'in %s (Thieving %i, Prayer %i) with %i coins held and %i banked goes on',
        (leg, thieving, prayer, pack, bank) => {
            const view = routeView(fresh(pack, thieving, prayer).build(), null);
            const first = nextLeg(start.legs, view).pending[0]!.name;
            // the Men again while that is a few picks; past the Restless Ghost the Waterfall plan sees to its own
            expect(first).toBe(leg === 'restless-ghost' && pack < 12 ? 'first-coins' : leg);
            // no walk to a bank, so no toll, before that leg
            expect(routeReadsBank(start, view)).toBe(false);

            expect(waterfallRush.needs).toBeUndefined();
            const afterBank = (coins: number) =>
                planView(fresh(coins, 5, 47, { x: 3092, z: 3246 }).build(), {
                    def: waterfallRush,
                    summaries: new Map(waterfallRush.phases.map(p => [p.name, ended(p.name === 'start-bank' ? 1 : 0)])),
                    last: null,
                    bank: null,
                    journal: { text: () => undefined, age: () => undefined },
                    slayer: undefined,
                    counted: new Map(),
                });
            const next = (coins: number) => waterfallRush.phases.find(p => !p.when || p.when(afterBank(coins)))?.name;
            const owned = (first === 'first-coins' ? 12 : pack) + bank;
            // Ned's rope is 15 coins and Betty's two Earth runes 8
            expect(next(owned)).toBe(owned < 23 ? 'start-coins' : 'rope');
            const men = waterfallRush.phases.find(p => p.name === 'start-coins')!;
            expect([22, 23].map(c => men.until!(afterBank(c)))).toEqual([false, true]);
            expect(next(23)).toBe('rope');
        },
    );
});
