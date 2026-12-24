// The words of a plan's source that its equivalence check (plan-equiv.ts) builds states from: item names, texts,
// patterns, numbers and places, for the whole plan and for each predicate by itself. What a plan imports from the
// plans' helpers and the shared files counts as its own, declaration by declaration, as far as the plan reads it.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';

export type Rng = () => number;

/** mulberry32: a small seeded generator, so a corpus is the same on every run. */
export function seededRng(seed: number): Rng {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
export const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
export const chance = (rng: Rng, p: number) => rng() < p;

/** A plan's source: its text alone, or its file, whose imports are then followed. */
export type PlanSource = string | { file: string };

export interface PlanLiterals {
    strings: string[];
    regexes: RegExp[];
    /** Numeric literals in source order, a leading minus applied. */
    numbers: number[];
}

// ---- modules ----

interface Module {
    sf: ts.SourceFile;
    /** Undefined for a source given as text: its imports are not followed. */
    file?: string;
    /** Its top-level constants and functions. */
    decls: Map<string, ts.Node>;
    /** Local name -> the module it comes from and what it is called there. */
    imports: Map<string, { from: string; name: string }>;
    /** Every module it imports or passes on. */
    from: Set<string>;
    /** The modules it passes on whole (`export * from`). */
    passesOn: string[];
}

function parse(text: string, file?: string): Module {
    const sf = ts.createSourceFile(file ?? 'plan.ts', text, ts.ScriptTarget.Latest, true);
    const m: Module = { sf, file, decls: new Map(), imports: new Map(), from: new Set(), passesOn: [] };
    const named = (from: string, elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[]) => {
        for (const e of elements)
            if (!e.isTypeOnly) m.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
    };
    for (const st of sf.statements) {
        if (ts.isVariableStatement(st))
            for (const d of st.declarationList.declarations)
                if (ts.isIdentifier(d.name) && d.initializer) m.decls.set(d.name.text, d.initializer);
        if (ts.isFunctionDeclaration(st) && st.name) m.decls.set(st.name.text, st);
        if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly) {
            const from = (st.moduleSpecifier as ts.StringLiteral).text;
            m.from.add(from);
            const bindings = st.importClause.namedBindings;
            if (bindings && ts.isNamedImports(bindings)) named(from, bindings.elements);
        }
        if (ts.isExportDeclaration(st) && st.moduleSpecifier && !st.isTypeOnly) {
            const from = (st.moduleSpecifier as ts.StringLiteral).text;
            m.from.add(from);
            if (!st.exportClause) m.passesOn.push(from);
            else if (ts.isNamedExports(st.exportClause)) named(from, st.exportClause.elements);
        }
    }
    return m;
}

const parsed = new Map<string, Module>();
function moduleOf(source: PlanSource): Module {
    if (typeof source === 'string') return parse(source);
    const m = parsed.get(source.file) ?? parse(readFileSync(source.file, 'utf8'), source.file);
    parsed.set(source.file, m);
    return m;
}

/**
 * Where a plan's helpers, constants and item names live. The text of a task, an op, the engine or the plan runner is
 * about how a phase runs, not about when: its words would only thin out the plan's own.
 */
const FOLLOWED = /\/conductor\/(plans|lib)\/(?!plan\/|plan\.ts$)/;

/** The followed module `from` means in `m`; undefined for a package, a data file or a folder left alone. */
function followed(m: Module, from: string): Module | undefined {
    if (!m.file) return undefined;
    const alias = '@conductor/';
    const at = from.startsWith(alias)
        ? join(m.file.slice(0, m.file.lastIndexOf('/conductor/')), 'conductor', from.slice(alias.length))
        : from.startsWith('.')
          ? join(dirname(m.file), from)
          : undefined;
    const file = at && [at, `${at}.ts`, join(at, 'index.ts')].find(p => p.endsWith('.ts') && existsSync(p));
    return file && FOLLOWED.test(file) ? moduleOf({ file }) : undefined;
}

/** What `name` is declared as at the top level of `m`, or of the module it comes from. */
function declared(m: Module, name: string, asked = new Set<Module>()): { node: ts.Node; m: Module } | undefined {
    if (asked.has(m)) return undefined; // two modules that pass each other on
    asked.add(m);
    const own = m.decls.get(name);
    if (own) return { node: own, m };
    const imported = m.imports.get(name);
    const there = imported && followed(m, imported.from);
    if (there) return declared(there, imported.name, asked);
    for (const from of m.passesOn) {
        const on = followed(m, from);
        const found = on && declared(on, name, asked);
        if (found) return found;
    }
    return undefined;
}

