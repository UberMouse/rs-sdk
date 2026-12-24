// The Underground Pass plan's choice of the next step: from the stage the journal tells, the place, and what the pack
// holds, so also after a restart anywhere and a death that emptied the pack.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/underground-pass';
import type { PlanView } from '../../lib/plan';
import { type QuestCase, questNext, questView, type Spot } from './quest-next';

const PLACES = {
    ardougne: [2616, 3332],
    lumbridge: [3222, 3218],
    caveMouth: [2434, 3315],
    entrance: [2494, 9716],
    traps: [2454, 9681],
    lastOrb: [2386, 9677],
    boulder: [2396, 9605],
    ruins: [2387, 9605],
    cage: [2376, 9608],
    tunnel: [2371, 9667],
    paladins: [2423, 9719],
    well: [2375, 9716],
    nilhoof: [2315, 9805],
    inHouse: [2157, 4566, 1],
    kalrag: [2355, 9907],
    disciples: [2154, 4646, 1],
    doors: [2145, 4647, 1],
    temple: [2142, 4647, 1],
    outCave: [2482, 9607],
} satisfies Record<string, Spot>;

const fish = (n: number) => Array.from({ length: n }, () => 'swordfish');
const FISH = fish(8);
const KIT = ['willow_shortbow', 'bronze_arrow:10', 'tinderbox', 'rope', 'spade', 'bucket_empty', ...FISH];
const ORBS = ['caveorb1', 'caveorb2', 'caveorb3', 'caveorb4'];
const BADGES = ['paladinbadge1', 'paladinbadge2', 'paladinbadge3'];
const ROBES = ['zamrobetop', 'zamrobebottom'];
const MET = [
    'I have met Koftik. He fears these caves, but he agreed to help. He said to meet him at the bridge inside the cave.',
];
/** The journal's own words once the witch's chest is searched. */
const DOLL = [
    'After distracting the witch with her cat I was able to steal a doll and a book. The book may give some clues.',
];
/** Another player may deal a spider the most damage, so only the journal tells whose the blood is. */
const BLOOD = [
    'I killed the huge blood-drinking spider, Kalrag. As it died I managed to smear some of its fluids onto the doll.',
];
const BLOOD_AND_PARTS = [
    "Having burned Iban's tomb, I was able to collect some of his ashes. I rubbed some of the ash into the doll.",
    ...BLOOD,
    "Collecting Shadow was tough, but after defeating 3 demons I was able to open a chest. The doll now has Iban's shadow.",
    "After searching some cages I found some dove bones. Crushing these over the doll imbued it with Iban's conscience",
    ...DOLL,
];
/** The parts that this run has rubbed in; */
const DOLL_DONE = ['shadow-in', 'ashes-in', 'kalrag', 'dove-in'];

const phase = questNext(plan, 'upass', 10);
const next = ({ at, ...c }: Omit<QuestCase, 'at'> & { at: keyof typeof PLACES }) => phase({ at: PLACES[at], ...c });

describe('underground-pass: the way in', () => {
    test('the kit, the king, Koftik', () => {
        expect(next({ at: 'ardougne', stage: 0 })).toBe('kit');
        expect(next({ at: 'ardougne', stage: 0, pack: KIT })).toBe('lathas');
        expect(next({ at: 'ardougne', stage: 0, pack: KIT.filter(i => i !== 'bucket_empty') })).toBe('kit');
        expect(next({ at: 'ardougne', stage: 0, pack: Array.from({ length: 28 }, () => 'shark') })).toBe('kit-room');
        expect(next({ at: 'caveMouth', stage: 0, pack: KIT, done: ['lathas'] })).toBe('koftik');
        // stripped by a death: the bank first, and never in with bare hands
        const stripped = { at: 'caveMouth', stage: 0, pack: KIT, done: ['lathas'], stripped: true } as const;
        expect(next(stripped)).toBe('gear');
        // before the kit, which fills the pack
        expect(next({ ...stripped, pack: [] })).toBe('gear');
        expect(next({ ...stripped, spare: 0 })).toBeUndefined();
        expect(next({ at: 'caveMouth', stage: 1, also: MET, pack: KIT })).toBe('enter');
    });

    test('a restart that has met Koftik walks in, wherever it stands', () => {
        expect(next({ at: 'entrance', stage: 1, also: MET, pack: KIT })).toBe('walk');
    });
});

