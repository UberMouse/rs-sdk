// Healing up at the bank the bot stands at (lib/plan/feed.ts), from the state the public run rested 635 ticks in: 39 of 99
// Hitpoints in Varrock West, its kit just fetched, Trout, Salmon and Tuna in the bank and a walk next (2026-12-24T06-34-45Z).
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState, InventoryItem } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { foodHeal } from '../../lib/food';
import { definePlan, phase, type PlanDef } from '../../lib/plan';
import { HEAL_PHASE } from '../../lib/plan/feed';
import agility from '../../plans/agility-99';
import deathPlateau from '../../plans/death-plateau';
import demonSlayer from '../../plans/demon-slayer';
import ghasts from '../../plans/ghast-prayer';
import slayer from '../../plans/slayer-chaeldar';
import giants from '../../plans/magic-blast-giants';
import lostCity from '../../plans/lost-city';
import recut from '../../plans/recut-dramen';
import witchsHouse from '../../plans/witchs-house';
import bankTask from '../../tasks/bank';
import travelTask from '../../tasks/travel';
import waitTask from '../../tasks/wait';
import hurt from '../fixtures/hurt-beside-bank.json';
import { walking } from '../react';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const recorded = hurt.state as unknown as BotWorldState;
const EAT = [{ text: 'Eat', opIndex: 1 }];
/** Ticks the server takes no second bite after one. */
const BITE_TICKS = 3;

interface Setup {
    hp?: number;
    pack?: Record<string, number>;
    bank?: Record<string, number>;
    /** The bank takes no click. */
    shut?: boolean;
    /** Closes of the bank that come to nothing. */
    stuckCloses?: number;
    /** A Guard hits the bot from its first sight of the open bank on. */
    ambush?: boolean;
    poisoned?: boolean;
    /** Food whose bite heals nothing. */
    dud?: string;
    /** Ticks the bot plays at most. */
    limit?: number;
    edit?: (s: BotWorldState) => BotWorldState;
}

/** The recorded state with a bank that opens, gives and shuts and food that heals; what the bot did to it is in `seen`. */
function varrockWest({
    hp = 39,
    pack = {},
    bank = hurt.bank,
    shut = false,
    stuckCloses = 0,
    ambush = false,
    poisoned = false,
    dud,
    edit = s => s,
}: Setup) {
    const ids = new Map([...Object.keys(bank), ...Object.keys(pack)].map((name, i) => [name, 40_000 + i]));
    const now = { hp, bank: new Map(Object.entries(bank)), open: false, fed: -BITE_TICKS, hit: -1, closes: 0 };
    const seen = { eaten: [] as string[], opened: 0, underBank: 0, hp: () => now.hp, bank: now.bank };
    let held = Object.entries(pack).flatMap(([name, n]) => Array<string>(n).fill(name));
    const item = (name: string, slot: number): InventoryItem => {
        const kit = recorded.inventory.find(i => i.name === name);
        return kit
            ? { ...kit, slot }
            : { id: ids.get(name)!, name, count: 1, slot, optionsWithIndex: foodHeal(name) > 0 ? EAT : [] };
    };
    held = [...recorded.inventory.map(i => i.name), ...held];
    const show = (s: BotWorldState): BotWorldState => {
        const items = [...now.bank].filter(([, count]) => count > 0);
        const shown = world(edit(s)).bank(
            now.open && items.map(([name, count]) => ({ name, count, id: ids.get(name)! })),
        );
        const built = shown.build();
        const message = { type: 0, text: 'You eat the fish.', sender: '', tick: now.fed, fromSelf: false };
        const guard =
            now.hit < 0 ? built : world(built).npcBeside('Guard', { index: 7, attacking: true }).fighting(7).build();
        return {
            ...guard,
            player: { ...guard.player!, hp: now.hp },
            inventory: held.map(item),
            gameMessages: [
                ...(poisoned ? [{ ...message, text: 'You have been poisoned!', tick: 0 }] : []),
                ...(now.fed >= 0 ? [message] : []),
            ],
        };
    };
    /** One change, a tick after its send. */
    const does = (change: (tick: number) => void): Effect => {
        let done = false;
        return s => {
            if (!done) change(s.tick);
            done = true;
            return show(s);
        };
    };
    const react = (action: BotAction, state: BotWorldState): Effect | undefined => {
        switch (action.type) {
            case 'interactLoc':
                return does(tick => {
                    if (shut) return;
                    now.open = true;
                    if (ambush) now.hit = tick;
                    seen.opened++;
                });
            case 'closeModal':
                return does(() => void (now.open &&= now.closes++ < stuckCloses));
            case 'bankWithdraw': {
                const row = state.bank.items.find(i => i.slot === action.slot)!;
                const name = [...now.bank.keys()].find(n => ids.get(n) === row.id)!;
                return does(() => {
                    const count = Math.min(
                        action.amount < 0 ? Infinity : action.amount,
                        now.bank.get(name)!,
                        28 - held.length,
                    );
                    now.bank.set(name, now.bank.get(name)! - count);
                    held.push(...Array<string>(count).fill(name));
                });
            }
            case 'useInventoryItem': {
                const { name } = state.inventory.find(i => i.slot === action.slot)!;
                return does(tick => {
                    if (now.open) seen.underBank++;
                    if (now.open || tick - now.fed < BITE_TICKS || !held.includes(name)) return;
                    held.splice(held.indexOf(name), 1);
                    seen.eaten.push(name);
                    now.fed = tick;
                    now.hp = Math.min(99, now.hp + (name === dud ? 0 : foodHeal(name)));
                });
            }
            default:
                return undefined;
        }
    };
    return { start: show(recorded), react, seen, held: () => held.slice(recorded.inventory.length) };
}

