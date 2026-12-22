// A leg starts in whatever state the leg before left: a full pack, spent Prayer points, no food.
import { describe, expect, test } from 'bun:test';
import grailPrep from '../../plans/grail-prep';
import holyGrail from '../../plans/holy-grail';
import lostCity from '../../plans/lost-city';
import { routeView } from '../../lib/route';
import { world, type World } from '../world';

/** `prayerBase`: the Prayer level, when some of its points are spent. */
const first = (p: typeof holyGrail, w: World, prayerBase?: number) => {
    const state = w.build();
    const prayer = state.skills.find(k => k.name === 'Prayer');
    if (prayer && prayerBase) prayer.baseLevel = prayerBase;
    return p.phases.find(x => !x.when || x.when(routeView(state, new Map())))?.name;
};
const item = (name: string, i: number) => ({ name, id: 100 + i });
const ARMOUR = ['Excalibur', 'Mithril platebody', 'Mithril platelegs', 'Mithril full helm'];
const quests = { grail: 'started' as const };

const after = (junk: number) => {
    let w = world().equipment(...ARMOUR.map(item));
    for (let i = 0; i < junk; i++) w = w.inv(`Junk ${i}`, 1, { id: i + 1 });
    return w;
};
const geared = (prayer: number, swordfish: number) =>
    world()
        .quests(quests)
        .equipment(...ARMOUR.map(item))
        .skill('Prayer', prayer, 59)
        .inv('Holy table napkin', 1, { id: 15 })
        .inv('Coins', 300, { id: 995 })
        .inv('Swordfish', swordfish, { id: 373 })
        .player({ at: { x: 2726, z: 3492 } });
describe('grail-prep', () => {
    test('banks the pack first when the worn gear would not fit in it', () => {
        expect(first(grailPrep, after(27))).toBe('make-room');
    });
    test('strips at once when it fits', () => {
        expect(first(grailPrep, after(24))).toBe('strip');
    });
});

describe('holy-grail: before the Titan', () => {
    test('prays first with few points left', () => {
        expect(first(holyGrail, geared(4, 10), 59)).toBe('titan-altar');
    });
    test('does not go back to the altar with nothing to restore', () => {
        expect(first(holyGrail, geared(31, 10))).toBe('whistle-door');
    });
    test('fetches food first with little left', () => {
        expect(first(holyGrail, geared(59, 0))).toBe('titan-food');
    });
    test('sets off with both', () => {
        expect(first(holyGrail, geared(59, 10))).toBe('whistle-door');
    });
});

describe('lost-city', () => {
    test('has a way on from the Shantay Pass, where knife-prep ends', () => {
        const w = world()
            .quests({})
            .skill('Woodcutting', 99)
            .player({ at: { x: 3304, z: 3124 } })
            .inv('Knife', 2, { id: 946 });
        expect(first(lostCity, w)).toBeDefined();
    });
});
