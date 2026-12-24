// The shared plan helpers (conductor/plans/lib/) against what they replace: each builder against the hand-written
// phase(...) of a real plan phase, by its parsed params and options; each view helper against the plan variant it
// copies, over views from a full state down to partial mocks (no player, a player with no floor or combat state).
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { definePlan, type Phase, type PlanView, phase, planParams } from '../../lib/plan';
import { QUEST_TAB_REQUIRED } from '../../lib/quests';
import { canonical } from '../../lib/util';
import {
    bankAt,
    cast,
    buy,
    combine,
    dialog,
    eat,
    F,
    flee,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    one,
    openLoc,
    search,
    stairs,
    talkTo,
    talkUse,
    tile,
    unequipAll,
    upTo,
    walk,
    wear,
    at,
} from '../../plans/lib/phases';
import { progressFlags, questPlan } from '../../plans/lib/quest-plan';
import * as view from '../../plans/lib/view';
import bank from '../../tasks/bank';
import interact from '../../tasks/interact';
import items from '../../tasks/items';
import { shopping } from '../../plans/lib/shelves';
import talk from '../../tasks/talk';
import teleport from '../../tasks/teleport';
import travel from '../../tasks/travel';

/** What a phase is to the runner and the oracle: parsed params, options, and which option keys it holds. */
const shape = (p: Phase) => ({
    params: canonical(planParams(definePlan({ name: 'helpers-test', phases: [p] })).phases),
    name: p.name,
    task: p.task.name,
    keys: Object.keys(p).sort(),
    onFail: p.onFail,
    maxFails: p.maxFails,
    settle: p.settle,
    obtains: p.obtains,
    when: p.when,
    until: p.until,
});
const when = (v: PlanView) => v.free > 3;
const own = (v: PlanView) => v.free > 0;
/** A phase's params, asked at that level. */
const paramsAt = (built: Phase, level: number) =>
    (built.params as (v: PlanView) => unknown)({ level: () => level } as unknown as PlanView);
const until = (v: PlanView) => v.free > 9;

/** A Gate-opening phase's shape with `spot` as its `at`. */
const gateAt = (spot: Phase['params']) =>
    shape(phase(interact, { target: 'loc', name: '^Gate$', option: '^Open$', at: spot as never }, { name: 'g' }));