const walkOff = phase(travelTask, { to: { x: 3185, z: 3446 }, tolerance: 1 }, { name: 'walk-off' });
const plan = (extra: Partial<PlanDef> = {}) =>
    definePlan({ name: 'test-plan', healAtBank: true, until: v => v.z >= 3445, phases: [walkOff], ...extra });

async function play(setup: Setup = {}, def = plan(), record: Record<string, number> | null = setup.bank ?? hurt.bank) {
    const w = varrockWest(setup);
    const r = await simulatePlan(def, {
        timeline: [w.start],
        react: walking(w.react),
        stops: [{ kind: 'ticks', ticks: setup.limit ?? 200 }],
        ...(record && { bank: new Map(Object.entries(record)) }),
    });
    const heals = r.runs.filter(x => x.phase === HEAL_PHASE);
    return { ...w, r, heals, ran: r.runs.map(x => x.phase), ticks: r.driver.ticksElapsed };
}

describe('the public run beside the bank', () => {
    test('rests as before in a plan that does not say healAtBank', async () => {
        const { r, seen } = await play({}, plan({ healAtBank: undefined }));
        expect(seen).toMatchObject({ eaten: [], opened: 0 });
        expect(r.result.reason).toContain('ticks');
    });

    test('eats what mends it, the weakest first, and then walks', async () => {
        const { r, seen, ran, held, ticks } = await play();
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
        expect(seen.eaten).toEqual(Array<string>(7).fill('Trout'));
        expect(held()).toEqual([]);
        expect(seen).toMatchObject({ opened: 1, underBank: 0 });
        expect(ran).toEqual([HEAL_PHASE, HEAL_PHASE, 'walk-off']);
        expect(ticks).toBeLessThan(45);
    });

    test('keeps its runs out of the phases of the plan', async () => {
        const { r } = await play();
        expect(r.result.phases.map(p => [p.phase, p.runs])).toEqual([['walk-off', 1]]);
        expect(r.events.filter(e => e.type === 'heal')).toMatchObject([{ phase: 'walk-off', hp: 39, maxHp: 99 }]);
    });

    test('leaves the Trout of Death Plateau alone', async () => {
        const { seen } = await play({
            bank: { Trout: 12, Salmon: 29 },
            edit: s => world(s).quests({ death: 'started' }).build(),
        });
        expect(seen.bank.get('Trout')).toBe(10);
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
    });

    test("leaves the rabbit for Regicide's guard alone, held and banked", async () => {
        const { seen, held } = await play({
            hp: 9,
            pack: { 'Cooked rabbit': 1 },
            bank: { 'Cooked rabbit': 3, Trout: 20 },
        });
        expect(new Set(seen.eaten)).toEqual(new Set(['Trout']));
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
        expect(held()).toContain('Cooked rabbit');
        expect(seen.bank.get('Cooked rabbit')).toBe(3);
    });

    test('gives back its own food eaten on the way', async () => {
        const { seen, held } = await play({ pack: { Tuna: 2 }, bank: { Tuna: 20 } });
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
        expect(held()).toEqual(['Tuna', 'Tuna']);
    });

    test('with a full pack swaps a bite at a time, and never spends its own on a bank that cannot give it back', async () => {
        const { seen, held } = await play({ hp: 45, pack: { Tuna: 3, Rope: 23 }, bank: { Tuna: 1 } });
        expect(seen).toMatchObject({ eaten: ['Tuna'], underBank: 0 });
        expect(held().filter(n => n === 'Tuna')).toHaveLength(3);
    });

    test('goes on to what the bank does hold when the record was wrong', async () => {
        const { seen } = await play({ bank: { Salmon: 29 } }, plan(), { Trout: 64, Salmon: 29 });
        expect(new Set(seen.eaten)).toEqual(new Set(['Salmon']));
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
    });
});

