// Shield of Arrav and Heroes' Quest begun again at every stage, on both accounts: with a full pack where the stage is
// played, after a death (Lumbridge, an empty pack), and with each thing lost singly. A row says which phase follows.
//
// And with the client killed in each fight: the journal does not open there, so no stage is known, and the plan must win or
// leave the fight before it goes anywhere.
//
// Left out, as no plan can put them right: the main account's candlestick or certificate lost after the partner has ended
// the quest with the other one, and runes lost inside the Ice Queen's caves, which only a death does.
import { describe, expect, test } from 'bun:test';
import { type PartnerItem, partnerItemId } from '../../lib/partner';
import arrav from '../../plans/shield-of-arrav';
import arravPartner from '../../plans/shield-of-arrav-partner';
import heroes from '../../plans/heroes-quest';
import heroesPartner from '../../plans/heroes-quest-partner';
import { ARRAV, ARRAV_PARTNER, HEROES, HEROES_PARTNER } from './gang-journals';
import { type Resumed, resumed, resumedView } from './resumed';

const goods = {
    key: 'phoenixkey2',
    phoenixHalf: 'arravshield1',
    blackArmHalf: 'arravshield2',
    certificate: 'arravcertificate',
    miscKey: 'misc_key',
    keyring: 'grip_keys',
    candlestick: 'petecandlestick',
} as const satisfies Record<string, PartnerItem>;
const ids = Object.fromEntries(Object.entries(goods).map(([name, item]) => [name, partnerItemId(item)]));

type Pack = Record<string, number>;
type Foe = At & { name: string };
type At = { x: number; z: number; level?: number };

const GRIP = { name: 'Grip', x: 2774, z: 3192 };
const LUMBRIDGE = { x: 3222, z: 3218 };
const PARROT = { x: 2791, z: 3186 };
const VARROCK = { x: 3243, z: 3384 };
const HALL = { x: 2774, z: 3190 };
const EELS = { x: 2889, z: 9767 };
const RUNES = { 'Law rune': 15, 'Air rune': 150, 'Fire rune': 20, 'Water rune': 30 };
const KIT = { ...RUNES, Swordfish: 12, Coins: 1000, 'Rune scimitar': 1, 'Bronze pickaxe': 1, Tinderbox: 1, Logs: 1 };
const STACKS = /rune$|^Coins$|arrow$|bait$/;
/** Names of 28 slots: the pack, and food for the rest. */
const full = (pack: Pack): Pack => {
    const slots = Object.entries(pack).reduce((n, [name, count]) => n + (STACKS.test(name) ? 1 : count), 0);
    return { ...pack, ...Object.fromEntries(Array.from({ length: 28 - slots }, (_, i) => [`Junk ${i}`, 1])) };
};

interface Stage {
    journal: string;
    /** Where the account stands when it is played, and with what. */
    at: At;
    pack: Pack;
    worn?: string[];
    /** The phase there with nothing missing and no slot free: room first where something is about to come. */
    goes: string;
    /** After a death, with the kit fetched again. */
    died: string;
    /** Each thing of the pack lost singly: what follows. */
    lost: Record<string, string>;
}

const next = (plan: typeof heroes, quest: string, s: Stage, at: At, held: Pack, more: Partial<Resumed> = {}) =>
    resumed(plan, {
        quest,
        at,
        held,
        ids,
        worn: s.worn,
        journal: s.journal,
        bank: { 'Maple shortbow': 1, 'Steel arrow': 60 },
        npcAt: [GRIP],
        ...more,
    });

function sweep(name: string, plan: typeof heroes, quest: string, stages: Record<string, Stage>, kit: Pack) {
    describe(name, () => {
        test.each(Object.entries(stages))('%s', (_name, s) => {
            const lost = Object.fromEntries(
                Object.keys(s.lost).map(item => [item, next(plan, quest, s, s.at, { ...s.pack, [item]: 0 })]),
            );
            const bare = next(plan, quest, s, LUMBRIDGE, {}, { worn: [] })!;
            expect({
                goes: next(plan, quest, s, s.at, full(s.pack)),
                died: next(plan, quest, s, LUMBRIDGE, kit, { worn: [], ran: ['refit'] }),
                lost,
            }).toEqual({ goes: s.goes, died: s.died, lost: s.lost });
            // Heroes' Quest is played on a kit, Shield of Arrav on nothing but Baraek's 20 coins.
            expect(bare).toBe(quest === 'hero' ? 'refit' : s.journal.includes('fur trader') ? 'fare' : s.died);
        });
    });
}

