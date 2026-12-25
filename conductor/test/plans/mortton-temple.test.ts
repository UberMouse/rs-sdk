// The mortton-temple plan picks its step by the journal's stage and what is held, so a restart or a death goes on.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z as schema } from 'zod/v4';
import { ticks } from '../../core/op';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import type { ItemSpec } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import { MAX_XP } from '../../lib/xp';
import plan, {
    coinsWanted,
    MORTTON_COINS,
    setsLeft,
    TRIP_SETS,
    setCoins,
    mayLogOut,
    SHELF_WAITS,
    tripSets,
    XP_PER_SET,
} from '../../plans/mortton-temple';
import type { BotWorldState } from '../../../sdk/types';
import { simulatePlan } from '../simulate';
import { countOf } from '../stock';
import { world } from '../world';

const FACTS = JSON.parse(
    readFileSync(join(import.meta.dir, '../../../wiki/quest-facts/mortton.json'), 'utf8'),
) as QuestFacts;
const textAt = (stage: string) =>
    FACTS.journal!.pages.find(p => p.stages.includes(FACTS.stages[stage]!))!.lines.join(' ');

const HERB = 'Unidentified herb';
const IDS: Record<string, number> = { [HERB]: 1534, Herb: 201, 'Unidentified tarromin': 203, Tarromin: 253 };
interface Setup {
    stage?: string;
    done?: boolean;
    pack?: Record<string, number>;
    worn?: Record<string, number>;
    bank?: Record<string, number>;
    /** Acting phase runs since the journal was read. */
    journalAge?: number;
    /** The first of `npcs` is being fought. */
    fighting?: boolean;
    /** Coins the route keeps for later legs. */
    keep?: number;
    at?: readonly [number, number];
    npcs?: string[];
    locs?: { name: string; id?: number; options?: string[]; x?: number; z?: number }[];
    counts?: Record<string, number>;
    ashesAt?: [number, number][];
    runs?: Record<string, number>;
    last?: { phase: string; status: string };
    xp?: number;
    /** What the builders' shelf last held of each line; not seen when absent. */
    shelf?: number;
}
const TOWN = [3490, 3290] as const;
const view = (s: Setup = {}): PlanView => {
    const { stage = 'mortton_read_diary', done = false, pack = {}, bank, at = TOWN, npcs = [], locs = [] } = s;
    const count = countOf(pack);
    const worn = countOf(s.worn ?? {});
    const xp = s.xp ?? 115_881;
    return {
        inv: count,
        held: (i: ItemSpec) => count(i) + worn(i),
        worn,
        bank: bank ? countOf(bank) : () => undefined,
        coins: pack.Coins ?? 0,
        purse: { need: 0, keep: s.keep ?? 100_000 },
        shelf: () => (s.shelf === undefined ? undefined : { count: s.shelf, ago: 5 }),
        quest: () => (done ? 'done' : 'started'),
        questStarted: () => !done,
        questDone: () => done,
        journalText: () => textAt(stage),
        journalAge: () => s.journalAge ?? 0,
        level: (skill: string) => (xp >= MAX_XP && skill !== 'Herblore' ? 99 : 68),
        count: (n: string) => s.counts?.[n] ?? 0,
        runs: (n: string) => s.runs?.[n] ?? 0,
        last: s.last,
        lastDone: (...n: string[]) => s.last?.status === 'done' && n.includes(s.last.phase),
        lastFailed: (...n: string[]) => s.last?.status === 'failed' && n.includes(s.last.phase),
        said: () => false,
        within: (a: { x: number; z: number; radius: number }) =>
            Math.max(Math.abs(at[0] - a.x), Math.abs(at[1] - a.z)) <= a.radius,
        x: at[0],
        z: at[1],
        floor: 0,
        free: 28 - Object.keys(pack).length,
        state: {
            tick: 1,
            player: {
                worldX: at[0],
                worldZ: at[1],
                level: 0,
                combat: {
                    inCombat: !!s.fighting,
                    lastDamageTick: -1,
                    targetType: s.fighting ? 'npc' : 'none',
                    targetIndex: s.fighting ? 0 : -1,
                },
            },
            inventory: Object.entries(pack)
                .filter(([, c]) => c > 0)
                .map(([name, c], slot) => ({
                    slot,
                    id: IDS[name] ?? 1,
                    name: name === 'Unidentified tarromin' ? HERB : name,
                    count: c,
                })),
            equipment: [],
            skills: [{ name: 'Crafting', level: 68, baseLevel: 68, experience: xp }],
            dialog: { isOpen: false, options: [] },
            recentDialogs: [],
            gameMessages: [],
            nearbyLocs: locs.map(l => ({
                id: l.id ?? 1,
                name: l.name,
                x: l.x ?? at[0],
                z: l.z ?? at[1],
                distance: 1,
                options: l.options ?? [],
                optionsWithIndex: (l.options ?? []).map((text, i) => ({ text, opIndex: i + 1 })),
            })),
            nearbyNpcs: npcs.map((name, index) => ({
                index,
                name,
                x: at[0],
                z: at[1],
                distance: 1,
                options: s.fighting ? ['Attack'] : [],
            })),
            groundItems: (s.ashesAt ?? []).map(([x, z]) => ({ id: 592, name: 'Ashes', x, z, count: 1 })),
            modalOpen: false,
            interface: { isOpen: false, interfaceId: -1 },
        },
    } as unknown as PlanView;
};
/** The dead end the plan would end by. */
const deadEnd = (s: Setup) => Object.entries(plan.deadEnds!).find(([, holds]) => holds(view(s)))?.[0];
const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const next = (s: Setup) => plan.phases.find(p => p.when?.(view(s)) ?? true)?.name;
/** A bot of Prayer 70 at the shades with this many points. */
const praying = (prayerPoints: number): PlanView => {
    const seen = view({ stage: 'mortton_kill_shades', npcs: ['Loar Shadow'] });
    return { ...seen, level: () => 70, state: { ...seen.state, prayers: { ...seen.state.prayers, prayerPoints } } };
};
const KIT = { Coins: MORTTON_COINS, Ashes: 2, Tinderbox: 1, 'Steel axe': 1 };
const HAMMER = { Coins: 20_000, 'Flamtaer hammer': 1, Ashes: 1, Tinderbox: 1, Logs: 1 };
const STAND = [3503, 3316] as const;
const kitOf = (s: Setup) =>
    (phaseOf('kit').params as (v: PlanView) => { depositAllExcept: string[]; withdraw: { item: string }[] })(view(s));

const SPENT = { stocked: 1, 'pool-empty': 1 };
const SHOP = { done: true, at: [3489, 3296] as const, npcs: ['Razmire Keelgan'] };
const atShelf = (pack: Record<string, number>, counts = {}) => ({
    ...SHOP,
    pack: { 'Flamtaer hammer': 1, Coins: 20_000, ...pack },
    last: { phase: 'supplies', status: 'done' },
    runs: { restock: 1 },
    counts: { ...SPENT, stocked: 0, ...counts },
});
/** What a run of the phase leaves behind for later runs. */
const keptOf = (name: string, status: string, page = '') => {
    const v = { ...view(), said: (re: RegExp) => re.test(page) } as PlanView;
    return phaseOf(name).counts!({ status, inventoryDelta: {} } as never, v).filter(c => plan.keptCounts!.includes(c));
};
const BABBLE = "~ This person doesn't make any sense at all. ~";
const TRIES_A_TALK = 3;
/**
 * Played on the runner beside a Razmire counted as cured for good, whose first `fails` talks fail with `answer`; another player
 * undoes the first `undone` that wake him. `inTurn`: every other talk fails, for ever.
 */
