// The Regicide plan's choice of the next step: from the stage the journal tells, the place, and what the pack holds, so
// also after a restart anywhere and a death that emptied the pack.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/regicide';
import { type QuestCase, questNext, type Spot } from './quest-next';

const PLACES = {
    ardougne: [2616, 3332],
    castle: [2578, 3296],
    lumbridge: [3222, 3218],
    falador: [3013, 3355],
    rimmington: [2928, 3211],
    pass: [2494, 9716],
    well: [2007, 4711, 1],
    exit: [2312, 3216],
    iorwerth: [2205, 3254],
    tracker: [2256, 3149],
    camp: [2188, 3168],
    ambush: [2231, 3149],
    campGate: [2188, 3171],
    catapult: [2183, 3186],
    scene: [2314, 4550],
    pit: [2313, 9657],
} satisfies Record<string, Spot>;

const PASS_KIT = ['willow_shortbow', 'bronze_arrow:10', 'tinderbox', 'rope', 'spade'];
const FISH = Array.from({ length: 8 }, () => 'swordfish');
const FROM_FOREST = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit', 'limestone'];
const RUNES = ['lawrune:4', 'airrune:6', 'waterrune:4'];

const phase = questNext(plan, 'regicide', 15);
const next = ({ at, ...c }: Omit<QuestCase, 'at'> & { at: keyof typeof PLACES }) => phase({ at: PLACES[at], ...c });

describe('regicide: before the forest', () => {
    test('the kit, then the castle, where the messenger is waited for', () => {
        expect(next({ at: 'ardougne', stage: 0 })).toBe('kit');
        expect(next({ at: 'ardougne', stage: 0, pack: ['2doseprayerrestore'] })).toBe('bank-gift');
        const pack = [...PASS_KIT, ...RUNES, 'ball_of_wool:4', 'adamant_pickaxe', ...FISH];
        expect(next({ at: 'ardougne', stage: 0, pack })).toBe('to-castle');
        expect(next({ at: 'castle', stage: 0, pack })).toBe('messenger');
        // he comes within 1,200 ticks of the login or not at all
        expect(next({ at: 'castle', stage: 0, pack, tick: 1300 })).toBeUndefined();
        expect(next({ at: 'ardougne', stage: 0, tick: 1300 })).toBeUndefined();
    });

    test('a messenger who stands there and says nothing is spoken to', () => {
        const pack = [
            ...PASS_KIT,
            ...RUNES,
            'ball_of_wool',
            'ball_of_wool',
            'ball_of_wool',
            'ball_of_wool',
            'adamant_pickaxe',
            ...FISH,
        ];
        expect(next({ at: 'castle', stage: 0, pack, npcs: ['Kings messenger'] })).toBe('messenger-here');
        // another player's: he is left alone, the wait goes on, and it still ends in time
        const heard = ['I have no business with you.'];
        const other = { at: 'castle', stage: 0, pack, npcs: ['Kings messenger'], heard } as const;
        expect(next(other)).toBe('messenger');
        expect(next({ ...other, tick: 1300 })).toBeUndefined();
        expect(next({ at: 'castle', stage: 1, pack })).toBe('lathas');
        expect(next({ at: 'castle', stage: 2, pack })).toBe('enter');
        expect(next({ at: 'castle', stage: 2, pack, stripped: true })).toBe('gear');
        expect(next({ at: 'castle', stage: 2, stripped: true })).toBe('gear');
        expect(next({ at: 'castle', stage: 2, pack, stripped: true, spare: 0 })).toBeUndefined();
        // no way home, or too few arrows: the bank first
        expect(next({ at: 'castle', stage: 2, pack: pack.filter(i => i !== 'lawrune:4') })).toBe('kit');
        expect(
            next({ at: 'castle', stage: 2, pack: pack.map(i => (i === 'bronze_arrow:10' ? 'bronze_arrow:3' : i)) }),
        ).toBe('kit');
    });

    test('the Pass, its well and the way out of the cave', () => {
        expect(next({ at: 'pass', stage: 2, pack: PASS_KIT })).toBe('pass');
        expect(next({ at: 'well', stage: 2 })).toBe('voyage');
    });
});

