// Plan coverage warnings: a plan that leaves part of its job to nothing. Read by plan-warnings.ts (`planWarnings`).
//   coverage-level-gap     a plan that stops on a level in a skill has levels below it that no phase can work (ranged-dragons had
//                          no phase for Ranged 45-49: the Shortbow tier was missing). Decided by evaluating the real `when`s over
//                          synthetic states, the same ones the plan-equiv oracle builds from the plan source's literals, with the
//                          skill's level set to each level a threshold in the source can flip at.
//   coverage-slayer-kind   a Slayer plan whose master can assign a kind it has no spot for and no reroll for (Monkeys, Bronze Dragons).
//   coverage-minutes-stop  a budget written as a `minutes:` stop in the plan's text: `ticks:` is the rule.
// All warn (a heuristic: a state the search never reached reads as a gap).
import type { BotWorldState } from '../../sdk/types';
import { SKILLS } from '../../wiki/world/model/server';
import { summariesOf } from './plan-equiv';
import { generateCases, poolOf, type Case, type CorpusState } from './plan-equiv-cases';
import { planLiterals, predicateLiterals, seededRng } from './plan-literals';
import { type PlanDef, staticParams } from './plan';
import { planView } from './plan/view';
import { slayerSpecOf, unhandledKinds } from './slayer/coverage';

/** Skill names as the game state spells them (Runecrafting is the SDK's name for the engine's runecraft). */
const SKILL_NAMES = [...SKILLS.map(s => s[0]!.toUpperCase() + s.slice(1)), 'Runecrafting'];
const MAX_LEVEL = 99;
/** The cases drawn from the whole plan's literals, on top of the ones from each predicate's own. */
const RANDOM_CASES = 150;

export function baseState(skillLevel: number): BotWorldState {
    return {
        tick: 0,
        inGame: true,
        player: {
            name: 'lint',
            combatLevel: 3,
            hp: 10,
            maxHp: 10,
            x: (52 << 7) + 64,
            z: (52 << 7) + 64,
            worldX: 3222,
            worldZ: 3218,
            level: 0,
            runEnergy: 100,
            runWeight: 0,
            animId: -1,
            spotanimId: -1,
            combat: { inCombat: false, targetIndex: -1, targetType: 'none', lastDamageTick: -1 },
            isDead: false,
            lifeId: 0,
            respawnCount: 0,
            lastDeathTick: null,
        },
        skills: SKILL_NAMES.map(name => ({ name, level: skillLevel, baseLevel: skillLevel, experience: 0 })),
        inventory: [],
        equipment: [],
        nearbyNpcs: [],
        nearbyPlayers: [],
        nearbyLocs: [],
        groundItems: [],
        gameMessages: [],
        recentDialogs: [],
        dialog: { isOpen: false, options: [], isWaiting: false },
        interface: { isOpen: false, interfaceId: -1, options: [] },
        shop: { isOpen: false, title: '', shopItems: [], playerItems: [] },
        bank: { isOpen: false, items: [], noteMode: false },
        modalOpen: false,
        modalInterface: -1,
        combatEvents: [],
        prayers: { activePrayers: [], prayerPoints: 1, prayerLevel: 1 },
    } as BotWorldState;
}

const withLevel = (s: BotWorldState, skill: string, level: number): BotWorldState => ({
    ...s,
    skills: s.skills.map(k => (k.name === skill ? { ...k, level, baseLevel: level } : k)),
});

/**
 * `read` with its answers kept: a case's state never changes, and the `when`s of a plan ask it for the same few items and
 * levels thousands of times (a minute for goutweed-potions).
 */
function once<K extends string | RegExp, V>(read: (key: K) => V): (key: K) => V {
    // Apart, and a pattern by its source: turning a RegExp into text cost more than the reads it saved.
    const strings = new Map<string, V>();
    const patterns = new Map<string, V>();
    return key => {
        const isString = typeof key === 'string';
        const seen = isString ? strings : patterns;
        const id = isString ? key : `${key.flags}/${key.source}`;
        const known = seen.get(id);
        if (known !== undefined || seen.has(id)) return known!;
        const value = read(key);
        seen.set(id, value);
        return value;
    };
}

/** The plan's view of a case's state (the same as plan-equiv builds). */
function viewOf(def: PlanDef, c: Case, state: BotWorldState, summaries = summariesOf(def, c)) {
    const journal = { text: (id: string) => c.journal.get(id)?.text, age: (id: string) => c.journal.get(id)?.age };
    const v = planView(state, {
        def,
        summaries,
        last: c.last,
        bank: c.bank,
        journal,
        slayer: c.slayer,
    });
    return { ...v, level: once(v.level) };
}

