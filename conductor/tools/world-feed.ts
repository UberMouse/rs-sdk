// Counts the players in the areas a plan asks about, beside a run on a server elsewhere (lib/crowd-feed.ts has the file and the rules):
//
//   bun conductor/tools/world-feed.ts <bot>
//
// run-task.ts starts it for a plan or a route on such a server and it ends when its standard input closes, that is with the run however
// the run ends. It asks for one thing, the `/playerpositions` that the server's public map page reads every 1.5 s, once a minute at most;
// names are dropped as the answer is read. Several of them ask no more often than one: they share the server's file. RS_WORLD_FEED=off
// keeps it from starting.
import { runWorldFeed, worldFeedPath } from '../lib/crowd-feed';
import { loadBotEnvOrFail } from '../lib/env';
import { fail } from '../lib/util';
import { SLAYER_CROWD_AREAS } from '../lib/slayer/spots';
import { isLocalServer } from '../../sdk/runner';

const bot = process.argv[2];
if (!bot || process.argv.length > 3) fail('usage: bun conductor/tools/world-feed.ts <bot>', 2);
const env = loadBotEnvOrFail(bot);
if (isLocalServer(env.server)) fail(`${bot} plays on a server of ours: there is no feed to read`, 2);

const stop = new AbortController();
for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(name, () => stop.abort());
process.stdin.on('close', () => stop.abort()).resume();
await runWorldFeed({
    origin: env.webOrigin,
    server: env.server,
    path: worldFeedPath(env.server),
    areas: SLAYER_CROWD_AREAS,
    log: msg => console.error(msg),
    signal: stop.signal,
    sleep: ms =>
        new Promise(resolve => {
            const done = () => {
                clearTimeout(timer);
                stop.signal.removeEventListener('abort', done);
                resolve();
            };
            const timer = setTimeout(done, ms);
            stop.signal.addEventListener('abort', done);
        }),
});
process.exit(0);