const askRazmire = (answer: 'gibberish' | 'no dialog', fails: number, undone = 0, inTurn = false) => {
    const start = world()
        .player({ at: { x: 3488, z: 3296 }, hp: 60, maxHp: 67 })
        .skill('Crafting', 90)
        .skill('Herblore', 60)
        .inv('Coins', 20_000)
        .inv('Flamtaer hammer', 1, { id: 3678 })
        .quests({ mortton: 'done' })
        .npc('Afflicted(Razmire)', 3488, 3297, { options: ['Talk-to'] })
        .build();
    let asked = 0;
    let page: 'gibberish' | 'cured' | null = null;
    let up = false;
    const shown = (s: BotWorldState): BotWorldState => ({
        ...s,
        nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, name: up ? 'Razmire Keelgan' : 'Afflicted(Razmire)' })),
        dialog: {
            isOpen: page !== null,
            isWaiting: false,
            text: page === 'gibberish' ? `Afflicted(Razmire) ${BABBLE}` : '',
            options:
                page === null
                    ? []
                    : page === 'gibberish'
                      ? [{ index: 0, text: 'Click here to continue' }]
                      : [
                            { index: 1, text: 'Can I see the building store please?' },
                            { index: 2, text: 'Ok, thanks.' },
                        ],
        } as BotWorldState['dialog'],
    });
    let installed = false;
    return simulatePlan(plan, {
        timeline: [start],
        react: action => {
            if (action.type === 'interactNpc') {
                asked++;
                // a talk that opens nothing is tried three times by one run of the task
                up = inTurn ? asked % 2 === 0 : asked > fails * (answer === 'no dialog' ? TRIES_A_TALK : 1);
                page = up ? 'cured' : answer === 'gibberish' ? 'gibberish' : null;
            }
            if (action.type === 'clickDialogOption' || action.type === 'closeModal') {
                if (page === 'cured' && asked <= undone) up = false;
                page = null;
            }
            if (installed) return undefined;
            installed = true;
            return shown;
        },
        bank: new Map([['Coins', 90_000]]),
        stops: [{ kind: 'ticks', ticks: 4_000 }] as never,
        pace: {
            kept: () => ({
                spots: {},
                crowds: {},
                counts: { 'table-searched': 1, stocked: 2, 'pool-empty': 2, 'razmire-holy': 1 },
            }),
            write: () => undefined,
        } as never,
    });
};
/** What is chosen after `failed` did, which the runner passes over for one turn (rails.ts). */
const afterFailed = (failed: string, s: Setup) => {
    const v = view({ ...s, last: { phase: failed, status: 'failed' } });
    return plan.phases.find(p => p.name !== failed && (p.when?.(v) ?? true))?.name;
};
/** Played on the runner beside a sick Razmire with a plain dose held, who cannot be reached the first `misses` tries. */
const doseRazmire = (misses: number) => {
    const start = world()
        .player({ at: { x: 3488, z: 3296 }, hp: 60, maxHp: 67 })
        .skill('Crafting', 90)
        .skill('Herblore', 60)
        .inv('Coins', 20_000)
        .inv('Flamtaer hammer', 1, { id: 3678 })
        .inv('Serum 207 (2)', 1, { id: 3412 })
        .quests({ mortton: 'done' })
        .npc('Afflicted(Razmire)', 3488, 3297, { options: ['Talk-to'] })
        .build();
    return simulatePlan(
        {
            ...plan,
            phases: plan.phases.map(p =>
                p.name === 'razmire-cure'
                    ? ({ ...p, task: missing(misses), params: {}, carry: undefined, keeps: undefined } as typeof p)
                    : p,
            ),
            until: v => v.lastDone('razmire-cure'),
        },
        {
            timeline: [start],
            bank: new Map([['Coins', 90_000]]),
            stops: [{ kind: 'ticks', ticks: 400 }] as never,
            pace: {
                kept: () => ({
                    spots: {},
                    crowds: {},
                    counts: { 'table-searched': 1, stocked: 2, 'pool-empty': 2, 'razmire-ill': 1 },
                }),
                write: () => undefined,
            } as never,
        },
    );
};
/** An interact that cannot reach its man the first `misses` runs. */
const missing = (misses: number) => {
    let runs = 0;
    return defineTask({
        name: 'interact',
        description: 'a stand-in',
        params: schema.any(),
        steps: [
            {
                name: 'act',
                when: () => true,
                run: function* () {
                    yield* ticks(1);
                    return runs++ < misses ? { fail: 'cant-reach' } : { done: 'cured' };
                },
            },
        ],
    });
};
/** What a failed talk to a Razmire counted as cured counts, after `last`. */
const wakeFailed = (last: Setup['last']) =>
    phaseOf('razmire-wake').counts!(
        { status: 'failed', inventoryDelta: {} } as never,
        view({ done: true, counts: { 'razmire-holy': 1 }, last }),
    );
const progressAt = (counts: Record<string, number>) => plan.progress!(view({ done: true, counts }));
const waitingOut = (s: Setup) => {
    const v = { ...view(s), waitsOut: true } as PlanView;
    return [mayLogOut(v), plan.phases.find(p => p.when?.(v) ?? true)?.name];
};

/** The leg has reached its goal. */
const over = (s: Setup) => plan.until!(view(s));
/** The Vials one visit asks for. */
const bought = (s: Setup) =>
    (phaseOf('pool-vials').params as (v: PlanView) => { buy: { count: number }[] })(view(s)).buy[0]!.count;

describe('mortton-temple: a man who cannot be reached, or whom another player talks to', () => {
    const pack = { ...HAMMER, 'Serum 207 (2)': 1 };
    const holy = { ...HAMMER, 'Serum 207(p) (2)': 1 };
    const remains = { ...pack, 'Loar remains': 5 };
    test.each([
        ['razmire-job-serum', { stage: 'mortton_made_serum', pack }],
        ['razmire-remains-serum', { stage: 'mortton_killed_5_shades', pack: remains }],
        ['ulsquire-remains-serum', { stage: 'mortton_shades_to_razmire', pack: { ...remains, 'Olive oil(3)': 1 } }],
        ['ulsquire-temple-serum', { stage: 'mortton_shades_to_ulsquire', pack: { ...remains, 'Olive oil(3)': 1 } }],
        ['razmire-cure-holy', { done: true, xp: MAX_XP, pack: { Coins: 100, 'Serum 207(p) (1)': 1 } }],
    ] as [string, Setup][])('%s failed once: a short wait, and it is tried again', (step, s) => {
        expect(next(s)).toBe(step);
        expect(afterFailed(step, s)).toBe('cure-again');
        expect(phaseOf(step).maxFails).toBeGreaterThan(4);
    });
    test('with walls to work on that comes first, and then the same step', () => {
        const s = { stage: 'mortton_lit_pyre', pack: holy, counts: { 'razmire-cured': 1 } };
        expect(afterFailed('ulsquire-end-holy', s)).toBe('repair');
        expect(next({ ...s, last: { phase: 'repair', status: 'done' } })).toBe('ulsquire-end-holy');
    });
    test('played: two tries miss him, the third gives him the dose; one who is never reached ends the run failed', async () => {
        const { result, runs } = await doseRazmire(2);
        expect(runs.map(r => r.phase)).toEqual([
            'razmire-cure',
            'cure-again',
            'razmire-cure',
            'cure-again',
            'razmire-cure',
        ]);
        expect(result.status).toBe('done');
        const never = await doseRazmire(Infinity);
        expect([never.result.status, never.result.code, never.result.deadEnd]).toEqual([
            'failed',
            'repeat-fail',
            undefined,
        ]);
    });
});

describe("mortton-temple: Vials for Herblore from Razmire at the leg's end", () => {
    const at99 = {
        done: true,
        xp: MAX_XP,
        at: STAND,
        pack: { Coins: 20_000, 'Flamtaer hammer': 1 } as Record<string, number>,
        bank: { Coins: 0, 'Vial of water': 0 } as Record<string, number>,
        counts: { 'razmire-cured': 1 } as Record<string, number>,
    };
    const beside = { at: [3488, 3296] as const, npcs: ['Razmire Keelgan'] };
    test('at 99, his shop open for good: the walk, a talk if he is turned, one load', () => {
        expect([over(at99), next(at99)]).toEqual([false, 'pool-walk']);
        expect(next({ ...at99, at: beside.at })).toBe('pool-wake');
        expect(next({ ...at99, ...beside })).toBe('pool-vials');
        expect(bought({ ...at99, ...beside })).toBe(22);
        // jungle-potion's count, and the load is filled up once begun
        expect(bought({ ...at99, ...beside, bank: { 'Vial of water': 9 } })).toBe(13);
        const half = { ...at99.pack, 'Vial of water': 15 };
        expect(over({ ...at99, ...beside, pack: half })).toBe(false);
        expect(over({ ...at99, pack: half })).toBe(true);
        expect(over({ ...at99, ...beside, pack: { ...half, 'Vial of water': 22 } })).toBe(true);
    });
    test('never before 99, nor with his shop shut, the bank unread, a pool owned, few coins, or after three misses', () => {
        expect(next({ ...at99, xp: 115_881 })).not.toBe('pool-walk');
        for (const no of [
            { counts: {} },
            { bank: undefined },
            { bank: { 'Vial of water': 14 } },
            { pack: { ...at99.pack, Coins: 100 } },
            { at: [3512, 3480] as const },
            { counts: { ...at99.counts, 'pool-asked': 1 } },
            { counts: { ...at99.counts, 'pool-missed': 3 } },
        ])
            expect([no, over({ ...at99, ...no })]).toEqual([no, true]);
        // each miss is told apart, so that talks undone by others end in the third, not as an idle plan
        expect(phaseOf('pool-wake').counts!({ status: 'done' } as never, view(at99))).toEqual(['pool-missed']);
        expect(progressAt({ 'pool-missed': 1 })).not.toBe(progressAt({}));
        // his holy dose comes first
        expect(next({ ...at99, pack: { ...at99.pack, 'Serum 207(p) (1)': 1 }, counts: {} })).toBe('razmire-cure-holy');
    });
});

describe('mortton-temple: the kit', () => {
    test('is fetched from the bank when it did not come along, and not when it did', () => {
        expect(next({ pack: { Coins: 100 } })).toBe('kit');
        expect(next({ pack: KIT, at: [3440, 3400] })).toBe('to-mortton');
        expect(next({ pack: KIT })).toBe('vial');
    });
    test('is not looked for in a bank seen to hold none of it', () => {
        expect(next({ pack: { ...KIT, Coins: 5_000 }, bank: { Coins: 0, Ashes: 0 } })).toBe('vial');
    });
});

