// What a plan's predicates read (lib/plan/view.ts), the quest journals as last seen with it.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../../sdk/types';
import type { Effect } from '../../../core/drivers/timeline';
import { send, wait } from '../../../core/op';
import { phase, type PlanView } from '../../../lib/plan';
import { recordReads } from '../../../lib/plan/view';
import { journalOf } from '../../../lib/journal-memory';
import { journalTitle, QUESTS } from '../../../lib/quests';
import { defineTask } from '../../../lib/task';
import { act } from '../../core/fixtures';
import { withJournal } from '../../journal';
import type { PlanSimulation } from '../../simulate';
import {
    BASE,
    plant,
    train,
    watch,
    scripted,
    failing,
    glance,
    plan,
    sim,
    selected,
    stoppedAt,
    settledAt,
    busy,
    LX,
    LZ,
} from './tasks';

/** What `f` reads off the view at the plan's first selection; the plan then ends, no phase applying. */
async function look<T>(state: BotWorldState, f: (v: PlanView) => T): Promise<T> {
    const seen: T[] = [];
    await sim(plan([phase(train, {}, { when: v => (seen.push(f(v)), false) })]), { timeline: [state] });
    if (seen.length !== 1) throw new Error(`look: ${seen.length} selections`);
    return seen[0]!;
}

/** The message `f` throws, or null. */
const thrown = (f: () => unknown): string | null => {
    try {
        f();
        return null;
    } catch (e) {
        return (e as Error).message;
    }
};

const NO_PLAYER: BotWorldState = { ...BASE.build(), player: null };

const whereAndLevel = (v: PlanView) => [v.x, v.z, v.floor, v.combatLevel];

const questsStarted = (v: PlanView) => [v.questStarted('imp'), v.questStarted('cook'), v.questStarted('doric')];

