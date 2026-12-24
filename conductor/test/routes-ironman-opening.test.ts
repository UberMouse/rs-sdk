// The fast opening route (conductor/routes/ironman-opening.ts): it lints clean, a fresh account starts at its first leg,
// and what a later leg spends does not send the account back to an earlier one.
import { describe, expect, test } from 'bun:test';
import { REPO_ROOT } from '../lib/env';
import { nextLeg } from '../lib/route-start';
import { routeView } from '../lib/route-view';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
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
