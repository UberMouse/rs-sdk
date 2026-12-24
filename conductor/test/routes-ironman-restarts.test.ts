// What can befall the Iron Man route in the middle of any leg: the process starts again, the bot dies, or a thing a leg asks
// after is worn, banked or gone. The accounts are a real run's at each leg's start, after its first phase, after its
// shopping, in its middle and before its last phase (routes-chain.ts); the items and coins come from the legs and their
// plans, so a new leg is covered once a run of it is in the fixture (fixtures/routes/make-ironman-chain.ts).
import { expect, test } from 'bun:test';
import { memoryDeaths } from '../lib/deaths';
import { type ItemSpec, pattern } from '../lib/intents';
import type { Phase, PlanDef, PlanNeed, PlanView, Predicate } from '../lib/plan';
import { predicateCalls } from '../lib/predicate-reads';
import { coinsMissing } from '../lib/purse';
import { COINS_PREP, type Leg, type LegSpec, taskLegPlan } from '../lib/route';
import { pursePlanned } from '../lib/route-coins';
import { type LegRun, runRoute } from '../lib/route-run';
import { nextLeg } from '../lib/route-start';
import { needsLost } from '../lib/route-needs';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { FROM_A_MAN, nearestMan } from '../plans/leg-coins';
import { apply, type Held, type Params, refusal, type Stack } from './leg-walk';
import {
    type Account,
    chainAccounts,
    dead,
    moved,
    type Place,
    SKILLS,
    type Slot,
    stacksAs,
    stateOf,
    viewOf,
    withCoins,
} from './routes-chain';
import { simulate } from './simulate';
import { world } from './world';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const legNo = (name: string | undefined) => def.legs.findIndex(l => l.name === name);
const legOf = (a: Account) => def.legs[legNo(a.leg)]!;
const planOf = (spec: LegSpec): PlanDef => (spec.task ? taskLegPlan(spec) : plans.get(spec)!.def);
const isCoins = (spec: LegSpec) => spec.name === COINS_PREP.name;
const sources = { plan: planOf, source: (spec: LegSpec) => plans.get(spec)?.source };

const next = (a: Account) => nextLeg(def.legs, viewOf(a)).pending[0]?.name;
const purseOf = (leg: Leg, a: Account) => pursePlanned(def.legs, leg, viewOf(a));
/** The coins `leg`'s own prep would go and earn now. */
const asks = (leg: Leg, a: Account) => coinsMissing({ ...viewOf(a), purse: purseOf(leg, a) });

/** Whether `leg`'s coins prep is due: it asks for more at once than the leg cannot do without. */
const earns = (leg: Leg, a: Account) => {
    const prep = leg.prep?.find(isCoins);
    return prep !== undefined && !prep.until({ ...viewOf(a), purse: purseOf(leg, a) });
};

/**
 * The recorded run ended `herblore-to-slayer` on 7 Cadantine it meant to pick White berries for. That trip is gone, and a leg ends
 * on XP from other herbs: the accounts up to `herblore-99` have theirs.
 */
const CADANTINE_XP = 7 * 3750;
const withHerbs = (a: Account): Account =>
    legNo(a.leg) > legNo('herblore-to-slayer') && legNo(a.leg) < legNo('herblore-99')
        ? { ...a, xp: a.xp.map((xp, i) => (SKILLS[i] === 'Herblore' ? xp + CADANTINE_XP : xp)) }
        : a;
const chain = chainAccounts()
    .filter(a => legNo(a.leg) >= 0)
    .map(withHerbs);
const paid = new Map(chain.filter(a => a.when === 'start').map(a => [a.leg, asks(legOf(a), a)]));
/** The recorded run had no coins preps: every account of a leg with what the leg's prep had it earn at the start. */
const ACCOUNTS = chain.map(a => withCoins(a, paid.get(a.leg) ?? 0));

/** One line for every kind of finding, and the exceptions no finding needs any more: both should be empty. */
function unexplained(found: Iterable<string>, why: Record<string, string>): { found: string[]; stale: string[] } {
    const all = [...new Set(found)];
    return { found: all.filter(f => !(f in why)), stale: Object.keys(why).filter(w => !all.includes(w)) };
}
const CLEAN = { found: [], stale: [] };