describe('the view', () => {
    test("v.last carries the previous run's code and endedBy", async () => {
        const coded = {
            ...scripted('primary', [{ fail: 'busy', code: 'busy' }]),
            outcomes: { busy: 'The thing is busy.' },
        };
        const seen: PlanView['last'][] = [];
        const r = await sim(
            plan(
                [
                    phase(train, {}, { when: v => (seen.push(v.last), v.last?.code === 'busy') }),
                    phase(coded, {}, { onFail: 'continue', when: v => v.last?.endedBy !== 'try' }),
                ],
                v => v.runs('train') >= 1,
            ),
        );
        expect(selected(r)).toEqual(['primary', 'train']);
        expect(seen).toEqual([
            null,
            { phase: 'primary', status: 'failed', reason: 'try: busy', code: 'busy', endedBy: 'try' },
        ]);
        expect(r.runs[0]!.result.code).toBe('busy');
    });

    test("a phase's carry reaches its run, and no other phase's", async () => {
        const seen: (number | undefined)[] = [];
        const glimpse = defineTask({
            name: 'glimpse',
            description: 'plan test carry',
            observes: true,
            params: z.object({}),
            steps: [
                {
                    name: 'look',
                    when: () => true,
                    run: ctx => {
                        seen.push(ctx.carry?.recipes.length);
                        return { done: 'looked' };
                    },
                },
            ],
        });
        const carry = [{ label: 'mix', use: 249, on: 227, skill: 'Herblore', level: 3 }];
        await sim(
            plan(
                [
                    phase(glimpse, {}, { name: 'with', carry, when: v => v.runs('with') === 0 }),
                    phase(glimpse, {}, { name: 'without' }),
                ],
                v => v.runs('without') > 0,
            ),
        );
        expect(seen).toEqual([1, undefined]);
    });

    test('v.bank remembers the bank as last seen open in an earlier phase', async () => {
        // The bank is open at ticks 2 and 3, while the first phase runs.
        const timeline = BASE.series(8, (w, i) =>
            i === 2 || i === 3 ? w.bank([{ name: 'Copper ore', count: 10 }]) : w,
        );
        const seen: (number | undefined)[] = [];
        const r = await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push(v.bank('copper ore'));
                                return v.bank(/ ore$/) === 10;
                            },
                        },
                    ),
                    phase(watch, {}, { until: v => v.state.tick >= 6 }),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline },
        );
        expect(selected(r)).toEqual(['watch', 'train']);
        expect(seen).toEqual([undefined, 10]);
        expect(r.result.status).toBe('done');
    });

    test('v.bank sums the slots that share a name', async () => {
        const timeline = BASE.series(8, (w, i) =>
            i === 2 || i === 3
                ? w.bank([
                      { name: 'Herb', count: 6, id: 199 },
                      { name: 'Herb', count: 10, id: 201 },
                      { name: 'Herb', count: 10, id: 203 },
                  ])
                : w,
        );
        const seen: (number | undefined)[] = [];
        await sim(
            plan(
                [
                    phase(train, {}, { when: v => (seen.push(v.bank('Herb')), v.bank('Herb') === 26) }),
                    phase(watch, {}, { until: v => v.state.tick >= 6 }),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline },
        );
        expect(seen).toEqual([undefined, 26]);
    });

    test('a phase run starts with the bank as last seen open, the record its walks plan on (ExecuteOptions.bank)', async () => {
        const timeline = BASE.series(8, (w, i) =>
            i === 2 || i === 3 ? w.bank([{ name: 'Copper ore', count: 10 }]) : w,
        );
        const records: (number | undefined)[] = [];
        const probe = defineTask({
            name: 'probe',
            description: 'plan test bank record',
            params: z.object({}),
            steps: [
                {
                    name: 'probe',
                    when: () => true,
                    run(ctx) {
                        records.push(ctx.bank?.('copper ore'), ctx.bank?.('Tin ore'));
                        return { done: 'probed' };
                    },
                },
            ],
        });
        const r = await sim(
            plan(
                [
                    phase(probe, {}, { when: v => v.runs('probe') === 0 || v.runs('watch') > 0 }),
                    phase(watch, {}, { until: v => v.state.tick >= 6 }),
                ],
                v => v.runs('probe') >= 2,
            ),
            { timeline },
        );
        expect(r.result.status).toBe('done');
        // The first probe ran before the plan saw the bank (no record); the second after watch saw it: 10, no tin.
        expect(records).toEqual([undefined, undefined, 10, 0]);
    });

    test("the client's empty bank list on the tick before the close does not wipe what was remembered", async () => {
        // Open and listed at ticks 2-3, emptied for tick 4 only, closed from tick 5.
        const timeline = BASE.series(9, (w, i) => {
            if (i === 2 || i === 3) return w.bank([{ name: 'Copper ore', count: 6 }]);
            return i === 4 ? w.bank([]) : w;
        });
        const seen: (number | undefined)[] = [];
        await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push(v.bank('Copper ore'));
                                return v.runs('watch') > 0;
                            },
                        },
                    ),
                    phase(watch, {}, { until: v => v.state.tick >= 7 }),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline },
        );
        expect(seen).toEqual([undefined, 6]);
    });

    test('a bank left empty for two open ticks reads as emptied', async () => {
        const timeline = BASE.series(9, (w, i) => {
            if (i === 2) return w.bank([{ name: 'Copper ore', count: 6 }]);
            return i === 3 || i === 4 ? w.bank([]) : w;
        });
        const seen: (number | undefined)[] = [];
        await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push(v.bank('Copper ore'));
                                return v.runs('watch') > 0;
                            },
                        },
                    ),
                    phase(watch, {}, { until: v => v.state.tick >= 7 }),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline },
        );
        expect(seen).toEqual([undefined, 0]);
    });

    test('a later look at the bank replaces what was remembered: an item no longer listed reads 0', async () => {
        const timeline = BASE.series(8, (w, i) => {
            if (i === 2)
                return w.bank([
                    { name: 'Copper ore', count: 10 },
                    { name: 'Tin ore', count: 4 },
                ]);
            return i === 5 ? w.bank([{ name: 'Tin ore', count: 4 }]) : w;
        });
        const seen: (number | undefined)[][] = [];
        await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push([v.bank('Copper ore'), v.bank('Tin ore')]);
                                return v.runs('watch') > 0;
                            },
                        },
                    ),
                    phase(watch, {}, { until: v => v.state.tick >= 7 }),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline },
        );
        expect(seen).toEqual([
            [undefined, undefined],
            [0, 4],
        ]);
    });

    test("the result's bankDelta runs from the bank as first seen open to as last seen; none without a look", async () => {
        const timeline = BASE.series(8, (w, i) => {
            if (i === 2)
                return w.bank([
                    { name: 'Copper ore', count: 10 },
                    { name: 'Tin ore', count: 4 },
                ]);
            return i === 5
                ? w.bank([
                      { name: 'Tin ore', count: 7 },
                      { name: 'Bronze bar', count: 3 },
                  ])
                : w;
        });
        const def = plan(
            [phase(watch, {}, { until: v => v.state.tick >= 7 }), phase(train, {})],
            v => v.runs('watch') > 0,
        );
        const r = await sim(def, { timeline });
        expect(r.result.bankDelta).toEqual({ 'Copper ore': -10, 'Tin ore': 3, 'Bronze bar': 3 });
        const unseen = await sim(def, { timeline: BASE.series(8, w => w) });
        expect(unseen.result).not.toHaveProperty('bankDelta');
    });

    test('inv matches a name exactly, ignoring case, or a pattern; free and full count slots', async () => {
        const views: { inv: number[]; free: number; full: boolean }[] = [];
        await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                views.push({
                                    inv: [v.inv('bones'), v.inv('Bone'), v.inv(/^bon/i)],
                                    free: v.free,
                                    full: v.full,
                                });
                                return true;
                            },
                        },
                    ),
                ],
                v => v.runs('train') > 0,
            ),
            { timeline: [BASE.inv('Logs', 4).build()] },
        );
        expect(views).toEqual([{ inv: [24, 0, 24], free: 0, full: true }]);
    });

    test('runs and last describe the finished phase runs', async () => {
        const seen: unknown[] = [];
        await sim(
            plan(
                [
                    phase(
                        train,
                        {},
                        {
                            when: v => {
                                seen.push([v.runs('train'), v.last]);
                                return true;
                            },
                        },
                    ),
                ],
                v => v.runs('train') >= 2,
            ),
        );
        expect(seen).toEqual([
            [0, null],
            [1, { phase: 'train', status: 'done', reason: 'train: trained', endedBy: 'train' }],
        ]);
    });

    test('x, z, floor and combatLevel read the player; 0 in a state with no player', async () => {
        const at = BASE.player({ at: { x: LX + 5, z: LZ - 2, level: 1 }, combatLevel: 40 }).build();
        expect(await look(at, whereAndLevel)).toEqual([LX + 5, LZ - 2, 1, 40]);
        expect(await look(NO_PLAYER, whereAndLevel)).toEqual([0, 0, 0, 0]);
    });

    test('within counts Chebyshev tiles to radius, else tolerance, else the exact tile, and checks a given level', async () => {
        const seen = await look(BASE.build(), v => ({
            radius: [
                v.within({ x: LX + 3, z: LZ + 3, radius: 3 }),
                v.within({ x: LX + 3, z: LZ, radius: 2 }),
                v.within({ x: LX + 1, z: LZ, radius: 0, tolerance: 5 }),
            ],
            tolerance: [v.within({ x: LX - 2, z: LZ, tolerance: 2 }), v.within({ x: LX, z: LZ - 2, tolerance: 1 })],
            exact: [v.within({ x: LX, z: LZ }), v.within({ x: LX + 1, z: LZ })],
            level: [v.within({ x: LX, z: LZ, radius: 5, level: 0 }), v.within({ x: LX, z: LZ, radius: 5, level: 1 })],
        }));
        expect(seen).toEqual({
            radius: [true, false, false],
            tolerance: [true, false],
            exact: [true, false],
            level: [true, false],
        });
        expect(await look(NO_PLAYER, v => v.within({ x: 0, z: 0, radius: 10_000 }))).toBe(false);
    });

    test('held counts the pack and what is worn, worn only what is worn; coins counts the pack', async () => {
        const state = BASE.inv('Bronze sword').inv('Coins', 250).equipment({ name: 'Bronze sword' }).build();
        const seen = await look(state, v => [
            v.held('bronze sword'),
            v.worn('Bronze sword'),
            v.held(/^bronze/i),
            v.held('Bones'),
            v.worn('Bones'),
            v.coins,
        ]);
        expect(seen).toEqual([2, 1, 2, 24, 0, 250]);
        expect(await look(BASE.build(), v => v.coins)).toBe(0);
    });

    test('npcs, locs and ground count by exact name or pattern, within a distance when given', async () => {
        const state = BASE.npc('Cow', LX + 2, LZ)
            .npc('Cow', LX, LZ + 6)
            .npc('Cow calf', LX + 1, LZ)
            .loc('Tree', LX + 1, LZ)
            .loc('Tree', LX - 5, LZ)
            .ground('Bones', LX, LZ, 3)
            .ground('Bones', LX + 4, LZ)
            .build();
        const seen = await look(state, v => ({
            npcs: [v.npcs('cow'), v.npcs('Cow', 2), v.npcs(/^cow/i), v.npcs(/^cow/i, 1)],
            locs: [v.locs('tree'), v.locs('Tree', 4), v.locs('Oak')],
            ground: [v.ground('bones'), v.ground('Bones', 0)],
        }));
        expect(seen).toEqual({ npcs: [2, 1, 3, 1], locs: [2, 1, 0], ground: [2, 1] });
    });

    test('a global regex reads the same on every call, for said and for a pattern member', async () => {
        const state = BASE.message('You catch a shrimp.')
            .npc('Cow', LX + 1, LZ)
            .build();
        const seen = await look(state, v => {
            const said = /shrimp/g;
            const npcs = /^cow$/gi;
            const inv = /^bones$/giy;
            return [1, 2, 3].map(() => [v.said(said), v.npcs(npcs), v.inv(inv)]);
        });
        expect(seen).toEqual([1, 2, 3].map(() => [true, 1, 24]));
    });

    test('said matches a dialog line, a page across its lines, the open dialog and game messages, not player chat', async () => {
        const state = BASE.recentDialog(['Hello there.', 'I need some'])
            .recentDialog(['flour please.'])
            .recentDialog(['Bring me an egg', 'and a pot of flour.'])
            .message('You catch a shrimp.')
            .message('the secret word', 2)
            .dialog({ text: 'Select an option' })
            .build();
        const seen = await look(state, v => [
            v.said(/^hello there\.$/i),
            v.said(/an egg and a pot/),
            v.said(/some flour/),
            v.said(/catch a shrimp/),
            v.said(/secret word/),
            v.said(/select an option/i),
        ]);
        // A pattern joins the lines of one page, not two pages.
        expect(seen).toEqual([true, true, false, true, false, true]);
    });

    test('said with sinceTicks leaves out pages and messages older than that', async () => {
        const state = BASE.tick(10)
            .recentDialog(['Old page'])
            .message('Old message')
            .tick(20)
            .recentDialog(['New page'])
            .message('New message')
            .build();
        const seen = await look(state, v => [
            v.said(/Old page/),
            v.said(/Old page/, 5),
            v.said(/Old message/, 5),
            v.said(/Old message/, 10),
            v.said(/New page/, 5),
            v.said(/New message/, 0),
        ]);
        expect(seen).toEqual([true, false, false, true, true, true]);
    });

    test('lastDone and lastFailed read the previous run, by any phase or one of those named', async () => {
        const stall = defineTask({ ...watch, name: 'stall', stuckAfterMs: 2000 });
        const seen: boolean[][] = [];
        // The first phase's `when` is asked once a selection; each phase runs once, then none applies.
        const r = await sim(
            plan([
                phase(
                    train,
                    {},
                    {
                        when: v => {
                            seen.push([
                                v.lastDone(),
                                v.lastDone('train'),
                                v.lastDone('broke', 'stall'),
                                v.lastFailed(),
                                v.lastFailed('broke'),
                                v.lastFailed('train', 'stall'),
                            ]);
                            return v.runs('train') === 0;
                        },
                    },
                ),
                phase(failing('broke'), {}, { when: v => v.runs('broke') === 0, onFail: 'continue' }),
                phase(stall, {}, { when: v => v.runs('stall') === 0, onFail: 'continue' }),
            ]),
        );
        expect(selected(r)).toEqual(['train', 'broke', 'stall', null]);
        expect(seen).toEqual([
            [false, false, false, false, false, false],
            [true, true, false, false, false, false],
            [false, false, false, true, true, false],
            [false, false, false, true, false, true],
        ]);
    });

    test('lastDone and lastFailed throw on a name the plan has no phase for, before any run as after', async () => {
        const seen = await look(BASE.build(), v => [
            thrown(() => v.lastDone('nope')),
            thrown(() => v.lastFailed('nope')),
        ]);
        expect(seen).toEqual(['no phase "nope" in plan "test-plan"', 'no phase "nope" in plan "test-plan"']);
    });

    test('questStarted holds for a yellow quest only; throws on an unknown id', async () => {
        const quests = BASE.quests({ imp: 'started', cook: 'done' }).build();
        expect(await look(quests, questsStarted)).toEqual([true, false, false]);
        expect(await look(BASE.build(), v => thrown(() => v.questStarted('nope')))).toBe(
            'unknown quest "nope"; see QUESTS in lib/quests.ts',
        );
    });

    test("the select event's reads record each new call and scalar", async () => {
        const r = await sim(
            plan([
                phase(
                    train,
                    {},
                    {
                        when: v =>
                            [
                                v.x,
                                v.z,
                                v.floor,
                                v.combatLevel,
                                v.coins,
                                v.within({ x: LX, z: LZ, radius: 2 }),
                                v.held('Bones'),
                                v.worn('Bones'),
                            ].length < 0,
                    },
                ),
                phase(
                    scripted('other', [{ done: 'ok' }]),
                    {},
                    {
                        when: v =>
                            [
                                v.npcs('Cow', 3),
                                v.locs(/tree/i),
                                v.ground('Bones'),
                                v.said(/hello/),
                                v.lastDone(),
                                v.lastFailed('train'),
                                v.questStarted('imp'),
                            ].length < 0,
                    },
                ),
            ]),
        );
        expect(r.events.find(e => e.type === 'select')?.reads).toEqual({
            train: {
                x: LX,
                z: LZ,
                floor: 0,
                combatLevel: 3,
                coins: 0,
                'within({"x":3222,"z":3218,"radius":2})': true,
                "held('Bones')": 24,
                "worn('Bones')": 0,
            },
            other: {
                "npcs('Cow', 3)": 0,
                'locs(/tree/i)': 0,
                "ground('Bones')": 0,
                'said(/hello/)': false,
                'lastDone()': false,
                "lastFailed('train')": false,
                "questStarted('imp')": false,
            },
        });
    });
});

