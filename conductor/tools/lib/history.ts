// What the retrospective's tools over past runs share: every account's run directories across checkouts, and the
// --since / --against / --root arguments.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { fail } from '../../lib/util';

/** The directories in `dir`; none when it is not there. */
const dirsIn = (dir: string) =>
    existsSync(dir)
        ? readdirSync(dir)
              .map(name => join(dir, name))
              .filter(d => statSync(d).isDirectory())
        : [];

/**
 * Each bot's run directory under `root`, its worktrees and .durable-state/worktree-runs; integration bots (`it*`) left
 * out. A log copied between checkouts shows up in both, under the same bot and name.
 */
export function botRunDirs(root: string): { bot: string; dir: string }[] {
    // Each holds a directory per bot; an archived worktree's runs are <worktree>/<bot>/.
    const runDirs = [
        join(root, 'conductor/runs'),
        ...dirsIn(join(root, '.claude/worktrees')).map(d => join(d, 'conductor/runs')),
        ...dirsIn(join(root, '.durable-state/worktree-runs')),
    ];
    return runDirs
        .flatMap(dirsIn)
        .map(dir => ({ bot: dir.slice(dir.lastIndexOf('/') + 1), dir }))
        .filter(d => !/^it[0-9a-z]{10}$/.test(d.bot));
}

/** The ms stamp a run's log and recording names start with, or undefined for another file. */
export function runStamp(name: string): number | undefined {
    const m = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z-/.exec(name);
    return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : undefined;
}

/** The parsed `--since`, `--against` and `--root` of a tool comparing a window with an earlier one; bad ones exit 2. */
export function windowArgs(values: { since?: string; against?: string; root?: string }, usage: string) {
    const time = (flag: 'since' | 'against') => {
        const text = values[flag];
        const t = text === undefined ? undefined : Date.parse(text);
        if (Number.isNaN(t)) fail(`bad --${flag} "${text}": expected an ISO time`, 2);
        return t;
    };
    const since = time('since');
    const against = time('against');
    if (against !== undefined && !(since !== undefined && against < since)) {
        fail(`--against needs a later --since\n${usage}`, 2);
    }
    return { since, against, root: values.root === undefined ? REPO_ROOT : resolve(values.root) };
}
