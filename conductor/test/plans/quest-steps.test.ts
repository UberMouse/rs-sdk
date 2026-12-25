// The quest-step layer (plans/lib/quest-steps.ts) against what it replaces: each step kind against the lib/phases.ts
// builder call (or hand-written phase) it compiles to, by name, parsed params, fail options and `when` outcomes over a
// set of views; and the stage condition shared by the steps of one stage. The last cases are ten phases of
// fremennik-trials written both ways.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { definePlan, type Phase, type PlanView, phase, planParams } from '../../lib/plan';
import { QUEST_TAB_REQUIRED } from '../../lib/quests';
import { canonical } from '../../lib/util';
import {
    at,
    bankAt,
    buy as buyPhase,
    combine,
    dialog,
    eat as eatPhase,
    F,
    flee as fleePhase,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    one,
    openLoc,
    search as searchPhase,
    stairs as stairsPhase,
    talkTo,
    talkUse,
    tile,
    walk,
    wear as wearPhase,
} from '../../plans/lib/phases';
import { progressFlags } from '../../plans/lib/quest-plan';
import {
    all,
    any,
    ask,
    bank,
    begun,
    buy,
    inBox,
    type Cond,
    cont,
    down,
    drop,
    eat,
    fight,
    finished,
    flee,
    floor,
    get,
    give,
    go,
    held,
    inv,
    item,
    ledger,
    lacks,
    lastDone,
    mix,
    nearLoc,
    not,
    op,
    open,
    questSteps,
    raw,
    rep,
    said,
    saidLine,
    saidPage,
    search,
    stage,
    toCond,
    unsaid,
    stairs,
    staged,
    tally,
    task,
    tick,
    total,
    up,
    use,
    useEach,
    wear,
    who,
    readJournal,
    talk,
    posX,
    posZ,
    did,
    ran,
} from '../../plans/lib/quest-steps';
import * as lib from '../../plans/lib/view';
import combat from '../../tasks/combat';
import combolock from '../../tasks/combolock';
import * as paper from '../view';
import { world } from '../world';
import { retryUnhurt } from '../../lib/on-fail';
import items from '../../tasks/items';
import interact from '../../tasks/interact';
import pickup from '../../tasks/pickup';

const ID = 'viking';

/** What a phase is to the runner and the oracle, minus its `when` (compared by outcome). */
const shape = (p: Phase) => ({
    params: canonical(planParams(definePlan({ name: 'qs-test', phases: [p] })).phases),
    name: p.name,
    task: p.task.name,
    keys: Object.keys(p).sort(),
    onFail: p.onFail,
    maxFails: p.maxFails,
    settle: p.settle,
    obtains: p.obtains,
    until: p.until,
    hasWhen: p.when !== undefined,
});

// ---- views ----

