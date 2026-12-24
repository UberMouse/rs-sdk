import { expect, test } from 'bun:test';
import route from '../../../routes/ironman';
import opening from '../../../routes/ironman-opening';
import referenceRuns from '../../../tools/plan-view/reference-runs.json';
import {
    isMain,
    LEG_NAMES,
    legName,
    listedSection,
    SECTIONS,
    sectionsOf,
    workOf,
} from '../../../tools/plan-view/split-sections';

const legs = [...route.legs, ...opening.legs];
const names = legs.map(l => l.name);

test('every leg of the ironman routes and of the reference runs has a section and a name', () => {
    const all = [...names, ...referenceRuns.flatMap(r => r.legs.map(([leg]) => String(leg).split('/')[0]!))];
    expect(all.filter(leg => !listedSection(leg))).toEqual([]);
    expect(all.filter(leg => !LEG_NAMES[leg])).toEqual([]);
});

test('a leg is in one section only, and every listed leg has a name', () => {
    const listed = SECTIONS.flatMap(s => [...(s.main ?? []), ...s.legs]);
    expect(listed.length).toBe(new Set(listed).size);
    expect(listed.toSorted()).toEqual(Object.keys(LEG_NAMES).toSorted());
});

test('names are words for a player: all different, short enough for a phone, no ids', () => {
    const shown = [...Object.values(LEG_NAMES), ...SECTIONS.map(s => s.name)];
    expect(shown.filter((n, i) => shown.indexOf(n) !== i)).toEqual([]);
    expect(shown.filter(n => n.length > 26)).toEqual([]);
    expect(
        shown.filter(n => !/^[A-Z][A-Za-z0-9', ]+$/.test(n) || /\b(kit|prep|rest|stock|block|leg)\b/i.test(n)),
    ).toEqual([]);
    expect(names.map(legName).filter(n => names.includes(n))).toEqual([]);
});

test('a leg left in a dead end and the one that does the rest of it are counted together', () => {
    for (const leg of route.legs.filter(l => l.deadEnds?.length)) {
        expect([leg.name, listedSection(leg.name)!.skills !== undefined]).toEqual([leg.name, true]);
        if (leg.standIn) expect(listedSection(leg.standIn)).toBe(listedSection(leg.name)!);
    }
});

test('a leg nobody listed goes with its neighbour in the route, else with the leg played before it', () => {
    const home = sectionsOf(['harpoon-99', 'by-hand', 'new-leg'], ['agility-99', 'new-leg', 'harpoon-99']);
    expect([...home].map(([leg, s]) => [leg, s.id])).toEqual([
        ['harpoon-99', 'fishing'],
        ['by-hand', 'fishing'],
        ['new-leg', 'agility'],
    ]);
    expect(legName('new-leg')).toBe('Extra work');
});

test('coins earned inside another leg are coin work; its other preps are its own', () => {
    expect(workOf('elemental-workshop', 'leg-coins')).toBe('elemental-workshop/leg-coins');
    expect(workOf('elemental-workshop', 'ew-prep')).toBe('elemental-workshop');
    expect(workOf('opening-coins')).toBe('opening-coins');
    const coins = sectionsOf(['elemental-workshop/leg-coins'], names).get('elemental-workshop/leg-coins')!;
    expect([coins.id, isMain(coins, 'elemental-workshop/leg-coins')]).toEqual(['coins', true]);
    expect(legName('elemental-workshop/leg-coins')).toBe('Coins: Elemental Workshop');
});
