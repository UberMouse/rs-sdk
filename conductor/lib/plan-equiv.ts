// The plan equivalence oracle: whether two versions of a plan (a refactor's base and head) are the same plan, for
// `tools/plan-equiv.ts`. Two checks. Structure: the parsed params, phase order and every phase's and the plan's
// option fields. Behaviour: every predicate (`when`, `until`, `requires`, `progress`, `needsUnless`) and every
// function `onFail` of both versions evaluated over one corpus of views, compared case by case, a throw included.
//
// `compareDecisions` (--decisions) asks instead what the runner would do next on each case, so a rewrite may word its
// conditions differently; it also searches from the kept cases for ones that choose a phase no case chose yet.
//
// The corpus is seeded, so a run is repeatable: real states sampled from the plan's recordings, each under varied
// context (`last` over every phase and status, phase run counts, quest tab, dialog), and synthetic states built from
// the literals of both sources (item names in the pack or worn, the player on and around each coordinate pair).
// Each `when`/`until` also gets cases drawn from its own literals alone, kept when they give an outcome no case gave
// before, with one-step neighbours (a tile, a floor, an item) for its boundaries. Equal outcomes over the corpus are
// evidence, not proof: a predicate whose true region no case reaches (a deep conjunction of place, items, dialog and
// quest stage) can still differ there.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import ts from 'typescript';
import type { BotWorldState, GameMessage, InventoryItem } from '../../sdk/types';
import { type Rec, readRecording, StateDecoder } from '../core/drivers/recording';
import { type Phase, type PlanDef, type PlanView, planParams } from './plan';
import { DEFAULT_MAX_FAILS } from './plan/rails';
import { planView } from './plan/view';
import { QUESTS } from './quests';
import { slayerKey, type SlayerTask } from './slayer';
import type { TaskResult, TaskStatus } from './task';
import { canonical, INVENTORY_SLOTS } from './util';

/** A corpus state and where it came from, for a difference's example. */
export interface CorpusState {
    state: BotWorldState;
    label: string;
}

export interface EquivOptions {
    /** Real states to build cases on (the plan's recordings, a shared pool); at least one. */
    states: CorpusState[];
    /** Both versions' source text: their literals seed the synthetic states. */
    sources: string[];
    seed?: number;
    /** Plan-wide random cases on top of one per `last` value; default DEFAULT_RANDOM_CASES. */
    randomCases?: number;
    /** Cases the search of `compareDecisions` tries; default DEFAULT_SEARCH_CASES. */
    searchCases?: number;
}

export interface EquivReport {
    differences: string[];
    cases: number;
    /** Decisions only: base phases no case had the runner choose, whose reordering or rewording is therefore unproven. */
    unchosen?: string[];
}

export const DEFAULT_RANDOM_CASES = 600;
export const DEFAULT_SEARCH_CASES = 40_000;
export const DEFAULT_SEED = 1;

/** mulberry32: a small seeded generator, so a corpus is the same on every run. */
export function seededRng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const hash = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
};

type Rng = () => number;
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const chance = (rng: Rng, p: number) => rng() < p;

// ---- literals ----

export interface PlanLiterals {
    strings: string[];
    regexes: RegExp[];
    /** Numeric literals in source order, a leading minus applied. */
    numbers: number[];
}

const parse = (source: string) => ts.createSourceFile('plan.ts', source, ts.ScriptTarget.Latest, true);

/**
 * The literals under `roots`, in source order. With `decls`, an identifier naming a top-level declaration adds that
 * declaration's literals where it is read (each declaration once), so `has(v, PEBBLE)` brings in PEBBLE's text.
 */
function literalsOf(sf: ts.SourceFile, roots: ts.Node[], decls?: Map<string, ts.Node>): PlanLiterals {
    const strings = new Set<string>();
    const regexes: RegExp[] = [];
    const numbers: number[] = [];
    const seen = new Set<string>();
    const visit = (n: ts.Node): void => {
        if (ts.isImportDeclaration(n)) return;
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) strings.add(n.text);
        else if (n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
            const text = n.getText(sf);
            const at = text.lastIndexOf('/');
            try {
                regexes.push(new RegExp(text.slice(1, at), text.slice(at + 1).replace(/[gy]/g, '')));
            } catch {
                // A flag this runtime lacks: the plan cannot load either.
            }
        } else if (ts.isNumericLiteral(n)) {
            const neg = ts.isPrefixUnaryExpression(n.parent) && n.parent.operator === ts.SyntaxKind.MinusToken ? -1 : 1;
            numbers.push(neg * Number(n.text));
        } else if (decls && ts.isIdentifier(n) && decls.has(n.text) && !seen.has(n.text)) {
            seen.add(n.text);
            visit(decls.get(n.text)!);
        }
        ts.forEachChild(n, visit);
    };
    for (const r of roots) visit(r);
    return { strings: [...strings].filter(s => s.length > 0), regexes, numbers };
}

/** The string, regex and numeric literals of a plan source, imports left out. */
export function planLiterals(source: string): PlanLiterals {
    const sf = parse(source);
    return literalsOf(sf, [sf]);
}

/**
 * One literal set per `when` and `until` in the source, with the top-level constants and helpers it reads; for one
 * inside a top-level helper (a phase builder), one per call of that helper, with the call's arguments. Cases drawn
 * from one such set put that predicate's own items, places and phases together, which a deep conjunction needs.
 */
export function predicateLiterals(source: string): PlanLiterals[] {
    const sf = parse(source);
    const decls = new Map<string, ts.Node>();
    for (const st of sf.statements) {
        if (ts.isVariableStatement(st))
            for (const d of st.declarationList.declarations)
                if (ts.isIdentifier(d.name) && d.initializer) decls.set(d.name.text, d.initializer);
        if (ts.isFunctionDeclaration(st) && st.name) decls.set(st.name.text, st);
    }
    const helperOf = (n: ts.Node): string | undefined => {
        for (let up: ts.Node | undefined = n; up; up = up.parent)
            if (up.parent === sf) {
                if (ts.isFunctionDeclaration(up)) return up.name?.text;
                if (ts.isVariableStatement(up)) {
                    const d = up.declarationList.declarations[0];
                    const init = d?.initializer;
                    if (
                        d &&
                        ts.isIdentifier(d.name) &&
                        init &&
                        (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
                    )
                        return d.name.text;
                }
                return undefined;
            }
        return undefined;
    };
    const calls = new Map<string, ts.CallExpression[]>();
    const preds: ts.Node[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression))
            calls.set(n.expression.text, [...(calls.get(n.expression.text) ?? []), n]);
        if (
            ts.isPropertyAssignment(n) &&
            ts.isIdentifier(n.name) &&
            (n.name.text === 'when' || n.name.text === 'until')
        )
            preds.push(n.initializer);
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return preds.flatMap(pred => {
        const helper = helperOf(pred);
        const sites = helper ? (calls.get(helper) ?? []) : [];
        return sites.length
            ? sites.map(c => literalsOf(sf, [pred, ...c.arguments], decls))
            : [literalsOf(sf, [pred], decls)];
    });
}

