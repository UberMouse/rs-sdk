// Which test files a change can reach, worked out from the code: every import (a literal `import()` too), and the
// paths of files and folders a module names in its strings (`readdirSync(PLANS_DIR)`, `join(REPO_ROOT, 'wiki/npcs')`).
// A folder a module names stands for everything in it, and code found that way (the catalog's tasks, a route's plans)
// is followed like an import. Too wide is a test run for nothing; too narrow is a failure nobody sees, so every doubt
// goes the wide way. How it was held against what the tests really open: conductor/README.md, Tests.
import { posix } from 'node:path';

/** The files of one checkout, repo-relative. */
export interface Tree {
    /** Deleted ones too (`read` gives '' for them): what still names one is broken by its going. */
    files: ReadonlySet<string>;
    read(file: string): string;
}

/** What one module depends on: files, and folders (each ending in `/`). */
interface Uses {
    paths: string[];
    /** Of `paths`, the code that runs with it. */
    code: string[];
    /** An import that leads nowhere: the module is broken, or its target was deleted. */
    broken: boolean;
}

const CODE = /\.[cm]?[jt]sx?$/;
const READS =
    /\b(join|resolve|readFileSync|readdirSync|existsSync|statSync|readFile|readdir|openSync|createReadStream|cpSync|copyFileSync|Bun\.file|Bun\.mmap|Glob|spawn|spawnSync)\b|\bimport\(\s*[^'"\s]/;
/**
 * An `import()` of a path worked out at run time: what the module names may be code it runs. Or it goes through the
 * imports of what it names itself (wiki/world/check-cached.ts).
 */
const LOADS = /(?<!typeof )\bimport\(\s*[^'"\s]|\bscanImports\b/;
/** The aliases of the tsconfig files: prefix, the folder it stands for, and where it holds. */
const ALIASES: readonly [prefix: string, target: string, within: string][] = [
    ['@conductor/', 'conductor/', ''],
    ['#3rdparty/', 'server/webclient/src/3rdparty/', 'server/webclient/'],
    ['#/', 'server/webclient/src/', 'server/webclient/'],
    ['#3rdparty/', 'server/engine/src/3rdparty/', 'server/engine/'],
    ['#tools/', 'server/engine/tools/', 'server/engine/'],
    ['#/', 'server/engine/src/', 'server/engine/'],
];

/** The repo file `spec` means in `from`; null when it is a package or built in, undefined when it leads nowhere. */
export function resolveImport(files: ReadonlySet<string>, from: string, spec: string): string | null | undefined {
    const alias = ALIASES.find(([prefix, , within]) => spec.startsWith(prefix) && from.startsWith(within));
    if (!alias && !/^\.{1,2}(\/|$)/.test(spec)) return null;
    const at = alias ? alias[1] + spec.slice(alias[0].length) : posix.join(posix.dirname(from), spec);
    const bare = at.replace(/\.[cm]?jsx?$/, '');
    return [at, `${at}.ts`, `${at}.tsx`, `${at}.js`, `${at}/index.ts`, `${bare}.ts`, `${bare}.tsx`].find(p =>
        files.has(p),
    );
}

/** Every folder that holds a file, without the trailing `/`. */
export function foldersOf(files: Iterable<string>): Set<string> {
    const out = new Set<string>();
    for (const file of files)
        for (let dir = posix.dirname(file); dir !== '.' && !out.has(dir); dir = posix.dirname(dir)) out.add(dir);
    return out;
}

/** A source's plain strings, the fixed start of its templates and the pieces of each `join()` put together; comments and import paths aside. */
function strings(source: string): string[] {
    const code = source.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '').replace(/\b(from|import)\s*\(?\s*(['"])[^'"\n]*\2/g, '');
    const joined = [...code.matchAll(/\b(?:join|resolve)\(([^()]*)\)/g)].map(m =>
        [...m[1]!.matchAll(/'([^'\n]+)'|"([^"\n]+)"/g)].map(part => part[1] ?? part[2]!).join('/'),
    );
    const plain = [...code.matchAll(/'([^'\n]{2,200})'|"([^"\n]{2,200})"|`([^`$\n]{2,200})/g)].map(
        m => (m[1] ?? m[2] ?? m[3])!,
    );
    return [...joined, ...plain];
}

/**
 * The files and folders `source` names. A string with a `/` counts in any module (a constant another module reads
 * from); a bare name (`'fixtures'`, `'roadmap.md'`) only in one that reads the disk or puts paths together. Each is tried from the
 * root and from every folder above the module.
 */
export function namedPaths(
    files: ReadonlySet<string>,
    folders: ReadonlySet<string>,
    from: string,
    source: string,
): string[] {
    const reads = READS.test(source);
    const bases = [''];
    for (let dir = posix.dirname(from); dir !== '.'; dir = posix.dirname(dir)) bases.push(dir);
    const out = new Set<string>();
    for (const text of new Set(strings(source))) {
        if (!/^[\w@.][\w@./ -]*$/.test(text) || !(text.includes('/') || reads) || !/\w/.test(text)) continue;
        for (const base of bases) {
            const at = posix.join(base, text).replace(/\/$/, '');
            if (files.has(at)) out.add(at);
            // A top folder by itself ('wiki', 'server') is what other paths are put together from, not a thing read whole.
            else if (at.includes('/') && folders.has(at)) out.add(`${at}/`);
        }
    }
    return [...out];
}

export class TestGraph {
    private readonly folders: Set<string>;
    private readonly uses = new Map<string, Uses>();
    private readonly under = new Map<string, string[]>();
    private readonly closures = new Map<string, ReturnType<TestGraph['close']>>();
    private readonly transpilers = {
        ts: new Bun.Transpiler({ loader: 'tsx' }),
        plain: new Bun.Transpiler({ loader: 'ts' }),
    };

    constructor(private readonly tree: Tree) {
        this.folders = foldersOf(tree.files);
    }

    private imports(file: string, source: string): string[] {
        const t = file.endsWith('x') ? this.transpilers.ts : this.transpilers.plain;
        return t.scanImports(source.replace(/^#!.*/, '')).map(i => i.path);
    }

    private usesOf(file: string): Uses {
        const known = this.uses.get(file);
        if (known) return known;
        const uses: Uses = { paths: [], code: [], broken: false };
        this.uses.set(file, uses);
        if (!CODE.test(file) || file.endsWith('.d.ts')) return uses;
        const source = this.tree.read(file);
        for (const spec of this.imports(file, source)) {
            const found = resolveImport(this.tree.files, file, spec);
            const folder = posix.join(posix.dirname(file), spec);
            if (found) uses.code.push(found);
            // A vendored package: its package.json says which file, so all of them count.
            else if (this.tree.files.has(`${folder}/package.json`)) uses.paths.push(`${folder}/`);
            else if (found === undefined) uses.broken = true;
        }
        for (const named of namedPaths(this.tree.files, this.folders, file, source))
            // a named file of code may be started as a program: it is followed like an import
            (CODE.test(named) || LOADS.test(source) ? uses.code : uses.paths).push(named);
        return uses;
    }

    private codeUnder(folder: string): string[] {
        let found = this.under.get(folder);
        if (!found) {
            found = [...this.tree.files].filter(f => f.startsWith(folder) && CODE.test(f) && !f.includes('.test.'));
            this.under.set(folder, found);
        }
        return found;
    }

    /** What `entry` depends on: files, folders (ending in `/`), and the broken modules among them. */
    closure(entry: string): ReturnType<TestGraph['close']> {
        const known = this.closures.get(entry) ?? this.close(entry);
        this.closures.set(entry, known);
        return known;
    }

    private close(entry: string): { files: Set<string>; folders: Set<string>; broken: string[] } {
        const files = new Set<string>();
        const folders = new Set<string>();
        const broken: string[] = [];
        // Apart from `files`: one that a module only names may be code that another runs.
        const followed = new Set<string>();
        const queue = [entry];
        for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
            if (followed.has(at)) continue;
            followed.add(at);
            if (at.endsWith('/')) {
                folders.add(at);
                queue.push(...this.codeUnder(at));
                continue;
            }
            files.add(at);
            const uses = this.usesOf(at);
            if (uses.broken) broken.push(at);
            for (const path of uses.paths) (path.endsWith('/') ? folders : files).add(path);
            queue.push(...uses.code);
        }
        return { files, folders, broken };
    }

    /** The code `test` imports itself. */
    imported(test: string): readonly string[] {
        return this.usesOf(test).code;
    }

    /** Whether a change to any of `changed` can change what `test` says. */
    reaches(changed: readonly string[], test: string): boolean {
        const { files, folders, broken } = this.closure(test);
        if (broken.length) return true;
        return changed.some(c => files.has(c) || [...folders].some(f => c.startsWith(f)));
    }
}
