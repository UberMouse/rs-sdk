// Plague City begun again with the dialog history lost: the quest journal (elena_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import plagueCity, { bravekNear } from '../../plans/plague-city';
import type { PlanView } from '../../lib/plan';
import { slotFood } from '../../lib/food';
import { seededRng } from '../../lib/plan-literals';
import { type Effect, Game, type Learned } from '../../rehearse/game';
import { GameDriver, playPlan } from '../../rehearse/rehearse';
import elena from '../../../wiki/quest-facts/elena.json';
import type { QuestFacts } from '../../../wiki/world/quest-facts/types';
import { routeView } from '../../lib/route-view';
import { world } from '../world';
import { resumed, resumedView } from './resumed';

const EDMOND = "I've spoken to Edmond, he's asked me to help find his daughter Elena.";
const DIG = "I've spoken to Edmond about getting into West Ardougne.";
const SOFT = "I've softened the ground in Edmond's garden enough to dig.";
const CLEAR = "I've dug a tunnel into the sewers. I've managed to clear the way into West Ardougne.";
const JETHICK = `${CLEAR} I've spoken to Jethick, he thinks Elena was staying with the Rehnison Family`;
const MILLI = `${JETHICK} I've spoken to Milli about Elena, she says Elena was taken into one of the Plague Houses.`;
const BRAVEK = `${MILLI} Bravek might give me clearance if I make his Hangover Cure.`;

const GARDEN = { x: 2566, z: 3330 };
const SEWER = { x: 2530, z: 9703 };
const WEST = { x: 2533, z: 3305 };
const CURE = ['Bucket of milk', 'Chocolate dust', 'Snape grass'];

const ALL: Record<string, number> = { Rope: 1, Bucket: 4, 'Bucket of milk': 1, 'Chocolate dust': 1, 'Snape grass': 1 };
/** The kit as plague-kit packs it, but `out`. */
const kit = (...out: string[]) => Object.fromEntries(Object.entries(ALL).filter(([i]) => !out.includes(i)));
const pick = (at: { x: number; z: number }, held: string[] | Record<string, number>, journal?: string) =>
    resumed(plagueCity, { quest: 'elena', at, held, worn: ['Gas mask'], journal });

describe('plague-city begun again', () => {
    test('reads the journal first, once', () => {
        expect(pick(SEWER, [])).toBe('journal-read');
        expect(pick(GARDEN, kit(), EDMOND)).toBe('edmond-dig');
    });

    test.each([
        ['the ground is still hard', GARDEN, { ...kit(), Spade: 1 }, DIG, 'fill'],
        ['water is left over', GARDEN, { ...kit(), Bucket: 3, 'Bucket of water': 1, Spade: 1 }, DIG, 'pour'],
        ['the ground is soft', GARDEN, { ...kit('Bucket'), Spade: 1, Picture: 1 }, SOFT, 'dig'],
        ['the rope is not tied', SEWER, kit('Bucket'), `${SOFT} I've dug a tunnel into the sewers.`, 'rope'],
        ['the rope is tied', SEWER, CURE, "I've tied a rope to the sewer grill but I need help", 'edmond-sewer'],
        ['the grill is off', SEWER, ['Picture', ...CURE], CLEAR, 'pipe'],
        ['Jethick is next', WEST, ['Picture'], CLEAR, 'jethick'],
        ['the book is in the pack', WEST, ['Picture', 'Book'], JETHICK, 'rehnisons'],
        ['the book went back', WEST, ['Picture'], JETHICK, 'ted'],
        ['Ted has spoken', WEST, [], `${JETHICK} The Rehnisons' daughter Milli may have seen Elena.`, 'milli'],
        ['Milli has spoken', WEST, [], `${MILLI} I need to get access to the Plague House.`, 'house-ask'],
        ['the note is lost', WEST, CURE, BRAVEK, 'cure-milk'],
        ['the note is there', WEST, ['A scruffy note', ...CURE], BRAVEK, 'cure-milk'],
        ['Elena is free', SEWER, ['A small key'], `${BRAVEK} I've freed Elena from the Plague House.`, 'mud-pile'],
    ])('%s', (_name, at, items, journal, next) => {
        expect(pick(at, items, journal)).toBe(next);
    });

    test('a spare rope is not tied to a pipe that is open: only the pipe, busy with another player, is left', () => {
        const rope = plagueCity.phases.find(p => p.name === 'rope')!;
        const only = { ...plagueCity, phases: [rope] };
        const at = { quest: 'elena', at: SEWER, held: ['Rope'], worn: ['Gas mask'] };
        expect(resumed(only, { ...at, journal: `${SOFT} I've dug a tunnel into the sewers.` })).toBe('rope');
        expect(resumed(only, { ...at, journal: CLEAR })).toBeUndefined();
    });

    test('once clearance is needed it goes to the Clerk', () => {
        const said = `${MILLI} I need clearance from either the Head Mourner or Bravek to get into the Plague House`;
        expect(pick({ x: 2533, z: 3272 }, CURE, said)).toMatch(/clerk/);
    });
});

