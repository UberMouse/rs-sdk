// What a run lacks before it starts on the public server: the commits of any local branch that change a file its route loads and are
// not in the hash checked out here. tools/run-host.ts asks the same at such a start; this shows it before.
//
//   bun conductor/tools/start-check.ts --route <r> | --script <file> [--waive <file>] [--checkout <dir>] [--as-of <time>]
//
// Exits 1 while a commit is neither in the hash nor waived. `--waive` names a file with one waiver a line: `<commit> <reason>`,
// `<branch>@<tip> <reason>` as listed, or `before <time> <reason>`. `--as-of` leaves out what was committed later: it says what an old
// start would have been told, with `--checkout` a checkout of its hash.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { errMessage, fail, parseCli } from '../lib/util';
import { listed, startCheck } from './lib/start-check';

const usage =
    'usage: bun conductor/tools/start-check.ts --route <r> | --script <file> [--waive <file>] [--checkout <dir>] [--as-of <time>]';
const string = { type: 'string' } as const;
const { values: flags } = parseCli(
    { route: string, script: string, waive: string, checkout: string, 'as-of': string },
    usage,
);
const work = flags.route ?? (flags.script && resolve(flags.script));
if (!work || (flags.route && flags.script)) fail(usage, 2);
const asOf = flags['as-of'] === undefined ? undefined : Date.parse(flags['as-of']);
if (Number.isNaN(asOf)) fail(`no time: ${flags['as-of']}`, 2);
try {
    const { open, record } = startCheck(
        resolve(flags.checkout ?? REPO_ROOT),
        flags.route ? '--route' : '--script',
        work,
        {
            waivers: flags.waive && readFileSync(flags.waive, 'utf8'),
            asOf,
        },
    );
    const count = open.reduce((n, g) => n + g.commits.length, 0);
    if (count) console.log(listed(open));
    console.log(
        `${record.hash.slice(0, 9)} ${work}: ${record.files} files loaded, ${count} commits on ${open.length} branches neither in it nor waived, ${record.waived.length} waived`,
    );
    process.exit(count ? 1 : 0);
} catch (e) {
    fail(errMessage(e), 2);
}