const holds = (f: () => unknown): boolean => {
    try {
        return !!f();
    } catch {
        return false;
    }
};

/**
 * The skills the plan's `until` stops on, each with the first level that ends it (the others at 99, and the plan not stopped at
 * level 1): `Ranged 99`.
 */
export function levelGoals(def: PlanDef): { skill: string; level: number }[] {
    const until = def.until;
    if (!until) return [];
    const base = baseCase(def);
    const out: { skill: string; level: number }[] = [];
    for (const skill of SKILL_NAMES) {
        const at = (level: number) =>
            holds(() => until(viewOf(def, base, withLevel(baseState(MAX_LEVEL), skill, level))));
        if (at(1) || !at(MAX_LEVEL)) continue;
        let level = 1;
        while (!at(level)) level++;
        out.push({ skill, level });
    }
    return out;
}

function baseCase(def: PlanDef): Case {
    return {
        state: baseState(1),
        last: null,
        runs: () => 0,
        timesDone: () => 0,
        bank: null,
        journal: new Map(),
        slayer: undefined,
        label: `lint ${def.name}`,
    };
}

/** `Ranged 45-49` for the runs of consecutive levels in `levels` (ascending). */
function ranges(skill: string, levels: number[]): string {
    const out: string[] = [];
    for (let i = 0; i < levels.length;) {
        let j = i;
        while (levels[j + 1] === levels[j]! + 1) j++;
        out.push(i === j ? `${levels[i]}` : `${levels[i]}-${levels[j]}`);
        i = j + 1;
    }
    return `${skill} ${out.join(', ')}`;
}

const SEED = 1;

/**
 * The levels below the goal, from the lowest at which a phase applies, at which no phase that works the skill can apply. A
 * phase counts when its `when` reads the level (it applies at some levels and not others, over the same state) or its params
 * name the skill (`skill: 'Ranged'`); a `bank` restock that applies at every level does not make a level worked.
 */
export function levelGaps(def: PlanDef, source: string, skill: string, goal: number): number[] {
    const rng = seededRng(SEED);
    const lits = planLiterals(source);
    const named = (p: PlanDef['phases'][number]) =>
        JSON.stringify(staticParams(p)).toLowerCase().includes(`"${skill.toLowerCase()}"`);
    // the levels a threshold in the source can flip a `when` at: the value of a `when` is the same between two of these
    const marks = new Set<number>([1, goal - 1]);
    for (const n of lits.numbers)
        if (Number.isInteger(n) && n >= 1 && n <= goal - 1)
            for (const m of [n - 1, n, n + 1]) if (m >= 1 && m <= goal - 1) marks.add(m);
    const at = [...marks].sort((a, b) => a - b);

    const hits = def.phases.map(() => new Set<number>());
    const sensitive = def.phases.map(() => false);
    /**
     * Whether what was asked since it was last cleared read the skill's level. A `when` that did not says the same at every level,
     * which is most of a plan's: over a state it is asked once then, not once a level.
     */
    let asked = false;
    const watched = (state: BotWorldState): BotWorldState => ({
        ...state,
        skills: state.skills.map(k => {
            if (k.name !== skill) return k;
            const { level, baseLevel } = k;
            return {
                ...k,
                get level() {
                    asked = true;
                    return level;
                },
                get baseLevel() {
                    asked = true;
                    return baseLevel;
                },
            };
        }),
    });
    const check = (c: Case): boolean => {
        let fresh = false;
        const outcomes = def.phases.map(() => [] as boolean[]);
        // the runs, the bank and the pack are the same at every level
        const summaries = summariesOf(def, c);
        const { bank, inv } = viewOf(def, c, c.state, summaries);
        const kept = { bank: once(bank), inv: once(inv) };
        /** The phases that may answer otherwise at another level: all, until asked. */
        let open = def.phases.map((_, k) => k);
        at.forEach((level, i) => {
            if (open.length) {
                const v = { ...viewOf(def, c, watched(withLevel(c.state, skill, level)), summaries), ...kept };
                const { level: read } = v;
                // its answers are kept a view long, so the asking is watched too
                v.level = name => {
                    asked ||= name.toLowerCase() === skill.toLowerCase();
                    return read(name);
                };
                open = open.filter(k => {
                    const { when } = def.phases[k]!;
                    asked = false;
                    outcomes[k]!.push(when ? holds(() => when(v)) : true);
                    return i > 0 || asked;
                });
            }
            outcomes.forEach((o, k) => {
                if (o[Math.min(i, o.length - 1)] && !hits[k]!.has(i)) {
                    hits[k]!.add(i);
                    fresh = true;
                }
            });
        });
        outcomes.forEach((o, k) => {
            if (o.some(x => x !== o[0])) sensitive[k] = true;
        });
        return fresh;
    };
    const corpus: CorpusState[] = [1, MAX_LEVEL].map(l => ({ state: baseState(l), label: `all skills ${l}` }));
    generateCases(
        def.phases.map(p => p.name),
        corpus,
        poolOf([lits], rng, false),
        predicateLiterals(source).map(l => poolOf([l], rng, true)),
        rng,
        RANDOM_CASES,
        check,
    );

    const covered = new Set<number>();
    def.phases.forEach((p, k) => {
        if (sensitive[k] || named(p)) for (const i of hits[k]!) covered.add(i);
    });
    if (covered.size === 0) return [];
    const first = Math.min(...covered);
    const out: number[] = [];
    for (let level = at[first]!; level <= goal - 1; level++) {
        // the value of a level is the value at the last mark at or below it
        let i = at.length - 1;
        while (at[i]! > level) i--;
        if (!covered.has(i)) out.push(level);
    }
    return out;
}

