// Heroes' Quest begun again on either side with the dialog history lost: the journal (hero_journal.rs2) says the stage,
// the pack what is in hand, and the other account's tile whether it can be helped.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Area, inArea } from '../../lib/area';
import { PARTNER_TICKS, type PartnerItem, partnerItemId, VAIN_TICKS } from '../../lib/partner';
import main from '../../plans/heroes-quest';
import partner from '../../plans/heroes-quest-partner';
import partnerAgain from '../../plans/heroes-quest-partner-again';
import type { PlanView } from '../../lib/plan';
import type { EndedRun } from '../../lib/task';
import { XP_RATE } from '../../lib/xp-rate';
import { withQuestJournal } from '../journal';
import { simulatePlan } from '../simulate';
import { HEROES, HEROES_PARTNER } from './gang-journals';
import { type Resumed, resumed, resumedView } from './resumed';

const goods = {
    miscKey: 'misc_key',
    keyring: 'grip_keys',
    candlestick: 'petecandlestick',
} as const satisfies Record<string, PartnerItem>;
const ids: Record<string, number> = {
    ...Object.fromEntries(Object.entries(goods).map(([name, item]) => [name, partnerItemId(item)])),
    Herb: 205,
};

/** The bank as last seen: something to shoot Grip with, and nothing of the quest. */
const BOWS = { 'Maple shortbow': 1, 'Steel arrow': 60 };
const next = (
    plan: typeof main,
    at: Resumed['at'],
    held: Resumed['held'],
    journal?: string,
    more: Partial<Resumed> = {},
) => resumed(plan, { quest: 'hero', at, held, ids, journal, bank: BOWS, ...more });

const herb = (id: number, slot: number) => ({ id, name: 'Herb', count: 1, slot, optionsWithIndex: [] });
/** Whether the phase's `until` ends it there, for the partner. */
const ends = (phase: string, r: Resumed) => partner.phases.find(p => p.name === phase)!.until!(resumedView(partner, r));

const FALADOR = { x: 2965, z: 3380 };
const VARROCK = { x: 3243, z: 3384 };
const PARROT = { x: 2791, z: 3186 };
const RUNES = {
    'Law rune': 5,
    'Air rune': 50,
    'Fire rune': 5,
    'Water rune': 5,
    Coins: 500,
    'Bronze pickaxe': 1,
    Swordfish: 8,
};

/** Which of the ways to the eel are open with that pack, the armband won and the bot at the druids. */
const toTheEel = (held: Record<string, number>) => {
    const v = resumedView(main, { quest: 'hero', at: { x: 2933, z: 9849 }, held, ids, journal: HEROES.REWARDED });
    return ['to-jailer', 'eel'].filter(name => main.phases.find(p => p.name === name)!.when!(v));
};
/** A try that shot off that many Hitpoints. */
const part = (hits: number, more: Partial<EndedRun> = {}) => ({
    code: 'until',
    xpGained: { Ranged: 4 * hits * XP_RATE },
    ...more,
});
/** What a try at the slit counts, with Grip in sight there before and after it or not. */
const tried = (
    tries: number,
    ended: Partial<EndedRun>,
    { counted = [], seen = [true, true] }: { counted?: string[]; seen?: [before: boolean, after: boolean] } = {},
) => {
    const view = (sees: boolean, ran: string[]) =>
        resumedView(main, {
            quest: 'hero',
            at: { x: 2780, z: 3198 },
            npcAt: sees ? [{ name: 'Grip', x: 2777, z: 3198 }] : [],
            counted,
            ran,
        });
    return main.phases.find(p => p.name === 'grip-again')!.counts!(
        { status: 'done', code: 'kills', xpGained: { Ranged: 100 * XP_RATE }, ...ended } as EndedRun,
        view(seen[0], []),
        view(seen[1], Array<string>(tries).fill('grip-again')),
    );
};
/** Whether that try was the last for its wait. */
const over = (...of: Parameters<typeof tried>) => tried(...of).includes('grip-over');

