// Which later legs a blocked one holds up (`run-task.ts --go-on`): the route plays on past a leg that failed only with
// legs that need nothing it gives. What a leg gives is read off its `until` (quests, items), what it trains (trained) and a
// quest's rewards off QUEST_FACTS; what a leg needs off its predicates, its plans' gates, items and text, and QUEST_FACTS. Many plans do
// not say what they rely on, so anything not known here counts as needed: the route then waits, as it does without the
// flag.
import { type ItemSpec, pattern } from './intents';
import { FOODS } from './food';
import type { PlanDef, PlanNeed, PlanView, Predicate } from './plan';
import { produces } from './plan-supply';
import { KIT_SHOPS } from './plan/kit-shops';
import { predicateCalls } from './predicate-reads';
import { ownSpecs } from './purse';
import type { Leg, LegSpec } from './route';

const COMBAT = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Prayer', 'Magic'];

/** `asks`: the quests (by id) and skills a quest cannot do without. `gives`: the skills and items it rewards. */
interface QuestFacts {
    asks: string[];
    gives: string[];
}

/**
 * The quests of the ironman route, from the Requirements and Rewards of wiki/quests/<quest>.md. COMBAT where something
 * has to be fought or survived. One not listed is needed by every leg after it, and needs every leg before it.
 */
const QUEST_FACTS: Readonly<Record<string, QuestFacts>> = {
    runemysteries: { asks: [], gives: [] },
    priest: { asks: [], gives: ['Prayer'] },
    priestperil: { asks: ['runemysteries', ...COMBAT], gives: ['Prayer'] },
    druid: { asks: COMBAT, gives: ['Herblore'] },
    junglepotion: { asks: ['druid', 'Herblore'], gives: ['Herblore'] },
    waterfall: { asks: COMBAT, gives: ['Attack', 'Strength'] },
    squire: { asks: ['Mining', 'Smithing', ...COMBAT], gives: ['Smithing'] },
    elemental_workshop: {
        asks: ['Mining', 'Smithing', 'Crafting', ...COMBAT],
        gives: ['Crafting', 'Smithing', 'Elemental shield'],
    },
    arthur: { asks: COMBAT, gives: ['Excalibur'] },
    grail: { asks: ['arthur', ...COMBAT], gives: ['Prayer', 'Defence'] },
    zanaris: { asks: ['Crafting', 'Woodcutting', ...COMBAT], gives: ['Dramen staff', 'Dragon longsword'] },
    druidspirit: {
        asks: ['priestperil', 'Crafting', ...COMBAT],
        gives: ['Defence', 'Hitpoints', 'Crafting', 'Druid pouch', 'Silver sickle(b)'],
    },
    death: { asks: ['Fishing', 'Cooking', 'Smithing', ...COMBAT], gives: ['Attack', 'Climbing boots'] },
    troll: { asks: ['death', 'Agility', ...COMBAT], gives: ['Law talisman'] },
    eadgar: { asks: ['troll', 'Herblore', 'Firemaking', ...COMBAT], gives: ['Goutweed'] },
    // its diary only makes Serum 207, one potion of many: the herb legs go on without it
    mortton: { asks: COMBAT, gives: [] },
    elena: { asks: [], gives: ['Mining', 'A magic scroll'] },
};

const WOODS = ['Oak', 'Willow', 'Maple', 'Yew', 'Magic'];
/** What training a skill leaves in the bank beside the levels, which a leg's `until` seldom says. */
const LEAVES: Readonly<Record<string, readonly (string | RegExp)[]>> = {
    Fishing: FOODS,
    Cooking: FOODS,
    // names, not patterns: of two patterns nobody can tell what both take in
    Woodcutting: [...WOODS.map(w => `${w} logs`), 'Logs'],
    Mining: ['Copper', 'Tin', 'Iron', 'Silver', 'Gold', 'Mithril', 'Adamantite', 'Runite']
        .map(m => `${m} ore`)
        .concat('Coal', 'Clay'),
    Smithing: ['Bronze', 'Iron', 'Silver', 'Gold', 'Steel', 'Mithril', 'Adamantite', 'Runite'].map(m => `${m} bar`),
    Fletching: ['', ...WOODS.map(w => `${w} `)].flatMap(w => [`${w}shortbow`, `${w}longbow`]),
    Crafting: ['Molten glass', 'Vial', 'Unpowered orb'],
    Thieving: ['Coins'],
};