describe('underground-pass: the orbs to the skull door', () => {
    test('the orbs one by one, then the furnace', () => {
        expect(next({ at: 'traps', stage: 2, pack: KIT })).toBe('orb-4');
        expect(next({ at: 'lastOrb', stage: 2, pack: [...KIT, ...ORBS.slice(1)] })).toBe('flat-rock');
        // the rock gives nothing into a full pack, and says the same as for an orb already burnt
        const packed = [...KIT, ...ORBS.slice(1)];
        const full = [...packed, ...fish(28 - packed.length)];
        expect(next({ at: 'lastOrb', stage: 2, pack: full })).toBe('slot');
        expect(next({ at: 'traps', stage: 2, pack: [...KIT, ...ORBS] })).toBe('burn');
    });

    test('the boulder, the horn, the badges and the well', () => {
        expect(next({ at: 'boulder', stage: 3, pack: KIT })).toBe('railing');
        expect(next({ at: 'boulder', stage: 3, pack: [...KIT, 'caverailing'] })).toBe('boulder');
        expect(next({ at: 'ruins', stage: 4, pack: KIT })).toBe('walk');
        expect(next({ at: 'cage', stage: 4, pack: KIT })).toBe('horn');
        const horned = [...KIT, 'unicorn_horn'];
        expect(next({ at: 'paladins', stage: 4, pack: horned })).toBe('paladin-gift');
        // had in this run, refused twice, held after a restart, or no room for it
        expect(next({ at: 'paladins', stage: 4, pack: horned, done: ['paladin-gift'] })).toBe('paladin-2');
        expect(next({ at: 'paladins', stage: 4, pack: [...horned, '2doseprayerrestore'] })).toBe('paladin-2');
        expect(next({ at: 'paladins', stage: 4, pack: [...horned, 'paladinbadge2'] })).not.toBe('paladin-gift');
        expect(next({ at: 'paladins', stage: 4, pack: [...horned, '2doseprayerrestore', 'stew'] })).toBe('gift-spare');
        // fish to spare make the room, and what a hurt bot still needs does not
        expect(next({ at: 'paladins', stage: 4, pack: [...horned, ...fish(13)] })).toBe('gift-room');
        const others = Array.from({ length: 6 }, () => 'meat_pie');
        expect(next({ at: 'paladins', stage: 4, pack: [...horned, ...others, ...fish(8)] })).toBe('paladin-2');
        expect(next({ at: 'well', stage: 4, pack: [...KIT, 'unicorn_horn', ...BADGES] })).toBe('offerings');
    });

    test('a restart after the offerings asks the skull door, and goes back for a horn when it is shut', () => {
        expect(next({ at: 'well', stage: 4, pack: KIT })).toBe('skull-door');
        expect(next({ at: 'well', stage: 4, pack: KIT, tried: ['skull-door'] })).toBe('walk');
        expect(next({ at: 'tunnel', stage: 4, pack: KIT, tried: ['skull-door'] })).toBe('back-for-horn');
        expect(next({ at: 'cage', stage: 4, pack: KIT, tried: ['skull-door'] })).toBe('horn');
        expect(next({ at: 'well', stage: 4, pack: KIT, done: ['offerings'] })).toBe('walk');
    });
});

describe('underground-pass: the doll', () => {
    test('Nilhoof, and the witch once her cat is out of the way', () => {
        expect(next({ at: 'nilhoof', stage: 5, pack: KIT })).toBe('nilhoof');
        expect(next({ at: 'inHouse', stage: 6, pack: [...KIT, 'upassdwarfbrew'] })).toBe('doll');
        expect(next({ at: 'inHouse', stage: 7, also: DOLL, pack: [...KIT, 'ibandoll'] })).toBe('leave-witch');
    });

    test('a doll lost in a death is had from Nilhoof again', () => {
        expect(next({ at: 'nilhoof', stage: 7, also: DOLL, pack: [...KIT, 'upassdwarfbrew'] })).toBe('doll-again');
    });

    test("Kalrag's blood is taken for given until the journal can be read out of the spiders' reach", () => {
        const done = ['shadow-in', 'ashes-in', 'kalrag'];
        expect(next({ at: 'nilhoof', stage: 7, also: DOLL, pack: [...KIT, 'ibandoll'], done })).toBe('journal-blood');
        expect(next({ at: 'kalrag', stage: 7, also: DOLL, pack: [...KIT, 'ibandoll'], done })).toBe('walk');
    });
});

/** What `undress-room` drops there. */
const drops = (c: QuestCase) => {
    const step = plan.phases.find(p => p.name === 'undress-room')!;
    const v = questView('upass', 10)(c);
    return (step.params as (v: PlanView) => { drop: { item: string; count: number }[] })(v).drop;
};

