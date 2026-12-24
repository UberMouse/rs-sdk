import { expect, test } from 'bun:test';
import type { PlanDef } from '../lib/plan';
import { type Leg, type LegSpec } from '../lib/route';
import { routeView } from '../lib/route-view';
import { needsLost } from '../lib/route-needs';
import route from '../routes/ironman';
import { world } from './world';

/** What a death takes, the leg that lists it as a need, and the steps before that leg that get it back. */
const REFETCHED: [string, string, string[]][] = [
    ['Hammer', 'yew-kit', ['yew-hammer']],
    ['Knife', 'ranged-bow', ['bow-knife']],
    ['Dramen staff', 'buy-dragon-dagger', ['dagger-staff']],
    ['Dusty key', 'herblore-99', ['herblore-key-kit', 'herblore-key']],
];

/** At Lumbridge after Lost City, with 99s at nothing and `banked` in the bank beside some rope. */
const viewOf = (banked: string[], at = { x: 3222, z: 3218 }) => {
    const w = ['Magic', 'Woodcutting', 'Firemaking', 'Fletching', 'Ranged', 'Herblore', 'Slayer', 'Attack'].reduce(
        (w0, s) => w0.skill(s, 50),
        world().player({ at }),
    );
    return routeView(w.build(), new Map([['Rope', 1], ...banked.map(i => [i, 1] as [string, number])]));
};

const plans = new Map<LegSpec, PlanDef>();
const legs = new Map<string, Leg>();
for (const [, name] of REFETCHED) {
    const leg = route.legs.find(l => l.name === name)!;
    legs.set(name, leg);
    for (const spec of [...(leg.prep ?? []), leg] as LegSpec[])
        plans.set(spec, spec.plan ? (await import(`../plans/${spec.plan}`)).default : { name: spec.name, phases: [] });
}

test.each(REFETCHED)('%s is fetched again before %s', (item, name, preps) => {
    const leg = legs.get(name)!;
    const from = { plan: (spec: LegSpec) => plans.get(spec) ?? plans.get(leg)! };
    const steps = leg.prep!.filter(p => preps.includes(p.name));
    expect(steps).toHaveLength(preps.length);
    // a run that has it plays none of them
    for (const p of steps) expect([p.name, p.until(viewOf([item]))]).toEqual([p.name, true]);
    const lost = viewOf([]);
    for (const p of steps) expect([p.name, p.until(lost)]).toEqual([p.name, false]);
    expect(needsLost(leg, [item], from, lost)).toBeNull();
    expect(needsLost({ ...leg, prep: [] }, [item], from, lost)).toBe(`without ${item}`);
});

test('no staff inside the Entrana dungeon, or one still in the Wilderness, has the way to Zanaris to get', () => {
    const { until } = legs.get('buy-dragon-dagger')!.prep!.find(p => p.name === 'dagger-staff')!;
    const dungeon = { x: 2860, z: 9740 };
    const wild = { x: 3200, z: 3800 };
    expect([until(viewOf([], dungeon)), until(viewOf(['Dramen staff'], dungeon))]).toEqual([false, false]);
    expect([until(viewOf([], wild)), until(viewOf(['Dramen staff'], wild))]).toEqual([false, false]);
    expect(until(viewOf([], { x: 3200, z: 9500 }))).toBe(true); // in Zanaris none is needed any more
});

test('a Hammer lost once the axe is made is not missed', () => {
    const leg = legs.get('yew-kit')!;
    expect(plans.get(leg)!.needsUnless!(viewOf(['Adamant axe']))).toBe(true);
    expect(plans.get(leg)!.needsUnless!(viewOf([]))).toBe(false);
});