test('the fixture has every leg of the route that the recorded run played', () => {
    const seen = new Set(chain.map(a => a.leg));
    expect(def.legs.filter(l => !l.skip && !seen.has(l.name)).map(l => l.name)).toEqual(UNSEEN);
});
/** Legs that were met when the recorded run came to them, so that no plan of theirs ran. */
const UNSEEN = [
    // newer than the recorded run
    'magic-kit',
    'magic-kit-late',
    'magic-to-66',
    'magic-to-66-giants',
    'magic-to-66-rest',
    'guild-runes-teleport-late',
    'zaff-fire',
    'knight-coins',
    'food-stock',
    'guild-runes-early',
    'ghast-arrows',
    'entrana-glass',
    'quest-food',
    'better-pickaxe',
    'goutweed-food',
    'zaff-air',
    // only for a Law or Nature shelf found bare
    'own-laws',
    'slayer-food',
    'dramen-staff',
    'poison-dagger',
    'ranged-dragons',
    'ghast-prayer',
    'law-talisman',
    'rc-coins',
    'guild-natures',
    'magic-smithing-rest',
    'magic-casts',
    'smithing-furnace',
    'mining-99',
];

// ---- a restart ----

/** `over`: the leg's `until` holds although its plan has phases left. */
const RESTARTS: Record<string, string> = {
    'skip-tutorial -> over': 'its one talk ends in Lumbridge',
    'first-coins -> over': 'the coins are in the pack',
    'harpoon-99 -> magic-kit': 'the recorded run bought no kit, and is still east of the mountain',
    'entrana-buckets -> over': 'the Buckets are held, only stash is left: the next bank stop does it',
    'magic-to-66-blast -> mithril-scimitar': 'the scimitar is in the pack: one phase wields it',
    'guild-runes-teleport -> mithril-scimitar': 'the same',
    'agility-99 -> over': 'only runes-back is left, and the next bank stop finds the runes in the bank',
    'priest-in-peril -> over': "only Drezel's last talk is left, which nature-spirit's own talk stands in for",
    'opening-coins -> over': 'only check-bank is left',
    'lost-city -> guild-runes-early': 'the recorded run bought these runes after the pickaxe only',
    'buy-dragon-dagger -> over': 'only wield-dagger is left, and the legs that fight wear it themselves',
    'bone-yard-prayer -> ghast-prayer':
        'the recorded run has its Druid pouch and sickle: the ghasts do the rest of Prayer now',
    'magic-smithing-99 -> over': 'three platebodies are left unalched: 1,008 coins',
    'power-amulet/rune-kit again': 'the runes are in use on the wool and bar trip: one bank visit',
};

test('a restart anywhere in a leg goes on with that leg, and earns no coins and plays no prep twice', () => {
    const found: string[] = [];
    for (const a of ACCOUNTS) {
        const leg = legOf(a);
        const v = viewOf(a);
        const to = next(a);
        if (to !== a.leg) {
            found.push(`${a.leg} -> ${legNo(to) < legNo(a.leg) ? to : 'over'}`);
            continue;
        }
        if (a.when === 'start' || a.plan !== (leg.plan ?? leg.name)) continue;
        const again = (leg.prep ?? []).filter(p => !p.until({ ...v, purse: purseOf(leg, a) }));
        found.push(...again.map(p => `${a.leg}/${p.name} again`));
    }
    expect(unexplained(found, RESTARTS)).toEqual(CLEAN);
});

// ---- things in another place ----

/** The items a leg asks after: its conditions, its coins, its preps' ends, and what its plans need. */
function itemsOf(leg: Leg): ItemSpec[] {
    const asked = [leg.until, leg.enough, leg.coins, leg.spends, ...Object.values(leg.requires ?? {})]
        .concat((leg.prep ?? []).map(p => p.until))
        .filter(p => typeof p === 'function') as Predicate[];
    const reads = asked.flatMap(p => predicateCalls(p).calls.filter(c => ['inv', 'held', 'bank'].includes(c.member)));
    const needs = [leg, ...(leg.prep ?? [])].flatMap((spec): PlanNeed[] => {
        const plan = planOf(spec);
        return [...(plan.kit ?? []), ...(plan.needs ?? []), ...(plan.bankNeeds ?? [])];
    });
    return [...reads.map(c => c.args[0] as ItemSpec), ...needs.map(n => n.item)];
}
const names = (a: Account) => [...new Set([...a.pack, ...a.worn, ...a.bank].map(s => s.name))];
/** The names among the account's things that `specs` ask after. */
const namedIn = (a: Account, specs: ItemSpec[]) => {
    const v = viewOf(a);
    return names(a).filter(n => specs.some(s => pattern(s, v).test(n)));
};
const ITEMS = new Map(def.legs.filter(l => !l.skip).map(l => [l.name, itemsOf(l)]));

