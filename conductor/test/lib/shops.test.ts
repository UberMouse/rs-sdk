import { describe, expect, test } from 'bun:test';
import { definePlan, type PhaseOptions, type PlanView } from '../../lib/plan';
import { bareLine, counterFor, type Look, nextShop, sources, type Visit } from '../../lib/shops';
import { shopping } from '../../plans/lib/shelves';
import { readConfigs } from '../../../wiki/world/sources/configs';
import { CounterDriver, counterOf } from '../shop-counter';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const RIMMINGTON = { x: 2947, z: 3217 };
const FALADOR = { x: 2957, z: 3386 };
const BETTY = { x: 3012, z: 3259 };
const AUBURY = { x: 3253, z: 3402 };
const SKILLS = ['fishing', 'ranged', 'magic', 'attack', 'strength', 'defence', 'hitpoints', 'agility'];
const account = (level = 50, coins = 5_000) => ({
    levels: Object.fromEntries(SKILLS.map(s => [s, level])),
    coins,
    held: new Map<string, number>(),
    worn: new Set<string>(),
    met: new Set<string>(),
});
/** Standing at the counter of `visit`, with the lines of `gone` found empty. */
const look = (visit: Visit, gone: string[] = [], more: Partial<Look> = {}): Look => ({
    bare: (npc, item, at) => gone.includes(bareLine(npc, item, at)),
    from: visit.at!,
    account: account(),
    ...more,
});
const visit = (npc: string, at: Visit['at'], item: string, count = 1): Visit => ({ npc, at, buy: [{ item, count }] });
const bareAt = (v: Visit) => v.buy!.map(b => bareLine(v.npc, b.item, v.at));

const next = (v: Visit, more?: Partial<Look>) => nextShop(v, look(v, bareAt(v), more))?.npc;

describe('the next shop', () => {
    test('is none in the Wilderness, and a shelf two keepers sell from is one', () => {
        expect(sources().every(s => [...s.stock.values()].every(l => l.count > 0))).toBe(true);
        expect(new Set(sources().map(s => s.inv)).size).toBe(sources().length);
        // the Mage Arena's
        expect(sources().map(s => s.npc)).not.toContain('Lundail');
    });

    test('is kept by one who trades plainly, each listed keeper having his shop', () => {
        const keepers = [...readConfigs('npc').values()];
        for (const { inv, npc } of sources()) {
            const own = keepers.filter(n => n.name?.[0] === npc && n.param?.includes(`owned_shop,${inv}`));
            expect([inv, own.some(n => n.op3?.[0] === 'Trade')]).toEqual([inv, true]);
        }
        expect(sources()).toHaveLength(23);
    });

    test('is the nearest there and on that sells it to this account', () => {
        expect(next(visit('Betty', BETTY, 'Earth rune', 6))).toBe('Aubury');
        expect(next(visit('Heckel Funch', { x: 2493, z: 3488, level: 1 }, 'Pineapple'))).toBe('Hudo');
        expect(next(visit('Aemad', { x: 2614, z: 3293 }, 'Rope'))).toBe('Shop keeper');
        const arrows = visit('Lowe', { x: 3232, z: 3423 }, 'Steel arrow', 100);
        expect(next(arrows)).toBe('Bow and Arrow salesman');
        // his guild asks Ranged 40
        expect(next(arrows, { account: account(39) })).toBeUndefined();
    });

    test('is not one whose price the purse does not reach', () => {
        expect(next(visit('Betty', BETTY, 'Earth rune', 6), { account: account(50, 10) })).toBeUndefined();
    });

    test('is none for what nobody else has, nor from where no walk leads out', () => {
        expect(next(visit('Wydin', { x: 3014, z: 3204 }, 'Redberries'))).toBeUndefined();
        const cell = { x: 1, z: 1 };
        const runes = visit('Betty', BETTY, 'Earth rune', 6);
        expect(next(runes, { from: cell })).toBeUndefined();
        // a way there and none on
        expect(next(runes, { onward: cell })).toBeUndefined();
    });

    test('is not so far that the wait for the shelf is shorter', () => {
        const flour = visit('Wydin', { x: 3014, z: 3204 }, 'Pot of flour');
        expect(next(flour)).toBeUndefined();
        expect(next(flour, { onward: { x: 2975, z: 3368 } })).toBe('Shop keeper');
    });

    test('many stores have a keeper of one name: the empty one is told from the others', () => {
        const at = (p: typeof RIMMINGTON) => bareLine('Shop keeper', 'Hammer', p);
        expect(at(RIMMINGTON)).not.toBe(at(FALADOR));
        expect(at(RIMMINGTON)).toBe(at({ x: 2947, z: 3216 }));
        expect(bareLine('Aemad', 'Vial of water')).toBe('bare-Aemad-Vial of water');
    });
});

