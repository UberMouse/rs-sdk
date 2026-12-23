// The code this process runs: the commit checked out when it started, so that a result says on which build it was played.
import { REPO_ROOT } from './env';

/** Each git command gets this long; past it the build is `unknown`. */
const GIT_TIMEOUT_MS = 2_000;

/** `<hash>`, `<hash> dirty` when a tracked file differs from it (notes in .md files aside), or `unknown` without git. */
export function buildOf(root: string): string {
    try {
        const git = (...args: string[]) => {
            // No lock on the index (another command may want it), and never held up by a slow disk.
            const p = Bun.spawnSync(['git', '--no-optional-locks', ...args], {
                cwd: root,
                stderr: 'ignore',
                timeout: GIT_TIMEOUT_MS,
            });
            if (!p.success) throw new Error(`git ${args[0]} failed`);
            return p.stdout.toString().trim();
        };
        const hash = git('rev-parse', '--short=9', 'HEAD');
        const differs = git('status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude)*.md');
        return differs ? `${hash} dirty` : hash;
    } catch {
        return 'unknown';
    }
}

/** Read as the process loads its code: the checkout may move on while it runs. */
export const BUILD = buildOf(REPO_ROOT);
