import { staticParams } from '../lib/plan';
// The supply walk of a fresh-account route: runs nothing, but carries what each leg is guaranteed to leave behind to the
// next one and reports every plan need that nothing earlier supplies. It asks the plan's own predicates and needs, not
// a model of its own: `requires`, `needs`, `bankNeeds`, `kit` and buy phases' coins.
//
// Guaranteed after a leg or prep: what its `until` cannot be true without (a level, an item count, a quest done; a
// branch of an `||` is not guaranteed), the XP and quest points its finished quests pay (read from the server content;
// their item and coin rewards are not read), what its plans buy, pick up, loot or `obtains`, and what the caller declares (`Supply`). A travel task
// only moves, and a bank only hands back what it was given: neither an errand to one nor a plan's withdrawal supplies
// an item, so an `until` that waits for such an item is a gap when the account lacks it.
//
// Pack room: a plan is asked about a pack of junk with coins in it, as an earlier leg may leave one. A shop or pickup
// phase it would pick then needs an earlier-listed bank phase (`depositAllExcept`) it would pick too.
//
// Lost: one of each item a plan drops (`drop` of the items task), what a bank trip carries; a spare stays banked.
//
// Not covered: items consumed, or more than one dropped (nothing else shrinks a stock; coins are charged for shop buys only, not tolls, fares or
// fees), worn against carried, pack space for what talk, interact, combat or a bank withdrawal hands over, levels a task's preflight asks that no `requires` states, and XP from
// training that no `until` names (only the Hitpoints XP that melee and ranged levels imply).
import { pattern } from '../lib/intents';
import { needLabel } from '../lib/plan/kit';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import type { PlanDef, PlanNeed, PlanView } from '../lib/plan';
import { shortBankNeeds, shortNeeds } from '../lib/plan/kit';
import { earnsCoins, obtainedNames, wikiPrice } from '../lib/plan-supply';
import { QUESTS } from '../lib/quests';
import { type LegSpec, type RouteDef, taskLegPlan } from '../lib/route';
import { routeView } from '../lib/route-view';
import { INVENTORY_SLOTS } from '../lib/util';
import { levelForXp, xpForLevel } from '../lib/xp';
import { world } from './world';

/** What a leg or prep leaves that its plan and `until` cannot show. Keyed `<leg>` or `<leg>/<prep>`. */
export interface Supply {
    /** Items gained, `Coins` included. */
    items?: Record<string, number>;
    /** Stock the leg ends with whatever was held before: a plan that banks up to a total. */
    upTo?: Record<string, number>;
    levels?: Record<string, number>;
    /** Quests the leg starts and does not finish. */
    begins?: string[];
    /** Where the amount comes from. */
    source: string;
}

export interface Gap {
    leg: string;
    plan: string;
    need: string;
    /** What the account holds by then, as far as this walk knows. */
    held: string;
}

export const gapKey = (g: Pick<Gap, 'leg' | 'need'>): string => `${g.leg}: ${g.need}`;

export interface Account {
    xp: Record<string, number>;
    items: Map<string, number>;
    quests: Set<string>;
    /** Started and not done. */
    begun?: Set<string>;
    questPoints: number;
}

export interface Walk {
    gaps: Gap[];
    account: Account;
    /** The legs and preps walked, as `Supply` keys them. */
    walked: string[];
    /** Legs and preps not walked because their `until` already held: nothing of theirs was checked. */
    unrun: string[];
    /** Item patterns an `until` reads that no known name matches and that spell none, so the probe cannot hold them. */
    unnamed: string[];
    /** Shop buys with no price on a wiki shop page and no `maxUnitPrice`, so not charged. */
    unpriced: string[];
}

const SKILLS = [
    'Attack',
    'Defence',
    'Strength',
    'Hitpoints',
    'Ranged',
    'Prayer',
    'Magic',
    'Cooking',
    'Woodcutting',
    'Fletching',
    'Fishing',
    'Firemaking',
    'Crafting',
    'Smithing',
    'Mining',
    'Herblore',
    'Agility',
    'Thieving',
    'Slayer',
    'Farming',
    'Runecraft',
];
const skillName = (name: string) => SKILLS.find(s => s.toLowerCase() === name.toLowerCase()) ?? name;
/** More of anything than a predicate asks. */
const PLENTY = 1_000_000;