// Each stopped the quest for good, as nobody asks for or gives the thing where the plan went for it.
describe('a death took what the quest gives once', () => {
    const MASK = 'Alrena has given me a Gasmask to protect me from the plague.';
    const LUMBRIDGE = { x: 3222, z: 3218 };
    const GIVEN = `${BRAVEK} I've given Bravek the Hangover Cure and he has given me a warrant to enter the plague House.`;
    const PLAGUE_DOOR = { x: 2533, z: 3274 };
    const next = (
        at: { x: number; z: number },
        held: Record<string, number>,
        journal: string,
        { heard = [], ...ran }: { heard?: string[]; failed?: string; last?: string } = {},
    ) => {
        const v = resumedView(plagueCity, {
            quest: 'elena',
            at,
            held,
            worn: ['Gas mask'],
            journal: `${MASK} ${SOFT} ${journal}`,
            bank: {},
            ...ran,
        });
        v.state.recentDialogs = heard.map((text, i) => ({ text: [text], tick: i, interfaceId: 1 }));
        return plagueCity.phases.find(p => !p.when || p.when(v))?.name;
    };
    const cure = kit('Bucket', 'Rope');

    test('the Book: Ted shuts his door on the bot, and Jethick gives another for a Picture brought along', () => {
        expect(next(GARDEN, { ...cure, Spade: 1 }, JETHICK)).toBe('picture');
        expect(next(GARDEN, { ...cure, Spade: 1, Picture: 1 }, JETHICK)).toBe('dig');
        const there = { ...cure, Picture: 1 };
        // it may have gone back before the death
        expect(next(WEST, there, JETHICK)).toBe('ted');
        const shut = { heard: ["Go away. We don't want any."] };
        expect(next(WEST, there, JETHICK, shut)).toBe('jethick');
        expect(next(WEST, there, JETHICK, { failed: 'ted' })).toBe('jethick');
        expect(next(WEST, there, JETHICK, { last: 'ted' })).toBe('jethick');
        expect(next(WEST, there, MILLI, { last: 'ted' })).not.toBe('jethick');
        expect(next(WEST, { ...there, Book: 1 }, JETHICK, shut)).toBe('rehnisons');
        const back = { heard: [...shut.heard, "Thanks, I've been missing that."] };
        expect(next(WEST, there, JETHICK, back)).toBe('ted');
    });

    test('a talk with Ted ends once he sends the bot away, and not on that line when the Book is back', () => {
        const { until } = plagueCity.phases.find(p => p.name === 'ted')!;
        const after = (...heard: string[]) => {
            const v = resumedView(plagueCity, { quest: 'elena', at: WEST, journal: JETHICK });
            v.state.recentDialogs = heard.map((text, i) => ({ text: [text], tick: i, interfaceId: 1 }));
            return !!until?.(v);
        };
        const AWAY = "Go away. We don't want any.";
        expect(after(AWAY)).toBe(true);
        expect(after()).toBe(false);
        expect(after(AWAY, "Thanks, I've been missing that.")).toBe(false);
    });

    test('the note, or the cure mixed by it: the ingredients are got again and mixed without', () => {
        expect(next(LUMBRIDGE, { Coins: 300, Spade: 1 }, BRAVEK)).toMatch(/^kit-/);
        expect(next(WEST, cure, BRAVEK)).toBe('cure-milk');
        expect(next(WEST, { 'Chocolaty milk': 1, 'Snape grass': 1 }, BRAVEK)).toBe('cure-grass');
        expect(next(WEST, { 'Hangover cure': 1 }, BRAVEK)).toBe('bravek-cure');
    });

    test('the Warrant: Bravek gives another, with the key left or not', () => {
        expect(next(GARDEN, { Spade: 1 }, GIVEN)).toBe('dig');
        expect(next(WEST, {}, GIVEN)).toBe('bravek-warrant');
        expect(next(PLAGUE_DOOR, { 'A small key': 1 }, GIVEN)).toBe('bravek-warrant');
        expect(next(PLAGUE_DOOR, { 'A small key': 1, Warrant: 1 }, GIVEN)).toBe('enter-house');
        expect(next({ x: 2534, z: 3268 }, { 'A small key': 1, Warrant: 1 }, GIVEN)).toBe('stairs-down');
    });
});

