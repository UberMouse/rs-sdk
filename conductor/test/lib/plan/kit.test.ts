// What a plan asks for before its first phase: needs, the bank, the kit fetch and `requires`.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../../sdk/types';
import {
    combatAtLeast,
    definePlan,
    levelAtLeast,
    phase,
    type PlanView,
    type PlanDef,
    type Predicate,
} from '../../../lib/plan';
import { configId } from '../../../lib/packs';
import { shopLayouts } from '../../../lib/shop-stock';
import chopBurnPlan from '../../../plans/chop-burn';
import bankTask from '../../../tasks/bank';
import type { PlanSimulation } from '../../simulate';
import { bankReact, shopReact } from '../../react';
import { LUMBRIDGE, world } from '../../world';
import { BASE, plant, train, watch, sim, selected, needs } from './tasks';

const withNeeds = (list: PlanDef['needs'], needsUnless?: Predicate) =>
    definePlan({
        name: 'test-plan',
        phases: [phase(train, {})],
        needs: list,
        needsUnless,
        until: v => v.runs('train') > 0,
    });

/** A plan whose kit is a pile of coins, `least` of them enough. */
const coins = (least: number) => withKit([{ item: 'Coins', count: 100_000, least }]);

describe('needs', () => {
    const EMPTY = world().skill('Woodcutting', 1, 0).skill('Firemaking', 1, 0);
    const NEEDS = [{ item: 'Pot' }, { item: 'Nails', count: 12 }, { item: /pickaxe$/i, label: 'pickaxe' }];

    test('a short need fails the plan at once, naming each shortfall, before any phase', async () => {
        const r = await sim(withNeeds(NEEDS), { timeline: [EMPTY.inv('Nails', 5, { id: 1539 }).build()] });
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'plan needs 1 Pot (held 0), 12 Nails (held 5), 1 pickaxe (held 0)',
        });
        expect(r.runs).toEqual([]);
        expect(r.events[0]!.needs).toEqual(['Pot', 'Nails', 'pickaxe']);
    });

    test('needs held (a worn pickaxe counts) let the plan start', async () => {
        const w = EMPTY.inv('Pot').inv('Nails', 12, { id: 1539 }).equipment({ name: 'Bronze pickaxe' });
        const r = await sim(withNeeds(NEEDS), { timeline: [w.build()] });
        expect(r.result.status).toBe('done');
        expect(selected(r)).toEqual(['train']);
    });

    test('a short need ends the plan with code plan-needs, on the result and its result event', async () => {
        const r = await sim(withNeeds(NEEDS), { timeline: [EMPTY.build()] });
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-needs' });
        expect(r.events.find(e => e.type === 'result')!.code).toBe('plan-needs');
    });

    test('a resumed plan (needsUnless holds) is not checked', async () => {
        const r = await sim(
            withNeeds(NEEDS, v => v.quest('imp') !== 'none'),
            { timeline: [EMPTY.quests({ imp: 'started' }).build()] },
        );
        expect(r.result.status).toBe('done');
        const fresh = await sim(
            withNeeds(NEEDS, v => v.quest('imp') !== 'none'),
            {
                timeline: [EMPTY.quests({}).build()],
            },
        );
        expect(fresh.result.reason).toStartWith('plan needs ');
    });

    test('an unlabelled pattern need is named by its source in the event and the reason', async () => {
        const r = await sim(withNeeds([{ item: /pickaxe$/i }]), { timeline: [EMPTY.build()] });
        expect(r.result.reason).toBe('plan needs 1 pickaxe$ (held 0)');
        expect(r.events[0]!.needs).toEqual(['pickaxe$']);
    });

    test('a throwing needsUnless ends the plan error, not a rejection', async () => {
        const r = await sim(
            withNeeds(NEEDS, () => {
                throw new Error('x');
            }),
            { timeline: [EMPTY.build()] },
        );
        expect(r.result).toMatchObject({ status: 'error', reason: 'plan needsUnless threw: x' });
        expect(r.runs).toEqual([]);
    });
});