/**
 * A string `re` matches, built by walking its source (an alternative, an optional part and a class member picked by
 * `rng`); null when the walk's string does not match (lookarounds, backreferences).
 */
export function regexSample(re: RegExp, rng: Rng): string | null {
    const src = re.source;
    let i = 0;
    const alternation = (): string => {
        const alts = [sequence()];
        while (src[i] === '|') {
            i++;
            alts.push(sequence());
        }
        return pick(rng, alts);
    };
    const sequence = (): string => {
        let out = '';
        while (i < src.length && src[i] !== '|' && src[i] !== ')') {
            const a = atom();
            out += quantified(a);
        }
        return out;
    };
    const classChar = (body: string): string => {
        for (const c of ['a', 'e', 'x', ' ', '1', 'A', '-', "'", '.'])
            if (new RegExp(`[${body}]`, re.flags.replace(/[gy]/g, '')).test(c)) return c;
        return 'a';
    };
    const atom = (): string => {
        const c = src[i++]!;
        if (c === '^' || c === '$') return '';
        if (c === '.') return 'x';
        if (c === '(') {
            let look = false;
            if (src[i] === '?') {
                look = src[i + 1] === '=' || src[i + 1] === '!' || src[i + 1] === '<';
                if (src[i + 1] === '<' && src[i + 2] !== '=' && src[i + 2] !== '!') {
                    look = false;
                    i = src.indexOf('>', i) + 1;
                } else i += look && src[i + 1] === '<' ? 3 : 2;
            }
            const inner = alternation();
            i++; // ')'
            return look ? '' : inner;
        }
        if (c === '[') {
            const start = i;
            while (i < src.length && src[i] !== ']') i += src[i] === '\\' ? 2 : 1;
            const body = src.slice(start, i);
            i++;
            return classChar(body);
        }
        if (c === '\\') {
            const e = src[i++]!;
            const esc: Record<string, string> = { d: '1', D: 'a', w: 'a', W: ' ', s: ' ', S: 'a', b: '', B: '' };
            if (e in esc) return esc[e]!;
            if (e === 'n') return '\n';
            if (e === 't') return '\t';
            return e;
        }
        return c;
    };
    const quantified = (a: string): string => {
        const q = src[i];
        let out = a;
        if (q === '?') out = chance(rng, 0.5) ? a : '';
        else if (q === '*') out = chance(rng, 0.5) ? a : '';
        else if (q === '+') out = a;
        else if (q === '{') {
            const end = src.indexOf('}', i);
            const n = Number.parseInt(src.slice(i + 1, end), 10);
            out = a.repeat(Number.isFinite(n) ? n : 1);
            i = end;
        } else return a;
        i++;
        if (src[i] === '?') i++;
        return out;
    };
    try {
        const out = alternation();
        return new RegExp(src, re.flags.replace(/[gy]/g, '')).test(out) ? out : null;
    } catch {
        return null;
    }
}

/** A place a plan names: `level` when a floor-sized number follows the pair (it may be a radius instead). */
export interface Point {
    x: number;
    z: number;
    r: number;
    level?: number;
}

const COORD = (n: number) => n >= 1000 && n <= 13000 && Number.isInteger(n);

/**
 * Points (`x`, `z`) and their tolerance from the source's numbers: each coordinate followed within three numbers by
 * another (an `{ x, z }` literal, a call's `x, z` arguments), a small number right after the pair as its radius, and
 * each box `x0, x1, z0, z1`'s corners and middle.
 */
export function planPoints(numbers: number[]): Point[] {
    const out = new Map<string, Point>();
    const add = (x: number, z: number, r: number, level?: number) =>
        out.set(`${x},${z},${r},${level}`, { x, z, r, ...(level !== undefined && { level }) });
    for (let i = 0; i < numbers.length; i++) {
        const a = numbers[i]!;
        if (!COORD(a)) continue;
        for (let j = i + 1; j <= i + 3 && j < numbers.length; j++) {
            const b = numbers[j]!;
            if (!COORD(b)) continue;
            const next = numbers[j + 1];
            const small = next !== undefined && Number.isInteger(next) && next >= 0 && next <= 40;
            add(a, b, small && next > 0 ? next : 1, small && next <= 3 ? next : undefined);
            break;
        }
        const box = numbers.slice(i, i + 4);
        if (box.length === 4 && box.every(COORD)) {
            const [x0, x1, z0, z1] = box as [number, number, number, number];
            add(Math.round((x0 + x1) / 2), Math.round((z0 + z1) / 2), 1);
            add(x0, z0, 1);
            add(x1, z1, 1);
        }
    }
    return [...out.values()];
}

// ---- cases ----

type Last = PlanView['last'];

export interface Case {
    state: BotWorldState;
    last: Last;
    runs: (phase: string) => number;
    /** Those of `runs` that ended done. */
    timesDone: (phase: string) => number;
    bank: ReadonlyMap<string, number> | null;
    journal: Map<string, { text: string; age: number }>;
    slayer: SlayerTask | null | undefined;
    label: string;
}

const STATUSES: TaskStatus[] = ['done', 'failed', 'stuck'];
const COLOUR = { none: 0xff0000, started: 0xffff00, done: 0x00ff00 } as const;
const QUEST_MODES = ['none', 'started', 'done', 'mixed', 'absent', 'keep'] as const;
/** A predicate's own cases: mostly mid-quest, where a quest plan's phases are. */
const TARGET_QUEST_MODES = ['started', 'started', 'started', 'done', 'none', 'mixed'] as const;

/** What a case's changes draw from: the literals of the whole plan, or of one predicate (`targeted`). */
export interface Pools {
    targeted: boolean;
    names: string[];
    texts: string[];
    quests: string[];
    /** Whole numbers 0-99: levels and small counts. */
    smallNumbers: number[];
    /** Whole positive numbers of any size: counts (`v.inv('Coins') >= 12400`). */
    counts: number[];
    points: Point[];
}