describe('phase builders equal the hand-written phase', () => {
    test.each<[string, Phase, Phase]>([
        [
            'talkTo',
            talkTo(
                'lathas',
                { npc: '^King Lathas$', at: at(2578, 3293, 2, 1) },
                when,
                { maxFails: 3 },
                { choices: ['understand'] },
            ),
            phase(
                talk,
                { npc: '^King Lathas$', at: { x: 2578, z: 3293, level: 1, tolerance: 2 }, choices: ['understand'] },
                { name: 'lathas', when, maxFails: 3 },
            ),
        ],
        [
            'talkTo travels',
            talkTo(
                'sail',
                { npc: '^Ned$', at: at(3046, 9640, 2, 3) },
                when,
                { maxFails: 4 },
                { choices: ['Yep lets go'], travels: true },
            ),
            phase(
                talk,
                {
                    npc: '^Ned$',
                    at: { x: 3046, z: 9640, level: 3, tolerance: 2 },
                    choices: ['Yep lets go'],
                    travels: true,
                },
                { name: 'sail', when, maxFails: 4 },
            ),
        ],
        [
            'dialog',
            dialog('omart-cross', when, undefined, { choices: ['lets do it|let.s do it'] }),
            phase(talk, { continue: true, choices: ['lets do it|let.s do it'] }, { name: 'omart-cross', when }),
        ],
        [
            'talkUse',
            talkUse('swap', ['^Golden key$'], '^Monument$', tile(3428, 9890), { ...at(3430, 9890), met: ['x'] }, when, {
                onFail: 'continue',
            }),
            phase(
                talk,
                {
                    use: { items: ['^Golden key$'], onLoc: '^Monument$', tile: { x: 3428, z: 9890 } },
                    at: { x: 3430, z: 9890, tolerance: 1, met: ['x'] },
                },
                { name: 'swap', onFail: 'continue', when },
            ),
        ],
        [
            'talkUse without a tile',
            talkUse('pour', ['Bucket of water'], '^Fire$', undefined, at(3000, 3000, 2, 0), when),
            phase(
                talk,
                {
                    use: { items: ['Bucket of water'], onLoc: '^Fire$' },
                    at: { x: 3000, z: 3000, level: 0, tolerance: 2 },
                },
                { name: 'pour', when },
            ),
        ],
        [
            'ladderUp with a tile',
            ladderUp('leave-blue', at(2620, 9661, 2), when, F(6), { tile: tile(2621, 9661) }),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Ladder$',
                    option: '^Climb-up$',
                    tile: { x: 2621, z: 9661 },
                    at: { x: 2620, z: 9661, tolerance: 2 },
                },
                { name: 'leave-blue', when, onFail: 'continue', maxFails: 6 },
            ),
        ],
        [
            'ladderDown',
            ladderDown('down', at(3000, 3300, 1, 0), when, { until }),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Ladder$',
                    option: '^Climb-down$',
                    at: { x: 3000, z: 3300, level: 0, tolerance: 1 },
                },
                { name: 'down', when, until },
            ),
        ],
        [
            'stairs',
            stairs('hq-stairs-down', '^Staircase$', '^Climb-down$', at(2544, 3325, 1, 1), when),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Staircase$',
                    option: '^Climb-down$',
                    at: { x: 2544, z: 3325, level: 1, tolerance: 1 },
                },
                { name: 'hq-stairs-down', when },
            ),
        ],
        [
            'openLoc with a tile',
            openLoc('hq-door-up', '^Door$', at(2548, 3325, 1, 1), when, { maxFails: 3 }, tile(2547, 3325, 1)),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Door$',
                    option: '^Open$',
                    tile: { x: 2547, z: 3325, level: 1 },
                    at: { x: 2548, z: 3325, level: 1, tolerance: 1 },
                },
                { name: 'hq-door-up', when, maxFails: 3 },
            ),
        ],
        [
            'openLoc without a tile',
            openLoc('gate', '^Gate$', at(3000, 3000), when),
            phase(
                interact,
                { target: 'loc', name: '^Gate$', option: '^Open$', at: { x: 3000, z: 3000, tolerance: 1 } },
                { name: 'gate', when },
            ),
        ],
        [
            'search',
            search('crate', '^Crate$', tile(2554, 3327, 1), at(2554, 3326, 1, 1), 'distillator', when),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Crate$',
                    option: '^Search$',
                    tile: { x: 2554, z: 3327, level: 1 },
                    at: { x: 2554, z: 3326, level: 1, tolerance: 1 },
                    expect: 'distillator',
                },
                { name: 'crate', when },
            ),
        ],
        [
            'search with no tile or expect',
            search('cupboard', '^Cupboard$', undefined, at(3000, 3000), undefined, when),
            phase(
                interact,
                { target: 'loc', name: '^Cupboard$', option: '^Search$', at: { x: 3000, z: 3000, tolerance: 1 } },
                { name: 'cupboard', when },
            ),
        ],
        [
            'locOp with no spot',
            locOp('climb', '^Tree$', '^Climb-up$', undefined, when),
            phase(interact, { target: 'loc', name: '^Tree$', option: '^Climb-up$' }, { name: 'climb', when }),
        ],
        [
            'interactUse',
            interactUse('cell-key', '^A key$', '^Door$', at(2515, 9575, 1, 0), when, F(4), { tile: tile(2515, 9575) }),
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Door$',
                    use: { item: '^A key$' },
                    tile: { x: 2515, z: 9575 },
                    at: { x: 2515, z: 9575, level: 0, tolerance: 1 },
                },
                { name: 'cell-key', when, onFail: 'continue', maxFails: 4 },
            ),
        ],
        [
            'itemOp',
            itemOp('read-iou', '^Iou$', '^Read$', when, undefined, { expect: 'found the combination' }),
            phase(
                interact,
                { target: 'item', name: '^Iou$', option: '^Read$', expect: 'found the combination' },
                { name: 'read-iou', when },
            ),
        ],
        [
            'eat',
            eat('tomb-eat', '^(Swordfish|Tuna)$', when, { onFail: 'continue' }),
            phase(
                interact,
                { target: 'item', name: '^(Swordfish|Tuna)$', option: '^Eat$' },
                { name: 'tomb-eat', when, onFail: 'continue' },
            ),
        ],
        [
            'walk',
            walk('key-settle', { x: 2545, z: 9566, level: 0 }, when, { maxFails: 2 }, { tolerance: 1 }),
            phase(
                travel,
                { to: { x: 2545, z: 9566, level: 0 }, tolerance: 1 },
                { name: 'key-settle', when, maxFails: 2 },
            ),
        ],
        [
            'flee',
            flee('leave', { x: 2947, z: 3370 }, when, { maxFails: 4 }, { tolerance: 3 }),
            phase(travel, { to: { x: 2947, z: 3370 }, tolerance: 3, flee: true }, { name: 'leave', when, maxFails: 4 }),
        ],
        [
            'bankAt',
            bankAt(
                'prep-bank',
                { x: 2809, z: 3441, radius: 4 },
                { keep: ['Harpoon', 'Coins'], take: [...one('Rope'), upTo('Swordfish', 14)] },
                when,
            ),
            phase(
                bank,
                {
                    area: { x: 2809, z: 3441, radius: 4 },
                    depositAllExcept: ['Harpoon', 'Coins'],
                    withdraw: [
                        { item: 'Rope', count: 1 },
                        { item: 'Swordfish', count: 14, upTo: true },
                    ],
                },
                { name: 'prep-bank', when },
            ),
        ],
        [
            'cast',
            cast('home', 'falador', when, F(3)),
            phase(teleport, { spell: 'falador' }, { name: 'home', when, ...F(3) }),
        ],
        [
            'bankAt keeping nothing, no area',
            bankAt('dump', undefined, { keep: [] }, when),
            phase(bank, { depositAllExcept: [] }, { name: 'dump', when }),
        ],
        [
            'buy',
            buy(
                'buy-tinderbox',
                'Shop keeper',
                { x: 2956, z: 3388 },
                [{ item: 'Tinderbox', count: 1, maxUnitPrice: 10 }],
                when,
            ),
            shopping(
                {
                    npc: 'Shop keeper',
                    at: { x: 2956, z: 3388 },
                    buy: [{ item: 'Tinderbox', count: 1, maxUnitPrice: 10 }],
                },
                { name: 'buy-tinderbox', when },
            ),
        ],
        [
            'buy with one(), no spot',
            buy('ale', 'Tostig', undefined, one('Asgarnian ale'), when),
            shopping({ npc: 'Tostig', buy: [{ item: 'Asgarnian ale', count: 1 }] }, { name: 'ale', when }),
        ],
        [
            'wear',
            wear('wield-sword', ['Mithril scimitar'], when, { settle: false, obtains: ['x'] }),
            phase(items, { equip: ['Mithril scimitar'] }, { name: 'wield-sword', when, settle: false, obtains: ['x'] }),
        ],
        ['unequipAll', unequipAll('unequip', when), phase(items, { unequip: ['all'] }, { name: 'unequip', when })],
        [
            'combine',
            combine(
                'feathers',
                { use: '^Feather$', on: '^Prototype dart tip$', product: 'Prototype dart' },
                when,
                F(12),
            ),
            phase(
                items,
                { combine: { use: '^Feather$', on: '^Prototype dart tip$', product: 'Prototype dart' } },
                { name: 'feathers', when, onFail: 'continue', maxFails: 12 },
            ),
        ],
    ])('%s', (_, built, hand) => {
        expect(shape(built)).toEqual(shape(hand));
    });

    test('a builder sets no option it was not given, and none for a phase without when', () => {
        expect(Object.keys(ladderUp('up', at(1, 2), when)).sort()).toEqual(['name', 'params', 'task', 'when']);
        expect(Object.keys(dialog('d', undefined)).sort()).toEqual(['name', 'params', 'task']);
    });

    test('bankAt and wear take a function of the view, asked at each start', () => {
        const kit = bankAt('kit', { x: 1, z: 2 }, v => ({ keep: [], take: [upTo('Trout', v.level('Attack'))] }), when);
        expect(paramsAt(kit, 7)).toEqual({ area: { x: 1, z: 2 }, depositAllExcept: [], withdraw: [upTo('Trout', 7)] });
        const arm = wear('arm', v => (v.level('Attack') >= 40 ? ['Rune scimitar'] : ['Iron scimitar']), when);
        expect([paramsAt(arm, 1), paramsAt(arm, 40)]).toEqual([
            { equip: ['Iron scimitar'] },
            { equip: ['Rune scimitar'] },
        ]);
    });

    test("at's tolerance defaults to 1, not the schema's 3: a bare { x, z } is at(x, z, 3)", () => {
        expect(gateAt(at(3000, 3000))).not.toEqual(gateAt({ x: 3000, z: 3000 }));
        expect(gateAt(at(3000, 3000, 3))).toEqual(gateAt({ x: 3000, z: 3000 }));
    });

    test('at and tile hold a floor only when given', () => {
        expect(at(1, 2)).toEqual({ x: 1, z: 2, tolerance: 1 });
        expect(Object.keys(at(1, 2, 3))).not.toContain('level');
        expect(at(1, 2, 3, 0)).toEqual({ x: 1, z: 2, level: 0, tolerance: 3 });
        expect(tile(1, 2)).toEqual({ x: 1, z: 2 });
        expect(tile(1, 2, 0)).toEqual({ x: 1, z: 2, level: 0 });
    });
});

