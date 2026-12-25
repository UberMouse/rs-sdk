// Where a bot's run keeps its files. It loads next to nothing: the supervisor of a small run (tools/supervise.ts `--script`) reads
// these, and the modules that used to hold them bring in the whole game's data, 120 MB of it.
import { join } from 'node:path';
import { REPO_ROOT } from './env';

/** Where a bot's run logs, recordings and plan copies go. */
export const runsDir = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot);

/** Made (`touch`) by whoever has fixed code a `--go-on` route is to load: it ends `reload` before its next leg. */
export const reloadFile = (bot: string): string => join(runsDir(bot), 'route-reload');

export const routeFailuresPath = (bot: string): string => join(runsDir(bot), 'route-failures.json');

/** What the route's process says of itself (lib/route-status.ts). */
export const routeStatusPath = (bot: string): string => join(runsDir(bot), 'route-status.json');

/** The folders of the code a route loads. */
export const ROUTE_CODE_DIRS: readonly string[] = ['actions', 'core', 'lib', 'plans', 'routes', 'tasks'].map(d =>
    join(REPO_ROOT, 'conductor', d),
);
