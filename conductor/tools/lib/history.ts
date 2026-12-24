// What the retrospective's tools over past runs share: every account's run directories across checkouts, and the
// --since / --against / --root arguments.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fail } from '../../lib/util';
import { rootArg, timeArg } from './args';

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

/** The parsed `--since`, `--against` and `--root` of a tool comparing a window with an earlier one; bad ones exit 2. */
export function windowArgs(values: { since?: string; against?: string; root?: string }, usage: string) {
    const since = timeArg(values, 'since', undefined, usage);
    const against = timeArg(values, 'against', undefined, usage);
    if (against !== undefined && !(since !== undefined && against < since)) {
        fail(`--against needs a later --since\n${usage}`, 2);
    }
    return { since, against, root: rootArg(values) };
}