/** The legs that eat or count the banked fish, by name: of two the later never goes first. */
export const EATERS = new Set(['herblore-to-slayer', 'herblore-99', 'slayer-food', 'slayer-99']);

/** The skills a catalog task trains: with a level in the plan's own goal they say what a leg trains (trained). */
const TASK_TRAINS: Readonly<Record<string, readonly string[]>> = {
    agility: ['Agility'],
    'bone-route': ['Prayer'],
    combat: COMBAT,
    cooking: ['Cooking'],
    crafting: ['Crafting'],
    'essence-mine': ['Mining'],
    firemaking: ['Firemaking'],
    fishing: ['Fishing'],
    fletching: ['Fletching'],
    'gem-amulet': ['Crafting'],
    ghasts: [...COMBAT, 'Slayer'],
    herblore: ['Herblore'],
    mining: ['Mining'],
    prayer: ['Prayer'],
    runecraft: ['Runecraft'],
    'runecraft-loop': ['Runecraft'],
    smithing: ['Smithing'],
    'cast-pen': ['Magic'],
    'teleport-xp': ['Magic'],
    'spell-items': ['Magic', 'Smithing'],
    spinning: ['Crafting'],
    stall: ['Thieving'],
    temple: ['Crafting'],
    thieving: ['Thieving'],
    woodcutting: ['Woodcutting'],
};

/** What a leg of the route leaves that its `until` does not say, by the leg's name. */
export const ALSO_GIVES: Readonly<Record<string, { items: readonly ItemSpec[] }>> = {
    'magic-smithing-99': { items: ['Coins'] },
    'yew-alch': { items: ['Coins'] },
    'slayer-99': { items: ['Coins'] },
    // errands whose `until` counts through a helper, which predicateCalls does not look into
    'entrana-buckets': { items: ['Bucket'] },
    'silver-bar': { items: ['Silver bar', 'Sickle mould', 'Silver sickle(b)'] },
    'buy-dragon-dagger': { items: ['Dragon dagger'] },
    'ghast-arrows': { items: ['Iron arrow'] },
    'gnome-errands': {
        items: ['Drunk parrot', 'Vial of water', 'Grain', 'Bucket of milk', 'Chocolate dust', 'Dwellberries'],
    },
    'plague-kit': { items: ['Rope', 'Bucket', 'Bucket of milk', 'Chocolate dust', 'Snape grass'] },
    'shantay-shopping': { items: ['Shantay pass', 'Knife', 'Hammer'] },
    'quest-food': { items: FOODS },
    'guild-runes': { items: ['Nature rune', 'Law rune', 'Water rune', 'Fire rune'] },
};

/** What the needs of a leg are read from: a spec's own plan, and its file's text where it has one. */
export interface LegSources {
    plan(spec: LegSpec): PlanDef;
    source?(spec: LegSpec): string | undefined;
}

/** More than any leg counts to. */
const PLENTY = 1e9;

type Name = ItemSpec;
interface Facts {
    quests: Set<string>;
    skills: Set<string>;
    items: Name[];
}

/** What an answer on a leg is read from: its plans and their texts. A task leg's plan is made anew each time, of the leg alone. */
const readFrom = (leg: Leg, from: LegSources): unknown[] =>
    ownSpecs(leg).flatMap(s => [s.task ? s : from.plan(s), from.source?.(s)]);

/**
 * `read` with its answers kept per source and leg, for as long as the leg's plans and texts are the same: who waits for
 * whom asks them of every pair of legs. An answer is shared, so nobody may change one.
 */