describe('regicide: the first trip', () => {
    const pack = ['ball_of_wool:4', 'adamant_pickaxe', ...RUNES];
    test('stage by stage', () => {
        expect(next({ at: 'exit', stage: 2, pack })).toBe('walk');
        expect(next({ at: 'iorwerth', stage: 3, pack })).toBe('iorwerth');
        expect(next({ at: 'iorwerth', stage: 4, pack })).toBe('barrel');
        const got = ['regicide_barrel_empty', 'regicide_cloth', 'raw_rabbit', 'adamant_pickaxe'];
        expect(next({ at: 'tracker', stage: 4, pack: got })).toBe('tracker');
        expect(next({ at: 'iorwerth', stage: 5, pack: got, done: ['tracker'] })).toBe('pendant');
        expect(next({ at: 'tracker', stage: 5, pack: [...got, 'regicide_crystal_pendant'] })).toBe('pendant-shown');
        expect(next({ at: 'tracker', stage: 7, pack: got })).toBe('tracker-way');
    });

    test('a kill is taken for done until the journal can be asked, and then asked', () => {
        const got = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit'];
        expect(next({ at: 'tracker', stage: 8, pack: got, done: ['guard'] })).toBe('journal-guard');
        expect(next({ at: 'tracker', stage: 8, pack: got })).toBe('walk');
    });

    test('nobody lies in wait any more: the guard at the gate of the camp', () => {
        const got = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit'];
        expect(next({ at: 'ambush', stage: 8, pack: got, npcs: ['Tyras guard'] })).toBe('guard');
        expect(next({ at: 'ambush', stage: 8, pack: got })).toBe('ambush-look');
        expect(next({ at: 'ambush', stage: 8, pack: got, tried: ['ambush-look'] })).toBe('walk');
        const at = { at: 'campGate', stage: 8, pack: got, tried: ['ambush-look'] } as const;
        expect(next(at)).toBe('camp-gate');
        expect(next({ ...at, last: 'camp-gate', npcs: ['Tyras guard'] })).toBe('camp-guard');
        // restarted in that fight: him first, not the ambush
        const hit = { ...at, tried: [], npcs: ['Tyras guard'], attacked: true };
        expect(next(hit)).toBe('camp-guard');
        expect(next({ ...hit, read: null })).toBe('journal-fight');
    });

    test('with all of it in the pack: home to the furnace', () => {
        expect(next({ at: 'iorwerth', stage: 11, pack: [...FROM_FOREST, 'regicide_alchemy', ...RUNES] })).toBe(
            'to-falador',
        );
    });

    test('no air runes left for Falador: by Ardougne, which needs none', () => {
        const short = [...FROM_FOREST, 'regicide_alchemy', 'lawrune:2', 'waterrune:2'];
        expect(next({ at: 'iorwerth', stage: 11, pack: short })).toBe('home-first');
        expect(next({ at: 'ardougne', stage: 11, pack: short })).toBe('quicklime');
    });

    test('a pit is climbed out of by the walk', () => {
        expect(next({ at: 'pit', stage: 4, pack: ['regicide_barrel_empty', 'regicide_cloth'] })).toBe('walk');
    });
});