const lacking = (lacks: () => readonly string[]) =>
    definePlan({ name: 'test-plan', phases: [phase(train, {})], lacks, until: v => v.runs('train') > 0 });
describe('lacks', () => {
    test('all it is short of ends the plan at once, before a phase is chosen', async () => {
        const r = await sim(
            lacking(() => ['Candle (a shop)', 'Rope (Ned)']),
            { timeline: [BASE.build()] },
        );
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'plan-needs',
            reason: 'plan needs Candle (a shop), Rope (Ned)',
        });
        expect(r.runs).toEqual([]);
    });
    test('short of nothing, the plan goes on', async () => {
        const r = await sim(
            lacking(() => []),
            { timeline: BASE.series(10, w => w) },
        );
        expect(r.result.status).toBe('done');
    });
});

const opened = (items: { name: string; count: number; id?: number }[], base = BASE) =>
    base.series(10, (w, i) => (i === 2 || i === 3 ? w.bank(items) : w));

describe('a bank record handed in (RunPlanOptions.bank)', () => {
    const record = new Map([['Logs', 5]]);
    const needy = definePlan({
        name: 'test-plan',
        phases: [phase(train, {}, { when: v => v.bank('Logs') === 5 })],
        bankNeeds: [{ item: 'Rune scimitar' }],
        until: v => v.runs('train') > 0,
    });

    test('predicates read it from the start, and bankNeeds wait for an open the run saw', async () => {
        const r = await sim(needy, { timeline: opened([], BASE), bank: record });
        expect(selected(r)).toEqual(['train']);
    });

    test('bankNeeds are judged once the run has seen the bank open', async () => {
        const watched = definePlan({
            name: 'test-plan',
            phases: [phase(watch, {}, { until: v => v.state.tick >= 5 }), phase(train, {})],
            bankNeeds: [{ item: 'Rune scimitar' }],
            until: v => v.runs('train') > 0,
        });
        const r = await sim(watched, { timeline: opened([{ name: 'Logs', count: 5 }]), bank: record });
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-needs' });
        expect(selected(r)).toEqual(['watch']);
    });

    test("the result's bankDelta is against it", async () => {
        const r = await sim(withWatch, { timeline: opened([{ name: 'Logs', count: 8 }]), bank: record });
        expect(r.result.bankDelta).toEqual({ Logs: 3 });
    });
    const withWatch = definePlan({
        name: 'test-plan',
        phases: [phase(watch, {}, { until: v => v.state.tick >= 5 })],
        until: v => v.runs('watch') > 0,
    });
});

const LATER: Predicate = v => v.state.tick > 7;
const looked = (at: number[]) =>
    BASE.series(14, (w, i) => (at.includes(i) ? w.bank([{ name: 'Bronze bar', count: 3 }]) : w));