// ---- views ----

const STATE = {
    tick: 50,
    player: { worldX: 2515, worldZ: 9577, level: 0, combat: { inCombat: true } },
    dialog: { isOpen: true },
    inventory: [
        { name: 'Swordfish', id: 373, count: 1 },
        { name: 'Swordfish', id: 373, count: 1 },
        { name: 'Coins', id: 995, count: 250 },
        { name: 'Mixed chemicals', id: 2, count: 1 },
    ],
    equipment: [{ name: 'Rune scimitar', id: 1333, count: 1 }],
    recentDialogs: [{ tick: 40, text: ['I will give you the key if you', 'bring me the pebble.'] }],
    gameMessages: [{ text: 'You find a key.' }],
    nearbyNpcs: [{ name: 'Golrie', distance: 2 }],
    nearbyLocs: [{ name: 'Door', distance: 1 }],
};

/** `item` as `v.inv` takes it: a string is an exact name, case-insensitive. */
const pat = (item: string | RegExp) =>
    typeof item === 'string' ? new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : item;

/** A view mock: only what the helpers and their variants read, as partial as the plans' unit tests make them. */
function mock(state: Record<string, unknown>, over: Partial<Record<keyof PlanView, unknown>> = {}): PlanView {
    const s = { ...STATE, ...state } as unknown as BotWorldState;
    return {
        state: s,
        inv: (item: string | RegExp) =>
            s.inventory.filter(i => pat(item).test(i.name)).reduce((n, i) => n + i.count, 0),
        quest: (id: string) => ({ waterfall: 'started', fremtrials: 'none', merlin: 'done' })[id] ?? 'none',
        runs: (name: string) => {
            if (!['a', 'b'].includes(name)) throw new Error(`no phase "${name}"`);
            return name === 'a' ? 1 : 0;
        },
        last: { phase: 'a', status: 'done', reason: '' },
        hp: { current: 6, max: 10 },
        ...over,
    } as unknown as PlanView;
}

