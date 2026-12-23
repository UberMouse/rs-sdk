// A heavy tool waits its turn by itself: tools/onetest.sh, which runs one at a time on this machine.
import { join } from 'node:path';

/** Returns at once inside onetest.sh; else runs this same command through it and exits as that did. */
export function inTurn(label: string): void {
    if (process.env.RS_ONETEST_HELD) return;
    const script = join(import.meta.dir, '..', 'onetest.sh');
    const run = Bun.spawnSync([script, label, process.execPath, ...process.argv.slice(1)], {
        stdout: 'inherit',
        stderr: 'inherit',
    });
    process.exit(run.exitCode ?? 1);
}
