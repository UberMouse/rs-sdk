import { describe, expect, test } from 'bun:test';
import { definePlan, phase, type PlanDef, type PlanView, type Predicate } from '../../lib/plan';
import { itemsAssumed, planWarnings as allWarnings } from '../../lib/plan-warnings';
import bankTask from '../../tasks/bank';
import combat from '../../tasks/combat';
import firemaking from '../../tasks/firemaking';
import miningTask from '../../tasks/mining';
import shopTask from '../../tasks/shop';
import woodcutting from '../../tasks/woodcutting';

const area = { x: 3185, z: 3436, radius: 5 };
const withdraw = (...items: string[]) => ({ area, withdraw: items.map(item => ({ item, count: 1 })) });
const clear = { area, depositAllExcept: ['Bronze pickaxe'] };
const mine = { rock: 'copper', onFull: 'stop' } as const;
/** The warnings but `kit-assumed`, which these fixtures' tool-less plans would all raise (tested below). */
const planWarnings = (def: PlanDef) => allWarnings(def).filter(w => !w.startsWith('kit-assumed'));
const plan = (def: Partial<PlanDef> & Pick<PlanDef, 'phases'>) => definePlan({ name: 'warn-test', ...def });

describe('planWarnings: assumed items', () => {
    test('a bank withdraw with no needs is flagged, naming the item', () => {
        const w = planWarnings(plan({ phases: [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('assumed-items: no needs; Rune scimitar');
    });

    test('a wielded weapon counts, and Coins never do', () => {
        const p = phase(combat, { target: 'Man', area, weapon: 'Steel scimitar' }, { name: 'fight' });
        expect(planWarnings(plan({ phases: [p] }))[0]).toContain('Steel scimitar');
        expect(itemsAssumed({ withdraw: [{ item: 'Coins' }, { item: 'Pot' }], equip: ['^Silverlight$'] })).toEqual([
            'Pot',
            'Silverlight',
        ]);
    });

    test('needs naming the item, by name or pattern, clears it; needs that miss it still warn', () => {
        const phases = [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, needs: [{ item: 'rune scimitar' }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, needs: [{ item: /scimitar$/i }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, needs: [{ item: 'Pot' }] }))[0]).toStartWith(
            'assumed-items: needs does not name Rune scimitar',
        );
    });

    test('bankNeeds naming the item, by name or pattern, clears it', () => {
        const phases = [phase(bankTask, withdraw('Rune scimitar'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: 'Rune scimitar' }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: /scimitar$/i }] }))).toEqual([]);
        expect(planWarnings(plan({ phases, bankNeeds: [{ item: 'Pot' }] }))[0]).toStartWith(
            'assumed-items: needs does not name Rune scimitar',
        );
    });

    test('a phase that obtains the item clears it, before or after the withdraw', () => {
        const gear = phase(bankTask, withdraw('Shears'), { name: 'gear' });
        const buy = phase(bankTask, withdraw('Pot'), { name: 'buy', obtains: ['shears'] });
        expect(planWarnings(plan({ phases: [gear, buy] })).join()).not.toContain('Shears');
        expect(planWarnings(plan({ phases: [buy, gear] })).join()).not.toContain('Shears');
        expect(planWarnings(plan({ phases: [gear] }))[0]).toContain('Shears');
    });

    test('a requires label naming a banked item clears it, as needs cannot see the bank', () => {
        const phases = [phase(bankTask, withdraw('Air talisman'), { name: 'gear' })];
        expect(planWarnings(plan({ phases, requires: { 'Air talisman banked': () => true } }))).toEqual([]);
    });

    test('an item an earlier phase already names is not assumed by the later one', () => {
        const phases = [
            phase(bankTask, { area, deposit: [{ item: 'Pot' }] }, { name: 'stash' }),
            phase(bankTask, withdraw('Pot'), { name: 'fetch' }),
        ];
        expect(planWarnings(plan({ phases }))).toEqual([]);
    });
});

const mining = (name: string, when?: Predicate) => phase(miningTask, mine, { name, ...(when && { when }) });