const GLOVES = { ...KIT, 'Ice gloves': 1 };
const TACKLE = { 'Fishing rod': 1, 'Fishing bait': 1, 'Blamish snail slime': 1 };
const AFTER = { ...RUNES, Coins: 1000, 'Fire feather': 1, ...TACKLE };
const SHOOTER = { ...AFTER, 'Maple shortbow': 1, 'Steel arrow': 60 };
const EEL = {
    ...RUNES,
    Coins: 1000,
    'Fire feather': 1,
    "Thieves' armband": 1,
    'Fishing bait': 1,
    'Oily fishing rod': 1,
    'Dusty key': 1,
    'Rune scimitar': 1,
    'Dragonfire shield': 1,
    Tinderbox: 1,
    Logs: 1,
};
/** Below Taverley, on the way to the oily rod and the eel. */
const mixing = (pack: Pack, goes: string, lost: Record<string, string>): Stage => {
    const { 'Oily fishing rod': _oily, 'Dragonfire shield': _shield, 'Rune scimitar': _sword, ...carried } = EEL;
    return {
        journal: HEROES.REWARDED,
        at: { x: 2933, z: 9849 },
        pack: { ...carried, 'Fishing rod': 1, ...pack },
        worn: ['Rune scimitar', 'Dragonfire shield'],
        goes,
        died: 'rock-slide',
        lost,
    };
};
sweep(
    'heroes-quest',
    heroes,
    'hero',
    {
        started: {
            journal: HEROES.JOINED,
            at: { x: 2860, z: 9919 },
            pack: KIT,
            goes: 'ice-queen',
            died: 'rock-slide',
            lost: { 'Law rune': 'out-of-ice-cave', 'Bronze pickaxe': 'ice-queen' },
        },
        gloves: {
            journal: HEROES.JOINED,
            at: VARROCK,
            pack: GLOVES,
            goes: 'hideout-down',
            died: 'rock-slide',
            lost: { 'Ice gloves': 'rock-slide', 'Law rune': 'refit' },
        },
        spoken: {
            journal: HEROES.TO_ALFONSE,
            at: { x: 2965, z: 3380 },
            pack: { ...RUNES, Coins: 1000, 'Ice gloves': 1, ...TACKLE },
            goes: 'cast-to-stash',
            died: 'rock-slide',
            lost: {
                'Ice gloves': 'refit',
                'Fishing rod': 'tackle',
                'Fishing bait': 'tackle',
                'Blamish snail slime': 'slime',
                Coins: 'refit',
            },
        },
        spokenFeather: {
            journal: HEROES.TO_ALFONSE,
            at: PARROT,
            pack: SHOOTER,
            goes: 'back-for-room',
            died: 'rock-slide',
            lost: {
                'Fire feather': 'alfonse',
                'Maple shortbow': 'back-for-the-bow',
                'Steel arrow': 'back-for-the-bow',
            },
        },
        alfonse: {
            journal: HEROES.TO_CHARLIE,
            at: { x: 2789, z: 3191 },
            pack: { ...SHOOTER, miscKey: 1 },
            goes: 'charlie',
            died: 'rock-slide',
            lost: { miscKey: 'charlie', 'Steel arrow': 'back-for-the-bow' },
        },
        charlie: {
            journal: HEROES.TO_GRIP,
            at: { x: 2780, z: 3198 },
            pack: { ...SHOOTER, miscKey: 1 },
            worn: ['Maple shortbow', 'Steel arrow'],
            goes: 'grip',
            died: 'rock-slide',
            lost: { miscKey: 'panel-back' },
        },
        gripDead: {
            journal: HEROES.GRIP_DEAD,
            at: PARROT,
            pack: { ...SHOOTER, miscKey: 1, candlestick: 1 },
            goes: 'cast-varrock',
            died: 'rock-slide',
            lost: { candlestick: 'candlestick', miscKey: 'cast-varrock', 'Fire feather': 'cast-varrock' },
        },
        rewarded: {
            journal: HEROES.REWARDED,
            at: EELS,
            pack: EEL,
            worn: ['Rune scimitar'],
            goes: 'Dragonfire shield on',
            died: 'rock-slide',
            lost: {
                "Thieves' armband": 'cast-varrock',
                'Oily fishing rod': 'cast-to-port-sarim',
                'Fishing bait': 'cast-to-port-sarim',
                'Dusty key': 'Dragonfire shield on',
                'Fire feather': 'Dragonfire shield on',
                Tinderbox: 'Dragonfire shield on',
            },
        },
        herb: mixing({ Harralander: 1, 'Vial of water': 1, 'Blamish snail slime': 1 }, 'potion', {
            Harralander: 'druids',
            'Vial of water': 'druids-vial',
            'Blamish snail slime': 'cast-to-port-sarim',
            'Fishing rod': 'cast-to-port-sarim',
            'Fishing bait': 'cast-to-port-sarim',
        }),
        unfinished: mixing({ 'Unfinished potion': 1, 'Blamish snail slime': 1 }, 'oil', {
            'Unfinished potion': 'druids-vial',
            'Blamish snail slime': 'cast-to-port-sarim',
            'Fishing rod': 'cast-to-port-sarim',
        }),
        oil: mixing({ 'Blamish oil': 1 }, 'oil-rod', {
            'Blamish oil': 'cast-to-port-sarim',
            'Fishing rod': 'cast-to-port-sarim',
        }),
        rawEel: mixing({ 'Raw lava eel': 1, 'Oily fishing rod': 1 }, 'fire', {
            'Raw lava eel': 'eel',
            Tinderbox: 'cast-to-range',
            Logs: 'cast-to-range',
        }),
    },
    KIT,
);

