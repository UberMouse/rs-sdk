// What a run about to start on the public server lacks: the commits of any local branch that change a file the route loads and are not
// in the hash that will play (tools/start-check.ts; tools/run-host.ts refuses a start while one has neither gone in nor been waived).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { foldersOf, namedPaths, resolveImport } from './test-graph';

function git(root: string, args: readonly string[], more: { input?: string; index?: string; mayFail?: boolean } = {}) {
    const env = more.index ? { ...process.env, GIT_INDEX_FILE: more.index } : process.env;
    const r = spawnSync('git', ['-C', root, ...args], { input: more.input ?? '', env, maxBuffer: 2 ** 30 });
    if (r.status !== 0 && !more.mayFail)
        throw new Error(
            `git ${args.slice(0, 2).join(' ')} in ${root}: ${r.stderr?.toString().trim() || r.error?.message}`,
        );
    // latin1 keeps every byte: a patch goes back into git as it came out
    return { ok: r.status === 0, out: r.stdout.toString(more.input === undefined ? 'utf8' : 'latin1') };
}
const lines = (text: string): string[] => text.split('\n').filter(Boolean);

/** The repository whose branches count: the one on this machine that `root` was cloned from, or else `root`'s own. */
export function sourceOf(root: string): string {
    const { out } = git(root, ['remote', 'get-url', 'origin'], { mayFail: true });
    const url = out.trim().replace(/^file:\/\//, '');
    return url.startsWith('/') && existsSync(url) ? url : root;
}
export const headOf = (root: string): string => git(root, ['rev-parse', 'HEAD']).out.trim();

/** What every run loads beside its route: tools/run-host.sh, the supervisor, the client and the route's own process. */
const ALWAYS = [
    'conductor/tools/run-host.sh',
    'conductor/tools/run-host.ts',
    'conductor/tools/supervise.ts',
    'conductor/run-task.ts',
    'server/gateway/gateway.ts',
    'server/webclient/src/lite/runner.ts',
];

/** The route's file and those of the plans and tasks its legs name, asked of the code in `root` itself: a leg may take its plan from another route. */
export function routeFiles(root: string, route: string): string[] {
    const ask = `
        const { loadRoute, PLANS_DIR, REPO_ROOT } = { ...(await import(${JSON.stringify(join(root, 'conductor/lib/run-cli.ts'))})), REPO_ROOT: ${JSON.stringify(root)} };
        const { relative, resolve } = await import('node:path');
        const { def, path } = await loadRoute(${JSON.stringify(route)});
        const out = [path];
        for (const leg of def.legs) for (const s of leg.skip === undefined ? [leg, ...(leg.prep ?? [])] : [])
            out.push(s.plan !== undefined ? resolve(PLANS_DIR, s.plan + '.ts') : s.draft !== undefined ? resolve(s.draft)
                : resolve(PLANS_DIR, '../tasks', (typeof s.task === 'string' ? s.task : s.task.name) + '.ts'));
        console.log('FILES ' + JSON.stringify([...new Set(out)].map(f => relative(REPO_ROOT, f))));`;
    const r = spawnSync(process.execPath, ['-e', ask], { cwd: root, encoding: 'utf8' });
    const said = /^FILES (.*)$/m.exec(r.stdout)?.[1];
    if (!said)
        throw new Error(
            `the route ${route} does not load: ${/^error: (.*)$/m.exec(r.stderr)?.[1] ?? r.stderr.trim().slice(-500)}`,
        );
    return JSON.parse(said) as string[];
}

/** Every file of `hash` that a run of `entries` loads: by its imports, and the data files its code names. */
export function loadedFiles(root: string, hash: string, entries: readonly string[] = []): string[] {
    const files = new Set(lines(git(root, ['ls-tree', '-r', '--name-only', hash]).out));
    const folders = foldersOf(files);
    const [ts, tsx] = [new Bun.Transpiler({ loader: 'ts' }), new Bun.Transpiler({ loader: 'tsx' })];
    const seen = new Set<string>();
    // a draft or a script outside the repository is in no commit
    let queue = [...ALWAYS, ...entries].filter(f => files.has(f));
    while (queue.length) {
        const next = new Set<string>();
        for (const file of queue) {
            seen.add(file);
            if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
            const source = git(root, ['show', `${hash}:${file}`]).out;
            for (const { path } of (file.endsWith('x') ? tsx : ts).scanImports(source.replace(/^#!.*/, ''))) {
                const found = resolveImport(files, file, path);
                if (found) next.add(found);
                // a package kept in the repository: its package.json says which file, so all of them count
                const folder = `${posix.join(posix.dirname(file), path)}/`;
                if (found === undefined) for (const f of files) if (f.startsWith(folder)) seen.add(f);
            }
            for (const f of namedPaths(files, folders, file, source)) if (/\.(json|gz|bin)$/.test(f)) next.add(f);
        }
        queue = [...next].filter(f => !seen.has(f));
    }
    return [...seen].sort();
}

export interface Lacking {
    id: string;
    subject: string;
    /** Committed, in ms. */
    at: number;
    /** Of the files the run loads, those it changes. */
    files: string[];
    /** The commit of the hash that has its subject; the change differs, or this one is the later. */
    like?: string;
}
export interface Group {
    branch: string;
    tip: string;
    /** How many more branches have the newest of its commits. */
    others: number;
    commits: Lacking[];
}

interface Commit {
    id: string;
    authored: string;
    committed: number;
    subject: string;
}
const FORMAT = '--format=%H%x09%at%x09%ct%x09%s';
const commits = (out: string): Commit[] =>
    lines(out).map(l => {
        const [id, authored, committed, ...subject] = l.split('\t');
        return { id: id!, authored: authored!, committed: Number(committed) * 1000, subject: subject.join('\t') };
    });
/** A rebase, an amend and a cherry-pick keep both. */
const selfOf = (c: Commit): string => `${c.authored} ${c.subject}`;

/**
 * The commits of `root`'s branches that change one of `files` and are not in `hash`, by branch, the newest first. Merges are left out,
 * and what `hash` has already: the same change under another id, a change that can be taken out of its files as it stands, and an older
 * copy of a commit that came in after a rebase. Of several copies of one commit only the newest is told. `asOf` (ms) leaves out later commits.
 */
export function lacking(root: string, hash: string, files: readonly string[], asOf = Infinity): Group[] {
    const only = ['--', ...files];
    const found = commits(git(root, ['log', '--branches', '--no-merges', FORMAT, '--not', hash, ...only]).out).filter(
        c => c.committed <= asOf,
    );
    if (!found.length) return [];

    const inHash = commits(git(root, ['log', '--no-merges', FORMAT, hash]).out);
    const newestSelf = new Map<string, number>();
    for (const c of inHash) newestSelf.set(selfOf(c), Math.max(newestSelf.get(selfOf(c)) ?? 0, c.committed));
    const copies = new Map<string, Commit>();
    for (const c of found) {
        if ((newestSelf.get(selfOf(c)) ?? 0) >= c.committed) continue;
        if ((copies.get(selfOf(c))?.committed ?? 0) < c.committed) copies.set(selfOf(c), c);
    }
    const left = withoutContained(root, hash, files, [...copies.values()]);
    if (!left.length) return [];

    const bySubject = new Map(inHash.map(c => [c.subject, c.id]));
    const touched = new Map<string, string[]>();
    const names = git(root, [
        'log',
        '--no-walk',
        '--format=%x01%H',
        '--name-only',
        ...left.map(c => c.id),
        ...only,
    ]).out;
    for (const part of names.split('\x01').slice(1)) {
        const [id, ...paths] = lines(part);
        touched.set(id!, paths);
    }
    const branches = lines(
        git(root, ['for-each-ref', '--format=%(refname:short)%09%(objectname)', '--no-merged', hash, 'refs/heads']).out,
    ).map(l => {
        const [branch, tip] = l.split('\t');
        const has = new Set(lines(git(root, ['rev-list', '--no-merges', tip!, '--not', hash]).out));
        return { branch: branch!, tip: tip!, of: left.filter(c => has.has(c.id)) };
    });
    // a commit stands under the branch that has the fewest of them: the one it was made on, and not those it was merged into
    branches.sort((a, b) => a.of.length - b.of.length || a.branch.localeCompare(b.branch));
    const groups = new Map<string, Group>();
    for (const c of left) {
        const having = branches.filter(b => b.of.includes(c));
        const { branch, tip } = having[0]!;
        const group = groups.get(branch) ?? { branch, tip, others: having.length - 1, commits: [] };
        groups.set(branch, group);
        const { id, subject, committed: at } = c;
        group.commits.push({ id, subject, at, files: touched.get(id) ?? [], like: bySubject.get(subject) });
    }
    return [...groups.values()].sort((a, b) => b.commits[0]!.at - a.commits[0]!.at);
}

/** Those of `left` whose change to `files` is not in `hash`; the newest first. */
function withoutContained(root: string, hash: string, files: readonly string[], left: Commit[]): Commit[] {
    if (!left.length) return [];
    const only = ['--', ...files];
    const oldest = Math.min(...left.map(c => Number(c.authored)));
    const patchIds = (of: string[]) =>
        lines(
            git(root, ['patch-id', '--stable'], {
                input: git(root, ['log', '-p', '--no-merges', '--full-index', ...of, ...only]).out,
            }).out,
        ).map(l => l.split(' ') as [patch: string, id: string]);
    const has = new Set(patchIds([`--since=${oldest}`, hash]).map(([patch]) => patch));
    const same = new Set(
        patchIds(['--no-walk', ...left.map(c => c.id)])
            .filter(([patch]) => has.has(patch))
            .map(([, id]) => id),
    );
    const dir = mkdtempSync(join(tmpdir(), 'start-check-'));
    try {
        // the files alone: git reads the whole index for each patch
        const index = join(dir, 'index');
        const input = git(root, ['ls-tree', hash, ...only]).out;
        git(root, ['update-index', '--index-info'], { input, index });
        return left
            .filter(c => !same.has(c.id))
            .filter(c => {
                const patch = git(root, ['show', '--format=', '--binary', '--full-index', c.id, ...only], {
                    input: '',
                }).out;
                const r = spawnSync('git', ['-C', root, 'apply', '--cached', '--check', '-R'], {
                    input: Buffer.from(patch, 'latin1'),
                    env: { ...process.env, GIT_INDEX_FILE: index },
                });
                return r.status !== 0;
            })
            .sort((a, b) => b.committed - a.committed);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

export interface Waived {
    commit: string;
    subject: string;
    branch: string;
    reason: string;
}

/**
 * Sorts `groups` by the waivers of `text`, one a line: `<commit> <reason>`, `<branch>@<its tip> <reason>` or `before <time> <reason>`.
 * A branch is named with its tip as the list prints it, so a commit that comes to it later is told again. Throws at a line that waives
 * nothing: it is a slip, or out of date. `earlier` are the waivers of this bot's starts before, which hold for the same commits.
 */
export function waive(
    groups: readonly Group[],
    text: string,
    earlier: readonly Waived[] = [],
): { open: Group[]; waived: Waived[] } {
    const reasons = new Map(earlier.map(w => [w.commit, w.reason]));
    for (const line of text.split('\n').map(l => l.trim())) {
        if (!line || line.startsWith('#')) continue;
        const [, before, at, what, reason] = /^(?:(before)\s+(\S+)|(\S+))\s+(\S.*)$/.exec(line) ?? [];
        if (!reason) throw new Error(`a waiver without a reason: ${line}`);
        const limit = before ? Date.parse(at!) : 0;
        if (Number.isNaN(limit)) throw new Error(`no time: ${line}`);
        const meant = groups.flatMap(g => {
            if (before) return g.commits.filter(c => c.at < limit);
            const [branch, tip = ''] = what!.split(/@(?=[0-9a-f]+$)/);
            if (branch === g.branch && tip.length >= 7 && g.tip.startsWith(tip)) return g.commits;
            return /^[0-9a-f]{7,40}$/.test(what!) ? g.commits.filter(c => c.id.startsWith(what!)) : [];
        });
        if (!meant.length) throw new Error(`waives nothing on the list (a branch needs its tip, as listed): ${line}`);
        // a line that names less stands over one that names more
        for (const c of meant) if (!before || !reasons.has(c.id)) reasons.set(c.id, reason);
    }
    const waived = groups.flatMap(g =>
        g.commits
            .filter(c => reasons.has(c.id))
            .map(c => ({ commit: c.id, subject: c.subject, branch: g.branch, reason: reasons.get(c.id)! })),
    );
    const open = groups
        .map(g => ({ ...g, commits: g.commits.filter(c => !reasons.has(c.id)) }))
        .filter(g => g.commits.length);
    return { open, waived };
}

const short = (id: string): string => id.slice(0, 9);
/** The list as a person reads it. */
export function listed(groups: readonly Group[]): string {
    return groups
        .map(g => {
            const others = g.others ? ` (and ${g.others} more)` : '';
            const rows = g.commits.map(c => {
                const names = c.files.map(f => posix.basename(f));
                const files = [...names.slice(0, 3), ...(names.length > 3 ? [`${names.length - 3} more`] : [])];
                const like = c.like ? ` [the hash has ${short(c.like)} of this name]` : '';
                const when = new Date(c.at).toISOString().slice(0, 16);
                return `  ${short(c.id)} ${when}Z ${c.subject.slice(0, 100)}${like}\n      ${files.join(', ')}`;
            });
            return [`${g.branch}@${short(g.tip)}${others}`, ...rows].join('\n');
        })
        .join('\n');
}

/** What a public start leaves in conductor/runs/<bot>/start-checks.ndjson, one line each. */
export interface StartRecord {
    at: string;
    hash: string;
    work: string;
    source: string;
    /** How many files the run loads. */
    files: number;
    waived: Waived[];
}
export const START_RECORDS = 'start-checks.ndjson';

/** Whether a public start goes on: refused while a commit is `open`, neither in the hash nor waived. By its type a start has no record before it has dealt with the refusal. */
export const decided = (check: {
    open: readonly Group[];
    record: StartRecord;
}): { refused: string } | { refused: null; record: StartRecord } =>
    check.open.length
        ? {
              refused: `${listed(check.open)}\nnot started: these commits change files the run loads. Take each in, or waive it in a file for --waive`,
          }
        : { refused: null, record: check.record };

/** The files the run in `root` loads, what they lack, and that sorted by the waivers. `work` is a route, or a script's path. */
export function startCheck(
    root: string,
    kind: '--route' | '--script',
    work: string,
    given: { waivers?: string; dir?: string; asOf?: number } = {},
): { open: Group[]; record: StartRecord } {
    const [hash, source] = [headOf(root), sourceOf(root)];
    if (!git(source, ['cat-file', '-e', `${hash}^{commit}`], { mayFail: true }).ok)
        throw new Error(`${source} does not know ${short(hash)}, so nothing says what it lacks`);
    const entries = kind === '--route' ? routeFiles(root, work) : [posix.relative(root, work)];
    const files = loadedFiles(root, hash, entries);
    const changed = lines(git(root, ['diff', '--name-only', 'HEAD', '--', ...files]).out);
    if (changed.length) throw new Error(`changed and not committed, so no hash says what plays: ${changed.join(', ')}`);
    const records = given.dir ? join(given.dir, START_RECORDS) : '';
    const earlier = existsSync(records)
        ? lines(readFileSync(records, 'utf8'))
              .map(l => JSON.parse(l) as StartRecord)
              .filter(r => r.work === work)
              .flatMap(r => r.waived)
        : [];
    const { open, waived } = waive(lacking(source, hash, files, given.asOf), given.waivers ?? '', earlier);
    return { open, record: { at: new Date().toISOString(), hash, work, source, files: files.length, waived } };
}