describe('recordReads', () => {
    const v = {
        state: { player: { worldX: 3200, worldZ: 3400 }, inventory: [{ name: 'Logs', count: 1 }] },
        inv: (item: string | RegExp) => (String(item).includes('Logs') ? 3 : 0),
        bank: () => undefined,
        free: 25,
        last: { phase: 'fish', status: 'done', reason: 'full' },
    } as unknown as PlanView;

    test('calls by how they were written, fields, and scalars off state by path; the answers unchanged', () => {
        const reads = {};
        const rv = recordReads(v, reads);
        expect(rv.inv('Logs') > 0 && rv.inv(/^raw /i) === 0).toBe(true);
        expect(rv.bank('Coins')).toBeUndefined();
        expect(rv.free).toBe(25);
        expect(rv.state.player?.worldX).toBe(3200);
        expect(rv.last?.phase).toBe('fish');
        // arrays are handed over as they are, unrecorded
        expect(rv.state.inventory.length).toBe(1);
        expect(reads).toEqual({
            "inv('Logs')": 3,
            'inv(/^raw /i)': 0,
            "bank('Coins')": null,
            free: 25,
            'state.player.worldX': 3200,
            last: { phase: 'fish', status: 'done', reason: 'full' },
        });
    });

    test('keeps at most 12 distinct reads, a repeat updating its own', () => {
        const reads: Record<string, unknown> = {};
        const rv = recordReads(v, reads);
        for (let i = 0; i < 20; i++) rv.inv(`item ${i}`);
        rv.inv('item 0');
        expect(Object.keys(reads)).toHaveLength(12);
        expect(reads["inv('item 19')"]).toBeUndefined();
    });
});

