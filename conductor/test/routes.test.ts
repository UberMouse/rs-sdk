// The promoted routes (conductor/routes/) against the plans they run and the roadmap they follow: every leg's plan
// loads, the route lints clean, and each leg's `until` reads right on scripted views.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { shortNeeds } from '../lib/plan/kit';
import { nextLeg, type Leg, routeCheck, routeView } from '../lib/route';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import { xpForLevel } from '../lib/xp';
import { AIR, LAW, LEVEL_GOALS, NATURES, ORE } from '../routes/conductor4-finish';
import { world, type World } from './world';

const ROADMAP = readFileSync(join(REPO_ROOT, 'conductor/roadmap.md'), 'utf8');

/** The skills the roadmap's §Max route table has a row for (`Attack / Strength / Defence` is three). */
const maxRouteSkills = (): Set<string> => {
    const parts = ROADMAP.split(/^## Max route$/m);
    if (parts.length < 2) throw new Error('conductor/roadmap.md has no "## Max route" section');
    const section = parts[1]!.split(/^## /m)[0]!;
    const skills = new Set<string>();
    for (const line of section.split('\n')) {
        const cell = /^\|\s*([A-Za-z /]+?)\s*\|/.exec(line)?.[1];
        if (cell && cell !== 'Skill' && !/^-+$/.test(cell)) for (const s of cell.split('/')) skills.add(s.trim());
    }
    return skills;
};

/** Item ids the scripted world does not know by name. */
const IDS: Record<string, number> = { 'Iron ore': 440 };
const holding = (w: World, item: string, n: number) => w.inv(item, n, { id: IDS[item] });

/** Magic XP after `n` superheat casts (1,325 XP each) past Magic 66. */
const casts = (n: number) => xpForLevel(66) + n * 1325;

const SKILLS = ['Prayer', 'Magic', 'Smithing', 'Slayer', 'Herblore', 'Attack'];
/** Every skill the route reads at `lvl`, Magic XP at `magicXp` (default: the level's own XP). */
const at = (lvl: number, magicXp?: number): World =>
    SKILLS.reduce((w, s) => w.skill(s, lvl, s === 'Magic' ? (magicXp ?? xpForLevel(lvl)) : xpForLevel(lvl)), world());

const { def: route } = await loadRoute('conductor4-finish', REPO_ROOT);
const { plans, errors } = await loadRoutePlans(route, REPO_ROOT);
const leg = (name: string): Leg => route.legs.find(l => l.name === name)!;
/** Every skill 99 but Herblore, at the ~83 Eadgar's Ruse ends on. */
const herblore83 = () => at(99).skill('Herblore', 83, xpForLevel(83));
/** The rune leg's until on `w` with `bank` (null: unknown). */
const lawAirUntil = (w: World, bank: [string, number][] | null) =>
    leg('law-air-magic-guild').until(routeView(w.build(), bank && new Map(bank)));

describe('conductor4-finish', () => {
    test('every leg plan loads and the route lints clean', () => {
        expect(errors).toEqual([]);
        const { errors: lintErrors, warnings } = lintRoute(route, plans);
        expect(lintErrors).toEqual([]);
        // Only the route's own findings are checked: the plans' own warnings (each prefixed with its leg) and the shadow's
        // shop caveat are tolerated, as the plans change under other authors and are fixed there.
        expect(warnings.filter(w => !/^(shadow-optimistic: |leg "[^"]+": )/.test(w))).toEqual([]);
    }, 120_000);

    test('the legs run in the roadmap order, each on its promoted plan, each capped', () => {
        expect(route.legs.map(l => [l.name, l.plan ?? null])).toEqual([
            ['prayer-to-99', 'prayer-99'],
            ['magic-to-66-blast', 'magic-blast-giants'],
            ['natures-magic-guild', 'magic-guild-natures'],
            ['law-air-magic-guild', 'magic-guild-law-air'],
            ['iron-ore-khazard', 'iron-ore-bank-khazard'],
            ['superheat-magic-smithing-99', 'superheat-banked-west'],
            ['death-plateau', 'death-plateau'],
            ['troll-stronghold', 'troll-stronghold'],
            ['eadgars-ruse', 'eadgars-ruse'],
            ['herblore-to-99', 'herblore-loop'],
            ['slayer-to-99-chaeldar', 'slayer-chaeldar'],
        ]);
        for (const l of route.legs) {
            expect(l.skip).toBeUndefined();
            expect(l.maxTicks).toBeGreaterThan(0);
        }
    });

    test('each level goal is a roadmap row: 99 on a §Max route skill, or a step §Now names', () => {
        const rows = maxRouteSkills();
        for (const goals of Object.values(LEVEL_GOALS))
            for (const [skill, lvl] of Object.entries(goals)) {
                expect(rows).toContain(skill);
                if (lvl !== 99) expect(ROADMAP).toMatch(new RegExp(`${skill} \\d+ -> ${lvl}\\b`));
            }
    });

    test("a level leg's until holds at its goals and not one level short of any", () => {
        for (const [name, goals] of Object.entries(LEVEL_GOALS)) {
            const until = leg(name).until;
            const reached = Object.entries(goals).reduce((w, [s, n]) => w.skill(s, n, xpForLevel(n)), at(1));
            expect(until(routeView(reached.build(), null))).toBe(true);
            for (const [s, n] of Object.entries(goals))
                expect(until(routeView(reached.skill(s, n - 1, xpForLevel(n - 1)).build(), null))).toBe(false);
        }
        // every leg ending on levels is listed, so none escapes the check above
        const notLevels = new Set([
            'natures-magic-guild',
            'law-air-magic-guild',
            'iron-ore-khazard',
            'death-plateau',
            'troll-stronghold',
            'eadgars-ruse',
        ]);
        expect(route.legs.filter(l => !notLevels.has(l.name)).map(l => l.name)).toEqual(Object.keys(LEVEL_GOALS));
    });

    test('NATURES, ORE, LAW and AIR are what the plans themselves stop on', () => {
        const natures = plans.get(leg('natures-magic-guild'))!.def.until!;
        expect(natures(routeView(holding(at(66), 'Nature rune', NATURES).build(), null))).toBe(true);
        expect(natures(routeView(holding(at(66), 'Nature rune', NATURES - 1).build(), null))).toBe(false);
        const ore = plans.get(leg('iron-ore-khazard'))!.def.until!;
        expect(ore(routeView(at(66).build(), new Map([['Iron ore', ORE]])))).toBe(true);
        expect(ore(routeView(at(66).build(), new Map([['Iron ore', ORE - 1]])))).toBe(false);
        const lawAir = plans.get(leg('law-air-magic-guild'))!.def.until!;
        const runes = (law: number, air: number) =>
            lawAir(routeView(holding(holding(at(66), 'Law rune', law), 'Air rune', air).build(), null));
        expect(runes(LAW, AIR)).toBe(true);
        expect(runes(LAW - 1, AIR)).toBe(false);
        expect(runes(LAW, AIR - 1)).toBe(false);
    });

    describe('law-air-magic-guild until (Slayer teleport runes)', () => {
        const until = lawAirUntil;

        test('holds on both stocks banked, held, or split between them', () => {
            expect(
                until(at(66), [
                    ['Law rune', LAW],
                    ['Air rune', AIR],
                ]),
            ).toBe(true);
            expect(
                until(holding(at(66), 'Law rune', 8), [
                    ['Law rune', LAW - 8],
                    ['Air rune', AIR],
                ]),
            ).toBe(true);
            expect(
                until(holding(at(66), 'Law rune', 8), [
                    ['Law rune', LAW - 9],
                    ['Air rune', AIR],
                ]),
            ).toBe(false);
            expect(
                until(at(66), [
                    ['Law rune', LAW],
                    ['Air rune', AIR - 1],
                ]),
            ).toBe(false);
            expect(until(at(66), null)).toBe(false);
        });

        test('holds with none left once only Slayer, which spends them, is left to run', () => {
            const slayerLeft = at(99).skill('Slayer', 80, xpForLevel(80));
            expect(until(slayerLeft, [])).toBe(true);
            expect(until(slayerLeft.skill('Herblore', 98, xpForLevel(98)), [])).toBe(false);
            expect(until(slayerLeft.skill('Smithing', 98, xpForLevel(98)), [])).toBe(false);
        });
    });

    describe.each([
        ['death-plateau', 'death'],
        ['troll-stronghold', 'troll'],
        ['eadgars-ruse', 'eadgar'],
    ] as const)('%s until (a quest for the Herblore lump)', (name, id) => {
        const until = (w: World) => leg(name).until(routeView(w.build(), null));

        test("holds once the quest tab shows it done, as the plan's own until", () => {
            const plan = plans.get(leg(name))!.def.until!;
            for (const [progress, done] of [
                ['done', true],
                ['started', false],
            ] as const) {
                const w = herblore83().quests({ [id]: progress });
                expect(until(w)).toBe(done);
                expect(plan(routeView(w.build(), null))).toBe(done);
            }
            expect(until(herblore83())).toBe(false);
        });

        test('holds at Herblore 99 with the quest not done: its XP is moot', () => {
            expect(until(at(99).quests({}))).toBe(true);
        });
    });

    describe.each([
        ['natures-magic-guild', 'Nature rune', NATURES],
        ['iron-ore-khazard', 'Iron ore', ORE],
    ] as const)('%s until (a stock superheat spends)', (name, item, goal) => {
        const until = (w: World, bank: [string, number][] | null) =>
            leg(name).until(routeView(w.build(), bank && new Map(bank)));

        test('holds on the stock banked, held, or split between them', () => {
            expect(until(at(66), [[item, goal]])).toBe(true);
            expect(until(holding(at(66), item, 20), [[item, goal - 20]])).toBe(true);
            expect(until(holding(at(66), item, 20), [[item, goal - 21]])).toBe(false);
            expect(until(at(66), null)).toBe(false);
        });

        test('stays met while superheat spends it: each cast past Magic 66 counts', () => {
            expect(until(at(70, casts(300)), [[item, goal - 300]])).toBe(true);
            expect(until(at(70, casts(299)), [[item, goal - 300]])).toBe(false);
            // before the Magic leg is done its XP counts as no casts
            expect(until(at(50, xpForLevel(50)), [[item, goal - 1]])).toBe(false);
        });

        test("holds with no stock once superheat's goal is met", () => {
            expect(until(at(99), [])).toBe(true);
            expect(until(at(99).skill('Smithing', 98, xpForLevel(98)), [])).toBe(false);
        });
    });

    test('a resume starts at the first unmet leg, and a check calls the route done when every leg is met', () => {
        const first = (w: World, bank: [string, number][]) =>
            nextLeg(route.legs, routeView(w.build(), new Map(bank))).pending[0]?.name;
        const runes: [string, number][] = [
            ['Law rune', LAW],
            ['Air rune', AIR],
        ];
        const herb83 = herblore83().skill('Slayer', 80, xpForLevel(80));
        // superheat done but no teleport runes banked: the rune leg, though it comes before superheat
        expect(first(herb83, [])).toBe('law-air-magic-guild');
        // the runes banked: the quests in order, then the herb loop
        expect(first(herb83, runes)).toBe('death-plateau');
        expect(first(herb83.quests({ death: 'done' }), runes)).toBe('troll-stronghold');
        expect(first(herb83.quests({ death: 'done', troll: 'done' }), runes)).toBe('eadgars-ruse');
        expect(first(herb83.quests({ death: 'done', troll: 'done', eadgar: 'done' }), runes)).toBe('herblore-to-99');
        // Herblore 99: only Slayer, with its runes spent
        expect(first(at(99).skill('Slayer', 80, xpForLevel(80)), [])).toBe('slayer-to-99-chaeldar');
        // every skill 99: nothing left, whatever the quest tab or the rune stock says, and a check (no bank) agrees
        const done = at(99);
        expect(nextLeg(route.legs, routeView(done.build(), new Map())).pending).toEqual([]);
        const check = routeCheck(route, {
            bot: 'conductor4',
            state: done.build(),
            plan: spec => plans.get(spec)!.def,
            shortOf: shortNeeds,
        });
        expect(check).toMatchObject({ status: 'done' });
        expect(check.legs.every(r => r.status === 'skipped')).toBe(true);
    });
});
