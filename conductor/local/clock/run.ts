// The first import of run-task.ts: puts the run on its bot's stack's clock when that stack is a fast one (`up.sh
// --fast`), before run-task's other imports. On any other server it does nothing, so it reads the arguments itself
// rather than load the real parser. What is imported here (the SDK comes with lib/instance) loads in real time: none
// of it may keep a time or a timer function at load.
import { existsSync, readFileSync } from 'node:fs';
import { join as joinPath, resolve } from 'node:path';
import { loadFloorModel } from '../../lib/floor-check';
import { join } from './join';
import { clockOfServer } from './stack';

const BOTS = resolve(import.meta.dir, '../../../bots');
const envFile = process.argv
    .slice(2)
    .filter(a => /^\w+$/.test(a))
    .map(name => joinPath(BOTS, name, 'bot.env'))
    .find(existsSync);
if (envFile && !process.argv.includes('--list')) {
    const server = /^\s*SERVER=(\S+)/m.exec(readFileSync(envFile, 'utf8'))?.[1];
    const file = clockOfServer(server);
    if (file) {
        // Time does not wait for an import: what a run would load halfway loads here, while the world still stands.
        // A failure is the floor check's to report, at the end of the run.
        await loadFloorModel().catch(() => {});
        await join(file, 'run');
    }
}