const gets = (leg: string, name: string) => ITEMS.get(leg)!.some(s => pattern(s, viewOf(ACCOUNTS[0]!)).test(name));

/** Things whose place decides what the route does next, or the coins it asks for. */
const PLACES: Record<string, string> = {
    'first-coins: Coins pack -> restless-ghost': 'it ends on coins in the pack',
    'first-coins: Coins bank -> first-coins': 'the same, and none is banked before it',
    'fly-85: Fly fishing rod bank has it earn coins': 'nothing banks the rod before Fishing 85; it would earn 6,150',
    'fly-85: Logs bank -> mithril-scimitar': 'the banked Logs are the last thing it is there for',
    'mithril-scimitar: Mithril scimitar worn -> magic-kit': 'worn or banked ends it',
    'mithril-scimitar: Mithril scimitar bank -> magic-kit': 'the same',
    'shantay-shopping: Bronze bar bank -> priest-in-peril':
        'the bar is the last thing it makes, and is used from the bank',
    'priest-in-peril: Mithril scimitar pack -> mithril-scimitar': 'one phase wields it',
    'elemental-workshop: Mithril scimitar pack -> mithril-scimitar': 'the same',
    'plague-city: Rope bank -> plague-kit': 'the quest is not begun: its one bank visit takes the piece back',
    'plague-city: Bucket bank -> plague-kit': 'the same',
    'plague-city: Bucket of milk bank -> plague-kit': 'the same',
    'plague-city: Chocolate dust bank -> plague-kit': 'the same',
    'plague-city: Snape grass bank -> plague-kit': 'the same',
    'read-scroll: A magic scroll bank -> guild-runes-early':
        'nothing banks between the quest and the reading; it would stay unread',
    'power-amulet: Diamond amulet worn -> slayer-99':
        'nothing wears it before the enchant, which takes it from the pack',
};

test('a thing a leg asks after may be worn, packed or banked: the same leg is next and asks for no more coins', () => {
    const found: string[] = [];
    for (const a of ACCOUNTS) {
        const leg = legOf(a);
        const to = next(a);
        const earned = earns(leg, a);
        for (const name of namedIn(a, ITEMS.get(a.leg)!))
            for (const place of ['pack', 'worn', 'bank'] as Place[]) {
                const b = moved(a, name, place);
                if (!b) continue;
                const now = next(b);
                if (now !== to) found.push(`${a.leg}: ${name} ${place} -> ${now}`);
                else if (now === a.leg && name !== 'Coins' && !earned && earns(leg, b))
                    found.push(`${a.leg}: ${name} ${place} has it earn coins`);
            }
    }
    expect(unexplained(found, PLACES)).toEqual(CLEAN);
});