describe('planWarnings: dirty pack', () => {
    const startOnlyBank = phase(bankTask, clear, { name: 'bank-1', when: v => v.runs('bank-1') === 0 });

    test('a gather phase that stops on a full pack, with nothing clearing the pack before it', () => {
        const w = planWarnings(plan({ phases: [mining('mine')] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('dirty-pack: phase "mine" (mining, onFull stop)');
    });

    test('a bank phase with depositAllExcept before it is not enough when it runs once', () => {
        const w = planWarnings(plan({ phases: [startOnlyBank, mining('mine')] }));
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('cleared only by "bank-1", which runs once');
    });

    test('an ungated clear before it, or a free-slots when, is clean', () => {
        const always = phase(bankTask, clear, { name: 'bank-1' });
        expect(planWarnings(plan({ phases: [always, mining('mine')] }))).toEqual([]);
        const freeGated = phase(bankTask, clear, { name: 'bank-junk', when: v => v.free < 20 });
        expect(planWarnings(plan({ phases: [startOnlyBank, freeGated, mining('mine')] }))).toEqual([]);
        expect(planWarnings(plan({ phases: [mining('mine', v => v.free >= 20)] }))).toEqual([]);
    });

    test('a clear after the gather phase does not count, and a drop-on-full miner is no gatherer', () => {
        expect(planWarnings(plan({ phases: [mining('mine'), startOnlyBank] }))).toHaveLength(1);
        const dropper = phase(miningTask, { rock: 'copper', onFull: 'drop' }, { name: 'mine' });
        expect(planWarnings(plan({ phases: [dropper] }))).toEqual([]);
    });
});

const chop = (name: string, tree: 'tree' | 'willow' | 'oak', when?: Predicate, onFull: 'stop' | 'drop' = 'stop') =>
    phase(woodcutting, { tree, onFull }, { name, ...(when && { when }) });
const burn = (name: string, when: Predicate) => phase(firemaking, { logs: 'Logs', area }, { name, when });
const burning = (name: string) => burn(name, v => v.full && v.inv('Logs') > 0);
const mixed = (w: string[]) => w.filter(x => x.startsWith('mixed-pack'));
const run = (...phases: PlanDef['phases']) => mixed(planWarnings(plan({ phases })));

describe('planWarnings: mixed pack', () => {
    const bankClear = phase(bankTask, clear, { name: 'bank-all' });

    test('a stop-on-full gather right after a different one names both phases', () => {
        const w = mixed(
            planWarnings(plan({ phases: [bankClear, chop('chop-trees', 'tree'), chop('chop-willow', 'willow')] })),
        );
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith(
            'mixed-pack: phase "chop-willow" (woodcutting, onFull stop) can run right after "chop-trees"',
        );
    });

    test('it counts round the loop: the first gather follows the last', () => {
        const w = mixed(planWarnings(plan({ phases: [chop('a', 'tree'), bankClear, chop('b', 'willow')] })));
        expect(w).toHaveLength(1);
        expect(w[0]).toStartWith('mixed-pack: phase "a" (woodcutting, onFull stop) can run right after "b"');
    });

    test('a bank or a burn between them, round the loop too, is clean', () => {
        expect(run(chop('a', 'tree'), burning('burn-1'), chop('b', 'willow'), burning('burn-2'))).toEqual([]);
        const bank2 = phase(bankTask, clear, { name: 'bank-2' });
        expect(run(chop('a', 'tree'), bankClear, chop('b', 'willow'), bank2)).toEqual([]);
    });

    test('a leftover drain anywhere (an item test with no full-pack test) is clean', () => {
        const drain = burn('burn-leftover', v => v.inv('Logs') > 0);
        const phases = [drain, chop('a', 'tree', v => v.level('Woodcutting') < 30), chop('b', 'willow')];
        expect(mixed(planWarnings(plan({ phases: [bankClear, ...phases] })))).toEqual([]);
    });

    test('a gather that drops its haul, or one gated on free slots or a count it checks, is not flagged', () => {
        const base = [bankClear, chop('a', 'tree')];
        expect(mixed(planWarnings(plan({ phases: [...base, chop('b', 'oak', undefined, 'drop')] })))).toEqual([]);
        expect(
            mixed(planWarnings(plan({ phases: [bankClear, chop('a', 'tree', undefined, 'drop'), chop('b', 'oak')] }))),
        ).toEqual([]);
        expect(mixed(planWarnings(plan({ phases: [...base, chop('b', 'oak', v => v.free >= 20)] })))).toEqual([]);
        const counted = phase(
            woodcutting,
            { tree: 'oak', onFull: 'stop' },
            {
                name: 'b',
                when: v => v.inv('Oak logs') < 6,
                until: v => v.inv('Oak logs') >= 6,
            },
        );
        expect(mixed(planWarnings(plan({ phases: [...base, counted] })))).toEqual([]);
    });

    test('one gather phase alone is not flagged', () => {
        expect(mixed(planWarnings(plan({ phases: [bankClear, chop('a', 'tree')] })))).toEqual([]);
    });
});

const kitWarnings = (def: PlanDef) => allWarnings(def).filter(w => w.startsWith('kit-assumed'));
const chopper = (kit?: PlanDef['kit'], extra: PlanDef['phases'] = []) =>
    definePlan({
        name: 'lint-test',
        kit,
        phases: [...extra, phase(woodcutting, { tree: 'tree' }, { name: 'chop' })],
    });

const buy = (kit?: PlanDef['kit']) =>
    definePlan({
        name: 'lint-test',
        kit,
        phases: [phase(shopTask, { npc: 'Shop keeper', buy: [{ item: 'Shears', count: 1 }] })],
    });

describe('planWarnings: kit-assumed', () => {
    test('a phase whose task needs a tool nothing obtains is warned', () => {
        expect(kitWarnings(chopper())).toEqual([
            expect.stringContaining('kit-assumed: phase "chop" (woodcutting) needs an axe'),
        ]);
    });

    test('a kit entry, a pattern kit entry or a needs entry for the tool clears it', () => {
        expect(kitWarnings(chopper([{ item: 'Steel axe' }]))).toEqual([]);
        expect(kitWarnings(chopper([{ item: /^(bronze|iron|steel|black|mithril) axe$/i }]))).toEqual([]);
        expect(kitWarnings(chopper([{ item: 'Knife' }]))).toHaveLength(1);
        expect(
            kitWarnings(definePlan({ name: 'lint-test', needs: [{ item: 'Bronze axe' }], phases: chopper().phases })),
        ).toEqual([]);
    });

    test('an earlier phase that withdraws or buys the tool clears it, a later one does not', () => {
        const fetch = phase(bankTask, { withdraw: [{ item: 'Rune axe', count: 1 }] }, { name: 'fetch' });
        expect(kitWarnings(chopper(undefined, [fetch]))).toEqual([]);
        expect(kitWarnings(definePlan({ name: 'lint-test', phases: [...chopper().phases, fetch] }))).toHaveLength(1);
    });

    test('a shop buy needs coins, a shop sell does not; a sell-only shop needs none', () => {
        expect(kitWarnings(buy())).toEqual([expect.stringContaining('needs coins')]);
        expect(kitWarnings(buy([{ item: 'Coins', count: 200 }]))).toEqual([]);
        const sell = definePlan({
            name: 'lint-test',
            phases: [phase(shopTask, { npc: 'Shop keeper', sell: [{ item: 'Logs' }] })],
        });
        expect(kitWarnings(sell)).toEqual([]);
    });
});

const fight = (name: string) =>
    phase(
        combat,
        { target: 'Greater demon', area, skill: 'Ranged', weapon: 'Oak shortbow', wear: ['Mithril platebody'] },
        { name },
    );

const setupLines = (names: string[]) =>
    allWarnings(plan({ phases: names.map(fight) })).filter(w => w.startsWith('setup '));

describe('planWarnings: setup lines', () => {
    test('the same fault in five phases is one line naming three and the count', () => {
        const lines = setupLines(['a', 'b', 'c', 'd', 'e']);
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(l).toEndWith('(phases "a", "b", "c" and 2 more)');
    });

    test('a single phase is named in the singular', () => {
        const lines = setupLines(['x']);
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(l).toEndWith('(phase "x")');
    });
});

const banked = (v: PlanView) => (v.bank('Rune arrow') ?? 0) + v.held('Rune arrow');
const law = (v: PlanView) => v.inv('Law rune');
const rawXpUntil = (v: PlanView) => (v.state.skills.find(k => k.name === 'Strength')?.experience ?? 0) > 1e6;
const hunt = phase(combat, { target: 'Ice warrior', area }, { name: 'hunt' });
const noProgress = (def: Partial<PlanDef> & Pick<PlanDef, 'phases'>) =>
    planWarnings(plan(def)).filter(w => w.startsWith('no-progress'));

describe('planWarnings: no-progress', () => {
    test('an until on a drop with no progress is flagged', () => {
        const w = noProgress({ phases: [hunt], until: v => v.inv('Law rune') > 0 });
        expect(w).toHaveLength(1);
        expect(w[0]).toContain('declare `progress`');
    });

    test('an until on a level or banked count is measured: not flagged', () => {
        expect(noProgress({ phases: [hunt], until: v => v.level('Strength') >= 90 })).toEqual([]);
        expect(noProgress({ phases: [hunt], until: v => (v.bank('Coins') ?? 0) >= 50_000 })).toEqual([]);
    });

    test('raw XP from state.skills is not: the watchdog cannot tell which skill it read', () => {
        expect(noProgress({ phases: [hunt], until: rawXpUntil })).toHaveLength(1);
    });

    test('a measure read through a helper counts, as the watchdog reads it', () => {
        expect(noProgress({ phases: [hunt], until: v => banked(v) >= 5000 })).toEqual([]);
        expect(noProgress({ phases: [hunt], until: v => law(v) > 0 && v.floor === 0 })).toHaveLength(1);
    });

    test('a declared progress clears it, and a plan with no until is not judged', () => {
        expect(
            noProgress({ phases: [hunt], until: v => v.inv('Law rune') > 0, progress: v => v.runs('hunt') }),
        ).toEqual([]);
        expect(noProgress({ phases: [hunt] })).toEqual([]);
    });
});