describe('heroes-quest begun again', () => {
    const { JOINED, TO_ALFONSE, TO_CHARLIE, TO_GRIP, GRIP_DEAD, REWARDED } = HEROES;

    const OUT = {
        ...RUNES,
        'Bronze pickaxe': 0,
        Swordfish: 0,
        'Ice gloves': 1,
        'Fishing bait': 1,
        'Fishing rod': 1,
        'Blamish snail slime': 1,
    };
    const FEATHER = { ...OUT, 'Fire feather': 1 };
    const ARMED = { ...FEATHER, 'Maple shortbow': 1, 'Steel arrow': 1 };
    const HOME = { ...FEATHER, "Thieves' armband": 1, 'Rune scimitar': 1, 'Dragonfire shield': 1 };
    const SLIT = { x: 2780, z: 3198 };

    test.each([
        ['nothing read yet', FALADOR, RUNES, undefined, 'journal-read'],
        ['begun, no gloves', FALADOR, RUNES, JOINED, 'rock-slide'],
        ['on the first mountain ledge', { x: 2841, z: 3516 }, RUNES, JOINED, 'ice-down-1'],
        ['in the first cave', { x: 2848, z: 9914 }, RUNES, JOINED, 'ice-up-1'],
        ['on the second ledge', { x: 2824, z: 3507 }, RUNES, JOINED, 'ice-down-2'],
        ['in the second cave', { x: 2827, z: 9911 }, RUNES, JOINED, 'ice-up-2'],
        ['on the third ledge', { x: 2857, z: 3517 }, RUNES, JOINED, 'ice-down-3'],
        ['in the queen’s cave', { x: 2860, z: 9919 }, RUNES, JOINED, 'ice-queen'],
        ['the gloves are taken', { x: 2866, z: 9953 }, { ...RUNES, 'Ice gloves': 1 }, JOINED, 'out-of-ice-cave'],
        ['Straven next', VARROCK, { ...RUNES, 'Ice gloves': 1 }, JOINED, 'hideout-down'],
        ['told by Straven, below', { x: 3246, z: 9779 }, OUT, TO_ALFONSE, 'hideout-up'],
        ['armed: nothing of it may go to Entrana', VARROCK, { ...OUT, 'Rune scimitar': 1 }, TO_ALFONSE, 'stash'],
        [
            'no slime yet',
            FALADOR,
            { ...RUNES, Swordfish: 0, 'Bronze pickaxe': 0, 'Ice gloves': 1 },
            TO_ALFONSE,
            'tackle',
        ],
        ['ready for Entrana', FALADOR, OUT, TO_ALFONSE, 'entrana-out'],
        ['on Entrana', { x: 2834, z: 3335 }, OUT, TO_ALFONSE, 'gloves-on'],
        ['the feather is held', { x: 2847, z: 3386 }, FEATHER, TO_ALFONSE, 'to-ardougne-bank'],
        ['in the restaurant', PARROT, ARMED, TO_ALFONSE, 'alfonse'],
        ['the key is needed', PARROT, ARMED, TO_CHARLIE, 'take-key'],
        ['the key is held', PARROT, { ...ARMED, miscKey: 1 }, TO_CHARLIE, 'kitchen-in'],
        ['in the kitchen', { x: 2789, z: 3191 }, { ...ARMED, miscKey: 1 }, TO_CHARLIE, 'charlie'],
        ['Charlie has talked', { x: 2789, z: 3191 }, { ...ARMED, miscKey: 1 }, TO_GRIP, 'panel'],
        ['the key was lost in the kitchen', { x: 2789, z: 3191 }, ARMED, TO_GRIP, 'kitchen-out'],
        ['behind the panel', { x: 2786, z: 3190 }, { ...ARMED, miscKey: 1 }, TO_GRIP, 'store-room'],
        ['the key was lost behind it', { x: 2786, z: 3190 }, ARMED, TO_GRIP, 'panel-back'],
        ['in the store room', { x: 2781, z: 3197 }, { ...ARMED, miscKey: 1 }, TO_GRIP, 'bow-on'],
        ['Grip is dead', SLIT, { ...ARMED, miscKey: 1 }, GRIP_DEAD, 'panel-back'],
        ['waits for the candlestick', PARROT, ARMED, GRIP_DEAD, 'candlestick'],
        ['the candlestick is held', PARROT, { ...ARMED, candlestick: 1 }, GRIP_DEAD, 'cast-varrock'],
        ['the armband, no sword', VARROCK, { ...FEATHER, "Thieves' armband": 1 }, REWARDED, 'gear'],
        ['the armband was lost', VARROCK, FEATHER, REWARDED, 'hideout-down'],
        ['to Taverley', FALADOR, HOME, REWARDED, 'to-taverley'],
        ['all three', { x: 2889, z: 9767 }, { ...HOME, 'Lava eel': 1 }, REWARDED, 'cast-falador'],
        ['all three, there', { x: 2903, z: 3508 }, { ...HOME, 'Lava eel': 1 }, REWARDED, 'achietties-finish'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(main, at, held, journal)).toBe(phase);
    });

    test('into the ice only with food, in armour', () => {
        const hungry = { ...RUNES, Swordfish: 2 };
        expect(next(main, FALADOR, hungry, JOINED)).toBe('ice-food');
        // nothing there: he does the rest, and the plan ends at `no-food`
        expect(next(main, FALADOR, hungry, JOINED, { ran: ['ice-food'] })).toBe('cast-varrock');
        expect(next(main, FALADOR, { ...RUNES, 'Adamant platebody': 1 }, JOINED)).toBe('Adamant platebody for the ice');
        // eaten on the way: he goes on
        expect(next(main, { x: 2841, z: 3516 }, hungry, JOINED)).toBe('ice-down-1');
    });

    test('a harralander brought along, not identified, is kept at every bank stop', () => {
        const v = resumedView(main, { quest: 'hero', at: VARROCK, held: { ...OUT, Herb: 1 }, journal: TO_ALFONSE });
        for (const name of ['stash', 'gear']) {
            const p = main.phases.find(x => x.name === name)!;
            const params = (typeof p.params === 'function' ? p.params(v) : p.params) as { depositAllExcept: string[] };
            expect(params.depositAllExcept).toContain('Herb');
        }
        // nothing of it is a weapon, so the way to Entrana is open
        expect(next(main, FALADOR, { ...OUT, Herb: 1 }, TO_ALFONSE)).toBe('entrana-out');
    });

    test('he shoots only from the tile at the slit', () => {
        const more = { worn: ['Maple shortbow', 'Steel arrow'] };
        expect(next(main, { x: 2780, z: 3197 }, { 'Fire feather': 1, miscKey: 1 }, TO_GRIP, more)).toBe('to-slit');
        expect(next(main, SLIT, { 'Fire feather': 1, miscKey: 1 }, TO_GRIP, more)).toBe('grip');
    });

    // The partner leaves a keyring he is not sure of, and one nobody took is gone in 200 ticks.
    test('no candlestick came: back to the slit until a kill of its own', () => {
        const pack = { 'Fire feather': 1, miscKey: 1 };
        const missed = { worn: ['Maple shortbow', 'Steel arrow'], counted: ['no-candlestick'] };
        const shot = { ...missed, ran: ['grip-again'], counted: ['no-candlestick', 'grip-over'] };
        expect(next(main, PARROT, pack, GRIP_DEAD, missed)).toBe('kitchen-in');
        expect(next(main, { x: 2789, z: 3191 }, pack, GRIP_DEAD, missed)).toBe('panel');
        expect(next(main, { x: 2786, z: 3190 }, pack, GRIP_DEAD, missed)).toBe('store-room');
        expect(next(main, SLIT, pack, GRIP_DEAD, missed)).toBe('grip-again');
        // a try that did not kill him: once more
        expect(next(main, SLIT, pack, GRIP_DEAD, { ...missed, ran: ['grip-again'] })).toBe('grip-again');
        expect(next(main, SLIT, pack, GRIP_DEAD, shot)).toBe('panel-back');
        expect(next(main, { x: 2789, z: 3191 }, pack, GRIP_DEAD, shot)).toBe('kitchen-out');
        expect(next(main, PARROT, pack, GRIP_DEAD, shot)).toBe('candlestick');
        // without the key there is no way to the slit: it asks for one, and after that in vain for a candlestick again
        const keyless = { 'Fire feather': 1 };
        const asked = { ...missed, counted: ['no-candlestick', 'no-key'] };
        expect(next(main, PARROT, keyless, GRIP_DEAD, missed)).toBe('take-key');
        expect(next(main, PARROT, keyless, GRIP_DEAD, asked)).toBe('candlestick');
        const twice = { ...missed, counted: [...asked.counted, 'no-candlestick'] };
        expect(next(main, PARROT, keyless, GRIP_DEAD, twice)).toBe('take-key');
        expect(next(main, PARROT, pack, GRIP_DEAD, twice)).toBe('kitchen-in');
    });

    test('a full pack is not a candlestick that did not come: room is made by the bank', () => {
        const junk = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`Junk ${i}`, 1]));
        const pack = { ...RUNES, 'Lava eel': 1, Swordfish: 2, 'Bronze pickaxe': 0, 'Fire feather': 1, miscKey: 1 };
        const full = { ...junk, ...pack };
        const v = resumedView(main, { quest: 'hero', at: PARROT, held: full, ids });
        expect(v.free).toBe(0);
        expect(next(main, PARROT, full, GRIP_DEAD)).toBe('back-for-room');
        const there = { x: 2661, z: 3300 };
        expect(next(main, there, full, GRIP_DEAD)).toBe('bank-room');
        const { params } = main.phases.find(p => p.name === 'bank-room')!;
        const { depositAllExcept: kept } = params as { depositAllExcept: string[] };
        for (const name of ['Coins', 'Law rune', 'Miscellaneous key', 'Fire feather']) expect(kept).toContain(name);
        // twice at the bank and still no room: it waits where it is
        expect(next(main, PARROT, full, GRIP_DEAD, { ran: ['bank-room', 'bank-room'] })).toBe('candlestick');
        const { counts } = main.phases.find(p => p.name === 'candlestick')!;
        expect(counts!({ status: 'failed', code: 'pack-full' } as EndedRun, v)).toEqual([]);
        expect(counts!({ status: 'failed', code: 'no-partner' } as EndedRun, v)).toEqual(['no-candlestick']);
    });

    // The partner takes a keyring for ours once the bot has left the store room.
    describe('leaves the slit', () => {
        const pack = { 'Fire feather': 1, miscKey: 1 };
        const bow = { worn: ['Maple shortbow', 'Steel arrow'] };
        const ground = [{ name: "Grips' keyring", id: partnerItemId('grip_keys'), x: 2777, z: 3198 }];
        const grip = main.phases.find(p => p.name === 'grip-again')!;
        const after = (ended: Partial<EndedRun>) =>
            grip.counts!(
                { status: 'done', code: 'kills', xpGained: { Ranged: 100 * XP_RATE }, ...ended } as EndedRun,
                resumedView(main, { quest: 'hero', at: SLIT, held: pack, ids, journal: GRIP_DEAD, ...bow }),
                resumedView(main, {
                    quest: 'hero',
                    at: SLIT,
                    held: pack,
                    ids,
                    journal: GRIP_DEAD,
                    ...bow,
                    ran: ['grip-again'],
                }),
            );
        const then = (more: Partial<Resumed>) => next(main, SLIT, pack, GRIP_DEAD, { ...bow, ...more });

        test('one wait is good for twelve tries, or for the one that kills him', () => {
            expect([over(1, {}), over(5, {})]).toEqual([true, true]);
            const missed = { code: 'until', xpGained: {} };
            expect([over(1, missed), over(11, missed), over(12, missed), over(13, missed)]).toEqual([
                false,
                false,
                true,
                false,
            ]);
        });

        test('once the stage says the first shot killed Grip, not while it does not', () => {
            expect(then({ ran: ['grip'], ground })).toBe('panel-back');
            expect(next(main, SLIT, pack, TO_GRIP, { ...bow, ran: ['grip'], ground })).toBe('grip');
        });
        test('after a later shot only when all of his Hitpoints were its own', () => {
            const ran = ['grip', 'grip-again'];
            expect(then({ ran, ground, counted: after({}) })).toBe('panel-back');
            for (const not of [
                after({ xpGained: { Ranged: 99 * XP_RATE } }),
                after({ code: 'time-up' }),
                after({ status: 'failed' }),
            ])
                expect(then({ ran, ground, counted: not })).toBe('stay-at-slit');
        });
        // The bot is drawn off the slit and shoots on: three tries for one Grip.
        test('his Hitpoints are added up over the tries, for as long as it is the same Grip', () => {
            const two = [...tried(1, part(10)), ...tried(2, part(8))];
            expect(two).not.toContain('grip-over');
            expect(over(3, part(7, { code: 'kills' }), { counted: two })).toBe(true);
            expect(over(3, part(6, { code: 'kills' }), { counted: two })).toBe(false);
            // another player's shot felled that one, and this is the next
            expect(over(3, part(7, { code: 'kills' }), { counted: two, seen: [false, true] })).toBe(false);
            const gone = [...tried(1, part(10)), ...tried(2, part(8), { seen: [true, false] })];
            expect(over(3, part(7, { code: 'kills' }), { counted: gone })).toBe(false);
            // that one alone from its first Hitpoint on
            const second = [...gone, ...tried(3, part(20), { counted: gone, seen: [false, true] })];
            expect(over(4, part(5, { code: 'kills' }), { counted: second })).toBe(true);
        });
        test('begun again there: not beside a keyring, nor while Grip fights or falls', () => {
            const gripAt = { name: 'Grip', x: 2777, z: 3198 };
            expect(then({ ground })).toBe('stay-at-slit');
            expect(then({ npcAt: [{ ...gripAt, inCombat: true }] })).toBe('stay-at-slit');
            expect(then({ npcAt: [gripAt] })).toBe('panel-back');
            expect(then({})).toBe('panel-back');
        });
    });

    // At z 3197 he is out of line: the server walks the bot off the slit instead of shooting.
    test('he shoots at Grip only on the row of the slit', () => {
        const { area } = main.phases.find(p => p.name === 'grip')!.params as { area: Area };
        const at = (x: number, z: number) => inArea(area, { x, z });
        expect([at(2777, 3198), at(2774, 3198), at(SLIT.x, SLIT.z)]).toEqual([true, true, true]);
        expect([at(2777, 3197), at(2777, 3194), at(2774, 3192)]).toEqual([false, false, false]);
    });

    describe('the eel, in Taverley Dungeon', () => {
        const worn = { worn: ['Rune scimitar'] };
        const DRUIDS = { x: 2933, z: 9849 };
        const EELS = { x: 2889, z: 9767 };
        const held = { ...FEATHER, "Thieves' armband": 1, 'Vial of water': 1 };
        const rodless = {
            'Fire feather': 1,
            "Thieves' armband": 1,
            'Vial of water': 1,
            'Fishing bait': 1,
            'Fishing rod': 1,
            'Blamish snail slime': 1,
        };
        const rodReady = { 'Fire feather': 1, "Thieves' armband": 1, 'Fishing bait': 1, 'Oily fishing rod': 1 };
        test.each([
            ['no herb yet', DRUIDS, held, 'druids'],
            ['no vial either', DRUIDS, { ...held, 'Vial of water': 0 }, 'druids-vial'],
            ['a harralander, unidentified', DRUIDS, { ...held, Herb: 1 }, 'identify'],
            ['a harralander', DRUIDS, { ...held, Harralander: 1 }, 'potion'],
            ['a harralander, the vial lost', DRUIDS, { ...held, Harralander: 1, 'Vial of water': 0 }, 'druids-vial'],
            ['the potion', DRUIDS, { ...held, 'Unfinished potion': 1 }, 'oil'],
            ['the oil', DRUIDS, { ...held, 'Blamish oil': 1 }, 'oil-rod'],
            ['the rod, no key', DRUIDS, rodReady, 'to-jailer'],
            ['the jail key', { x: 2931, z: 9693 }, { ...rodReady, 'Jail key': 1 }, 'door'],
            ['the dusty key', { x: 2925, z: 9700 }, { ...rodReady, 'Dusty key': 1 }, 'eel'],
            ['a raw eel', EELS, { ...rodReady, 'Raw lava eel': 1, Tinderbox: 1, Logs: 1 }, 'fire'],
        ])('%s', (_name, at, pack, phase) => {
            expect(next(main, at, pack, REWARDED, worn)).toBe(phase);
        });
        test('nothing to light the fire with: the range in Varrock', () => {
            const raw = { ...RUNES, ...rodReady, 'Raw lava eel': 1, Tinderbox: 1 };
            expect(next(main, EELS, raw, REWARDED, worn)).toBe('cast-to-range');
            expect(next(main, VARROCK, raw, REWARDED, worn)).toBe('cook-range');
        });
        test('only a harralander is identified; the others go when the pack is full', () => {
            const other = { ...worn, ids: { ...ids, Herb: 199 } };
            expect(next(main, DRUIDS, { ...held, Herb: 1 }, REWARDED, other)).toBe('druids');
            expect(next(main, DRUIDS, { ...rodless, Herb: 21 }, REWARDED, other)).toBe('room');
        });
        test('a pack full of other things is emptied of what he can spare, never of what he needs', () => {
            const clean = { ...rodless, 'Vial of water': 0, Harralander: 3, 'Guam leaf': 1, Tinderbox: 2, Logs: 1 };
            const room = main.phases.find(p => p.name === 'room')!;
            const drops = (pack: Record<string, number>) => {
                const v = resumedView(main, { quest: 'hero', at: DRUIDS, held: pack, ids, journal: REWARDED, ...worn });
                const { drop } = (room.params as (v: PlanView) => { drop: { item: string; count: number }[] })(v);
                return drop.map(d => `${d.item} ${d.count}`);
            };
            const full = { ...clean, Swordfish: 15 };
            expect(next(main, DRUIDS, full, REWARDED, worn)).toBe('room');
            expect(drops(full).sort()).toEqual(['^Guam leaf$ 1', '^Harralander$ 2', '^Tinderbox$ 1']);
            expect(drops({ ...clean, 'Guam leaf': 0, Harralander: 1, Tinderbox: 1, Swordfish: 5 })).toEqual([
                '^Swordfish$ 1',
            ]);
            expect(drops({ ...clean, 'Guam leaf': 0, Harralander: 1, Tinderbox: 1, Swordfish: 4 })).toEqual([]);
        });
        test('without the oily rod he goes neither for the key nor to the eel', () => {
            expect(toTheEel(rodless)).toEqual([]);
            expect(toTheEel({ ...rodless, 'Dusty key': 1 })).toEqual([]);
            expect(toTheEel(rodReady)).toContain('to-jailer');
            expect(toTheEel({ ...rodReady, 'Dusty key': 1 })).toEqual(['eel']);
        });
        test('every kind of the others is dropped, each by its id', async () => {
            const { state } = resumedView(main, { quest: 'hero', at: DRUIDS, held: rodless, ...worn });
            const kinds = [199, 201, 199, 207].map((id, i) => herb(id, 20 + i));
            const full = { ...state, inventory: [...state.inventory, ...kinds] };
            const drop = main.phases.find(p => p.name === 'room')!;
            const plan = {
                ...main,
                until: undefined,
                requires: undefined,
                phases: [{ ...drop, when: undefined, once: true }],
            };
            const r = await simulatePlan(plan as never, { timeline: [full as never] });
            expect(r.result.reason).not.toContain('several');
            const sent = r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
            expect(sent.filter(x => x === 'drop Herb')).toHaveLength(4);
        });
    });
});