export function poolOf(lits: PlanLiterals[], rng: Rng, targeted: boolean): Pools {
    const strings = new Set<string>();
    const samples = new Set<string>();
    const numbers: number[] = [];
    const points = new Map<string, Point>();
    for (const lit of lits) {
        for (const s of lit.strings) strings.add(s);
        for (const re of lit.regexes)
            for (let k = 0; k < 2; k++) {
                const s = regexSample(re, rng);
                if (s) samples.add(s);
            }
        numbers.push(...lit.numbers);
        for (const pt of planPoints(lit.numbers)) points.set(`${pt.x},${pt.z},${pt.r},${pt.level}`, pt);
    }
    const all = [...strings, ...samples];
    const whole = [...new Set(numbers.filter(n => Number.isInteger(n) && n >= 0))];
    return {
        targeted,
        names: all.filter(s => s.length <= 40),
        texts: all,
        quests: [...strings].filter(s => QUESTS[s] !== undefined),
        smallNumbers: whole.filter(n => n <= 99),
        counts: whole.filter(n => n > 0),
        points: [...points.values()],
    };
}

const item = (slot: number, name: string, count: number): InventoryItem => ({
    slot,
    id: 10_000 + (hash(name) % 10_000),
    name,
    count,
    // a bow with no Wield option is an unstrung one, which `held` skips (lib/items.ts): a synthetic bow is a strung one
    optionsWithIndex: [{ text: 'Wield', opIndex: 2 }],
});

const countFor = (rng: Rng, p: Pools) =>
    chance(rng, 0.5) || !p.counts.length ? 1 : Math.max(1, pick(rng, p.counts) + pick(rng, [-1, 0, 1]));

/** Names for a list: from a targeted pool each with even odds (so its `has(a) && !has(b)` mixes come up), else up to `max` random ones. */
const someNames = (rng: Rng, p: Pools, max: number) =>
    p.targeted
        ? p.names.filter(() => chance(rng, 0.5))
        : Array.from({ length: Math.floor(rng() * max) }, () => pick(rng, p.names));

