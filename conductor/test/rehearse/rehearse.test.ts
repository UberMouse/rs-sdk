// One quick rehearsal, so that the model keeps up with the runner and the tasks' params; the real sets run through
// tools/rehearse.ts (`--check` holds the model against recorded runs).
import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import priest from '../../../wiki/quest-facts/priest.json';
import runemysteries from '../../../wiki/quest-facts/runemysteries.json';
import zanaris from '../../../wiki/quest-facts/zanaris.json';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import { REPO_ROOT } from '../../lib/env';
import type { Leg, RouteDef } from '../../lib/route';
import lostCity from '../../plans/lost-city';
import restlessGhost from '../../plans/restless-ghost';
import runeMysteries from '../../plans/rune-mysteries';
import { kindOf, questOf, restartCases } from '../../rehearse/cases';
import { holds } from '../../rehearse/conditions';
import { Game } from '../../rehearse/game';
import { asksFor, heardAt } from '../../rehearse/heard';
import { learn } from '../../rehearse/learned';
import type { RecordedPhase, Snap } from '../../rehearse/recorded';
import { legsWithSaves } from '../../rehearse/route';
import { startsOf } from '../../rehearse/starts';

const facts = zanaris as unknown as QuestFacts;

/** The account of the plan's first start, at the Dramen tree. */
const atTree = () => {
    const [packed] = startsOf(lostCity, facts);
    return {
        ...packed!,
        at: { x: 2860, z: 9736, level: 0 },
        stage: facts.stages.zanaris_spirit_defeated!,
        held: { ...packed!.held, bronze_axe: 1 },
        said: ['With the Tree Spirit defeated you can now chop the tree.'],
    };
};

test('a script condition reads as it holds, and as null when it cannot be read', () => {
    const game = {
        varp: (n: string) => ({ bits: 4, other: null })[n] ?? null,
        held: (o: string) => (o === 'holy_grail' ? 1 : 0),
        free: () => 3,
        npc: () => false,
    };
    const read = (s: string) => holds(s, game);
    expect(read('testbit(%bits, 2) = 1')).toBe(true);
    expect(read('%bits >= 5')).toBe(false);
    expect(read('~obj_gettotal(holy_grail) > 0 = false')).toBe(false);
    expect(read('inv_freespace(inv) <= 3')).toBe(true);
    expect(read('npc_find(coord, sir_percival, 4, 0) = false')).toBe(true);
    expect(read('%other >= 1')).toBeNull();
    expect(read('~check_axis(coord, loc_coord, loc_angle) = false')).toBeNull();
});

const SHAMUS = 'quests/quest_zanaris/scripts/shamus.rs2:46';

test('what a talk shows is read from the script up to its end', () => {
    expect(heardAt(SHAMUS).at(-1)).toBe('The leprechaun magically disappears.');
});

/** Several whole plans are played in one test: past bun's 5 s limit when the machine is busy. */
const SLOW_MS = 30_000;

// From the Dramen tree on: the whole quest plans walks over half the map.
test(
    'the plan killed at each phase boundary comes to the same end',
    async () => {
        expect(questOf(lostCity)).toBe('zanaris');
        const [plain, ...restarts] = await restartCases(lostCity, facts, atTree());
        expect(plain!.failure).toBeNull();
        expect(plain!.game.stage).toBe(facts.complete);
        expect(restarts.length).toBe(plain!.result.phases.length - 1);
        expect(restarts.map(c => c.failure)).toEqual(restarts.map(() => null));
    },
    SLOW_MS,
);

test(
    'a full pack has a slot freed before the Duke gives his talisman, which he would drop',
    async () => {
        const quest = runemysteries as unknown as QuestFacts;
        const full = startsOf(runeMysteries, quest).find(s => s.name === 'a pack full of food')!;
        const cases = await restartCases(runeMysteries, quest, full);
        expect(cases[0]!.result.phases.map(p => p.phase).slice(0, 2)).toEqual(['free-slot', 'duke']);
        expect(cases.map(c => c.failure)).toEqual(cases.map(() => null));
    },
    SLOW_MS,
);