describe('mortton-temple: the pack Nature Spirit leaves', () => {
    const LATER = { 'Silver sickle(b)': 1, 'Druid pouch': 1, Diary: 1 };
    test('its spent things go first, what later legs use stays', () => {
        const pack = { ...KIT, ...LATER, Swordfish: 6, 'Meat pie': 3, 'Apple pie': 2, Mirror: 1, 'Sickle mould': 1 };
        expect(next({ pack })).toBe('drop-leftovers');
        const params = phaseOf('drop-leftovers').params as (v: PlanView) => { drop: { item: string; count: number }[] };
        const dropped = params(view({ pack })).drop;
        expect(dropped.map(d => d.count)).toEqual([3, 2, 1, 1]);
        for (const item of Object.keys(LATER))
            expect(dropped.some(d => new RegExp(d.item, 'i').test(item))).toBe(false);
    });
    test('surplus fish make room for the remains, two stay', () => {
        const fill = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`Junk ${i}`, 1]));
        const s = { stage: 'mortton_kill_shades', npcs: ['Loar Shadow'], bank: {} };
        // 25 slots by name, three free: five remains want two more
        const full = { ...s, pack: { ...fill, ...KIT, 'Serum 207 (3)': 1, Swordfish: 6 } };
        expect(next(full)).toBe('drop-fish');
        const params = phaseOf('drop-fish').params as (v: PlanView) => { drop: { count: number }[] };
        expect(params(view(full)).drop[0]!.count).toBe(2);
        expect(next({ ...full, pack: { ...full.pack, Swordfish: 2 } })).toBe('shades');
        expect(next({ ...s, pack: { ...KIT, 'Serum 207 (3)': 1, Swordfish: 6 } })).toBe('shades');
    });
    test('after a death the coins fetched are for what is left', () => {
        const left = { done: true, xp: MAX_XP - 5 * XP_PER_SET };
        expect(coinsWanted(view({ ...left, pack: { 'Flamtaer hammer': 1 } }))).toBe(1_700);
        expect(coinsWanted(view(left))).toBe(14_700);
        expect(coinsWanted(view({ xp: 319_250 }))).toBe(32_700);
        expect(coinsWanted(view())).toBe(MORTTON_COINS);
    });
});

describe('mortton-temple: the quest', () => {
    test('makes the serum from the vial, the sink, the table and the Ashes', () => {
        expect(next({ pack: { ...KIT, Vial: 1 } })).toBe('fill-vial');
        expect(next({ pack: { ...KIT, 'Vial of water': 1 } })).toBe('table');
        expect(next({ pack: { ...KIT, 'Vial of water': 1, 'Unidentified tarromin': 2 } })).toBe('brew');
        expect(next({ pack: { ...KIT, 'Tarromin potion (unf)': 1, Tarromin: 1 } })).toBe('brew');
    });
    test('the shades, whose hits no prayer is kept for, are fought with the attack prayers', () => {
        const params = phaseOf('shades').params as (v: PlanView) => Record<string, unknown>;
        expect(params(praying(10))).toMatchObject({
            target: 'Loar Shadow',
            flick: 'Ultimate Strength',
            prayers: ['Ultimate Strength', 'Incredible Reflexes'],
        });
        expect(params(praying(0))).not.toHaveProperty('prayers');
    });
    test('Razmire, the shades until five remains, and Razmire again', () => {
        const serum = { ...KIT, 'Serum 207 (3)': 1, Swordfish: 4 };
        expect(next({ stage: 'mortton_made_serum', pack: serum })).toBe('razmire-job-serum');
        expect(next({ stage: 'mortton_made_serum', pack: serum, npcs: ['Razmire Keelgan'] })).toBe('razmire-job');
        expect(next({ stage: 'mortton_kill_shades', pack: serum })).toBe('look-for-shades');
        const npcs = ['Loar Shade'];
        expect(next({ stage: 'mortton_kill_shades', pack: serum, npcs })).toBe('shades');
        expect(next({ stage: 'mortton_killed_3_shades', pack: { ...serum, 'Loar remains': 5 }, npcs })).toBe(
            'shades-count',
        );
        expect(next({ stage: 'mortton_killed_5_shades', pack: { ...serum, 'Loar remains': 3 }, npcs })).toBe(
            'shade-again',
        );
        expect(next({ stage: 'mortton_killed_5_shades', pack: { ...serum, 'Loar remains': 5 } })).toBe(
            'razmire-remains-serum',
        );
    });
    test('a stray shade on the bot after the fifth remains is got rid of, and the journal read before another is fought', () => {
        const s = {
            stage: 'mortton_killed_3_shades',
            pack: { ...KIT, 'Serum 207 (3)': 1, Swordfish: 4, 'Loar remains': 5 },
            npcs: ['Loar Shadow'],
        };
        for (const phase of ['shades', 'shades-count', 'stray-shade']) {
            const after = { ...s, journalAge: 1, last: { phase, status: 'done' } };
            expect(next({ ...after, fighting: true })).toBe('stray-shade');
            // no food held or banked: the same step, which walks away
            const hungry = { ...after, pack: { ...s.pack, Swordfish: 0 }, bank: {} };
            expect(next({ ...hungry, fighting: true })).toBe('stray-shade');
            expect(next(after)).toBe('journal-read');
        }
        // a try that failed too: the journal once it can be read
        const failed = { ...s, journalAge: 2, last: { phase: 'stray-shade', status: 'failed' } };
        expect(next(failed)).toBe('journal-read');
        expect(phaseOf('stray-shade')).toMatchObject({ onFail: 'continue', maxFails: 3 });
        // nothing on the bot: no step for a stray one, and none fought before the journal is read
        const calm = view({ ...s, journalAge: 1, last: { phase: 'shades', status: 'done' } });
        expect(phaseOf('stray-shade').when!(calm)).toBe(false);
        expect(phaseOf('shades-count').when!(calm)).toBe(false);
        // on the bot with the journal just read, or before the fifth remains: none either
        const read = { ...s, fighting: true };
        expect(phaseOf('stray-shade').when!(view(read))).toBe(false);
        const four = { ...read, journalAge: 1, pack: { ...s.pack, 'Loar remains': 4 } };
        expect(phaseOf('stray-shade').when!(view(four))).toBe(false);
        // a cure that failed: its wait comes after both steps, and a count after it is of a look's shade
        const missed = { ...s, journalAge: 2, last: { phase: 'razmire-job-serum', status: 'failed' } };
        expect(next(missed)).toBe('journal-read');
        expect(next({ ...missed, fighting: true })).toBe('stray-shade');
        expect(next({ ...missed, journalAge: 1, last: { phase: 'cure-again', status: 'done' } })).toBe(
            'look-for-shades',
        );
        // read, and fewer than five told: one more
        expect(next({ ...s, last: { phase: 'stray-shade', status: 'done' } })).toBe('shades-count');
        // none was in view then: the one a look found, whether or not it got to the street
        for (const status of ['done', 'failed'])
            expect(next({ ...s, journalAge: 1, last: { phase: 'look-for-shades', status } })).toBe('shades-count');
    });
    test('the hammer and the oil are bought while Razmire is well, then Ulsquire is asked', () => {
        const s = { stage: 'mortton_shades_to_razmire', npcs: ['Razmire Keelgan'] };
        const pack = { ...KIT, 'Serum 207 (1)': 1, 'Loar remains': 3 };
        expect(next({ ...s, pack })).toBe('general-store');
        expect(next({ ...s, pack: { ...pack, ...HAMMER } })).toBe('buy-oil');
        expect(next({ ...s, npcs: [], pack: { ...pack, ...HAMMER, 'Olive oil(3)': 1 } })).toBe(
            'ulsquire-remains-serum',
        );
    });
    test('the rite, step by step, each from what is seen', () => {
        const pack = { ...HAMMER, 'Olive oil(3)': 1, 'Serum 207 (3)': 1, 'Loar remains': 2 };
        const run = { counts: { worked: 30 }, at: STAND };
        const can = { ...run, stage: 'mortton_can_light_altar', pack };
        expect(next({ ...can, locs: [{ name: 'Fire altar' }] })).toBe('light-altar');
        expect(next({ ...can, locs: [{ name: 'Flaming Fire altar' }] })).toBe('dip-oil');
        const oil = { ...HAMMER, 'Sacred oil(3)': 1, 'Serum 207(p) (3)': 1, 'Loar remains': 2 };
        expect(next({ ...run, stage: 'mortton_created_sacred_oil', pack: oil })).toBe('pyre-logs');
        const logs = { ...HAMMER, 'Sacred oil(1)': 1, 'Pyre logs': 1, 'Serum 207(p) (3)': 1, 'Loar remains': 2 };
        expect(next({ ...run, stage: 'mortton_created_pyre_logs', pack: logs })).toBe('lay-logs');
        const laid = { ...run, stage: 'mortton_logs_on_pyre', pack: { ...logs, 'Pyre logs': 0 } };
        const pyre = { name: 'Funeral Pyre', x: 3504, z: 3275 };
        expect(next({ ...laid, locs: [{ ...pyre, id: 4094 }] })).toBe('lay-remains');
        expect(next({ ...laid, locs: [{ ...pyre, id: 4100, options: ['Light'] }] })).toBe('light-pyre');
        const lit = { ...laid, last: { phase: 'light-pyre', status: 'done' } };
        expect(next({ ...lit, locs: [{ ...pyre, id: 4100, options: ['Light'] }] })).toBe('pyre-burns');
        expect(next({ ...run, stage: 'mortton_lit_pyre', pack: logs })).toBe('razmire-cure-holy');
        const his = { ...run, counts: { ...run.counts, 'razmire-cured': 1 } };
        expect(next({ ...his, stage: 'mortton_lit_pyre', pack: logs })).toBe('ulsquire-end-holy');
        const one = { ...logs, 'Serum 207(p) (3)': 0, 'Serum 207(p) (1)': 1 };
        expect(next({ ...run, stage: 'mortton_lit_pyre', pack: one })).toBe('razmire-cure-holy');
    });
    test('the dose a burnt-out pyre leaves does not stop the second one', () => {
        const pack = { ...HAMMER, 'Sacred oil(1)': 1, 'Sacred oil(3)': 1, 'Loar remains': 2 };
        const run = { stage: 'mortton_logs_on_pyre', at: STAND, counts: { worked: 30 } };
        const s = { ...run, pack };
        expect(next(s)).toBe('pyre-logs');
        const { task, params } = phaseOf('pyre-logs');
        const held = world().inv('Sacred oil(1)', 1, { id: 3436 }).inv('Sacred oil(3)', 1, { id: 3432 }).inv('Logs');
        const asked = typeof params === 'function' ? params(view(s)) : params;
        expect(task.preflight!({ params: asked, state: () => held.build() } as never)).toBeNull();
        // two vials of one dose each make none
        const bare = { ...run, pack: { ...pack, 'Sacred oil(1)': 2, 'Sacred oil(3)': 0 } };
        expect(next(bare)).not.toBe('pyre-logs');
        // the altar refused the oil: the dose left over is no proof that it took it
        const refused = {
            ...bare,
            pack: { ...bare.pack, 'Olive oil(3)': 1 },
            last: { phase: 'dip-oil', status: 'done' },
        };
        expect(next({ ...refused, locs: [{ name: 'Flaming Fire altar' }] })).toBe('sanctify');
    });
    test('a new run finding the altar up swings before it lights it, for the sanctity a logout loses', () => {
        const pack = { ...HAMMER, 'Olive oil(3)': 1, 'Serum 207 (3)': 1, 'Loar remains': 2 };
        const s = { stage: 'mortton_can_light_altar', at: STAND, pack, locs: [{ name: 'Fire altar' }] };
        expect(next(s)).toBe('sanctify');
        expect(next({ ...s, counts: { worked: 30 }, last: { phase: 'light-altar', status: 'failed' } })).toBe(
            'sanctify',
        );
        const flame = [{ name: 'Flaming Fire altar' }];
        const oiled = { ...s, stage: 'mortton_created_sacred_oil', locs: flame, counts: { worked: 30 } };
        expect(next({ ...oiled, last: { phase: 'dip-serum', status: 'done' } })).toBe('sanctify');
    });
    test('a wall that falls before the altar was used is repaired again', () => {
        const pack = { ...HAMMER, 'Olive oil(3)': 1, 'Serum 207 (3)': 1, 'Loar remains': 2 };
        const s = { stage: 'mortton_can_light_altar', at: STAND, pack, counts: { worked: 30 } };
        expect(next({ ...s, locs: [{ name: 'Broken fire altar' }] })).toBe('repair');
    });
    test('a death that left nothing goes back for the kit', () => {
        expect(next({ stage: 'mortton_rebuild_temple', pack: {}, at: [3222, 3218] })).toBe('to-canifis');
        expect(next({ stage: 'mortton_rebuild_temple', pack: {}, at: [3510, 3480] })).toBe('kit');
    });
});

