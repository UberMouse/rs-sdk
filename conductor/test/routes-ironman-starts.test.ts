// Every Iron Man leg from what the leg before REALLY left: the pack, worn gear, bank, tile, HP and Prayer points of a
// run's before-<leg> saves (fixtures/routes/ironman-leg-starts.json). For each prep and leg not yet met it picks the
// plan's phases as a run would and runs each one's preflight, applying what bank, unequip and equip phases move; a
// refusal there is a leg that stalls at its start (grail-prep's strip into a full pack). The saves from the harpoon legs on
// are of an account that trained the old way: its levels, coins and gear were edited to what the opening leaves (Defence
// 1, no armour, 38,000 fewer coins), but for magic-smithing-99's, which is c5time5's as it was; fly-85 and the opening's own legs start from the opening's library saves. Fights are not checked: a
// preflight does not know that 4 Prayer points will not last.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import grailPrep from '../plans/grail-prep';
import { MORTTON_COINS } from '../plans/mortton-temple';
import { REPO_ROOT } from '../lib/env';
import { COINS_PREP, pursePlanned, routeView, taskLegPlan, type LegSpec } from '../lib/route';
import { type Able, type Fill, type Intent, isIntent, pattern, toFill, toTake } from '../lib/intents';
import { countOf } from './stock';
import type { BotWorldState } from '../../sdk/types';
import type { PlanDef, PlanView, Phase } from '../lib/plan';
import { simulate } from './simulate';
import { world } from './world';

/** `stacks`: held as one slot (the save had more than one in a slot). */
type Stack = [name: string, count: number, id: number, stacks?: boolean];
interface Start {
    at: [number, number, number];
    hp: number;
    prayer: number;
    levels: Record<string, number>;
    pack: Stack[];
    worn: Stack[];
    bank: Stack[];
}
const SKILLS = (
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking ' +
    'Crafting Smithing Mining Herblore Agility Thieving Slayer Farming Runecraft'
).split(' ');
const STARTS = JSON.parse(
    readFileSync(new URL('./fixtures/routes/ironman-leg-starts.json', import.meta.url), 'utf8'),
) as Record<string, Start>;

/** The account as the walk changes it: bank, unequip and equip phases move items about. */
interface Held {
    pack: Stack[];
    worn: Stack[];
    bank: Stack[];
    at: Start['at'];
}

const slots = (pack: Stack[]) => pack.reduce((n, p) => n + (p[3] ? 1 : p[1]), 0);

function build(s: Start, h: Held, quests: readonly string[], begun: readonly string[] = []): BotWorldState {
    let w = world()
        .player({ at: { x: h.at[0], z: h.at[1], level: h.at[2] }, hp: s.hp, maxHp: s.levels.Hitpoints })
        .quests({
            ...Object.fromEntries(begun.map(q => [q, 'started' as const])),
            ...Object.fromEntries(quests.map(q => [q, 'done' as const])),
        })
        .equipment(...h.worn.map(([name, count, id]) => ({ name, count, id })));
    for (const skill of SKILLS) w = w.skill(skill, s.levels[skill] ?? 1);
    if (slots(h.pack) > 28) throw new Error(`the pack needs ${slots(h.pack)} slots`);
    const state = w.build();
    state.prayers = { ...state.prayers, prayerPoints: s.prayer, prayerLevel: s.levels.Prayer ?? 1 };
    state.inventory = h.pack
        .flatMap(([name, count, id, stacks]) => {
            const item = world().inv(name, 1, { id }).build().inventory[0]!;
            return stacks ? [{ ...item, count }] : Array.from({ length: count }, () => item);
        })
        .map((item, slot) => ({ ...item, slot }));
    return state;
}

const view = (state: BotWorldState, h: Held, purse?: PlanView['purse']) =>
    routeView(state, new Map(h.bank.map(([n, c]) => [n, c])), purse);

const matches = (spec: unknown, name: string) =>
    spec instanceof RegExp ? spec.test(name) : new RegExp(String(spec), 'i').test(name);