describe('what goes wrong while it heals', () => {
    test('a hit after the bank opened: the guard is back, and the healing is over', async () => {
        const calm = await play({ pack: { Shark: 2 } });
        expect(calm.seen.eaten).not.toContain('Shark');
        const hit = await play({ pack: { Shark: 2 }, ambush: true });
        expect(hit.seen.eaten[0]).toBe('Shark');
        expect(hit.seen.underBank).toBe(0);
        expect(hit.heals).toHaveLength(1);
    });

    test('a fight is handed over, not waited out, with the food at hand', async () => {
        const { heals, r } = await play({ ambush: true });
        expect(heals).toHaveLength(1);
        expect(r.runs[1]?.phase).not.toBe(HEAL_PHASE);
        const [heal] = r.events.filter(e => e.type === 'phase-end');
        expect(heal!.reason).not.toMatch(/still in combat|settled/);
        expect(heal!.ticks).toBeLessThan(30);
    });

    test.each([
        ['near death', 9, 'Shark'],
        ['with Hitpoints to spare', 12, 'Trout'],
    ])('%s the first bite is of the %i-HP bot: %s', async (_name, hp, first) => {
        const { seen } = await play({ hp: hp as number, pack: { Shark: 1 } });
        expect(seen.eaten[0]).toBe(first as string);
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
    });

    test('an old record does not spend the Trout of Death Plateau', async () => {
        const { seen } = await play(
            { bank: { Trout: 11 }, edit: s => world(s).quests({ death: 'started' }).build() },
            plan(),
            { Trout: 64 },
        );
        expect(seen.bank.get('Trout')).toBe(10);
        expect(seen.eaten).toEqual(['Trout']);
    });

    test('the banked food goes before the better one held, which nothing in the bank replaces', async () => {
        const { seen, held } = await play({ pack: { Shark: 1 }, bank: { Trout: 3 } });
        expect(seen.eaten).toEqual(['Trout', 'Trout', 'Trout']);
        expect(held()).toEqual(['Shark']);
    });

    test("the plan's tick limit ends it at the counter, with the bank shut", async () => {
        const { r, seen, heals } = await play({ limit: 2 });
        expect(r.result).toMatchObject({ status: 'done' });
        expect(r.result.reason).toContain('ticks');
        expect(seen.opened).toBe(1);
        expect(seen.eaten).toEqual([]);
        expect(heals).toHaveLength(1);
        expect(r.driver.commands.at(-1)).toMatchObject({ action: { type: 'closeModal' } });
    });

    test('a bank that would not shut is shut before the next task does anything', async () => {
        const { r, seen, ran } = await play({ stuckCloses: 3 });
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(ran).toEqual([HEAL_PHASE, 'walk-off']);
        expect(seen).toMatchObject({ opened: 1, underBank: 0 });
        const sent = r.driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(sent.lastIndexOf('closeModal')).toBeLessThan(sent.indexOf('walkTo'));
    });
});