describe('bankNeeds', () => {
    const SCIMITAR = [{ item: 'Rune scimitar' }];
    const SHORT = 'plan needs 1 Rune scimitar (held 0, bank 0)';
    /** A watch phase while the bank is open at ticks 2 and 3, then train; `bank` is what the open bank lists. */
    const withBankNeeds = (needsUnless?: Predicate, list: PlanDef['bankNeeds'] = SCIMITAR) =>
        definePlan({
            name: 'test-plan',
            phases: [
                phase(watch, {}, { when: v => v.runs('watch') === 0, until: v => v.state.tick >= 5 }),
                phase(train, {}),
            ],
            bankNeeds: list,
            needsUnless,
            until: v => v.runs('train') > 0,
        });
    test('an optional need that is short is warned once in the result and the plan goes on', async () => {
        const list = [{ item: 'Rune scimitar', optional: true }];
        const r = await sim(withBankNeeds(undefined, list), { timeline: opened([{ name: 'Bronze bar', count: 3 }]) });
        expect(r.result.status).toBe('done');
        expect(r.result.warnings).toEqual(['short for the whole run: 1 Rune scimitar (held 0, bank 0)']);
    });

    test('a need with a `when` is asked for once that holds, after the next look at a bank, and all that lack are named', async () => {
        const list = [
            { item: 'Rune scimitar', when: LATER },
            { item: 'Tinderbox', when: LATER },
            { item: 'Knife', when: () => false },
        ];
        const twice = definePlan({
            name: 'test-plan',
            phases: [
                phase(watch, {}, { when: v => v.state.tick < 5, until: v => v.state.tick >= 5 }),
                phase(watch, {}, { name: 'second', when: v => v.state.tick < 9, until: v => v.state.tick >= 9 }),
                phase(train, {}),
            ],
            bankNeeds: list,
            until: v => v.runs('train') > 0,
        });
        expect((await sim(twice, { timeline: looked([2]) })).result.status).toBe('done');
        const again = await sim(twice, { timeline: looked([2, 7]) });
        expect(again.result).toMatchObject({
            status: 'failed',
            code: 'plan-needs',
            reason: `${SHORT}, 1 Tinderbox (held 0, bank 0)`,
        });
    });

    test('an alert is said the first time it holds, once, and listed in the result', async () => {
        const alerting = definePlan({
            ...withBankNeeds(undefined, []),
            alerts: { 'the runes ran out': v => v.state.tick >= 0 },
        });
        const r = await sim(alerting, { timeline: opened([]) });
        expect(r.result.warnings).toEqual(['the runes ran out']);
        expect(r.events.filter(e => e.type === 'warning')).toHaveLength(1);
    });

    test('a bank that holds the item lets the plan go on past its first bank look', async () => {
        const r = await sim(withBankNeeds(), { timeline: opened([{ name: 'Rune scimitar', count: 1, id: 1333 }]) });
        expect(r.result.status).toBe('done');
        expect(selected(r)).toEqual(['watch', 'train']);
        expect(r.events[0]!.bankNeeds).toEqual(['Rune scimitar']);
    });

    test('a need whose `unless` holds is not asked for', async () => {
        const timeline = opened([{ name: 'Bronze bar', count: 3 }]);
        const made = await sim(
            withBankNeeds(undefined, [{ item: 'Rune scimitar', unless: v => v.bank('Bronze bar') === 3 }]),
            { timeline },
        );
        expect(made.result.status).toBe('done');
        const open = await sim(
            withBankNeeds(undefined, [{ item: 'Rune scimitar', unless: v => v.bank('Bronze bar') === 0 }]),
            { timeline },
        );
        expect(open.result).toMatchObject({ status: 'failed', reason: SHORT });
    });

    test('a bank that lacks it fails the plan before the next phase, naming the shortfall', async () => {
        const r = await sim(withBankNeeds(), { timeline: opened([{ name: 'Bronze bar', count: 3 }]) });
        expect(r.result).toMatchObject({ status: 'failed', reason: SHORT });
        expect(selected(r)).toEqual(['watch']);
    });

    test('a bank that lacks it ends the plan with code plan-needs; a plan that goes on to done has no code', async () => {
        const short = await sim(withBankNeeds(), { timeline: opened([{ name: 'Bronze bar', count: 3 }]) });
        expect(short.result).toMatchObject({ status: 'failed', code: 'plan-needs' });
        const ok = await sim(withBankNeeds(), { timeline: opened([{ name: 'Rune scimitar', count: 1, id: 1333 }]) });
        expect(ok.result.status).toBe('done');
        expect(ok.result.code).toBeUndefined();
    });

    test('an item held in the pack or worn counts with the bank, and the counts add up', async () => {
        const held = await sim(withBankNeeds(), { timeline: opened([], BASE.inv('Rune scimitar', 1, { id: 1333 })) });
        expect(held.result.status).toBe('done');
        const worn = await sim(withBankNeeds(), {
            timeline: opened([], BASE.equipment({ name: 'Rune scimitar', id: 1333 })),
        });
        expect(worn.result.status).toBe('done');
        const two = [{ item: 'Rune scimitar', count: 2 }];
        const sum = await sim(withBankNeeds(undefined, two), {
            timeline: opened(
                [{ name: 'Rune scimitar', count: 1, id: 1333 }],
                BASE.inv('Rune scimitar', 1, { id: 1333 }),
            ),
        });
        expect(sum.result.status).toBe('done');
        const short = await sim(withBankNeeds(undefined, two), {
            timeline: opened([{ name: 'Rune scimitar', count: 1, id: 1333 }]),
        });
        expect(short.result.reason).toBe('plan needs 2 Rune scimitar (held 0, bank 1)');
    });

    test('a bank the plan never opens is not checked: the need waits for the first look', async () => {
        const r = await sim(withBankNeeds(), { timeline: [BASE.build()] });
        expect(r.result.status).toBe('done');
        expect(selected(r)).toEqual(['watch', 'train']);
    });

    test('the check is made once, on the first look: a later bank that lacks it does not fail the plan', async () => {
        const timeline = BASE.series(12, (w, i) =>
            i === 2 || i === 3
                ? w.bank([{ name: 'Rune scimitar', count: 1, id: 1333 }])
                : i === 8 || i === 9
                  ? w.bank([])
                  : w,
        );
        const r = await sim(withBankNeeds(), { timeline });
        expect(r.result.status).toBe('done');
    });

    test('a resumed plan (needsUnless holds) is not checked', async () => {
        const r = await sim(
            withBankNeeds(v => v.inv('Bones') > 0),
            { timeline: opened([]) },
        );
        expect(r.result.status).toBe('done');
    });
});

