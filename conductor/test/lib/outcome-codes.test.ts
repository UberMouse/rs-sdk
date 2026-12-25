// Every code that a task's steps or a guard can end a run with stands in its `outcomes`. The engine ends a run `error` on one
// that does not, and only when it comes to that: Treus Dayth's way out without food had one, and the bot died (2026-12-25).
//
// Read from the source: each `code:` in an object of the task's file or its folder, and each call of an exported function of
// tasks/, lib/ or actions/ that ends with a code, itself or through another. One inside a guard is the guard's to declare.
// Not seen: what a guard is handed by a function of its own file.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';
import { loadTask, taskNames } from '../../lib/catalog';
import { REPO_ROOT } from '../../lib/env';
import { IRONMAN_CODES } from '../../tasks/shop/trades';

const CONDUCTOR = join(REPO_ROOT, 'conductor');
const FAIL_CODES = ['pack-full', ...IRONMAN_CODES];
/** The codes that are handed on and no word where they are used, by file and expression: which they can be. */
const HANDED_ON: Record<string, readonly string[]> = {
    // the words stand in the table SHUT of the same file
    'tasks/underground-pass.ts no.code': [],
    'tasks/shop/trading.ts code': FAIL_CODES,
    'tasks/shop/empty-shelf.ts code': FAIL_CODES,
    'tasks/shop/visit.ts worst.code': FAIL_CODES,
};

interface Code {
    word: string;
    at: string;
    /** What the guard that it stands in declares; undefined: it is the task's. */
    guard?: readonly string[];
}

const { SyntaxKind } = ts;
const sources = new Map<string, ts.SourceFile>();
const sourceOf = (file: string): ts.SourceFile => {
    let source = sources.get(file);
    if (!source) {
        source = ts.createSourceFile(file, readFileSync(join(CONDUCTOR, file), 'utf8'), ts.ScriptTarget.Latest, true);
        sources.set(file, source);
    }
    return source;
};
const filesIn = (dir: string): string[] =>
    readdirSync(join(CONDUCTOR, dir), { recursive: true, encoding: 'utf8' })
        .filter(f => f.endsWith('.ts'))
        .map(f => `${dir}/${f}`);

const FILES = ['tasks', 'lib', 'actions'].flatMap(filesIn);
/** The top-level constants, by name. */
const constants = new Map<string, ts.Expression>();
for (const file of FILES)
    for (const s of sourceOf(file).statements)
        if (ts.isVariableStatement(s))
            for (const d of s.declarationList.declarations)
                if (d.initializer) constants.set(d.name.getText(), bare(d.initializer));

function bare(e: ts.Expression): ts.Expression {
    return ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)
        ? bare(e.expression)
        : e;
}
/** What an expression can come to: both sides of a choice, what stands behind a condition. */
function endsOf(given: ts.Expression): ts.Expression[] {
    const e = bare(given);
    if (ts.isConditionalExpression(e)) return [...endsOf(e.whenTrue), ...endsOf(e.whenFalse)];
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken) return endsOf(e.right);
    return e.getText() === 'undefined' ? [] : [e];
}
const constant = (e: ts.Expression) => (ts.isIdentifier(e) ? constants.get(e.text) : undefined) ?? e;

/** The property `name` of an object as it is written. */
const propertyOf = (o: ts.ObjectLiteralExpression, name: string) => o.properties.find(p => p.name?.getText() === name);

/** The codes a guard declares, when `node` is one: an object with `outcomes` that is no task. */
function guardAt(node: ts.Node): string[] | undefined {
    if (!ts.isObjectLiteralExpression(node) || propertyOf(node, 'steps')) return undefined;
    const p = propertyOf(node, 'outcomes');
    if (!p || !ts.isPropertyAssignment(p)) return undefined;
    const declared = constant(bare(p.initializer));
    if (!ts.isObjectLiteralExpression(declared)) throw new Error(`the outcomes of a guard, unread: ${p.getText()}`);
    return declared.properties.map(d => {
        if (!d.name || ts.isComputedPropertyName(d.name)) throw new Error(`a code declared, unread: ${d.getText()}`);
        return ts.isStringLiteral(d.name) ? d.name.text : d.name.getText();
    });
}