/** A play that heals nothing and opens nothing. */
async function clean(setup: Setup, def?: PlanDef, record?: Record<string, number> | null) {
    const { heals, seen } = await play(setup, def, record);
    expect(heals.map(x => x.phase)).toEqual([]);
    expect(seen.opened).toBe(0);
}

describe('nothing is opened, eaten or waited for', () => {
    test('in good health, to the tick', async () => {
        await clean({ hp: 50 });
        const [on, off] = [await play({ hp: 50 }), await play({ hp: 50 }, plan({ healAtBank: undefined }))];
        expect(on.ticks).toBe(off.ticks);
        expect(on.r.driver.commands).toEqual(off.r.driver.commands);
    });
    test('with no food in the bank', () => clean({ bank: { Logs: 14 } }));
    test('with a bank nobody has seen', () => clean({}, plan(), null));
    test('away from the bank', () =>
        clean({ edit: s => ({ ...s, nearbyNpcs: [], nearbyLocs: s.nearbyLocs.map(l => ({ ...l, distance: 6 })) }) }));
    test('in a fight', async () => {
        const guard = world(recorded).npcBeside('Guard', { index: 7, attacking: true });
        const { ran } = await play({
            edit: s =>
                world({ ...s, nearbyNpcs: guard.build().nearbyNpcs })
                    .fighting(7)
                    .build(),
        });
        expect(ran[0]).not.toBe(HEAL_PHASE);
    });
    test('before a phase that banks', async () => {
        const banks = phase(bankTask, { withdraw: [{ item: 'Tuna', count: 1 }] }, { name: 'banks' });
        const { ran } = await play({}, plan({ until: v => v.inv('Tuna') > 0, phases: [banks] }));
        expect(ran[0]).toBe('banks');
    });
});

const keepsTrout = (s: BotWorldState) => world(s).quests({ death: 'started' }).build();
const hitLately = (s: BotWorldState): BotWorldState => ({
    ...s,
    combatEvents: [
        {
            tick: s.tick - 28,
            type: 'damage_taken',
            damage: 4,
            sourceType: 'npc',
            sourceIndex: -1,
            targetType: 'player',
            targetIndex: -1,
        },
    ],
});
const needs = () => plan({ bankNeeds: [{ item: 'Swordfish', count: 20 }] });

/** The bank seen open in this run, as the first healing does: the needs are judged after it. */
const judged = (bank: Record<string, number>, def = needs()) => play({ hp: 25, bank }, def);