const withKit = (kit: PlanDef['kit'], planNeeds?: PlanDef['needs']) =>
    definePlan({
        name: 'test-plan',
        phases: [phase(train, {})],
        kit,
        needs: planNeeds,
        until: v => v.runs('train') > 0,
    });

/** Looks on while it is underground, then trains. */
const caved = (kitUnless?: Predicate) =>
    definePlan({
        name: 'test-plan',
        phases: [phase(watch, {}, { when: v => v.z > 9000, until: v => v.z < 9000 }), phase(train, {})],
        kit: [{ item: 'Knife' }],
        kitUnless,
        until: v => v.runs('train') > 0,
    });

const boom = () => {
    throw new Error('x');
};

const ran = (r: PlanSimulation) => r.runs.map(x => x.phase);

describe('kit', () => {
    const BANKED = [
        { name: 'Steel axe', count: 1, id: 1353 },
        { name: 'Knife', count: 1 },
        { name: 'Coins', count: 500 },
    ];
    const react = (action: BotAction, state: BotWorldState) => plant(action) ?? bankReact(BANKED)(action, state);
    const AXE = { item: /^(bronze|iron|steel|black|mithril) axe$/i, label: 'axe' };
    const KIT = [AXE, { item: 'Knife' }, { item: 'Coins', count: 200 }];
    const AT_BANK = world()
        .skill('Woodcutting', 1, 0)
        .player({ at: { x: LUMBRIDGE.x, z: LUMBRIDGE.z } })
        .loc('Bank booth', LUMBRIDGE.x, LUMBRIDGE.z + 3, { options: ['Bank', 'Collect'] });

    test('a kit held (a worn axe counts) runs no bank trip', async () => {
        const w = AT_BANK.equipment({ name: 'Steel axe', id: 1353 }).inv('Knife').inv('Coins', 250, { id: 995 });
        const r = await sim(withKit(KIT), { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(ran(r)).toEqual(['train']);
        expect(r.events[0]!.kit).toEqual(['axe', 'Knife', 'Coins']);
    });

    test('a kit short is withdrawn from the bank first, then the needs are checked and the first phase runs', async () => {
        const r = await sim(withKit(KIT, [{ item: 'Knife' }]), {
            timeline: [AT_BANK.inv('Coins', 150, { id: 995 }).build()],
            react,
        });
        expect(r.result.status).toBe('done');
        expect(ran(r)).toEqual(['kit', 'train']);
        expect(r.runs[0]!.result).toMatchObject({
            status: 'done',
            inventoryDelta: { 'Steel axe': 1, Knife: 1, Coins: 50 },
        });
        expect(r.events.filter(e => e.type === 'phase-end').map(e => e.phase)).toEqual(['kit', 'train']);
        expect(selected(r)).toEqual(['train']);
    });

    test('the kit fetch is bank time in the result, and its ticks are not idle', async () => {
        const r = await sim(withKit(KIT, [{ item: 'Knife' }]), {
            timeline: [AT_BANK.inv('Coins', 150, { id: 995 }).build()],
            react,
        });
        const kitTicks = r.events.find(e => e.type === 'phase-end' && e.phase === 'kit')!.ticks as number;
        expect(kitTicks).toBeGreaterThan(0);
        const share = r.result.timeShare!;
        expect(share.bank).toBe(kitTicks);
        // the kit has no phase summary: what no phase run covers is idle, and the kit's ticks are covered
        const summed = r.result.phases.reduce((n, p) => n + p.ticks, 0);
        expect(share.work + share.travel + share.idle).toBeGreaterThanOrEqual(summed);
        expect(share.total).toBe(share.work + share.travel + share.bank + share.idle);
        expect(share.idle).toBeLessThan(share.total - kitTicks - summed + 1);
    });

    test('an item the bank lacks ends the plan failed naming it, before any phase', async () => {
        const w = AT_BANK.inv('Knife').inv('Coins', 500, { id: 995 });
        const r = await sim(withKit([{ item: 'Needle' }, ...KIT]), { timeline: [w.build()], react });
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toStartWith('plan kit: operate: kit: bank holds 0 ^Needle$, need 1 more (held 0)');
        expect(ran(r)).toEqual(['kit']);
    });

    test('a cheap tool neither held nor banked is bought, and the rest of the kit fetched', async () => {
        // a death took the only pickaxe; Bob sells one beside the respawn
        const w = world()
            .skill('Woodcutting', 1, 0)
            .player({ at: { x: 3231, z: 3204 } })
            .loc('Bank booth', 3231, 3207, { options: ['Bank', 'Collect'] })
            .npc('Bob', 3231, 3203, { options: ['Talk-to', 'Trade'] });
        const shop = shopReact([{ name: 'Bronze pickaxe', count: 5, buyPrice: 1 }]);
        const bank = bankReact(BANKED);
        const both = (action: BotAction, state: BotWorldState) =>
            plant(action) ??
            (state.shop.isOpen || (action.type === 'interactNpc' && /trade/i.test(action.reason))
                ? shop(action, state)
                : bank(action, state));
        const r = await sim(withKit([{ item: /pickaxe$/i, label: 'pickaxe' }, { item: 'Knife' }]), {
            timeline: [w.build()],
            react: both,
        });
        expect(r.result.reason).not.toContain('plan kit');
        expect(ran(r)).toEqual(['kit', 'kit-coins', 'kit-shop', 'kit', 'train']);
        // no kit item counts as gained by the plan
        expect(r.result.inventoryDelta).toEqual({});
    });

    test('a cheap tool no other shop sells, its shelf empty, ends the plan with what was sold out, for the route to wait for', async () => {
        const w = world()
            .skill('Woodcutting', 1, 0)
            .player({ at: { x: 3231, z: 3204 } })
            .loc('Bank booth', 3231, 3207, { options: ['Bank', 'Collect'] })
            .npc('Bob', 3231, 3203, { options: ['Talk-to', 'Trade'] });
        const bobs = shopLayouts().find(l => l.name === 'axeshop')!;
        const axe = configId('obj', 'bronze_axe')!;
        const line = (l: { id: number; count: number }) =>
            l.id === axe ? { name: 'Bronze axe', count: 0 } : { name: `Axe ${l.id}`, count: l.count };
        const shop = shopReact(bobs.stock.map(l => ({ id: l.id, buyPrice: 1, ...line(l) })));
        const bank = bankReact(BANKED);
        const r = await sim(withKit([{ item: 'Bronze axe' }, { item: 'Knife' }]), {
            timeline: [w.build()],
            react: (action, state) =>
                plant(action) ??
                (state.shop.isOpen || (action.type === 'interactNpc' && /trade/i.test(action.reason))
                    ? shop(action, state)
                    : bank(action, state)),
        });
        expect(r.result).toMatchObject({
            code: 'plan-kit',
            soldOut: [{ shop: 'Bob', item: 'Bronze axe', short: 1 }],
            atCounter: true,
        });
    });

    test('an optional kit entry the pack and the bank lack does not end the plan', async () => {
        const w = AT_BANK.inv('Knife').inv('Coins', 500, { id: 995 }).equipment({ name: 'Steel axe', id: 1353 });
        const r = await sim(withKit([...KIT, { item: 'Needle', optional: true }]), { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(r.result.code).not.toBe('plan-kit');
        expect(ran(r)).toContain('train');
    });

    test('an optional entry short, with a known bank that has no match, runs no bank trip', async () => {
        const w = AT_BANK.inv('Knife')
            .inv('Coins', 500, { id: 995 })
            .equipment({ name: 'Steel axe', id: 1353 })
            .bank([{ name: 'Logs', count: 5, id: 1511 }]);
        const r = await sim(withKit([...KIT, { item: 'Dragon longsword', optional: true }]), {
            timeline: [w.build()],
            react,
        });
        expect(r.result.status).toBe('done');
        expect(ran(r)).toEqual(['train']);
    });

    test('an optional entry short with an unknown bank, or a bank row matching it, runs a bank trip', async () => {
        const w = AT_BANK.inv('Knife').inv('Coins', 500, { id: 995 }).equipment({ name: 'Steel axe', id: 1353 });
        const kit = [...KIT, { item: 'Dragon longsword', optional: true }];
        const unknown = await sim(withKit(kit), { timeline: [w.build()], react });
        expect(ran(unknown)).toEqual(['kit', 'train']);
        const matching = await sim(withKit(kit), {
            timeline: [w.bank([{ name: 'Dragon longsword', count: 1, id: 1305 }]).build()],
            react,
        });
        expect(ran(matching)).toEqual(['kit', 'train']);
    });

    test('an entry with a `least` starts the plan with that many, and asks a bank known to have none for no more', async () => {
        const w = AT_BANK.inv('Knife').inv('Coins', 200, { id: 995 }).equipment({ name: 'Steel axe', id: 1353 });
        const fetched = await sim(coins(200), { timeline: [w.build()], react });
        expect(ran(fetched)).toEqual(['kit', 'train']);
        const bare = w.bank([{ name: 'Logs', count: 5, id: 1511 }]).build();
        expect(ran(await sim(coins(200), { timeline: [bare], react }))).toEqual(['train']);
        const few = await sim(coins(90_000), { timeline: [bare], react });
        expect(few.result.code).toBe('plan-kit');
    });

    test('a required entry short runs a bank trip even when the bank record lacks it', async () => {
        const w = AT_BANK.inv('Coins', 500, { id: 995 })
            .equipment({ name: 'Steel axe', id: 1353 })
            .bank([{ name: 'Knife', count: 1 }]);
        const r = await sim(withKit(KIT), { timeline: [w.build()], react });
        expect(ran(r)).toEqual(['kit', 'train']);
    });

    describe('where no walk reaches a bank', () => {
        const CAVE = { x: 3049, z: 9567 };
        const inCave = world().skill('Woodcutting', 1, 0).player({ at: CAVE });
        const outAt4 = inCave.series(8, (w, i) => (i < 4 ? w : AT_BANK.inv('Bones', 1)));

        test('the plan starts without the kit and fetches it once it is out', async () => {
            const r = await sim(caved(), { timeline: outAt4, react });
            expect(ran(r)).toEqual(['watch', 'kit', 'train']);
            expect(r.result.status).toBe('done');
            // the kit is none of the plan's gains, what it picked up before is
            expect(r.result.inventoryDelta).toEqual({ Bones: 1 });
        });

        test('it is not fetched once `kitUnless` holds, there or at the start', async () => {
            const late = await sim(
                caved(v => v.inv('Bones') > 0),
                { timeline: outAt4, react },
            );
            expect(ran(late)).toEqual(['watch', 'train']);
            const w = AT_BANK.inv('Bones', 1);
            const start = await sim(
                caved(v => v.inv('Bones') > 0),
                { timeline: [w.build()], react },
            );
            expect(ran(start)).toEqual(['train']);
        });

        test('a throwing `kitUnless` ends the plan error, not a rejection', async () => {
            const r = await sim(caved(boom), { timeline: [AT_BANK.build()], react });
            expect(r.result).toMatchObject({ status: 'error', reason: 'plan kitUnless threw: x' });
        });
    });

    test('a kit fetch that fails ends the plan with code plan-kit', async () => {
        const w = AT_BANK.inv('Knife').inv('Coins', 500, { id: 995 });
        const r = await sim(withKit([{ item: 'Needle' }, ...KIT]), { timeline: [w.build()], react });
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-kit' });
    });

    test('a full pack makes room by depositing what is not kit or a need', async () => {
        let w = AT_BANK.inv('Pot').inv('Logs', 14, { id: 1511 });
        w = w.inv('Bones', 13);
        const r = await sim(withKit([{ item: 'Knife' }], [{ item: 'Pot' }]), { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(r.runs[0]!.result.inventoryDelta).toEqual({ Bones: -13, Knife: 1 });
    });

    test("a phase's depositAllExcept names are never deposited to make room, and worn items are untouched", async () => {
        const def = definePlan({
            name: 'test-plan',
            kit: [{ item: 'Knife' }],
            phases: [
                phase(bankTask, { depositAllExcept: ['Shrimps'] }, { name: 'deposit', when: () => false }),
                phase(train, {}),
            ],
            until: v => v.runs('train') > 0,
        });
        let w = AT_BANK.equipment({ name: 'Steel axe', id: 1353 });
        for (let i = 0; i < 25; i++) w = w.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        // last in the pack: the make-room deposit takes the last unprotected item, so only the keep list saves the food
        w = w.inv('Shrimps', 3);
        const r = await sim(def, { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(r.runs[0]!.result.inventoryDelta).toEqual({ 'Junk 24': -1, Knife: 1 });
    });

    test("a computed bank phase's `keeps` are never deposited to make room", async () => {
        const def = definePlan({
            name: 'test-plan',
            kit: [{ item: 'Knife' }],
            phases: [
                phase(bankTask, () => ({ depositAllExcept: ['Shrimps'] }), {
                    name: 'deposit',
                    keeps: ['Shrimps'],
                    when: () => false,
                }),
                phase(train, {}),
            ],
            until: v => v.runs('train') > 0,
        });
        let w = AT_BANK.equipment({ name: 'Steel axe', id: 1353 });
        for (let i = 0; i < 25; i++) w = w.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        w = w.inv('Shrimps', 3);
        const r = await sim(def, { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(r.runs[0]!.result.inventoryDelta).toEqual({ 'Junk 24': -1, Knife: 1 });
    });

    test("a bank phase's depositAllExcept keeps the kit items implicitly", async () => {
        const def = definePlan({
            name: 'test-plan',
            kit: [AXE],
            phases: [
                phase(bankTask, { depositAllExcept: [] }, { name: 'deposit', when: v => v.runs('deposit') === 0 }),
                phase(train, {}),
            ],
            until: v => v.runs('train') > 0,
        });
        const w = AT_BANK.inv('Steel axe', 1, { id: 1353 }).inv('Bones', 2);
        const r = await sim(def, { timeline: [w.build()], react });
        expect(r.result.status).toBe('done');
        expect(r.runs[0]!.result.inventoryDelta).toEqual({ Bones: -2 });
    });
});

describe('requires', () => {
    test('a requirement that does not hold fails the plan naming it, before any phase', async () => {
        const r = await sim(needs({ 'woodcutting 5+': v => v.level('Woodcutting') >= 5 }));
        expect(r.result).toMatchObject({ status: 'failed', reason: 'plan requires woodcutting 5+' });
        expect(r.runs).toEqual([]);
        expect(r.events.map(e => e.type)).toEqual(['start', 'result']);
        expect(r.events[0]!.requires).toEqual(['woodcutting 5+']);
    });

    test('a requirement that does not hold ends the plan with code plan-requires; one that throws has no code', async () => {
        const r = await sim(needs({ 'woodcutting 5+': v => v.level('Woodcutting') >= 5 }));
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-requires' });
        const threw = await sim(needs({ 'mining 5+': v => v.level('Mining') >= 5 }));
        expect(threw.result.status).toBe('error');
        expect(threw.result.code).toBeUndefined();
    });

    test('one that fails where a dead end of the plan holds names that end, for the route to go on after', async () => {
        const def = needs({ 'woodcutting 5+': v => v.level('Woodcutting') >= 5 });
        const ends = { 'too low': (v: PlanView) => v.level('Woodcutting') < 5, other: () => true };
        expect((await sim({ ...def, deadEnds: ends })).result).toMatchObject({
            status: 'failed',
            code: 'plan-requires',
            deadEnd: 'too low',
        });
        expect((await sim({ ...def, deadEnds: { other: () => false } })).result.deadEnd).toBeUndefined();
    });

    test('requirements are checked before every phase choice', async () => {
        const r = await sim(needs({ 'fewer than 2 trains': v => v.runs('train') < 2 }, v => v.runs('train') >= 3));
        expect(selected(r)).toEqual(['train', 'train']);
        expect(r.result).toMatchObject({ status: 'failed', reason: 'plan requires fewer than 2 trains' });
    });

    test('a requirement that throws ends the plan error, naming it', async () => {
        const r = await sim(needs({ 'mining 5+': v => v.level('Mining') >= 5 }));
        expect(r.result.status).toBe('error');
        expect(r.result.reason).toStartWith('plan requires "mining 5+" threw: unknown skill "Mining"');
    });

    test('chop-burn requires combat 5, against the Giant spiders on its walk', async () => {
        const low = await sim(chopBurnPlan);
        expect(low.result).toMatchObject({ status: 'failed', reason: 'plan requires combat level 5+' });
        expect(low.runs).toEqual([]);
        // Combat 12, as the plan smoke test's bot: past the gate, a phase runs (here refused: no axe).
        const able = await sim(chopBurnPlan, { timeline: [BASE.player({ combatLevel: 12 }).build()] });
        expect(able.runs.length).toBeGreaterThan(0);
        expect(able.result.reason).not.toContain('requires');
    });
});

describe('requires builders', () => {
    test('combatAtLeast and levelAtLeast make one named entry each', () => {
        expect(Object.keys({ ...combatAtLeast(5), ...levelAtLeast('woodcutting', 10) })).toEqual([
            'combat level 5+',
            'Woodcutting 10+',
        ]);
    });

    test('a plan short of one fails naming it; one that meets both runs', async () => {
        const short = await sim(needs({ ...combatAtLeast(4) }));
        expect(short.result).toMatchObject({ status: 'failed', reason: 'plan requires combat level 4+' });
        const low = await sim(needs({ ...combatAtLeast(3), ...levelAtLeast('Woodcutting', 2) }));
        expect(low.result).toMatchObject({ status: 'failed', reason: 'plan requires Woodcutting 2+' });
        const met = await sim(
            needs({ ...combatAtLeast(3), ...levelAtLeast('woodcutting', 1) }, v => v.runs('train') > 0),
        );
        expect(met.result.status).toBe('done');
    });
});
