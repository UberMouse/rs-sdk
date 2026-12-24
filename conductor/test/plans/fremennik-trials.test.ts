// The Fremennik Trials begun again with the dialog history lost: the quest journal (viking_journal.rs2), the pack and the
// place say how far it is.
import { describe, expect, test } from 'bun:test';
import fremennik from '../../plans/fremennik-trials';
import { paramsOf, viewOf } from '../view';
import { world } from '../world';
import { type Resumed, resumed } from './resumed';

const NAV = "I now have the Navigator's vote at the council.";
const MERCHANT = 'The Merchant will vote for me if I can pass his trial.';
const MERCHANT_WON = "I now have the Merchant's vote at the council.";
const HUNTER = 'The Hunter will vote for me if I can pass his trial.';
const HUNTER_WON = "I now have the Hunter's vote at the council.";
const BARD = 'The Bard will vote for me if I can pass his trial';
const BARD_WON = "I now have the Bard's vote at the council.";
const REVELLER = 'The Reveller will vote for me if I can pass his trial';
const REVELLER_WON = "I now have the Reveller's vote at the council";
const SEER = 'The Seer will vote for me if I can pass his trial';
const SEER_WON = "I now have the Seer's vote at the council";
const WARRIOR = 'The Warrior will vote for me if I can pass his trial';
const WARRIOR_WON = "I now have the Warrior's vote at the council";
const ASKED = 'All Askeladden wants is some money!';
const GOODS = 'I should use my trade goods to try and get the flower';
const FOUR = [NAV, MERCHANT_WON, HUNTER_WON, BARD_WON, REVELLER_WON].join(' ');

const HALL = { x: 2658, z: 3669 };
const LALLI = { x: 2770, z: 3622 };
const TOWN = { x: 2658, z: 3660 };
const KIT = {
    Coins: 5300,
    Tinderbox: 1,
    Beer: 1,
    Knife: 1,
    'Raw shark': 1,
    Onion: 1,
    Potato: 1,
    Cabbage: 1,
    'Rune axe': 1,
};
/** What is still to come once the vegetables are in the stew. */
const LATE = { Coins: 300, Tinderbox: 1, Beer: 1, 'Raw shark': 1 };
const TALISMAN = "Hunters' talisman";
const next = (r: Omit<Resumed, 'quest'>) => resumed(fremennik, { quest: 'viking', worn: ['Rune scimitar'], ...r });

/** The fourth form, struck. */
const facing = (at: Resumed['at'], his: { x: number; z: number }) =>
    world().player({ at }).npc('Koschei the deathless', his.x, his.z, { id: 1293, hp: 255, attacking: true });