describe('the counter of a visit', () => {
    const hammer = visit('Shop keeper', RIMMINGTON, 'Hammer');

    test('is the one the plan names, waited at no longer than the next is away', () => {
        const now = counterFor(hammer, look(hammer));
        expect(now).toMatchObject({ npc: 'Shop keeper', at: RIMMINGTON });
        // a hammer is back in 100 ticks
        expect(now.buy![0]!.patience).toBe(84);
        // one nobody else has is waited for as the plan says
        const berries = visit('Wydin', { x: 3014, z: 3204 }, 'Redberries');
        expect(counterFor(berries, look(berries))).toEqual(berries);
    });

    test('what it has not is left out, and asked for at the next', () => {
        const two = { ...hammer, buy: [...hammer.buy!, { item: 'Jug', count: 1 }] };
        const gone = [bareLine('Shop keeper', 'Hammer', RIMMINGTON)];
        expect(counterFor(two, look(two, gone)).buy!.map(b => b.item)).toEqual(['Jug']);
        const both = [...gone, bareLine('Shop keeper', 'Jug', RIMMINGTON)];
        expect(counterFor(two, look(two, both)).at).toMatchObject({ x: 2957, z: 3386 });
    });

    test('with none left is the one the plan names', () => {
        const all = sources().map(s => bareLine(s.npc, 'Hammer', s.at));
        expect(counterFor(hammer, look(hammer, all))).toEqual(hammer);
    });
});

/** Others buy each unit in the tick it comes back. */
class Drained extends CounterDriver {
    protected override refill(): void {}
}
const counter = (npc: string) => counterOf({ npc, buy: [{ item: 'Earth rune', count: 1 }] });

describe('a purchase that goes on', () => {
    const NEEDED = 6;
    /** Runs the purchase of six Earth runes with `betty` and `aubury` of them on the shelves (null: he is not there). */
    const buying = async (betty: number, aubury: number | null, opts: PhaseOptions = {}, held = 0) => {
        const order = (v: PlanView) => ({
            npc: 'Betty',
            at: BETTY,
            buy: [{ item: 'Earth rune', count: Math.max(1, NEEDED - v.inv('Earth rune')) }],
        });
        const start = SKILLS.reduce((w, s) => w.skill(s, 50), held ? world().inv('Earth rune', held) : world());
        const driver = new Drained(
            BETTY,
            counter('Betty'),
            () => betty,
            500,
            start,
            aubury === null ? [] : [{ at: AUBURY, counter: counter('Aubury'), left: () => aubury }],
        );
        const plan = definePlan({
            name: 'two-shops',
            until: v => v.inv('Earth rune') >= NEEDED,
            phases: [shopping(order, { name: 'runes', when: v => v.inv('Earth rune') < NEEDED, ...opts })],
        });
        const r = await simulatePlan(plan, { driver, waitsOut: true });
        const sent = r.runs.map(x => (x.result.params as Visit).npc);
        const runes = driver.state().inventory.find(i => i.name === 'Earth rune')?.count ?? 0;
        return { ...r.result, sent, runes };
    };

    test('with the first shelf full buys there', async () => {
        expect(await buying(1_000, 0)).toMatchObject({ status: 'done', sent: ['Betty'], runes: NEEDED });
    });

    test('with the first empty goes to the second, which is no failure of the phase', async () => {
        const r = await buying(0, 1_000, { onFail: 'fail' });
        expect(r).toMatchObject({ status: 'done', sent: ['Betty', 'Aubury'], runes: NEEDED });
        expect(r.soldOut).toBeUndefined();
    });

    test('what the first still has is bought there, and only the rest at the second', async () => {
        expect(await buying(2, 1_000)).toMatchObject({ sent: ['Betty', 'Aubury'], runes: NEEDED });
    });

    test('with both empty the plan ends as it did with one, for the route to wait logged out', async () => {
        const r = await buying(0, 0);
        expect(r).toMatchObject({ status: 'failed', sent: ['Betty', 'Aubury'], atCounter: true });
        expect(r.soldOut).toMatchObject([{ shop: 'Aubury', short: NEEDED }]);
        const again = await buying(0, 0, { onFail: 'retry', maxFails: 3 });
        expect(again.code).toBe('repeat-fail');
        // the trip is no failure of the three
        expect(again.sent).toEqual(['Betty', 'Aubury', 'Betty', 'Betty']);
    });

    test('a second shop that cannot be reached leaves the plan where it was at the first', async () => {
        const r = await buying(0, null);
        expect(r).toMatchObject({ status: 'failed', sent: ['Betty', 'Aubury', 'Betty'], atCounter: true });
        expect(r.soldOut).toMatchObject([{ shop: 'Betty', short: NEEDED }]);
    });

    test('what the plan counts of an empty shelf, it counts at the last one', async () => {
        const counted: string[] = [];
        const counts: PhaseOptions['counts'] = r => (counted.push(r.status), []);
        await buying(0, 1_000, { counts });
        expect(counted).toEqual(['done']);
        await buying(0, 0, { counts });
        expect(counted).toEqual(['done', 'failed']);
    });

    test('killed on the way there, the next process asks for no more than it lacks', async () => {
        expect(await buying(0, 1_000, {}, 4)).toMatchObject({ sent: ['Betty', 'Aubury'], runes: NEEDED });
    });
});
