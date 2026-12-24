// Heroes' Quest begun again on either side with the dialog history lost: the journal (hero_journal.rs2) says the stage,
// the pack what is in hand, and the other account's tile whether it can be helped.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Area, inArea } from '../../lib/area';
import { type PartnerItem, partnerItemId } from '../../lib/partner';
import main from '../../plans/heroes-quest';
import partner from '../../plans/heroes-quest-partner';
import { type Resumed, resumed } from './resumed';

const goods = {
    miscKey: 'misc_key',
    keyring: 'grip_keys',
    candlestick: 'petecandlestick',
} as const satisfies Record<string, PartnerItem>;
const ids: Record<string, number> = {
    ...Object.fromEntries(Object.entries(goods).map(([name, item]) => [name, partnerItemId(item)])),
    Herb: 205,
};

const next = (
    plan: typeof main,
    at: Resumed['at'],
    held: Resumed['held'],
    journal?: string,
    more: Partial<Resumed> = {},
) => resumed(plan, { quest: 'hero', at, held, ids, journal, ...more });

const HEAD =
    "Achietties will let me into the Heroes' Guild if I can get: 1) An Entranan firebird feather. I should check if anyone important on Entrana knows where I can find an Entrana firebird. 2) A cooked lava eel. I should speak to a fishing expert.";
const NO_ARMBAND = `${HEAD} 3) A master thief's armband.`;

const FALADOR = { x: 2965, z: 3380 };
const VARROCK = { x: 3243, z: 3384 };
const PARROT = { x: 2791, z: 3186 };
const RUNES = { 'Law rune': 1, 'Air rune': 1, 'Fire rune': 1, 'Water rune': 1 };

describe('heroes-quest begun again', () => {
    const JOINED = `${NO_ARMBAND} I worked with the Phoenix Gang when I was searching for the Shield of Arrav. I should visit their hideout, maybe they can help me.`;
    const SPOKE = `${JOINED} I spoke to Straven about the Master Thieves Armband.`;
    const TO_ALFONSE = `${SPOKE} He told me that I can get one by stealing Pete's Candlestick I should use the password he gave me at Brimhaven`;
    const PASSWORD = `${SPOKE} Then I told Alfonse the password 'Gherkin'.`;
    const TO_CHARLIE = `${PASSWORD} He said I should speak to Charlie round the back`;
    const DOOR = `${PASSWORD} Charlie told me about a secret door into Scarface Pete's hideout, but he couldn't find a way of getting through it.`;
    const TO_GRIP = `${DOOR} Maybe another player can help me get through this door?`;
    const RIVAL =
        'A rival gang member collected a candlestick for me after I killed Grip and got the Treasure Room key for them.';
    const GRIP_DEAD = `${DOOR} ${RIVAL} As soon as they have given me my candlestick I should head back to Varrock and give it to Straven for my reward`;
    const REWARDED = `${HEAD} 3) A master thief's armband - I now have one! I spoke to Straven about the Master Thieves Armband. Then I told Alfonse the password 'Gherkin'. Charlie told me about a secret door into Scarface Pete's hideout, but he couldn't find a way of getting through it. ${RIVAL} I gave Straven Scarface Pete's candlestick, and in reward he gave me a Master Thieves Armband to prove my skills.`;

    const OUT = { ...RUNES, 'Ice gloves': 1, 'Fishing bait': 1, 'Fishing rod': 1, 'Blamish snail slime': 1 };
    const FEATHER = { ...OUT, 'Fire feather': 1 };
    const ARMED = { ...FEATHER, 'Maple shortbow': 1, 'Steel arrow': 1 };
    const HOME = { ...FEATHER, "Thieves' armband": 1, 'Rune scimitar': 1 };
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
        ['no slime yet', FALADOR, { ...RUNES, 'Ice gloves': 1 }, TO_ALFONSE, 'tackle'],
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

    test('he shoots only from the tile at the slit', () => {
        const more = { worn: ['Maple shortbow', 'Steel arrow'] };
        expect(next(main, { x: 2780, z: 3197 }, { 'Fire feather': 1, miscKey: 1 }, TO_GRIP, more)).toBe('to-slit');
        expect(next(main, SLIT, { 'Fire feather': 1, miscKey: 1 }, TO_GRIP, more)).toBe('grip');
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
            ['the potion', DRUIDS, { ...held, 'Unfinished potion': 1 }, 'oil'],
            ['the oil', DRUIDS, { ...held, 'Blamish oil': 1 }, 'oil-rod'],
            ['the rod, no key', DRUIDS, rodReady, 'to-jailer'],
            ['the jail key', { x: 2931, z: 9693 }, { ...rodReady, 'Jail key': 1 }, 'door'],
            ['the dusty key', { x: 2925, z: 9700 }, { ...rodReady, 'Dusty key': 1 }, 'eel'],
            ['a raw eel', EELS, { ...rodReady, 'Raw lava eel': 1 }, 'fire'],
        ])('%s', (_name, at, pack, phase) => {
            expect(next(main, at, pack, REWARDED, worn)).toBe(phase);
        });
        test('only a harralander is identified; the others go when the pack is full', () => {
            const other = { ...worn, ids: { ...ids, Herb: 199 } };
            expect(next(main, DRUIDS, { ...held, Herb: 1 }, REWARDED, other)).toBe('druids');
            expect(next(main, DRUIDS, { ...rodless, Herb: 21 }, REWARDED, other)).toBe('other-herbs');
        });
    });
});

