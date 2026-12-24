// Shield of Arrav and Heroes' Quest begun again at every stage, on both accounts: with a full pack where the stage is
// played, after a death (Lumbridge, an empty pack), and with each thing lost singly. A row says which phase follows.
//
// And with the client killed in each fight: the journal does not open there, so no stage is known, and the plan must win or
// leave the fight before it goes anywhere.
//
// Left out, as no plan can put them right: the main account's candlestick or certificate lost after the partner has ended
// the quest with the other one, and runes lost inside the Ice Queen's caves, which only a death does.
import { describe, expect, test } from 'bun:test';
import { type ItemSpec, pattern } from '../../lib/intents';
import { foodHeal } from '../../lib/food';
import { type PlanView, staticParams } from '../../lib/plan';
import { type PartnerItem, partnerItemId } from '../../lib/partner';
import arrav from '../../plans/shield-of-arrav';
import arravPartner from '../../plans/shield-of-arrav-partner';
import heroes from '../../plans/heroes-quest';
import heroesPartner from '../../plans/heroes-quest-partner';
import bankTask from '../../tasks/bank';
import { AREA, standing } from '../bank-visit';
import { bankReact } from '../react';
import { simulate } from '../simulate';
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
const BLACK = ['Black full helm', 'Black platebody', 'Black platelegs'];
const DRESS = Object.fromEntries(BLACK.map(b => [b, 1]));
/** The kits of both accounts and nothing of the quests. */
const BANK = { ...KIT, ...DRESS, 'Maple shortbow': 1, 'Steel arrow': 60 };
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

const HANDED: Record<keyof typeof goods, string> = {
    key: 'Key',
    phoenixHalf: 'Broken shield',
    blackArmHalf: 'Broken shield',
    certificate: 'Certificate',
    miscKey: 'Miscellaneous key',
    keyring: "Grips' keyring",
    candlestick: "Pete's candlestick",
};
const nameOf = (item: string) => (item in goods ? HANDED[item as keyof typeof goods] : item);
/** Phases that give one thing for another. */
const NO_SLOT: Record<string, string[]> = { 'heroes-quest': ['cook-range', 'cook'] };

const next = (plan: typeof heroes, quest: string, s: Stage, at: At, held: Pack, more: Partial<Resumed> = {}) =>
    resumed(plan, {
        quest,
        at,
        held,
        ids,
        worn: s.worn,
        journal: s.journal,
        bank: BANK,
        npcAt: [GRIP],
        ...more,
    });