describe('mortton-temple: the dead ends', () => {
    const noSerum = { stage: 'mortton_rebuild_temple', pack: { ...HAMMER, Vial: 1 }, bank: { Coins: 0 } };
    test('a serum lost for good ends the plan as out of work, once the table was asked', () => {
        const pack = { ...HAMMER, 'Vial of water': 1, 'Swamp paste': 0, Logs: 1, 'Olive oil(3)': 1, 'Loar remains': 1 };
        const s = { ...noSerum, pack, at: TOWN };
        expect(next(s)).toBe('table');
        const asked = { 'table-searched': 1, stocked: 1, 'pool-empty': 1 };
        const dead = { ...s, counts: asked };
        const names = plan.phases.filter(p => p.when?.(view(dead)) ?? true).map(p => p.name);
        expect(names).toContain('dead-end');
        expect(names).not.toContain('vial');
        expect(names).not.toContain('table');
        expect(deadEnd(dead)).toBe('no-serum');
        expect(deadEnd({ ...dead, bank: undefined })).toBeUndefined();
        expect(deadEnd({ ...dead, bank: { Coins: 0, Tarromin: 1 } })).toBeUndefined();
    });
});

describe('mortton-temple: other players at the walls, the altar, the pyre and the shop', () => {
    const FLAME = { name: 'Flaming Fire altar', options: ['Pray-at'], x: 3506, z: 3316 };
    const SETS = { Plank: 4, 'Limestone brick': 4, 'Swamp paste': 20 };
    const PYRE = { name: 'Funeral Pyre', x: 3504, z: 3275 };
    const SERUM = { 'Serum 207 (2)': 1 };
    test('their flame does not stop our repair before the altar answers us', () => {
        const pack = { ...HAMMER, ...SETS, ...SERUM, 'Olive oil(3)': 1, 'Loar remains': 1 };
        const s = { stage: 'mortton_rebuild_temple', at: STAND, locs: [FLAME], pack };
        expect(next(s)).toBe('repair');
        const after = { ...s, done: true, pack: { 'Flamtaer hammer': 1, ...SETS, ...SERUM } };
        expect(next(after)).toBe('repair'); // a restart: no sanctity of its own yet
        expect(next({ ...after, counts: { worked: 30 } })).toBe('dip-serum');
    });
    test('sanctity is worked with an empty pool only once sets are bought', () => {
        const pack = { ...HAMMER, 'Olive oil(3)': 1, 'Loar remains': 1, ...SERUM };
        const spent = { stocked: 1, 'pool-empty': 1 };
        const s = { stage: 'mortton_can_light_altar', at: STAND, locs: [FLAME], pack, counts: spent };
        expect(next(s)).toBe('to-razmire');
        expect(next({ ...s, pack: { ...pack, ...SETS } })).toBe('sanctify');
        const r = { code: 'pool-empty', xpGained: { Crafting: 20_000 } };
        expect(phaseOf('sanctify').counts!(r as never, view(s))).toEqual([
            'pool-empty',
            ...Array<string>(40).fill('worked'),
        ]);
    });
    test('a pyre others laid on our tile is waited for, and only our own logs take the remains', () => {
        const pack = { ...HAMMER, 'Pyre logs': 1, 'Loar remains': 1, 'Olive oil(3)': 1, ...SERUM };
        const at = [3503, 3277] as const;
        const s = { stage: 'mortton_created_pyre_logs', at, pack };
        expect(next({ ...s, locs: [{ ...PYRE, id: 4094 }] })).toBe('pyre-taken');
        expect(next({ ...s, locs: [{ ...PYRE, id: 4096 }] })).toBe('pyre-taken');
        expect(next({ ...s, locs: [{ ...PYRE, id: 4093 }] })).toBe('lay-logs');
        const ours = { ...s, stage: 'mortton_logs_on_pyre', pack: { ...pack, 'Pyre logs': 0 } };
        expect(next({ ...ours, locs: [{ ...PYRE, id: 4094 }] })).toBe('lay-remains');
        expect(next({ ...ours, locs: [{ ...PYRE, id: 4095, options: ['Light'] }] })).toBe('light-pyre');
    });
    test('an emptied shelf is waited for: no set is counted that did not come', () => {
        const s = { ...SHOP, pack: { 'Flamtaer hammer': 1, Coins: 20_000, Plank: 3 }, counts: SPENT };
        expect(next(s)).toBe('supplies');
        for (const status of ['done', 'failed']) {
            expect(next({ ...s, last: { phase: 'supplies', status } })).toBe('restock');
            expect(deadEnd({ ...s, last: { phase: 'supplies', status } })).toBe('shelves-empty');
        }
        expect(deadEnd({ ...s, last: { phase: 'restock', status: 'done' } })).toBe('shelves-empty');
        expect(deadEnd({ ...s, last: { phase: 'to-razmire', status: 'done' } })).toBeUndefined();
        const counts = (inventoryDelta: Record<string, number>) =>
            phaseOf('supplies').counts!({ status: 'done', inventoryDelta } as never, view(s));
        expect(counts({})).toEqual([]);
        expect(counts({ 'Swamp paste': 4, 'Limestone brick': 3 })).toEqual([]);
        expect(counts({ 'Swamp paste': 5, 'Limestone brick': 3 })).toEqual(['stocked']);
        const params = phaseOf('supplies').params as (v: PlanView) => {
            buy: { item: string; count: number; minCount: number }[];
        };
        // at any price with coins to spare: a set is worth what an empty shelf asks
        for (const b of params(view({ ...s, bank: { Coins: 150_000 } })).buy)
            expect(b).toEqual({ item: b.item, count: b.count, minCount: 0 });
        const full = params(view({ ...s, pack: { ...s.pack, Plank: TRIP_SETS } })).buy.map(b => b.item);
        expect(full).toEqual(['Limestone brick', 'Swamp paste']);
    });
    test('the waits at the shelf are few: the plan then ends, for the route to wait logged out', () => {
        const s = {
            ...SHOP,
            pack: { 'Flamtaer hammer': 1, Coins: 20_000 },
            last: { phase: 'supplies', status: 'done' },
        };
        const waited = (restock: number, stocked: number) => ({
            ...s,
            runs: { restock },
            counts: { ...SPENT, stocked, 'razmire-holy': 1 },
        });
        expect(next(waited(SHELF_WAITS - 1, 0))).toBe('restock');
        expect(next(waited(SHELF_WAITS, 0))).toBe('shelf-end');
        expect(next({ ...waited(SHELF_WAITS, 0), last: { phase: 'restock', status: 'done' } })).toBe('supplies');
        expect(next({ ...waited(SHELF_WAITS, 0), last: { phase: 'shelf-end', status: 'done' } })).toBe('shelf-end');
        expect(deadEnd(waited(SHELF_WAITS, 0))).toBe('shelves-empty');
        expect(next(waited(SHELF_WAITS, 1))).toBe('restock');
    });
    test('one wait where the route may log out, which a cure of a plain dose does not outlast', () => {
        expect(waitingOut(atShelf({ 'Serum 207 (1)': 1 }))).toEqual([true, 'shelf-end']);
        // the tenth is the last where the bot has to stay in
        const kept = (restock: number) => waitingOut({ ...atShelf({}), runs: { restock } });
        expect([kept(1), kept(9), kept(10)]).toEqual([
            [false, 'restock'],
            [false, 'restock'],
            [false, 'shelf-end'],
        ]);
        expect(waitingOut(atShelf({}, { 'razmire-holy': 1 }))).toEqual([true, 'shelf-end']);
        expect(plan.mayLogOut).toBe(mayLogOut);
    });
    test('a hammer sold out is waited for', () => {
        const s = { ...SHOP, pack: { Coins: MORTTON_COINS } };
        expect(next(s)).toBe('general-store');
        const out = { ...s, last: { phase: 'general-store', status: 'failed' } };
        expect(next(out)).toBe('restock-hammer');
        expect(deadEnd(out)).toBe('shelves-empty');
    });
    test('food is fetched for the shades once the last is eaten, if the bank has some', () => {
        const s = { stage: 'mortton_kill_shades', npcs: ['Loar Shadow'], pack: { ...KIT, ...SERUM } };
        expect(next({ ...s, bank: { Swordfish: 5 } })).toBe('kit');
        expect(next({ ...s, bank: {} })).toBe('shades');
        expect(next({ ...s, pack: { ...s.pack, Swordfish: 1 }, bank: { Swordfish: 5 } })).toBe('shades');
    });
});

