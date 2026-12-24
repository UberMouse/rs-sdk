// A leg starts in whatever state the leg before left: a full pack, spent Prayer points, no food.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import grailPrep from '../../plans/grail-prep';
import holyGrail from '../../plans/holy-grail';
import lostCity from '../../plans/lost-city';
import { routeView } from '../../lib/route-view';
import { world, type World } from '../world';

const FACTS = JSON.parse(
    readFileSync(join(import.meta.dir, '../../../wiki/quest-facts/grail.json'), 'utf8'),
) as QuestFacts;
/** The Grail journal after the Crone: the first trip to the realm is ahead. */
const AFTER_CRONE = FACTS.journal!.pages.find(p => p.stages.includes(FACTS.stages.grail_spoken_crone!))!.lines.join(
    ' ',
);

/** `prayerBase`: the Prayer level, when some of its points are spent. */
const first = (p: typeof holyGrail, w: World, prayerBase?: number) => {
    const state = w.build();
    const prayer = state.skills.find(k => k.name === 'Prayer');
    if (prayer && prayerBase) prayer.baseLevel = prayerBase;
    const v = Object.assign(routeView(state, new Map()), { journalText: () => AFTER_CRONE, journalAge: () => 0 });
    return p.phases.find(x => !x.when || x.when(v))?.name;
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