test(
    'a full pack has a slot freed before Father Urhney gives his amulet',
    async () => {
        const quest = priest as unknown as QuestFacts;
        const full = startsOf(restlessGhost, quest).find(s => s.name === 'a pack full of food')!;
        const [plain, ...restarts] = await restartCases(restlessGhost, quest, full);
        const ran = plain!.result.phases.map(p => p.phase);
        expect(ran[ran.indexOf('urhney') - 1]).toBe('free-slot');
        expect([plain!, ...restarts].map(c => c.failure)).toEqual([plain!, ...restarts].map(() => null));
    },
    SLOW_MS,
);

test(
    'a death leaves three items and the bot in Lumbridge, and the plan reads that state',
    async () => {
        const game = new Game(facts, atTree(), () => 0);
        const held = { knife: 1, coins: 500, bronze_axe: 1, shark: 2 };
        game.held = new Map(Object.entries(held));
        game.killed();
        expect([...game.held.values()].reduce((a, b) => a + b)).toBe(3);
        expect([game.at.x, game.at.z, game.deaths]).toEqual([3221, 3218, 0]);

        // Three dearer things are worn, so the kit's knife is lost: a restart reading the pack of before would not miss it.
        const armed = { ...atTree(), bank: {}, worn: ['rune_full_helm', 'rune_platebody', 'rune_platelegs'] };
        const [, ...deaths] = await restartCases(lostCity, facts, armed, undefined, { die: true });
        const lostKnife = (cases: typeof deaths) => cases.some(c => c.failure?.reason.includes('knife'));
        expect(lostKnife(deaths)).toBe(true);
        // With coins banked the runner buys another.
        const paid = await restartCases(lostCity, facts, { ...armed, bank: { coins: 100 } }, undefined, { die: true });
        expect(lostKnife(paid)).toBe(false);
    },
    SLOW_MS,
);

const stuck = (tile: number, stage: number) => kindOf({ phase: 'walk', reason: `stuck at ${tile} (stage ${stage})` });

const visit = (params: object, bank: Record<string, number>) => {
    const start = { ...atTree(), at: { x: 3185, z: 3436, level: 0 }, held: { bronze_axe: 1, knife: 1 }, bank };
    const game = new Game(facts, start, () => 0);
    return { why: game.run('bank', params), held: [...game.held.keys()], bank: Object.fromEntries(game.bank) };
};
test('a bank visit takes and keeps the best of a kind, as the task does', () => {
    const best = { best: 'axe' };
    const banked = { steel_axe: 1, adamant_axe: 1 };
    expect(visit({ withdraw: [best] }, banked)).toMatchObject({ why: null, held: ['knife', 'adamant_axe'] });
    expect(visit({ kit: [{ item: best }] }, banked).held).toEqual(['bronze_axe', 'knife', 'adamant_axe']);
    expect(visit({ withdraw: [best] }, {}).held).toEqual(['bronze_axe', 'knife']);
    expect(visit({ kit: [{ item: { ...best, where: { tier: { min: 6 } } } }] }, {}).why).toBe(
        'kit: no best axe in the bank',
    );
    expect(visit({ depositAllExcept: [best] }, {}).held).toEqual(['bronze_axe']);
});

test('a kit entry the bank has none of makes no room, and a stack takes one slot', () => {
    const kit = { kit: [{ item: 'Coins', count: 3000, optional: true }] };
    expect(visit(kit, {})).toMatchObject({ why: null, held: ['bronze_axe', 'knife'] });
    expect(visit(kit, { coins: 5000 })).toMatchObject({ why: null, held: ['bronze_axe', 'knife', 'coins'] });
    // some, but too few: optional or not, the bank task fails
    expect(visit(kit, { coins: 5 }).why).toBe('kit: bank holds too few Coins');
});