const BLACK = ['Black full helm', 'Black platebody', 'Black platelegs'];
const DRESS = Object.fromEntries(BLACK.map(b => [b, 1]));
const MATE = { ...RUNES, Coins: 1000 };
const mate = (
    journal: string,
    at: At,
    pack: Pack,
    lost: Record<string, string>,
    goes: string,
    died: string,
): Stage => ({ journal, at, pack: { ...MATE, ...pack }, worn: BLACK, goes, died, lost });
sweep(
    'heroes-quest-partner',
    heroesPartner,
    'hero',
    {
        started: mate(HEROES_PARTNER.KATRINE, VARROCK, {}, { 'Law rune': 'refit' }, 'katrine-start', 'to-katrine'),
        spoken: mate(HEROES_PARTNER.TO_GRUBOR, PARROT, {}, { Coins: 'grubor' }, 'grubor', 'to-ardougne'),
        unlocked: mate(HEROES_PARTNER.LET_IN, { x: 2806, z: 3174 }, {}, {}, 'trobert', 'to-ardougne'),
        papers: mate(
            HEROES_PARTNER.TO_GARV,
            PARROT,
            { 'Id papers': 1 },
            { 'Id papers': 'hideout-in' },
            'garv',
            'to-ardougne',
        ),
        mansion: mate(
            HEROES_PARTNER.TO_GRIP,
            HALL,
            { 'Id papers': 1 },
            { 'Id papers': 'hideout-in' },
            'grip-papers',
            'to-ardougne',
        ),
        deputyKey: mate(
            HEROES_PARTNER.DEPUTY,
            PARROT,
            { miscKey: 1 },
            { miscKey: 'garv-in' },
            'back-for-room',
            'to-ardougne',
        ),
        deputyKeyring: mate(
            HEROES_PARTNER.DEPUTY,
            HALL,
            { keyring: 1 },
            { keyring: 'grip-key' },
            'back-for-room',
            'to-ardougne',
        ),
        looted: mate(
            HEROES_PARTNER.LOOTED,
            PARROT,
            { candlestick: 2 },
            { candlestick: 'garv-in' },
            'give-candlestick',
            'to-ardougne',
        ),
        lootedOne: mate(
            HEROES_PARTNER.LOOTED,
            VARROCK,
            { candlestick: 1 },
            { candlestick: 'to-ardougne' },
            'katrine',
            'to-ardougne',
        ),
    },
    { ...MATE, ...DRESS },
);

