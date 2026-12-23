// Which of an agents' session's processes should be killed before a real run when memory is short (tools/oom-scores.ts).
import { basename } from 'node:path';

export interface Proc {
    argv: readonly string[];
    cwd: string;
    /** CLAUDE_CODE_SESSION_ID of its environment. */
    session: string | undefined;
}

export interface Ours {
    /** Only processes that carry this session's id: another session's are never touched. */
    session: string;
    /** Only those that work under this folder. */
    under: string;
    /** Never one whose folder or arguments name any of these. */
    not: readonly string[];
}

/** Test runs, type checks, lint and replays: work that is only started again. */
export const REPEATABLE = 800;
/** The game servers and bots of our test instances. */
export const TEST_BOTS = 400;

const CHECKERS =
    /^(tsc|tsgo|oxlint|typecheck\.ts|replay\.ts|leg-replay\.ts|watchdog-replay\.ts|openloop\.ts|table\.ts)$/;
const BOTS = /^(app\.ts|gateway\.ts|runner\.ts|supervise\.ts|run-task\.ts)$/;

/** The score a process should have; null for one that is not ours to touch, or is neither. */
export function scoreFor(p: Proc, ours: Ours): number | null {
    if (p.session !== ours.session || !p.cwd.startsWith(`${ours.under}/`)) return null;
    if (ours.not.some(n => p.cwd.includes(n) || p.argv.some(a => a.includes(n)))) return null;
    const names = p.argv.map(a => basename(a));
    // a shell's arguments can name anything
    if (!/^(bun|node|tsc|tsgo|oxlint)$/.test(names[0] ?? '')) return null;
    if (names[0] === 'bun' && p.argv[1] === 'test') return REPEATABLE;
    // the program, behind `--preload <file>` or `run`
    const at = names.findIndex((n, i) => i > 0 && !n.startsWith('-') && n !== 'run' && p.argv[i - 1] !== '--preload');
    const program = names[at] ?? '';
    if (CHECKERS.test(names[0]!) || CHECKERS.test(program)) return REPEATABLE;
    return BOTS.test(program) ? TEST_BOTS : null;
}
