// rune-mysteries takes coins from the bank and buys what the Waterfall Quest's runes are short of while at Aubury.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import runeMysteries from '../../plans/rune-mysteries';
import talkTask from '../../tasks/talk';
import { dialogScript } from '../dialog-script';
import { simulate } from '../simulate';
import { ended } from '../view';
import { resumed } from './resumed';
import { type World, world } from '../world';

const AT_AUBURY = { x: 3253, z: 3401 };
const noJournal = { text: () => null, age: () => null };
const view = (
    w: World,
    bank: Record<string, number> | null = null,
    runs: Record<string, number> = {},
    failed: Record<string, number> = {},
) =>
    planView(w.build(), {
        def: runeMysteries,
        summaries: new Map(runeMysteries.phases.map(p => [p.name, ended(runs[p.name] ?? 0, failed[p.name] ?? 0)])),
        last: null,
        bank: bank && new Map(Object.entries(bank)),
        journal: noJournal as never,
        slayer: undefined,
    });
/** The first phase whose `when` holds, as the runner picks it. */
const pick = (...args: Parameters<typeof view>) => {
    const v = view(...args);
    return runeMysteries.phases.find(p => !p.when || p.when(v))?.name;
};
const atAubury = () => world().player({ at: AT_AUBURY }).inv('Notes', 1, { id: 291 }).inv('Coins', 100);
const buys = (w: World, bank: Record<string, number>) =>
    (runeMysteries.phases.find(p => p.name === 'waterfall-runes')!.params as (v: unknown) => { buy: unknown })(
        view(w, bank),
    ).buy;

describe('rune-mysteries waterfall runes', () => {
    test('at the start, with no coins, they are taken from the bank once', () => {
        expect(pick(world())).toBe('rune-coins');
        expect(pick(world(), {}, { 'rune-coins': 1 })).toBe('duke');
        expect(pick(world(), {}, { duke: 1 })).not.toBe('rune-coins');
        expect(pick(world().quests({ waterfall: 'started' }))).toBe('duke');
    });

    test('only what the pack and the bank are short of is bought', () => {
        expect(buys(atAubury().inv('Air rune', 2), { 'Air rune': 25, 'Water rune': 1, 'Earth rune': 4 })).toEqual([
            { item: 'Earth rune', count: 2 },
            { item: 'Water rune', count: 5 },
        ]);
    });

    test('with the notes, at Aubury, they are bought before Sedridor', () => {
        expect(pick(atAubury(), {})).toBe('waterfall-runes');
    });

    test('skipped with too few coins, away from Aubury, with the runes banked, or with Waterfall begun', () => {
        const banked = { 'Air rune': 6, 'Earth rune': 6, 'Water rune': 6 };
        const poor = world().player({ at: AT_AUBURY }).inv('Notes', 1, { id: 291 }).inv('Coins', 49);
        expect(pick(poor, {}, { 'rune-coins': 1 })).toBe('sedridor-notes');
        expect(pick(atAubury().player({ at: { x: 3104, z: 9570 } }), {})).toBe('sedridor-notes');
        expect(pick(atAubury(), banked)).toBe('sedridor-notes');
        expect(pick(atAubury().quests({ waterfall: 'started' }), {})).toBe('sedridor-notes');
    });
});

const begun = () => world().quests({ runemysteries: 'started', waterfall: 'started' });

describe('rune-mysteries begun, with nothing in hand', () => {
    test('a fresh run asks Aubury for the notes, twice at most, then Sedridor once, then the Duke', () => {
        expect(pick(begun())).toBe('aubury-again');
        expect(pick(begun(), {}, { 'aubury-again': 1 })).toBe('aubury-again');
        expect(pick(begun(), {}, { 'aubury-again': 2 })).toBe('sedridor-again');
        expect(pick(begun(), {}, { 'aubury-again': 2, 'sedridor-again': 1 })).toBe('duke-again');
    });

    test('a talk cut after Sedridor took the talisman: he is asked first, being beside the bot', () => {
        const o = { quest: 'runemysteries', at: { x: 3104, z: 9570 }, done: ['waterfall'] };
        expect(resumed(runeMysteries, { ...o, failed: 'sedridor-talisman' })).toBe('sedridor-again');
        expect(resumed(runeMysteries, { ...o, failed: 'sedridor-talisman', ran: ['sedridor-again'] })).toBe(
            'aubury-again',
        );
    });

    test('a package replaced by Sedridor goes to Aubury', () => {
        const replaced = begun().inv('Research package', 1, { id: 290 });
        expect(pick(replaced, {}, { 'aubury-again': 1, 'sedridor-again': 1 })).toBe('aubury-package');
    });

    test('not before the quest has begun, nor with the talisman, the package or the notes', () => {
        expect(pick(world().quests({ waterfall: 'started' }))).toBe('duke');
        expect(pick(begun().inv('Air talisman'))).toBe('sedridor-talisman');
        expect(pick(begun().inv('Air talisman'), {}, { 'sedridor-talisman': 1 })).toBe('duke-again');
        expect(pick(begun().inv('Research package', 1, { id: 290 }))).toBe('aubury-package');
        expect(pick(begun().inv('Notes', 1, { id: 291 }))).toBe('sedridor-notes');
    });

    test('a talk that failed is made again, and one that handed the item over all the same is not', () => {
        for (const name of ['duke', 'sedridor-talisman', 'aubury-package', 'aubury-notes', 'sedridor-notes'])
            expect(runeMysteries.phases.find(p => p.name === name)).toMatchObject({ onFail: 'retry', maxFails: 3 });
        const talisman = begun().inv('Air talisman');
        expect(pick(talisman, {}, {}, { 'sedridor-talisman': 1 })).toBe('sedridor-talisman');
        const pack = begun().inv('Research package', 1, { id: 290 });
        expect(pick(pack, {}, {}, { 'aubury-package': 1 })).toBe('aubury-package');
        expect(pick(begun(), {}, {}, { 'aubury-package': 1 })).toBe('aubury-notes');
    });

    // duke_horacio.rs2: with the quest begun his one menu leads straight to the new talisman.
    test('a lost talisman is got back from the Duke with one answer', async () => {
        const menu = ['Have you any quests for me?', 'Where can I find money?'];
        const run = (name: string) =>
            simulate(talkTask, {
                params: runeMysteries.phases.find(p => p.name === name)!.params as { npc: string; choices: string[] },
                timeline: world()
                    .player({ at: { x: 3211, z: 3221, level: 1 } })
                    .npcBeside('Duke Horacio', { options: ['Talk-to'] })
                    .series(40),
                react: dialogScript([[], menu, [], null]).react,
            });
        expect((await run('duke-again')).result.status).toBe('done');
        expect((await run('duke')).result.status).toBe('failed');
    });

    test('a refusal (he opens his shop menu at any other stage) goes on to the next step', () => {
        for (const name of ['aubury-again', 'sedridor-again']) {
            const again = runeMysteries.phases.find(p => p.name === name)!;
            expect(again.onFail).toBe('continue');
            expect(again.maxFails).toBeGreaterThan(2);
        }
    });
});
