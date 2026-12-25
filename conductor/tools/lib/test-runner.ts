// Runs test files for a check: in shards, each with a place of its own in the queue (tools/onetest.sh) and so with a
// build slot of its own. The queue lets as many run side by side as the machine has room for, and other jobs in between.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Shard } from './test-shards';
import type { FileRun } from './test-shard';

/** Shards of one check that wait or run at a time: more would only crowd the queue (it lets four run beside it). */
const AT_ONCE = 4;

/** A shard that needs more seldom finds its room at once. */
const LARGE_MB = 3000;

/** A check that could not be made: it says why in a line, and nothing of it is kept. */
export class Refusal extends Error {}

/** A job of the queue for which ONETEST_REFUSED names `file` did not start: throws what onetest.sh wrote there. */
export function throwIfRefused(file: string): void {
    if (!existsSync(file)) return;
    const why = readFileSync(file, 'utf8').trim();
    rmSync(file);
    throw new Refusal(`nothing is kept, a job did not start: ${why}`);
}

export interface RunnerOptions {
    root: string;
    /** Where the figures go; undefined: none are kept. */
    figures: string | undefined;
    /** Where the passes are kept (kept.ts); undefined: the tests run without a trace. */
    kept?: string;
    label: string;
    first: boolean;
    /** This process has a place already: one after another, here. */
    held: boolean;
    env: Record<string, string>;
    /** Told as each shard ends: the files that ran, and those whose process never said anything. */
    onShard(runs: FileRun[], died: string[], seconds: number): void;
}

const readRuns = (report: string): FileRun[] =>
    existsSync(report)
        ? readFileSync(report, 'utf8')
              .split('\n')
              // the last line of a runner that was killed may be cut
              .filter(l => l.endsWith('}'))
              .map(l => JSON.parse(l) as FileRun)
        : [];

export async function runShards(shards: readonly Shard[], o: RunnerOptions): Promise<void> {
    const scratch = mkdtempSync(join(tmpdir(), 'rs-check-'));
    const jobs = shards.map((shard, i) => ({ shard, report: join(scratch, `${i}.ndjson`) }));
    // those that may wait long for their memory wait beside the others, not in the place of one
    const large = o.held ? [] : jobs.filter(j => j.shard.needMb >= LARGE_MB);
    const queue = jobs.filter(j => !large.includes(j));
    /** Set by the first shard the queue refused: no other is started, those that run are waited for. */
    let refusal: unknown;
    /** Half of them from the small end: the big shards may wait long for room, and the small ones need not. */
    const worker = async (_: unknown, n: number): Promise<void> => {
        const take = () => (n % 2 ? queue.pop() : queue.shift());
        for (let next = take(); next; next = take()) await run(next);
    };
    const run = async ({ shard, report }: (typeof jobs)[number]): Promise<void> => {
        if (refusal) return;
        const from = performance.now();
        const command = [
            process.execPath,
            join(import.meta.dir, 'test-shard.ts'),
            o.root,
            report,
            o.figures ?? '-',
            o.kept ?? '-',
        ];
        const child = Bun.spawn(
            [...(o.held ? [] : [join(import.meta.dir, '../onetest.sh'), o.label]), ...command, ...shard.tests],
            {
                cwd: o.root,
                stdout: 'ignore',
                stderr: 'inherit',
                env: {
                    ...process.env,
                    ...o.env,
                    ONETEST_NEED: String(shard.needMb),
                    ONETEST_FOR: String(process.pid),
                    ONETEST_REFUSED: `${report}.refused`,
                    ...(o.first && shard.needMb < LARGE_MB && { ONETEST_FIRST: '1' }),
                },
            },
        );
        await child.exited;
        try {
            throwIfRefused(`${report}.refused`);
        } catch (e) {
            refusal ??= e;
            return;
        }
        const runs = readRuns(report);
        const said = new Set(runs.map(r => r.file));
        o.onShard(
            runs,
            shard.tests.filter(t => !said.has(t)),
            (performance.now() - from) / 1000,
        );
    };
    try {
        await Promise.all([...large.map(run), ...Array.from({ length: o.held ? 1 : AT_ONCE }, worker)]);
        if (refusal) throw refusal;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
