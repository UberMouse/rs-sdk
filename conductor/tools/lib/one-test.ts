// A heavy tool waits its turn by itself: tools/onetest.sh, which runs one at a time on this machine.
import { join } from 'node:path';

const SCRIPT = join(import.meta.dir, '..', 'onetest.sh');

/**
 * Returns at once inside onetest.sh, or inside a build slot (the queue comes before the slot: to wait for it with the slot
 * held is a deadlock); else runs this same command through it and exits as that did. Killed, it takes that run along.
 */
export async function inTurn(label: string): Promise<void> {
    if (process.env.RS_ONETEST_HELD || process.env.KX_BUILD_SLOT_HELD) return;
    // Its own process group: a signal to it reaches the script and whatever the script started.
    const run = Bun.spawn([SCRIPT, label, process.execPath, ...process.argv.slice(1)], {
        stdio: ['inherit', 'inherit', 'inherit'],
        env: { ...process.env, ONETEST_FOR: String(process.pid) },
        detached: true,
    });
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
        process.on(signal, () => {
            try {
                process.kill(-run.pid, signal);
            } catch {
                // it has ended by itself
            }
        });
    const code = await run.exited;
    process.exit(code);
}
