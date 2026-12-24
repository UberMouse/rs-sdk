// Every walk of the fresh Iron Man route that casts a teleport, with the runes left after it: a change of the route, of
// what a leg saves for or of a purchase shows here as the casts that move. The walks are c6fresh1's (2026-12-22, `bun
// conductor/tools/long-walks.ts <runs> --min 12 --json`): `foot` and `ways` are the walk planner's run ticks from where each
// began, `played` a cast whose way there was none to compare with. Walks the route no longer makes are left out, and those
// that start where the runes are still banked. The table is the runes' arithmetic: that a walk casts, and what refuses it, is
// test/actions/walk-spells.test.ts.
import { describe, expect, test } from 'bun:test';
import { missingRunes, TELEPORTS, type TeleportName } from '../actions/teleport';
import { leavesKept, SPELL_MIN_SAVING_TICKS } from '../actions/walk/spells';
import type { LegSpec } from '../lib/route';
import { effectivePlan } from '../lib/route';
import { routeView } from '../lib/route-view';
import type { PlanDef } from '../lib/plan';
import { TELEPORT_KIT } from '../lib/teleport-kit';
import { FIRST_VISIT } from '../plans/guild-runes-ironman';
import { TELEPORT_VISIT } from '../plans/guild-runes-teleport';
import { SLAYER_RUNES, SLAYER_VISIT_LAWS, YEW_KIT_LAWS } from '../plans/lib/ironman';
import ironman from '../routes/ironman';
import { world } from './world';

interface Walk {
    leg: string;
    phase: string;
    foot?: number;
    ways?: Partial<Record<TeleportName, number>>;
    played?: TeleportName;
    staff?: string;
}
type Runes = Record<string, number>;

/** A visit tops the runes up to these counts. */
const VISITS = {
    'yew-kit': { 'Law rune': YEW_KIT_LAWS },
    'guild-runes': Object.fromEntries(
        Object.entries(FIRST_VISIT)
            .filter(([rune]) => TELEPORT_KIT.includes(rune))
            .map(([rune, count]) => [rune, count(undefined as never)]),
    ),
    'slayer-supplies': { 'Law rune': SLAYER_VISIT_LAWS, ...SLAYER_RUNES },
} satisfies Record<string, Runes>;