describe('the food the plan needs', () => {
    test('healing takes no more than there is over it, so neither the plan nor a restart is refused', async () => {
        const { r, seen } = await judged({ Swordfish: 22 });
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(seen.eaten).toEqual(['Swordfish', 'Swordfish']);
        const again = await judged(Object.fromEntries(seen.bank));
        expect(again.r.result.reason).not.toContain('plan needs');
        expect(again.seen.bank.get('Swordfish')).toBe(20);
    });

    test('an old record that says more does not let it', async () => {
        const { r, seen } = await play({ hp: 25, bank: { Swordfish: 22 } }, needs(), { Swordfish: 64 });
        expect(seen.bank.get('Swordfish')).toBe(20);
        expect(r.result.reason).toBe('plan until met');
    });

    test('other food goes in its place, also where the plan is short of it already', async () => {
        for (const Swordfish of [20, 12]) {
            const { seen } = await judged({ Swordfish, Trout: 30 });
            expect(seen.eaten).toContain('Trout');
            expect(seen.eaten).not.toContain('Swordfish');
        }
    });

    // Under 15 fish Lost City never leaves the bank again, and with 15 it does.
    test.each([
        [15, 0],
        [16, 1],
        [23, 6],
    ])('Lost City at 1 Hitpoint with %i fish: healing eats %i', async (fish, eaten) => {
        const def = plan({ healAtBank: lostCity.healAtBank });
        const { seen, held } = await play({ hp: 1, bank: { Swordfish: fish }, limit: 60 }, def);
        expect(seen.eaten).toHaveLength(eaten);
        // near death the guard's bite is made up for from the bank
        expect(seen.bank.get('Swordfish')! + held().length).toBe(fish - eaten);
    });

    // At 20 and at 40 the low-HP guard would end the walk, and the plan with it.
    test.each([14, 20, 40])(
        'poisoned with no food at %i Hitpoints nothing is left, and it eats until it is well',
        async hp => {
            const def = plan({ healAtBank: lostCity.healAtBank });
            const at = { hp, poisoned: true, bank: { Swordfish: 15 }, limit: 80 };
            for (const record of [undefined, null]) {
                const { seen, r } = await play(at, def, record);
                expect(seen.hp()).toBeGreaterThanOrEqual(85);
                expect(r.result.reason).toBe('plan until met');
            }
        },
    );

    test('poisoned, the food over what the plan needs goes first, and then the plan’s', async () => {
        const def = plan({ healAtBank: true, bankNeeds: [{ item: 'Salmon', count: 10 }] });
        const at = { hp: 20, poisoned: true, limit: 80 };
        const short = await play({ ...at, bank: { Salmon: 10, Swordfish: 3 } }, def);
        expect(short.seen.eaten).toEqual([...Array<string>(3).fill('Swordfish'), ...Array<string>(3).fill('Salmon')]);
        const enough = await play({ ...at, bank: { Salmon: 10, Swordfish: 9 } }, def);
        expect(enough.seen.eaten).toEqual(Array<string>(5).fill('Swordfish'));
        // a kebab over it heals nothing for sure
        const kebabs = await play({ ...at, bank: { Salmon: 10, Kebab: 5 } }, def);
        expect(kebabs.seen.eaten).toEqual(Array<string>(8).fill('Salmon'));
    });

    // At 9 the bite in the pack goes first; one the plan is then short of is taken back once, not tried for again and again.
    test.each([true, false])(
        'near death (poisoned: %p) it eats what it holds, then the food over the plan’s',
        async poisoned => {
            const def = plan({ healAtBank: true, bankNeeds: [{ item: 'Salmon', count: 10 }] });
            const at = { hp: 9, poisoned, pack: { Salmon: 1 }, bank: { Salmon: 9, Swordfish: 9 }, limit: 200 };
            const { seen, held } = await play(at, def);
            expect(seen.eaten).toEqual(['Salmon', ...Array<string>(5).fill('Swordfish')]);
            expect(held()).toEqual(expect.arrayContaining(['Salmon']));
            expect(seen.opened).toBeLessThanOrEqual(3);
        },
    );

    test('poisoned with a fish in the pack or over the line it leaves what the plan needs', async () => {
        const def = plan({ healAtBank: lostCity.healAtBank });
        const at = { poisoned: true, bank: { Swordfish: 14 }, limit: 80 };
        const { seen } = await play({ ...at, hp: 40, pack: { Swordfish: 1 } }, def);
        expect(seen.eaten).toEqual(['Swordfish']);
        expect((await play({ ...at, hp: 60 }, def)).seen).toMatchObject({ eaten: [], opened: 0 });
    });

    test('poisoned before a fetch, which the guard leaves alone, it spares the food as any bot does', async () => {
        const fetches = phase(
            bankTask,
            { withdraw: [{ item: 'Swordfish', count: 5 }] },
            { name: 'fetches', when: v => v.inv('Swordfish') === 0 },
        );
        const def = plan({ healAtBank: lostCity.healAtBank, phases: [fetches, walkOff] });
        const { ran, seen } = await play({ hp: 20, poisoned: true, bank: { Swordfish: 15 }, limit: 80 }, def);
        // the bank read, and none of the food taken before the fetch
        expect(ran).toEqual([HEAL_PHASE, 'fetches', 'walk-off']);
        expect(seen.eaten).toHaveLength(3);
    });

    test('the same after a login, which tells of no poison, at a bank not seen yet', async () => {
        const def = plan({ healAtBank: lostCity.healAtBank });
        const at = { hp: 10, bank: { Swordfish: 15 }, limit: 60 };
        expect((await play({ ...at, edit: hitLately }, def, null)).seen.hp()).toBeGreaterThanOrEqual(85);
        expect((await play(at, def, null)).seen).toMatchObject({ eaten: [], opened: 1 });
    });

    test('Slayer leaves the fish its own requirement asks for, not the few of its bankNeeds', async () => {
        const [asks, fish] = Object.entries(slayer.requires!).find(([name]) => name.startsWith('10 fish'))!;
        const def = plan({ healAtBank: slayer.healAtBank, bankNeeds: slayer.bankNeeds, requires: { [asks]: fish } });
        const { seen, r } = await play({ hp: 20, bank: { Swordfish: 12 }, limit: 60 }, def);
        expect(seen.bank.get('Swordfish')).toBe(10);
        expect(r.result.reason).not.toContain('requires');
    });

    test('the Trout kept for Death Plateau count toward no need', async () => {
        const def = plan({ bankNeeds: giants.bankNeeds!.filter(n => !n.optional) });
        const { seen } = await play({ hp: 30, bank: { Trout: 10, Salmon: 4 }, limit: 60, edit: keepsTrout }, def);
        expect(seen.eaten).toEqual([]);
        const more = await play({ hp: 30, bank: { Trout: 10, Salmon: 6 }, limit: 60, edit: keepsTrout }, def);
        expect(more.seen.eaten).toEqual(['Salmon', 'Salmon']);
    });

    test('agility-99 short of its 20 fish keeps those it can go on with', async () => {
        const def = plan({ bankNeeds: agility.bankNeeds });
        const { seen } = await play({ hp: 10, bank: { Swordfish: 15 }, limit: 60 }, def);
        expect(seen.eaten).toEqual([]);
    });

    test('a plan that says how low is low enough heals only then, and leaves what it says', async () => {
        const low = plan({ healAtBank: { below: 0.3, leave: [{ item: 'Swordfish', count: 20 }] } });
        expect((await judged({ Swordfish: 22 }, low)).seen.eaten).toHaveLength(2);
        expect((await play({ hp: 39, bank: { Swordfish: 40 }, limit: 20 }, low)).seen.eaten).toEqual([]);
    });
});