function perLeg<V>(read: (leg: Leg, from: LegSources) => V): (leg: Leg, from: LegSources) => V {
    const seen = new WeakMap<LegSources, WeakMap<Leg, { value: V; of: unknown[] }>>();
    return (leg, from) => {
        const legs = seen.get(from) ?? new WeakMap<Leg, { value: V; of: unknown[] }>();
        seen.set(from, legs);
        const of = readFrom(leg, from);
        const known = legs.get(leg);
        if (known && known.of.length === of.length && known.of.every((x, i) => x === of[i])) return known.value;
        const value = read(leg, from);
        legs.set(leg, { value, of });
        return value;
    };
}

const SKILL_MEMBERS = new Set(['level']);
const QUEST_MEMBERS = new Set(['quest', 'questDone', 'questStarted', 'journalSays', 'journalText']);
const ITEM_MEMBERS = new Set(['inv', 'bank', 'held', 'worn']);
/** A skill's name as `level()` is given it, in any case, as the tables here write it. */
const titled = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** The quests, skills and items predicates name, by the calls they make (predicateCalls). */
function named(predicates: (Predicate | undefined)[]): Facts {
    const out: Facts = { quests: new Set(), skills: new Set(), items: [] };
    for (const p of predicates) {
        if (!p) continue;
        for (const { member, args } of predicateCalls(p).calls) {
            const a = args[0];
            if (typeof a !== 'string' && !(a instanceof RegExp)) continue;
            if (ITEM_MEMBERS.has(member)) out.items.push(a);
            else if (typeof a !== 'string') continue;
            else if (SKILL_MEMBERS.has(member)) out.skills.add(titled(a));
            else if (QUEST_MEMBERS.has(member)) out.quests.add(a);
        }
    }
    return out;
}