/** The answers by plan and text: a route has a plan in several legs, and each part's legs again in the whole route. */
const gapWarnings = new WeakMap<PlanDef, Map<string, string[]>>();

/** `coverage-level-gap` warnings for the plan's level goals. */
function levelGapWarnings(def: PlanDef, source: string): string[] {
    const known = gapWarnings.get(def) ?? new Map<string, string[]>();
    gapWarnings.set(def, known);
    const warnings = known.get(source) ?? findLevelGaps(def, source);
    known.set(source, warnings);
    return warnings;
}

function findLevelGaps(def: PlanDef, source: string): string[] {
    return levelGoals(def).flatMap(({ skill, level }) => {
        const gaps = levelGaps(def, source, skill, level);
        return gaps.length
            ? [
                  `coverage-level-gap: the plan stops at ${skill} ${level} but no phase works ${ranges(skill, gaps)} (no \`when\` that reads the level or names the skill applies there, over the states its source suggests): add a phase for them or raise the floor of the first`,
              ]
            : [];
    });
}

function slayerKindWarnings(def: PlanDef): string[] {
    const spec = slayerSpecOf(def.phases);
    if (!spec) return [];
    const kinds = unhandledKinds(spec);
    return kinds.length
        ? [
              `coverage-slayer-kind: ${spec.master} assigns ${kinds.join(', ')} and the plan has no spot for ${kinds.length > 1 ? 'them' : 'it'}${spec.reroll ? ' and Turael will not take it back' : ' and does not reroll'}: add a spot or skip it`,
          ]
        : [];
}

const MINUTES_STOP = /\bminutes:\s*\d+/g;

function minutesStopWarnings(def: PlanDef, source: string | undefined): string[] {
    const found = [...new Set(`${def.description ?? ''}\n${source ?? ''}`.match(MINUTES_STOP) ?? [])];
    return found.length
        ? [
              `coverage-minutes-stop: the plan's text writes a budget as \`${found.join('`, `')}\`: budget a run in ticks (\`--until ticks:N\`), not minutes`,
          ]
        : [];
}

/**
 * The coverage warnings of a plan. `source` is the plan file's text: the level-gap check draws its states from its literals
 * (and so is skipped without it) and the minutes check reads it for comments and descriptions.
 */
export function coverageWarnings(def: PlanDef, source?: string): string[] {
    const checks: [string, () => string[]][] = [
        ['slayer kinds', () => slayerKindWarnings(def)],
        ['minutes stop', () => minutesStopWarnings(def, source)],
        ['level gaps', () => (source === undefined ? [] : levelGapWarnings(def, source))],
    ];
    // the lint is advice, never a reason to fail a plan start: a check that throws (missing server content) warns instead
    return checks.flatMap(([name, check]) => {
        try {
            return check();
        } catch (e) {
            return [`coverage-lint-failed: the ${name} check threw: ${e instanceof Error ? e.message : String(e)}`];
        }
    });
}