const VIEWS: [string, PlanView][] = [
    ['full state', mock({})],
    [
        'another floor, out of combat',
        mock({ player: { worldX: 2520, worldZ: 9570, level: 1, combat: { inCombat: false } } }),
    ],
    ['player with no floor or combat state', mock({ player: { worldX: 2516, worldZ: 9578 } })],
    ['no player', mock({ player: undefined }, { hp: { current: 0, max: 0 } })],
    [
        'empty lists, dialog shut',
        mock({
            inventory: [],
            equipment: [],
            recentDialogs: [],
            gameMessages: [],
            nearbyNpcs: [],
            nearbyLocs: [],
            dialog: { isOpen: false },
        }),
    ],
    ['no message list', mock({ gameMessages: undefined })],
    ['no last run', mock({}, { last: null })],
    ['last run failed', mock({}, { last: { phase: 'b', status: 'failed', reason: '' } })],
];

/** A call's value, or that it threw. */
const outcome = (f: () => unknown) => {
    try {
        return { value: f() };
    } catch {
        return { threw: true };
    }
};

// The variants as the plans wrote them (and the plans that did), each beside the helper that replaces it.
const p = (v: PlanView) => v.state.player;
const ox = (v: PlanView) => v.state.player?.worldX ?? 0;
const oz = (v: PlanView) => v.state.player?.worldZ ?? 0;
const ol = (v: PlanView) => v.state.player?.level ?? 0;
const saidOrig = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => d.text.some(t => re.test(t)));
const saidJoined = (v: PlanView, re: RegExp) => v.state.recentDialogs.some(d => re.test(d.text.join(' ')));
const pageText = (v: PlanView) => v.state.recentDialogs.map(d => d.text.join(' '));

