// Says which agent session a bot's supervised run wakes on a finding, and tries it.
//
//   bun conductor/tools/wake.ts <bot>            this session, from now on; it gets a message that says so
//   bun conductor/tools/wake.ts <bot> --show     who it is
//
// supervise.ts and run-host.ts do the first by themselves when an agent starts them: this is for a session that takes over a
// run of run-host.ts, or one a person started. A plain supervise.ts of another session is refused: it can wake that one alone.
// Lines that wake: lib/wake.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runsDir } from '../lib/run-cli';
import { pidAlive, readCmdline } from '../lib/run-logs';
import { fail, parseCli } from '../lib/util';
import { cannotWake, ownSession, setWakeTarget, wake, wakeOwner, wakeTarget } from './lib/wake';

const usage = 'usage: bun conductor/tools/wake.ts <bot> [--show]';
const { values, positionals } = parseCli({ show: { type: 'boolean' } }, usage);
const [bot] = positionals;
if (!bot) fail(usage, 2);
const dir = runsDir(bot);
/** The environment the running supervisor was started with; null when it can't be read, `{}` where none runs. */
function supervisorEnv(): Record<string, string> | null {
    let pid = 0;
    try {
        pid = Number(readFileSync(join(dir, 'supervise.pid'), 'utf8'));
    } catch {
        // none has run
    }
    if (!(pid > 0 && pidAlive(pid) && readCmdline(pid)?.includes('supervise.ts'))) return {};
    try {
        const pairs = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
        return Object.fromEntries(pairs.map(p => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
    } catch {
        return null;
    }
}
if (values.show) {
    console.log(wakeTarget(dir) ?? `nobody: a finding of ${bot} is only in its supervise.log`);
    process.exit(0);
}
const session = ownSession();
if (!session) fail('no agent session started this shell, so there is none to wake');
const refused = cannotWake(session, supervisorEnv());
if (refused)
    fail(
        `nothing is changed: ${refused}. Stop the supervisor and start it again from this session, or run the bot under tools/run-host.ts`,
    );
setWakeTarget(dir, session, wakeOwner(dir));
const why = await wake(session, bot, `Findings of the run of ${bot} come to you from now on. Nothing to do.`);
if (why) fail(`written, but the message was not taken: ${why}`);
console.log(`${session} is woken by the run of ${bot}`);