interface Spec {
    inv?: Record<string, number>;
    said?: string;
    level?: number;
    quest?: string;
    x?: number;
    dialog?: boolean;
}
const pat = (i: string | RegExp) =>
    typeof i === 'string' ? new RegExp(`^${i.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : i;
const runsOf = (n: number) => ({ ...mock({}), runs: () => n }) as unknown as PlanView;
function mock(s: Spec = {}): PlanView {
    const inventory = Object.entries(s.inv ?? {}).map(([name, count]) => ({ name, id: 1, count }));
    const st = {
        player: { worldX: s.x ?? 2660, worldZ: 3670, level: s.level ?? 0, combat: { inCombat: false } },
        dialog: { isOpen: s.dialog ?? false },
        inventory,
        equipment: [],
        recentDialogs: s.said ? [{ tick: 1, text: [s.said] }] : [],
        gameMessages: [],
        nearbyNpcs: [],
        nearbyLocs: [],
    } as unknown as BotWorldState;
    return {
        state: st,
        inv: (i: string | RegExp) => inventory.filter(x => pat(i).test(x.name)).reduce((n, x) => n + x.count, 0),
        quest: () => s.quest ?? 'started',
        questDone: () => s.quest === 'done',
        last: null,
    } as unknown as PlanView;
}
const markerText = 'You have completed the trial';
const VIEWS: PlanView[] = [
    mock(),
    mock({ inv: { Bones: 4 } }),
    mock({ inv: { Bones: 4 }, said: markerText }),
    mock({ inv: { Bones: 5 }, said: markerText }),
    mock({ inv: { Bones: 4, Knife: 1, 'Rune axe': 1 }, level: 1 }),
    mock({ inv: { Bones: 4, 'Big bones': 6, Knife: 1 }, level: 2, dialog: true }),
    mock({ inv: { Knife: 1 }, quest: 'none', x: 2700 }),
    mock({ inv: { Bones: 4, Knife: 1 }, quest: 'done', dialog: true }),
    mock({ inv: { 'Big bones': 4 }, level: 1, said: "That is the warrior's trial done" }),
    mock({ inv: { Bones: 5 }, said: 'I am honoured to speak out for you' }),
    mock({ inv: { Bones: 1, 'Enchanted lyre': 1, 'Golden wool': 1, 'Unstrung lyre': 1, 'Golden fleece': 1 } }),
    mock({ inv: { Bones: 2, 'Rune axe': 1, Knife: 1 }, x: 2738 }),
    mock({ inv: { Bones: 3, 'Keg of beer': 1 } }),
];

/** Same shape and same `when` outcome on every view. */
function same(got: Phase | Phase[], want: Phase | Phase[]) {
    const g = [got].flat();
    const w = [want].flat();
    expect(g.map(shape)).toEqual(w.map(shape));
    g.forEach((p, i) => {
        for (const v of VIEWS) expect(p.when?.(v)).toBe(w[i]?.when?.(v) as boolean);
    });
}
const build = (s: ReturnType<typeof stage>, c: Parameters<ReturnType<typeof stage>>[0] = { stage: [] }) => s(c);

// ---- the shared stage ----

const marker = /completed the trial/i;
const hasBones = (v: PlanView) => v.inv('Bones') === 4;
const heardIt = (v: PlanView) => lib.heardPage(v, marker);
const when: Cond = v => hasBones(v) && !heardIt(v);
const progress = () => 'x';
const bonesN = (v: PlanView) => v.inv('Bones');
const lead = (v: PlanView) => v.inv('Big bones');

describe('a stage condition is declared once and shared', () => {
    test('every step of the stage leads its when with it, then its own if', () => {
        let reads = 0;
        const gate: Cond = v => {
            reads++;
            return hasBones(v);
        };
        const ps = build(
            stage(
                gate,
                talk('a', who('Ned', [1, 2, 3])),
                cont('b', { if: 'Knife' }),
                up('c', [3, 4], { if: [held('Knife'), lacks('Rune axe')] }),
            ),
        );
        expect(ps.map(p => p.name)).toEqual(['a', 'b', 'c']);
        for (const v of VIEWS) {
            expect(ps[0]?.when?.(v)).toBe(hasBones(v));
            expect(ps[1]?.when?.(v)).toBe(hasBones(v) && lib.has(v, 'Knife'));
            expect(ps[2]?.when?.(v)).toBe(hasBones(v) && lib.has(v, 'Knife') && !lib.has(v, 'Rune axe'));
        }
        expect(reads).toBeGreaterThan(0);
    });
    test('stages nest, outermost first, and a step outside any stage has only its own if', () => {
        const ps = build(stage(floor(1), stage(held('Knife'), cont('in')), cont('out')));
        const bare = build(cont('bare'))[0];
        expect(bare?.when).toBeUndefined();
        for (const v of VIEWS) {
            expect(ps[0]?.when?.(v)).toBe(lib.lvl(v) === 1 && lib.has(v, 'Knife'));
            expect(ps[1]?.when?.(v)).toBe(lib.lvl(v) === 1);
        }
    });
    test('a ledger stage is the count', () => {
        const L = ledger('Bones');
        const [p] = build(L.at(4, cont('x')));
        for (const v of VIEWS) expect(p?.when?.(v)).toBe(v.inv('Bones') === 4);
        expect(L.is(5)(VIEWS[3] as PlanView)).toBe(true);
    });
    test('when goes right after the arguments, or the options do; an item name is held and !name is not held', () => {
        const spot = [1, 2] as const;
        const hand = ladderUp('u', at(1, 2), v => lib.has(v, 'Knife') && !lib.has(v, 'Rune axe'), {
            onFail: 'retry',
            maxFails: 4,
        });
        same(build(up('u', spot, ['Knife', '!Rune axe'], { retry: 4 })), hand);
        same(build(up('u', spot, { if: ['Knife', '!Rune axe'], retry: 4 })), hand);
        same(
            build(up('u', spot, held('Knife'), { retry: 4 })),
            ladderUp('u', at(1, 2), v => lib.has(v, 'Knife'), { onFail: 'retry', maxFails: 4 }),
        );
    });
    test('a plain name with regex characters is escaped; a leading ^ is a pattern', () => {
        same(
            build(use('u', 'Silver sickle(b)', 'Door|Gate', undefined, 'Silver sickle(b)')),
            interactUse('u', '^Silver sickle\\(b\\)$', '^Door\\|Gate$', undefined, v => lib.has(v, 'Silver sickle(b)')),
        );
        same(build(use('u', '^(Axe|Pick)$', 'Door')), interactUse('u', '^(Axe|Pick)$', '^Door$', undefined, undefined));
        const v = mock({ inv: { 'Silver sickle(b)': 1 } });
        expect(toCond('Silver sickle(b)')(v)).toBe(true);
    });
    test('a step with its options or its when given twice, or skip and retry, throws', () => {
        expect(() => build(up('u', [1, 2], { retry: 4 }, { skip: 2 }))).toThrow(/options once/);
        expect(() => build(up('u', [1, 2], 'Knife', { if: 'Rune axe' }))).toThrow(/twice/);
        expect(() => build(up('u', [1, 2], { skip: 2, retry: 3 }))).toThrow(
            /one of skip, retry, retryUnhurt, once and bare/,
        );
        expect(() => questSteps(ID, { name: 'qs', steps: [cont('a')], fails: { skip: 1, retry: 2 } })).toThrow(
            /one of skip, retry, retryUnhurt, once and bare/,
        );
        expect(() => questSteps(ID, { name: 'qs', steps: [cont('a')], flags: {}, progress: () => 'x' })).toThrow(
            /not both/,
        );
    });
    test('retry tries the phase again at once', () => {
        expect(build(up('u', [1, 2], { retry: 3 }))[0]).toMatchObject({ onFail: 'retry', maxFails: 3 });
    });
    test("once ends the plan at the first failure, whatever the plan's fails say", () => {
        const p = build(up('u', [1, 2], { once: true }), { stage: [], fails: { onFail: 'retry', maxFails: 3 } })[0]!;
        expect(p.onFail).toBe('fail');
        expect(p.maxFails).toBeUndefined();
    });
    test('retryUnhurt is no second try for a fight that ended low on Hitpoints', () => {
        const { onFail, maxFails } = build(up('u', [1, 2], { retryUnhurt: 4 }))[0]!;
        expect(maxFails).toBe(4);
        expect(onFail).toBe(retryUnhurt);
    });
    test('tol 0 and wait 0 are kept', () => {
        expect(build(go('g', [1, 2], { tol: 0 }))[0]?.params).toEqual({ to: { x: 1, z: 2 }, tolerance: 0 });
        expect(build(get('k', [1, 2, 3], ['Bones'], { wait: 0 }))[0]?.params).toMatchObject({ maxWaitTicks: 0 });
    });
    test('counts compare and sum', () => {
        const v = mock({ inv: { Bones: 3, 'Big bones': 2 } });
        expect(total(inv('Bones'), inv('Big bones')).is(5)(v)).toBe(true);
        expect(inv('Bones').ge(4)(v)).toBe(false);
        expect(inv('Bones').some(v) && inv('Lyre').none(v)).toBe(true);
        expect(not(all(held('Bones'), held('Lyre')))(v)).toBe(true);
    });
});

// a view with a dialog page, a game message, a position, a last phase and nearby locs
const viewOf = (o: { x?: number; z?: number; page?: string[]; msg?: string; last?: [string, string]; loc?: string }) =>
    ({
        state: {
            player: { worldX: o.x ?? 0, worldZ: o.z ?? 0, level: 0 },
            recentDialogs: o.page ? [{ tick: 1, text: o.page }] : [],
            gameMessages: o.msg ? [{ tick: 1, text: o.msg }] : [],
            nearbyLocs: o.loc ? [{ name: o.loc }] : [],
        },
        questDone: (id: string) => id === 'viking',
        last: o.last ? { phase: o.last[0], status: o.last[1] } : null,
    }) as unknown as PlanView;

describe('conditions added for the plan migrations', () => {
    test('x and z are the player tile and compare strictly as well', () => {
        const v = viewOf({ x: 2557, z: 6000 });
        expect([posX.ge(2557)(v), posX.gt(2557)(v), posX.lt(2557)(v), posX.is(2557)(v)]).toEqual([
            true,
            false,
            false,
            true,
        ]);
        expect([posZ.lt(6000)(v), posZ.le(6000)(v), posZ.gt(5999)(v)]).toEqual([false, true, true]);
    });
    test('saidLine and saidPage read dialogs only; said also reads game messages', () => {
        const page = viewOf({ page: ['You have', 'completed it'] });
        expect([
            saidPage(/have completed it/)(page),
            saidLine(/have completed/)(page),
            saidLine(/have completed it/)(page),
        ]).toEqual([true, false, false]);
        const msg = viewOf({ msg: 'You have completed it' });
        expect([said(/completed/)(msg), saidPage(/completed/)(msg), saidLine(/completed/)(msg)]).toEqual([
            true,
            false,
            false,
        ]);
    });
    test('finished, lastDone, nearLoc', () => {
        expect([finished('viking')(viewOf({})), finished('other')(viewOf({}))]).toEqual([true, false]);
        expect([
            lastDone('a')(viewOf({ last: ['a', 'done'] })),
            lastDone('a')(viewOf({ last: ['a', 'failed'] })),
        ]).toEqual([true, false]);
        expect(lastDone('a')(viewOf({}))).toBe(false);
        expect([nearLoc(/^Door$/)(viewOf({ loc: 'Door' })), nearLoc(/^Door$/)(viewOf({}))]).toEqual([true, false]);
    });
    test('give without a spot, with choices; tally counts any view function', () => {
        const [p] = build(give('g', 'Ghast', 'Druid pouch', undefined, 'Druid pouch', { ch: ['Hi'] }));
        expect(p?.params).toEqual({ target: 'npc', name: '^Ghast$', use: { item: '^Druid pouch$' }, choices: ['Hi'] });
        expect(Object.keys(p?.params as object)).not.toContain('at');
        const t = tally(v => v.inv('Bones') * 2);
        expect([t.is(8)(mock({ inv: { Bones: 4 } })), t.gt(8)(mock({ inv: { Bones: 4 } })), t.some(mock())]).toEqual([
            true,
            false,
            false,
        ]);
    });
    test('fails.skip true is continue with no limit; bare drops the plan default; bare with skip or retry throws', () => {
        const p = questSteps(ID, {
            name: 'qs',
            fails: { skip: true },
            steps: [go('a', [1, 2]), go('b', [1, 2], { retry: 3 })],
        });
        same(p.phases[0] as Phase, walk('a', { x: 1, z: 2 }, undefined, { onFail: 'continue' }));
        same(p.phases[1] as Phase, walk('b', { x: 1, z: 2 }, undefined, { onFail: 'retry', maxFails: 3 }));
        const q = build(go('g', [1, 2], { bare: true }), { stage: [], fails: { onFail: 'retry', maxFails: 4 } });
        same(q, walk('g', { x: 1, z: 2 }, undefined));
        expect(Object.keys(q[0] as Phase)).not.toContain('maxFails');
        expect(() => build(go('g', [1, 2], { bare: true, retry: 2 }))).toThrow();
        expect(() => ledger('Bones').at(1, tick('t', { bare: true }))({ stage: [] })).toThrow(/bare/);
    });
});

// ---- each kind against its builder ----

describe('each step kind compiles to its builder call', () => {
    const who1 = { npc: '^Brundt the Chieftain$', at: at(2659, 3669, 3) };
    test('talk with choices and skip', () => {
        same(
            build(talk('t', who('Brundt the Chieftain', [2659, 3669, 3]), { if: when, ch: ['^Yes$'], skip: 6 })),
            talkTo('t', who1, when, F(6), { choices: ['^Yes$'] }),
        );
    });
    test('talk with max, extra params and no condition', () => {
        same(
            build(talk('t', who1, { retry: 4, p: { travels: true } })),
            talkTo('t', who1, undefined, { onFail: 'retry', maxFails: 4 }, { travels: true }),
        );
    });
    test('who anchors a plain name and keeps extras', () => {
        expect(who('Thora the Barkeep', [2662, 3673, 3], { option: '^talk[ -]?to$' })).toEqual({
            npc: '^Thora the Barkeep$',
            at: { x: 2662, z: 3673, tolerance: 3 },
            option: '^talk[ -]?to$',
        } as object);
    });
    test('cont', () => {
        same(build(cont('d', { if: lib.dialogOpen, skip: 8 })), dialog('d', lib.dialogOpen, F(8)));
        same(build(cont('d', { ch: ['ok'] })), dialog('d', undefined, undefined, { choices: ['ok'] }));
    });
    test('ask in a ledger stage: the tick, then the talk', () => {
        const L = ledger('Bones');
        const cs = who('Sigli', [2660, 3653, 3]);
        const handTick = phase(
            items,
            { drop: [{ item: '^Bones$', count: 1 }] },
            {
                name: 'tick-s',
                when: (v: PlanView) => v.inv('Bones') === 6 && lib.heardPage(v, marker),
                onFail: 'retry',
                maxFails: 4,
            },
        );
        const handTalk = talkTo(
            's',
            { npc: '^Sigli$', at: at(2660, 3653, 3) },
            v => v.inv('Bones') === 6 && !lib.heardPage(v, marker),
            F(6),
            { choices: ['Draugen'] },
        );
        same(build(L.at(6, ask('s', cs, marker, { ch: ['Draugen'], skip: 6 }))), [handTick, handTalk]);
    });
    test('ask or tick outside a ledger stage throws', () => {
        expect(() => build(ask('s', who('A', [1, 1]), marker))).toThrow(/ledger/);
        expect(() => build(tick('t'))).toThrow(/ledger/);
    });
    test('tick keeps the ledger drop options unless it sets its own', () => {
        const L = ledger('Big bones', { onFail: 'retry', maxFails: 3 });
        same(
            build(L.at(2, tick('t', { if: said(marker) }))),
            phase(
                items,
                { drop: [{ item: '^Big bones$', count: 1 }] },
                {
                    name: 't',
                    when: v => v.inv('Big bones') === 2 && lib.heardPage(v, marker),
                    onFail: 'retry',
                    maxFails: 3,
                },
            ),
        );
        same(
            build(L.at(2, tick('t', { retry: 9 })), { stage: [], fails: F(2) }),
            phase(
                items,
                { drop: [{ item: '^Big bones$', count: 1 }] },
                { name: 't', when: v => v.inv('Big bones') === 2, onFail: 'retry', maxFails: 9 },
            ),
        );
    });
    test('use on a loc, with a tile', () => {
        same(
            build(
                use('u', 'Frozen key', 'Cooking range', [2630, 3663, 1, 2], {
                    if: 'Frozen key',
                    on: [2629, 3663, 2],
                    retry: 4,
                }),
            ),
            interactUse(
                'u',
                '^Frozen key$',
                '^Cooking range$',
                at(2630, 3663, 1, 2),
                v => lib.has(v, 'Frozen key'),
                { onFail: 'retry', maxFails: 4 },
                { tile: tile(2629, 3663, 2) },
            ),
        );
        same(
            build(use('u', '^Raw shark$', '^Altar$')),
            interactUse('u', '^Raw shark$', '^Altar$', undefined, undefined),
        );
    });
    test('mix: use A on B', () => {
        same(
            build(
                mix('m', 'Golden wool', 'Unstrung lyre', 'Lyre', {
                    if: all(held('Golden wool'), held('Unstrung lyre')),
                    retry: 4,
                }),
            ),
            combine(
                'm',
                { use: '^Golden wool$', on: '^Unstrung lyre$', product: '^Lyre$' },
                v => lib.has(v, 'Golden wool') && lib.has(v, 'Unstrung lyre'),
                { onFail: 'retry', maxFails: 4 },
            ),
        );
        same(
            build(mix('m', 'Low alcohol keg', 'Keg of beer', undefined, { at: [2660, 3677] })),
            combine('m', { use: '^Low alcohol keg$', on: '^Keg of beer$' }, undefined, undefined, {
                at: at(2660, 3677),
            }),
        );
    });
    test('op, up, down, open, search, stairs', () => {
        same(
            build(op('o', 'Pipe', 'Put-inside', [2662, 3674], { retry: 3 })),
            locOp('o', '^Pipe$', '^Put-inside$', at(2662, 3674), undefined, { onFail: 'retry', maxFails: 3 }),
        );
        same(
            build(op('o', 'Portal', 'Use', [2666, 10030, 2], { on: [2666, 10029] })),
            locOp('o', '^Portal$', '^Use$', at(2666, 10030, 2), undefined, undefined, { tile: tile(2666, 10029) }),
        );
        same(
            build(up('u', [2631, 3664], { on: [2631, 3663], retry: 4 })),
            ladderUp('u', at(2631, 3664), undefined, { onFail: 'retry', maxFails: 4 }, { tile: tile(2631, 3663) }),
        );
        same(
            build(down('d', [2667, 3694], { if: floor(0), skip: 6 })),
            ladderDown('d', at(2667, 3694), v => lib.lvl(v) === 0, F(6)),
        );
        same(
            build(open('o', 'Door', [2668, 3683], { on: [2667, 3683], skip: 6 })),
            openLoc('o', '^Door$', at(2668, 3683), undefined, F(6), tile(2667, 3683)),
        );
        same(
            build(search('s', 'Cupboard', [2630, 3661, 1, 2], { on: [2629, 3660, 2], expect: 'a bucket' })),
            searchPhase('s', '^Cupboard$', tile(2629, 3660, 2), at(2630, 3661, 1, 2), 'a bucket', undefined),
        );
        same(
            build(stairs('s', 'Staircase', 'Climb-up', [1, 2])),
            stairsPhase('s', '^Staircase$', '^Climb-up$', at(1, 2), undefined),
        );
    });
    test('op, use and up take choices, expect and a tile together', () => {
        same(
            build(
                op('o', 'Mine Cart', 'Search', [3286, 3023, 2], {
                    on: [3287, 3023],
                    ch: ["Yes, I'll get on"],
                    expect: 'OUT OF HERE',
                    skip: 3,
                }),
            ),
            locOp('o', '^Mine Cart$', '^Search$', at(3286, 3023, 2), undefined, F(3), {
                tile: tile(3287, 3023),
                choices: ["Yes, I'll get on"],
                expect: 'OUT OF HERE',
            }),
        );
        same(
            build(use('u', 'Ana in a barrel', 'Winch bucket', [3292, 9421, 2], { ch: ['Yes please'] })),
            interactUse('u', '^Ana in a barrel$', '^Winch bucket$', at(3292, 9421, 2), undefined, undefined, {
                choices: ['Yes please'],
            }),
        );
    });
    test('skip: true continues with no failure limit; a RegExp who is not anchored', () => {
        same(build(cont('d', { skip: true })), dialog('d', undefined, { onFail: 'continue' }));
        expect(who(/Student/, [3363, 3397, 1, 0])).toEqual({
            npc: 'Student',
            at: { x: 3363, z: 3397, level: 0, tolerance: 1 },
        } as object);
    });
    test("unreachable rides with the loc options; useEach is talk's use on a loc", () => {
        same(
            build(op('o', 'Lever', 'Pull', undefined, { on: [2671, 9804], unreachable: true, skip: 25 })),
            locOp('o', '^Lever$', '^Pull$', undefined, undefined, F(25), { tile: tile(2671, 9804), unreachable: true }),
        );
        same(
            build(useEach('w', ['Knife', 'Knife'], 'Web', undefined, { on: [2654, 9766], skip: 25 })),
            talkUse('w', ['^Knife$', '^Knife$'], '^Web$', tile(2654, 9766), undefined, undefined, F(25)),
        );
        same(
            build(useEach('b', ['Lever'], 'Lever bracket', [2672, 9805], 'Lever')),
            talkUse('b', ['^Lever$'], '^Lever bracket$', undefined, at(2672, 9805), v => lib.has(v, 'Lever')),
        );
        same(
            build(useEach('p', [{ id: 2954 }, 'Bucket'], 'Coffin', [3414, 3487, 1, 2], { skip: true })),
            talkUse('p', [{ id: 2954 }, '^Bucket$'], '^Coffin$', undefined, at(3414, 3487, 1, 2), undefined, {
                onFail: 'continue',
            }),
        );
    });
    test('a RegExp name is its source, not anchored', () => {
        same(
            build(use('u', 'Bronze bar', /experimental anvil/, [3171, 3047])),
            interactUse('u', '^Bronze bar$', 'experimental anvil', at(3171, 3047), undefined),
        );
        same(
            build(mix('m', 'Feather', 'Prototype dart tip', /Prototype dart/, { skip: 12 })),
            combine('m', { use: '^Feather$', on: '^Prototype dart tip$', product: 'Prototype dart' }, undefined, F(12)),
        );
        same(
            build(op('o', 'Gangplank', /Cross/, undefined, { on: [2834, 3333, 1] })),
            locOp('o', '^Gangplank$', 'Cross', undefined, undefined, undefined, { tile: tile(2834, 3333, 1) }),
        );
    });
    test('give: an item on an NPC', () => {
        same(
            build(give('g', 'Council workman', 'Beer', [2655, 3592, 3], ['Beer', 'Low alcohol keg'])),
            phase(
                interact,
                { target: 'npc', name: '^Council workman$', use: { item: '^Beer$' }, at: at(2655, 3592, 3) },
                { name: 'g', when: v => lib.has(v, 'Beer') && lib.has(v, 'Low alcohol keg') },
            ),
        );
    });
    test('all, any and not take item names as well as conditions', () => {
        const c = any('Knife', all('Rune axe', not('Bones')));
        const [a, b, d] = [
            mock({ inv: { Knife: 1 } }),
            mock({ inv: { 'Rune axe': 1 } }),
            mock({ inv: { 'Rune axe': 1, Bones: 1 } }),
        ];
        expect([c(a), c(b), c(d)]).toEqual([true, true, false]);
    });
    test('did counts the runs that ended done, ran the failed ones too', () => {
        const v = { ...mock({}), runs: () => 3, timesDone: () => 1 } as unknown as PlanView;
        expect([ran('x').ge(3)(v), did('x').is(1)(v), did('x').ge(2)(v)]).toEqual([true, true, false]);
    });
    test('ran counts the finished runs of a phase', () => {
        expect([ran('x').none(runsOf(0)), ran('x').some(runsOf(2)), ran('x').lt(8)(runsOf(7))]).toEqual([
            true,
            true,
            true,
        ]);
    });
    test('item, eat, wear', () => {
        same(
            build(item('p', 'Enchanted lyre', 'Play', { at: [2658, 3683], expect: 'completed it', retry: 4 })),
            itemOp(
                'p',
                '^Enchanted lyre$',
                '^Play$',
                undefined,
                { onFail: 'retry', maxFails: 4 },
                { expect: 'completed it', at: at(2658, 3683) },
            ),
        );
        same(build(item('p', 'Lyre', 'Play')), itemOp('p', '^Lyre$', '^Play$', undefined));
        same(
            build(item('r', 'Scroll', 'Read', { ch: ['Yes please'], skip: 3 })),
            itemOp('r', '^Scroll$', '^Read$', undefined, F(3), { choices: ['Yes please'] }),
        );
    });
    test('use and mix take an obj id', () => {
        same(
            build(use('u', { id: 789 }, 'Pillar', [2486, 3466, 4, 2], { on: [2485, 3467, 2], retry: 3 })),
            interactUse(
                'u',
                { id: 789 },
                '^Pillar$',
                at(2486, 3466, 4, 2),
                undefined,
                { onFail: 'retry', maxFails: 3 },
                { tile: tile(2485, 3467, 2) },
            ),
        );
        same(
            build(mix('m', { name: 'Map part', id: 1535 }, { name: 'Map part', id: 1536 }, 'Crandor map')),
            combine(
                'm',
                {
                    use: { name: '^Map part$', id: 1535 },
                    on: { name: '^Map part$', id: 1536 },
                    product: '^Crandor map$',
                },
                undefined,
            ),
        );
        same(
            build(eat('e', '^(Swordfish|Tuna)$', { if: floor(0), skip: 3 })),
            eatPhase('e', '^(Swordfish|Tuna)$', v => lib.lvl(v) === 0, F(3)),
        );
        same(
            build(wear('w', ['Rune scimitar'], { retry: 3 })),
            wearPhase('w', ['Rune scimitar'], undefined, { onFail: 'retry', maxFails: 3 }),
        );
    });
    test('drop', () => {
        same(
            build(drop('d', ['Rune axe', 'Knife'], { retry: 3 })),
            phase(
                items,
                { drop: [{ item: '^Rune axe$' }, { item: '^Knife$' }] },
                { name: 'd', onFail: 'retry', maxFails: 3 },
            ),
        );
        same(
            build(drop('d', [{ item: 'Bones', count: 2 }])),
            phase(items, { drop: [{ item: '^Bones$', count: 2 }] }, { name: 'd' }),
        );
    });
    test('go and flee', () => {
        same(
            build(go('g', { x: 2660, z: 3640 }, { tol: 3, skip: 6, if: floor(0) })),
            walk('g', { x: 2660, z: 3640 }, v => lib.lvl(v) === 0, F(6), { tolerance: 3 }),
        );
        same(build(go('g', [2660, 3640])), walk('g', { x: 2660, z: 3640 }, undefined));
        same(
            build(flee('f', [2660, 3640], { tol: 2 })),
            fleePhase('f', { x: 2660, z: 3640 }, undefined, undefined, { tolerance: 2 }),
        );
        same(
            build(flee('f', [2850, 3050], { tol: 3, p: { minFood: 0 } })),
            fleePhase('f', { x: 2850, z: 3050 }, undefined, undefined, { tolerance: 3, minFood: 0 }),
        );
    });
    test('fight', () => {
        same(
            build(
                fight('f', 'Wolf', [2640, 3630, 60], {
                    p: { food: ['Lobster'], eatBelow: 0.5, maxLevelGap: 20 },
                    skip: 10,
                    if: floor(0),
                }),
            ),
            phase(
                combat,
                {
                    target: 'Wolf',
                    area: { x: 2640, z: 3630, radius: 60 },
                    food: ['Lobster'],
                    eatBelow: 0.5,
                    maxLevelGap: 20,
                },
                { name: 'f', when: v => lib.lvl(v) === 0, onFail: 'continue', maxFails: 10 },
            ),
        );
        same(
            build(fight('f', 'Koschei the deathless', [2671, 10098, 25, 2])),
            phase(
                combat,
                { target: 'Koschei the deathless', area: { x: 2671, z: 10098, radius: 25, level: 2 } },
                { name: 'f' },
            ),
        );
    });
    test('get', () => {
        same(
            build(get('k', [2660, 3676, 3], ['Keg of beer'], { retry: 4, wait: 600 })),
            phase(
                pickup,
                {
                    area: { x: 2660, z: 3676, radius: 3 },
                    items: [{ item: 'Keg of beer', tiles: [{ x: 2660, z: 3676 }] }],
                    maxWaitTicks: 600,
                },
                { name: 'k', onFail: 'retry', maxFails: 4 },
            ),
        );
        same(
            build(get('k', [1, 2, 3], [{ item: 'Bones', count: 2 }])),
            phase(pickup, { area: { x: 1, z: 2, radius: 3 }, items: [{ item: 'Bones', count: 2 }] }, { name: 'k' }),
        );
    });
    test('buy and bank', () => {
        same(
            build(buy('b', 'Poison Salesman', { x: 2695, z: 3495 }, [{ item: 'Keg', count: 1 }], { retry: 4 })),
            buyPhase('b', 'Poison Salesman', { x: 2695, z: 3495 }, [{ item: 'Keg', count: 1 }], undefined, {
                onFail: 'retry',
                maxFails: 4,
            }),
        );
        const spec = { keep: [], take: [{ item: 'Bones', count: 3 }, ...one('Knife')] };
        same(
            build(bank('b', { x: 2727, z: 3493, radius: 4 }, spec, { if: floor(0), retry: 3 })),
            bankAt('b', { x: 2727, z: 3493, radius: 4 }, spec, v => lib.lvl(v) === 0, { onFail: 'retry', maxFails: 3 }),
        );
    });
    test('task and raw are the escape hatches', () => {
        same(
            build(task('r', combolock, {}, { retry: 4, if: floor(0) })),
            phase(combolock, {}, { name: 'r', when: v => lib.lvl(v) === 0, onFail: 'retry', maxFails: 4 }),
        );
        const hand = phase(combolock, {}, { name: 'h', when: v => lib.lvl(v) === 2 });
        expect(build(raw(hand))).toEqual([hand]);
        const staged1 = build(
            stage(
                floor(1),
                raw(c =>
                    phase(
                        combolock,
                        {},
                        { name: 'h2', ...(staged(c, held('Knife')) ? { when: staged(c, held('Knife')) } : {}) },
                    ),
                ),
            ),
        );
        for (const v of VIEWS) expect(staged1[0]?.when?.(v)).toBe(lib.lvl(v) === 1 && lib.has(v, 'Knife'));
    });
    test('rep names the repeats -b, -c, and the plan default fails reach a step with none', () => {
        const ps = build(rep('k', 3, n => down(n, [1, 2], { skip: 6 })));
        expect(ps.map(p => p.name)).toEqual(['k', 'k-b', 'k-c']);
        same(
            build(go('g', [1, 2]), { stage: [], fails: { onFail: 'retry', maxFails: 4 } }),
            walk('g', { x: 1, z: 2 }, undefined, { onFail: 'retry', maxFails: 4 }),
        );
        same(
            build(go('g', [1, 2], { skip: 2 }), { stage: [], fails: { onFail: 'retry', maxFails: 4 } }),
            walk('g', { x: 1, z: 2 }, undefined, F(2)),
        );
    });
});

// ---- the plan ----

describe('questSteps', () => {
    const steps = [talk('a', who('Ned', [1, 2, 3])), cont('b')];
    test('is questPlan over the compiled phases', () => {
        const p = questSteps(ID, { name: 'qs', steps });
        expect(p.phases.map(x => x.name)).toEqual(['a', 'b']);
        expect(p.requires).toMatchObject(QUEST_TAB_REQUIRED);
        expect(p.until?.(mock({ quest: 'done' }))).toBe(true);
        expect(p.until?.(mock())).toBe(false);
    });
    test('dialog opens the plan; fails reach the steps', () => {
        const p = questSteps(ID, { name: 'qs', steps, dialog: true, fails: { skip: 6 } });
        same(p.phases[0] as Phase, dialog('dialog', lib.dialogOpen, { onFail: 'continue' }));
        expect(p.phases[1]).toMatchObject({ name: 'a', onFail: 'continue', maxFails: 6 });
    });
    test('begun again with a box or a window open: it is shut before the journal read, and one a step left open is not touched', () => {
        const p = questSteps(ID, {
            name: 'qs',
            steps: [readJournal(ID, 'begin'), talk('begin', { npc: 'x' }), talk('later', { npc: 'y' })],
        });
        const under = world().quests({ [ID]: 'started' });
        const box = under.dialog({ text: 'go on' });
        expect(paper.next(p, paper.viewOf(p, box))).toBe('dialog-left-open');
        expect(paper.next(p, paper.viewOf(p, under, { ran: ['dialog-left-open'], last: 'dialog-left-open' }))).toBe(
            'journal-read',
        );
        expect(paper.next(p, paper.viewOf(p, under))).toBe('journal-read');
        expect(paper.open(p, paper.viewOf(p, box, { ran: ['begin'], last: 'begin' }))).not.toContain(
            'dialog-left-open',
        );
        expect(paper.open(p, paper.viewOf(p, box, { ran: ['later'], last: 'later' }))).not.toContain(
            'dialog-left-open',
        );
        // a bank left open holds the read back as well
        const window = { ...under.build(), modalOpen: true };
        expect(paper.next(p, paper.viewOf(p, window))).toBe('window-left-open');
        // also of a plan whose opening step answers the boxes
        const q = questSteps(ID, {
            name: 'qs',
            dialog: true,
            steps: [readJournal(ID, 'begin'), talk('begin', { npc: 'x' })],
        });
        expect(q.phases.map(x => x.name)).toEqual(['dialog', 'window-left-open', 'journal-read', 'begin']);
        expect(paper.next(q, paper.viewOf(q, window))).toBe('window-left-open');
        // nothing to read of a quest not begun: the box is its first talk's
        expect(paper.open(p, paper.viewOf(p, world().quests({}).dialog({ text: 'go on' })))).not.toContain(
            'dialog-left-open',
        );
    });
    test('flags give the progress signature of progressFlags; an item name is held', () => {
        const p = questSteps(ID, { name: 'qs', steps, flags: { maze: said(marker), knife: 'Knife' } });
        for (const v of VIEWS)
            expect(p.progress?.(v)).toBe(
                progressFlags(v, ID, [
                    ['maze', w => lib.heardPage(w, marker)],
                    ['knife', w => lib.has(w, 'Knife')],
                ]),
            );
    });
    test('a progress function passes through', () => {
        expect(questSteps(ID, { name: 'qs', steps, progress }).progress).toBe(progress);
    });
});

// ---- ten phases of fremennik-trials, both ways ----

describe('fremennik-trials excerpt', () => {
    const heard = lib.heardPage;
    const brundt = { npc: '^Brundt the Chieftain$', at: at(2659, 3669, 3) };
    const sigli = { npc: '^Sigli the Huntsman$', at: at(2660, 3653, 3) };
    const hand: Phase[] = [
        talkTo('brundt-finish', brundt, v => bonesN(v) === 4 && lib.begun(v, ID), { onFail: 'retry', maxFails: 6 }),
        phase(
            items,
            { drop: [{ item: '^Bones$', count: 1 }] },
            {
                name: 'tick-sigli-finish',
                when: v => bonesN(v) === 5 && heard(v, /honoured to speak out for you/i),
                onFail: 'retry',
                maxFails: 4,
            },
        ),
        talkTo('sigli-finish', sigli, v => bonesN(v) === 5 && !heard(v, /honoured to speak out for you/i), {
            onFail: 'retry',
            maxFails: 4,
        }),
        ladderDown(
            'koschei-down',
            at(2667, 3694, 1, 1),
            v => lead(v) === 4 && lib.lvl(v) === 1 && heard(v, /warrior'?s trial/i),
            F(6),
        ),
        ladderDown(
            'koschei-down-b',
            at(2667, 3694, 1, 1),
            v => lead(v) === 4 && lib.lvl(v) === 1 && heard(v, /warrior'?s trial/i),
            F(6),
        ),
        openLoc(
            'olaf-door',
            '^Door$',
            at(2668, 3683),
            v => lib.has(v, 'Enchanted lyre') && !lib.box(v, 2655, 2666, 3680, 3686, 0),
            F(6),
            tile(2667, 3683),
        ),
        combine(
            'olaf-string',
            { use: '^Golden wool$', on: '^Unstrung lyre$', product: '^Lyre$' },
            v => lib.has(v, 'Golden wool') && lib.has(v, 'Unstrung lyre'),
            { onFail: 'retry', maxFails: 4 },
        ),
        interactUse(
            'olaf-spin',
            '^Golden fleece$',
            '^Spinning wheel$',
            at(2712, 3471, 1, 1),
            v => lib.has(v, 'Golden fleece'),
            { onFail: 'retry', maxFails: 4 },
        ),
        locOp(
            'olaf-branch',
            '^Swaying tree$',
            '^Cut-branch$',
            at(2738, 3638, 3),
            v => bonesN(v) === 2 && !lib.has(v, 'Branch') && lib.has(v, 'Rune axe'),
            { onFail: 'retry', maxFails: 4 },
        ),
        talkTo(
            'manni-drink',
            { npc: '^Manni the Reveller$', at: at(2660, 3673, 3) },
            v => bonesN(v) === 3 && lib.has(v, 'Keg of beer') && !heard(v, /completed the Revellers' trial/i),
            F(4),
            { choices: ['^Yes$'] },
        ),
    ];
    const brundtW = who('Brundt the Chieftain', [2659, 3669, 3]);
    const sigliW = who('Sigli the Huntsman', [2660, 3653, 3]);
    const B = ledger('Bones');
    const L = ledger('Big bones');
    const koschei = /warrior'?s trial/i;
    const table = [
        B.when(4, begun(ID), talk('brundt-finish', brundtW, { retry: 6 })),
        B.at(
            5,
            tick('tick-sigli-finish', said(/honoured to speak out for you/i)),
            talk('sigli-finish', sigliW, unsaid(/honoured to speak out for you/i)),
        ),
        L.when(
            4,
            [floor(1), said(koschei)],
            rep('koschei-down', 2, n => down(n, [2667, 3694, 1, 1], { skip: 6 })),
        ),
        open('olaf-door', 'Door', [2668, 3683], ['Enchanted lyre', not(inBox(2655, 2666, 3680, 3686, 0))], {
            on: [2667, 3683],
            skip: 6,
        }),
        mix('olaf-string', 'Golden wool', 'Unstrung lyre', 'Lyre', ['Golden wool', 'Unstrung lyre']),
        use('olaf-spin', 'Golden fleece', 'Spinning wheel', [2712, 3471, 1, 1], 'Golden fleece'),
        B.at(2, op('olaf-branch', 'Swaying tree', 'Cut-branch', [2738, 3638, 3], ['!Branch', 'Rune axe'])),
        B.at(
            3,
            talk(
                'manni-drink',
                who('Manni the Reveller', [2660, 3673, 3]),
                ['Keg of beer', unsaid(/completed the Revellers' trial/i)],
                { ch: ['^Yes$'], skip: 4 },
            ),
        ),
    ];
    test('the table compiles to the hand-written phases', () => {
        const got = table.flatMap(s => s({ stage: [], fails: { onFail: 'retry', maxFails: 4 } }));
        same(got, hand);
        // Each phase is live in at least one view, so the equality above is not two constant falses.
        got.forEach(p => expect(VIEWS.some(v => p.when?.(v))).toBe(true));
    });
});

const rail = async (name: string) => {
    const { default: plague } = await import('../../plans/plague-city');
    const p = plague.phases.find(ph => ph.name === name)!;
    return { onFail: p.onFail, maxFails: p.maxFails };
};

const tabAt = (quest: string, journalAge?: number) =>
    ({
        quest: () => quest,
        started: () => quest === 'started',
        questDone: () => quest === 'done',
        journalAge: () => journalAge,
    }) as unknown as PlanView;
describe('what a quest plan lacks', () => {
    const plan = questSteps(ID, { name: 'qs', steps: [cont('a')], lacks: () => ['Candle (a shop)'] });
    test('is not asked of a quest begun before its journal was read', () => {
        expect(plan.lacks!(tabAt('started'))).toEqual([]);
        expect(plan.lacks!(tabAt('started', 0))).toEqual(['Candle (a shop)']);
        expect(plan.lacks!(tabAt('none'))).toEqual(['Candle (a shop)']);
    });
    test('is no part of a plan that says none', () => {
        expect(questSteps(ID, { name: 'qs', steps: [cont('a')] })).not.toHaveProperty('lacks');
    });
});

describe('plague-city rails', () => {
    test('a climb refused because the manhole closed hands back to the opening step', async () => {
        expect(await rail('manhole-down')).toEqual({ onFail: 'continue', maxFails: 4 });
    });
    test('the last talk walks into the house, where Edmond may have shut himself in', async () => {
        const { default: plague } = await import('../../plans/plague-city');
        const finish = plague.phases.find(ph => ph.name === 'finish')!;
        expect(finish.params).toMatchObject({ at: { x: 2572, z: 3333, tolerance: 1 } });
    });
    test('the Clerk is talked to only with Bravek within 7 tiles, else waited for', async () => {
        const { default: plague, bravekNear } = await import('../../plans/plague-city');
        const bravekAt = (x: number) =>
            ({
                state: { player: { worldX: 2529, worldZ: 3315 }, nearbyNpcs: [{ name: 'Bravek', x, z: 3314 }] },
            }) as unknown as Parameters<typeof bravekNear>[0];
        expect(bravekNear(bravekAt(2536))).toBe(true);
        expect(bravekNear(bravekAt(2537))).toBe(false);
        const wait = plague.phases.find(ph => ph.name === 'wait-bravek')!;
        expect(wait.until!(bravekAt(2536))).toBe(true);
        expect(plague.phases.map(ph => ph.name).filter(n => n.startsWith('clerk'))).toEqual(['clerk']);
    });
    test("a failed click through Alrena's dialog is talked again", async () => {
        expect(await rail('alrena')).toEqual({ onFail: 'retry', maxFails: 3 });
    });
});