const PLAYED: (Walk | { bought: keyof typeof VISITS } | { spent: Runes })[] = [
    { leg: 'agility-99', phase: 'to-gnome', played: 'camelot', staff: 'Staff of air' },
    { leg: 'agility-99', phase: 'to-edge', played: 'varrock', staff: 'Staff of air' },
    { leg: 'rune-mysteries', phase: 'duke', played: 'lumbridge', staff: 'Staff of air' },
    { leg: 'rune-mysteries', phase: 'aubury-package', played: 'varrock', staff: 'Staff of air' },
    { leg: 'rune-mysteries', phase: 'sedridor-notes', played: 'lumbridge', staff: 'Staff of air' },
    { leg: 'shantay-shopping', phase: 'kit', foot: 214, ways: { varrock: 149, lumbridge: 157 }, staff: 'Staff of air' },
    { leg: 'shantay-shopping', phase: 'forge', foot: 106, ways: { varrock: 19 }, staff: 'Staff of air' },
    { leg: 'priest-in-peril', phase: 'bucket', played: 'varrock', staff: 'Staff of air' },
    { leg: 'priest-in-peril', phase: 'enter-mine', played: 'varrock', staff: 'Staff of air' },
    { leg: 'priest-in-peril', phase: 'enter-mine', played: 'varrock', staff: 'Staff of air' },
    { leg: 'priest-in-peril', phase: 'enter-mine', played: 'varrock', staff: 'Staff of air' },
    { leg: 'druidic-ritual', phase: 'bank-food', foot: 126, ways: { varrock: 28 }, staff: 'Staff of air' },
    { leg: 'druidic-ritual', phase: 'cow', foot: 108, ways: { lumbridge: 52 } },
    { leg: 'druidic-ritual', phase: 'bear', foot: 192, ways: { falador: 53, varrock: 139 } },
    { leg: 'crafting80', phase: 'get-shears', foot: 337, ways: { camelot: 125, falador: 296 } },
    { leg: 'knights-sword/ks-prep', phase: 'shop-containers', played: 'falador' },
    { leg: 'knights-sword/ks-prep', phase: 'smelt-iron', foot: 73, ways: { falador: 11 } },
    { leg: 'knights-sword/ks-prep', phase: 'cook-pie', played: 'falador' },
    { leg: 'knights-sword', phase: 'reldo', played: 'varrock' },
    { leg: 'knights-sword', phase: 'thurgo-pie', played: 'falador' },
    { leg: 'knights-sword', phase: 'squire-report', foot: 107, ways: { falador: 26 } },
    { leg: 'knights-sword', phase: 'squire-finish', foot: 142, ways: { falador: 26 } },
    { leg: 'elemental-workshop/ew-prep', phase: 'make-room', foot: 264, ways: { camelot: 23 } },
    { leg: 'elemental-workshop', phase: 'bookcase', played: 'camelot' },
    { leg: 'merlins-crystal', phase: 'arthur-start', played: 'camelot' },
    { leg: 'merlins-crystal', phase: 'altar-check', foot: 339, ways: { varrock: 130, falador: 194, lumbridge: 240 } },
    { leg: 'merlins-crystal', phase: 'hive', foot: 331, ways: { camelot: 5, falador: 209 } },
    { leg: 'merlins-crystal', phase: 'lady', foot: 177, ways: { falador: 68 } },
    { leg: 'merlins-crystal', phase: 'summon', foot: 256, ways: { camelot: 25 } },
    { leg: 'holy-grail', phase: 'galahad', played: 'camelot' },
    { leg: 'holy-grail', phase: 'gear', foot: 123, ways: { camelot: 23 } },
    { leg: 'holy-grail', phase: 'ship-karamja', foot: 328, ways: { lumbridge: 110, falador: 131, varrock: 143 } },
    { leg: 'holy-grail', phase: 'sacks', foot: 167, ways: { falador: 68 } },
    { leg: 'holy-grail', phase: 'arthur-finish', played: 'camelot' },
    { bought: 'yew-kit' },
    { leg: 'yew-kit', phase: 'to-camelot', played: 'camelot' },
    { leg: 'fletch-arrows', phase: 'buy-tips', foot: 114, ways: { camelot: 40 } },
    {
        leg: 'lost-city',
        phase: 'start',
        foot: 410,
        ways: { lumbridge: 67, falador: 126, varrock: 144, camelot: 313 },
        staff: 'Staff of fire',
    },
    { leg: 'buy-pickaxe', phase: 'shop', foot: 182, ways: { falador: 121 } },
    { leg: 'guild-runes', phase: 'bank-coins', foot: 458, ways: { camelot: 208, falador: 380 } },
    { bought: 'guild-runes' },
    { leg: 'death-plateau', phase: 'start', foot: 129, ways: { falador: 89 }, staff: 'Staff of fire' },
    { leg: 'troll-stronghold/troll-food', phase: 'bank', foot: 93, ways: { falador: 17 }, staff: 'Staff of fire' },
    { leg: 'eadgars-ruse', phase: 'sanfew-start', foot: 256, ways: { falador: 67, camelot: 152, varrock: 170 } },
    { leg: 'eadgars-ruse', phase: 'tele-south', played: 'falador' },
    { leg: 'eadgars-ruse', phase: 'tele-south', played: 'falador' },
    { leg: 'goutweed-food', phase: 'prep', foot: 182, ways: { camelot: 36 } },
    // what Herblore cast in c6fresh1
    { spent: { 'Law rune': 80, 'Water rune': 40, 'Fire rune': 40 } },
    { leg: 'slayer-food', phase: 'bank', foot: 186, ways: { lumbridge: 27, varrock: 103 }, staff: 'Staff of air' },
    {
        leg: 'slayer-supplies',
        phase: 'coins',
        foot: 449,
        ways: { camelot: 125, falador: 296, varrock: 399, trollheim: 407 },
        staff: 'Staff of air',
    },
    { bought: 'slayer-supplies' },
    {
        leg: 'power-amulet',
        phase: 'bank',
        foot: 219,
        ways: { lumbridge: 27, varrock: 103, falador: 179 },
        staff: 'Staff of air',
    },
];