describe('mortton-temple: after a death', () => {
    const LOST = { 'table-searched': 1 };
    test('a banked Tarromin is fetched once the table is spent', () => {
        const s = { stage: 'mortton_rebuild_temple', pack: { ...HAMMER, 'Vial of water': 1 }, counts: LOST };
        const next1 = next({ ...s, pack: { ...s.pack, 'Olive oil(3)': 1, 'Loar remains': 1 }, bank: { Tarromin: 1 } });
        expect(next1).toBe('kit');
    });
    test('the rite gets its Tinderbox and what makes a log', () => {
        const pack = { 'Flamtaer hammer': 1, Coins: 20_000, 'Olive oil(3)': 1, 'Loar remains': 1, 'Serum 207 (2)': 1 };
        const s = { stage: 'mortton_can_light_altar', at: STAND, bank: { Tinderbox: 1, Logs: 5 } };
        expect(next({ ...s, pack: { ...pack, Logs: 1 } })).toBe('kit');
        expect(next({ ...s, pack: { ...pack, Tinderbox: 1 } })).toBe('kit');
        expect(next({ ...s, pack: { ...pack, Tinderbox: 1, Logs: 1 } })).not.toBe('kit');
    });
    test('after the quest only coins are fetched, unless a serum is still wanted', () => {
        const done = { done: true, pack: { 'Flamtaer hammer': 1 } };
        const cured = { ...done, pack: { ...done.pack, 'Serum 207(p) (1)': 1 } };
        expect(kitOf(cured).withdraw.map(w => w.item)).toEqual(['Coins']);
        expect(kitOf(done).withdraw.map(w => w.item)).toContain('Tarromin');
        const spare = { ...done.pack, Ashes: 2, Tarromin: 1, Coins: 5_000 };
        expect(next({ done: true, pack: { ...spare, 'Serum 207(p) (1)': 1 }, bank: {} })).toBe('shed');
        expect(next({ done: true, pack: spare, bank: {}, counts: { 'razmire-sick': 1 } })).not.toBe('shed');
    });
    test('any axe held stays held', () => {
        expect(kitOf({ pack: { 'Rune axe': 1 } }).depositAllExcept).toContainEqual({ best: 'axe' });
    });
    test('Ashes that could not be taken are tried again', () => {
        const counts = { 'lit-1': 1, 'lit-1-3490,3290': 1 };
        const pack = { Coins: MORTTON_COINS, Tinderbox: 1, Logs: 1, 'Vial of water': 1, 'Unidentified tarromin': 1 };
        const s = { pack, bank: { Coins: 0 }, runs: { 'burn-for-ashes': 1 }, counts };
        expect(next({ ...s, ashesAt: [[3490, 3290]] })).toBe('pick-ashes');
        const failed = view({ ...s, ashesAt: [[3490, 3290]], last: { phase: 'pick-ashes', status: 'failed' } });
        expect(phaseOf('ashes-again').when!(failed)).toBe(true);
    });
});

describe('mortton-temple: no Ashes, held or banked', () => {
    const EMPTY = { Coins: 0 };
    const TARROMIN = { 'Unidentified tarromin': 1, 'Vial of water': 1 };
    const start = { Coins: MORTTON_COINS, Tinderbox: 1, Logs: 3 };
    const ENOUGH: Record<string, number>[] = [
        { Ashes: 1 },
        { Tinderbox: 1, Logs: 2 },
        { Tinderbox: 1, 'Adamant axe': 1 },
    ];
    const BURNT = { runs: { 'burn-for-ashes': 1 }, bank: EMPTY };
    const LIT = { 'lit-1': 2, 'lit-1-3490,3290': 1, 'lit-1-3489,3290': 1 };
    test('burns two of its own logs first and keeps the one for the pyre', () => {
        expect(next({ pack: start, bank: EMPTY })).toBe('burn-for-ashes');
        const params = phaseOf('burn-for-ashes').params;
        const count = (Logs: number) =>
            (params as (v: PlanView) => { count: number })(view({ pack: { ...start, Logs } })).count;
        expect([count(3), count(2), count(20)]).toEqual([2, 1, 2]);
        const axe = { Coins: MORTTON_COINS, Tinderbox: 1, 'Adamant axe': 1 };
        expect(next({ pack: axe, bank: EMPTY })).toBe('chop-fire-logs');
        const worn = { Coins: MORTTON_COINS, Tinderbox: 1 };
        expect(next({ pack: worn, worn: { 'Adamant axe': 1 }, bank: { 'Adamant axe': 1 } })).toBe('chop-fire-logs');
    });
    test('fetches vial and Tarromin while they burn, then waits for both fires and brews', () => {
        const pack = { ...start, Logs: 1 };
        expect(next({ ...BURNT, pack, counts: LIT })).toBe('vial');
        const ready = { ...BURNT, pack: { ...pack, ...TARROMIN } };
        expect(next({ ...ready, counts: LIT })).toBe('await-ashes');
        expect(next({ ...ready, counts: LIT, ashesAt: [[3480, 3290]] })).toBe('await-ashes'); // another player's
        expect(next({ ...ready, counts: LIT, ashesAt: [[3490, 3290]] })).toBe('pick-ashes');
        const one = { ...BURNT, pack: { ...ready.pack, Ashes: 1 } };
        expect(next({ ...one, counts: { ...LIT, 'picked-1': 1 } })).toBe('await-ashes');
        expect(next({ ...one, counts: { ...LIT, 'picked-1': 1, 'burnt-out-1': 1 } })).toBe('brew');
        expect(next({ ...one, pack: { ...one.pack, Ashes: 2 }, counts: { ...LIT, 'picked-1': 2 } })).toBe('brew');
    });
    test('goes to the bank for what makes a fire, and unread it is looked at first', () => {
        const pack = { Coins: MORTTON_COINS };
        expect(next({ pack, bank: { Tinderbox: 1, Logs: 18 } })).toBe('kit');
        expect(next({ pack: start })).toBe('kit');
    });
    test('with no way to a fire it is a dead end', () => {
        const pack = { Coins: MORTTON_COINS, ...TARROMIN };
        const short: Record<string, number>[] = [{}, { Tinderbox: 1, Logs: 1 }, { Logs: 3, 'Steel axe': 1 }];
        for (const extra of short) {
            expect(next({ pack: { ...pack, ...extra }, bank: EMPTY })).toBe('dead-end');
            expect(deadEnd({ pack: { ...pack, ...extra }, bank: EMPTY })).toBe('no-serum');
            expect(deadEnd({ pack: { ...pack, ...extra } })).toBeUndefined(); // the bank is unread
        }
        for (const has of ENOUGH) {
            expect(deadEnd({ pack, bank: { ...EMPTY, ...has } })).toBeUndefined();
            expect(deadEnd({ pack: { ...pack, ...has }, bank: EMPTY })).toBeUndefined();
        }
    });
    test('in training Razmire is asked before a serum is thought of', () => {
        const s = { done: true, pack: { 'Flamtaer hammer': 1, Coins: 5_000 }, bank: EMPTY, at: [3489, 3296] as const };
        const sick = { ...s, npcs: ['Afflicted(Razmire)'], counts: { stocked: 1, 'pool-empty': 1 } };
        expect(next(sick)).toBe('razmire-wake');
        expect(next({ ...sick, counts: { ...sick.counts, 'razmire-sick': 1 } })).not.toBe('razmire-wake');
    });
});

