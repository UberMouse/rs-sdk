// Every leg of a route from every place another leg, a stop or a death can leave the bot (test/anywhere.ts says how and what it
// does not see): what goes wrong there and not from Lumbridge, a line a leg and fault. No server.
//
//   bun conductor/tools/leg-starts.ts [--leg <regex>]
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import { fail, parseCli } from '../lib/util';
import { anywhere } from '../test/anywhere';

const usage = 'usage: bun conductor/tools/leg-starts.ts [--leg <regex>]';
const { values, positionals } = parseCli({ leg: { type: 'string', default: '' } }, usage);
if (positionals.length) fail(usage, 2);
const only = new RegExp(values.leg);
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