const anchored = (item: unknown, name: string) =>
    typeof item === 'string' && !/[\\^$[(]/.test(item)
        ? item.toLowerCase() === name.toLowerCase()
        : matches(item, name);
const take = (from: Stack[], name: unknown, count: number): [Stack[], Stack[]] => {
    const got = from.filter(s => anchored(name, s[0])).slice(0, 1);
    const n = Math.min(count, got[0]?.[1] ?? 0);
    return [
        from.map((s): Stack => (s === got[0] ? [s[0], s[1] - n, s[2]] : s)).filter(s => s[1] > 0),
        n ? [[got[0]![0], n, got[0]![2], got[0]![3]]] : [],
    ];
};
const add = (to: Stack[], items: Stack[]): Stack[] =>
    items.reduce<Stack[]>(
        (acc, [name, count, id, stacks]) =>
            acc.some(s => s[2] === id)
                ? acc.map((s): Stack => (s[2] === id ? [s[0], s[1] + count, id, s[3] || stacks] : s))
                : [...acc, [name, count, id, stacks]],
        to,
    );

type Params = {
    depositAllExcept?: (string | Intent)[];
    withdraw?: (
        | Intent
        | Fill
        | { item: string; count?: number; upTo?: boolean; fillTo?: { items: string[]; count: number } }
    )[];
    unequip?: unknown;
    wear?: string[];
    items?: string[];
};

/** What the phase does to the account, or undefined for a phase the walk cannot follow (it ends there). */
function apply(phase: Phase, params: Params, h: Held, who: Able): Held | undefined {
    if (phase.task.name === 'bank') {
        const kept = params.depositAllExcept;
        const goes = kept
            ? h.pack.filter(s => !kept.some(k => (isIntent(k) ? pattern(k).test(s[0]) : anchored(k, s[0]))))
            : [];
        let next: Held = { ...h, pack: h.pack.filter(s => !goes.includes(s)), bank: add(h.bank, goes) };
        for (const e of params.withdraw ?? []) {
            const count = (stacks: Stack[]) => countOf(Object.fromEntries(stacks.map(s => [s[0], s[1]])));
            const stock = { ...who, held: count([...next.pack, ...next.worn]), bank: count(next.bank) };
            if ('fill' in e) {
                for (const { item, count: n } of toFill(e, stock)) {
                    const [bank, got] = take(next.bank, item, Math.min(n, 28 - slots(next.pack)));
                    next = { ...next, bank, pack: add(next.pack, got) };
                }
                continue;
            }
            if (isIntent(e)) {
                const best = toTake(e, stock);
                if (best === undefined) continue;
                const worse = next.pack.filter(s => pattern(e).test(s[0]));
                const [bank, got] = take(add(next.bank, worse), best, 1);
                next = {
                    ...next,
                    bank,
                    pack: add(
                        next.pack.filter(s => !worse.includes(s)),
                        got,
                    ),
                };
                continue;
            }
            // an `upTo` withdrawal stops at a full pack; a stack takes one slot
            const room = 28 - slots(next.pack);
            const stack = next.bank.find(b => anchored(e.item, b[0]))?.[3] === true;
            const { fillTo } = e;
            const kinds = fillTo ? next.pack.filter(p => fillTo.items.includes(p[0])).reduce((n, p) => n + p[1], 0) : 0;
            const want = Math.min(e.count ?? 1, fillTo ? Math.max(0, fillTo.count - kinds) : Infinity);
            const [bank, got] = take(
                next.bank,
                e.item,
                e.upTo ? Math.min(want, stack && room > 0 ? Infinity : Math.max(0, room)) : want,
            );
            next = { ...next, bank, pack: add(next.pack, got) };
        }
        return next;
    }
    if (params.unequip !== undefined) return { ...h, worn: [], pack: add(h.pack, h.worn) };
    return undefined;
}

const resolve = (phase: Phase, v: ReturnType<typeof routeView>) =>
    (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Params;

async function walk(
    def: PlanDef,
    s: Start,
    start: Held,
    quests: readonly string[],
    begun: readonly string[] = [],
    purse?: PlanView['purse'],
): Promise<string | undefined> {
    let h = start;
    const ran: string[] = [];
    for (let step = 0; step < 10; step++) {
        let w: BotWorldState;
        try {
            w = build(s, h, quests, begun);
        } catch (e) {
            return (e as Error).message;
        }
        // a run just begun: only the phases walked here have run
        const fresh = {
            ...view(w, h, purse),
            runs: (name: string) => ran.filter(n => n === name).length,
            lastDone: () => false,
            lastFailed: () => false,
        };
        if (def.until?.(fresh)) return undefined;
        const phase = def.phases.find(p => !p.when || p.when(fresh));
        if (!phase) return 'no phase applies';
        const params = resolve(phase, fresh);
        const r = await simulate(phase.task, {
            params: params as Record<string, unknown>,
            timeline: [w],
            stops: [{ kind: 'ticks', ticks: 1 }],
        });
        if (r.result.reason.startsWith('preflight: ')) return `${phase.name}: ${r.result.reason}`;
        ran.push(phase.name);
        const next = apply(phase, params, h, fresh);
        if (!next || JSON.stringify(next) === JSON.stringify(h)) return undefined;
        h = next;
    }
    return undefined;
}

/** The quests the legs before say are done: the ids their `until`s ask after. */
function questsOf(spec: LegSpec): string[] {
    const asked: string[] = [];
    const v = routeView(world().build(), null);
    spec.until({ ...v, level: () => 1, questDone: id => (asked.push(id), true) });
    return asked;
}

test('no leg stalls on its first phases from what the leg before really left', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const { plans } = await loadRoutePlans(def, REPO_ROOT);
    const stalls: string[] = [];
    const quests: string[] = [];
    const walked: string[] = [];
    for (const leg of def.legs) {
        const s = STARTS[leg.name];
        if (s) {
            walked.push(leg.name);
            let h: Held = { pack: s.pack, worn: s.worn, bank: s.bank, at: s.at };
            for (const spec of [...(leg.prep ?? []), leg]) {
                const plan = spec.task ? taskLegPlan(spec) : plans.get(spec)?.def;
                if (!plan || spec.until(view(build(s, h, quests), h))) continue;
                const stall = await walk(plan, s, h, quests);
                if (stall) stalls.push(`${leg.name}/${spec.name}: ${stall}`);
                // what follows a prep starts where it left off: a bank or travel prep's move is known, a plan prep's
                // (waterfall-armour) is not, so the leg's walk ends there
                if (spec.task?.name === 'bank')
                    h = apply(plan.phases[0]!, spec.params as Params, h, view(build(s, h, quests), h)) ?? h;
                else if (spec.task?.name === 'travel') {
                    const { to } = spec.params as { to: { x: number; z: number; level?: number } };
                    h = { ...h, at: [to.x, to.z, to.level ?? 0] };
                } else if (spec !== leg) break;
            }
        }
        quests.push(...questsOf(leg));
    }
    // the fixture may hold a leg this checkout's route has not got (murder-mystery, left out of the route)
    expect(walked.length).toBeGreaterThanOrEqual(20);
    expect(stalls).toEqual([]);
}, 120_000);

/**
 * The least each leg can start with, pack and bank, when every shelf before it was empty: the "worst purse" of the
 * empty-shelves reading of 2026-12-23. fight-arena's 1 coin was seen on the public server.
 */
const WORST: Record<string, number> = {
    'fight-arena': 1,
    'fly-85': 22_440,
    'mithril-scimitar': 16_350,
    'harpoon-99': 15_310,
    'entrana-buckets': 15_310,
    'magic-to-66-blast': 15_280,
    'guild-runes-teleport': 0,
    'rune-mysteries': 0,
    'shantay-shopping': 0,
    'priest-in-peril': 0,
    'druidic-ritual': 0,
    'jungle-potion': 0,
    crafting80: 0,
    'gnome-errands': 0,
    'magic-to-66': 0,
    'guild-runes-teleport-late': 0,
    'knights-sword': 0,
    'elemental-workshop': 0,
    'merlins-crystal': 0,
    'holy-grail': 0,
    'fletch-arrows': 0,
    'zaff-fire': 0,
    'silver-bar': 0,
    'plague-kit': 0,
    'buy-dragon-dagger': 0,
    'ranged-prep': 0,
    'nature-spirit': 0,
    'buy-pickaxe': 14_300,
    'guild-runes': 0,
    'death-plateau': 0,
    'troll-stronghold': 0,
    'buy-pestle': 0,
    'eadgars-ruse': 0,
    'zaff-air': 0,
    'herblore-to-slayer': 0,
    'slayer-supplies': 0,
    'power-amulet': 0,
    'herblore-99': 0,
    'guild-natures': 0,
};

test('every leg goes on from the worst purse: what it lacks is earned first, and nothing after that asks for coins', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const { plans } = await loadRoutePlans(def, REPO_ROOT);
    expect(def.legs.filter(l => l.coins !== undefined).map(l => l.name)).toEqual(Object.keys(WORST));
    const quests: string[] = [];
    const wrong: string[] = [];
    // a leg with no save of its own stands where the last one before it did
    let s = STARTS['fight-arena']!;
    for (const leg of def.legs) {
        s = STARTS[leg.name] ?? s;
        const worst = WORST[leg.name];
        if (worst !== undefined) {
            const bare = (stacks: Stack[]) => stacks.filter(i => i[0] !== 'Coins');
            const holding = (n: number): Held => ({
                ...s,
                pack: [...bare(s.pack), ...(n ? [['Coins', n, 995, true] as Stack] : [])],
                bank: bare(s.bank),
            });
            let h = holding(worst);
            const on = () => build(s, h, quests);
            const purse = pursePlanned(def.legs, leg, view(on(), h));
            for (const spec of [...(leg.prep ?? []), leg]) {
                if (spec.until(view(on(), h, purse))) continue;
                const plan = spec.task ? taskLegPlan(spec) : plans.get(spec)!.def;
                const stall = await walk(plan, s, h, quests, [], purse);
                if (spec === COINS_PREP || spec.name === COINS_PREP.name) {
                    if (stall) wrong.push(`${leg.name}/${spec.name}: ${stall}`);
                    h = holding(purse.need + purse.keep);
                    if (!spec.until(view(on(), h, purse))) wrong.push(`${leg.name}: not met by what it earns`);
                } else if (stall && /coins/i.test(stall)) wrong.push(`${leg.name}/${spec.name}: ${stall}`);
                if (spec.task?.name === 'bank')
                    h = apply(plan.phases[0]!, spec.params as Params, h, view(on(), h, purse)) ?? h;
            }
            const owned = [...h.pack, ...h.bank].reduce((n, i) => n + (i[0] === 'Coins' ? i[1] : 0), 0);
            if (owned < purse.need) wrong.push(`${leg.name}: starts with ${owned} of ${purse.need}`);
        }
        quests.push(...questsOf(leg));
    }
    expect(wrong).toEqual([]);
}, 120_000);

// nature-spirit's start is c6fresh1's save after ranged-prep: no Ashes, 18 Logs and the Tinderbox banked, Crafting 78.
describe("the temple's kit from a real account without Ashes", async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const { plans } = await loadRoutePlans(def, REPO_ROOT);
    const leg = (name: string) => def.legs.find(l => l.name === name)!;
    const s = STARTS['nature-spirit']!;
    const gear = leg('nature-spirit').prep!.find(p => p.name === 'quest-gear')!;
    const { bank } = s;
    const on = (h: Held, quests = ['zanaris']) => view(build(s, h, quests), h);
    const packed = apply(taskLegPlan(gear).phases[0]!, gear.params as Params, { ...s, bank }, on(s))!;
    const count = (name: string) => packed.pack.find(p => p[0] === name)?.[1] ?? 0;

    test("nature-spirit's bank stop packs the coins, the Tinderbox and Logs to burn, with room for the quest", () => {
        expect(['Coins', 'Ashes', 'Tinderbox', 'Logs'].map(count)).toEqual([MORTTON_COINS, 0, 1, 3]);
        expect(count('Ghostspeak amulet')).toBe(1);
        // worn at once: the amulet and the dagger, whose slot the Shortbow takes. Then six pies, the mould, the Mirror, the pouch and three plants (c5time5's pack)
        expect(slots(packed.pack) - 1 + 6 + 1 + 1 + 1 + 3).toBeLessThanOrEqual(28);
        expect(gear.until(on(packed))).toBe(true);
        expect(gear.until(on({ ...s, bank }))).toBe(false);
    });
    test('with Ashes banked it packs two and one Log for the pyre, in the same three slots', () => {
        const h = apply(
            taskLegPlan(gear).phases[0]!,
            gear.params as Params,
            {
                ...s,
                bank: add(bank, [['Ashes', 9, 592]]),
            },
            on(s),
        )!;
        expect(['Ashes', 'Logs'].map(n => h.pack.find(p => p[0] === n)?.[1])).toEqual([2, 1]);
        expect(slots(h.pack)).toBe(slots(packed.pack));
    });
    test('the temple is due', () => {
        expect(leg('mortton-temple').until(on(packed))).toBe(false);
    });

    // what c5time5's pack held after the quest, beside the kit: the pies, the mould, the Mirror, the sickle and the pouch
    const quest: Held = {
        ...packed,
        at: [3440, 3337, 0],
        worn: [
            ['Dragon dagger', 1, 1215],
            ['Ghostspeak amulet', 1, 552],
        ],
        pack: add(
            packed.pack.filter(p => !['Dragon dagger', 'Ghostspeak amulet', 'Silver bar', 'Coins'].includes(p[0])),
            [
                ['Coins', MORTTON_COINS - 10, 995, true],
                ['Shortbow', 1, 841],
                ['Meat pie', 3, 2327],
                ['Apple pie', 3, 2323],
                ['Sickle mould', 1, 2976],
                ['Mirror', 1, 2966],
                ['Silver sickle(b)', 1, 2963],
                ['Druid pouch', 1, 2957],
            ],
        ),
    };
    const inTown: Held = { ...quest, at: [3481, 3278, 0], pack: add(quest.pack, [['Diary', 1, 3395]]) };
    const trained: Held = {
        ...quest,
        at: [3503, 3316, 0],
        pack: [
            ['Coins', 2_377, 995, true],
            ['Flamtaer hammer', 1, 3678],
            ['Silver sickle(b)', 1, 2963],
            ['Druid pouch', 1, 2957],
            ['Diary', 1, 3395],
        ],
    };
    const maxed = { ...s, levels: { ...s.levels, Crafting: 99 } };
    const shot = { ...maxed, levels: { ...maxed.levels, Ranged: 99, Hitpoints: 85 } };
    const before = def.legs.slice(0, def.legs.indexOf(leg('nature-spirit')) + 1).flatMap(questsOf);
    test.each([
        ['ghast-arrows', s, { ...s, bank }, [], []],
        ['serum-diary', s, quest, [], []],
        ['mortton-temple', s, inTown, [], ['mortton']],
        ['ghast-ranged', maxed, trained, ['mortton'], []],
        // out of work: no serum, the kit still held
        ['ghast-ranged', s, inTown, [], ['mortton']],
        ['entrana-glass/leave-morytania', shot, inTown, [], ['mortton']],
        ['entrana-glass', shot, { ...inTown, at: [3093, 3243, 0] }, [], ['mortton']],
        ['buy-pickaxe/to-varrock', shot, trained, ['mortton'], []],
    ] as [string, Start, Held, string[], string[]][])(
        '%s starts from what the leg before leaves',
        async (id, account, held, done, begun) => {
            const [name, prep] = id.split('/');
            const spec = prep ? leg(name!).prep!.find(p => p.name === prep)! : leg(name!);
            const plan = spec.task ? taskLegPlan(spec) : plans.get(spec)!.def;
            expect(await walk(plan, account, held, [...before, ...done], begun)).toBeUndefined();
        },
        60_000,
    );
});

// The check's own check: the stall it was written for, grail-prep before it banked the pack to make room.
test('it sees a prep that strips into a full pack', async () => {
    const s = STARTS['holy-grail']!;
    const def = { ...grailPrep, phases: grailPrep.phases.filter(p => p.name !== 'make-room') };
    expect(await walk(def, s, { pack: s.pack, worn: s.worn, bank: s.bank, at: s.at }, [])).toStartWith(
        'strip: preflight: the inventory has no room',
    );
});