describe('mortton-temple: the training', () => {
    const after = { done: true, stage: 'mortton_quest_complete' };
    const holy = { Coins: 15_000, 'Flamtaer hammer': 1, 'Serum 207(p) (2)': 1 };
    const DRY = { stocked: 1, 'pool-empty': 1 };
    test('drops what the quest left, naming only what is held', () => {
        const s = { ...after, pack: { ...holy, 'Sacred oil(1)': 1, Vial: 1 } };
        expect(next(s)).toBe('shed');
        const params = phaseOf('shed').params as unknown as (v: PlanView) => { drop: { item: string }[] };
        const names = params(view(s)).drop.map(d => new RegExp(d.item, 'i'));
        expect(names).toHaveLength(2);
        expect(names.some(n => n.test('Sacred oil(1)'))).toBe(true);
    });
    test('the last Tinderbox is kept for Eadgar, one that is banked again is not', () => {
        const s = { ...after, pack: { ...holy, Tinderbox: 1 } };
        expect(next({ ...s, bank: { Tinderbox: 1 } })).toBe('shed');
        for (const bank of [{ Coins: 5_000 }, undefined]) expect(next({ ...s, bank })).not.toBe('shed');
    });
    test('buys only when pool and pack are used up', () => {
        const his = { 'razmire-cured': 1 };
        expect(next({ ...after, pack: holy, counts: { stocked: 1 } })).toBe('razmire-cure-holy');
        expect(next({ ...after, pack: holy, counts: { ...his, stocked: 1 } })).toBe('repair');
        expect(next({ ...after, pack: holy, counts: his })).toBe('repair'); // a new run asks the walls first
        const dry = { ...after, pack: holy, counts: { ...DRY, ...his }, at: STAND };
        expect(next(dry)).toBe('to-razmire');
        expect(next({ ...dry, at: [3488, 3296] })).toBe('razmire-wake');
        expect(next({ ...dry, at: [3488, 3296], npcs: ['Razmire Keelgan'] })).toBe('supplies');
        const pack = { ...holy, Plank: 8, 'Limestone brick': 8, 'Swamp paste': 40 };
        expect(next({ ...dry, pack })).toBe('repair');
    });
    test('with the coins gone, here and in the bank, it runs out of work instead of going round', () => {
        const broke = { ...holy, Coins: 200 };
        const s = { ...after, pack: broke, counts: { ...DRY, 'razmire-cured': 1 }, at: STAND };
        expect(next({ ...s, bank: { Coins: 5_000 } })).toBe('kit');
        expect(next({ ...s, bank: { Coins: 0 } })).toBe('dead-end');
        expect(deadEnd({ ...s, bank: { Coins: 0 } })).toBe('no-coins');
        expect(deadEnd({ ...after, pack: { Coins: 5_000 }, bank: {} })).toBe('no-coins'); // the hammer is gone
    });
    test('an empty shelf is waited out and asked again', () => {
        const dry = {
            ...after,
            pack: holy,
            counts: DRY,
            at: [3488, 3296] as const,
            npcs: ['Razmire Keelgan'],
        };
        expect(next({ ...dry, last: { phase: 'supplies', status: 'done' } })).toBe('restock');
        expect(next({ ...dry, last: { phase: 'restock', status: 'done' } })).toBe('supplies');
    });
    test('the trip is no bigger than what is left, the coins or the slots', () => {
        const base = { ...after, pack: holy };
        expect(tripSets(view(base))).toBe(TRIP_SETS);
        expect(tripSets(view({ ...base, xp: MAX_XP - 2 * XP_PER_SET }))).toBe(2);
        expect(tripSets(view({ ...base, pack: { ...holy, Coins: 900 } }))).toBe(3);
        expect(setsLeft(view({ ...base, xp: MAX_XP }))).toBe(0);
    });
    test('at a shelf others emptied the coins are for what a set costs there', () => {
        const base = { ...after, pack: holy, bank: { Coins: 150_000 } };
        expect(setCoins(view(base))).toBe(300);
        expect(setCoins(view({ ...base, shelf: 940 }))).toBeGreaterThan(300);
        const dear = setCoins(view({ ...base, shelf: 0 }));
        expect(dear).toBeGreaterThan(1_000);
        expect(dear).toBeLessThan(1_100);
        expect(tripSets(view({ ...base, shelf: 0, pack: { ...holy, Coins: 3 * dear } }))).toBe(3);
    });
    test('with only what the pickaxe and the Guild need left, a dear shelf is waited for at the prices of a full one', () => {
        const supplies = phaseOf('supplies').params as (v: PlanView) => { buy: { maxUnitPrice?: number }[] };
        const limits = (coins: number) =>
            supplies(
                view({ ...after, pack: { ...holy, Coins: 10_000 }, bank: { Coins: coins - 10_000 }, shelf: 0 }),
            ).buy.map(b => b.maxUnitPrice);
        expect(limits(101_040)).toEqual([undefined, undefined, undefined]);
        expect(limits(101_039)).toEqual([10, 60, 100]);
        const poor = { ...after, pack: holy, bank: { Coins: 80_000 }, shelf: 0 };
        expect(setCoins(view(poor))).toBe(300);
        expect(coinsWanted(view({ ...poor, pack: {}, xp: MAX_XP - 64 * XP_PER_SET }))).toBeLessThan(33_000);
        // spare for three sets: no more are bought dear, and a shelf that has emptied since it was seen is not paid for
        const three = { ...after, pack: { ...holy, Coins: 10_000 }, bank: { Coins: 93_200 } };
        expect(tripSets(view({ ...three, shelf: 0 }))).toBe(3);
        expect(tripSets(view(three))).toBe(TRIP_SETS);
        expect(supplies(view(three)).buy.map(b => b.maxUnitPrice)).toEqual([10, 60, 100]);
        // what is kept is the route's to say
        expect(setCoins(view({ ...poor, keep: 80_000 }))).toBeGreaterThan(1_000);
        // the bank not seen yet: nothing is known to be spare
        expect(setCoins(view({ ...after, pack: holy, shelf: 0 }))).toBe(300);
    });
    test('is over at Crafting 99, however it was trained', () => {
        expect(plan.until?.(view({ ...after, xp: MAX_XP }))).toBe(true);
        expect(plan.until?.(view({ xp: MAX_XP }))).toBe(true);
        expect(plan.until?.(view(after))).toBe(false);
    });
});