/** The dead ends that hold. */
const ending = (plan: typeof main, r: Omit<Resumed, 'quest'>) => {
    const v = resumedView(plan, { quest: 'hero', ids, ...r });
    return Object.entries(plan.deadEnds ?? {}).flatMap(([name, holds]) => (holds(v) ? [name] : []));
};

describe('dead ends', () => {
    const without = (item: string) => ({ ...RUNES, [item]: 0 });
    const { JOINED, TO_GRIP } = HEROES;
    const SHOT = { ...RUNES, 'Ice gloves': 1, 'Fire feather': 1, 'Maple shortbow': 1, 'Steel arrow': 60 };
    test.each<[string, Resumed['held'], string, string[]]>([
        ['all there', RUNES, JOINED, []],
        ['no way back from the ice', without('Law rune'), JOINED, ['no-runes']],
        ['no pickaxe', without('Bronze pickaxe'), JOINED, ['no-pickaxe']],
        ['no food for the ice', without('Swordfish'), JOINED, ['no-food']],
        ['a bow for Grip', SHOT, TO_GRIP, []],
        ['no bow for Grip', { ...SHOT, 'Maple shortbow': 0 }, TO_GRIP, ['no-bow']],
        ['no fare', { ...SHOT, Coins: 0 }, TO_GRIP, ['no-coins']],
    ])('%s', (_name, held, journal, names) => {
        expect(ending(main, { at: FALADOR, held, journal })).toEqual(names);
    });
});