// --- the server content: quest rewards ---

const SCRIPTS = join(REPO_ROOT, 'server/content/scripts');
const xpRate = Number(
    /\bxpRate: (\d+)/.exec(readFileSync(join(REPO_ROOT, 'server/engine/src/util/WorldConfig.ts'), 'utf8'))![1],
);

interface Reward {
    xp: [skill: string, xp: number][];
    points: number;
}

let rewards: Map<string, Reward> | undefined;
/** Per quest id, the `stat_advance`s and quest points of the script block that calls `send_quest_complete` for it. */
function questReward(id: string): Reward {
    if (!rewards) {
        rewards = new Map();
        const files = (readdirSync(SCRIPTS, { recursive: true }) as string[]).filter(f => /\.(rs2|constant)$/.test(f));
        const texts = files.map(f => [f, readFileSync(join(SCRIPTS, f), 'utf8')] as const);
        const constants = new Map<string, number>();
        for (const [f, text] of texts)
            if (f.endsWith('.constant'))
                for (const m of text.matchAll(/^\^(\w+_questpoints)\s*=\s*(\d+)/gm)) constants.set(m[1]!, Number(m[2]));
        for (const [, text] of texts)
            for (const block of text.split(/^(?=\[)/m)) {
                const done = /send_quest_complete\(questlist:(\w+),\s*\w+,\s*\d+,\s*\^?(\w+)/.exec(block);
                if (!done) continue;
                rewards.set(done[1]!, {
                    xp: [...block.matchAll(/stat_advance\((\w+),\s*(\d+)\)/g)].map(m => [
                        skillName(m[1]!),
                        (Number(m[2]) / 10) * xpRate,
                    ]),
                    points: constants.get(done[2]!) ?? Number(done[2]),
                });
            }
    }
    const reward = rewards.get(id);
    if (!reward) throw new Error(`no send_quest_complete(questlist:${id}) in ${SCRIPTS}`);
    return reward;
}

// --- states for the predicates ---

const level = (a: Account, skill: string) => levelForXp(a.xp[skill] ?? 0);

function combatLevel(levels: Record<string, number>): number {
    const l = (s: string) => levels[s]!;
    const base = (l('Defence') + l('Hitpoints') + Math.floor(l('Prayer') / 2)) / 4;
    const styles = [l('Attack') + l('Strength'), Math.floor(l('Ranged') * 1.5), Math.floor(l('Magic') * 1.5)];
    return Math.floor(base + 0.325 * Math.max(...styles));
}

interface Spec {
    levels: Record<string, number>;
    quests: Iterable<string>;
    pack?: ReadonlyMap<string, number>;
    bank?: ReadonlyMap<string, number>;
    worn?: ReadonlyMap<string, number>;
    /** Quests started and not done. */
    started?: Iterable<string>;
    /** Told every item `inv`, `bank`, `held` and `worn` are asked for. */
    read?: (item: string | RegExp) => void;
}

const slots = (items: ReadonlyMap<string, number> = new Map()) =>
    [...items]
        .filter(([, count]) => count > 0)
        // equippable, or `held` takes a bow for an unstrung one and never counts it
        .map(([name, count], slot) => ({
            slot,
            id: slot + 1,
            name,
            count,
            optionsWithIndex: [{ opIndex: 2, text: 'Wield' }],
        }));

const bodies = new Map<string, BotWorldState>();
/** A bot standing at Lumbridge with these levels and quests, and nothing else: probes differ in their items for the most part. */
function bodyOf(spec: Spec): BotWorldState {
    const key = JSON.stringify([SKILLS.map(s => spec.levels[s]), [...spec.quests], [...(spec.started ?? [])]]);
    const known = bodies.get(key);
    if (known) return known;
    let w = world().quests({
        ...Object.fromEntries([...(spec.started ?? [])].map(q => [q, 'started' as const])),
        ...Object.fromEntries([...spec.quests].map(q => [q, 'done' as const])),
    });
    for (const skill of SKILLS) w = w.skill(skill, spec.levels[skill]!, xpForLevel(spec.levels[skill]!));
    w = w.player({ combatLevel: combatLevel(spec.levels), maxHp: spec.levels.Hitpoints });
    const state = w.build();
    bodies.set(key, state);
    return state;
}

/** The view of a bot standing at Lumbridge with these levels, quests and items. */
function view(spec: Spec): PlanView {
    const state: BotWorldState = { ...bodyOf(spec), inventory: slots(spec.pack), equipment: slots(spec.worn) };
    const v = routeView(state, spec.bank ?? new Map());
    const { read } = spec;
    if (!read) return v;
    const told =
        <T>(f: (item: string | RegExp) => T) =>
        (item: string | RegExp) => {
            read(item);
            return f(item);
        };
    return { ...v, inv: told(v.inv), bank: told(v.bank), held: told(v.held), worn: told(v.worn) };
}

const levelsOf = (a: Account) => Object.fromEntries(SKILLS.map(s => [s, level(a, s)]));

// --- what an `until` cannot be true without ---

interface Guaranteed {
    levels: [string, number][];
    items: [string, number][];
    quests: string[];
}

/** The names a pattern spells (`^magic shortbow$`, `^(trout|salmon)$`), or none. */
const spelled = (re: RegExp): string[] => /^\^?\(?([\w '|-]+?)\)?\$?$/.exec(re.source)?.[1]!.split('|') ?? [];

/** The names a probe holds, one per name whatever its case, and the patterns that spell none. */
class Names {
    readonly all: string[] = [];
    private readonly known = new Set<string>();
    /** What was asked for before: an `until` asks for the same few thousands of times. */
    private readonly heard = new Set<string>();

    constructor(
        first: readonly string[],
        readonly unnamed: string[],
    ) {
        for (const n of first) this.add(n);
    }

    private add(name: string): void {
        const k = name.toLowerCase();
        if (this.known.has(k)) return;
        this.known.add(k);
        this.all.push(name);
    }

    /** Adds what a predicate asked for. */
    learn(item: string | RegExp): void {
        const asked = typeof item === 'string' ? item : `/${item.source}`;
        if (this.heard.has(asked)) return;
        this.heard.add(asked);
        if (typeof item === 'string') return this.add(item);
        const re = new RegExp(item.source, 'i');
        if (this.all.some(n => re.test(n))) return;
        const found = spelled(item);
        for (const n of found) this.add(n);
        if (!found.length && !this.unnamed.includes(item.source)) this.unnamed.push(item.source);
    }
}

/**
 * Asks `until` of an account with everything (99s, PLENTY of every name), then takes one thing away at a time: what it
 * cannot do without is guaranteed, at the smallest amount that satisfies it. Quests are never given for free, so a
 * `questDone(x) ||` branch guarantees nothing, and an `until` that only a quest satisfies guarantees that quest, unless
 * starting it is enough (`begun`), which guarantees no completion. Asks again while `until` names new items, which a
 * short-circuit hid from the earlier probes.
 */
function guaranteed(until: (v: PlanView) => boolean, account: Account, names: Names): Guaranteed {
    const max = Object.fromEntries(SKILLS.map(s => [s, 99]));
    const read = (item: string | RegExp) => names.learn(item);
    const probe = (): Guaranteed => {
        const plenty = new Map(names.all.map(n => [n, PLENTY]));
        let quests = [...account.quests];
        let started: string | undefined;
        const holds = (levels = max, pack = plenty, bank = plenty) =>
            until(view({ levels, quests, pack, bank, started: started ? [started] : [], read }));
        const out: Guaranteed = { levels: [], items: [], quests: [] };
        if (!holds()) {
            const open = Object.keys(QUESTS).filter(q => !account.quests.has(q));
            started = open.find(q => {
                started = q;
                return holds();
            });
            if (!started) {
                const quest = open.find(q => {
                    quests = [...account.quests, q];
                    return holds();
                });
                if (!quest) return out;
                out.quests.push(quest);
            }
        }
        for (const skill of SKILLS) {
            const have = level(account, skill);
            if (holds({ ...max, [skill]: have })) continue;
            for (let n = have + 1; n <= 99; n++)
                if (holds({ ...max, [skill]: n })) {
                    out.levels.push([skill, n]);
                    break;
                }
        }
        for (const name of plenty.keys()) {
            const rest = new Map(plenty);
            rest.delete(name);
            if (holds(max, rest, rest)) continue;
            const topped = (n: number) => new Map([...rest, [name, n]]);
            const enough = (n: number) => holds(max, topped(n), rest) || holds(max, rest, topped(n));
            let [low, high] = [0, PLENTY];
            while (high - low > 1) {
                const mid = Math.floor((low + high) / 2);
                if (enough(mid)) high = mid;
                else low = mid;
            }
            out.items.push([name, high]);
        }
        return out;
    };
    for (;;) {
        const known = names.all.length;
        const out = probe();
        if (names.all.length === known) return out;
    }
}

// --- what a plan's phases name ---

type Params = Record<string, unknown>;
const asParams = (p: unknown): Params => (p && typeof p === 'object' ? (p as Params) : {});
const entries = (v: unknown): Params[] => (Array.isArray(v) ? v.map(asParams) : []);
const text = (v: unknown): v is string => typeof v === 'string';
const plain = (name: string) => name.replace(/^\^|\$$/g, '');

/** What the plan's phases get from the world (not from the bank): buys, pick-ups, loot, `obtains`. */
function gathered(def: PlanDef): [string, number][] {
    return def.phases.flatMap(phase => {
        if (phase.task.name === 'bank') return [];
        const p = asParams(staticParams(phase));
        const counted = (list: unknown) =>
            entries(list).flatMap(e => (text(e.item) ? [[plain(e.item), Number(e.count) || 1] as const] : []));
        const named = [
            ...obtainedNames(phase),
            ...(phase.task.name === 'pick' ? [p.item] : []),
            ...(phase.task.name === 'combat' && Array.isArray(p.loot) ? (p.loot as unknown[]) : []),
        ];
        return [
            ...counted(phase.task.name === 'shop' ? p.buy : phase.task.name === 'pickup' ? p.items : []),
            ...named.filter(text).map(n => [plain(n), 1] as const),
        ].map(([n, c]) => [n, c] as [string, number]);
    });
}

/** An item no plan knows. */
const UNKNOWN = 'Unknown thing';

/**
 * The items of the pack that the plan drops by name, whenever the phase runs. A phase that would drop UNKNOWN too sheds all
 * but what it keeps: the bank trips before it leave such a pack little to lose.
 */
function dropped(def: PlanDef, v: PlanView): string[] {
    const pack = v.state.inventory.map(i => i.name);
    const lost = def.phases.flatMap(({ params, task }) => {
        // a shop's params weigh the walks to other shops, and it drops nothing
        if (task.name === 'shop') return [];
        let list: Params[];
        try {
            list = entries(asParams(typeof params === 'function' ? params(v) : params).drop);
        } catch {
            return []; // a phase that only makes sense mid-run
        }
        const res = list.flatMap(e => (text(e.item) ? [new RegExp(`^(?:${plain(e.item)})$`, 'i')] : []));
        const names = pack.filter(n => res.some(re => re.test(n)));
        return names.includes(UNKNOWN) ? [] : names;
    });
    return [...new Set(lost)];
}

/** Every item name the route's needs, kits, withdrawals and buys spell, to start probing the `until`s with. */
function itemNames(plans: PlanDef[]): string[] {
    const names = new Set<string>(['Coins']);
    for (const def of plans) {
        for (const n of [...(def.needs ?? []), ...(def.bankNeeds ?? []), ...(def.kit ?? [])])
            if (text(n.item)) names.add(n.item);
        for (const [n] of gathered(def)) names.add(n);
        for (const phase of def.phases)
            for (const e of entries(asParams(staticParams(phase)).withdraw)) if (text(e.item)) names.add(e.item);
    }
    return [...names];
}

const key = (items: Map<string, number>, name: string) =>
    [...items.keys()].find(k => k.toLowerCase() === name.toLowerCase()) ?? name;
const have = (items: Map<string, number>, name: string) => items.get(key(items, name)) ?? 0;

// --- pack room ---

const FULL_PACK = new Map([
    ['Coins', PLENTY],
    ...Array.from({ length: INVENTORY_SLOTS - 1 }, (_, i) => [`Junk ${i}`, 1] as const),
]);

/** The plan's buy and pickup phases that a full pack of junk reaches with nothing listed before them banking it. */
function cramped(def: PlanDef, v: PlanView): string[] {
    const picks = def.phases.map(p => !p.when || p.when(v));
    const banks = def.phases.map((p, i) => {
        if (p.task.name !== 'bank') return false;
        const params = typeof p.params === 'function' ? (picks[i] ? p.params(v) : {}) : p.params;
        return Array.isArray(asParams(params).depositAllExcept);
    });
    const first = banks.findIndex((bankPhase, i) => bankPhase && picks[i]);
    return def.phases.flatMap((p, i) =>
        (p.task.name === 'shop' || p.task.name === 'pickup') && picks[i] && (first < 0 || first > i) ? [p.name] : [],
    );
}

// --- the walk ---

function describe(account: Account, need: PlanNeed[] | undefined): string {
    const levels = SKILLS.filter(s => level(account, s) > 1).map(s => `${s} ${level(account, s)}`);
    const items = (need ?? []).map(n => {
        const found = [...account.items].filter(([name]) => pattern(n.item).test(name));
        return found.length ? found.map(([name, c]) => `${name} ${c}`).join(', ') : `no ${needLabel(n)}`;
    });
    return [
        levels.join(', '),
        `${have(account.items, 'Coins')} coins`,
        `${account.questPoints} QP`,
        ...(items.length ? [items.join(', ')] : []),
    ].join('; ');
}

/** Whether a `requires` entry holds with the items in the pack, in the bank, or only what the plan declares carried. */
function meets(predicate: (v: PlanView) => boolean, account: Account, def: PlanDef): boolean {
    const levels = levelsOf(account);
    const carried = [...(def.needs ?? []), ...(def.kit ?? [])].map(n => pattern(n.item));
    const mine = new Map([...account.items].filter(([name]) => carried.some(re => re.test(name))));
    const rest = new Map([...account.items].filter(([name]) => !mine.has(name)));
    return [{ pack: account.items }, { bank: account.items }, { pack: mine, bank: rest }].some(items =>
        predicate(view({ levels, quests: account.quests, started: account.begun, ...items })),
    );
}

/** The route's legs and preps in order, from `start`; a leg whose `until` already holds, or with `skip`, is not run. */
export function walkRoute(
    route: RouteDef,
    plans: ReadonlyMap<LegSpec, { def: PlanDef }>,
    start: Account,
    supplies: Record<string, Supply>,
): Walk {
    const account: Account = {
        xp: { ...start.xp },
        items: new Map(start.items),
        quests: new Set(start.quests),
        begun: new Set(start.begun),
        questPoints: start.questPoints,
    };
    const walk: Walk = { gaps: [], account, walked: [], unrun: [], unnamed: [], unpriced: [] };
    const specs = route.legs
        .filter(l => l.skip === undefined)
        .flatMap(leg => [
            ...(leg.prep ?? []).map(p => ({ id: `${leg.name}/${p.name}`, spec: p, requires: undefined })),
            { id: leg.name, spec: leg, requires: leg.requires },
        ]);
    const planOf = (spec: LegSpec) => (spec.task ? taskLegPlan(spec) : plans.get(spec)!.def);
    const names = new Names(itemNames(specs.map(s => planOf(s.spec))), walk.unnamed);

    for (const { id, spec, requires } of specs) {
        const def = planOf(spec);
        const now = () =>
            view({
                levels: levelsOf(account),
                quests: account.quests,
                started: account.begun,
                pack: account.items,
            });
        if (spec.until(now())) {
            walk.unrun.push(id);
            continue;
        }
        walk.walked.push(id);
        const gap = (need: string, needs?: PlanNeed[]) =>
            walk.gaps.push({ leg: id, plan: def.name, need, held: describe(account, needs) });

        for (const [label, predicate] of Object.entries({ ...requires, ...def.requires }))
            if (!meets(predicate, account, def)) gap(`requires ${label}`);
        const state = now().state;
        if (!def.needsUnless?.(now())) {
            for (const n of def.needs ?? []) for (const s of shortNeeds(state, [n])) gap(`needs ${s}`, [n]);
            // An optional one warns and the plan goes on, so no leg needs it.
            for (const need of def.bankNeeds?.filter(n => !n.optional && (!n.when || n.when(now()))) ?? [])
                for (const s of shortBankNeeds(state, new Map(), [need])) gap(`bankNeeds ${s}`, [need]);
        }
        for (const n of def.kit ?? []) if (!n.optional) for (const s of shortNeeds(state, [n])) gap(`kit ${s}`, [n]);
        const full = view({ levels: levelsOf(account), quests: account.quests, pack: FULL_PACK });
        // a run not begun: no phase has run
        for (const phase of cramped(def, {
            ...full,
            runs: () => 0,
            timesDone: () => 0,
            lastDone: () => false,
            lastFailed: () => false,
        }))
            gap(`pack room for ${phase}`);

        // Coins: the dearest buy of each item the account lacks. A plan that earns coins pays its own way.
        const buys = new Map<string, number>();
        let cost = 0;
        for (const phase of def.phases) {
            if (phase.task.name !== 'shop') continue;
            const p = asParams(staticParams(phase));
            for (const e of entries(p.buy)) {
                if (!text(e.item)) continue;
                const count = (Number(e.count) || 1) - have(account.items, e.item);
                if (count <= 0) continue;
                const price =
                    (text(p.npc) ? wikiPrice(plain(p.npc).toLowerCase(), e.item.toLowerCase()) : undefined) ??
                    (e.maxUnitPrice as number | undefined);
                if (price === undefined) walk.unpriced.push(`${id}: ${e.item}`);
                else buys.set(e.item, Math.max(buys.get(e.item) ?? 0, price * count));
            }
        }
        for (const gp of buys.values()) cost += gp;
        const coins = have(account.items, 'Coins');
        if (!def.phases.some(earnsCoins)) {
            if (cost > coins) gap(`coins ${cost} for its shop buys`);
            account.items.set('Coins', Math.max(0, coins - cost));
        }

        // What it leaves behind.
        const supply = supplies[id];
        const moves = spec.task?.name === 'travel';
        const sure = moves ? { levels: [], items: [], quests: [] } : guaranteed(spec.until, account, names);
        const made = gathered(def);
        const withdrawn = new Set(
            def.phases.flatMap(p => entries(asParams(p.params).withdraw).flatMap(e => (text(e.item) ? [e.item] : []))),
        );
        const fromBank = (name: string) =>
            spec.task?.name === 'bank' || (withdrawn.has(name) && !made.some(([n]) => n === name));
        const conjured = sure.items.filter(([name]) => fromBank(name));
        for (const [name, count] of conjured)
            if (have(account.items, name) + (supply?.items?.[name] ?? 0) < count)
                gap(`until ${count} ${name} (only a bank hands it over)`, [{ item: name }]);
        for (const quest of sure.quests) {
            const reward = questReward(quest);
            account.quests.add(quest);
            account.questPoints += reward.points;
            for (const [skill, xp] of reward.xp) account.xp[skill] = (account.xp[skill] ?? 0) + xp;
        }
        for (const [skill, n] of [...sure.levels, ...Object.entries(supply?.levels ?? {})]) {
            const gained = xpForLevel(n) - (account.xp[skill] ?? 0);
            if (gained <= 0) continue;
            account.xp[skill] = xpForLevel(n);
            // damage pays a third as much Hitpoints XP as it pays the style's skill
            if (['Attack', 'Strength', 'Defence', 'Ranged'].includes(skill)) account.xp.Hitpoints! += gained / 3;
        }
        for (const [name, count] of [...made, ...sure.items.filter(([item]) => !fromBank(item))])
            account.items.set(key(account.items, name), Math.max(have(account.items, name), count));
        const pack = new Map([...account.items.keys(), UNKNOWN].map(n => [n, 1]));
        const loaded = view({ levels: levelsOf(account), quests: account.quests, started: account.begun, pack });
        for (const name of dropped(def, loaded)) account.items.set(name, Math.max(0, have(account.items, name) - 1));
        for (const quest of supply?.begins ?? []) account.begun!.add(quest);
        for (const [name, count] of Object.entries(supply?.items ?? {}))
            account.items.set(key(account.items, name), have(account.items, name) + count);
        for (const [name, count] of Object.entries(supply?.upTo ?? {}))
            account.items.set(key(account.items, name), Math.max(have(account.items, name), count));
    }
    return walk;
}