describe('the kit was banked by the legs played in between', () => {
    const MASKED = `${EDMOND} Alrena has given me a Gasmask to protect me from the plague while in West Ardougne.`;
    const MINE = { x: 3003, z: 9842 };
    const FALADOR = { x: 2946, z: 3368 };
    const IDS = Object.fromEntries([...Object.keys(ALL), 'Gas mask', 'Spade', 'Picture'].map((n, i) => [n, 900 + i]));
    interface At {
        at?: { x: number; z: number };
        held?: Record<string, number>;
        bank?: Record<string, number> | null;
        journal: string;
        ran?: string[];
    }
    const HOUSE = { Spade: 1, Picture: 1 };
    const viewOf = ({
        at = GARDEN,
        held = {},
        bank = { ...ALL, 'Gas mask': 1, Coins: 500 },
        journal,
        ran = [],
    }: At) => {
        const w = Object.entries({ ...HOUSE, ...held }).reduce(
            (sum, [name, n]) => sum.inv(name, n, { id: IDS[name] ?? 990 }),
            world().player({ at }).quests({ elena: 'started' }),
        );
        const v = routeView(w.build(), bank && new Map(Object.entries(bank)));
        const count = (name: string) => (ran.includes(name) ? 1 : 0);
        return {
            ...v,
            runs: count,
            timesDone: count,
            journalSays: (_id: string, re: RegExp) => re.test(journal),
            journalAge: () => 1,
        } as PlanView;
    };
    const next = (a: At) => plagueCity.phases.find(p => !p.when || p.when(viewOf(a)))?.name;
    const taken = (a: At) => {
        const { params } = plagueCity.phases.find(p => p.name === 'kit-back')!;
        const { withdraw } = (params as (v: PlanView) => { withdraw: { item: string; count: number }[] })(viewOf(a));
        return Object.fromEntries(withdraw.filter(w => w.item).map(w => [w.item, w.count]));
    };
    const { Rope: _, Bucket: __, ...cure } = ALL;

    test.each([
        ['before the mask, with banked berries', EDMOND, { ...ALL, Dwellberries: 1 }],
        ['the water, with the mask banked as well', MASKED, { ...ALL, 'Gas mask': 1 }],
        ['the water', `${MASKED} ${DIG}`, { ...ALL, 'Gas mask': 1 }],
        ['the spade', `${MASKED} ${SOFT}`, { Rope: 1, ...cure, 'Gas mask': 1 }],
        ['the pipe', `${MASKED} ${SOFT} ${CLEAR}`, { ...cure, 'Gas mask': 1 }],
    ] as [string, string, Record<string, number>][])(
        '%s: one bank stop has all the steps ahead need',
        (_n, journal, wants) => {
            for (const at of [GARDEN, FALADOR, MINE]) expect(next({ at, journal })).toBe('kit-back');
            expect(taken({ journal, held: { Coins: 300 } })).toEqual(wants);
            // the coins only for one that has none
            expect(taken({ journal })).toEqual({ Coins: 1_000, ...wants });
        },
    );
    test("a mask that is neither held nor banked is the spare in Alrena's cupboard, once the rest of the kit is there", () => {
        const lost = (at: { x: number; z: number }, journal: string, held = ALL, ran: string[] = []) =>
            next({ at, held, bank: {}, journal: `${MASKED} ${journal}`, ran });
        for (const at of [GARDEN, FALADOR, MINE]) expect(lost(at, SOFT)).toBe('mask-search');
        expect(lost(SEWER, SOFT)).toBe('mud-pile-kit');
        expect(lost(GARDEN, `${SOFT} ${CLEAR}`, cure)).toBe('mask-search');
        expect(lost(GARDEN, SOFT, { ...cure, Coins: 300 })).toBe('kit-rope');
        // one the bank may hold is asked for there first: the cupboard gives none beside it
        expect(next({ held: ALL, bank: {}, journal: `${MASKED} ${SOFT}` })).not.toBe('kit-back');
        expect(next({ held: ALL, bank: null, journal: `${MASKED} ${SOFT}` })).toBe('kit-back');
        expect(next({ held: { ...ALL, 'Gas mask': 1 }, bank: {}, journal: `${MASKED} ${SOFT}` })).toBe('dig');
        // Elena is free: nobody needs one
        expect(lost(GARDEN, "I've freed Elena from the Plague House.")).toBe('finish');
        // Alrena has given none yet
        expect(next({ held: ALL, bank: {}, journal: EDMOND })).not.toMatch(/mask-/);
    });
    test('food comes last, in the slots the kit leaves', () => {
        const { params } = plagueCity.phases.find(p => p.name === 'kit-back')!;
        const last = (held: Record<string, number>) =>
            (params as (v: PlanView) => { withdraw: object[] })(
                viewOf({ journal: `${MASKED} ${BRAVEK}`, held }),
            ).withdraw.at(-1);
        expect(last({})).toEqual({ fill: slotFood(9), count: 5 });
        const runes = { 'Law rune': 9, 'Air rune': 9, 'Earth rune': 9, 'Water rune': 9, 'Fire rune': 9 };
        const packed = last({ ...runes, Knife: 1 }) as { count: number };
        expect(packed.count).toBe(5);
    });
    test('what the pack holds is not taken again', () => {
        const held = { Rope: 1, Bucket: 1, 'Bucket of water': 1, 'Gas mask': 1, 'Chocolate dust': 1, Coins: 300 };
        const at = { journal: `${MASKED} ${DIG}`, held };
        expect(next(at)).toBe('kit-back');
        expect(taken(at)).toEqual({ Bucket: 2, 'Bucket of milk': 1, 'Snape grass': 1 });
    });
    test('nothing is fetched for steps already done', () => {
        const GIVEN = `${MASKED} ${BRAVEK} I've given Bravek the Hangover Cure and he has given me a warrant`;
        expect(next({ at: WEST, held: { 'Gas mask': 1, Warrant: 1 }, journal: GIVEN })).toBe('enter-house');
        const soft = { journal: `${MASKED} ${SOFT}`, held: { 'Gas mask': 1, ...ALL, Bucket: 0 } };
        expect(next(soft)).toBe('dig');
        const mixed = { 'Gas mask': 1, 'Hangover cure': 1 };
        expect(next({ at: WEST, held: mixed, journal: `${MASKED} ${CLEAR} ${BRAVEK}` })).toBe('bravek-cure');
        expect(next({ journal: `${MASKED} I've freed Elena from the Plague House.` })).toBe('finish');
    });
    test('in the sewer it climbs out for the rope first', () => {
        expect(next({ at: SEWER, held: { 'Gas mask': 1, ...cure }, journal: `${MASKED} ${SOFT}` })).toBe(
            'mud-pile-kit',
        );
    });
    test('a bank not seen yet is asked once', () => {
        expect(next({ bank: null, journal: EDMOND })).toBe('kit-back');
        expect(next({ bank: null, journal: EDMOND, ran: ['kit-back'] })).not.toBe('kit-back');
    });
    test('what the bank lacks too is bought and picked', () => {
        const held = { 'Gas mask': 1, Coins: 300 };
        const journal = `${MASKED} ${DIG}`;
        const without = (...out: string[]) => next({ journal, bank: { Coins: 0 }, held: { ...held, ...kit(...out) } });
        expect(without('Bucket')).toBe('kit-buckets');
        expect(without('Bucket of milk')).toBe('kit-groceries');
        expect(without('Rope')).toBe('kit-rope');
        expect(without('Snape grass')).toBe('kit-snape');
        expect(without()).toBe('fill');
        // Heckel Funch's shop is no part of West Ardougne
        const stronghold = { x: 2493, z: 3488 };
        expect(next({ at: stronghold, journal, bank: {}, held: { ...held, ...kit('Bucket of milk') } })).toBe(
            'kit-groceries',
        );
    });
    test('left under the ground elsewhere with the kit packed, it walks to the garden', () => {
        const held = { ...ALL, 'Gas mask': 1 };
        expect(next({ at: MINE, held, journal: `${MASKED} ${DIG}` })).toBe('to-garden');
    });
});