test('failures of one kind differ in their numbers, not in their stage', () => {
    expect(stuck(3200, 2)).toBe(stuck(3201, 2));
    expect(stuck(3200, 2)).not.toBe(stuck(3200, 3));
});

test('an answer the script asks for somewhere is found, another is not', () => {
    const door = ['quests/quest_elena/scripts/doors.rs2:1'];
    expect(asksFor(door, [/check anyway/i])).toBe(true);
    expect(asksFor(door, [/check anyway/i, /no such answer/])).toBe(false);
});

const snap = (held: Record<string, number>, x: number): Snap => ({
    ...atTree(),
    at: { x, z: 3235, level: 0 },
    held,
    worn: [],
    tab: 'started',
    xpSum: 0,
    xp: {},
    tick: 0,
    talks: false,
    asks: false,
    said: [],
});

const blow = (run: string, whistles: number, to: number): RecordedPhase => ({
    run,
    phase: 'blow-in',
    task: 'interact',
    params: {},
    status: 'done',
    reason: '',
    start: snap({ magic_whistle: whistles }, 2741),
    ends: [snap({ magic_whistle: whistles }, to)],
    unsettled: false,
    raised: [],
});

test('of recorded runs of one act, the one that held what the bot holds answers', () => {
    const runs = [blow('a', 2, 2806), blow('b', 1, 2678)];
    const lands = (whistles: number, except?: string) => {
        const game = new Game(facts, snap({ magic_whistle: whistles }, 2741), () => 0);
        return learn(runs, except)('interact', {}, game)?.at.x;
    };
    expect([lands(2), lands(1)]).toEqual([2806, 2678]);
    expect(lands(2, 'a')).toBe(2678);
});

test('of recorded runs of one act, those of the stage the quest is at answer before one that held the same', () => {
    const runs = [
        { ...blow('first trip', 2, 2806), stages: [4] },
        { ...blow('second trip', 1, 2678), stages: [9] },
    ];
    const lands = (stage: number, of = runs) => {
        const game = new Game(facts, { ...snap({ magic_whistle: 2 }, 2741), stage }, () => 0);
        return learn(of)('interact', {}, game)?.at.x;
    };
    expect([lands(4), lands(9)]).toEqual([2806, 2678]);
    // No run of this stage: one that never read the journal may be of it, one known to be of another is not.
    expect(lands(9, [runs[0]!, blow('unread', 1, 2700) as (typeof runs)[number]])).toBe(2700);
});

/** How far from the tile a walk ends that may end `within` of it: the row by the Grail castle, from beside it. */
const walkedTo = (within: number) => {
    const game = new Game(facts, { ...snap({}, 2762), at: { x: 2762, z: 4694, level: 0 } }, () => 0);
    expect(game.walk({ x: 2764, z: 4693 }, within)).toBeNull();
    return Math.max(Math.abs(game.at.x - 2764), Math.abs(game.at.z - 4693));
};

test('a walk to a tile itself ends on it, one with reach beside it will do', () => {
    // A tile short of the row is out of the maidens' reach, and the plan walked there for ever.
    expect(walkedTo(0)).toBe(0);
    expect(walkedTo(1)).toBeLessThanOrEqual(1);
});

test('a leg starts from its own save, with the quests before it done and its own not begun', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rehearse-'));
    try {
        cpSync(
            join(REPO_ROOT, 'conductor/saves/agility-gnome.sav'),
            join(dir, '2026-01-01T00-00-00-000Z-before-b.sav'),
        );
        const legs = ['a', 'b', 'c'].map(name => ({ name })) as Leg[];
        const quest = { a: 'zanaris', b: 'elena', c: 'arthur' } as Record<string, string>;
        const found = legsWithSaves({ name: 'r', legs } as RouteDef, dir, leg => quest[leg.name]);
        expect(found.map(f => f.leg.name)).toEqual(['b']);
        expect(found[0]!.start.quests).toMatchObject({ zanaris: 'done', elena: 'none' });
    } finally {
        rmSync(dir, { recursive: true });
    }
});