const SWEPT: { name: string; plan: typeof heroes; quest: string; stage: string; s: Stage }[] = [];
function sweep(name: string, plan: typeof heroes, quest: string, stages: Record<string, Stage>, kit: Pack) {
    for (const [stage, s] of Object.entries(stages)) SWEPT.push({ name, plan, quest, stage, s });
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
            goes: 'pack-room',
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
        started: mate(HEROES_PARTNER.KATRINE, VARROCK, {}, { 'Law rune': 'refit' }, 'bank-room', 'to-katrine'),
        spoken: mate(HEROES_PARTNER.TO_GRUBOR, PARROT, {}, { Coins: 'grubor' }, 'back-for-room', 'to-ardougne'),
        unlocked: mate(HEROES_PARTNER.LET_IN, { x: 2806, z: 3174 }, {}, {}, 'back-for-room', 'to-ardougne'),
        papers: mate(
            HEROES_PARTNER.TO_GARV,
            PARROT,
            { 'Id papers': 1 },
            { 'Id papers': 'hideout-in' },
            'back-for-room',
            'to-ardougne',
        ),
        mansion: mate(
            HEROES_PARTNER.TO_GRIP,
            HALL,
            { 'Id papers': 1 },
            { 'Id papers': 'hideout-in' },
            'back-for-room',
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
            'bank-room',
            'take-book',
        ),
        reldo: phoenix('I should ask Reldo in the Varrock palace library', CITY, {}, {}, 'bank-room', 'reldo-book'),
        baraek: phoenix(
            'Reldo told me that the fur trader in Varrock',
            CITY,
            { Coins: 20 },
            { Coins: 'fare' },
            'bank-room',
            'baraek',
        ),
        straven: phoenix(
            'as the VTAM Corporation. I should find them and join.',
            CITY,
            {},
            {},
            'bank-room',
            'hideout-down',
        ),
        jonny: phoenix(ARRAV.TOLD, CITY, { Scroll: 1 }, { Scroll: 'jonny' }, 'bank-room', 'jonny'),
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

// What each phase brings into the pack, in slots, less what it takes out of it. A script gives it whether there is room or not.
type Gain = number | ((held: Pack) => number);
const lacks =
    (...items: string[]) =>
    (held: Pack) =>
        items.filter(i => !held[i]).length;
const GAINS: Record<string, Record<string, Gain>> = {
    'heroes-quest': {
        gloves: 1,
        'ice-queen': 1,
        pickaxe: 1,
        feather: 1,
        tackle: held => lacks('Fishing bait')(held) + (held['Oily fishing rod'] ? 0 : lacks('Fishing rod')(held)),
        slime: 1,
        'take-key': 1,
        candlestick: 1,
        'straven-armband': lacks('candlestick'),
        'druids-vial': 2,
        druids: 2,
        jailer: 1,
        velrak: 1,
        eel: 1,
        fish: 1,
    },
    'heroes-quest-partner': { trobert: 1, 'grip-key': 1, keyring: 1, 'search-chest': 2 },
    'shield-of-arrav': {
        'take-book': 1,
        fare: 1,
        jonny: 1,
        'straven-key': 1,
        'search-chest': 1,
        certificate: 1,
    },
    'shield-of-arrav-partner': {
        'take-half': 2,
        crossbows: held => 2 - (held['Phoenix crossbow'] ?? 0),
        'search-cupboard': 1,
        curator: 0,
    },
};
const PLACES: Record<string, At[]> = {
    'heroes-quest': [
        LUMBRIDGE,
        VARROCK,
        PARROT,
        { x: 2965, z: 3380 },
        { x: 3013, z: 3223 },
        { x: 2847, z: 3386 },
        { x: 2860, z: 9919 },
        { x: 2867, z: 9954 },
        { x: 3246, z: 9781 },
        { x: 2933, z: 9849 },
        EELS,
    ],
    'heroes-quest-partner': [
        LUMBRIDGE,
        VARROCK,
        PARROT,
        HALL,
        { x: 2806, z: 3174 },
        { x: 2765, z: 3197 },
        { x: 2903, z: 3508 },
    ],
    'shield-of-arrav': [LUMBRIDGE, VARROCK, { x: 3246, z: 9781 }, { x: 3235, z: 9762 }],
    'shield-of-arrav-partner': [
        LUMBRIDGE,
        VARROCK,
        { x: 3251, z: 3384 },
        { x: 3247, z: 3383, level: 1 },
        { x: 3186, z: 3390 },
        { x: 3187, z: 3386, level: 1 },
    ],
};
/** Behind a gang's door, before the gang lets anyone in. */
const shutOut = (name: string, stage: string, { x, z }: At) =>
    (name === 'shield-of-arrav' && !['straven', 'jonny', 'joined', 'certificate'].includes(stage) && z > 6400) ||
    (name === 'shield-of-arrav' && stage === 'jonny' && z > 9700 && z < 9780) ||
    (name === 'shield-of-arrav-partner' && !['joined', 'two'].includes(stage) && x < 3190 && x > 3180);
/** Food, or what a leg before it left there. */
const fill = (pack: Pack, free: number, fish: number, foods = ['Swordfish']): Pack => {
    const rest = Object.fromEntries(Object.entries(pack).filter(([name, count]) => count > 0 && name !== 'Swordfish'));
    const slots = Object.entries(rest).reduce((n, [name, count]) => n + (STACKS.test(name) ? 1 : count), 0);
    const left = Math.max(0, 28 - free - slots);
    const eat = Math.min(fish, left);
    return {
        ...rest,
        ...Object.fromEntries(
            foods.map((name, i) => [name, Math.floor(eat / foods.length) + (i < eat % foods.length ? 1 : 0)]),
        ),
        ...Object.fromEntries(Array.from({ length: left - eat }, (_x, i) => [`Junk ${i}`, 1])),
    };
};
describe('a full pack, begun again at every stage and place', () => {
    const cells = SWEPT.map(x => [`${x.name} ${x.stage}`, x] as const);
    test.each(cells)('%s: nothing is fetched without a slot for it', (_name, { name, plan, quest, stage, s }) => {
        const wrong: string[] = [];
        const lost = [{}, ...Object.keys(s.lost).map(item => ({ [item]: 0 }))];
        for (const at of [s.at, ...PLACES[name]!].filter(p => !shutOut(name, stage, p)))
            for (const missing of lost)
                for (const free of [0, 1, 2, 3])
                    for (const fish of [0, 4, 12]) {
                        const held = fill({ ...s.pack, ...missing }, free, fish);
                        const phase = next(plan, quest, s, at, held);
                        const gain = GAINS[name]![phase ?? ''] ?? 0;
                        const slots = typeof gain === 'number' ? gain : gain(held);
                        if (slots > free || phase === undefined)
                            wrong.push(`${stage} ${JSON.stringify([at, missing])} free ${free} fish ${fish}: ${phase}`);
                    }
        expect(wrong).toEqual([]);
    });

    test.each(cells)('%s: what the bank gets of it is not missed', (_name, { plan, quest, s }) => {
        const bankRoom = plan.phases.find(p => p.name === 'bank-room')!;
        const { depositAllExcept } = bankRoom.params as { depositAllExcept: unknown[] };
        const keeps = depositAllExcept.map(k => pattern(k as ItemSpec));
        for (const item of [...Object.keys(s.pack), ...(s.worn ?? [])])
            expect([item, keeps.some(re => re.test(nameOf(item)))]).toEqual([item, true]);
        // and with the junk gone the plan goes on as with a pack that had none, at a bank no less than anywhere
        const bare = next(plan, quest, s, LUMBRIDGE, s.pack);
        expect(next(plan, quest, s, LUMBRIDGE, s.pack, { ran: ['bank-room'] })).toBe(bare!);
        expect(bare).not.toBe('bank-room');
    });

    test('every phase that brings something is counted', () => {
        for (const [name, plan] of Object.entries({
            'heroes-quest': heroes,
            'heroes-quest-partner': heroesPartner,
            'shield-of-arrav': arrav,
            'shield-of-arrav-partner': arravPartner,
        })) {
            const brings = plan.phases.filter(p => {
                const params = staticParams(p) as { get?: unknown; loot?: unknown[]; buy?: unknown; items?: unknown };
                return (
                    ['shop', 'pickup'].includes(p.task.name) ||
                    (p.obtains?.length ?? 0) > 0 ||
                    (Array.isArray(params.get) && params.get.length > 0) ||
                    (params.loot?.length ?? 0) > 0 ||
                    p.name.startsWith('search-')
                );
            });
            expect([name, brings.map(p => p.name).filter(n => GAINS[name]![n] === undefined)]).toEqual([
                name,
                NO_SLOT[name] ?? [],
            ]);
        }
    });
});

/** What the main account eats, whatever a leg before the quest left it. */
describe("the main account's food", () => {
    const { JOINED } = HEROES;
    const FALADOR = { x: 2965, z: 3380 };
    const stage: Stage = { journal: JOINED, at: FALADOR, pack: {}, goes: '', died: '', lost: {} };
    const pack = { ...RUNES, Coins: 1000, 'Rune scimitar': 1, 'Bronze pickaxe': 1 };
    const at = (held: Pack, more: Partial<Resumed> = {}) => next(heroes, 'hero', stage, FALADOR, held, more);
    const KINDS = [['Lobster'], ['Swordfish'], ['Swordfish', 'Lobster'], ['Tuna', 'Cheese+tom batta']];

    test.each(KINDS.map(k => [k.join(' and '), k] as const))('%s in a full pack: kept, and enough', (_name, foods) => {
        const held = fill(pack, 0, 12, [...foods]);
        // Room is made of what is over six Swordfish' healing; with no more the junk goes to the bank, and the food does not.
        expect(at(held)).toBe('pack-room');
        const heals = (p: Pack) => foods.reduce((n, name) => n + p[name]! * foodHeal(name), 0);
        const least = Array.from({ length: 12 }, (_x, i) => fill(pack, 0, i + 1, [...foods]));
        const six = least.find(p => heals(p) >= 6 * foodHeal('Swordfish'))!;
        expect(at(six)).toBe('bank-room');
        const { depositAllExcept } = heroes.phases.find(p => p.name === 'bank-room')!.params as {
            depositAllExcept: ItemSpec[];
        };
        const kept = depositAllExcept.map(k => pattern(k));
        const left = Object.fromEntries(Object.entries(six).filter(([name]) => kept.some(re => re.test(nameOf(name)))));
        for (const name of foods) expect([name, left[name]]).toEqual([name, six[name]!]);
        expect(['ice-food', 'pack-room', 'bank-room']).not.toContain(at(left, { ran: ['bank-room'] }));
    });

    test.each(KINDS.map(k => [k.join(' and '), k] as const))('%s in the bank: fetched', async (_name, foods) => {
        const few = { ...RUNES, [foods[0]!]: 2 };
        expect(at({ ...pack, ...few })).toBe('ice-food');
        const phase = heroes.phases.find(p => p.name === 'ice-food')!;
        const start = Object.entries(few).reduce((w, [name, count], i) => w.inv(name, count, { id: 10 + i }), standing);
        const r = await simulate(bankTask, {
            params: { ...(phase.params as object), area: AREA },
            timeline: start.series(1),
            react: bankReact(
                foods.map((name, i) => ({ name, count: 20, id: i ? 100 + i : 10 + Object.keys(few).indexOf(name) })),
            ),
        });
        expect(r.result.status).toBe('done');
        const got = foods.reduce((n, name) => n + (r.result.inventoryDelta?.[name] ?? 0), 0);
        expect(got).toBe(10);
    });

    test('counted by what it heals: six Trout are not six Swordfish', () => {
        expect(at({ ...pack, Swordfish: 6 })).not.toBe('ice-food');
        expect(at({ ...pack, Lobster: 7 })).not.toBe('ice-food');
        for (const few of [{ Lobster: 6 }, { Trout: 6 }, { Trout: 11 }, { Swordfish: 5 }] as Pack[])
            expect([few, at({ ...pack, ...few })]).toEqual([few, 'ice-food']);
        // the weakest go for room, and what is left still is enough
        const mixed = { ...pack, Swordfish: 5, Lobster: 1, Trout: 15 };
        const { drop } = (
            heroes.phases.find(p => p.name === 'pack-room')!.params as (v: PlanView) => { drop: object[] }
        )(resumedView(heroes, { quest: 'hero', at: FALADOR, held: mixed, journal: JOINED, bank: BANK }));
        expect(at(mixed)).toBe('pack-room');
        expect(drop).toEqual([{ item: '^Trout$', count: 1 }]);
    });

    test('none anywhere: he goes on without the gloves, and says so in the end', () => {
        expect(at(pack)).toBe('ice-food');
        expect(at(pack, { ran: ['ice-food'], bank: {} })).toBe('cast-varrock');
    });
});

describe('the partner lacks his black armour', () => {
    const { TO_GRUBOR, LET_IN, TO_GARV, TO_GRIP, DEPUTY } = HEROES_PARTNER;
    const pack = { ...MATE, Swordfish: 12, 'Id papers': 1 };
    const at = (journal: string, where: At, more: Partial<Resumed> = {}) =>
        resumed(heroesPartner, { quest: 'hero', journal, at: where, held: pack, ids, bank: BANK, ...more });
    test.each([TO_GRUBOR, LET_IN, TO_GARV, TO_GRIP, DEPUTY])(
        '%#: fetched before the ship, and from the island',
        stage => {
            expect(at(stage, LUMBRIDGE)).toBe('refit');
            expect(at(stage, PARROT)).toBe('back-for-armour');
            // without the runes by the ship
            expect(at(stage, PARROT, { held: { ...pack, 'Water rune': 0 } })).toBe('sail-back');
            // over with a run that brought none of it, as from a full pack, only when the bank has none left
            expect(at(stage, LUMBRIDGE, { ran: ['refit'] })).toBe('refit');
            const without = {
                bank: { ...BANK, 'Black platebody': 0 },
                held: { ...pack, ...DRESS, 'Black platebody': 0 },
            };
            const v = resumedView(heroesPartner, { quest: 'hero', journal: stage, at: LUMBRIDGE, ids, ...without });
            expect(heroesPartner.phases.find(p => !p.when || p.when(v))?.name).toBeUndefined();
            expect(Object.entries(heroesPartner.deadEnds!).find(([, holds]) => holds(v))?.[0]).toBe('no-black-armour');
        },
    );
    test('a full pack goes into the bank but for what the plan names', () => {
        const refit = heroesPartner.phases.find(p => p.name === 'refit')!;
        const params = (held: Pack) =>
            (refit.params as (v: unknown) => { depositAllExcept?: string[]; withdraw: { item: string }[] })(
                resumedView(heroesPartner, { quest: 'hero', at: LUMBRIDGE, held }),
            );
        expect(params(full({ Coins: 1 })).depositAllExcept).toEqual(expect.arrayContaining([...BLACK, 'Id papers']));
        expect(params({ Coins: 1 }).depositAllExcept).toBeUndefined();
        expect(params({ Coins: 1 }).withdraw.map(w => w.item)).toEqual(expect.arrayContaining(BLACK));
    });
});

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