const CITY = { x: 3212, z: 3424 };
const phoenix = (
    journal: string,
    at: At,
    pack: Pack,
    lost: Record<string, string>,
    goes: string,
    died: string,
): Stage => ({ journal, at, pack, goes, died, lost });
sweep(
    'shield-of-arrav',
    arrav,
    'blackarmgang',
    {
        book: phoenix(
            'a quest hidden in one of the books in his library',
            CITY,
            { Book: 1 },
            { Book: 'take-book' },
            'read-book',
            'take-book',
        ),
        reldo: phoenix('I should ask Reldo in the Varrock palace library', CITY, {}, {}, 'reldo-book', 'reldo-book'),
        baraek: phoenix(
            'Reldo told me that the fur trader in Varrock',
            CITY,
            { Coins: 20 },
            { Coins: 'fare' },
            'baraek',
            'baraek',
        ),
        straven: phoenix(
            'as the VTAM Corporation. I should find them and join.',
            CITY,
            {},
            {},
            'hideout-down',
            'hideout-down',
        ),
        jonny: phoenix(ARRAV.TOLD, CITY, { Scroll: 1 }, { Scroll: 'jonny' }, 'hideout-down', 'jonny'),
        joined: phoenix(
            ARRAV.JOINED,
            CITY,
            { key: 1, phoenixHalf: 1 },
            { key: 'hideout-down', phoenixHalf: 'hideout-down' },
            'hand-half',
            'certificate',
        ),
        certificate: phoenix(
            ARRAV.JOINED,
            CITY,
            { certificate: 1 },
            { certificate: 'certificate' },
            'king',
            'certificate',
        ),
    },
    { Coins: 20 },
);
sweep(
    'shield-of-arrav-partner',
    arravPartner,
    'blackarmgang',
    {
        katrine: phoenix(ARRAV_PARTNER.KATRINE, CITY, {}, {}, 'katrine-start', 'katrine-start'),
        seek: phoenix(ARRAV_PARTNER.SEEK, CITY, {}, {}, 'bank-room', 'take-half'),
        key: phoenix(
            ARRAV_PARTNER.KEY,
            CITY,
            { key: 1, phoenixHalf: 1 },
            { key: 'take-half', phoenixHalf: 'store-in' },
            'bank-room',
            'take-half',
        ),
        crossbows: phoenix(
            ARRAV_PARTNER.BOWS,
            CITY,
            { 'Phoenix crossbow': 2, phoenixHalf: 1 },
            { 'Phoenix crossbow': 'take-half', phoenixHalf: 'katrine-crossbows' },
            'katrine-crossbows',
            'take-half',
        ),
        joined: phoenix(
            ARRAV_PARTNER.JOINED,
            CITY,
            { phoenixHalf: 1, blackArmHalf: 1 },
            { phoenixHalf: 'take-half', blackArmHalf: 'hq-in' },
            'curator',
            'hq-in',
        ),
        two: phoenix(ARRAV_PARTNER.JOINED, CITY, { certificate: 2 }, { certificate: 'hq-in' }, 'certificate', 'hq-in'),
    },
    {},
);