// ---- literals ----

/**
 * The literals under `roots` of `m`, in source order. An identifier that names a top-level declaration, there or in a
 * followed module, adds that declaration's literals where it is read (each declaration once), so `has(v, PEBBLE)`
 * brings in PEBBLE's text.
 */
function literalsOf(m: Module, roots: ts.Node[]): PlanLiterals {
    const strings = new Set<string>();
    const regexes: RegExp[] = [];
    const numbers: number[] = [];
    // A whole module holds its own declarations already.
    const seen = new Set<ts.Node>(roots.includes(m.sf) ? m.decls.values() : []);
    const visit = (n: ts.Node, at: Module): void => {
        if (ts.isImportDeclaration(n)) return;
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) strings.add(n.text);
        else if (n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
            const text = n.getText(at.sf);
            const end = text.lastIndexOf('/');
            try {
                regexes.push(new RegExp(text.slice(1, end), text.slice(end + 1).replace(/[gy]/g, '')));
            } catch {
                // A flag this runtime lacks: the plan cannot load either.
            }
        } else if (ts.isNumericLiteral(n)) {
            const neg = ts.isPrefixUnaryExpression(n.parent) && n.parent.operator === ts.SyntaxKind.MinusToken ? -1 : 1;
            numbers.push(neg * Number(n.text));
        } else if (ts.isIdentifier(n)) {
            const found = declared(at, n.text);
            if (found && !seen.has(found.node)) {
                seen.add(found.node);
                visit(found.node, found.m);
            }
        }
        ts.forEachChild(n, child => visit(child, at));
    };
    for (const r of roots) visit(r, m);
    return { strings: [...strings].filter(s => s.length > 0), regexes, numbers };
}

/** The string, regex and numeric literals of a plan source, imports left out but for what it reads of them. */
export function planLiterals(source: PlanSource): PlanLiterals {
    const m = moduleOf(source);
    return literalsOf(m, [m.sf]);
}

/** The top-level function or arrow constant `n` stands in. */
function helperOf(sf: ts.SourceFile, n: ts.Node): string | undefined {
    let top = n;
    while (top.parent !== sf) top = top.parent;
    if (ts.isFunctionDeclaration(top)) return top.name?.text;
    const d = ts.isVariableStatement(top) ? top.declarationList.declarations[0] : undefined;
    const init = d?.initializer;
    return d && ts.isIdentifier(d.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        ? d.name.text
        : undefined;
}

const PLANS = /\/conductor\/plans\//;

/** `m` and every helper module of the plans it reaches: where its phases may be written. */
function planModules(m: Module, into = new Set<Module>()): Set<Module> {
    if (into.has(m)) return into;
    into.add(m);
    for (const from of m.from) {
        const next = followed(m, from);
        if (next?.file && PLANS.test(next.file)) planModules(next, into);
    }
    return into;
}

/**
 * One literal set per `when` and `until` in the source and the plan helpers it imports, with the top-level constants
 * and helpers it reads; for one inside a top-level helper (a phase builder), one per call of that helper, with the
 * call's arguments. Cases drawn from one such set put that predicate's own items, places and phases together, which a
 * deep conjunction needs.
 */
export function predicateLiterals(source: PlanSource): PlanLiterals[] {
    const calls = new Map<string, { m: Module; args: readonly ts.Expression[] }[]>();
    const preds: { m: Module; node: ts.Node }[] = [];
    for (const m of planModules(moduleOf(source))) {
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
                const name = n.expression.text;
                calls.set(name, [...(calls.get(name) ?? []), { m, args: n.arguments }]);
            }
            if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && /^(when|until)$/.test(n.name.text))
                preds.push({ m, node: n.initializer });
            ts.forEachChild(n, visit);
        };
        visit(m.sf);
    }
    return preds.flatMap(({ m, node }) => {
        const own = literalsOf(m, [node]);
        const helper = helperOf(m.sf, node);
        const sites = helper ? (calls.get(helper) ?? []) : [];
        if (!sites.length) return [own];
        return sites.map(site => {
            const args = literalsOf(site.m, [...site.args]);
            return {
                strings: [...new Set([...own.strings, ...args.strings])],
                regexes: [...own.regexes, ...args.regexes],
                numbers: [...own.numbers, ...args.numbers],
            };
        });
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