/** A copy of `s` with literal-driven changes; fields left alone are shared with `s` (predicates only read). */
function mutate(s: BotWorldState, rng: Rng, p: Pools, dialogOpen: boolean): { state: BotWorldState; notes: string[] } {
    const out: BotWorldState = { ...s };
    const notes: string[] = [];
    if (out.player && p.points.length && chance(rng, p.targeted ? 0.85 : 0.6)) {
        const pt = pick(rng, p.points);
        const off = () => pick(rng, [-pt.r - 1, -pt.r, -1, 0, 0, 1, pt.r, pt.r + 1]);
        const level = chance(rng, 0.5) ? (pt.level ?? 0) : pick(rng, [0, 1, 2, 3]);
        out.player = { ...out.player, worldX: pt.x + off(), worldZ: pt.z + off(), level };
        notes.push(`at ${out.player.worldX},${out.player.worldZ},${level}`);
    }
    if (out.player && chance(rng, 0.3)) {
        const maxHp = out.player.maxHp || 10;
        out.player = {
            ...out.player,
            hp: Math.floor(rng() * (maxHp + 1)),
            combat: { ...out.player.combat, inCombat: chance(rng, 0.5) },
        };
    }
    if (p.names.length && chance(rng, p.targeted ? 0.9 : 0.6)) {
        const keep = chance(rng, 0.5) ? out.inventory.slice(0, Math.floor(rng() * out.inventory.length)) : [];
        const inv = [...keep];
        for (const name of someNames(rng, p, 8))
            if (inv.length < INVENTORY_SLOTS) inv.push(item(inv.length, name, countFor(rng, p)));
        if (chance(rng, 0.15)) while (inv.length < INVENTORY_SLOTS) inv.push(item(inv.length, pick(rng, p.names), 1));
        out.inventory = inv;
        notes.push(`pack ${inv.map(i => i.name).join('/')}`);
    }
    if (p.names.length && chance(rng, 0.3)) {
        out.equipment = someNames(rng, p, 4).map((name, k) => item(k, name, 1));
        notes.push(`worn ${out.equipment.map(i => i.name).join('/')}`);
    }
    if (p.names.length && chance(rng, 0.4)) {
        const near = <T extends { name: string; distance: number }>(xs: T[], make: () => T): T[] => {
            const base = xs[0] ?? make();
            return [...xs, ...someNames(rng, p, 4).map(name => ({ ...base, name, distance: Math.floor(rng() * 16) }))];
        };
        const at = { x: out.player?.worldX ?? 0, z: out.player?.worldZ ?? 0 };
        out.nearbyNpcs = near(
            out.nearbyNpcs,
            () => ({ kind: 'npc', id: 1, index: 1, name: '', combatLevel: 2, ...at, distance: 0 }) as never,
        );
        out.nearbyLocs = near(
            out.nearbyLocs,
            () => ({ id: 1, name: '', ...at, level: 0, distance: 0, optionsWithIndex: [], options: [] }) as never,
        );
        out.groundItems = near(out.groundItems, () => ({ id: 1, name: '', count: 1, ...at, distance: 0 }) as never);
        notes.push(
            `near ${out.nearbyNpcs
                .slice(s.nearbyNpcs.length)
                .map(n => n.name)
                .join('/')}`,
        );
    }
    if (p.smallNumbers.length && chance(rng, 0.3)) {
        out.skills = out.skills.map(k =>
            chance(rng, 0.3) ? { ...k, baseLevel: Math.max(1, pick(rng, p.smallNumbers) + pick(rng, [-1, 0])) } : k,
        );
        notes.push('skills');
    }
    if (p.texts.length) {
        out.dialog = dialogOpen
            ? {
                  ...out.dialog,
                  isOpen: true,
                  text: pick(rng, p.texts),
                  options: [{ index: 1, text: pick(rng, p.texts) } as never],
              }
            : { ...out.dialog, isOpen: false, text: undefined, options: [] };
        const said = (text: string): string[] => {
            // Split across two lines half the time: a per-line match and a joined-page match then differ.
            const words = text.split(' ');
            const cut = Math.max(1, Math.floor(words.length / 2));
            return chance(rng, 0.5) ? [words.join(' ')] : [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
        };
        const pages = p.targeted
            ? p.texts.filter(() => chance(rng, 0.4)).map(said)
            : chance(rng, 0.5)
              ? [said(pick(rng, p.texts))]
              : [];
        if (pages.length) {
            out.recentDialogs = [
                ...out.recentDialogs,
                ...pages.map(text => ({ text, tick: out.tick - Math.floor(rng() * 30), interfaceId: 0 })),
            ];
            notes.push(`said ${pages.map(l => `"${l.join(' | ')}"`).join(', ')}`);
        }
        if (chance(rng, 0.4)) {
            const m: GameMessage = {
                type: pick(rng, [0, 0, 2]),
                text: pick(rng, p.texts),
                sender: '',
                tick: out.tick - Math.floor(rng() * 30),
                fromSelf: false,
            };
            out.gameMessages = [...out.gameMessages, m];
            notes.push(`message "${m.text}"`);
        }
    } else out.dialog = { ...out.dialog, isOpen: dialogOpen };
    if (dialogOpen) notes.push(`dialog "${out.dialog.text ?? ''}"`);
    return { state: out, notes };
}

function withQuests(s: BotWorldState, mode: (typeof QUEST_MODES)[number], ids: string[], rng: Rng): BotWorldState {
    if (mode === 'keep' || !ids.length) return s;
    if (mode === 'absent') return { ...s, questTab: undefined };
    const names = new Set(ids.map(id => QUESTS[id]!.name));
    const tab = (s.questTab ?? []).filter(e => !names.has(e.name));
    for (const id of ids) {
        const m = mode === 'mixed' ? pick(rng, ['none', 'started', 'done'] as const) : mode;
        tab.push({ name: QUESTS[id]!.name, colour: COLOUR[m] });
    }
    return { ...s, questTab: tab };
}

/** Candidates drawn from each predicate's own literals, and how many of them a predicate may keep. */
export const CANDIDATES_PER_PREDICATE = 24;
export const KEPT_PER_PREDICATE = 4;
/** One-step neighbours kept beside each kept candidate: a boundary (`<` for `<=`, a level check) shows there. */
export const NEIGHBOURS = 3;

const NEIGHBOUR_KINDS = ['x', 'z', 'level', 'drop', 'last', 'dialog', 'quest', 'runs'] as const;

/** `c` changed in one respect, for a predicate's boundary. */
function neighbour(c: Case, rng: Rng, quests: string[]): Case {
    const s = c.state;
    const p = s.player;
    const kind = pick(rng, NEIGHBOUR_KINDS);
    const out = { ...c, label: `${c.label}; then ${kind}` };
    const step = pick(rng, [-1, 1]);
    if (kind === 'x' && p) out.state = { ...s, player: { ...p, worldX: p.worldX + step } };
    else if (kind === 'z' && p) out.state = { ...s, player: { ...p, worldZ: p.worldZ + step } };
    else if (kind === 'level' && p)
        out.state = { ...s, player: { ...p, level: (p.level + 1 + Math.floor(rng() * 3)) % 4 } };
    else if (kind === 'drop' && s.inventory.length) {
        const at = Math.floor(rng() * s.inventory.length);
        out.state = { ...s, inventory: s.inventory.filter((_, i) => i !== at) };
    } else if (kind === 'last' && c.last)
        out.last = {
            ...c.last,
            status: pick(
                rng,
                STATUSES.filter(x => x !== c.last!.status),
            ),
        };
    else if (kind === 'dialog') out.state = { ...s, dialog: { ...s.dialog, isOpen: !s.dialog.isOpen } };
    else if (kind === 'quest') out.state = withQuests(s, pick(rng, ['none', 'started', 'done'] as const), quests, rng);
    else if (kind === 'runs') {
        out.runs = (phase: string) => (c.runs(phase) + 1) % 3;
        out.timesDone = (phase: string) => Math.min(c.timesDone(phase) + 1, out.runs(phase));
    }
    return out;
}

/**
 * Hands `check` the cases: one per `last` value (null, then every phase x done/failed/stuck), `randomCases` more drawn
 * from the whole plan's literals, then per predicate CANDIDATES_PER_PREDICATE drawn from its own literals, of which it
 * keeps the first KEPT_PER_PREDICATE that `check` says gave an outcome no case gave before, each with NEIGHBOURS
 * one-step neighbours. Run counts, the quest tab and the dialog cycle over cases. Returns the number checked.
 */
export function generateCases(
    phases: string[],
    states: CorpusState[],
    p: Pools,
    targets: Pools[],
    rng: Rng,
    randomCases: number,
    check: (c: Case) => boolean,
): number {
    const lasts: Last[] = [null];
    for (const phase of phases) for (const status of STATUSES) lasts.push({ phase, status, reason: '' });
    const reasons = p.texts.length ? p.texts : [''];
    let checked = 0;
    const make = (i: number, last: Last, pool: Pools, synthetic: boolean): Case => {
        const base = pick(rng, states);
        if (last) {
            last = { ...last, reason: pick(rng, pool.texts.length && chance(rng, 0.5) ? pool.texts : reasons) };
            if (chance(rng, 0.3)) last.code = pick(rng, pool.names.length ? pool.names : ['x']);
            if (chance(rng, 0.1)) last.endedBy = pick(rng, pool.names.length ? pool.names : ['x']);
        }
        const runsMode = i % 4;
        const runSeed = Math.floor(rng() * 2 ** 31);
        const runs = (phase: string) => (runsMode < 3 ? runsMode : hash(`${runSeed}:${phase}`) % 3);
        // where the runs are mixed some of them failed
        const timesDone = (phase: string) =>
            runsMode < 3 ? runsMode : hash(`${runSeed}:done:${phase}`) % (runs(phase) + 1);
        const m = synthetic ? mutate(base.state, rng, pool, i % 2 === 1) : { state: base.state, notes: [] };
        const questMode = pool.targeted ? pick(rng, TARGET_QUEST_MODES) : QUEST_MODES[i % QUEST_MODES.length]!;
        const state = withQuests(m.state, questMode, p.quests, rng);
        const bank =
            chance(rng, 0.5) || !pool.names.length
                ? null
                : new Map(someNames(rng, pool, 6).map(n => [n, countFor(rng, pool)] as const));
        const journal = new Map<string, { text: string; age: number }>();
        for (const id of p.quests)
            if (chance(rng, 0.5)) journal.set(id, { text: pick(rng, reasons), age: Math.floor(rng() * 4) });
        const slayerName = pool.names.length ? pick(rng, pool.names) : 'x';
        const slayer = pick(rng, [
            undefined,
            null,
            { name: slayerName, key: slayerKey(slayerName), count: 10, left: Math.floor(rng() * 10) },
        ]);
        const label = [
            synthetic ? `synthetic on ${base.label}` : base.label,
            `last ${last ? `${last.phase} ${last.status}${last.code ? ` code ${last.code}` : ''}` : 'null'}`,
            `runs ${runsMode < 3 ? runsMode : 'mixed'}`,
            `quests ${questMode}`,
            ...m.notes,
        ].join('; ');
        return { state, last, runs, timesDone, bank, journal, slayer, label };
    };
    const run = (c: Case) => {
        checked++;
        return check(c);
    };
    lasts.forEach((last, i) => run(make(i, last, p, chance(rng, 0.6))));
    for (let i = 0; i < randomCases; i++) run(make(i, pick(rng, lasts), p, chance(rng, 0.6)));
    for (const t of targets) {
        const own = lasts.filter(l => l && t.names.includes(l.phase));
        let kept = 0;
        for (let i = 0; i < CANDIDATES_PER_PREDICATE && kept < KEPT_PER_PREDICATE; i++) {
            const c = make(i, own.length && chance(rng, 0.6) ? pick(rng, own) : pick(rng, lasts), t, true);
            if (!run(c)) continue;
            kept++;
            for (let k = 0; k < NEIGHBOURS; k++) run(neighbour(c, rng, p.quests));
        }
    }
    return checked;
}

// ---- comparison ----

/** `v` with RegExps as their text, functions as 'function' and undefined object fields left out, for canonical(). */
function norm(v: unknown): unknown {
    if (v instanceof RegExp) return String(v);
    if (typeof v === 'function') return 'function';
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object')
        return Object.fromEntries(
            Object.entries(v)
                .filter(([, x]) => x !== undefined)
                .map(([k, x]) => [k, norm(x)]),
        );
    return v;
}

const canon = (v: unknown) => canonical(norm(v));

/** The fields compared by value, each as canonical text, keyed by what the difference report calls them. */
export function planStructure(def: PlanDef): Map<string, string> {
    const out = new Map<string, string>();
    const params = planParams(def);
    out.set('plan name', canon(def.name));
    for (const k of ['description', 'needs', 'bankNeeds', 'kit', 'method', 'defaults', 'settle'] as const)
        out.set(`plan ${k}`, canon(def[k]));
    out.set('plan requires keys', canon(Object.keys(def.requires ?? {})));
    out.set('plan alerts keys', canon(Object.keys(def.alerts ?? {})));
    out.set('plan deadEnds keys', canon(Object.keys(def.deadEnds ?? {})));
    for (const k of ['until', 'progress', 'needsUnless'] as const)
        out.set(`plan has ${k}`, canon(def[k] !== undefined));
    out.set('phase order', canon(def.phases.map(p => p.name)));
    def.phases.forEach((p, i) => {
        const { name, onFail, maxFails, settle, obtains, carry, when, until } = p;
        out.set(
            `phase ${i} (${name}) options`,
            canon({ name, onFail, maxFails, settle, obtains, carry, when: !!when, until: !!until }),
        );
        out.set(`phase ${i} (${name}) params`, canon(params.phases[i]));
    });
    return out;
}

const short = (s: string | undefined) => (s === undefined ? '(absent)' : s.length > 200 ? `${s.slice(0, 200)}...` : s);

const outcome = (f: () => unknown, asBool: boolean): string => {
    try {
        const r = f();
        return asBool ? String(!!r) : canon(r);
    } catch {
        return 'throws';
    }
};

/** Each predicate's outcome on one case, keyed by what it is. */
function evaluate(def: PlanDef, c: Case): Map<string, string> {
    const v = viewOfCase(def, c);
    const out = new Map<string, string>();
    for (const [k, pred] of Object.entries(def.requires ?? {}))
        out.set(
            `plan requires "${k}"`,
            outcome(() => pred(v), true),
        );
    for (const [k, pred] of Object.entries(def.alerts ?? {}))
        out.set(
            `plan alert "${k}"`,
            outcome(() => pred(v), true),
        );
    for (const [k, pred] of Object.entries(def.deadEnds ?? {}))
        out.set(
            `plan dead end "${k}"`,
            outcome(() => pred(v), true),
        );
    if (def.until)
        out.set(
            'plan until',
            outcome(() => def.until!(v), true),
        );
    if (def.progress)
        out.set(
            'plan progress',
            outcome(() => def.progress!(v), false),
        );
    if (def.needsUnless)
        out.set(
            'plan needsUnless',
            outcome(() => def.needsUnless!(v), true),
        );
    for (const p of def.phases) {
        if (p.when)
            out.set(
                `phase "${p.name}" when`,
                outcome(() => p.when!(v), true),
            );
        if (p.until)
            out.set(
                `phase "${p.name}" until`,
                outcome(() => p.until!(v), true),
            );
    }
    return out;
}

/** Failed and stuck results with the literals' codes, reasons and endedBy, for function `onFail`s. */
function syntheticResults(p: Pools, rng: Rng, n: number): TaskResult[] {
    const texts = p.texts.length ? p.texts : [''];
    return Array.from({ length: n }, (_, i) => ({
        task: 'x',
        bot: 'x',
        runId: 'x',
        status: i % 2 ? 'failed' : 'stuck',
        reason: pick(rng, texts),
        ...(chance(rng, 0.5) && { code: pick(rng, texts) }),
        ...(chance(rng, 0.3) && { endedBy: pick(rng, ['death guard', ...texts]) }),
        params: {},
        durationMs: 0,
        loops: 1,
        stepRuns: {},
        lastStep: null,
        xpGained: {},
        levelsGained: {},
        inventoryDelta: {},
        finalPos: null,
        hp: null,
        inCombat: chance(rng, 0.5),
        screenshots: [],
        logFile: '',
    }));
}

function onFails(def: PlanDef, results: TaskResult[]): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const add = (key: string, f: unknown) => {
        if (typeof f === 'function')
            out.set(
                key,
                results.map(r => outcome(() => (f as (r: TaskResult) => unknown)(r), false)),
            );
    };
    add('plan defaults onFail', def.defaults?.onFail);
    for (const p of def.phases) add(`phase "${p.name}" onFail`, p.onFail);
    return out;
}

