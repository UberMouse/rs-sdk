// The teleport runes along the bank stops of the route: taken by a prep, kept through purchases.
import { describe, expect, test } from 'bun:test';
import type { PlanDef, PlanView } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import { runeKit } from '../../plans/lib/rune-kit';
import shantay from '../../plans/shantay-shopping';
import supplies from '../../plans/slayer-supplies';
import { SLAYER_RUNES, SLAYER_VISIT_LAWS } from '../../plans/lib/ironman';
import { world } from '../world';

const ARDOUGNE_BANK = { x: 2655, z: 3283 };
const SKILLS = ['Slayer', 'Attack', 'Strength', 'Defence', 'Hitpoints', 'Runecraft', 'Smithing', 'Prayer', 'Ranged'];
const base = SKILLS.reduce((w, skill) => w.skill(skill, 1, 0), world().player({ at: ARDOUGNE_BANK }));
/** `w` as a plan sees it, with that many earlier runs of a phase. */
const seen = (w: typeof base, bank: Record<string, number>, runs: Record<string, number> = {}): PlanView => ({
    ...routeView(w.build(), new Map(Object.entries(bank))),
    runs: (name: string) => runs[name] ?? 0,
    timesDone: (name: string) => runs[name] ?? 0,
    lastFailed: () => false,
    lastDone: () => false,
});
const picked = (plan: PlanDef, v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

describe('rune-kit', () => {
    test('runs at a bank that holds teleport runes, and nowhere else', () => {
        expect(runeKit.until(seen(base, { 'Law rune': 5 }))).toBe(false);
        expect(runeKit.until(seen(base, { 'Law rune': 0, Coins: 9 }))).toBe(true);
        expect(runeKit.until(seen(base.player({ at: { x: 2700, z: 3400 } }), { 'Law rune': 5 }))).toBe(true);
        // no record of the bank: no detour to look
        expect(runeKit.until(routeView(base.build(), null))).toBe(true);
    });
});

describe('slayer-supplies', () => {
    const banked = { Rope: 28, 'Shantay pass': 28, 'Ball of wool': 1, Coins: 1_000 };
    const bought = Object.entries({ ...SLAYER_RUNES, 'Law rune': SLAYER_VISIT_LAWS });

    test('is met with the bought runes in the pack, and stashes no runes', () => {
        const v = seen(
            bought.reduce((w, [rune, n]) => w.inv(rune, n), base),
            banked,
        );
        expect(supplies.until!(v)).toBe(true);
        expect(supplies.phases.find(p => p.name === 'stash')!.when!(v)).toBe(false);
    });
    test('anything else it bought still goes to the bank', () => {
        const v = seen(bought.reduce((w, [rune, n]) => w.inv(rune, n), base).inv('Rope', 2, { id: 954 }), banked, {
            open: 1,
        });
        expect(supplies.until!(v)).toBe(false);
        expect(picked(supplies, v)).toBe('stash');
    });
});

describe('the sickle mould of shantay-shopping', () => {
    const purse = base.inv('Coins', 2_000);

    test('is bought once on the way, and never holds the shopping up', () => {
        const kit = { kit: 1 };
        expect(picked(shantay, seen(purse, { Coins: 1 }, kit))).toBe('mould');
        // sold out: Shantay is next, and the mould is not asked for again
        expect(picked(shantay, seen(purse, { Coins: 1 }, { ...kit, mould: 1 }))).toBe('buy');
        expect(picked(shantay, seen(purse, { Coins: 1, 'Sickle mould': 1 }, kit))).toBe('buy');
        expect(picked(shantay, seen(purse, { Coins: 1, 'Silver sickle': 1 }, kit))).toBe('buy');
        expect(picked(shantay, seen(purse.quests({ druidspirit: 'started' }), { Coins: 1 }, kit))).toBe('buy');
    });
});
