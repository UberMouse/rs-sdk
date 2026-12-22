// Which later legs a blocked one holds up (`run-task.ts --go-on`): the route plays on past a leg that failed only with
// legs that need nothing it gives. What a leg gives is read off its `until` (levels, quests, items) and a quest's rewards
// off QUEST_FACTS; what a leg needs off its predicates, its plans' gates, items and text, and QUEST_FACTS. Many plans do
// not say what they rely on, so anything not known here counts as needed: the route then waits, as it does without the
// flag.
import { FOODS } from './food';
import type { PlanDef, PlanNeed, Predicate } from './plan';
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
    death: { asks: ['Fishing', 'Cooking', 'Smithing', ...COMBAT], gives: ['Attack', 'Climbing boots'] },
    troll: { asks: ['death', 'Agility', ...COMBAT], gives: ['Law talisman'] },
    eadgar: { asks: ['troll', 'Herblore', 'Firemaking', ...COMBAT], gives: ['Goutweed'] },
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

/** What the needs of a leg are read from: a spec's own plan, and its file's text where it has one. */
export interface LegSources {
    plan(spec: LegSpec): PlanDef;
    source?(spec: LegSpec): string | undefined;
}

type Name = string | RegExp;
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
    if (typeof a === 'string') return new RegExp(b.source, b.flags.replace('g', '')).test(a);
    // two patterns: no telling what both take in
    return true;
};

/** Everything a leg is there for, or null when it cannot be said (no level, quest or item in its `until`). */
function given(leg: Leg): Facts | null {
    const facts = named([leg.until]);
    if (!facts.quests.size && !facts.skills.size && !facts.items.length) return null;
    for (const q of facts.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return null;
        for (const g of known.gives) {
            if (COMBAT.includes(g) || SKILLS.has(g)) facts.skills.add(g);
            else facts.items.push(g);
        }
    }
    for (const s of named([leg.until]).skills) facts.items.push(...(LEAVES[s] ?? []));
    return facts;
}
/** The skills QUEST_FACTS names that are not COMBAT. */
const SKILLS = new Set(['Herblore', 'Smithing', 'Crafting', 'Mining', 'Woodcutting', 'Agility', 'Firemaking']);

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

/**
 * Why `leg` has to wait for `blocked`, a leg before it that is not done: the first thing `blocked` gives that `leg` needs
 * or may need. Null when it needs none of it and can be played now.
 */
export function waitsFor(leg: Leg, blocked: Leg, from: LegSources): string | null {
    const gives = given(blocked);
    if (!gives) return `what ${blocked.name} gives is not known`;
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
    const fights = !peaceful(own);
    if (fights) for (const s of COMBAT) needs.skills.add(s);
    for (const q of own.quests) {
        const known = QUEST_FACTS[q];
        if (!known) return `what quest ${q} asks for is not known`;
        for (const a of known.asks) (a in QUEST_FACTS ? needs.quests : needs.skills).add(a);
    }
    const text = specs.map(s => (from.source?.(s) ?? '').replace(/\/\/.*$/gm, '')).join('\n');

    for (const q of gives.quests) if (needs.quests.has(q) || mentions(text, q)) return `quest ${q}`;
    for (const s of gives.skills) if (needs.skills.has(s) || mentions(text, s)) return `${s} levels`;
    for (const i of gives.items) {
        // what a leg eats in its fights is seldom said
        if (fights && FOODS.some(f => matches(i, f))) return 'food';
        if (needs.items.some(n => matches(n, i)) || saysItem(text, i)) return `item ${i}`;
    }
    return null;
}