describe('fremennik-trials begun again', () => {
    test.each([
        ['nothing read yet', HALL, KIT, undefined, 'journal-read'],
        ['no trial begun', HALL, KIT, "I don't have any votes yet", 'start-sigmund'],
        ['the sailor comes first', HALL, KIT, MERCHANT, 'ask-sailor'],
        [
            'the bard has been asked, his trial not begun',
            HALL,
            KIT,
            `${MERCHANT} The bard is looking for some new boots...`,
            'start-olaf',
        ],
        [
            'the hunter has been asked',
            HALL,
            { ...KIT, [TALISMAN]: 1 },
            `${MERCHANT} The hunter is looking for a custom bowstring... ${HUNTER} ${BARD}`,
            'ask-skul',
        ],
        [
            'all are asked: the Draugen',
            HALL,
            { ...KIT, [TALISMAN]: 1 },
            `${NAV} ${MERCHANT} ${ASKED} ${HUNTER} ${REVELLER} ${BARD}`,
            'draugen-forest',
        ],
        [
            'the hunt over: the branch',
            LALLI,
            KIT,
            `${NAV} ${MERCHANT} ${ASKED} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'olaf-branch',
        ],
        [
            'the lyre cut: Lalli',
            LALLI,
            { ...KIT, 'Unstrung lyre': 1 },
            `${NAV} ${MERCHANT} ${ASKED} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'olaf-lalli',
        ],
        [
            'the rock in hand: the note',
            TOWN,
            { ...KIT, 'Unstrung lyre': 1, 'Pet rock': 1 },
            `${NAV} ${MERCHANT} ${ASKED} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'chain-askeladden',
        ],
        [
            'the flower in hand',
            TOWN,
            { ...KIT, 'Unstrung lyre': 1, 'Pet rock': 1, 'Exotic flower': 1 },
            `${NAV} ${MERCHANT} ${GOODS} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'chain-sigmund',
        ],
        [
            'the stew',
            LALLI,
            { ...KIT, 'Unstrung lyre': 1, 'Pet rock': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'stew-onion',
        ],
        [
            'the rock left for the stew',
            LALLI,
            { ...LATE, 'Unstrung lyre': 1, 'Pet rock': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'stew-rock',
        ],
        [
            'the fleece',
            { x: 2712, z: 3471, level: 1 },
            { ...LATE, 'Unstrung lyre': 1, 'Golden fleece': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'olaf-spin',
        ],
        [
            'the lyre strung: the keg',
            { x: 2712, z: 3471 },
            { Coins: 300, Lyre: 1, 'Raw shark': 1, Beer: 1, Tinderbox: 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'keg-buy',
        ],
        [
            'the keg bought: the workman',
            { x: 2695, z: 3495 },
            { Lyre: 1, 'Raw shark': 1, Beer: 1, Tinderbox: 1, 'Low alcohol keg': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'keg-workman',
        ],
        [
            'the altar',
            { x: 2655, z: 3592 },
            { Lyre: 1, 'Raw shark': 1, 'Strange object': 1, Tinderbox: 1, 'Low alcohol keg': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'olaf-altar',
        ],
        [
            'the firecracker',
            HALL,
            { 'Enchanted lyre': 1, 'Strange object': 1, Tinderbox: 1, 'Low alcohol keg': 1 },
            `${NAV} ${MERCHANT_WON} ${HUNTER_WON} ${REVELLER} ${BARD}`,
            'keg-light',
        ],
        ['only the seer and the warrior are left', HALL, {}, FOUR, 'start-peer-later'],
        ["Peer's trial begun with a pack", TOWN, { Knife: 1 }, `${FOUR} ${SEER}`, 'peer-bank'],
        ['the warrior', TOWN, {}, `${FOUR} ${SEER_WON}`, 'start-thorvald-later'],
        ['the arena', TOWN, {}, `${FOUR} ${SEER_WON} ${WARRIOR}`, 'koschei-enter'],
        ['seven votes', HALL, {}, `${FOUR} ${SEER_WON} ${WARRIOR_WON}`, 'brundt-finish'],
    ])('%s', (_name, at, held, journal, step) => {
        const bare = journal?.includes(SEER_WON) || journal?.includes(SEER);
        expect(next({ at, held, journal, ...(bare && { worn: [] }) })).toBe(step);
    });

    const HUNTING = `${NAV} ${MERCHANT} ${ASKED} ${HUNTER} ${REVELLER} ${BARD}`;
    const hunt = (at: Resumed['at'], failed?: string) =>
        next({ at, held: { ...KIT, [TALISMAN]: 1 }, journal: HUNTING, failed });
    test('a failed hunt goes to the forest from the river, the town and the south, and off the ledge to the south', () => {
        expect(hunt({ x: 2681, z: 3715 }, 'draugen-locate')).toBe('draugen-reset');
        expect(hunt({ x: 2681, z: 3630 }, 'draugen-locate')).toBe('draugen-locate');
        expect(hunt({ x: 2700, z: 3604 }, 'draugen-locate')).toBe('draugen-south');
        expect(hunt({ x: 2700, z: 3562 }, 'draugen-locate')).toBe('draugen-reset');
        expect(hunt({ x: 2700, z: 3562 })).toBe('draugen-locate');
    });

    test('cut off in a fight, with no journal to be had, the fight comes first and nothing goes by a guess', () => {
        const fighting = (npc: string, at: Resumed['at'], reads = 0) =>
            next({ at, held: { ...KIT, [TALISMAN]: 1 }, npcs: [npc], inCombat: true, reads });
        expect(fighting('The Draugen', { x: 2690, z: 3625 })).toBe('draugen-met');
        expect(fighting('Wolf', { x: 2690, z: 3625 })).toBe('wolf-met');
        expect(fighting('Warrior', TOWN)).toBe('unread');
        const arena = { x: 2671, z: 10098, level: 2 };
        expect(next({ at: arena, worn: [], npcs: ['Koschei the deathless'], inCombat: true })).toBe('koschei-guarded');
        expect(next({ at: arena, worn: [] })).toBe('journal-read');
        expect(next({ at: arena, worn: [], reads: 2 })).toBe('koschei-again');
    });

    // a walk to its own tile takes nobody out of a fight (lib/plan/fight-on.ts `leadsNowhere`), and he stays behind a pillar
    test("the last stand is a walk onto his tile, not onto that of another player's", () => {
        const w = facing({ x: 2668, z: 10091, level: 2 }, { x: 2668, z: 10090 }).npc(
            'Koschei the deathless',
            2671,
            10098,
            {
                id: 1293,
            },
        );
        const state = w.build();
        state.prayers = { ...state.prayers, prayerPoints: 0 };
        const v = viewOf(fremennik, state);
        const chosen = fremennik.phases.filter(p => p.name.startsWith('koschei-last-') && p.when!(v));
        expect(chosen).toHaveLength(1);
        expect(paramsOf(fremennik, chosen[0]!.name, v)).toMatchObject({ to: { x: 2668, z: 10090 }, tolerance: 0 });
    });

    test("another player's Koschei: a fight that found none of the bot's own is begun again from the ladder", () => {
        const at = { x: 2671, z: 10098, level: 2 };
        const beside = (maxHp?: number) =>
            world().player({ at }).npc('Koschei the deathless', at.x, at.z, { id: 1292, hp: maxHp, maxHp });
        const chosen = (maxHp?: number) => {
            const v = viewOf(fremennik, beside(maxHp), {
                last: { phase: 'koschei-fight', status: 'failed', reason: '' },
            });
            return fremennik.phases.filter(p => /^koschei-(again|rise)$/.test(p.name) && p.when!(v)).map(p => p.name);
        };
        expect(chosen()).toEqual(['koschei-again']);
        expect(chosen(70)).toEqual(['koschei-rise']);
    });

    test('too few Hitpoints for the hunt: fish is fetched, and a Cabbage is none', () => {
        const at = { x: 2690, z: 3630 };
        const pack = { ...KIT, [TALISMAN]: 1, Lobster: 0 };
        expect(next({ at, held: pack, hp: 38, journal: HUNTING })).toBe('kit');
        expect(next({ at, held: { ...pack, Lobster: 1 }, hp: 38, journal: HUNTING })).toBe('draugen-locate');
    });

    test('the Draugen is fought without fish, behind the prayer', () => {
        const fights = fremennik.phases.filter(p => /^draugen-(fight|met)/.test(p.name));
        expect(fights).toHaveLength(3);
        for (const p of fights) expect(p.params).toMatchObject({ foodless: true, flick: 'Protect from Melee' });
    });

    test('out of the arena when Koschei cannot be fought behind the prayer', () => {
        const at = { x: 2671, z: 10098, level: 2 };
        const journal = `${FOUR} ${SEER_WON} ${WARRIOR}`;
        expect(next({ at, worn: [], journal, failed: 'koschei-fight' })).toBe('koschei-again');
    });

    test('a talisman with the Draugen bound in it goes to Sigli', () => {
        expect(
            next({
                at: HALL,
                held: { ...KIT, [TALISMAN]: 1 },
                ids: { [TALISMAN]: 3696 },
                journal: `${NAV} ${MERCHANT} ${ASKED} ${HUNTER} ${BARD_WON} ${REVELLER}`,
            }),
        ).toBe('sigli-finish');
    });

    test('each of its fights runs with a maxed combat skill too', () => {
        const fights = fremennik.phases.filter(p => /fight|koschei-(guarded|strike)/.test(p.name));
        expect(fights.length).toBeGreaterThanOrEqual(6);
        for (const p of fights) expect({ [p.name]: p.params }).toMatchObject({ [p.name]: { allowMaxed: true } });
    });
});