/** The phase summaries of a case, as its view reads them. */
export const summariesOf = (def: PlanDef, c: Case) =>
    new Map(def.phases.map(p => [p.name, { runs: c.runs(p.name), statuses: { done: c.timesDone(p.name) } }]));

const viewOfCase = (def: PlanDef, c: Case): PlanView => {
    const journal = { text: (id: string) => c.journal.get(id)?.text, age: (id: string) => c.journal.get(id)?.age };
    return planView(c.state, {
        def,
        summaries: summariesOf(def, c),
        last: c.last,
        bank: c.bank,
        journal,
        slayer: c.slayer,
    });
};

/** What the runner does with a phase of this name's failures: `maxFails` counts only where a failure is survived. */
const failRules = (def: PlanDef, p: Phase) => {
    const onFail = p.onFail ?? def.defaults?.onFail ?? 'fail';
    return onFail === 'fail' ? 'fail' : { onFail, maxFails: p.maxFails ?? def.defaults?.maxFails ?? DEFAULT_MAX_FAILS };
};

/** The runner's skip (Rails.failed): a phase that just failed under 'continue' sits out one choice; a retried one does not. */
const sitsOut = (def: PlanDef, p: Phase, v: PlanView): boolean => {
    const { last } = v;
    if (!last || last.status === 'done' || p.task.observes) return false;
    const onFail = p.onFail ?? def.defaults?.onFail;
    if (typeof onFail !== 'function') return onFail === 'continue';
    // Only the fields of `last` are there for it to read; one that throws ends the plan, so nothing sits out.
    return outcome(() => onFail(last as unknown as TaskResult, v), false) === canon('continue');
};

