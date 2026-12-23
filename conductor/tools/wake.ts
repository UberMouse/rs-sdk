// Says which agent session a bot's supervised run wakes on a finding, and tries it.
//
//   bun conductor/tools/wake.ts <bot>            this session, from now on; it gets a message that says so
//   bun conductor/tools/wake.ts <bot> --show     who it is
//
// supervise.ts and run-host.ts do the first by themselves when an agent starts them: this is for a session that takes a
// running bot over. Lines that wake: lib/wake.ts.
import { runsDir } from '../lib/run-cli';
import { fail, parseCli } from '../lib/util';
import { ownSession, setWakeTarget, wake, wakeTarget } from './lib/wake';

const usage = 'usage: bun conductor/tools/wake.ts <bot> [--show]';
const { values, positionals } = parseCli({ show: { type: 'boolean' } }, usage);
const [bot] = positionals;
if (!bot) fail(usage, 2);
const dir = runsDir(bot);
if (values.show) {
    console.log(wakeTarget(dir) ?? `nobody: a finding of ${bot} is only in its supervise.log`);
    process.exit(0);
}
const session = ownSession();
if (!session) fail('no agent session started this shell, so there is none to wake');
setWakeTarget(dir, session);
const why = await wake(session, bot, `Findings of the run of ${bot} come to you from now on. Nothing to do.`);
if (why) fail(`written, but the message was not taken: ${why}`);
console.log(`${session} is woken by the run of ${bot}`);
