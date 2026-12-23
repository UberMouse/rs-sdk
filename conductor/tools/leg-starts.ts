// Every leg of a route from every place another leg, a stop or a death can leave the bot (test/anywhere.ts says how and what it
// does not see): what goes wrong there and not from Lumbridge, a line a leg and fault. No server.
//
//   bun conductor/tools/leg-starts.ts [--leg <regex>]
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { fail } from '../lib/util';
import { anywhere } from '../test/anywhere';

const at = process.argv.indexOf('--leg');
if (at < 0 && process.argv.length > 2) fail('usage: leg-starts.ts [--leg <regex>]');
const only = new RegExp(at < 0 ? '' : (process.argv[at + 1] ?? ''));
const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const matrix = anywhere(def, plans);
const found = new Map<string, Set<string>>();
let played = 0;
for (const a of matrix.accounts())
    for (const leg of matrix.legs) {
        if (!only.test(leg.name)) continue;
        const wrong = matrix.start(leg, a);
        if (wrong !== null) played++;
        if (!wrong) continue;
        const key = `${wrong.leg}: ${wrong.why}`;
        found.set(key, (found.get(key) ?? new Set()).add(`${wrong.from.join(',')} (${wrong.left})`));
    }
for (const [what, from] of found) console.log(`${what}\n    from ${[...from].join('; ')}`);
console.log(`${played} starts, ${[...found.values()].reduce((n, s) => n + s.size, 0)} wrong`);
