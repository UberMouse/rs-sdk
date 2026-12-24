// Druidic Ritual from any account: kill/loot the four raw meats, Kaqemeex (start), Sanfew (start),
// Cauldron of Thunder in Taverley Dungeon (use the four meats), Sanfew (enchanted meats), Kaqemeex (finish).
// Phases are chosen from the held items and the quest tab. Needs ~3 food.
import { foodOf, FOODS, PLAIN_FOOD } from '@conductor/lib/food';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import { noPestle, PESTLE } from '@conductor/plans/lib/ironman';
import { one, upTo } from '@conductor/plans/lib/phases';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { seesNpc } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    buy,
    type Cond,
    did,
    fight,
    finished,
    held,
    inCombat,
    inv,
    not,
    posZ,
    questSteps,
    ran,
    readJournal,
    started,
    talk,
    useEach,
    who,
    within,
    written,
} from '@conductor/plans/lib/quest-steps';

const ID = 'druid';
const on = started(ID);
const FIGHT = { food: [...FOODS], skill: 'Strength' as const, allowMaxed: true };
const KAQEMEEX = who(/Kaqemeex/, [2925, 3486, 4, 0]);
const SANFEW = who(/Sanfew/, [2897, 3426, 2, 1]);
const RAW = ['Raw beef', 'Raw chicken', 'Raw rat meat', 'Raw bear meat'];
const ENCHANTED = ['Enchanted beef', 'Enchanted chicken', 'Enchanted rat', 'Enchanted bear'];
const food = inv(foodOf());
const anyRaw = any(...RAW);
const allRaw = all(...RAW);
const anyEnchanted = any(...ENCHANTED);
/** What the quest uses; anything else in a crowded pack is banked first. */
const KEEP = [...FOODS, ...RAW, ...ENCHANTED, 'Coins', ...TELEPORT_KIT];
/** Free slots under this leave no room for the four meats beside the food. */
const ROOM = 6;
const crowded: Cond = v => v.free < ROOM && v.state.inventory.some(i => !KEEP.includes(i.name));
const underground = posZ.gt(9000);
// Restart-safe: "Sanfew has been spoken to" is read from position: the bot is in Sanfew's upstairs room or underground
// in Taverley Dungeon (it only goes there from Sanfew with the raws).
const spokeToSanfew = any(underground, within(2897, 3426, 6, 1));

/**
 * The journal still asks for the meats: with none held they were lost (a death drops them all), not handed in. It is
 * read as the plan starts, so a hand-in since then has the last word.
 */
const meatsDue = all(ran('sanfew-turnin').none, written(ID, /need me to place|speak to Sanfew/i));

const suitNear = seesNpc('Suit of armour', undefined, n => n.reachable !== false);

const hunt = (name: string, target: string, meat: string, area: [number, number, number]) =>
    fight(name, target, area, [`!${meat}`, not(anyEnchanted), food.ge(3), v => !v.questDone(ID)], {
        p: { ...FIGHT, loot: [meat] },
        until: held(meat),
        retryUnhurt: 3,
    });

export default questSteps(ID, {
    name: 'druidic-ritual',
    description:
        'Druidic Ritual: four raw meats (Lumbridge chickens, cows, giant rats; Taverley bears), Kaqemeex, Sanfew, Cauldron of Thunder, Sanfew, Kaqemeex.',
    // The hunts start on three food, which `bank-food` takes from the bank when fewer are held.
    bankNeeds: [{ item: PLAIN_FOOD, count: 3 }],
    // With the four meats held, raw or enchanted, no hunt is left and no food is needed.
    needsUnless: any(food.ge(3), allRaw, anyEnchanted, finished(ID)),
    fails: { retryUnhurt: 3 },
    // Which meats are held, enchanted or taken to Sanfew; hunting more of one meat does not count.
    flags: { ...Object.fromEntries(RAW.map(r => [r, r])), enchanted: anyEnchanted, sanfew: spokeToSanfew },
    steps: [
        readJournal(ID, 'kaqemeex-start'),
        // An earlier quest's leftovers (a pack of rune essence) leave no room, and the hunts would eat the food for it.
        bank('bank-junk', undefined, { keep: KEEP, take: takeRunes }, [crowded, not(finished(ID)), not(underground)], {
            optionalItems: TELEPORT_KIT,
        }),
        bank(
            'bank-food',
            undefined,
            { take: [{ fill: PLAIN_FOOD, count: 8 }, ...takeRunes, upTo('Coins', 10)] }, // the coins: Jatix's Pestle
            [did('bank-food').none, food.lt(3)],
            { optionalItems: TELEPORT_KIT },
        ),
        // The animated suit at the cauldron door: fight it before anything else underground. With nothing raw left to dip
        // there is no door to pass, and one behind it cannot be reached: the combat flag outlasts the way out.
        fight('suit', 'Suit of armour', [2887, 9830, 6], [underground, suitNear, any(inCombat, anyRaw)], {
            p: FIGHT,
            skip: true,
        }),
        // Jatix's shop is under Sanfew's room: bought now, Eadgar's Ruse has it, and an empty shelf leaves two more chances
        // (Holy Grail's Entrana, buy-pestle).
        buy(
            'pestle',
            'Jatix',
            { x: 2899, z: 3427, level: 0 },
            one(PESTLE),
            [on, not(anyRaw), not(anyEnchanted), not(meatsDue), ran('pestle').none, noPestle, v => v.coins >= 10],
            { skip: true },
            { patience: 0 },
        ),
        talk('kaqemeex-finish', KAQEMEEX, [on, not(anyRaw), not(anyEnchanted), not(meatsDue)]),
        talk('sanfew-turnin', SANFEW, ENCHANTED),
        // The room shows him spoken to; a talk that just failed there does not, and until then the cauldron does nothing.
        useEach(
            'cauldron',
            RAW,
            /Cauldron of Thunder/,
            [2892, 9830, 2, 0],
            [anyRaw, on, spokeToSanfew, v => !v.lastFailed('sanfew-start')],
            { skip: 8 },
        ),
        talk('sanfew-start', SANFEW, [on, ...RAW], {
            ch: ['sent to assist|help purify|assist you|meant to be doing', 'do that then|get on with it'],
        }),
        talk('kaqemeex-start', KAQEMEEX, [not(begun(ID)), ...RAW], {
            ch: ['search of a quest', 'Ok, I will try'],
        }),
        hunt('chicken', 'Chicken', 'Raw chicken', [3231, 3295, 8]),
        hunt('cow', 'Cow', 'Raw beef', [3253, 3290, 12]),
        hunt('rat', 'Giant rat', 'Raw rat meat', [3208, 3178, 10]),
        hunt('bear', 'Bear', 'Raw bear meat', [2965, 3470, 12]),
    ],
});