describe('heroes-quest-partner begun again', () => {
    const KATRINE = `${NO_ARMBAND} Katrine (the leader of the Black Arm Gang in south-west Varrock) can help me.`;
    const SPOKE = `${NO_ARMBAND} I spoke to Katrine about the master thief's armband. She told me I can get one by stealing one of Pete's candlesticks.`;
    const TO_GRUBOR = `${SPOKE} I should say the password she gave me at the Black Arm hideout in Brimhaven. It's located south-east of the Shrimp and Parrot.`;
    const LET_IN = `${SPOKE} I used the Black Arm password to enter the Brimhaven Black Arm hideout, south-east of the Shrimp and Parrot.`;
    const TROBERT = `${LET_IN} Trobert, the Brimhaven Black Arm leader, told me that the key to the treasure room is carried by Grip, Scarface Pete's head guard. He provided me with the ID papers of Grip's new deputy, a deserter from the Black Knight's Fortress.`;
    const TO_GARV = `${TROBERT} I need to disguise myself as Hartigen the Black Knight in order to get inside Scarface Pete's mansion.`;
    const PASSED = `${TROBERT} I managed to pass myself off as Hartigen the Black Knight and enter Scarface Pete's mansion.`;
    const TO_GRIP = `${PASSED} Now I need to present myself to Grip, the head guard.`;
    const PRESENTED = `${PASSED} I presented myself to Grip, who has the key to the treasure room.`;
    const DEPUTY = `${PRESENTED} I can move around the hideout, but now I need Grip's key  to get into the treasure room and get the candlestick. Maybe another player can help me discreetly defeat Grip?`;
    const LOOTED = `${PRESENTED} With the help of a Phoenix Gang member who killed Grip for me, I managed to get a candlestick from the chest in the treasure room of Scarface Pete's mansion. After rewarding the player who assisted me, I should take the Pete's candlestick to Katrine for my master thief's armband.`;

    const worn = ['Black full helm', 'Black platebody', 'Black platelegs'];
    const HALL = { x: 2774, z: 3190 };
    const TREASURY = { x: 2765, z: 3197 };
    test.each([
        ['nothing read yet', FALADOR, {}, undefined, 'journal-read'],
        ['Katrine next, far away', FALADOR, {}, KATRINE, 'to-katrine'],
        ['Katrine next', VARROCK, {}, KATRINE, 'katrine-start'],
        ['to Brimhaven', VARROCK, {}, TO_GRUBOR, 'to-ardougne'],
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
        ['his own to Katrine', PARROT, { candlestick: 1 }, LOOTED, 'to-katrine'],
        ['before Katrine', VARROCK, { candlestick: 1 }, LOOTED, 'katrine'],
    ])('%s', (_name, at, held, journal, phase) => {
        expect(next(partner, at, held, journal, { worn })).toBe(phase);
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
        test('not for a stranger at the slit', () => {
            expect(lure({ x: 2780, z: 3198 }, POST, 'Somebody')).toBe('wait-for-shot');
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