type Judge = (def: PlanDef, c: Case) => Map<string, string>;

/**
 * What the runner does next on one case, keyed by the question: which phase it chooses (one that just failed under
 * 'continue' sits out) and all that decides how that runs, whether the plan is over, and whether the run in progress
 * (the case's `last` phase) would be ended by its `until`. Phases never chosen, and the order of ones that exclude each
 * other, do not show. The runner only asks whether `progress` changed, so its texts are numbered as they first appear: two
 * versions agree when they tell the same cases apart, however they write them.
 */
const decider = (seenChosen: Set<string>): Judge => {
    const progress = new Map<string, number>();
    return (def, c) => {
        const v = viewOfCase(def, c);
        const last = def.phases.find(p => p.name === c.last?.phase);
        const skip = last && sitsOut(def, last, v) ? last.name : null;
        const over = def.until?.(v) ?? false;
        const chosen = () => {
            if (over) return 'the plan is over';
            const p = def.phases.find(x => x.name !== skip && (x.when?.(v) ?? true) && !x.until?.(v));
            if (!p) return 'no phase applies';
            seenChosen.add(p.name);
            const raw: unknown = typeof p.params === 'function' ? (p.params as (v: PlanView) => unknown)(v) : p.params;
            const parsed = p.task.params.safeParse(raw ?? {});
            return {
                phase: p.name,
                task: p.task.name,
                params: parsed.success ? parsed.data : raw,
                fails: failRules(def, p),
                settle: p.settle ?? def.settle ?? true,
                obtains: p.obtains,
                carry: p.carry,
                counts: p.counts,
                keeps: p.keeps,
                until: !!p.until,
            };
        };
        const text = outcome(() => def.progress?.(v), false);
        return new Map([
            ['until', String(over)],
            ['requires', outcome(() => Object.entries(def.requires ?? {}).find(([, f]) => !f(v))?.[0], false)],
            ['needsUnless', outcome(() => def.needsUnless?.(v), true)],
            ['progress', String(progress.get(text) ?? progress.set(text, progress.size).size - 1)],
            ['next phase', outcome(chosen, false)],
            [`until of the running "${last?.name}"`, outcome(() => last?.until?.(v), true)],
        ]);
    };
};

/** Every `{ x, z, level? }` inside the phases' params: where the plan sends the bot. */
function paramPoints(def: PlanDef): { x: number; z: number; level: number }[] {
    const out = new Map<string, { x: number; z: number; level: number }>();
    const visit = (o: unknown): void => {
        if (!o || typeof o !== 'object') return;
        const { x, z, level } = o as { x?: unknown; z?: unknown; level?: unknown };
        if (typeof x === 'number' && typeof z === 'number')
            out.set(`${x},${z},${String(level)}`, { x, z, level: typeof level === 'number' ? level : 0 });
        Object.values(o).forEach(visit);
    };
    planParams(def).phases.forEach(visit);
    return [...out.values()];
}

/** The phases whose `when` holds on `c`. */
const applying = (def: PlanDef, c: Case): string[] => {
    const v = viewOfCase(def, c);
    return def.phases.filter(p => outcome(() => p.when?.(v) ?? true, true) === 'true').map(p => p.name);
};

/** The odds that a changed case stands exactly on one of the plan's own tiles, not a few tiles off. */
const ON_TILE = 0.5;
/** The furthest a changed case stands from one of the plan's own tiles. */
const NEAR_TILES = 12;