/** Whether `a` and `b` give a different outcome on some view. */
const differs = (a: (v: PlanView) => unknown, b: (v: PlanView) => unknown) =>
    VIEWS.some(
        ([, v]) =>
            !Bun.deepEquals(
                outcome(() => a(v)),
                outcome(() => b(v)),
            ),
    );

type Case = [string, (v: PlanView) => unknown, (v: PlanView) => unknown];
const CASES: Case[] = [
    // the many quest plans with a px/pz/lvl; dragon-slayer, priest-in-peril, tree-gnome-village via pos(v)
    ['px', view.px, ox],
    ['pz', view.pz, oz],
    ['lvl', view.lvl, ol],
    ['px (pos variant)', view.px, v => p(v)?.worldX ?? 0],
    ['lvl (pos variant)', view.lvl, v => p(v)?.level ?? 0],
    // 34 quest plans; fremennik-trials, merlins-crystal
    ['started', v => view.started(v, 'waterfall'), v => v.quest('waterfall') === 'started'],
    ['started (none)', v => view.started(v, 'fremtrials'), v => v.quest('fremtrials') === 'started'],
    ['begun', v => view.begun(v, 'merlin'), v => v.quest('merlin') !== 'none'],
    ['begun (none)', v => view.begun(v, 'fremtrials'), v => v.quest('fremtrials') !== 'none'],
    // holy-grail, merlins-crystal (no floor); death-plateau, fremennik-trials (floor defaulted 0); waterfall `within`
    ...[
        [2510, 2520, 9570, 9580],
        [2516, 2516, 9578, 9578],
        [2400, 2450, 9570, 9580],
    ].flatMap(([x0, x1, z0, z1]): Case[] => [
        [
            `box ${x0}`,
            v => view.box(v, x0!, x1!, z0!, z1!),
            v => ox(v) >= x0! && ox(v) <= x1! && oz(v) >= z0! && oz(v) <= z1!,
        ],
        [
            `box ${x0} floor 0`,
            v => view.box(v, x0!, x1!, z0!, z1!, 0),
            v => ol(v) === 0 && ox(v) >= x0! && ox(v) <= x1! && oz(v) >= z0! && oz(v) <= z1!,
        ],
        [
            `box ${x0} (waterfall within)`,
            v => view.box(v, x0!, x1!, z0!, z1!),
            v => {
                const q = { x: v.state.player?.worldX ?? 0, z: v.state.player?.worldZ ?? 0 };
                return q.x >= x0! && q.x <= x1! && q.z >= z0! && q.z <= z1!;
            },
        ],
    ]),
    ...[
        [2515, 9577, 0],
        [2518, 9575, 3],
        [2530, 9577, 5],
    ].flatMap(([x, z, r]): Case[] => [
        // grand-tree, scorpion-catcher
        [
            `near ${x},${z},${r}`,
            v => view.near(v, x!, z!, r!),
            v => Math.abs(ox(v) - x!) <= r! && Math.abs(oz(v) - z!) <= r!,
        ],
        // ernest-the-chicken, fremennik-trials (level = 0 defaulted)
        [
            `near ${x},${z},${r} floor 0`,
            v => view.near(v, x!, z!, r!, 0),
            v => ol(v) === 0 && Math.max(Math.abs(ox(v) - x!), Math.abs(oz(v) - z!)) <= r!,
        ],
        // nature-spirit
        [
            `near ${x},${z},${r} floor 0 (box form)`,
            v => view.near(v, x!, z!, r!, 0),
            v => ol(v) === 0 && Math.abs(ox(v) - x!) <= r! && Math.abs(oz(v) - z!) <= r!,
        ],
        // cooks-assistant
        [
            `nearSpot ${x},${z},${r}`,
            v => view.nearSpot(v, { x: x!, z: z! }, r!),
            v => {
                const q = v.state.player;
                return !!q && Math.max(Math.abs(q.worldX - x!), Math.abs(q.worldZ - z!)) <= r!;
            },
        ],
        // goblin-diplomacy, prince-ali-rescue, romeo-juliet, knights-sword (floor 0); fm-wc-99 (none, box form)
        [
            `nearSpot ${x},${z},${r} floor 0`,
            v => view.nearSpot(v, { x: x!, z: z! }, r!, 0),
            v => {
                const q = v.state.player;
                return !!q && q.level === 0 && Math.max(Math.abs(q.worldX - x!), Math.abs(q.worldZ - z!)) <= r!;
            },
        ],
        [
            `nearSpot ${x},${z},${r} (fm-wc-99)`,
            v => view.nearSpot(v, { x: x!, z: z! }, r!),
            v => {
                const q = v.state.player;
                return !!q && Math.abs(q.worldX - x!) <= r! && Math.abs(q.worldZ - z!) <= r!;
            },
        ],
    ]),
    // fremennik-trials, waterfall pair
    ['has', v => view.has(v, 'Swordfish'), v => v.inv('Swordfish') > 0],
    ['has (none)', v => view.has(v, /^Rope$/), v => v.inv(/^Rope$/) > 0],
    // clock-tower, demon-slayer, murder-mystery, tribal-totem `has`; death-plateau, digsite, prince-ali-rescue `hasId`
    ['hasId', v => view.hasId(v, 2), v => v.state.inventory.some(i => i.id === 2)],
    ['hasId (none)', v => view.hasId(v, 3), v => v.state.inventory.some(i => i.id === 3)],
    // fremennik-trials `n`
    [
        'count',
        v => view.count(v, /^swordfish$/i),
        v => v.state.inventory.filter(i => /^swordfish$/i.test(i.name)).reduce((a, i) => a + i.count, 0),
    ],
    // dragon-slayer, elemental-workshop, grand-tree, tree-gnome-village, sea-slug
    [
        'idCount',
        v => view.idCount(v, 373),
        v => v.state.inventory.filter(i => i.id === 373).reduce((a, i) => a + i.count, 0),
    ],
    // druidic-ritual, waterfall pair, baby-blues-prayer, prayer-99, ranged-dragons
    [
        'foodCount',
        v => view.foodCount(v, ['Swordfish', 'Tuna', 'Coins']),
        v => ['Swordfish', 'Tuna', 'Coins'].reduce((n, f) => n + v.inv(f), 0),
    ],
    // temple-of-ikov, tourist-trap `worn`
    ['wears', v => view.wears(v, /scimitar/i), v => v.state.equipment.some(i => /scimitar/i.test(i.name))],
    // nine plans' per-line said; holy-grail, merlins-crystal `seen`
    ['saidLine', v => view.saidLine(v, /key if you/), v => saidOrig(v, /key if you/)],
    ['saidLine across lines', v => view.saidLine(v, /if you bring/), v => saidOrig(v, /if you bring/)],
    // biohazard, death-plateau, tourist-trap, troll-stronghold; big-chompy-bird-hunting via pageText; fight-arena `seen`
    ['saidPage', v => view.saidPage(v, /if you bring/), v => saidJoined(v, /if you bring/)],
    ['saidPage (pageText)', v => view.saidPage(v, /if you bring/), v => pageText(v).some(t => /if you bring/.test(t))],
    // demon-slayer, dwarf-cannon, grand-tree, observatory, plague-city, scorpion-catcher, tree-gnome-village
    ...[/key if you/, /if you bring/, /find a key/, /nothing/].flatMap((re): Case[] => [
        [
            `heard ${re}`,
            v => view.heard(v, re),
            v => saidOrig(v, re) || v.state.gameMessages.some(m => re.test(m.text)),
        ],
        // biohazard, death-plateau, tourist-trap, troll-stronghold, big-chompy-bird-hunting
        [
            `heardPage ${re}`,
            v => view.heardPage(v, re),
            v => saidJoined(v, re) || v.state.gameMessages.some(m => re.test(m.text)),
        ],
    ]),
    // waterfall pair
    ['lastIs', v => view.lastIs(v, 'a', 'c'), v => v.last !== null && ['a', 'c'].includes(v.last.phase)],
    ['lastIs (other)', v => view.lastIs(v, 'b'), v => v.last !== null && ['b'].includes(v.last.phase)],
    // waterfall pair, witchs-house
    ['lastDone', v => view.lastDone(v, 'a'), v => v.last?.phase === 'a' && v.last.status === 'done'],
    ['lastDone (unknown name)', v => view.lastDone(v, 'zz'), v => v.last?.phase === 'zz' && v.last.status === 'done'],
    // clock-tower, sea-slug
    ['ran', v => view.ran(v, 'a'), v => v.runs('a') > 0],
    ['ran (unknown name throws)', v => view.ran(v, 'zz'), v => v.runs('zz') > 0],
    // waterfall pair
    ['hpFrac', view.hpFrac, v => v.hp.current / Math.max(1, v.hp.max)],
    // holy-grail, merlins-crystal `dlg`
    ['dialogOpen', view.dialogOpen, v => v.state.dialog.isOpen],
    // grand-tree, lost-city, shilo-village, tree-gnome-village
    ['nearNpc', v => view.nearNpc(v, /^Golrie$/), v => v.state.nearbyNpcs.some(n => /^Golrie$/.test(n.name))],
    // shilo-village, tree-gnome-village
    ['nearLoc', v => view.nearLoc(v, /^Door$/), v => v.state.nearbyLocs.some(l => /^Door$/.test(l.name))],
];