describe('underground-pass: Iban', () => {
    const ready = { stage: 7, also: BLOOD, done: [...DOLL_DONE, 'journal-blood'] };
    test('the robes, eaten up and dressed before the doors, then the well', () => {
        const pack = [...FISH, 'ibandoll', ...ROBES];
        expect(next({ at: 'doors', ...ready, pack, worn: ['rune_scimitar'], hp: 40 })).toBe('before-iban');
        expect(next({ at: 'doors', ...ready, pack, worn: ['rune_scimitar'] })).toBe('undress');
        expect(next({ at: 'doors', ...ready, pack })).toBe('robes');
        const dressed = { pack: [...FISH, 'ibandoll'], worn: ROBES };
        expect(next({ at: 'doors', ...ready, ...dressed })).toBe('temple-door');
        expect(next({ at: 'temple', ...ready, ...dressed })).toBe('altar');
    });

    test('room for every piece worn, before it comes off', () => {
        const worn = ['rune_full_helm', 'rune_scimitar', 'rune_platebody', 'rune_platelegs'];
        const tools = ['willow_shortbow', 'bronze_arrow:9', 'tinderbox', 'spade', 'bucket_empty'];
        const runs = { inRun: ready, restarted: { stage: 7, also: BLOOD_AND_PARTS } };
        for (const [run, c] of Object.entries(runs)) {
            // 20 fish: four of them for four pieces
            const fishy = { ...c, at: PLACES.doors, worn, pack: [...tools, 'ibandoll', ...ROBES, ...fish(20)] };
            expect(phase(fishy), run).toBe('undress-room');
            expect(drops(fishy)).toEqual([{ item: '^Swordfish$', count: 4 }]);
            expect(phase({ ...fishy, hp: 45 }), run).toBe('before-iban');
            expect(phase({ ...fishy, worn: worn.slice(2), pack: fishy.pack.slice(0, 26) }), run).toBe('undress');
            // six fish and a route's things: the fish stay, and so does what is not the quest's
            const others = ['coins:500', 'needle', 'thread:100', 'mindrune:100', 'bodyrune:100', 'cosmicrune:100'];
            const more = ['firerune:100', 'earthrune:100', 'naturerune:100', 'chaosrune:100', 'deathrune:100'];
            const laden = [...tools, ...others, ...more, '4doseantipoison', 'ibandoll', ...ROBES, ...fish(6)];
            const route = { ...c, at: PLACES.doors, worn, pack: laden };
            expect(28 - laden.length).toBe(2);
            expect(phase(route), run).toBe('undress-room');
            expect(drops(route).map(d => d.item)).toEqual(['^Bucket$', '^Tinderbox$']);
            const after = laden.filter(i => i !== 'bucket_empty' && i !== 'tinderbox');
            expect(phase({ ...route, pack: after }), run).toBe('undress');
            // more worn than the tools make room for: the last fish go too
            const ring = [...worn, 'amulet_of_strength', 'leather_boots', 'leather_gloves', 'red_cape'];
            expect(drops({ ...route, worn: ring }).at(-1)).toEqual({ item: '^Swordfish$', count: 1 });
        }
    });

    test('a disciple first when a robe is missing, and only what is held is dropped for room', () => {
        const pack = [...FISH, 'ibandoll', 'zamrobetop'];
        expect(next({ at: 'disciples', ...ready, pack })).toBe('disciple');
        const full = [...Array.from({ length: 24 }, () => 'swordfish'), 'ibandoll'];
        expect(next({ at: 'disciples', ...ready, pack: full })).toBe('disciple');
        expect(next({ at: 'disciples', ...ready, pack: [...full, 'spade'] })).toBe('make-room');
    });

    test('out with Koftik and to the king', () => {
        expect(next({ at: 'outCave', stage: 9 })).toBe('koftik-out');
        // restarted in Iban's last words: the journal was read before the fall
        const read = { stage: 8, also: [], age: 0 };
        expect(next({ at: 'outCave', stage: 9, read })).toBe('koftik-out');
        expect(next({ at: 'entrance', stage: 9, read, done: ['koftik-out'] })).toBe('leave');
        expect(next({ at: 'entrance', stage: 9 })).toBe('leave');
        expect(next({ at: 'caveMouth', stage: 9 })).toBe('lathas-end');
        expect(next({ at: 'lumbridge', stage: 9 })).toBe('lathas-end');
    });
});