/** A pattern that is one whole name, as that name. */
const plain = (n: Name): Name => (n instanceof RegExp ? (/^\^([\w ']+)\$$/.exec(n.source)?.[1] ?? n) : n);

const matches = (x: Name, y: Name): boolean => {
    const a = plain(x);
    const b = plain(y);
    if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
    if (typeof b === 'string') return typeof a === 'string' || matches(b, a);
    if (typeof a === 'string') return pattern(b).test(a);
    // two patterns: no telling what both take in
    return true;
};

/**
 * The skills a leg trains: its `trains`, or the levels its plan's own goal names that one of the plan's tasks trains. Never
 * read off the leg's `until`: a level there may only say when an errand is wanted no more.
 */
export function trained(leg: Leg, from: LegSources): string[] {
    if (leg.trains) return [...leg.trains];
    const def = from.plan(leg);
    const byTask = new Set(def.phases.flatMap(p => TASK_TRAINS[p.task.name] ?? []));
    return [...named([def.until]).skills].filter(s => byTask.has(s));
}

/**
 * Whether the leg's `until` can be met without that quest, skill or item, with plenty of all other items, every other level
 * at 99 and every other quest done: then the name only says when an errand is wanted no more.
 */
function metWithout(leg: Leg, what: Name): boolean {
    const plenty = (i: Name) => (matches(i, what) ? 0 : PLENTY);
    const other = (q: string) => typeof what !== 'string' || titled(q) !== titled(what);
    const rich: Partial<PlanView> = {
        coins: PLENTY,
        x: 3222, // Lumbridge: not on an island, in a cave or in a fight
        z: 3218,
        floor: 0,
        within: () => false,
        inv: plenty,
        held: plenty,
        worn: plenty,
        bank: plenty,
        level: s => (other(s) ? 99 : 1),
        quest: q => (other(q) ? 'done' : 'none'),
        questDone: other,
        questStarted: other,
    };
    try {
        return !!leg.until(rich as PlanView);
    } catch {
        return false; // it reads more than that, or needs a journal
    }
}

/** Whether the leg does the quest its `until` names: its plan's goal, if it has one, names it too, and it cannot end without. */
function doesQuest(leg: Leg, quest: string, from: LegSources): boolean {
    const goal = from.plan(leg).until;
    if (leg.task || (goal && !named([goal]).quests.has(quest))) return false;
    return !metWithout(leg, quest);
}

/** What the leg's `until` names, without the quests it is not there for. */
function ownGoal(leg: Leg, from: LegSources): Facts {
    const own = named([leg.until]);
    for (const q of own.quests) if (!doesQuest(leg, q, from)) own.quests.delete(q);
    return own;
}

/** Everything a leg is there for, or null when it cannot be said (it trains nothing, and its `until` has no quest or item). */
const given = perLeg((leg, from): Facts | null => {
    const trains = trained(leg, from);
    const facts = { ...ownGoal(leg, from), skills: new Set(trains) };
    // an item only its `until` names, and that it can end without, is a sign of a later leg and nothing it brings
    const goal = named([from.plan(leg).until]).items;
    if (goal.length) facts.items = facts.items.filter(i => goal.some(g => matches(g, i)) || !metWithout(leg, i));
    if (!facts.quests.size && !facts.skills.size && !facts.items.length && !ALSO_GIVES[leg.name]) return null;
    for (const q of facts.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return null;
        for (const g of known.gives) {
            if (COMBAT.includes(g) || SKILLS.has(g)) facts.skills.add(g);
            else facts.items.push(g);
        }
    }
    for (const s of trains) facts.items.push(...(LEAVES[s] ?? []));
    facts.items.push(...(ALSO_GIVES[leg.name]?.items ?? []));
    return facts;
});
/** The skills QUEST_FACTS names that are not COMBAT. */
const SKILLS = new Set(['Herblore', 'Smithing', 'Crafting', 'Mining', 'Woodcutting', 'Agility', 'Firemaking']);

/**
 * The shared stocks a leg draws on: the fish (EATERS), coins when it shops, law and nature runes when its plans or text
 * name them. Of two
 * legs on one stock the later never goes first: what it spends may be what the blocked one is counted on to have. One that was to earn coins counts as on that stock.
 */
const draws = perLeg((leg, from): ReadonlySet<string> => {
    const out = new Set<string>(EATERS.has(leg.name) ? ['fish'] : []);
    for (const spec of ownSpecs(leg)) {
        const def = from.plan(spec);
        if (spec.task?.name === 'shop' || def.phases.some(p => p.task.name === 'shop')) out.add('Coins');
        const text = (from.source?.(spec) ?? '').replace(/\/\/.*$/gm, '');
        const listed = [...(def.kit ?? []), ...(def.needs ?? []), ...(def.bankNeeds ?? [])].map(n => n.item);
        const read = named([spec.until, ...Object.values((spec as Leg).requires ?? {})]).items;
        for (const rune of ['Law rune', 'Nature rune'])
            if (mentions(text, rune) || [...listed, ...read].some(i => matches(i, rune))) out.add(rune);
    }
    return out;
});

/** Whether the leg trains skills nothing is fought for: its `until` is on levels alone, none of them of combat. */
const peaceful = (own: Facts) =>
    own.quests.size === 0 && own.skills.size > 0 && [...own.skills].every(s => s !== 'Slayer' && !COMBAT.includes(s));

/** Whether a plan's text has the item in quotes, or anywhere when it is a name. */
const saysItem = (text: string, item: Name): boolean =>
    typeof item === 'string'
        ? mentions(text, item)
        : [...text.matchAll(/(['"`])([^'"`\n]+)\1/g)].some(m => matches(m[2]!, item));

/** Whole-word mention in a plan's text, its line comments left out. */
const mentions = (text: string, word: string): boolean =>
    new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

/** The catalog tasks that are nothing but a cast. */
const CASTS = new Set(['cast-pen', 'spell-items', 'teleport', 'teleport-xp']);

/**
 * Whether the leg cannot do without Magic: a gate of the leg or its plans asks for a level of it, or a plan's step is a
 * cast. A walk that takes a teleport when it can, and a shop named after magic, ask for none.
 */
const needsMagic = (leg: Leg, from: LegSources): boolean =>
    named(Object.values(leg.requires ?? {})).skills.has('Magic') ||
    ownSpecs(leg).some(spec => {
        const def = from.plan(spec);
        return (
            named(Object.values(def.requires ?? {})).skills.has('Magic') || def.phases.some(p => CASTS.has(p.task.name))
        );
    });

interface Asked {
    needs: Facts;
    fights: boolean;
    /** Whether the text of the leg's plans and predicates has the item or the quest; the skill, in the plans' alone. */
    says(item: Name): boolean;
    quest(id: string): boolean;
    skill(name: string): boolean;
}

/** `read` with its answers kept: a pattern by its text, an intent by itself. */
function kept<K extends Name>(read: (key: K) => boolean): (key: K) => boolean {
    const seen = new Map<Name, boolean>();
    return key => {
        const name: Name = key;
        const id = name instanceof RegExp ? `/${name.source}/${name.flags}` : name;
        const known = seen.get(id) ?? read(key);
        seen.set(id, known);
        return known;
    };
}

/** What a leg needs, as far as its predicates, plans, text and quests say; a string when that cannot be said. */
const asked = perLeg((leg, from): Asked | string => {
    const own = ownGoal(leg, from);
    const specs = ownSpecs(leg);
    const defs = specs.map(s => from.plan(s));
    const items: PlanNeed[] = defs.flatMap(d => [...(d.kit ?? []), ...(d.needs ?? []), ...(d.bankNeeds ?? [])]);
    const needs = named([
        ...specs.map(s => s.until),
        ...Object.values(leg.requires ?? {}),
        ...defs.flatMap(d => [
            d.until,
            d.needsUnless,
            ...Object.values(d.requires ?? {}),
            ...d.phases.flatMap(p => [p.when, p.until]),
        ]),
    ]);
    needs.items.push(...items.map(n => n.item));
    const fights = risky(leg, from);
    // a level in a goal is asked for by a leg that trains it or cannot end without it
    const gates = named([
        ...Object.values(leg.requires ?? {}),
        ...defs.flatMap(d => [...Object.values(d.requires ?? {}), ...d.phases.flatMap(p => [p.when, p.until])]),
    ]);
    const trains = trained(leg, from);
    for (const q of needs.quests) if (!gates.quests.has(q) && !own.quests.has(q)) needs.quests.delete(q);
    for (const s of needs.skills)
        if (!gates.skills.has(s) && !trains.includes(s) && (!own.skills.has(s) || metWithout(leg, s)))
            needs.skills.delete(s);
    for (const q of own.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return `what quest ${q} asks for is not known`;
        for (const a of known.asks)
            if (a in QUEST_FACTS) needs.quests.add(a);
            else if (!COMBAT.includes(a)) needs.skills.add(a);
    }
    if (needsMagic(leg, from)) needs.skills.add('Magic');
    else needs.skills.delete('Magic');
    // the route's own predicates too: predicateCalls passes over what stands behind an `||` or `&&`
    const said = [...specs.map(s => s.until), ...Object.values(leg.requires ?? {})].map(String);
    const plans = specs.map(s => (from.source?.(s) ?? '').replace(/\/\/.*$/gm, '')).join('\n');
    const text = [plans, ...said].join('\n');
    return {
        needs,
        fights,
        says: kept((i: Name) => saysItem(text, i)),
        quest: kept((q: string) => mentions(text, q)),
        skill: kept((s: string) => mentions(plans, s)),
    };
});

/** The catalog tasks that fight, or go where something does. */
const FIGHTS = new Set(['combat', 'ghasts', 'bone-route', 'goutweed', 'slayer-master']);

/**
 * Whether the leg may be a fight: a quest with one or after one, or a plan that runs or flees one, unless what it trains
 * is peaceful. A walk that only flees counts for what it eats, not for the levels it would fight with (`fleeing` false).
 */
function risky(leg: Leg, from: LegSources, fleeing = true): boolean {
    const own = ownGoal(leg, from);
    if (peaceful(own)) return false;
    if (own.skills.has('Slayer')) return true;
    if (own.quests.size > 0)
        return [...own.quests].some(
            q => QUEST_FACTS[q]?.asks.some(a => COMBAT.includes(a) || a in QUEST_FACTS) ?? true,
        );
    return ownSpecs(leg).some(spec =>
        from.plan(spec).phases.some(({ task, params }) => {
            const p = (typeof params === 'object' ? params : {}) as { flee?: unknown; wilderness?: unknown };
            return FIGHTS.has(task.name) || (fleeing && !!p.flee) || !!p.wilderness;
        }),
    );
}

/**
 * What of `lost` (the names deaths took) `leg` cannot be started without, or null: something its plan or a prep's lists
 * as a need, a kit or a bank need, that is held and banked no more, that no shop of KIT_SHOPS sells and no prep before
 * it gets. What the plan's text only mentions is left to the plan: it may fetch or do without it, and a leg that ends for
 * want of it costs less than one never tried. Coins are not looked at: a leg waits for those by `draws`.
 */
export function needsLost(leg: Leg, lost: readonly string[], from: LegSources, v: PlanView): string | null {
    const names = lost.filter(i => i !== 'Coins');
    // no telling what is banked: the leg finds out
    if (!names.length || v.bank('Coins') === undefined) return null;
    const has = (item: ItemSpec) => v.held(item) + (v.bank(item) ?? 0) > 0;
    // Asked as at the plan's start: a route's view knows no phase, and throws on `runs('fetch')` (ranged-prep).
    const atStart = { ...v, runs: () => 0, timesDone: () => 0, lastDone: () => false, lastFailed: () => false };
    const before: { phases: PlanDef['phases']; until: string }[] = [];
    const missing = new Set<string>();
    for (const spec of [...(leg.prep ?? []), leg] as LegSpec[]) {
        const def = from.plan(spec);
        const fetched = def.kitUnless?.(atStart) ? [] : (def.kit ?? []);
        const kit = fetched.filter(n => (n.count ?? 1) > 1 || !KIT_SHOPS.some(b => matches(n.item, b.item)));
        const needs = def.needsUnless?.(atStart) ? [] : [...(def.needs ?? []), ...(def.bankNeeds ?? [])];
        for (const n of [...kit, ...needs]) {
            if (n.optional || has(n.item) || (n.when && !n.when(atStart))) continue;
            const item = names.find(i => pattern(n.item).test(i));
            if (
                item &&
                !before.some(b => saysItem(b.until, item) || b.phases.some(p => produces(p, item.toLowerCase())))
            )
                missing.add(item);
        }
        before.push({ phases: def.phases, until: String(spec.until) });
    }
    return missing.size ? `without ${[...missing].join(', ')}` : null;
}

/** What the account has now, for waitsFor: `coins` and `spares` are lib/route-coins.ts hasItsCoins and sparesCoins. */
export interface Holdings {
    view: PlanView;
    coins: boolean;
    spares: boolean;
}

/**
 * Whether `blocked` has no more of `item` to give, by its own `until`: that is met on what is owned of the item and not on
 * none of it, with plenty of everything else, or with nothing else at all where it ends in other ways too.
 */
function delivered(blocked: Leg, item: string, v: PlanView): boolean {
    const met = (none: boolean, rest: number) => {
        const count = (real: (spec: Name) => number) => (spec: Name) =>
            matches(spec, item) ? (none ? 0 : real(spec)) : rest;
        const all = rest > 0;
        const view: PlanView = {
            ...v,
            inv: count(s => v.inv(s)),
            held: count(s => v.held(s)),
            worn: count(s => v.worn(s)),
            bank: count(s => v.bank(s) ?? 0),
            level: () => (all ? 99 : 1),
            quest: () => (all ? 'done' : 'none'),
            questDone: () => all,
            questStarted: () => all,
        };
        return !!blocked.until(view);
    };
    try {
        return [PLENTY, 0].some(rest => met(false, rest) && !met(true, rest));
    } catch {
        return false;
    }
}

/**
 * Whether `leg` lacks nothing of an item `blocked` gives: `blocked` has no more of it to give, or the count every list of
 * the leg's plans asks for is owned. An item only its text names has no count, so it is lacked until delivered; so is
 * everything while the bank is unseen.
 */
function lacksNoneOf(item: Name, leg: Leg, blocked: Leg, from: LegSources, v: PlanView): boolean {
    if (typeof item !== 'string' || v.bank('') === undefined) return false;
    if (delivered(blocked, item, v)) return true;
    const listed = ([leg, ...(leg.prep ?? [])] as LegSpec[])
        .map(s => from.plan(s))
        .flatMap(d => [...(d.kit ?? []), ...(d.needs ?? []), ...(d.bankNeeds ?? [])])
        .filter(n => matches(n.item, item));
    return listed.length > 0 && listed.every(n => v.held(n.item) + (v.bank(n.item) ?? 0) >= (n.count ?? 1));
}

/** Whether the leg is there for a quest. */
export const isQuest = (leg: Leg): boolean => named([leg.until]).quests.size > 0;

/** Whether a quest the leg is there for has begun and is not done. */
export const midQuest = (leg: Leg, v: PlanView): boolean =>
    [...named([leg.until]).quests].some(q => v.quest(q) === 'started');

/** The XP of the skills a leg's `until` and `alsoTrains` name, and how its quests stand in the quest tab: two moments are compared by it. */
export function gains(leg: Leg, v: PlanView): string {
    const own = named([leg.until]);
    // any fight gives it, also one on the way that gets back what a death took
    if (own.skills.size > 1) own.skills.delete('Hitpoints');
    const skills = new Set([...own.skills, ...(leg.alsoTrains ?? [])]);
    const xp = (skill: string) => v.state.skills.find(s => s.name.toLowerCase() === skill.toLowerCase())?.experience;
    return [
        ...[...skills].sort().map(s => `${s} ${xp(s)}`),
        ...[...own.quests].sort().map(q => `${q} ${v.quest(q)}`),
    ].join(', ');
}

/**
 * Why `leg` has to wait for `blocked`, a leg before it that is not done: the first thing `blocked` gives that `leg` needs
 * or may need, or a stock both draw on. Null when there is neither and it can be played now. With `now` an item is
 * waited for only while the leg lacks it (lacksNoneOf). Coins are waited for of a leg that earns while this one is short
 * of what it takes, and of one that pays while this one would take what that one has to pay; where neither is stated
 * (`Leg.coins`, `Leg.spends`), always.
 */
export function waitsFor(leg: Leg, blocked: Leg, from: LegSources, now?: Holdings): string | null {
    if (blocked.onlySaves) return null;
    const gives = given(blocked, from);
    if (!gives) return `what ${blocked.name} gives is not known`;
    const a = asked(leg, from);
    if (typeof a === 'string') return a;
    const { needs, fights } = a;

    for (const q of gives.quests) if (needs.quests.has(q) || a.quest(q)) return `quest ${q}`;
    const trains = trained(blocked, from);
    const battles = fights && risky(leg, from, false);
    for (const s of gives.skills) {
        if (leg.doesWithout?.includes(s)) continue;
        // a fight asks for the levels a leg trains, not for what a quest adds to them
        const fought = battles && s !== 'Magic' && COMBAT.includes(s) && trains.includes(s);
        if (fought || needs.skills.has(s) || (s !== 'Magic' && a.skill(s))) return `${s} levels`;
    }
    const earns = blocked.refills || gives.items.includes('Coins');
    const stated = (l: Leg) =>
        l.refills || l.coins !== undefined || l.spends !== undefined || !draws(l, from).has('Coins');
    // one that earns takes none of anybody's
    const paid = leg.refills || (earns ? !!now?.coins && stated(leg) : !!now?.spares && stated(blocked));
    for (const i of gives.items) {
        if (leg.doesWithout?.some(o => matches(i, o))) continue;
        if (i === 'Coins' ? paid : now && lacksNoneOf(i, leg, blocked, from, now.view)) continue;
        // what a leg eats in its fights is seldom said
        if (fights && FOODS.some(f => matches(i, f))) return 'food';
        if (needs.items.some(n => matches(n, i)) || a.says(i)) return `item ${i}`;
    }
    const theirs = new Set(draws(blocked, from));
    // coins it was to earn are not there to spend either
    if (earns) theirs.add('Coins');
    if (paid) theirs.delete('Coins');
    const spared = [...(leg.doesWithout ?? []), ...(blocked.doesWithout ?? [])];
    for (const stock of draws(leg, from))
        if (theirs.has(stock) && !spared.some(o => matches(stock, o))) return `${stock} to spend`;
    return null;
}
