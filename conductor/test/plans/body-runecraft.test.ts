// The teleport Runecraft plan: which phase runs for a state.
import { describe, expect, test } from 'bun:test';
import type { Intent, ItemSpec } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import { xpForLevel } from '../../lib/xp';
import plan, { lawNext } from '../../plans/body-runecraft';
import { countOf } from '../stock';

const PICK = 'Rune pickaxe';
const RUNES = { 'Law rune': 9, 'Water rune': 9, 'Air rune': 9 };
interface At {
    x: number;
    z: number;
}
const ARDOUGNE = { x: 2661, z: 3302 };
/** Trained by the legs before: what is left of them takes Laws too. */
const DONE = ['Herblore', 'Magic'];
/** `bank` undefined is a bank no phase of the run has opened yet. By default its Laws pay for every trip left. */
const view = (
    inv: Record<string, number>,
    runecraft = 60,
    worn = [PICK],
    runs = 1,
    {
        bank = { 'Law rune': 900, 'Water rune': 900, 'Air rune': 900 },
        at = ARDOUGNE,
    }: { bank?: Record<string, number> | null; at?: At } = {},
) => {
    const wearing = countOf(Object.fromEntries(worn.map(w => [w, 1])));
    return {
        x: at.x,
        z: at.z,
        within: (a: { x: number; z: number; radius: number }) =>
            Math.max(Math.abs(at.x - a.x), Math.abs(at.z - a.z)) <= a.radius,
        bank: (n: string) => (bank ? (bank[n] ?? 0) : undefined),
        inv: countOf(inv),
        held: (n: ItemSpec) => countOf(inv)(n) + wearing(n),
        worn: wearing,
        level: (skill: string) => (skill === 'Runecraft' ? runecraft : DONE.includes(skill) ? 99 : 70),
        questDone: () => true,
        runs: () => runs,
        state: {
            inventory: Object.keys(inv)
                .filter(name => inv[name]! > 0)
                .map(name => ({ name })),
            skills: [{ name: 'Runecraft', experience: xpForLevel(runecraft) }],
            equipment: worn.map((name, i) => ({ name, slot: i === 0 ? 3 : 4 })),
            player: { worldX: at.x, worldZ: at.z },
        },
    } as unknown as PlanView;
};
/** What the bank phase withdraws plainly: a bank without it fails the plan. */
const mustHave = (v: PlanView) => {
    const params = plan.phases.find(p => p.name === 'bank')!.params as (v: PlanView) => {
        kit: { item: Intent }[];
        withdraw: { item: string; upTo?: boolean }[];
    };
    const { kit, withdraw } = params(v);
    return [...kit.map(k => k.item.best), ...withdraw.filter(w => !w.upTo).map(w => w.item)];
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;

describe('body-runecraft', () => {
    test('from level 1 it banks for both talismans, wears the pickaxe and starts on air runes', () => {
        expect(first(view({}, 1, []))).toBe('bank');
        expect(first(view({ ...RUNES, 'Body talisman': 1 }, 1))).toBe('bank');
        const both = { ...RUNES, 'Body talisman': 1, 'Air talisman': 1 };
        expect(first(view({ ...both, [PICK]: 1 }, 1, []))).toBe('wear-pickaxe');
        expect(first(view(both, 1))).toBe('air');
    });

    test('from level 20 it drops the air talisman and binds body runes', () => {
        expect(first(view({ ...RUNES, 'Body talisman': 1, 'Air talisman': 1 }, 20))).toBe('drop-air-talisman');
        expect(first(view({ ...RUNES, 'Body talisman': 1 }, 20))).toBe('body');
    });

    test('an Air talisman brought in at level 20+ is banked, never dropped', () => {
        const brought = { ...RUNES, 'Body talisman': 1, 'Air talisman': 1 };
        expect(first(view(brought, 60, [PICK], 0))).toBe('bank');
        expect(first(view({ ...brought, 'Rune essence': 9 }, 60, [PICK], 0))).toBe('body');
    });

    test('a spare pickaxe in the pack does not hold the plan up', () => {
        expect(first(view({ ...RUNES, 'Body talisman': 1, [PICK]: 1 }))).toBe('body');
        expect(mustHave(view({ ...RUNES }))).toEqual(['pickaxe', 'Body talisman']);
    });

    test('a better pickaxe out of the bank is worn, and the one it replaced banked', () => {
        const pack = { ...RUNES, 'Body talisman': 1 };
        const ADAMANT = 'Adamant pickaxe';
        expect(first(view({ ...pack, [PICK]: 1 }, 60, [ADAMANT]))).toBe('wear-pickaxe');
        expect(first(view({ ...pack, [ADAMANT]: 1 }, 60, [PICK]))).toBe('bank');
        expect(first(view(pack, 60, [ADAMANT]))).toBe('body');
    });

    test('the bank phase must find whatever a trip lacks', () => {
        const everything = ['pickaxe', 'Air talisman', 'Body talisman', 'Water rune', 'Air rune', 'Law rune'];
        expect(mustHave(view({}, 1, [])).sort()).toEqual(everything.sort());
    });

    test('the weapon the pickaxe replaced is banked before the loop, not with essence held', () => {
        const loop = { ...RUNES, 'Body talisman': 1, 'Mithril scimitar': 1 };
        expect(first(view(loop))).toBe('bank');
        expect(first(view({ ...loop, 'Rune essence': 23 }))).toBe('body');
        const params = plan.phases.find(p => p.name === 'bank')!.params as (v: PlanView) => {
            depositAllExcept: string[];
        };
        expect(params(view(loop)).depositAllExcept).not.toContain('Mithril scimitar');
    });

    test('its progress is the Runecraft XP, so teleport trips are not a stall', () => {
        expect(plan.progress!(view({}))).toBe(xpForLevel(60));
    });

    test('runes short of a trip send it to the bank, but not with essence held', () => {
        const short = { ...RUNES, 'Law rune': 2, 'Body talisman': 1 };
        expect(first(view(short))).toBe('bank');
        expect(first(view({ ...short, 'Rune essence': 24 }))).toBe('body');
    });
});

describe('body-runecraft: law trips', () => {
    const LAW = 'Law talisman';
    // At level 92 the body trips left cost 258 Laws.
    const NEED = 258;
    const banked = (laws: number) => ({
        'Law rune': laws,
        [LAW]: 1,
        'Fire rune': 60,
        'Air rune': 600,
        'Water rune': 600,
    });
    const pack = { 'Law rune': 9, 'Water rune': 9, 'Air rune': 9, 'Body talisman': 1 };
    const bare = { 'Law rune': 9, 'Air rune': 9, 'Fire rune': 1 };
    const VARROCK = { x: 3213, z: 3424 };
    const at = (inv: Record<string, number>, laws: number, where: At = ARDOUGNE, level = 92, worn = [PICK]) =>
        view(inv, level, worn, 1, { bank: banked(laws), at: where });

    test('short of Laws from level 54 it banks for the cast to Varrock, then makes them', () => {
        expect(first(at(pack, 100))).toBe('law-kit');
        expect(first(at({ ...pack, 'Fire rune': 1 }, 100))).toBe('law');
        expect(first(at(pack, 0, ARDOUGNE, 53))).toBe('body');
    });

    test('the Laws held and banked decide: enough for the trips left is body, one short is law', () => {
        expect(lawNext(at(pack, NEED - 9))).toBe(false);
        expect(lawNext(at(pack, NEED - 10))).toBe(true);
    });

    test('once begun it goes on to the margin, and stops there', () => {
        expect(lawNext(at(bare, NEED - 9 + 5, VARROCK))).toBe(true);
        expect(lawNext(at(bare, NEED - 9 + 6, VARROCK))).toBe(false);
    });

    test('a trip under way is finished, whatever the Laws', () => {
        const plenty = 900;
        expect(
            first(at({ 'Rune essence': 25, [LAW]: 1, 'Fire rune': 1, 'Air rune': 3 }, plenty, { x: 3044, z: 3236 })),
        ).toBe('law');
        expect(first(at({ 'Law rune': 1, 'Air rune': 6, 'Water rune': 1 }, plenty, { x: 2907, z: 4836 }))).toBe('law');
        expect(first(at({ 'Law rune': 25, [LAW]: 1 }, plenty, { x: 2464, z: 4830 }))).toBe('law');
        expect(first(at({ ...pack, 'Rune essence': 24 }, 0, { x: 2965, z: 3378 }))).toBe('body');
        expect(first(at(pack, 0, { x: 2907, z: 4836 }))).toBe('body');
        expect(first(at(pack, 0, { x: 2523, z: 4837 }))).toBe('body');
    });

    test('a restart that walked off with the essence fetches the Water rune the cast out of the mine took', () => {
        const FALADOR_WEST = { x: 2947, z: 3368 };
        const laden = { 'Rune essence': 25, 'Law rune': 23, 'Air rune': 552 };
        const v = at(laden, 0, FALADOR_WEST);
        expect(first(v)).toBe('law-cast');
        const params = plan.phases.find(p => p.name === 'law-cast')!.params as (v: PlanView) => object;
        expect(params(v)).toMatchObject({ withdraw: [{ item: 'Water rune', count: 1 }] });
        // the ship's kit: its talisman and Fire rune would leave the two runes no slot
        const kit = { 'Rune essence': 25, [LAW]: 1, 'Fire rune': 1, 'Air rune': 3 };
        expect(params(at(kit, 9, FALADOR_WEST))).toEqual({
            depositAllExcept: ['Rune essence', 'Water rune', 'Air rune', 'Law rune'],
            withdraw: [
                { item: 'Water rune', count: 1 },
                { item: 'Law rune', count: 1 },
            ],
        });
        expect(first(at({ ...laden, 'Water rune': 1 }, 0, FALADOR_WEST))).toBe('law');
        // on the ship's way no cast is needed; out of the mine it is the portal, as no bank is near
        expect(first(at(laden, 0, { x: 2965, z: 3378 }))).toBe('law');
        expect(first(at(laden, 0, { x: 2907, z: 4836 }))).toBe('foot-mine');
    });

    test('the law phase ends only on landing at Varrock: mid-bank-stop the talisman is in neither count', () => {
        const until = plan.phases.find(p => p.name === 'law')!.until!;
        const moving = view(bare, 92, [PICK], 1, { bank: { ...banked(900), [LAW]: 0 }, at: VARROCK });
        expect(until(moving)).toBe(false);
        expect(until(at({ ...bare, [LAW]: 1 }, 900, VARROCK))).toBe(true);
        expect(until(at({ ...bare, [LAW]: 1 }, 10, VARROCK))).toBe(false);
        // Restarted in the temple: the bank is unseen until the next trip's stop.
        expect(until(view({ ...bare, [LAW]: 1 }, 92, [PICK], 1, { bank: null, at: VARROCK }))).toBe(false);
    });

    test('without a Law talisman or a Fire rune it stays on body runes', () => {
        for (const gone of [LAW, 'Fire rune']) {
            const v = view(pack, 92, [PICK], 1, { bank: { ...banked(0), [gone]: 0 } });
            expect(first(v)).toBe('body');
        }
    });

    test('a bank not seen yet is opened before the Laws are judged short', () => {
        expect(first(view(pack, 92, [PICK], 1, { bank: null }))).toBe('bank');
        expect(first(view({ ...pack, 'Law rune': NEED }, 92, [PICK], 1, { bank: null }))).toBe('body');
    });

    const unseen = (level: number, extra: Record<string, number> = {}) =>
        view({ ...pack, ...extra }, level, [PICK], 1, { bank: null });

    test('the body phase of a run that has not seen the bank ends for a look once level 54 is reached', () => {
        const until = plan.phases.find(p => p.name === 'body')!.until!;
        expect(until(unseen(53))).toBe(false);
        expect(until(unseen(54))).toBe(true);
        expect(until(unseen(54, { 'Rune essence': 24 }))).toBe(false);
        expect(until(unseen(92, { 'Law rune': NEED }))).toBe(false);
    });

    test('worn armour comes off before the first trip', () => {
        expect(first(at(pack, 100, ARDOUGNE, 92, [PICK, 'Mithril chainbody']))).toBe('strip');
        const params = plan.phases.find(p => p.name === 'strip')!.params as (v: PlanView) => { unequip: string[] };
        const [selector] = params(at(pack, 100, ARDOUGNE, 92, [PICK, 'Mithril chainbody'])).unequip;
        expect(new RegExp(selector!, 'i').test('Mithril chainbody')).toBe(true);
    });

    test('back from the law trips it banks at Varrock East for the body kit', () => {
        const v = at({ ...bare, [LAW]: 1 }, 900, VARROCK);
        expect(first(v)).toBe('bank');
        const params = plan.phases.find(p => p.name === 'bank')!.params as (v: PlanView) => { area: At };
        expect(params(v).area.x).toBeGreaterThan(3200);
        expect(params(at(pack, 900)).area.x).toBeLessThan(2700);
    });
});

/** A bank without Law runes. */
const noLaws = (
    inv: Record<string, number>,
    level: number,
    where: At,
    bank: Record<string, number> = {},
    worn = [PICK],
) => view(inv, level, worn, 1, { bank: { 'Law rune': 0, ...bank }, at: where });
const unseen = (inv: Record<string, number>, where: At) => view(inv, 30, [PICK], 1, { bank: null, at: where });

describe('body-runecraft: without the runes of its casts it goes on foot', () => {
    const LAW = 'Law talisman';
    const MINE = { x: 2907, z: 4836 };
    const AUBURY = { x: 3253, z: 3401 };
    const TALISMANS = { 'Air talisman': 1, 'Body talisman': 1 };
    const ELEMENTS = { 'Air rune': 50, 'Water rune': 50, 'Fire rune': 50, [LAW]: 1 };

    test('from Runecraft 1: kit, mine, portal, air altar', () => {
        expect(first(noLaws({}, 1, ARDOUGNE, TALISMANS))).toBe('foot-kit');
        expect(first(noLaws({ ...TALISMANS, [PICK]: 1 }, 1, AUBURY, {}, []))).toBe('foot-pickaxe');
        expect(first(noLaws(TALISMANS, 1, AUBURY))).toBe('foot-enter');
        expect(first(noLaws(TALISMANS, 1, MINE))).toBe('foot-mine');
        expect(first({ ...noLaws({ ...TALISMANS, 'Rune essence': 26 }, 1, MINE), full: true })).toBe('foot-leave');
        const laden = noLaws({ ...TALISMANS, 'Rune essence': 26 }, 1, AUBURY);
        expect(first(laden)).toBe('foot-craft');
        const { params } = plan.phases.find(p => p.name === 'foot-craft')!;
        const altar = (v: PlanView) => (params as (v: PlanView) => { altar: string }).call(null, v).altar;
        expect(altar(laden)).toBe('air');
        expect(altar(noLaws({ 'Body talisman': 1, 'Rune essence': 26 }, 20, AUBURY))).toBe('body');
        // the level came with the bind: it leaves the temple it stands in
        expect(altar(noLaws({ ...TALISMANS, 'Air rune': 25 }, 20, { x: 2841, z: 4830 }))).toBe('air');
    });

    test('the runes of a trip bring the casts back, two Laws do not', () => {
        expect(first(noLaws({ 'Body talisman': 1, ...RUNES }, 30, ARDOUGNE))).toBe('body');
        expect(first(noLaws({ 'Body talisman': 1, ...RUNES, 'Law rune': 2 }, 30, ARDOUGNE))).toBe('foot-enter');
    });

    test('at 54 the first law trip runs to the ship, and casts once there is a Law', () => {
        expect(first(noLaws({ 'Body talisman': 1 }, 54, AUBURY, ELEMENTS))).toBe('foot-kit');
        // a slot of these is left for the pickaxe, which the monk of Entrana refuses
        const kit = { [LAW]: 1, 'Fire rune': 1, 'Air rune': 3, 'Water rune': 1 };
        const { params } = plan.phases.find(p => p.name === 'foot-kit')!;
        expect((params as (v: PlanView) => object)(noLaws({}, 54, AUBURY, ELEMENTS))).toMatchObject({
            withdraw: Object.entries(kit).map(([item, count]) => ({ item, count })),
        });
        expect(first(noLaws(kit, 54, AUBURY, ELEMENTS))).toBe('foot-enter');
        expect(first(noLaws(kit, 54, MINE, ELEMENTS))).toBe('foot-mine');
        const essence = { ...kit, 'Rune essence': 24 };
        expect(first(noLaws(essence, 54, AUBURY, ELEMENTS))).toBe('foot-ship');
        expect(first(noLaws(essence, 54, { x: 3012, z: 3358 }, ELEMENTS))).toBe('law');
        expect(first(noLaws(essence, 54, AUBURY, { ...ELEMENTS, 'Law rune': 1 }))).toBe('law-cast');
        expect(first(noLaws({ 'Law rune': 27, [LAW]: 1 }, 54, { x: 3213, z: 3424 }, ELEMENTS))).toBe('law');
    });

    test('no Law talisman: body trips on foot, to the end', () => {
        expect(first(noLaws({ 'Body talisman': 1 }, 80, AUBURY))).toBe('foot-enter');
    });

    test('armour comes off before the ship, not before a body trip', () => {
        const dressed = [PICK, 'Mithril chainbody'];
        expect(first(noLaws({}, 54, AUBURY, ELEMENTS, dressed))).toBe('strip');
        expect(first(noLaws({ 'Body talisman': 1 }, 30, AUBURY, {}, dressed))).toBe('foot-enter');
    });

    test('a bank not seen is looked into first', () => {
        expect(first(unseen({ 'Body talisman': 1 }, AUBURY))).toBe('look');
        expect(first(unseen({ 'Body talisman': 1 }, MINE))).toBe('foot-mine');
    });

    test('what is left of Herblore and Magic counts among the Laws to make', () => {
        const laws = { ...ELEMENTS, 'Law rune': 300 };
        const v = noLaws({}, 92, AUBURY, laws);
        expect(lawNext(v)).toBe(false);
        const short = { ...v, level: (s: string) => (s === 'Magic' ? 98 : v.level(s)) } as PlanView;
        expect(lawNext(short)).toBe(true);
    });
});