/** `c` with one thing about it changed, drawn from what the plan reads: a step of the search in `searchCases`. */
function changeOne(def: PlanDef, c: Case, rng: Rng, p: Pools, points: { x: number; z: number; level: number }[]): Case {
    const s = c.state;
    const out = { ...c, label: 'searched' };
    const phases = def.phases.map(x => x.name);
    const say = () => (p.texts.length ? pick(rng, p.texts) : '');
    const changes: (() => void)[] = [
        () => {
            if (!s.player || !points.length) return;
            const at = pick(rng, points);
            const off = () => (chance(rng, ON_TILE) ? 0 : Math.floor(rng() * (2 * NEAR_TILES + 1)) - NEAR_TILES);
            const level = chance(rng, 0.8) ? at.level : Math.floor(rng() * 3);
            out.state = { ...s, player: { ...s.player, worldX: at.x + off(), worldZ: at.z + off(), level } };
        },
        () => {
            if (!p.names.length || s.inventory.length >= INVENTORY_SLOTS) return;
            const added = item(s.inventory.length, pick(rng, p.names), countFor(rng, p));
            out.state = { ...s, inventory: [...s.inventory, added] };
        },
        () => {
            // One item's count, or its obj id: any number up to one the plan reads, or that number itself.
            if (!s.inventory.length || !p.counts.length) return;
            const [at, n] = [Math.floor(rng() * s.inventory.length), pick(rng, p.counts)];
            const change = chance(rng, 0.5) ? { count: chance(rng, 0.5) ? n : 1 + Math.floor(rng() * n) } : { id: n };
            out.state = { ...s, inventory: s.inventory.map((i, k) => (k === at ? { ...i, ...change } : i)) };
        },
        () => {
            const gone = Math.floor(rng() * s.inventory.length);
            out.state = { ...s, inventory: s.inventory.filter((_, i) => i !== gone) };
        },
        () => {
            const worn = s.equipment.length && chance(rng, 0.5);
            out.state = { ...s, equipment: worn || !p.names.length ? [] : [item(0, pick(rng, p.names), 1)] };
        },
        () => {
            const status = chance(rng, 0.7) ? 'done' : pick(rng, STATUSES);
            out.last = chance(rng, 0.1) ? null : { phase: pick(rng, phases), status, reason: say() };
        },
        () => {
            // One that applies here has just failed: what comes after it shows.
            const here = applying(def, c);
            if (here.length) out.last = { phase: pick(rng, here), status: 'failed', reason: say() };
        },
        () => {
            const on = s.prayers?.activePrayers;
            if (!on) return;
            const all = chance(rng, 0.5);
            out.state = { ...s, prayers: { ...s.prayers, activePrayers: on.map(() => all) } };
        },
        () => {
            const [name, n] = [pick(rng, phases), Math.floor(rng() * 3)];
            const done = Math.floor(rng() * (n + 1));
            out.runs = phase => (phase === name ? n : c.runs(phase));
            out.timesDone = phase => (phase === name ? done : c.timesDone(phase));
        },
        () => {
            out.runs = () => 0;
            out.timesDone = () => 0;
        },
        () => {
            out.state = withQuests(s, pick(rng, ['none', 'started', 'started', 'done'] as const), p.quests, rng);
        },
        () => {
            out.journal = new Map(p.quests.map(id => [id, { text: say(), age: Math.floor(rng() * 3) }]));
        },
        () => {
            const options = [{ index: 1, text: say() } as never];
            out.state = { ...s, dialog: { ...s.dialog, isOpen: !s.dialog.isOpen, text: say(), options } };
        },
        () => {
            const text = [say()];
            out.state = chance(rng, 0.5)
                ? { ...s, recentDialogs: [], gameMessages: [] }
                : { ...s, recentDialogs: [{ text, tick: s.tick, interfaceId: 0 }] };
        },
        () => {
            if (!s.player) return;
            const inCombat = !s.player.combat.inCombat;
            const hp = Math.ceil(rng() * (s.player.maxHp || 10));
            out.state = { ...s, player: { ...s.player, hp, combat: { ...s.player.combat, inCombat } } };
        },
        () => {
            const npc = { kind: 'npc', id: 1, index: 1, combatLevel: 2, x: 0, z: 0, distance: Math.floor(rng() * 10) };
            const near = { ...npc, name: p.names.length ? pick(rng, p.names) : 'x', inCombat: chance(rng, 0.7) };
            out.state = { ...s, nearbyNpcs: chance(rng, 0.5) ? [] : [near as never] };
        },
        () => {
            const drop = { id: 1, name: p.names.length ? pick(rng, p.names) : 'x', count: 1, x: 0, z: 0, distance: 1 };
            out.state = { ...s, groundItems: chance(rng, 0.5) ? [] : [drop as never] };
        },
        () => {
            const level = 1 + Math.floor(rng() * 99);
            out.state = { ...s, skills: s.skills.map(k => (chance(rng, 0.3) ? { ...k, level } : k)) };
        },
    ];
    pick(rng, changes)();
    return out;
}

/** Changes made to a kept case at once, at most. */
const STEPS_AT_ONCE = 3;
/** The odds that the search goes on from its newest cases rather than any it kept. */
const FROM_NEWEST = 0.5;
const NEWEST = 20;

/**
 * Random cases rarely get far into a quest: a late phase needs the pack, the place and the journal right together. This
 * walks there: from `start`, change a thing or two about a case it kept, and keep the result when `check` says it showed
 * something new or a phase applies that never did before.
 */
function searchCases(
    def: PlanDef,
    start: Case[],
    p: Pools,
    rng: Rng,
    tries: number,
    check: (c: Case) => boolean,
): number {
    const points = [...paramPoints(def), ...p.points.map(({ x, z, level = 0 }) => ({ x, z, level }))];
    const kept = [...start];
    const applied = new Set<string>();
    for (let i = 0; i < tries; i++) {
        let c = pick(rng, chance(rng, FROM_NEWEST) ? kept.slice(-NEWEST) : kept);
        for (let n = 1 + Math.floor(rng() * STEPS_AT_ONCE); n > 0; n--) c = changeOne(def, c, rng, p, points);
        const isNew = applying(def, c).filter(n => !applied.has(n));
        for (const n of isNew) applied.add(n);
        if (check(c) || isNew.length) kept.push(c);
    }
    return tries;
}

/** The fields of a plan the runner reads outside its phases. */
const PLAN_FIELDS = [
    'plan name',
    'plan needs',
    'plan bankNeeds',
    'plan alerts keys',
    'plan kit',
    'plan method',
    'plan has needsUnless',
];

/**
 * As `comparePlans`, for a plan whose phases were reordered, merged or re-expressed: only what the runner would do is
 * compared (see `decider`), not each phase's predicate on its own.
 */
export function compareDecisions(base: PlanDef, head: PlanDef, opts: EquivOptions): EquivReport {
    const chosen = new Set<string>();
    const report = compare(
        base,
        head,
        opts,
        () => decider(chosen),
        k => PLAN_FIELDS.includes(k),
        true,
    );
    return { ...report, unchosen: base.phases.map(p => p.name).filter(n => !chosen.has(n)) };
}

/** The differences between two versions of a plan: none means equal on every check and case. */
export function comparePlans(base: PlanDef, head: PlanDef, opts: EquivOptions): EquivReport {
    return compare(
        base,
        head,
        opts,
        () => evaluate,
        () => true,
    );
}