/** Things without which the route goes back to the leg that gets them, or cannot play the leg at all. */
const GONE: Record<string, string> = {
    'first-coins': 'the opening coins',
    'fly-85': 'its Trout, Salmon and Logs, before the scimitar is bought',
    'mithril-scimitar': 'the weapon, until Excalibur',
    'harpoon-99': 'the fish the legs from Agility on eat',
    'entrana-buckets': 'Buckets',
    'guild-runes-teleport': "Law runes, until Merlin's Crystal",
    'shantay-shopping': 'the pass, the Hammer and the Knife',
    crafting80: 'Bow strings',
    'gnome-errands': 'what the errands and Plague City are given',
    'opening-coins': 'the coins',
    'yew-kit': 'the Adamant axe and the runes',
    'zaff-fire': 'the Staff of fire',
    'knight-coins': "the coins of the Dragon dagger or the Guild's runes",
    'ranged-bow': 'the Magic shortbow',
    'silver-bar': 'the sickle',
    'plague-kit': 'the Rope and the Snape grass',
    'food-stock': 'the fish',
    'ghast-arrows': 'the arrows',
    'ghast-ranged without Silver sickle(b)': 'the blessed one is of Nature Spirit; kept at a death more often than not',
    'buy-pickaxe': 'the Rune pickaxe',
    'guild-runes': 'its runes',
    'better-pickaxe': "the Rune pickaxe, for part 9's essence",
    'buy-pestle': 'the Pestle and mortar',
    'goutweed-food': 'the fish',
    'dusty-key': 'the key',
    'zaff-air': 'the Staff of air',
    'own-laws': 'its Law runes, where the Guild had none',
    'slayer-food': 'the fish',
    'herblore-to-slayer': 'the herbs it cleaned are what is left of its work',
    'slayer-supplies': 'the runes, the pass, the wool and the ropes',
    'dramen-staff': 'the staff',
    'law-talisman': 'the talisman',
    'rc-coins': "the runes' coins",
    'rc-runes': 'the runes',
    'body-talisman': 'the talisman',
    'body-talisman without Tuna': 'all of 400 and more banked fish would have to go',
    'body-runecraft-99 without Rune pickaxe': 'dearest but one, so a death keeps it',
};

test('a thing that is gone is got again by the leg, a prep or an earlier leg', () => {
    const found: string[] = [];
    for (const a of ACCOUNTS.filter(s => s.when === 'start')) {
        const leg = legOf(a);
        const had = legNo(next(a));
        for (const name of names(a)) {
            const b = moved(a, name, 'gone')!;
            const to = next(b)!;
            if (legNo(to) < had) found.push(to);
            else if (!leg.until(viewOf(b)) && needsLost(leg, [name], sources, viewOf(b)))
                found.push(`${a.leg} without ${name}`);
        }
    }
    expect(unexplained(found, GONE)).toEqual(CLEAN);
});

// ---- a death ----

/** What a stub's run ends as. */
const ended = (name: string, how: object) =>
    Promise.resolve({
        task: `plan:${name}`,
        runId: name,
        status: 'done',
        reason: 'stub',
        xpGained: {},
        phases: [],
        recent: [],
        ...how,
    }) as unknown as ReturnType<Parameters<typeof runRoute>[1]['runLeg']>;

/** What a death in some leg has the route play again. */
const AFTER_DEATH: Record<string, string> = {
    'first-coins': 'the coins',
    'mithril-scimitar': 'it is among the three things kept, and in the pack: one phase wields it',
    'magic-kit': 'the recorded run bought none, and Lumbridge is near the shops; a staff bought is kept',
    'shantay-shopping': 'the pass and the Hammer; over once Priest in Peril is begun',
    crafting80: 'the Bow strings',
    'gnome-errands': 'what the next legs are given',
    'opening-coins': "the coins of the Knight's Sword and the yews",
    'yew-kit': 'the axe and the runes',
    'plague-kit': 'the Rope and the Snape grass',
    'silver-bar': 'the sickle',
    'guild-runes-early': 'the recorded run had not been there: before Lost City is begun it is due',
    'ghast-arrows': 'the arrows',
    'guild-runes': 'the runes',
    'buy-pestle': 'the Pestle and mortar',
    'dusty-key': 'the key',
    'rc-coins': "the runes' coins",
    'rc-runes': 'the runes',
    'body-talisman': 'the talisman: the pickaxe, the dagger and the runes are dearer',
};

/**
 * Plays the route from `a`, whose leg ends in a death, with every leg and prep a stub that does its work at once. Returns
 * what ran from the death to that leg's second run, and why the route ended if it had none.
 */
