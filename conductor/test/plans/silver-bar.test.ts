// The silver-bar plan: coins from the bank, and the shared shelf's one bar waited for.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/silver-bar';

function view({
    coins = 1_000,
    free = 20,
    bar = 0,
    banked = 320_000,
    /** The bank was not opened yet. */
    unseen = false,
    buys = 0,
    bread = 10,
    looks = 0,
    death = false,
    held = {} as Record<string, number>,
    stored = {} as Record<string, number>,
    failed = '',
    robbed = false,
    mining = 54,
} = {}): PlanView {
    return {
        coins,
        free,
        inv: (item: unknown) =>
            typeof item === 'string' ? (held[item] ?? (item === 'Silver bar' ? bar : 0)) : (held.pickaxe ?? 0),
        level: () => mining,
        held: (item: unknown) => (typeof item === 'string' ? 0 : (held.pickaxe ?? 0)),
        bank: (item: unknown) =>
            unseen
                ? undefined
                : ((typeof item === 'string' ? { Coins: banked, Bread: bread, ...stored }[item] : stored.pickaxe) ?? 0),
        questDone: () => death,
        worn: () => 0,
        robbed: () => robbed,
        lastFailed: (name: string) => name === failed,
        runs: (name: string) => ({ buy: buys, bread: looks })[name] ?? 0,
        within: () => false,
    } as unknown as PlanView;
}
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const looked = (more: Parameters<typeof view>[0] = {}) => view({ buys: 1, failed: 'buy', ...more });

/** A run started again: nothing remembered, the bank not opened. */
const again = (held: Record<string, number>) => view({ held, unseen: true });

describe('silver-bar', () => {
    test('fetches coins when the route has banked them all, and with no pack room', () => {
        expect(picked(view({ coins: 0 }))).toBe('coins');
        expect(picked(view({ free: 0 }))).toBe('coins');
    });

    test('looks at the shelf once, and mines the ore when others have had the bar', () => {
        expect(picked(view())).toBe('buy');
        expect(phaseOf('buy').params).toMatchObject({ patience: 0 });
        expect(phaseOf('buy').onFail).toBe('continue');
        expect(picked(looked({ stored: { pickaxe: 1 } }))).toBe('pickaxe');
        expect(picked(looked({ held: { pickaxe: 1 } }))).toBe('mine');
        expect(phaseOf('mine').params).toMatchObject({ rock: 'silver', count: 1 });
        expect(picked(looked({ held: { pickaxe: 1, 'Silver ore': 1 } }))).toBe('smelt');
        expect(plan.until?.(view({ bar: 1 }))).toBe(true);
        expect(plan.until?.(view())).toBe(false);
    });

    test('started again on the mining trip, it goes on from what the pack holds', () => {
        expect(picked(again({ pickaxe: 1 }))).toBe('mine');
        expect(picked(again({ pickaxe: 1, 'Silver ore': 1 }))).toBe('smelt');
        expect(picked(again({ pickaxe: 1, 'Silver bar': 1, 'Sickle mould': 1 }))).toBe('cast-sickle');
        // the bank visit on the way does not put the pickaxe back
        expect((phaseOf('coins').params as { depositAllExcept: string[] }).depositAllExcept).toContain(
            'Bronze pickaxe',
        );
    });

    test('a bank not seen yet is looked in for the pickaxe', () => {
        expect(picked(looked({ unseen: true }))).toBe('pickaxe');
    });

    test('only a bot that cannot mine waits for the shelf, and again if another player took the bar', () => {
        for (const v of [looked(), looked({ held: { pickaxe: 1 }, mining: 19 })]) expect(picked(v)).toBe('wait-shelf');
        expect(phaseOf('wait-shelf').params).toMatchObject({ patience: 1_050 });
        expect(phaseOf('wait-shelf').onFail).toBe('retry');
    });

    test("Death Plateau's ten bread are bought first, in one look, for what is short", () => {
        expect(picked(view({ bread: 0 }))).toBe('bread');
        const params = plan.phases.find(p => p.name === 'bread')!.params as (v: PlanView) => unknown;
        expect(params(view({ bread: 1 }))).toMatchObject({ buy: [{ item: 'Bread', count: 9, minCount: 0 }] });
        // a short stall is not asked again, and never holds up the bar
        expect(picked(view({ bread: 0, looks: 1 }))).toBe('buy');
        // the Baker calls the guards on who stole from him
        expect(picked(view({ bread: 0, robbed: true }))).toBe('buy');
    });

    test('coins that cover the bar alone are topped up while the bread is wanted', () => {
        expect(picked(view({ bread: 0, coins: 399 }))).toBe('coins');
        expect(picked(view({ bread: 9, coins: 220 }))).toBe('bread');
        expect(picked(view({ bread: 0, coins: 399, looks: 1 }))).toBe('buy');
    });

    test('no bread for a quest that is done, without the coins for it, or with no room', () => {
        expect(picked(view({ bread: 0, death: true }))).toBe('buy');
        expect(picked(view({ bread: 0, coins: 399, banked: 0 }))).toBe('buy');
        expect(picked(view({ bread: 0, free: 10 }))).toBe('buy');
    });

    test('with the mould it goes on to the sickle, cast at the furnace nearby', () => {
        const mould = { 'Sickle mould': 1 };
        // the bank's mould comes along with the coins
        expect(picked(view({ stored: mould }))).toBe('coins');
        expect(picked(view({ held: mould }))).toBe('buy');
        expect(picked(view({ held: mould, bar: 1 }))).toBe('cast-sickle');
        expect(plan.until?.(view({ held: mould, bar: 1 }))).toBe(false);
        expect(plan.until?.(view({ held: { ...mould, 'Silver sickle': 1 } }))).toBe(true);
        // a cast that will not go leaves the bar to the quest's plan
        expect(plan.until?.(view({ held: mould, bar: 1, failed: 'cast-sickle' }))).toBe(true);
    });
});