const imports = new Map<string, Map<string, string>>();
/** What `name` is in `file`, as the key of `helpers`: one imported, by the file it comes from, or its own. */
function keyOf(file: string, name: string): string {
    let known = imports.get(file);
    if (!known) {
        imports.set(file, (known = new Map()));
        for (const s of sourceOf(file).statements) {
            const names = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : undefined;
            if (!names || !ts.isNamedImports(names)) continue;
            const from = (s as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral;
            for (const n of names.elements)
                known.set(
                    n.name.text,
                    `${normalize(join(dirname(file), from.text))}.ts ${(n.propertyName ?? n.name).text}`,
                );
        }
    }
    return known.get(name) ?? `${file} ${name}`;
}

const unread = new Set<string>();
/** The codes in `file`; `helpers`: what the exported functions end with, by file and name; `onlyEnds`: of ends of a run alone. */
function codesIn(
    file: string,
    helpers: ReadonlyMap<string, readonly string[]>,
    onlyEnds = false,
    within?: ts.Node,
): Code[] {
    const source = sourceOf(file);
    const found: Code[] = [];
    const visit = (node: ts.Node, outer: readonly string[] | undefined): void => {
        const guard = guardAt(node) ?? outer;
        const add = (words: readonly string[]) => {
            const at = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
            for (const word of words) found.push({ word, at, ...(guard && { guard }) });
        };
        if (ts.isCallExpression(node)) {
            const called = node.expression.getText();
            // zod's own
            if (called.endsWith('.addIssue')) return;
            add(helpers.get(keyOf(file, called)) ?? []);
        }
        const isCode = ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node);
        if (isCode && node.name.getText() === 'code' && ts.isObjectLiteralExpression(node.parent)) {
            const ending = propertyOf(node.parent, 'fail') ?? propertyOf(node.parent, 'done');
            if (!onlyEnds || ending)
                for (const e of ts.isPropertyAssignment(node) ? endsOf(node.initializer) : [node.name]) {
                    const word = constant(e);
                    if (ts.isStringLiteral(word)) add([word.text]);
                    else {
                        const key = `${file} ${e.getText()}`;
                        if (!onlyEnds) unread.add(key);
                        add(HANDED_ON[key] ?? []);
                    }
                }
        }
        ts.forEachChild(node, n => visit(n, guard));
    };
    visit(within ?? source, undefined);
    return found;
}

/** The exported functions that end with codes, those inside a guard aside: who calls one declares them. */
const helpers = new Map<string, readonly string[]>();
const exported = FILES.flatMap(file =>
    sourceOf(file).statements.flatMap(s =>
        ts.isFunctionDeclaration(s) && s.name && s.modifiers?.some(m => m.kind === SyntaxKind.ExportKeyword)
            ? [{ file, name: s.name.text, body: s }]
            : [],
    ),
);
// until no call of another adds one
for (let before = -1, now = 0; now !== before;) {
    before = now;
    for (const { file, name, body } of exported) {
        const own = codesIn(file, helpers, true, body).filter(c => !c.guard);
        if (own.length) helpers.set(`${file} ${name}`, [...new Set(own.map(c => c.word))]);
    }
    now = [...helpers.values()].reduce((n, words) => n + words.length, 0);
}

const undeclared = (codes: readonly Code[], declared: readonly string[]) =>
    codes.filter(c => !(c.guard ?? declared).includes(c.word)).map(c => `${c.at} ${c.word}`);

const tasks = await taskNames();
describe('a code that ends a run is declared where the engine looks it up', () => {
    test.each(tasks)('task %s', async name => {
        const { outcomes = {} } = await loadTask(name);
        const codes = FILES.filter(f => f === `tasks/${name}.ts` || f.startsWith(`tasks/${name}/`)).flatMap(f =>
            codesIn(f, helpers),
        );
        expect(undeclared(codes, Object.keys(outcomes))).toEqual([]);
    });
    test('the shared guards', () => {
        const lib = FILES.filter(f => f.startsWith('lib/'));
        const codes = lib.flatMap(f => codesIn(f, helpers, true)).filter(c => c.guard);
        expect(new Set(codes.map(c => c.word))).toContain('low-hp');
        // a helper's code is its caller's: pickup's guard switches the prayer on by it
        expect(helpers.get('actions/prayer.ts protectOrLeave')).toEqual(['no-prayer']);
        expect(undeclared(codes, [])).toEqual([]);
    });
    // after the tasks, which fill `unread`
    test('one that is no word where it is used says which it can be', () => {
        expect([...unread].toSorted()).toEqual(Object.keys(HANDED_ON).toSorted());
    });
});