async function playedAfterDeath(a: Account): Promise<{ ran: string[]; over?: string }> {
    const after = dead(a);
    const met = new Set<string>();
    const ran: string[] = [];
    let now = a;
    let died = false;
    let stop = false;
    const real = new Map<LegSpec, LegSpec>();
    /** `spec` with an end its stub brings about. */
    const stub = <T extends LegSpec>(spec: T, key: string): T => {
        if (isCoins(spec)) return spec;
        const s = { ...spec, until: (v: PlanView) => met.has(key) || spec.until(v) };
        real.set(s, spec);
        return s;
    };
    const legs = def.legs.slice(0, legNo(a.leg) + 3).map(leg => {
        const prep = (leg.prep ?? []).map(p => stub(p, `${leg.name}/${p.name}`));
        const s = { ...stub(leg, leg.name), prep };
        real.set(s, leg);
        return s;
    });
    const of = (spec: LegSpec) => real.get(spec) ?? spec;
    const lost = names(a).filter(n => a.bank.every(s => s.name !== n) && !names(after).includes(n));
    const back = [...a.pack, ...a.worn].filter(s => lost.includes(s.name));
    const book = Object.assign(memoryDeaths(), { lost });
    const { stop: end } = await runRoute({ ...def, legs }, {
        bot: 't',
        stops: [],
        plan: spec => planOf(of(spec)),
        readState: () => stateOf(now),
        bank: null,
        openBank: () => Promise.resolve({ bank: new Map(now.bank.map(s => [s.name, s.count])) }) as never,
        killed: () => stop,
        appendJournal: () => {},
        runPrep: (lr: LegRun) => {
            const key = `${lr.prepFor}/${lr.leg.name}`;
            if (died) ran.push(key);
            met.add(key);
            if (!isCoins(lr.leg)) return ended(lr.leg.name, {});
            const more = coinsMissing({ ...viewOf(now), purse: lr.purse });
            now = withCoins(now, more);
            return ended(lr.leg.name, { bankDelta: { Coins: more } });
        },
        runLeg: (lr: LegRun) => {
            const { name } = lr.leg;
            if (name === a.leg && !died) {
                died = true;
                now = after;
                return ended(name, { status: 'failed', code: 'died' });
            }
            ran.push(name);
            met.add(name);
            stop = name === a.leg;
            // an earlier leg played again brings back what it is there for
            const got = legNo(name) < legNo(a.leg) ? back.filter(i => gets(name, i.name)) : [];
            now = { ...now, bank: [...now.bank, ...got] };
            return ended(name, { bankDelta: Object.fromEntries(got.map(i => [i.name, i.count])) });
        },
        goOn: { deaths: book, source: (spec: LegSpec) => plans.get(of(spec))?.source },
    } as Parameters<typeof runRoute>[1]);
    return ran.at(-1) === a.leg ? { ran } : { ran, over: `${end.code}: ${end.reason}` };
}

test('a death anywhere in a leg gets back what was lost, no more, and plays the leg again', async () => {
    const found: string[] = [];
    for (const a of ACCOUNTS) {
        const leg = legOf(a);
        // the bank alone ends the leg: there is nothing to go back for
        if (leg.until(viewOf(a)) || leg.until(viewOf(dead(a)))) continue;
        const { ran, over } = await playedAfterDeath(a);
        if (over) found.push(`${a.leg} is not played again: ${over}`);
        // a leg after it may be played first, and its preps are its own affair
        found.push(...ran.filter(r => legNo(r) >= 0 && legNo(r) < legNo(a.leg)));
    }
    expect(unexplained(found, AFTER_DEATH)).toEqual(CLEAN);
}, 30_000);

// ---- the first phases ----

const stacksOf = (list: Slot[]): Stack[] => {
    const all = new Map<string, Stack>();
    for (const { name, count, id } of list) {
        const s = all.get(name);
        if (s) s[1] += count;
        else all.set(name, [name, count, id, stacksAs(id)]);
    }
    return [...all.values()];
};
const slotsOf = (list: Stack[]): Slot[] =>
    list.flatMap(([name, count, id, stacks]) =>
        stacks ? [{ name, count, id }] : Array.from({ length: count }, () => ({ name, count: 1, id })),
    );

/** The runner's fetch of the plan's kit from the bank, before its first phase. */
function withKit(plan: PlanDef, a: Account): Account {
    let b = a;
    for (const { item, count = 1 } of plan.kit ?? []) {
        const v = viewOf(b);
        const there = b.bank.find(s => pattern(item, v).test(s.name));
        if (v.held(item) >= count || !there || b.pack.length >= 28) continue;
        const n = Math.min(count, there.count);
        b = {
            ...b,
            bank: b.bank.map(s => (s === there ? { ...s, count: s.count - n } : s)).filter(s => s.count > 0),
            pack: [...b.pack, ...slotsOf([[there.name, n, there.id, stacksAs(there.id)]])],
        };
    }
    return b;
}