describe('view helpers equal the plan variant they copy', () => {
    test.each(CASES)('%s', (_, helper, original) => {
        for (const [label, v] of VIEWS)
            expect({ label, ...outcome(() => helper(v)) }).toEqual({ label, ...outcome(() => original(v)) });
    });

    test('the views tell the variants apart: each split pair differs on some view', () => {
        expect(
            differs(
                v => view.saidLine(v, /if you bring/),
                v => view.saidPage(v, /if you bring/),
            ),
        ).toBe(true);
        expect(
            differs(
                v => view.near(v, 2520, 9570, 3),
                v => view.near(v, 2520, 9570, 3, 0),
            ),
        ).toBe(true);
        expect(
            differs(
                v => view.near(v, 0, 0, 1, 0),
                v => view.nearSpot(v, { x: 0, z: 0 }, 1, 0),
            ),
        ).toBe(true);
        expect(
            differs(
                v => view.started(v, 'merlin'),
                v => view.begun(v, 'merlin'),
            ),
        ).toBe(true);
    });
});

describe('questPlan', () => {
    const phases = [phase(travel, { to: { x: 1, z: 2 } }, { name: 'go' })];
    const done = mock({}, { questDone: (id: string) => id === 'waterfall' });

    test("adds the quest tab to requires, ahead of the plan's own, and defaults until to the quest done", () => {
        const def = questPlan('waterfall', { name: 'qp-test', phases, requires: { pack: own } });
        expect(Object.keys(def.requires!)).toEqual([...Object.keys(QUEST_TAB_REQUIRED), 'pack']);
        expect(def.requires!.pack).toBe(own);
        expect(def.until!(done)).toBe(true);
        expect(questPlan('lostcity', { name: 'qp-test', phases }).until!(done)).toBe(false);
    });

    test("keeps the plan's own until", () => {
        expect(questPlan('waterfall', { name: 'qp-test', phases, until }).until).toBe(until);
    });

    test('progressFlags joins the quest tab and each flag tag or blank', () => {
        const v = mock({});
        const flags = [
            ['fish', (x: PlanView) => x.inv('Swordfish') > 0],
            ['rope', (x: PlanView) => x.inv('Rope') > 0],
        ] as const;
        expect(progressFlags(v, 'waterfall', flags)).toBe(
            [v.quest('waterfall'), v.inv('Swordfish') > 0 ? 'fish' : '', v.inv('Rope') > 0 ? 'rope' : ''].join('|'),
        );
        expect(progressFlags(v, 'waterfall', flags)).toBe('started|fish|');
    });
});