describe('mortton-temple: the last doses (public run of 2026-12-23, dead end no-serum at Crafting 86)', () => {
    const LATER = { 'Silver sickle(b)': 1, 'Druid pouch': 1, Diary: 1 };
    const EMPTY = { Coins: 57_167, Ashes: 58, Tinderbox: 1, Logs: 12 };
    const SPARE = { ...HAMMER, 'Loar remains': 1, 'Sacred oil(1)': 1 };
    const lit = { stage: 'mortton_lit_pyre', at: [3503, 3277] as const, bank: EMPTY, counts: { worked: 30 } };
    const told = (doses: Record<string, number>, counts = {}) =>
        next({ ...lit, pack: { ...SPARE, ...doses }, counts: { ...lit.counts, ...counts } });
    test('one holy dose goes to Razmire, a second or an ordinary one to Ulsquire', () => {
        expect(told({ 'Serum 207(p) (1)': 1 })).toBe('razmire-cure-holy');
        expect(told({ 'Serum 207(p) (2)': 1 })).toBe('razmire-cure-holy');
        expect(told({ 'Serum 207(p) (1)': 1 }, { 'razmire-cured': 1 })).toBe('ulsquire-end-holy');
        expect(told({ 'Serum 207(p) (1)': 1, 'Serum 207 (1)': 1 })).toBe('ulsquire-end-serum');
        // a talk he answered may have been a plain dose's doing
        expect(told({ 'Serum 207(p) (1)': 1 }, { 'razmire-holy': 1 })).toBe('razmire-cure-holy');
        const [plain, dosed] = [0, 1].map(n =>
            phaseOf('razmire-wake').counts!(
                { status: 'done', inventoryDelta: {} } as never,
                view({ ...lit, runs: { 'razmire-cure': n } }),
            ),
        );
        expect([plain, dosed]).toEqual([['razmire-woken', 'razmire-holy'], ['razmire-woken']]);
    });
    test('the leg does not end at 99 with his dose in the pack, nor by a dead end before he has it', () => {
        const at99 = {
            done: true,
            xp: MAX_XP,
            at: [3496, 3290] as const,
            pack: { ...SPARE, 'Serum 207(p) (1)': 1 } as Record<string, number>,
        };
        expect(plan.until!(view(at99))).toBe(false);
        expect(next(at99)).toBe('shed'); // the rite's leftovers, not the dose
        at99.pack = { Coins: 20_000, 'Flamtaer hammer': 1, 'Serum 207(p) (1)': 1 };
        expect(next(at99)).toBe('razmire-cure-holy');
        // well through another player's dose he gets it all the same
        expect(next({ ...at99, npcs: ['Razmire Keelgan'] })).toBe('razmire-cure-holy');
        expect(next({ ...at99, xp: 115_881, bank: {}, pack: { 'Serum 207(p) (1)': 1 } })).toBe('razmire-cure-holy');
        expect(plan.until!(view({ ...at99, counts: { 'razmire-cured': 1 } }))).toBe(true);
        // three tries, then without
        expect(plan.until!(view({ ...at99, runs: { 'razmire-cure-holy': 3 } }))).toBe(true);
        // cut off after the dose went in
        const cut = { status: 'failed', inventoryDelta: { 'Serum 207(p) (1)': -1, Vial: 1 } } as never;
        const cure = phaseOf('razmire-cure-holy').counts!;
        expect(cure(cut, view())).toEqual(['razmire-cured']);
        const two = { status: 'failed', inventoryDelta: { 'Serum 207(p) (2)': -1, 'Serum 207(p) (1)': 1 } };
        expect(cure(two as never, view())).toEqual(['razmire-cured']);
        // a death took the pack: no dose of it was given, or nobody can tell
        const lost = { status: 'failed', inventoryDelta: { 'Serum 207(p) (2)': -1 } };
        expect(cure(lost as never, view())).toEqual([]);
        expect(cure({ ...two, endedBy: 'interrupt:death' } as never, view())).toEqual([]);
    });
    test('three missed doses and one still held: the run fails, no dead end, and a new one tries again', () => {
        const s = { ...lit, pack: { ...SPARE, 'Serum 207(p) (1)': 1 }, runs: { 'razmire-cure-holy': 3 } };
        for (const more of [{}, { done: true }, { npcs: ['Razmire Keelgan'] }, { at: [3488, 3296] as const }]) {
            expect(next({ ...s, ...more })).toBe('razmire-untreated');
            expect(deadEnd({ ...s, ...more })).toBeUndefined();
        }
        const { params, onFail } = phaseOf('razmire-untreated');
        expect([params, onFail]).toEqual([{ ticks: 1, orFail: true }, 'fail']);
        expect(next({ ...s, runs: {} })).toBe('razmire-cure-holy');
        // an earlier run ended so: this one's tries come first, then it is a dead end, wherever it stands
        const again = { ...s, counts: { ...s.counts, 'razmire-untreated': 1 } };
        expect(next({ ...again, runs: {} })).toBe('razmire-cure-holy');
        expect(deadEnd({ ...again, runs: {} })).toBeUndefined();
        for (const more of [{}, { done: true }, { npcs: ['Razmire Keelgan'] }]) {
            expect(next({ ...again, ...more })).toBe('untreated-again');
            expect(deadEnd({ ...again, ...more })).toBe('razmire-untreated');
        }
        expect(keptOf('razmire-untreated', 'failed')).toEqual(['razmire-untreated']);
        // he answers this account after all, or 99 is reached: nothing to try again
        expect(next({ ...s, counts: { ...s.counts, 'razmire-cured': 1 } })).toBe('ulsquire-end-holy');
        expect(plan.until!(view({ ...s, done: true, xp: MAX_XP }))).toBe(true);
    });
    test('Razmire cured and nothing left for Ulsquire: the walls are worked on to 99, no dead end', () => {
        const spent = { worked: 30, 'razmire-holy': 1, 'table-searched': 1, stocked: 3, 'pool-empty': 3 };
        const s = { ...lit, counts: spent, pack: { ...SPARE, Vial: 1 }, at: [3488, 3296] as const };
        expect(deadEnd(s)).toBeUndefined();
        // what the rite took makes room for sets first, wherever the bot stands
        expect(next({ ...s, npcs: ['Razmire Keelgan'] })).toBe('shed');
        const { Coins, 'Flamtaer hammer': tool } = s.pack as Record<string, number>;
        const shed = { ...s, pack: { Coins: Coins!, 'Flamtaer hammer': tool! } };
        expect(next({ ...shed, npcs: ['Razmire Keelgan'] })).toBe('supplies');
        expect(next({ ...shed, pack: { ...shed.pack, Plank: 6, 'Limestone brick': 6, 'Swamp paste': 30 } })).toBe(
            'repair',
        );
        // Ulsquire's 50,000 XP is not counted on any more
        const last = { ...s, xp: MAX_XP - 3 * XP_PER_SET };
        expect(setsLeft(view(last))).toBe(3);
        // with a Tarromin he is told
        expect(next({ ...s, pack: { ...s.pack, Tarromin: 1 } })).toBe('fill-vial');
    });
    test('fish make room for the sets: a trip before the altar costs a dose', () => {
        const fill = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Junk ${i}`, 1]));
        const pack = {
            ...HAMMER,
            ...LATER,
            ...fill,
            'Olive oil(3)': 1,
            'Serum 207 (3)': 1,
            Vial: 1,
            'Loar remains': 1,
        };
        const s = {
            stage: 'mortton_ulsquire_temple',
            at: [3488, 3296] as const,
            npcs: ['Razmire Keelgan'],
            pack: { ...pack, Swordfish: 7 },
        };
        expect(next(s)).toBe('drop-fish');
        const params = phaseOf('drop-fish').params as (v: PlanView) => { drop: { count: number }[] };
        expect(params(view(s)).drop[0]!.count).toBe(5);
        expect(next({ ...s, pack: { ...pack, Swordfish: 2 } })).toBe('supplies');
        expect(
            next({ ...s, pack: { ...HAMMER, 'Olive oil(3)': 1, 'Serum 207 (3)': 1, 'Loar remains': 1, Swordfish: 7 } }),
        ).toBe('supplies');
    });
    test('sanctity adds up over trips of one set: the altar is lit before the doses are gone', () => {
        const r = { code: 'pool-empty', xpGained: { Crafting: 9_200 } };
        const trip = phaseOf('sanctify').counts!(r as never, view()).filter(c => c === 'worked').length;
        const pack = { ...HAMMER, 'Olive oil(3)': 1, 'Serum 207 (2)': 1, 'Loar remains': 1 };
        const s = { stage: 'mortton_can_light_altar', at: STAND, pack, locs: [{ name: 'Fire altar' }] };
        const trips = (n: number) => next({ ...s, counts: { stocked: n, 'pool-empty': n, worked: n * trip } });
        expect([trips(1), trips(2)]).toEqual(['to-razmire', 'light-altar']);
    });
    test('with no Tarromin anywhere no Ashes are fetched for one: it ends where it stands', () => {
        const counts = { 'razmire-sick': 1, 'table-searched': 1, stocked: 3, 'pool-empty': 3 };
        const pack = { Coins: 14_304, 'Flamtaer hammer': 1, Logs: 2, Tinderbox: 1 };
        const at = [3488, 3296] as const;
        expect(next({ done: true, at, pack, bank: EMPTY, counts })).toBe('stranded');
        const rite = { stage: 'mortton_can_light_altar', at, pack: { ...pack, 'Olive oil(3)': 1, 'Loar remains': 1 } };
        expect(next({ ...rite, bank: EMPTY, counts })).toBe('dead-end');
        expect(deadEnd({ ...rite, bank: EMPTY, counts })).toBe('no-serum');
    });
    test('Razmire found sick, or the table empty, counts as progress: else the end behind it is stuck, not no-serum', () => {
        expect(progressAt({ 'razmire-sick': 1 })).not.toBe(progressAt({}));
        expect(progressAt({ 'table-searched': 1 })).not.toBe(progressAt({}));
        expect(progressAt({ 'razmire-sick': 2 })).toBe(progressAt({ 'razmire-sick': 1 }));
    });
    test('a table found empty is not searched twice', () => {
        const counts = phaseOf('table').counts!;
        const failed = { status: 'failed', inventoryDelta: {} } as never;
        const empty = {
            ...view(),
            said: (re: RegExp) => re.test('You search the table but find nothing.'),
        } as PlanView;
        expect(counts(failed, empty)).toEqual(['table-searched']);
        expect(counts(failed, view())).toEqual([]);
    });
});

describe('mortton-temple: a new run with the quest done and Razmire sick', () => {
    const BANK = { Coins: 71_471, 'Flamtaer hammer': 1, Ashes: 58, Tinderbox: 2, Logs: 14 };
    const FIELD = {
        done: true,
        xp: 427_475,
        at: [3459, 3370] as const,
        pack: { 'Druid pouch': 1, 'Silver sickle(b)': 1 },
    };
    const SICK = { 'razmire-sick': 1, 'table-searched': 1 };
    test('without a Tarromin it ends at once, wherever it stands', () => {
        for (const s of [
            { ...FIELD, bank: BANK, counts: SICK },
            {
                ...FIELD,
                bank: { ...BANK, 'Flamtaer hammer': 0 },
                pack: { ...FIELD.pack, 'Flamtaer hammer': 1 },
                counts: SICK,
            },
        ]) {
            expect(next(s)).toBe('stranded');
            expect(deadEnd(s)).toBe('no-serum');
        }
        expect(plan.keptCounts).toEqual(['razmire-cured', 'razmire-ill', 'table-searched', 'razmire-untreated']);
    });
    test('with nothing known of Razmire, a banked hammer or not, he is asked once', () => {
        const s = { ...FIELD, bank: BANK };
        expect(deadEnd(s)).toBeUndefined();
        expect(next(s)).toBe('kit');
        const pack = { ...HAMMER, Ashes: 2, 'Vial of water': 1 };
        const there = { ...s, at: [3488, 3296] as const, pack, bank: { ...BANK, 'Flamtaer hammer': 0 } };
        // the pool may hold something yet
        expect(next(there)).toBe('repair');
        const dry = { ...there, counts: { 'pool-empty': 1 } };
        expect(next(dry)).toBe('razmire-wake');
        const asked = { ...there, counts: { 'pool-empty': 1, 'razmire-sick': 1 } };
        expect(next(asked)).toBe('table');
        expect(deadEnd({ ...asked, counts: SICK })).toBe('no-serum');
        expect(next({ ...asked, counts: SICK })).toBe('stranded');
    });
    test('only what is certain outlives the run: his gibberish, a holy dose given', () => {
        expect(keptOf('stranded', 'done', `Afflicted(Razmire) ${BABBLE}`)).toEqual(['razmire-ill']);
        expect(keptOf('stranded', 'done', `Afflicted(Ulsquire) ${BABBLE}`)).toEqual([]);
        expect(keptOf('stranded', 'done')).toEqual([]);
        expect(keptOf('razmire-wake', 'failed')).toEqual([]);
        expect(keptOf('razmire-wake', 'done')).toEqual([]);
        expect(keptOf('razmire-cure-holy', 'done')).toEqual(['razmire-cured']);
        expect(deadEnd({ ...FIELD, bank: BANK, counts: { 'razmire-ill': 1, 'table-searched': 1 } })).toBe('no-serum');
        expect(deadEnd({ ...FIELD, bank: BANK, counts: { 'razmire-ill': 1, 'razmire-cured': 1 } })).toBeUndefined();
    });
    test('read as cured for good, and sick after all: the holy dose held is his', () => {
        const wrong = { 'razmire-holy': 1, 'razmire-sick': 1, 'table-searched': 1, stocked: 1, 'pool-empty': 1 };
        const s = { done: true, at: [3488, 3296] as const, counts: wrong, npcs: ['Afflicted(Razmire)'] };
        const pack = { Coins: 20_000, 'Flamtaer hammer': 1 };
        const holy = { ...s, pack: { ...pack, 'Serum 207(p) (1)': 1 } };
        expect(next(holy)).toBe('razmire-cure-holy');
        const failed = { phase: 'razmire-wake', status: 'failed' };
        const cure = phaseOf('razmire-cure-holy').when!;
        expect(cure(view({ ...holy, last: failed }))).toBe(true);
        expect(deadEnd({ ...holy, last: failed })).toBeUndefined();
        expect(cure(view({ ...holy, counts: { ...wrong, 'razmire-cured': 1 } }))).toBe(false);
        // asked twice and no dose left; an earlier failure of a long run does not speak for the next visit
        const twice = { ...s, pack, counts: { ...wrong, 'razmire-silent': 1 }, last: failed };
        expect(deadEnd({ ...s, pack, last: failed })).toBeUndefined();
        expect(deadEnd(twice)).toBe('no-serum');
        expect(deadEnd({ ...twice, pack: { ...pack, 'Serum 207 (1)': 1 } })).toBeUndefined();
        expect(next({ ...twice, last: { phase: 'to-razmire', status: 'done' } })).toBe('razmire-wake');
    });
    // On the real runner: which phase comes between two asks decides whether the end gets its name.
    for (const answer of ['gibberish', 'no dialog'] as const)
        test(`read as cured for good, ${answer} twice: the plan ends by its dead end`, async () => {
            const r = await askRazmire(answer, Infinity);
            expect(r.result).toMatchObject({ status: 'failed', code: 'plan-idle', deadEnd: 'no-serum' });
            expect(r.runs.filter(x => x.phase === 'razmire-wake')).toHaveLength(2);
        });
    test('only a failed second ask counts, so that of an earlier visit does not speak for this one', () => {
        expect(wakeFailed({ phase: 'to-razmire', status: 'done' })).toEqual(['razmire-sick']);
        expect(wakeFailed({ phase: 'dead-end', status: 'done' })).toEqual(['razmire-sick', 'razmire-silent']);
    });
    test('cured for good, and one talk that failed: he is asked again', async () => {
        const r = await askRazmire('no dialog', 1);
        const wakes = r.runs.filter(x => x.phase === 'razmire-wake').map(x => x.result.status);
        expect(wakes).toEqual(['failed', 'done']);
        expect(r.result.deadEnd).toBeUndefined();
    });
    test('woken, and undone by another player each time: asked again, but not for ever', async () => {
        const wakes = (r: Awaited<ReturnType<typeof askRazmire>>) => r.runs.filter(x => x.phase === 'razmire-wake');
        const thrice = await askRazmire('no dialog', 0, 3);
        expect(wakes(thrice)).toHaveLength(4);
        expect(thrice.runs[4]!.phase).toBe('supplies');
        const ever = await askRazmire('no dialog', 0, Infinity);
        expect(wakes(ever)).toHaveLength(8);
        expect(ever.result).toMatchObject({ status: 'stuck', code: 'plan-idle' });
        expect(ever.result.deadEnd).toBeUndefined();
    });
    test('talks that fail and talks that are undone, in turn: the plan ends', async () => {
        const r = await askRazmire('gibberish', 0, Infinity, true);
        const wakes = r.runs.filter(x => x.phase === 'razmire-wake').map(x => x.result.status);
        expect(wakes.slice(0, 4)).toEqual(['failed', 'done', 'failed', 'done']);
        expect(r.result).toMatchObject({ status: 'failed', code: 'plan-idle' });
        expect(wakes.filter(s => s === 'done').length).toBeGreaterThanOrEqual(24);
        expect(wakes.length).toBeLessThan(80);
    });
    test('one who was cured for good is gone back to', () => {
        const s = { ...FIELD, bank: BANK, counts: { 'razmire-holy': 1, ...SICK } };
        expect(deadEnd(s)).toBeUndefined();
        expect(next(s)).toBe('kit');
    });
    test("the ghasts' Tarromin takes it on: cleaned, the kit with the banked hammer, then a serum", () => {
        const s = { ...FIELD, bank: BANK, pack: { ...FIELD.pack, 'Unidentified tarromin': 2 } };
        expect(deadEnd(s)).toBeUndefined();
        expect(next(s)).toBe('clean-tarromin');
        const clean = { ...s, pack: { ...FIELD.pack, Tarromin: 2 } };
        expect(next(clean)).toBe('kit');
        expect(kitOf(clean).withdraw.map(w => w.item)).toContain('Flamtaer hammer');
        expect(coinsWanted(view(clean))).toBeLessThan(21_000);
        const inTown = { ...clean, at: [3488, 3296] as const, bank: { ...BANK, 'Flamtaer hammer': 0 } };
        const pack = { ...HAMMER, Tarromin: 2 };
        const dry = { stocked: 1, 'pool-empty': 1, ...SICK };
        expect(next({ ...inTown, pack, counts: dry })).toBe('vial');
        expect(next({ ...inTown, pack: { ...pack, 'Vial of water': 1 }, counts: dry })).toBe('brew');
        expect(next({ ...inTown, pack: { ...pack, 'Serum 207 (3)': 1 }, counts: dry })).toBe('razmire-cure');
    });
    test('a grimy herb in the bank may be one: the kit asks for it by its id, once', () => {
        const s = { ...FIELD, bank: { ...BANK, Herb: 9 } };
        expect(deadEnd(s)).toBeUndefined();
        expect(next(s)).toBe('kit');
        expect(kitOf(s).withdraw).toContainEqual({ item: 'Herb', ids: [203], count: 1, upTo: true } as never);
        const counts = phaseOf('kit').counts!(
            { status: 'done', inventoryDelta: { 'Flamtaer hammer': 1 } } as never,
            view(s),
        );
        expect(counts).toEqual(['herbs-looked']);
        const looked = Object.fromEntries(counts.map(c => [c, 1]));
        const back = { ...s, pack: { ...FIELD.pack, ...HAMMER }, bank: { ...BANK, Herb: 9, 'Flamtaer hammer': 0 } };
        expect(deadEnd({ ...back, counts: looked })).toBeUndefined();
        expect(deadEnd({ ...back, counts: { ...looked, ...SICK } })).toBe('no-serum');
    });
    test('after the quest a plain serum is made holy too: sanctity worked, it lights the altar itself', () => {
        const pack = { ...HAMMER, 'Serum 207 (2)': 1, Tarromin: 1 };
        const s = { done: true, at: STAND, pack, locs: [{ name: 'Fire altar' }], counts: { ...SICK, worked: 30 } };
        expect(next(s)).toBe('light-altar');
        expect(next({ ...s, counts: { ...s.counts, 'razmire-holy': 1 } })).not.toBe('light-altar');
        expect(next({ ...s, counts: SICK })).not.toBe('light-altar');
    });
});