/** What the legs' needs ask the level of. */
const SKILLS = ['Herblore', 'Slayer', 'Attack', 'Strength', 'Defence', 'Hitpoints', 'Runecraft'];

/** The leg or prep as the route runs it: its `spells` say what a cast must leave. */
function specOf(name: string): LegSpec {
    const [leg, prep] = name.split('/');
    const found = ironman.legs.find(l => l.name === leg)!;
    return prep ? found.prep!.find(p => p.name === prep)! : found;
}

/** The leave the leg's walks run with: its own, unless its plan refuses. */
async function leaveOf(name: string) {
    const leg = specOf(name);
    if (!leg.plan) return leg.spells;
    const plan = ((await import(`../plans/${leg.plan}`)) as { default: PlanDef }).default;
    return effectivePlan(plan, leg).def.spells;
}

/** What the walks cast, in order, and the runes held or banked after each. */
async function casts() {
    const runes: Runes = Object.fromEntries(Object.entries(TELEPORT_VISIT).map(([rune, n]) => [rune, n()]));
    const out: { at: string; spell: TeleportName; saves: number | null; left: Runes }[] = [];
    for (const w of PLAYED) {
        if ('bought' in w) {
            for (const [rune, n] of Object.entries(VISITS[w.bought])) runes[rune] = Math.max(runes[rune] ?? 0, n);
            continue;
        }
        if ('spent' in w) {
            for (const [rune, n] of Object.entries(w.spent)) runes[rune]! -= n;
            continue;
        }
        let at = SKILLS.reduce((made, skill) => made.skill(skill, 1, 0), world());
        for (const [rune, n] of Object.entries(runes)) at = at.inv(rune, n);
        if (w.staff) at = at.equipment({ name: w.staff, id: 1 });
        const state = at.build();
        const spells = await leaveOf(w.leg);
        if (spells === false) continue;
        const keep: Runes = {};
        for (const kept of (spells && spells.keep) || [])
            for (const [rune, n] of Object.entries(kept(routeView(state, null)))) keep[rune] = (keep[rune] ?? 0) + n;
        const open = (Object.entries(w.ways ?? { [w.played!]: 0 }) as [TeleportName, number][])
            .filter(([, ticks]) => w.foot === undefined || w.foot - ticks >= SPELL_MIN_SAVING_TICKS)
            .filter(([name]) => !missingRunes(state, TELEPORTS[name]).length)
            .filter(([name]) => leavesKept(state, TELEPORTS[name], keep, undefined))
            .sort((a, b) => a[1] - b[1]);
        const best = open[0];
        if (!best) continue;
        for (const r of TELEPORTS[best[0]].runes)
            if (r.name !== 'Air rune' || w.staff !== 'Staff of air')
                if (r.name !== 'Fire rune' || w.staff !== 'Staff of fire') runes[r.name]! -= r.count;
        out.push({
            at: `${w.leg}: ${w.phase}`,
            spell: best[0],
            saves: w.foot === undefined ? null : w.foot - best[1],
            left: { ...runes },
        });
    }
    return out;
}

const row = ({ at, spell, saves, left }: Awaited<ReturnType<typeof casts>>[number]) =>
    `${at} | ${spell} | ${saves ?? 'played'} | ${TELEPORT_KIT.map(rune => left[rune]).join(' ')}`;