const phase = (name: string) => plagueCity.phases.find(p => p.name === name)!;
const bravekAt = (x: number) =>
    ({
        state: { player: { worldX: 2529, worldZ: 3315 }, nearbyNpcs: [{ name: 'Bravek', x, z: 3314 }] },
    }) as unknown as PlanView;

describe('plague-city: what would end it for good', () => {
    test('a climb refused because the manhole closed hands back to the opening step', () =>
        expect(phase('manhole-down').onFail).toBe('continue'));
    test('the last talk walks into the house, where Edmond may have shut himself in', () =>
        expect(phase('finish').params).toMatchObject({ at: { x: 2572, z: 3333, tolerance: 1 } }));
    test('the Clerk is talked to only with Bravek within 7 tiles, else waited for', () => {
        expect([bravekNear(bravekAt(2536)), bravekNear(bravekAt(2537))]).toEqual([true, false]);
        expect(phase('wait-bravek').until!(bravekAt(2536))).toBe(true);
    });
});

const effect = (e: Partial<Effect>): Effect => ({
    loses: {},
    gains: {},
    off: [],
    on: [],
    levels: {},
    trains: false,
    at: { x: 0, z: 0, level: 0 },
    talks: false,
    asks: false,
    fails: null,
    said: [],
    ...e,
});
const to = (x: number, z: number) => effect({ at: { x, z, level: 0 } });