const RUNE = journalTitle(QUESTS.runemysteries!);

/** `plant`, and a 'read journal' send showing the journal for one tick with the next of `pages` (the last repeating). */
function journalPages(pages: string[][]) {
    let read = 0;
    return (action: BotAction): Effect | undefined => {
        if (action.reason !== 'read journal') return plant(action);
        const lines = pages[Math.min(read++, pages.length - 1)]!;
        let shown = false;
        return s => (shown ? s : ((shown = true), withJournal(s, RUNE, lines)));
    };
}

/** An `observes` task that opens the journal and ends done once it shows. */
const peek = defineTask({
    name: 'peek',
    description: 'plan test journal read',
    params: z.object({}),
    observes: true,
    // It opens the journal on purpose.
    allow: ['interface'],
    steps: [
        {
            name: 'read',
            when: () => true,
            *run() {
                yield* send(act('read journal'));
                const w = yield* wait('the journal', s => journalOf(s) !== null, 5);
                return w.kind === 'timeout' ? { fail: 'no journal' } : { done: 'read' };
            },
        },
    ],
});

/** Idle phases a and b in turn, with a journal read (peek) after each, the journal showing `pages` in turn. */
const idleWithReads = (pages: string[][]) =>
    sim(
        plan(
            [
                phase(peek, {}, { when: v => v.runs('peek') < v.runs('a') + v.runs('b') }),
                phase(
                    scripted('noop', [{ done: 'nothing to do' }]),
                    {},
                    { name: 'a', when: v => v.last?.phase !== 'a' },
                ),
                phase(scripted('noop', [{ done: 'nothing to do' }]), {}, { name: 'b' }),
            ],
            v => v.runs('a') + v.runs('b') >= 5,
        ),
        { react: journalPages(pages) },
    );

