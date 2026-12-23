// Which later legs a blocked one holds up (`run-task.ts --go-on`): the route plays on past a leg that failed only with
// legs that need nothing it gives. What a leg gives is read off its `until` (levels, quests, items) and a quest's rewards
// off QUEST_FACTS; what a leg needs off its predicates, its plans' gates, items and text, and QUEST_FACTS. Many plans do
// not say what they rely on, so anything not known here counts as needed: the route then waits, as it does without the
// flag.
import { type ItemSpec, pattern } from './intents';
import { FOODS } from './food';
import type { PlanDef, PlanNeed, PlanView, Predicate } from './plan';
import { produces } from './plan-supply';
import { KIT_SHOPS } from './plan/kit-shops';
import { predicateCalls } from './predicate-reads';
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
export const QUEST_FACTS: Readonly<Record<string, QuestFacts>> = {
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

/** What training a skill leaves in the bank beside the levels, which a leg's `until` seldom says. */
const LEAVES: Readonly<Record<string, readonly (string | RegExp)[]>> = {
    Fishing: FOODS,
    Cooking: FOODS,
    Woodcutting: [/logs$/i],
    Mining: [/ ore$/i, /^coal$/i, /clay$/i],
    Smithing: [/ bar$/i],
    Fletching: [/bow/i],
    Crafting: [/glass|^vial/i],
    Thieving: ['Coins'],
};

/** The legs that eat or count the banked fish, by name: of two the later never goes first. */
export const EATERS = new Set(['herblore-to-slayer', 'herblore-99', 'slayer-food', 'slayer-99']);

/** What a leg of the route leaves that its `until` does not say, by the leg's name. */
export const ALSO_GIVES: Readonly<Record<string, { skills?: string[]; items?: string[] }>> = {
    'magic-smithing-99': { items: ['Coins'] },
    'yew-alch': { items: ['Coins'] },
    // its herbs are what part 9 brews, and its bones are buried before the Bone Yard tops Prayer up
    'slayer-99': { skills: ['Herblore', 'Prayer'], items: ['Coins'] },
    // its essence is what ends Mining: iron mined in its place would be ticks thrown away
    'body-runecraft-99': { skills: ['Mining'] },
    // errands whose `until` counts through a helper, which predicateCalls does not look into
    'entrana-buckets': { items: ['Bucket'] },
    'silver-bar': { items: ['Silver bar', 'Sickle mould', 'Silver sickle(b)'] },
    'buy-dragon-dagger': { items: ['Dragon dagger'] },
    'ghast-arrows': { items: ['Iron arrow'] },
};

/** Errands that train nothing: a level in their `until` only says when what they fetch is wanted no more. */
export const TRAINS_NOTHING = new Set(['zaff-air']);

/** What the needs of a leg are read from: a spec's own plan, and its file's text where it has one. */
export interface LegSources {
    plan(spec: LegSpec): PlanDef;
    source?(spec: LegSpec): string | undefined;
}

type Name = ItemSpec;
interface Facts {
    quests: Set<string>;
    skills: Set<string>;
    items: Name[];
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

const matches = (a: Name, b: Name): boolean => {
    if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
    if (typeof b === 'string') return typeof a === 'string' || matches(b, a);
    if (typeof a === 'string') return pattern(b).test(a);
    // two patterns: no telling what both take in
    return true;
};

/** Everything a leg is there for, or null when it cannot be said (no level, quest or item in its `until`). */
function given(leg: Leg): Facts | null {
    const facts = named([leg.until]);
    if (!facts.quests.size && !facts.skills.size && !facts.items.length && !ALSO_GIVES[leg.name]) return null;
    for (const q of facts.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return null;
        for (const g of known.gives) {
            if (COMBAT.includes(g) || SKILLS.has(g)) facts.skills.add(g);
            else facts.items.push(g);
        }
    }
    if (TRAINS_NOTHING.has(leg.name)) facts.skills.clear();
    else for (const s of named([leg.until]).skills) facts.items.push(...(LEAVES[s] ?? []));
    for (const s of ALSO_GIVES[leg.name]?.skills ?? []) facts.skills.add(s);
    facts.items.push(...(ALSO_GIVES[leg.name]?.items ?? []));
    return facts;
}
/** The skills QUEST_FACTS names that are not COMBAT. */
const SKILLS = new Set(['Herblore', 'Smithing', 'Crafting', 'Mining', 'Woodcutting', 'Agility', 'Firemaking']);

/**
 * The shared stocks a leg draws on: the fish (EATERS), coins when it shops, law and nature runes when its plans or text
 * name them. Of two
 * legs on one stock the later never goes first: what it spends may be what the blocked one is counted on to have. One that was to earn coins counts as on that stock.
 */
function draws(leg: Leg, from: LegSources): Set<string> {
    const out = new Set<string>(EATERS.has(leg.name) ? ['fish'] : []);
    for (const spec of [leg, ...(leg.prep ?? [])] as LegSpec[]) {
        const def = from.plan(spec);
        if (spec.task?.name === 'shop' || def.phases.some(p => p.task.name === 'shop')) out.add('Coins');
        const text = (from.source?.(spec) ?? '').replace(/\/\/.*$/gm, '');
        const listed = [...(def.kit ?? []), ...(def.needs ?? []), ...(def.bankNeeds ?? [])].map(n => n.item);
        const read = named([spec.until, ...Object.values((spec as Leg).requires ?? {})]).items;
        for (const rune of ['Law rune', 'Nature rune'])
            if (mentions(text, rune) || [...listed, ...read].some(i => matches(i, rune))) out.add(rune);
    }
    return out;
}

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

/** What a leg needs, as far as its predicates, plans, text and quests say; a string when that cannot be said. */
function asked(leg: Leg, from: LegSources): { needs: Facts; fights: boolean; text: string } | string {
    const own = named([leg.until]);
    const specs: LegSpec[] = [leg, ...(leg.prep ?? [])];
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
    if (fights) for (const s of COMBAT) needs.skills.add(s);
    // its teleports are seldom said
    else if (!peaceful(own)) needs.skills.add('Magic');
    for (const q of own.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return `what quest ${q} asks for is not known`;
        for (const a of known.asks) (a in QUEST_FACTS ? needs.quests : needs.skills).add(a);
    }
    // the route's own predicates too: predicateCalls passes over what stands behind an `||` or `&&`
    const said = [...specs.map(s => s.until), ...Object.values(leg.requires ?? {})].map(String);
    const text = [...specs.map(s => (from.source?.(s) ?? '').replace(/\/\/.*$/gm, '')), ...said].join('\n');
    return { needs, fights, text };
}

/** The catalog tasks that fight, or go where something does. */
const FIGHTS = new Set(['combat', 'ghasts', 'bone-route', 'goutweed', 'slayer-master']);

/**
 * Whether the leg may be a fight: a quest with one or after one, or a plan that runs or flees one, unless what it trains
 * is peaceful.
 */
function risky(leg: Leg, from: LegSources): boolean {
    const own = named([leg.until]);
    if (peaceful(own)) return false;
    if (own.skills.has('Slayer')) return true;
    if (own.quests.size > 0)
        return [...own.quests].some(
            q => QUEST_FACTS[q]?.asks.some(a => COMBAT.includes(a) || a in QUEST_FACTS) ?? true,
        );
    return [leg, ...(leg.prep ?? [])].some(spec =>
        from.plan(spec as LegSpec).phases.some(({ task, params }) => {
            const p = (typeof params === 'object' ? params : {}) as { flee?: unknown; wilderness?: unknown };
            return FIGHTS.has(task.name) || !!p.flee || !!p.wilderness;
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
    const before: { phases: PlanDef['phases']; until: string }[] = [];
    for (const spec of [...(leg.prep ?? []), leg] as LegSpec[]) {
        const def = from.plan(spec);
        const kit = (def.kit ?? []).filter(n => (n.count ?? 1) > 1 || !KIT_SHOPS.some(b => matches(n.item, b.item)));
        const needs = def.needsUnless?.(v) ? [] : [...(def.needs ?? []), ...(def.bankNeeds ?? [])];
        for (const n of [...kit, ...needs]) {
            if (n.optional || has(n.item)) continue;
            const item = names.find(i => pattern(n.item).test(i));
            if (
                item &&
                !before.some(b => saysItem(b.until, item) || b.phases.some(p => produces(p, item.toLowerCase())))
            )
                return `without ${item}`;
        }
        before.push({ phases: def.phases, until: String(spec.until) });
    }
    return null;
}

/** What the account has now, for waitsFor: `coins` when it holds what the leg pays (lib/route.ts hasItsCoins). */
export interface Holdings {
    view: PlanView;
    coins: boolean;
}

/** More than any leg counts to. */
const PLENTY = 1e9;

/**
 * Whether `blocked` has no more of `item` to give, by its own `until`: with plenty of everything else that until is met
 * on what is owned of the item, and not on none of it.
 */
function delivered(blocked: Leg, item: string, v: PlanView): boolean {
    const met = (none: boolean) => {
        const count = (real: (spec: Name) => number) => (spec: Name) =>
            matches(spec, item) ? (none ? 0 : real(spec)) : PLENTY;
        const rich: PlanView = {
            ...v,
            inv: count(s => v.inv(s)),
            held: count(s => v.held(s)),
            worn: count(s => v.worn(s)),
            bank: count(s => v.bank(s) ?? 0),
            level: () => 99,
            questDone: () => true,
        };
        return !!blocked.until(rich);
    };
    try {
        return met(false) && !met(true);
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

/** The XP of the skills a leg's `until` names, and how its quests stand in the quest tab: two moments are compared by it. */
export function gains(leg: Leg, v: PlanView): string {
    const own = named([leg.until]);
    // any fight gives it, also one on the way that gets back what a death took
    if (own.skills.size > 1) own.skills.delete('Hitpoints');
    const xp = (skill: string) => v.state.skills.find(s => s.name.toLowerCase() === skill.toLowerCase())?.experience;
    return [
        ...[...own.skills].sort().map(s => `${s} ${xp(s)}`),
        ...[...own.quests].sort().map(q => `${q} ${v.quest(q)}`),
    ].join(', ');
}

/**
 * Why `leg` has to wait for `blocked`, a leg before it that is not done: the first thing `blocked` gives that `leg` needs
 * or may need, or a stock both draw on. Null when there is neither and it can be played now. With `now` an item is
 * waited for only while the leg lacks it (lacksNoneOf), and coins only while they are short, or while the amount of
 * neither can be told: of a leg that earns the other must state its own (`Leg.coins`), of one that only pays `blocked` must.
 */
export function waitsFor(leg: Leg, blocked: Leg, from: LegSources, now?: Holdings): string | null {
    const gives = given(blocked);
    if (!gives) return `what ${blocked.name} gives is not known`;
    const a = asked(leg, from);
    if (typeof a === 'string') return a;
    const { needs, fights, text } = a;

    for (const q of gives.quests) if (needs.quests.has(q) || mentions(text, q)) return `quest ${q}`;
    for (const s of gives.skills) if (needs.skills.has(s) || mentions(text, s)) return `${s} levels`;
    const earns = gives.items.includes('Coins');
    const paid = !!now?.coins && (earns ? leg : blocked).coins !== undefined;
    for (const i of gives.items) {
        if (i === 'Coins' ? paid : now && lacksNoneOf(i, leg, blocked, from, now.view)) continue;
        // what a leg eats in its fights is seldom said
        if (fights && FOODS.some(f => matches(i, f))) return 'food';
        if (needs.items.some(n => matches(n, i)) || saysItem(text, i)) return `item ${i}`;
    }
    const theirs = draws(blocked, from);
    // coins it was to earn are not there to spend either
    if (earns) theirs.add('Coins');
    if (paid) theirs.delete('Coins');
    for (const stock of draws(leg, from)) if (theirs.has(stock)) return `${stock} to spend`;
    return null;
}