/** What no quest fact says, as recorded runs had it. */
const learned: Learned = (_task, _params, game, name) => {
    const mix = (from: string[], into: string) =>
        from.every(o => game.held.get(o))
            ? effect({ loses: Object.fromEntries(from.map(o => [o, 1])), gains: { [into]: 1 }, at: game.at })
            : null;
    switch (name) {
        case 'mask-search':
            return game.held.get('gasmask') ? null : effect({ gains: { gasmask: 1 }, at: game.at });
        case 'cure-milk':
            return mix(['bucket_milk', 'chocolate_dust'], 'chocolaty_milk');
        case 'cure-grass':
            return mix(['chocolaty_milk', 'snape_grass'], 'hangover_cure');
        case 'dig':
            return game.held.get('spade') ? to(2518, 9759) : null;
        case 'enter-house':
            return to(2533, 3271);
        case 'barrel':
            return effect({ gains: { elenakey: 1 }, at: game.at });
        case 'cell-door-a':
        case 'cell-door-b':
            return to(2540, 9672);
        case 'manhole-down':
            return to(2530, 9703);
        case 'mud-pile':
        case 'mud-pile-kit':
            return to(2566, 3331);
        default:
            return null;
    }
};

/**
 * Played to the end on the rehearsal's model, as a route starts the leg after a death: Lumbridge, nothing held, the bank
 * known, and none of the kit in it. Not modelled: a second Warrant, hits, other players.
 */
describe('from Lumbridge after a death, the bank on record', () => {
    const facts = elena as unknown as QuestFacts;
    const play = async (stage: number, coins: number) => {
        const at = { x: 3222, z: 3218, level: 0 };
        const bank = { coins, cake: 24 };
        const game = new Game(facts, { name: 'dead', at, stage, held: {}, worn: [], bank }, seededRng(1), learned);
        const run = game.run.bind(game);
        // the model takes its Search for the opening of a cupboard
        game.run = (task, p, name) => {
            if (name !== 'pipe' || !game.worn.includes('gasmask')) return run(task, p, name);
            game.at = { x: 2529, z: 3304, level: 0 };
            return null;
        };
        const phases: string[] = [];
        await playPlan(plagueCity, new GameDriver(game), {
            bank: new Map([
                ['Coins', coins],
                ['Cake', 24],
            ]),
            ended: row => phases.push(row.phase),
        });
        return {
            done: game.stage >= facts.complete,
            food: 24 - (game.bank.get('cake') ?? 0),
            visits: phases.filter(p => p === 'kit-back').length,
        };
    };
    const { quest_elena_shown_picture: book, quest_elena_spoke_to_bravek: note } = facts.stages;

    test('three visits that failed are not followed by a fourth', () => {
        const bank = { Coins: 57_000, Cake: 24 };
        const due = (runs: number) =>
            resumed(plagueCity, {
                quest: 'elena',
                at: { x: 3222, z: 3218 },
                held: {},
                worn: [],
                journal: BRAVEK,
                bank,
                fell: Array<string>(runs).fill('kit-back'),
            });
        expect(due(2)).toBe('kit-back');
        expect(due(3)).not.toBe('kit-back');
    });
    for (const [lost, stage] of [
        ['the Book', book],
        ['the note', note],
    ] as const) {
        test(`${lost}: one visit for coins and food, and the quest is done`, async () => {
            expect(await play(stage!, 57_000)).toEqual({ done: true, food: 5, visits: 1 });
        });
        test(`${lost}: too few coins in the bank as well, no visit`, async () => {
            expect((await play(stage!, 150)).visits).toBe(0);
        });
    }
});
