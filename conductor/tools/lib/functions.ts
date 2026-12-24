// A module taken apart into what it declares, by name, so that a test run can say which of its functions it entered
// (tools/lib/test-trace.ts) and a later one whether those are the same (tools/lib/kept.ts). Names, not lines: a function that only moved is
// the same.
import { createHash } from 'node:crypto';
import ts from 'typescript';

/** One declaration: a function with a name (`walk`, `Fight.next`, `plan.phases.when`), or a top statement that is none. */
export interface Part {
    name: string;
    /** It has a body that a run enters. */
    runs: boolean;
    /** Only types: nothing of it is left when it runs. */
    types: boolean;
    /** Of its own tokens, comments and layout left out, and of each part inside it only the name. */
    hash: string;
    /** The identifiers in it, those of the parts inside it left out. */
    words: ReadonlySet<string>;
    /** Where the body starts, for test-trace: after the brace, or around an expression. */
    body?: { at: number; end?: number };
}

const isFunction = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
    (ts.isFunctionDeclaration(n) ||
        ts.isFunctionExpression(n) ||
        ts.isArrowFunction(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isConstructorDeclaration(n) ||
        ts.isGetAccessor(n) ||
        ts.isSetAccessor(n)) &&
    n.body !== undefined;

/** The name `n` gives to what is inside it; undefined when it gives none. */
function nameOf(n: ts.Node): string | undefined {
    if (ts.isConstructorDeclaration(n)) return 'constructor';
    if (ts.isExportAssignment(n)) return 'default';
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n)) return n.name.text;
    if (
        ts.isFunctionDeclaration(n) ||
        ts.isClassDeclaration(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isGetAccessor(n) ||
        ts.isSetAccessor(n) ||
        ts.isVariableDeclaration(n) ||
        ts.isPropertyAssignment(n) ||
        ts.isPropertyDeclaration(n)
    )
        return n.name && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name) || ts.isPrivateIdentifier(n.name))
            ? n.name.text
            : ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)
              ? 'default'
              : undefined;
    return undefined;
}

const isTypes = (n: ts.Node): boolean => ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n);

/** The parts of `source`, each name once: of two alike the second is `name~2`. */
export function partsOf(source: string, file = 'x.ts'): Part[] {
    const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const parts: Part[] = [];
    const taken = new Map<string, number>();
    const unique = (name: string): string => {
        const n = (taken.get(name) ?? 0) + 1;
        taken.set(name, n);
        return n === 1 ? name : `${name}~${n}`;
    };

    const take = (node: ts.Node, name: string, runs: boolean, types: boolean): void => {
        const part: Part = { name, runs, types, hash: '', words: new Set() };
        parts.push(part);
        const hash = createHash('sha256');
        const words = part.words as Set<string>;
        const walk = (n: ts.Node, path: string, inside: boolean): void => {
            const own = nameOf(n);
            const at = own === undefined ? path : path ? `${path}.${own}` : own;
            // inside a function only one with a name of its own is a part; in data every function is
            if (n !== node && isFunction(n) && (own !== undefined || isNamedByParent(n) || !inside)) {
                const inner = unique(at || 'module');
                hash.update(`<${inner}>`);
                take(n, inner, true, false);
                return;
            }
            const children = n.getChildren(root);
            if (!children.length) {
                const text = n.getText(root);
                if (text) hash.update(`${text}\0`);
                if (ts.isIdentifier(n)) words.add(n.text);
                return;
            }
            // `/** */` comments are children too
            for (const c of children) if (!ts.isJSDoc(c)) walk(c, at, inside || (runs && n === node));
        };
        if (runs) {
            const { body } = node as ts.FunctionLikeDeclaration;
            part.body = ts.isBlock(body!)
                ? { at: body.getStart(root) + 1 }
                : { at: body!.getStart(root), end: body!.getEnd() };
        }
        const parent = name.replace(/~\d+$/, '');
        // its own name is in `name` already
        const given = nameOf(node);
        const above =
            given !== undefined && parent.endsWith(given) ? parent.slice(0, -given.length).replace(/\.$/, '') : parent;
        walk(node, given === undefined ? parent : above, runs);
        part.hash = hash.digest('hex').slice(0, 12);
    };

    for (const s of root.statements) {
        // the words of the parts say what is used of them
        if (ts.isImportDeclaration(s)) continue;
        const list = ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [s];
        for (const d of list) {
            const init = ts.isVariableDeclaration(d) ? d.initializer : undefined;
            const whole = init && isFunction(init) ? init : undefined;
            const name = unique(nameOf(d) ?? 'module');
            if (whole) take(whole, name, true, false);
            else if (isFunction(d)) take(d, name, true, false);
            else take(d, name, false, isTypes(d));
        }
    }
    return parts;
}

/** `const f = () =>` and `when: () =>`: the name is the parent's. */
function isNamedByParent(n: ts.Node): boolean {
    const p = n.parent;
    return (
        (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) &&
        p.initializer === n
    );
}

/** A module as a run of it is judged by. */
export interface Module {
    /** The code with a mark at the start of every function body. */
    code: string;
    /** The functions, by the number of their mark. */
    names: string[];
    /** Of all that runs when the module loads: its imports and top statements, without the bodies of functions. */
    top: string;
    /** The hash of each function's own code, in the order of `names`. */
    hashes: string[];
}

/** `source` taken apart; `mark(i)` is the code that says function `i` is entered. */
export function moduleOf(source: string, file: string, mark: (index: number) => string): Module {
    const parts = partsOf(source, file);
    const running = parts.filter(p => p.body);
    const inserts: { at: number; text: string }[] = [];
    for (const [i, { body }] of running.entries()) {
        const m = mark(i);
        if (body!.end === undefined) inserts.push({ at: body!.at, text: `${m};` });
        else inserts.push({ at: body!.at, text: `(${m},` }, { at: body!.end, text: ')' });
    }
    let code = source;
    // from the end; of two at one place the later part is inside the earlier
    inserts
        .map((x, order) => ({ ...x, order }))
        .sort((a, b) => b.at - a.at || (a.text === ')' ? a.order - b.order : b.order - a.order))
        .forEach(({ at, text }) => (code = code.slice(0, at) + text + code.slice(at)));
    const top = createHash('sha256').update(importsOf(source, file));
    for (const p of parts) if (!p.body && !p.types) top.update(`${p.name} ${p.hash}\n`);
    return {
        code,
        names: running.map(p => p.name),
        top: top.digest('hex').slice(0, 12),
        hashes: running.map(p => p.hash),
    };
}

/** Its imports of what runs, as one text. */
function importsOf(source: string, file: string): string {
    const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    return root.statements
        .filter(ts.isImportDeclaration)
        .filter(i => !i.importClause?.isTypeOnly)
        .map(i =>
            i
                .getText(root)
                .replace(/\btype \w+( as \w+)?,?|[\s,]+/g, ' ')
                .replace(/\s+/g, ' '),
        )
        .join('\n');
}