describe('regicide: the bomb', () => {
    const tools = ['pestle_and_mortar', 'pot_empty', ...Array.from({ length: 7 }, () => 'coal')];
    test('furnace, bank, mortar, range, still, mix, fuse', () => {
        const book = 'regicide_alchemy';
        expect(next({ at: 'falador', stage: 11, pack: [...FROM_FOREST, book] })).toBe('quicklime');
        const rest = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit', book];
        expect(next({ at: 'falador', stage: 11, pack: ['regicide_quicklime', ...rest] })).toBe('bench');
        expect(next({ at: 'falador', stage: 11, pack: ['regicide_quicklime', ...rest, ...tools] })).toBe('lime-dust');
        const dusts = ['regicide_quicklime_dust', 'regicide_sulphar_dust', 'regicide_cloth', 'cooked_rabbit', book];
        expect(next({ at: 'rimmington', stage: 11, pack: ['regicide_barrel_tar', ...dusts, ...tools] })).toBe(
            'naphtha',
        );
        expect(next({ at: 'rimmington', stage: 11, pack: ['regicide_barrel_naphtha', ...dusts] })).toBe('lime-in');
        const mix = 'regicide_barrel_naphtha_quicklime_mix';
        expect(next({ at: 'rimmington', stage: 11, pack: [mix, ...dusts.slice(1)] })).toBe('sulphur-in');
        expect(
            next({ at: 'rimmington', stage: 11, pack: ['regicide_barrel_lid', 'regicide_cloth', 'cooked_rabbit'] }),
        ).toBe('fuse');
    });

    test('with the bomb: to Ardougne, the kit again, and in', () => {
        const pack = ['regicide_barrel_lid_fused', 'cooked_rabbit', ...RUNES];
        expect(next({ at: 'rimmington', stage: 11, pack })).toBe('to-ardougne');
        expect(next({ at: 'ardougne', stage: 11, pack })).toBe('kit-again');
        expect(next({ at: 'ardougne', stage: 11, pack: [...pack, ...PASS_KIT, ...FISH] })).toBe('enter');
    });
});

describe('regicide: the shot and the end', () => {
    const bomb = 'regicide_barrel_lid_fused';
    test('the guard gets his meal on the spot, then the catapult its bomb', () => {
        expect(next({ at: 'catapult', stage: 11, pack: [bomb, 'cooked_rabbit'] })).toBe('rabbit-given');
        expect(next({ at: 'catapult', stage: 11, pack: [bomb], done: ['rabbit-given'] })).toBe('catapult');
    });

    test('a restart after the meal shoots; a guard who still waits for it gets one', () => {
        expect(next({ at: 'catapult', stage: 11, pack: [bomb] })).toBe('catapult');
        const heard = ["Oi! Don't mess with that."];
        expect(next({ at: 'catapult', stage: 11, pack: [bomb], heard })).toBe('walk');
        // a new one is cooked at home
        const raw = [bomb, 'raw_rabbit', ...RUNES];
        expect(next({ at: 'catapult', stage: 11, pack: raw, heard })).toBe('to-falador');
        expect(next({ at: 'falador', stage: 11, pack: raw })).toBe('rabbit');
    });

    test('the scene is waited out, and Lord Iorwerth and the king told', () => {
        const done = ['rabbit-given', 'catapult'];
        expect(next({ at: 'catapult', stage: 11, done, last: 'catapult' })).toBe('shot');
        expect(next({ at: 'scene', stage: 11, done })).toBe('scene');
        expect(next({ at: 'catapult', stage: 12 })).toBe('walk');
        expect(next({ at: 'iorwerth', stage: 12 })).toBe('report');
        const pack = ['regicide_iorwerth_message', ...RUNES];
        expect(next({ at: 'iorwerth', stage: 13, pack })).toBe('home');
        expect(next({ at: 'ardougne', stage: 13, pack })).toBe('arianwyn');
        expect(next({ at: 'ardougne', stage: 14, pack })).toBe('lathas-end');
    });
});

describe('regicide: after a death', () => {
    test('an empty pack in Lumbridge fills again, at whatever stage', () => {
        for (const stage of [2, 5, 8, 10, 11]) expect(next({ at: 'lumbridge', stage })).toBe('kit');
    });

    test('the lost book, barrel and rabbit are fetched again', () => {
        const pack = ['ball_of_wool:4', 'adamant_pickaxe', ...RUNES];
        expect(next({ at: 'iorwerth', stage: 11, pack })).toBe('barrel');
        const got = ['regicide_barrel_tar', 'regicide_sulphar', 'regicide_cloth', 'raw_rabbit'];
        expect(next({ at: 'iorwerth', stage: 11, pack: got })).toBe('book');
    });

    test('a letter lost after the shot is asked for again', () => {
        expect(next({ at: 'iorwerth', stage: 13 })).toBe('report');
        expect(next({ at: 'lumbridge', stage: 13 })).toBe('kit-again');
    });
});