const journalEvents = (r: PlanSimulation) => r.events.filter(e => e.type === 'journal');

describe('the journal memory and observes tasks', () => {
    test("v.journalSays follows the quest's text as last seen in a phase run, joined across wrapped lines", async () => {
        const pages = [
            ['I need to find', 'the head wizard.'],
            ['Sedridor wants me to take', 'the talisman.'],
        ];
        /** What each selection read: the first phase's `when` is asked at every one. */
        const atSelection: unknown[] = [];
        const inTrain: unknown[] = [];
        const peekWhen = (v: PlanView) => {
            atSelection.push([v.journalSays('runemysteries', /find the head/), journalOf(v.state)]);
            return v.runs('peek') <= v.runs('train') && v.runs('peek') < 2;
        };
        const r = await sim(
            plan(
                [
                    phase(peek, {}, { when: peekWhen }),
                    phase(
                        train,
                        {},
                        {
                            when: v => (
                                inTrain.push([
                                    v.journalSays('runemysteries', /find the head/),
                                    v.journalSays('runemysteries', /talisman/g),
                                    v.journalSays('runemysteries', /talisman/g),
                                ]),
                                true
                            ),
                        },
                    ),
                ],
                v => v.runs('train') >= 2,
            ),
            { react: journalPages(pages) },
        );
        expect(selected(r)).toEqual(['peek', 'train', 'peek', 'train']);
        // The journal shows only during peek's runs: no selection reads it open.
        expect(atSelection).toEqual([
            [undefined, null],
            [true, null],
            [true, null],
            [false, null],
        ]);
        expect(inTrain).toEqual([
            [true, false, false],
            [false, true, true],
        ]);
        expect(r.result.status).toBe('done');
    });

    test("a journal seen only in a state the phase's driver read reaches the memory", async () => {
        // The phase's until ends it at tick 3, in a fight; the engine waits the fight out through the phase's driver
        // alone (no external stop), and the journal shows at tick 6 of that wait only.
        const timeline = BASE.series(20, (w, i) =>
            i >= 3 && i < 9 ? w.player({ inCombat: true, lastDamageTick: i }) : w,
        ).map((s, i) => (i === 6 ? withJournal(s, RUNE, ['seen in the fight']) : s));
        const seen: unknown[] = [];
        const r = await sim(
            plan(
                [
                    phase(watch, {}, { when: v => v.runs('watch') < 1, until: v => v.state.tick >= 3 }),
                    phase(train, {}, { when: v => (seen.push(v.journalSays('runemysteries', /in the fight/)), true) }),
                ],
                v => v.runs('train') >= 1,
            ),
            { timeline },
        );
        expect(stoppedAt(r)).toBe(3);
        expect(settledAt(r)).toBe(9);
        // Asked at the stop, and at each tick of the wait (plan/fight-on.ts).
        expect([seen[0], seen.at(-1)]).toEqual([undefined, true]);
    });

    test('an unknown quest id throws, as v.quest does', async () => {
        const ids = await look(BASE.build(), v => [
            thrown(() => v.journalSays('nope', /x/)),
            thrown(() => v.journalAge('nope')),
            v.journalSays('runemysteries', /x/),
            v.journalAge('runemysteries'),
        ]);
        const unknown = 'unknown quest "nope"; see QUESTS in lib/quests.ts';
        expect(ids).toEqual([unknown, unknown, undefined, undefined]);
    });

    test('v.journalAge is 0 after a read, rises by one per acting run and not for an observes run', async () => {
        const ages: unknown[] = [];
        const r = await sim(
            plan(
                [
                    // Asked first at every selection, so it records the age each one reads.
                    phase(peek, {}, { when: v => (ages.push(v.journalAge('runemysteries')), ages.length === 1) }),
                    phase(glance, {}, { when: v => v.runs('glance') <= v.runs('train') }),
                    phase(train, {}),
                ],
                v => v.runs('train') >= 2,
            ),
            { react: journalPages([['a line']]) },
        );
        expect(selected(r)).toEqual(['peek', 'glance', 'train', 'glance', 'train']);
        expect(ages).toEqual([undefined, 0, 0, 1, 1]);
    });

    test("after an observes run v.last is the acting run before it, whose 'continue' skip still applies", async () => {
        const lasts: unknown[] = [];
        const r = await sim(
            plan(
                [
                    phase(busy(), {}, { onFail: 'continue' }),
                    phase(glance, {}, { when: v => v.runs('glance') < v.runs('primary') }),
                    phase(train, {}, { when: v => (lasts.push([v.last, v.lastFailed('primary')]), true) }),
                ],
                v => v.runs('train') >= 1,
            ),
        );
        expect(selected(r)).toEqual(['primary', 'glance', 'train']);
        const checks = r.events.filter(e => e.type === 'select').map(e => (e.checks as Record<string, string>).primary);
        expect(checks).toEqual(['chosen', 'skipped: failed last', 'skipped: failed last']);
        expect(lasts).toEqual([[{ phase: 'primary', status: 'failed', reason: 'try: busy', endedBy: 'try' }, true]]);
        // The result's lastStep is the last phase run of any task.
        expect(r.result.lastStep).toBe('train');
    });

    test('an observes run that saw the journal text change clears the idle run', async () => {
        const moving = await idleWithReads([['one'], ['two'], ['three'], ['four'], ['five']]);
        expect(selected(moving)).toEqual(['a', 'peek', 'b', 'peek', 'a', 'peek', 'b', 'peek', 'a']);
        expect(moving.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        // The same text each time: no progress, and the rail ends the plan as without the reads.
        const still = await idleWithReads([['one']]);
        expect(selected(still)).toEqual(['a', 'peek', 'b', 'peek', 'a']);
        expect(still.result.reason).toBe('nothing left to do: a, b done (try: nothing to do); plan until not met');
    });

    test('an observes phase whose when never goes false ends the plan failed after maxIdlePhases runs', async () => {
        const r = await sim(plan([phase(glance, {})]));
        expect(selected(r)).toEqual(['glance', 'glance', 'glance']);
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'glance looked 3 times in a row with no acting run between',
        });
        const longer = await sim(plan([phase(glance, {})]), { maxIdlePhases: 5 });
        expect(selected(longer)).toHaveLength(5);
    });

    test('alternating observes phases are counted together', async () => {
        const stare = { ...scripted('stare', [{ done: 'looked' }]), observes: true as const };
        const r = await sim(
            plan([phase(glance, {}, { when: v => v.runs('glance') <= v.runs('stare') }), phase(stare, {})]),
        );
        expect(selected(r)).toEqual(['glance', 'stare', 'glance']);
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'looked 3 times in a row across glance, stare with no acting run between',
        });
    });

    test('an acting run between observes runs resets their count', async () => {
        const r = await sim(
            plan([phase(glance, {}, { when: v => v.runs('glance') < 2 || v.runs('train') >= 1 }), phase(train, {})]),
        );
        expect(selected(r)).toEqual(['glance', 'glance', 'train', 'glance', 'glance', 'glance']);
        expect(r.result.reason).toBe('glance looked 3 times in a row with no acting run between');
    });

    test('the journal event is logged on the first sight and on a change only', async () => {
        const r = await sim(
            plan([phase(peek, {}), phase(train, {})], v => v.runs('peek') >= 3),
            { react: journalPages([['one'], ['one'], ['two']]) },
        );
        expect(selected(r)).toEqual(['peek', 'peek', 'peek']);
        expect(journalEvents(r)).toEqual([
            { type: 'journal', quest: 'runemysteries', text: 'one', changed: false },
            { type: 'journal', quest: 'runemysteries', text: 'two', changed: true },
        ]);
    });
});