/** The load for the boat of `def`, at Draynor's bank or at `area`. */
const loads = (def: PlanDef, area?: { x: number; z: number; radius: number }) => {
    const stock = def.phases.find(p => p.name === 'stock')!;
    const params = (v: Parameters<NonNullable<typeof stock.when>>[0]) => ({
        ...(typeof stock.params === 'function' ? stock.params(v) : stock.params),
        ...(area && { area }),
    });
    return plan({
        healAtBank: def.healAtBank,
        until: v => v.x < 3150 || v.lastDone('stock'),
        phases: [{ ...stock, params, when: undefined }],
    });
};
const here = { x: 3185, z: 3436, radius: 3 };
const inTheOpen = (s: BotWorldState) => ({ ...s, nearbyNpcs: [], nearbyLocs: [] });

const farHurt = (hp: number) => play({ hp, bank: { Swordfish: 40 }, edit: inTheOpen, limit: 30 }, loads(recut));

describe('a fetch by a hurt bot', () => {
    test('from another bank: it eats where it stands first', async () => {
        const { ran, seen } = await play({ hp: 2, bank: { Swordfish: 40 } }, loads(recut));
        expect(ran.slice(0, 3)).toEqual([HEAL_PHASE, HEAL_PHASE, 'stock']);
        expect(seen.hp()).toBeGreaterThanOrEqual(85);
    });

    test('from another bank with nothing to spare here: it rests before the walk', async () => {
        const { ran, r } = await play({ hp: 2, bank: { Swordfish: 5 } }, loads(recut));
        expect(ran).toEqual([HEAL_PHASE]);
        expect(r.driver.commands.some(c => c.type === 'send' && c.action.type === 'walkTo')).toBe(false);
    });

    test('away from any bank it rests near death, and else walks as before', async () => {
        expect((await farHurt(2)).ran).toEqual([HEAL_PHASE]);
        expect((await farHurt(20)).ran).toEqual(['stock']);
    });

    test.each([null, { Swordfish: 0 }, undefined])(
        'of a load that is only what the plan needs: it rests before it is in the pack (record %p)',
        async record => {
            for (const hp of [1, 20, 40]) {
                const { r, seen, held } = await play({ hp, bank: { Swordfish: 15 } }, loads(lostCity, here), record);
                expect(r.runs.map(x => x.phase)).not.toContain('stock');
                expect(seen.eaten).toEqual([]);
                expect(held()).toEqual([]);
            }
        },
    );

    test('one fish over it is eaten and not rested for, above the share the plan heals under too', async () => {
        const { ran, seen, held } = await play({ hp: 40, bank: { Swordfish: 16 } }, loads(lostCity, here));
        expect(ran.at(-1)).toBe('stock');
        expect(seen.eaten).toEqual(['Swordfish']);
        expect(held()).toHaveLength(15);
    });

    test('a kebab over it that heals nothing does not let the guard eat into it', async () => {
        const { ran, seen } = await play({ hp: 43, bank: { Kebab: 6 }, dud: 'Kebab' }, loads(recut, here));
        expect(ran).not.toContain('stock');
        expect(seen.eaten).toEqual(['Kebab']);
    });

    test('with none of the food the plan needs in the bank it fetches at once', async () => {
        for (const bank of [{ Knife: 3 }, { Trout: 8, Knife: 3 }] as Record<string, number>[]) {
            const { ran, seen } = await play({ hp: 20, bank }, loads(lostCity, here));
            expect(ran.filter(x => x !== HEAL_PHASE)[0]).toBe('stock');
            expect(seen.eaten).toEqual([]);
        }
    });

    test('plenty in the bank and no slot free: it fetches, and does not rest', async () => {
        const { ran } = await play({ hp: 20, pack: { Rope: 26 }, bank: { Swordfish: 40 } }, loads(lostCity, here));
        expect(ran).toContain('stock');
    });
});

test('before a phase that only banks what is held it heals, as that would rest', async () => {
    const has = recorded.inventory[0]!.name;
    const def = plan({
        until: v => v.lastDone('stash'),
        phases: [phase(bankTask, { deposit: [{ item: has }] }, { name: 'stash' })],
    });
    expect((await play({}, def)).ran[0]).toBe(HEAL_PHASE);
});

test('a healing that fails is not begun again before a phase has run', async () => {
    const pause = phase(waitTask, { ticks: 3 }, { name: 'pause' });
    const { ran } = await play({ shut: true }, plan({ until: v => v.runs('pause') > 0, phases: [pause] }));
    expect(ran).toEqual([HEAL_PHASE, 'pause']);
});

test('the skill, Prayer and Slayer plans heal at a bank and quest plans do not', () => {
    for (const def of [agility, ghasts]) expect(def.healAtBank).toBe(true);
    expect(slayer.healAtBank).toBeObject();
    for (const def of [deathPlateau, demonSlayer, witchsHouse]) expect(def.healAtBank).toBeUndefined();
});