/**
 * The plan's phases from `start` until one does what this cannot follow, each given to `seen` first: the refusal that
 * ends the plan, if any.
 */
function firstPhases(
    plan: PlanDef,
    start: Account,
    purse: PlanView['purse'],
    seen?: (phase: Phase, params: Params, a: Account) => void,
): string | undefined {
    let a = withKit(plan, start);
    const ran: string[] = [];
    while (ran.length < 10) {
        const runs = (name: string) => ran.filter(r => r === name).length;
        const v = { ...viewOf(a, purse), runs, timesDone: runs, lastDone: () => false, lastFailed: () => false };
        if (plan.until?.(v)) return undefined;
        const phase = plan.phases.find(p => !p.when || p.when(v));
        if (!phase) return 'no phase applies';
        const params = (typeof phase.params === 'function' ? phase.params(v) : phase.params) as Params;
        const why = refusal(phase, params, stateOf(a), v);
        if (why) return `${phase.name}: ${why}`;
        ran.push(phase.name);
        seen?.(phase, params, a);
        const held: Held = { pack: stacksOf(a.pack), worn: stacksOf(a.worn), bank: stacksOf(a.bank), at: a.at };
        const then = apply(phase, params, held, v);
        if (!then || JSON.stringify(then) === JSON.stringify(held)) return undefined;
        a = {
            ...a,
            pack: slotsOf(then.pack),
            worn: slotsOf(then.worn),
            bank: slotsOf(then.bank.map(s => [s[0], s[1], s[2], true])),
        };
    }
    return undefined;
}

/** Plans that refuse a start they can be given. */
const REFUSED: Record<string, string> = {};

test('no plan refuses its first phases after a restart or a death in the middle of its leg', () => {
    const found: string[] = [];
    for (const a of ACCOUNTS) {
        const leg = legOf(a);
        const d = dead(a);
        for (const b of [a, withCoins(d, asks(leg, d))]) {
            const purse = purseOf(leg, b);
            const v = viewOf(b, purse);
            const first = leg.until(v) ? undefined : [...(leg.prep ?? []), leg].find(s => !isCoins(s) && !s.until(v));
            const why = first && firstPhases(planOf(first), b, purse);
            if (why) found.push(`${a.leg}/${first.name} ${why}`);
        }
    }
    expect(unexplained(found, REFUSED)).toEqual(CLEAN);
}, 30_000);

/** Where a coins prep leaves the bot: the house by the Ardougne market, its doors shut, and by the nearest Man. */
const KNIGHTS_HOUSE = { x: 2650, z: 3301 };

test("each leg's first bank phase walks out of the place its coins prep ended in", async () => {
    const legs: string[] = [];
    const found: string[] = [];
    for (const a of ACCOUNTS.filter(s => s.when === 'start')) {
        const leg = legOf(a);
        if (!leg.prep?.some(isCoins)) continue;
        // A leg the recorded run had the coins for may lack any amount in another: the knights' house then.
        const lacked = paid.get(a.leg) || Infinity;
        const v = viewOf(a, purseOf(leg, a));
        const { x, z } = lacked > FROM_A_MAN ? KNIGHTS_HOUSE : nearestMan(v);
        const after: Account = { ...a, at: [x, z, 0] };
        const first = [...(leg.prep ?? []), leg].find(s => !isCoins(s) && !s.until(v));
        if (!first) continue;
        const banks: { phase: Phase; params: Params; at: Account }[] = [];
        firstPhases(planOf(first), after, purseOf(leg, after), (phase, params, at) => {
            if (phase.task.name === 'bank') banks.push({ phase, params, at });
        });
        const at = banks[0];
        if (!at) continue;
        legs.push(a.leg);
        const inSight = world(stateOf(at.at)).loc('Bank booth', x + 6, z - 15, {
            options: ['Use', 'Use-quickly'],
            reachable: false,
        });
        const r = await simulate(at.phase.task, {
            params: at.params,
            timeline: inSight.series(4),
            stops: [{ kind: 'ticks', ticks: 2 }],
        });
        if (r.steps[0] !== 'walk-to-bank') found.push(`${a.leg}/${first.name} ${at.phase.name}: ${r.steps[0]}`);
    }
    expect(found).toEqual([]);
    expect(legs.length).toBeGreaterThan(20);
}, 30_000);