// A leg put off halfway leaves its things in the bank with the rest of the pack, and the givers look there too: Straven,
// his chest and Katrine's cupboard, Trobert, Grip, Scarface Pete's chest and Gerrant then give no second one.
describe('a thing of the quest lies in the bank', () => {
    const inBank: [string, typeof heroes, string, string, string, string, Pack?][] = [
        ['gloves', heroes, 'hero', HEROES.JOINED, 'Ice gloves', 'gloves'],
        ['feather', heroes, 'hero', HEROES.TO_ALFONSE, 'Fire feather', 'feather'],
        ['slime', heroes, 'hero', HEROES.TO_ALFONSE, 'Blamish snail slime', 'slime'],
        ['oil', heroes, 'hero', HEROES.REWARDED, 'Blamish oil', 'oil'],
        ['oily rod', heroes, 'hero', HEROES.REWARDED, 'Oily fishing rod', 'oily-rod'],
        ['key before Charlie', heroes, 'hero', HEROES.TO_CHARLIE, 'Miscellaneous key', 'key'],
        ['key before Grip', heroes, 'hero', HEROES.TO_GRIP, 'Miscellaneous key', 'key'],
        ['key, Grip dead', heroes, 'hero', HEROES.GRIP_DEAD, 'Miscellaneous key', 'key'],
        ['candlestick', heroes, 'hero', HEROES.GRIP_DEAD, "Pete's candlestick", 'candlestick'],
        ['armband', heroes, 'hero', HEROES.REWARDED, "Thieves' armband", 'armband'],
        ['raw eel', heroes, 'hero', HEROES.REWARDED, 'Raw lava eel', 'raw-eel'],
        ['eel', heroes, 'hero', HEROES.REWARDED, 'Lava eel', 'eel'],
        ['papers for Garv', heroesPartner, 'hero', HEROES_PARTNER.TO_GARV, 'Id papers', 'papers'],
        ['papers for Grip', heroesPartner, 'hero', HEROES_PARTNER.TO_GRIP, 'Id papers', 'papers'],
        ['his key', heroesPartner, 'hero', HEROES_PARTNER.DEPUTY, 'Miscellaneous key', 'key'],
        ['his key, chest looted', heroesPartner, 'hero', HEROES_PARTNER.LOOTED, 'Miscellaneous key', 'key'],
        ['keyring', heroesPartner, 'hero', HEROES_PARTNER.DEPUTY, "Grips' keyring", 'keyring'],
        ['keyring, chest looted', heroesPartner, 'hero', HEROES_PARTNER.LOOTED, "Grips' keyring", 'keyring'],
        ['candlesticks', heroesPartner, 'hero', HEROES_PARTNER.LOOTED, "Pete's candlestick", 'candlesticks'],
        ['store key', arrav, 'blackarmgang', ARRAV.JOINED, 'Key', 'key', { phoenixHalf: 1 }],
        ['Phoenix half', arrav, 'blackarmgang', ARRAV.JOINED, 'Broken shield', 'half', { key: 1 }],
        ['certificate', arrav, 'blackarmgang', ARRAV.JOINED, 'Certificate', 'certificate'],
        ['key and half', arrav, 'blackarmgang', ARRAV.JOINED, 'Key', 'key'],
        ['his store key', arravPartner, 'blackarmgang', ARRAV_PARTNER.KEY, 'Key', 'key', { phoenixHalf: 1 }],
        ['his Phoenix half', arravPartner, 'blackarmgang', ARRAV_PARTNER.BOWS, 'Broken shield', 'phoenix-half'],
        [
            'Black Arm half',
            arravPartner,
            'blackarmgang',
            ARRAV_PARTNER.JOINED,
            'Broken shield',
            'black-arm-half',
            { phoenixHalf: 1 },
        ],
        ['certificates', arravPartner, 'blackarmgang', ARRAV_PARTNER.JOINED, 'Certificate', 'certificates'],
    ];
    test.each(inBank)('%s', (_name, plan, quest, journal, item, key, held = {}) => {
        const fetch = `fetch-${key}`;
        const base = { quest, ids, journal, at: LUMBRIDGE, held: { ...KIT, ...DRESS, 'Ice gloves': 0, ...held } };
        const fetches = (more: Partial<Resumed>) => {
            const v = resumedView(plan, { ...base, ...more });
            return plan.phases.filter(p => p.name.startsWith('fetch-') && p.when!(v)).map(p => p.name);
        };
        // seen there: this and nothing else, ahead of whatever else the stage would do
        expect(fetches({ bank: { [item]: 1 } })).toContain(fetch);
        expect(resumed(plan, { ...base, bank: { [item]: 1 } })).toStartWith('fetch-');
        // not looked yet, the quest begun by an earlier run: the bank is looked into
        expect(fetches({})).toContain(fetch);
        // once a run, and never for what is not there
        expect(fetches({ bank: { [item]: 1 }, ran: [fetch] })).not.toContain(fetch);
        expect(fetches({ bank: {} })).toEqual([]);
        // a full pack makes room first
        const params = (more: Pack) => {
            const { params: p } = plan.phases.find(x => x.name === fetch)!;
            return (p as (v: unknown) => { depositAllExcept?: string[] })(
                resumedView(plan, { ...base, held: more, bank: { [item]: 1 } }),
            );
        };
        expect(params(full({ Coins: 1 })).depositAllExcept).toContain(item);
        expect(params({ Coins: 1 }).depositAllExcept).toBeUndefined();
    });

    test('no look into the bank in the run that began the quest', () => {
        for (const [plan, quest, begin, journal] of [
            [heroes, 'hero', 'achietties', HEROES.JOINED],
            [heroesPartner, 'hero', 'achietties', HEROES_PARTNER.DEPUTY],
            [arrav, 'blackarmgang', 'reldo-start', ARRAV.JOINED],
            [arravPartner, 'blackarmgang', 'tramp', ARRAV_PARTNER.JOINED],
        ] as const) {
            const v = resumedView(plan, { quest, ids, journal, at: VARROCK, held: KIT, ran: [begin] });
            expect(plan.phases.filter(p => p.name.startsWith('fetch-') && p.when!(v))).toEqual([]);
        }
    });
});