function compare(
    base: PlanDef,
    head: PlanDef,
    opts: EquivOptions,
    judge: () => Judge,
    fields: (key: string) => boolean,
    search = false,
): EquivReport {
    if (!opts.states.length) throw new Error('plan-equiv needs at least one corpus state');
    const differences: string[] = [];
    const sb = planStructure(base);
    const sh = planStructure(head);
    for (const k of new Set([...sb.keys(), ...sh.keys()]))
        if (fields(k) && sb.get(k) !== sh.get(k))
            differences.push(`structure: ${k}: base ${short(sb.get(k))}, head ${short(sh.get(k))}`);

    const rng = seededRng((opts.seed ?? DEFAULT_SEED) ^ hash(head.name));
    const p = poolOf(opts.sources.map(planLiterals), rng, false);
    const targets = opts.sources.flatMap(predicateLiterals).map(l => poolOf([l], rng, true));
    const phases = [...new Set([...base.phases, ...head.phases].map(x => x.name))];
    const diffs = new Map<string, { n: number; example: string }>();
    const note = (key: string, b: string | undefined, h: string | undefined, label: string) => {
        const d = diffs.get(key);
        if (d) d.n++;
        else diffs.set(key, { n: 1, example: `base ${short(b)}, head ${short(h)} on [${label}]` });
    };
    // An outcome of either version that no case gave before makes a case worth keeping (see generateCases).
    const seen = new Set<string>();
    const [judgeBase, judgeHead] = [judge(), judge()];
    const check = (c: Case): boolean => {
        const eb = judgeBase(base, c);
        const eh = judgeHead(head, c);
        let novel = false;
        for (const k of new Set([...eb.keys(), ...eh.keys()])) {
            const b = eb.get(k);
            const h = eh.get(k);
            if (b !== h) note(k, b, h, c.label);
            for (const o of [`b ${k} ${b}`, `h ${k} ${h}`])
                if (!seen.has(o)) {
                    seen.add(o);
                    novel = true;
                }
        }
        if (novel) kept.push(c);
        return novel;
    };
    const kept: Case[] = [];
    let cases = generateCases(phases, opts.states, p, targets, rng, opts.randomCases ?? DEFAULT_RANDOM_CASES, check);
    if (search) cases += searchCases(base, kept, p, rng, opts.searchCases ?? DEFAULT_SEARCH_CASES, check);
    const results = syntheticResults(p, rng, 60);
    const fb = onFails(base, results);
    const fh = onFails(head, results);
    for (const k of new Set([...fb.keys(), ...fh.keys()]))
        results.forEach((r, i) => {
            const b = fb.get(k)?.[i];
            const h = fh.get(k)?.[i];
            if (b !== h) note(k, b, h, `${r.status} result, code ${r.code ?? '-'}, reason "${r.reason}"`);
        });
    for (const [k, d] of diffs) differences.push(`behaviour: ${k}: ${d.n} case(s) differ, e.g. ${d.example}`);
    return { differences, cases };
}

// ---- recordings ----

/** A recorded phase run of a plan, from the plan's log. */
export interface PlanRecording {
    path: string;
    phase: string;
}

/**
 * Every plan's recorded phase runs under `runsDirs` (each a `conductor/runs`), by the plan name in its log's file name
 * (`<stamp>-plan-<name>.ndjson`): a plan log's `phase-start` events name each run, whose recording sits beside it.
 */
export function planRecordingIndex(runsDirs: string[]): Map<string, PlanRecording[]> {
    const index = new Map<string, PlanRecording[]>();
    for (const runs of runsDirs) {
        if (!existsSync(runs)) continue;
        for (const bot of readdirSync(runs).sort()) {
            const dir = join(runs, bot);
            if (bot === 'plan-equiv' || !statSync(dir).isDirectory()) continue;
            for (const f of readdirSync(dir).sort()) {
                const m = /-plan-(.+)\.ndjson$/.exec(f);
                if (!m) continue;
                const list = index.get(m[1]!) ?? [];
                for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
                    if (!line.includes('"phase-start"')) continue;
                    try {
                        const e = JSON.parse(line) as { runId?: string; phase?: string };
                        const path = join(dir, `${e.runId}.ticks.ndjson.gz`);
                        if (e.runId && existsSync(path)) list.push({ path, phase: e.phase ?? '' });
                    } catch {
                        // A line cut off by a kill.
                    }
                }
                index.set(m[1]!, list);
            }
        }
    }
    return index;
}

/** Recordings larger than this are skipped: decoding one costs seconds and adds states much like a smaller one's. */
export const MAX_RECORDING_BYTES = 1_500_000;

/**
 * Up to `perRecording` states from each of up to `maxRecordings` recordings, picked by `rng` round-robin over the
 * phases they record, so each phase's states are in. A recording that won't read is skipped.
 */
export function recordingStates(
    recs: PlanRecording[],
    rng: Rng,
    { maxRecordings = 10, perRecording = 8 }: { maxRecordings?: number; perRecording?: number } = {},
): CorpusState[] {
    const byPhase = new Map<string, PlanRecording[]>();
    for (const r of recs) {
        if (statSync(r.path).size > MAX_RECORDING_BYTES) continue;
        byPhase.set(r.phase, [...(byPhase.get(r.phase) ?? []), r]);
    }
    const chosen: PlanRecording[] = [];
    const queues = [...byPhase.values()].map(q => [...q]);
    while (chosen.length < maxRecordings && queues.some(q => q.length))
        for (const q of queues) {
            if (!q.length || chosen.length >= maxRecordings) continue;
            chosen.push(q.splice(Math.floor(rng() * q.length), 1)[0]!);
        }
    const out: CorpusState[] = [];
    for (const r of chosen) {
        let pubs: Extract<Rec, { k: 'p' }>[];
        try {
            pubs = readRecording(r.path).records.filter((x): x is Extract<Rec, { k: 'p' }> => x.k === 'p');
        } catch {
            continue;
        }
        // Every `perRecording`th publication and the last, each materialised through a StateDecoder as a replay
        // decodes it; the deltas in between are only applied, as decoding each costs a parse of the whole state.
        const step = Math.max(1, Math.floor(pubs.length / perRecording));
        const wanted = new Set([...Array.from({ length: perRecording }, (_, k) => k * step), pubs.length - 1]);
        const name = `${basename(dirname(r.path))}/${basename(r.path)}`;
        const now = new Map<string, unknown>();
        pubs.forEach((pub, i) => {
            for (const k of pub.x ?? []) now.delete(k);
            for (const [k, v] of Object.entries(pub.d)) now.set(k, v);
            if (!wanted.has(i)) return;
            const state = new StateDecoder().decode(Object.fromEntries(now));
            if (state.player) out.push({ state, label: `${name}#${i}` });
        });
    }
    return out;
}
