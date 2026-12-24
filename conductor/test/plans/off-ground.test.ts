// off-ground: a Bucket no shop has is picked up off its spawn, once, and else the route waits for the shops.
import { expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import type { EndedRun } from '../../lib/task';
import { offGround } from '../../plans/lib/off-ground';

const SPAWNS = ['3020,3291', '3026,3289'];
const view = (counted: string[] = [], Bucket = 0) =>
    ({ count: (n: string) => Number(counted.includes(n)), inv: () => Bucket }) as unknown as PlanView;
const ended = (...lacks: string[]) =>
    ({
        status: lacks.length ? 'failed' : 'done',
        code: 'sold-out',
        inventoryDelta: {},
        diagnostics: { soldOut: lacks.map(item => ({ shop: 'Shop keeper', item, short: 1, each: 100 })) },
    }) as unknown as EndedRun;

const { opts, phases } = offGround(['Bucket'], v => 4 - v.inv('Bucket'));
const [pick] = phases;

test('is fetched only once the last shop had none, all that is still short, from its own tiles', () => {
    expect(opts.counts!(ended('Bucket'), view())).toEqual(['unsold-Bucket']);
    expect(pick!.when!(view())).toBe(false);
    const after = view(['unsold-Bucket'], 1);
    expect(pick!.when!(after)).toBe(true);
    const params = (pick!.params as (v: PlanView) => { items: { count: number; tiles: { x: number; z: number }[] }[] })(
        after,
    );
    expect(params.items[0]!.count).toBe(4);
    const tiles = params.items[0]!.tiles.map(t => `${t.x},${t.z}`);
    for (const t of SPAWNS) expect(tiles).toContain(t);
});

test('is no failure of the purchase, but for what does not lie anywhere or was looked for in vain', () => {
    expect(opts.elsewhere!(ended('Bucket'), view())).toBe(true);
    expect(opts.elsewhere!(ended('Jug'), view())).toBe(false);
    const inVain = pick!.counts!(ended(), view());
    expect(inVain).toEqual(['not-lying-Bucket']);
    expect(opts.elsewhere!(ended('Bucket'), view(inVain))).toBe(false);
    expect(pick!.when!(view(['unsold-Bucket', ...inVain]))).toBe(false);
});

test('stands in for what does as well: with a Bucket held and no Jug in any shop, a second one', () => {
    const either = offGround(['Bucket'], v => 2 - v.inv('Bucket'), { Jug: 'Bucket' });
    const held = view([], 1);
    expect(either.opts.elsewhere!(ended('Jug'), held)).toBe(true);
    const counted = either.opts.counts!(ended('Jug'), held);
    expect(either.phases[0]!.when!(view(counted, 1))).toBe(true);
});