describe('begun again in a fight, the journal shut', () => {
    const armed = { ...RUNES, Coins: 1000, 'Rune scimitar': 1, Swordfish: 5 };
    const eelKit = { ...armed, 'Fire feather': 1, "Thieves' armband": 1, 'Oily fishing rod': 1, 'Fishing bait': 5 };
    const FIGHTS: [string, typeof heroes, string, Foe, Pack][] = [
        ['an Ice warrior', heroes, 'hero', { name: 'Ice warrior', x: 2849, z: 9911 }, { ...KIT }],
        ['the Ice Queen', heroes, 'hero', { name: 'Ice Queen', x: 2866, z: 9952 }, { ...KIT }],
        ['the Ice Queen, gloves won', heroes, 'hero', { name: 'Ice Queen', x: 2866, z: 9952 }, GLOVES],
        ['the Fire Bird', heroes, 'hero', { name: 'Entrana Fire Bird', x: 2847, z: 3386 }, { 'Ice gloves': 1 }],
        ['a Chaos druid', heroes, 'hero', { name: 'Chaos druid', x: 2933, z: 9849 }, { ...armed, ...TACKLE }],
        ['the Jailer', heroes, 'hero', { name: 'Jailer', x: 2931, z: 9693 }, eelKit],
        ['a Blue dragon', heroes, 'hero', { name: 'Blue dragon', x: 2895, z: 9790 }, { ...eelKit, 'Dusty key': 1 }],
        ['a Pirate', heroesPartner, 'hero', { name: 'Pirate', x: 2791, z: 3170 }, armed],
        ['Jonny the beard', arrav, 'blackarmgang', { name: 'Jonny the beard', x: 3223, z: 3395 }, {}],
        [
            'the Weaponsmaster',
            arravPartner,
            'blackarmgang',
            { name: 'Weaponsmaster', x: 3247, z: 3384, level: 1 },
            { key: 1 },
        ],
    ];
    test.each(FIGHTS)('%s', (_name, plan, quest, foe, held) => {
        const at = { x: foe.x, z: foe.z, level: foe.level };
        const names = (more: Partial<Resumed>) => {
            const v = resumedView(plan, { quest, at, held, ids, npcs: [foe.name], ...more });
            return plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
        };
        expect(names({ inCombat: true })[0]).toBe('fight-left');
        // the fight over: the journal says the stage before anything else is chosen
        expect(names({})[0]).toBe('journal-read');
    });

    test('Grip, who cannot hit back through the slit, is shot to the end first', () => {
        const held = { ...SHOOTER, miscKey: 1 };
        const v = resumedView(heroes, { quest: 'hero', at: { x: 2780, z: 3198 }, held, ids, npcs: ['Grip'] });
        const grip = v.state.nearbyNpcs[0]!;
        const player = v.state.player!;
        const combat = { ...player.combat, inCombat: true, targetType: 'npc' as const, targetIndex: grip.index };
        const shooting = {
            ...v,
            state: {
                ...v.state,
                player: { ...player, combat },
                nearbyNpcs: [{ ...grip, healthPercent: 60, options: ['Talk-to', 'Attack'] }],
            },
        } as typeof v;
        const chosen = heroes.phases.find(p => !p.when || p.when(shooting))!;
        expect(chosen.name).toBe('fight-out');
        expect(chosen.until!(shooting)).toBe(false);
        expect(chosen.until!(v)).toBe(true);
    });
});