describe('the casts of the route', () => {
    test('walk | spell | run ticks saved | Law Air Earth Water Fire left', async () => {
        expect((await casts()).map(row)).toMatchInlineSnapshot(`
          [
            "agility-99: to-gnome | camelot | played | 49 150 20 40 20",
            "agility-99: to-edge | varrock | played | 48 150 20 40 19",
            "rune-mysteries: duke | lumbridge | played | 47 150 19 40 19",
            "rune-mysteries: aubury-package | varrock | played | 46 150 19 40 18",
            "rune-mysteries: sedridor-notes | lumbridge | played | 45 150 18 40 18",
            "shantay-shopping: kit | varrock | 65 | 44 150 18 40 17",
            "shantay-shopping: forge | varrock | 87 | 43 150 18 40 16",
            "priest-in-peril: bucket | varrock | played | 42 150 18 40 15",
            "priest-in-peril: enter-mine | varrock | played | 41 150 18 40 14",
            "priest-in-peril: enter-mine | varrock | played | 40 150 18 40 13",
            "priest-in-peril: enter-mine | varrock | played | 39 150 18 40 12",
            "druidic-ritual: bank-food | varrock | 98 | 38 150 18 40 11",
            "druidic-ritual: cow | lumbridge | 56 | 37 147 17 40 11",
            "druidic-ritual: bear | falador | 139 | 36 144 17 39 11",
            "crafting80: get-shears | camelot | 212 | 35 139 17 39 11",
            "knights-sword/ks-prep: shop-containers | falador | played | 34 136 17 38 11",
            "knights-sword/ks-prep: smelt-iron | falador | 62 | 33 133 17 37 11",
            "knights-sword/ks-prep: cook-pie | falador | played | 32 130 17 36 11",
            "knights-sword: reldo | varrock | played | 31 127 17 36 10",
            "knights-sword: thurgo-pie | falador | played | 30 124 17 35 10",
            "knights-sword: squire-report | falador | 81 | 29 121 17 34 10",
            "knights-sword: squire-finish | falador | 116 | 28 118 17 33 10",
            "elemental-workshop/ew-prep: make-room | camelot | 241 | 27 113 17 33 10",
            "elemental-workshop: bookcase | camelot | played | 26 108 17 33 10",
            "merlins-crystal: arthur-start | camelot | played | 25 103 17 33 10",
            "merlins-crystal: altar-check | varrock | 209 | 24 100 17 33 9",
            "merlins-crystal: hive | camelot | 326 | 23 95 17 33 9",
            "merlins-crystal: lady | falador | 109 | 22 92 17 32 9",
            "merlins-crystal: summon | camelot | 231 | 21 87 17 32 9",
            "holy-grail: galahad | camelot | played | 20 82 17 32 9",
            "holy-grail: gear | camelot | 100 | 19 77 17 32 9",
            "holy-grail: ship-karamja | lumbridge | 218 | 18 74 16 32 9",
            "holy-grail: sacks | falador | 99 | 17 71 16 31 9",
            "holy-grail: arthur-finish | camelot | played | 16 66 16 31 9",
            "yew-kit: to-camelot | camelot | played | 99 61 16 31 9",
            "fletch-arrows: buy-tips | camelot | 74 | 98 56 16 31 9",
            "lost-city: start | lumbridge | 343 | 97 53 15 31 9",
            "buy-pickaxe: shop | falador | 61 | 96 50 15 30 9",
            "guild-runes: bank-coins | camelot | 250 | 95 45 15 30 9",
            "death-plateau: start | falador | 40 | 149 97 15 299 130",
            "troll-stronghold/troll-food: bank | falador | 76 | 148 94 15 298 130",
            "eadgars-ruse: sanfew-start | falador | 189 | 147 91 15 297 130",
            "eadgars-ruse: tele-south | falador | played | 146 88 15 296 130",
            "eadgars-ruse: tele-south | falador | played | 145 85 15 295 130",
            "goutweed-food: prep | camelot | 146 | 144 80 15 295 130",
            "slayer-food: bank | lumbridge | 159 | 63 80 14 255 90",
            "slayer-supplies: coins | camelot | 324 | 62 80 14 255 90",
            "power-amulet: bank | lumbridge | 192 | 134 340 49 255 90",
          ]
        `);
    });
    test('five Laws are left at every point up to yew-kit, for a second try of a leg', async () => {
        const all = await casts();
        const before = all.slice(
            0,
            all.findIndex(c => c.at.startsWith('yew-kit')),
        );
        expect(before.length).toBeGreaterThan(30);
        expect(Math.min(...before.map(c => c.left['Law rune']!))).toBeGreaterThanOrEqual(5);
    });
});
