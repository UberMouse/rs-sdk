// Has the kernel kill our own test work before a real run, when the machine runs out of memory: raises `oom_score_adj` of
// one agents' session's processes (which ones, and to what: lib/oom-scores.ts). A user may raise a score, not lower one
// under 0, so a run is put last by putting the others first. It changes that number alone; it stops nothing.
//
//   bun conductor/tools/oom-scores.ts --session <id> --under <folder>... [--not <text>]... [--dry-run]
//
// Loops until it is stopped (SIGTERM to its pid), a look every 5 s, and prints each process it raises.
import { readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { sleep } from '../lib/env';
import { type Ours, scoreFor } from '../lib/oom-scores';
import { fail, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/oom-scores.ts --session <id> --under <folder>... [--not <text>]... [--dry-run]\n' +
    'each folder with an --under of its own';
const { values: flags } = parseCli(
    {
        session: { type: 'string' },
        under: { type: 'string', multiple: true },
        not: { type: 'string', multiple: true },
        'dry-run': { type: 'boolean' },
    },
    usage,
);
if (!flags.session || !flags.under?.length) fail(usage, 2);
const ours: Ours = {
    session: flags.session,
    under: flags.under.map(u => u.replace(/\/$/, '')),
    not: flags.not ?? [],
};

function pass(): void {
    for (const pid of readdirSync('/proc').filter(d => /^\d+$/.test(d))) {
        try {
            const cwd = readlinkSync(`/proc/${pid}/cwd`);
            const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').slice(0, -1);
            const session = /(?:^|\0)CLAUDE_CODE_SESSION_ID=([^\0]*)/.exec(
                readFileSync(`/proc/${pid}/environ`, 'utf8'),
            );
            const score = scoreFor({ argv, cwd, session: session?.[1] }, ours);
            const now = Number(readFileSync(`/proc/${pid}/oom_score_adj`, 'utf8'));
            if (score === null || now >= score) continue;
            if (!flags['dry-run']) writeFileSync(`/proc/${pid}/oom_score_adj`, String(score));
            const what = argv.map(a => ours.under.reduce((t, u) => t.replace(`${u}/`, ''), a)).join(' ');
            console.log(`${new Date().toISOString()} ${pid} ${now} -> ${score} ${what.slice(0, 160)}`);
        } catch {
            // it ended meanwhile, or is another user's
        }
    }
}

for (pass(); !flags['dry-run']; pass()) await sleep(5_000);
