// The promoted routes (conductor/routes/) against the plans they run and the roadmap they follow: every leg's plan
// loads, the route lints clean, and each leg's `until` reads right on scripted views.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { shortNeeds } from '../lib/plan/kit';
import { nextLeg, type Leg, routeCheck, type RouteCheckRow, routeView } from '../lib/route';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import { xpForLevel } from '../lib/xp';
import { LEVEL_GOALS, NATURES, ORE } from '../routes/conductor4-finish';
import { world, type World } from './world';

const ROADMAP = readFileSync(join(REPO_ROOT, 'conductor/roadmap.md'), 'utf8');

/** The skills the roadmap's §Max route table has a row for (`Attack / Strength / Defence` is three). */
const maxRouteSkills = (): Set<string> => {
    const section = ROADMAP.split(/^## Max route$/m)[1]!.split(/^## /m)[0]!;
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

describe('conductor4-finish', () => {
    test('every leg plan loads and the route lints clean', () => {
        expect(errors).toEqual([]);
        const { errors: lintErrors, warnings } = lintRoute(route, plans);
        expect(lintErrors).toEqual([]);
        // The route's own lint is clean. What is left is the plans' own (fixed in the plan, not here) and the shadow's
        // shop caveat, pinned so a new finding fails here.
        expect(warnings.filter(w => !/^(shadow-optimistic: |leg "[^"]+": kit-assumed: )/.test(w))).toEqual([]);
        expect(warnings.map(w => w.split(':')[0])).toEqual([
            'leg "magic-to-66-blast"',
            'leg "magic-to-66-blast"',
            'shadow-optimistic',
            'shadow-optimistic',
            'shadow-optimistic',
            'shadow-optimistic',
            'shadow-optimistic',
        ]);
    });

    test('the legs run in the roadmap order, each on its promoted plan, each capped', () => {
        expect(route.legs.map(l => [l.name, l.plan ?? null])).toEqual([
            ['prayer-to-99', 'prayer-99'],
            ['magic-to-66-blast', 'magic-blast-giants'],
            ['natures-magic-guild', 'magic-guild-natures'],
            ['iron-ore-khazard', 'iron-ore-bank-khazard'],
            ['superheat-magic-smithing-99', 'superheat-banked-west'],
            ['slayer-to-99-chaeldar', 'slayer-chaeldar'],
            ['herblore-to-99', null],
        ]);
        for (const l of route.legs) if (l.skip === undefined) expect(l.maxTicks).toBeGreaterThan(0);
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
        const stock = new Set(['natures-magic-guild', 'iron-ore-khazard']);
        expect(route.legs.filter(l => !stock.has(l.name)).map(l => l.name)).toEqual(Object.keys(LEVEL_GOALS));
    });

    test('NATURES and ORE are what the plans themselves stop on', () => {
        const natures = plans.get(leg('natures-magic-guild'))!.def.until!;
        expect(natures(routeView(holding(at(66), 'Nature rune', NATURES).build(), null))).toBe(true);
        expect(natures(routeView(holding(at(66), 'Nature rune', NATURES - 1).build(), null))).toBe(false);
        const ore = plans.get(leg('iron-ore-khazard'))!.def.until!;
        expect(ore(routeView(at(66).build(), new Map([['Iron ore', ORE]])))).toBe(true);
        expect(ore(routeView(at(66).build(), new Map([['Iron ore', ORE - 1]])))).toBe(false);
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

    test('the herblore placeholder is skipped with its reason, never pending work', () => {
        const herblore = leg('herblore-to-99');
        const reason = herblore.skip!;
        expect(reason).toMatch(/herblore plan not written yet/);
        const check = (state: ReturnType<World['build']>) =>
            routeCheck(route, { bot: 'conductor4', state, plan: spec => plans.get(spec)!.def, shortOf: shortNeeds });
        const skippedRow: RouteCheckRow = { leg: 'herblore-to-99', plan: null, status: 'skipped', reason };
        // every leg before it met: nothing is left to run, and a check calls the route done
        const done = at(99).skill('Herblore', 98, xpForLevel(98)).build();
        const selected = nextLeg(route.legs, routeView(done, null));
        expect(selected.pending).toEqual([]);
        expect(selected.skipped.find(s => s.leg === herblore)?.reason).toBe(reason);
        expect(check(done)).toMatchObject({ status: 'done', legs: expect.arrayContaining([skippedRow]) });
        // with Slayer still to run, the check reports it pending and the placeholder after it skipped
        const slayer = check(at(99).skill('Slayer', 98, xpForLevel(98)).skill('Herblore', 98, xpForLevel(98)).build());
        expect(slayer.legs.filter(r => r.status === 'pending').map(r => r.leg)).toEqual(['slayer-to-99-chaeldar']);
        expect(slayer.legs.at(-1)).toEqual(skippedRow);
    });
});
