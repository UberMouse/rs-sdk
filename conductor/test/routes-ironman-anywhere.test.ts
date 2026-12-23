// The Iron Man route's legs begun where the planned order never brings them (test/anywhere.ts): from every island, ship, dungeon
// and upper floor another leg, a stop or a leg put off can leave the bot in. `opening-coins` took the rune shop's first floor for
// a ship's deck on the public server (23 Dec 2026). All of the recorded run's places: tools/leg-starts.ts.
import { expect, test } from 'bun:test';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import wayOut from '../plans/way-out';
import { stranded } from '../plans/lib/way-out';
import { anywhere, STOPS } from './anywhere';
import { viewOf } from './routes-chain';
import { world } from './world';
import { routeView } from '../lib/route';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const matrix = anywhere(def, plans);

/** What stays, and why. */
const EXPLAINED: [RegExp, string][] = [
    [
        / from 2603,9912,0: /,
        'the Chalice room lets nobody out before the quest is done: only waterfall-rush goes on there',
    ],
    [
        /^ghast-ranged from .*: to-bank: no way/,
        'from under the mainland ghast-prayer.ts walks to Canifis, not to the barrier first',
    ],
    [/^herblore-to-slayer\/walk-out from 2907,10019,0/, "waits for Eadgar's Ruse, so for the leg that ends there"],
    [/^herblore-99\S* from (2907,10019,0|2837,10090,2)/, "waits for Eadgar's Ruse, so for the leg that ends there"],
    [/^dramen-staff from .*: requires Lost City done/, 'waits for the leg that leaves the bot there'],
    [/^bone-yard-prayer from 3250,3772,0/, "Lost City's staffs: that leg goes on from there itself"],
];

test('every leg starts from every closed-off place and upper floor another leg leaves the bot in', () => {
    const [seen, found] = [new Set<string>(), new Set<string>()];
    let starts = 0;
    for (const a of matrix.accounts()) {
        const stop = STOPS.some(([, ...at]) => at.join() === a.at.join());
        const [x, z, level] = a.at;
        const place = stranded(viewOf(a)) ?? (level > 0 || z > 6400 ? [x >> 7, z >> 7, level].join() : undefined);
        if (!stop && (place === undefined || seen.has(place))) continue;
        if (place !== undefined) seen.add(place);
        for (const leg of matrix.legs) {
            const wrong = matrix.start(leg, a);
            if (wrong !== null) starts++;
            if (wrong) found.add(`${wrong.leg} from ${wrong.from.join(',')}: ${wrong.why}`);
        }
    }
    expect(starts).toBeGreaterThan(2_000);
    expect({
        found: [...found].filter(f => !EXPLAINED.some(([known]) => known.test(f))),
        stale: EXPLAINED.filter(([known]) => ![...found].some(f => known.test(f))).map(([known]) => known.source),
    }).toEqual({ found: [], stale: [] });
}, 180_000);

/** The closed-off place at a tile, and the way out's first phase there. */
const next = (x: number, z: number, level = 0, coins = 100) => {
    const v = routeView(world().player({ at: { x, z, level } }).inv('Coins', coins, { id: 995 }).build(), null);
    const at = { ...v, runs: () => 0, lastDone: () => false, lastFailed: () => false };
    return [stranded(v), wayOut.phases.find(p => p.when?.(at))?.name];
};

test('the way out leads from each closed-off place toward the mainland, a step at a time', () => {
    expect({
        yard: next(3250, 3772),
        entranaCave: next(2859, 9735),
        entrana: next(2834, 3335),
        entranaShip: next(2834, 3331, 1),
        pothole: next(2830, 9520),
        brimhaven: next(2741, 3235),
        village: next(2809, 3086),
        poor: next(2809, 3086, 0, 5),
        sarimShip: next(3032, 3217, 1),
        realm: next(2806, 4715),
        market: next(3252, 9571),
        cells: next(2617, 3168),
        plague: next(2533, 3272),
        runeShop: next(2595, 3088, 1),
        yanille: next(2613, 3091),
        zanaris: next(3154, 9577),
    }).toEqual({
        yard: ['wilderness', 'leave-wilderness'],
        entranaCave: ['entrana-dungeon', 'magic-door'],
        entrana: ['entrana', 'sail-home'],
        entranaShip: ['deck', 'off-entrana'],
        pothole: ['karamja', 'to-musa'],
        brimhaven: ['karamja', 'to-musa'],
        village: ['karamja', 'ferry'],
        poor: ['karamja', 'fare'],
        sarimShip: ['deck', 'off-sarim-karamja'],
        realm: ['grail', 'blow-out'],
        market: ['zanaris-market', 'to-ladder'],
        cells: ['arena-block', 'leave-block'],
        plague: ['west-ardougne', 'to-manhole'],
        runeShop: [undefined, undefined],
        yanille: [undefined, undefined],
        zanaris: [undefined, undefined],
    });
});