describe('heroes-quest-partner begun again', () => {
    const { KATRINE, TO_GRUBOR, TO_GARV, TO_GRIP, DEPUTY, LOOTED } = HEROES_PARTNER;

    const worn = ['Black full helm', 'Black platebody', 'Black platelegs'];
    const HALL = { x: 2774, z: 3190 };
    const GRIP = { name: 'Grip', x: 2774, z: 3192 };
    const TREASURY = { x: 2765, z: 3197 };

    // Given away, his own candlestick would cost Grip once more.
    test.each([
        ['the chest looted, one candlestick left', LOOTED, 1],
        ['the chest looted, two', LOOTED, 2],
        ['before the chest', DEPUTY, 0],
    ])('the plan for another candlestick refuses without his armband: %s', async (_name, journal, candlestick) => {
        const held = { ...RUNES, candlestick };
        const at = { quest: 'hero', at: PARROT, held, ids, worn, journal };
        const { state } = resumedView(partnerAgain, at);
        const r = await simulatePlan(partnerAgain, { timeline: [withQuestJournal(state, 'hero', [journal]), state] });
        expect(r.runs.map(x => x.phase).filter(name => name !== 'journal-read')).toEqual([]);
        expect(r.result.deadEnd).toBe('run heroes-quest-partner first');
        expect(
            resumed(partnerAgain, { ...at, journal: HEROES_PARTNER.REWARDED, held: { ...held, candlestick: 1 } }),
        ).toBe('give-candlestick');
    });

    // The other's plan may begin a vain wait and the way later.
    test('the main account waits longer for its key than the partner may wait in vain before it', () => {
        const key = main.phases.find(p => p.name === 'take-key')!;
        const { waitTicks } = key.params as { waitTicks: number };
        expect(waitTicks * key.maxFails!).toBe(PARTNER_TICKS);
        expect(PARTNER_TICKS).toBeGreaterThanOrEqual(VAIN_TICKS + 2700 + 600);
    });

    test.each([
        ['nothing read yet', FALADOR, {}, undefined, 'journal-read'],
        ['Katrine next, far away', FALADOR, RUNES, KATRINE, 'to-katrine'],
        ['Katrine next', VARROCK, RUNES, KATRINE, 'katrine-start'],
        ['to Brimhaven', VARROCK, RUNES, TO_GRUBOR, 'to-ardougne'],
        ['at the hideout', PARROT, {}, TO_GRUBOR, 'grubor'],
        ['the papers were lost', PARROT, {}, TO_GARV, 'hideout-in'],
        ['the papers were lost, in the hideout', { x: 2806, z: 3174 }, {}, TO_GARV, 'trobert'],
        ['to Garv', PARROT, { 'Id papers': 1 }, TO_GARV, 'garv'],
        ['to Grip', PARROT, { 'Id papers': 1 }, TO_GRIP, 'garv-in'],
        ['before Grip', HALL, { 'Id papers': 1 }, TO_GRIP, 'grip-papers'],
        ['the key is held', HALL, { miscKey: 1 }, DEPUTY, 'garv-out'],
        ['the key is held, outside', PARROT, { miscKey: 1 }, DEPUTY, 'give-key'],
        ['the keyring is held', HALL, { keyring: 1 }, DEPUTY, 'treasury-in'],
        ['in the treasure room', TREASURY, { keyring: 1 }, DEPUTY, 'chest'],
        ['the candlesticks are held', TREASURY, { candlestick: 2 }, LOOTED, 'treasury-out'],
        ['one to give', PARROT, { candlestick: 2 }, LOOTED, 'give-candlestick'],
        ['his own to Katrine', PARROT, { ...RUNES, candlestick: 1 }, LOOTED, 'to-katrine'],
        ['before Katrine', VARROCK, { ...RUNES, candlestick: 1 }, LOOTED, 'katrine'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(partner, at, held, journal, { worn, npcAt: [GRIP] })).toBe(phase);
    });
    test('Grip is dead, by whoever: he is waited for', () => {
        expect(next(partner, HALL, { 'Id papers': 1 }, TO_GRIP, { worn })).toBe('grip-back');
        expect(next(partner, HALL, {}, DEPUTY, { worn })).toBe('grip-back');
        const more = { worn, npcAt: [GRIP], last: 'grip-back', ran: ['give-key'] };
        expect(next(partner, HALL, {}, DEPUTY, more)).toBe('grip-key');
    });

    // Opening the cabinet while Grip fights sends him back to his post, unhurt again.
    describe('the cabinet', () => {
        const at = { x: 2776, z: 3197 };
        let before: string | undefined;
        beforeAll(() => {
            before = process.env.RS_PARTNER;
            process.env.RS_PARTNER = 'mainbot';
        });
        afterAll(() => {
            if (before === undefined) delete process.env.RS_PARTNER;
            else process.env.RS_PARTNER = before;
        });
        const lure = (player: { x: number; z: number }, grip: object, name = 'Mainbot') =>
            next(partner, at, {}, DEPUTY, {
                worn,
                ran: ['give-key'],
                players: [{ name, ...player }],
                npcAt: [grip as never],
            });
        const POST = { name: 'Grip', x: 2774, z: 3192 };
        test('he calls Grip once the main account stands at the slit', () => {
            expect(lure({ x: 2780, z: 3198 }, POST)).toBe('cabinet');
            expect(lure({ x: 2780, z: 3197 }, POST)).toBe('wait-for-shot');
        });
        test('not while Grip is there or fights', () => {
            expect(lure({ x: 2780, z: 3198 }, { ...POST, x: 2777, z: 3198 })).toBe('wait-for-shot');
            expect(lure({ x: 2780, z: 3198 }, { ...POST, inCombat: true })).toBe('wait-for-shot');
        });
        // The guard who answered stands still while he does, on Grip's way too: only stepping off frees that way.
        describe('a lure that failed', () => {
            const GUARDS = [
                { name: 'Pirate Guard', x: 2777, z: 3197 },
                { name: 'Pirate Guard', x: 2779, z: 3194 },
            ];
            const seen = (more: Partial<Resumed>, guards = GUARDS, grip = POST): Resumed => ({
                quest: 'hero',
                at,
                held: {},
                ids,
                journal: DEPUTY,
                worn,
                players: [{ name: 'Mainbot', x: 2780, z: 3198 }],
                npcAt: [grip, ...guards],
                ...more,
            });
            test('he steps off, waits for the way to clear, and calls Grip again', () => {
                for (const failed of ['grip-comes', 'cabinet'])
                    expect(resumed(partner, seen({ failed, ran: ['cabinet'] }))).toBe('step-off');
                expect(resumed(partner, seen({ last: 'step-off' }))).toBe('way-clears');
                expect(resumed(partner, seen({ last: 'way-clears' }))).toBe('cabinet');
            });
            test('after each lure he looks whether Grip comes', () => {
                expect(resumed(partner, seen({ last: 'cabinet' }))).toBe('grip-comes');
                expect(ends('grip-comes', seen({}))).toBe(false);
                expect(ends('grip-comes', seen({}, GUARDS, { ...POST, x: 2777, z: 3198 }))).toBe(true);
            });
            test('the way is clear when nobody stands on it, wherever Grip starts, and a guard is near to answer', () => {
                const clear = (guards: { x: number; z: number }[], grip = POST) =>
                    ends(
                        'way-clears',
                        seen(
                            {},
                            guards.map(g => ({ name: 'Pirate Guard', ...g })),
                            grip,
                        ),
                    );
                expect(clear([{ x: 2776, z: 3198 }])).toBe(true);
                expect(clear([{ x: 2777, z: 3197 }])).toBe(false);
                expect(clear([{ x: 2777, z: 3198 }])).toBe(false);
                // beside a diagonal step
                expect(clear([{ x: 2777, z: 3194 }])).toBe(false);
                // Grip boxed in behind the cabinet
                const boxed = { ...POST, z: 3197 };
                expect(clear([{ x: 2775, z: 3198 }], boxed)).toBe(false);
                expect(clear([{ x: 2775, z: 3198 }])).toBe(true);
                expect(clear([])).toBe(false);
                expect(clear([{ x: 2765, z: 3192 }])).toBe(false);
            });
            test('five lures that worked and killed nobody: he steps off as well', () => {
                const counted = Array.from({ length: 5 }, () => 'lured-0');
                expect(resumed(partner, seen({ counted: counted.slice(1) }))).toBe('cabinet');
                expect(resumed(partner, seen({ counted }))).toBe('step-off');
                expect(resumed(partner, seen({ counted, ran: ['step-off'] }))).toBe('cabinet');
            });
            test('hundreds of failed lures in a row do not end the plan', async () => {
                const { state } = resumedView(partner, seen({ ran: ['give-key'] }));
                const read = withQuestJournal(state, 'hero', [DEPUTY]);
                const only = ['cabinet', 'grip-comes', 'step-off', 'way-clears'];
                const plan = {
                    ...partner,
                    phases: partner.phases.filter(p => only.includes(p.name)),
                };
                const r = await simulatePlan(plan, { timeline: [read, state] });
                expect(r.runs.filter(x => x.phase === 'cabinet').length).toBeGreaterThan(400);
            }, 30_000);
        });
        test('not for a stranger at the slit', () => {
            expect(lure({ x: 2780, z: 3198 }, POST, 'Somebody')).toBe('wait-for-shot');
        });

        // Grip's keyring appears for everyone, and nothing the client shows says who killed him. The main account leaves
        // the store room only for a kill of its own.
        describe('the keyring', () => {
            const AT_SLIT = { x: 2780, z: 3198 };
            const GARDEN = { x: 2784, z: 3191 };
            const KEYRING = { name: "Grips' keyring", id: partnerItemId('grip_keys'), x: 2777, z: 3198 };
            const LURED = ['give-key', 'cabinet'];
            interface Sight {
                /** Where the main account is seen; null when it is not. */
                mainAt?: { x: number; z: number } | null;
                keyrings?: number;
                others?: { name: string; x: number; z: number }[];
            }
            /** Plays the sights, one phase run from each to the next, and says what each selection chooses. */
            const play = (sights: Sight[], ran = LURED) => {
                let counted: string[] = [];
                const runs = [...ran];
                const seeing = ({ mainAt = AT_SLIT, keyrings = 1, others = [] }: Sight): Resumed => ({
                    quest: 'hero',
                    at,
                    held: {},
                    ids,
                    journal: DEPUTY,
                    worn,
                    ran: runs,
                    counted,
                    players: [...(mainAt ? [{ name: 'Mainbot', ...mainAt }] : []), ...others],
                    ground: Array.from({ length: keyrings }, () => KEYRING),
                });
                return sights.map((sight, i) => {
                    const chosen = resumed(partner, seeing(sight));
                    const after = sights[i + 1];
                    const { counts } = partner.phases.find(p => p.name === chosen)!;
                    if (after && counts) {
                        const v = resumedView(partner, seeing(sight));
                        runs.push(chosen!);
                        counted = counts({ status: 'done' } as EndedRun, v, resumedView(partner, seeing(after)));
                    }
                    return chosen;
                });
            };
            const none = { keyrings: 0 };

            test('is watched while the main account stands at the slit, and taken once it has left', () => {
                expect(play([none, {}, { mainAt: GARDEN }])).toEqual(['wait-for-shot', 'watch-keyring', 'keyring']);
                expect(play([none, {}, { mainAt: PARROT }]).at(-1)).toBe('keyring');
            });
            test('that shows between two phases is taken all the same', () => {
                expect(play([{}, { mainAt: GARDEN }])).toEqual(['watch-keyring', 'keyring']);
            });
            test('is taken when the main account left between two phases', () => {
                // seen with it at the end of one run, gone by the next selection
                const seen = play([none, {}]);
                expect(seen).toEqual(['wait-for-shot', 'watch-keyring']);
                const nth = '1-0-0-0-1-0-0';
                const left = { players: [{ name: 'Mainbot', ...GARDEN }], ground: [KEYRING] };
                const ran = [...LURED, 'wait-for-shot'];
                expect(next(partner, at, {}, DEPUTY, { worn, ran, ...left, counted: [`keyring-seen-${nth}`] })).toBe(
                    'keyring',
                );
                expect(next(partner, at, {}, DEPUTY, { worn, ran, ...left })).toBe('leave-keyring');
            });
            test('is still ours when a try to pick it up fails and the main account is out of sight', () => {
                expect(play([{}, { mainAt: GARDEN }, { mainAt: null }]).slice(1)).toEqual(['keyring', 'keyring']);
            });
            test('of a stranger who shot and was gone before it fell is left: the main account stays', () => {
                expect(play([none, {}, {}, none])).toEqual([
                    'wait-for-shot',
                    'watch-keyring',
                    'watch-keyring',
                    'wait-for-shot',
                ]);
                const stranger = [{ name: 'Somebody', ...AT_SLIT }];
                expect(play([{ others: stranger }, { others: [{ name: 'Somebody', ...GARDEN }] }])).toEqual([
                    'watch-keyring',
                    'watch-keyring',
                ]);
            });
            test('is left when a second one lies beside it, and when the main account was never seen with it', () => {
                expect(play([{}, { keyrings: 2, mainAt: GARDEN }, { mainAt: GARDEN }])).toEqual([
                    'watch-keyring',
                    'leave-keyring',
                    'leave-keyring',
                ]);
                expect(play([none, { mainAt: GARDEN }])).toEqual(['wait-for-shot', 'leave-keyring']);
                expect(play([{ mainAt: null }])).toEqual(['leave-keyring']);
            });
            test('is left when this run has not called Grip', () => {
                expect(play([{}, { mainAt: GARDEN }], ['give-key'])).toEqual(['leave-keyring', 'leave-keyring']);
            });
            test('that comes after the next lure is judged anew', () => {
                const players = [{ name: 'Mainbot', ...GARDEN }];
                const more = { worn, ground: [KEYRING], players, counted: ['keyring-ours-1-0-0-0-0-0-0'] };
                expect(next(partner, at, {}, DEPUTY, { ...more, ran: LURED })).toBe('keyring');
                expect(next(partner, at, {}, DEPUTY, { ...more, ran: [...LURED, 'wait-for-shot'] })).toBe(
                    'leave-keyring',
                );
            });
            test('gone, he calls Grip again', () => {
                const npcAt = [{ name: 'Grip', x: 2774, z: 3192 }];
                const players = [{ name: 'Mainbot', ...AT_SLIT }];
                expect(next(partner, at, {}, DEPUTY, { worn, npcAt, players, ran: LURED })).toBe('cabinet');
            });
        });

        // It has the key, and goes offline somewhere else: the partner sees neither it nor anything else to do.
        test('he waits for a main account gone with the key for as long as he waits with it', async () => {
            const here = { quest: 'hero', at, held: {}, ids, worn, journal: DEPUTY, npcAt: [GRIP] };
            const state = resumedView(partner, here).state;
            const read = withQuestJournal(state, 'hero', [DEPUTY]);
            // The key was given in this run: he fetches no other, and reads no journal again.
            const done = ['grip-key', 'journal-read'];
            const plan = { ...partner, phases: partner.phases.filter(p => !done.includes(p.name)) };
            const r = await simulatePlan(plan, { timeline: [read, state] });
            expect(r.result.code).toBe('repeat-fail');
            expect(r.result.reason).toContain('wait-for-shot');
            const waited = r.runs.filter(x => x.phase === 'wait-for-shot').length * 500;
            expect(waited).toBe(PARTNER_TICKS);
        });

        // Restarted, he knows nothing of the key he gave, and gets a second one from Grip.
        describe('started again after the key was given', () => {
            const MISSED = ['key-not-taken'];
            const slit = [{ name: 'Mainbot', x: 2780, z: 3198 }];
            const npcAt = [{ name: 'Grip', x: 2774, z: 3192 }];
            const from = (where: Resumed['at'], more: Partial<Resumed>) =>
                next(partner, where, { miscKey: 1 }, DEPUTY, { worn, npcAt, ...more });
            test('the main account offline: he waits with the key, and looks into the mansion between two waits', () => {
                expect(next(partner, HALL, {}, DEPUTY, { worn, npcAt })).toBe('grip-key');
                expect(from(HALL, {})).toBe('garv-out');
                expect(from(PARROT, {})).toBe('give-key');
                expect(from(PARROT, { counted: MISSED })).toBe('garv-in');
                expect(from(HALL, { counted: MISSED })).toBe('look-at-slit');
                expect(from(HALL, { counted: MISSED, ran: ['look-at-slit'] })).toBe('garv-out');
                expect(from(PARROT, { counted: MISSED, ran: ['look-at-slit'] })).toBe('give-key');
            });
            test('the main account back at the slit: he goes on from there, key in the pack or not', () => {
                expect(from(HALL, { counted: MISSED, players: slit })).toBe('cabinet');
                expect(from(PARROT, { players: slit })).toBe('garv-in');
                expect(next(partner, HALL, {}, DEPUTY, { worn, npcAt, players: slit })).toBe('cabinet');
            });
            test('a wait with the key that came to nothing is counted, one that ended well is not', () => {
                const { counts } = partner.phases.find(p => p.name === 'give-key')!;
                const v = resumedView(partner, { quest: 'hero', at: PARROT });
                expect(counts!({ status: 'failed' } as EndedRun, v)).toEqual(MISSED);
                expect(counts!({ status: 'done' } as EndedRun, v)).toEqual([]);
            });
        });
    });
});

// A trade with anything but the seven items in it ends Iron Man status for both accounts.
test('the plans trade the key and a candlestick, nothing else', () => {
    const traded = [main, partner].flatMap(plan =>
        plan.phases
            .filter(p => p.task.name === 'hand-over')
            .flatMap(p => {
                const { give = [], get = [] } = p.params as { give?: { item: string }[]; get?: { item: string }[] };
                return [...give, ...get].map(g => g.item);
            }),
    );
    expect(new Set(traded)).toEqual(new Set(['misc_key', 'petecandlestick']));
});
