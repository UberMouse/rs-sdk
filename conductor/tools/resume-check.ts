// Whether a plan knows where it is when it is started again and the client, too, so that the dialog and message history
// are gone. At each phase boundary its recorded runs went through (conductor/rehearse/resume.ts) it is started twice,
// with the history and without; a line per way in which the two choose a different first phase:
//   bun conductor/tools/resume-check.ts <plan> [--root <checkout with the runs>] [--runs <text in "bot date">]
//
// Lines where the plan ends without its history, though it goes on with it, come first: it is lost there. The others are
// to be read against the plan: a talk done twice may be harmless. The states are real; what follows the first choice is
// not played. A plan that reads the quest journal needs runs that opened it; without one it stops at that phase.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../lib/env';
import type { PlanDef } from '../lib/plan';
import { fail } from '../lib/util';
import { boundariesOf, firstOf } from '../rehearse/resume';

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { root: { type: 'string', default: REPO_ROOT }, runs: { type: 'string' } },
});
const name = positionals[0] ?? '';
if (!name) fail('usage: bun conductor/tools/resume-check.ts <plan> [--root <checkout>] [--runs <text>]', 2);
const { default: plan } = (await import(`${REPO_ROOT}/conductor/plans/${name}.ts`)) as { default: PlanDef };
const all = boundariesOf(resolve(values.root), name, r => !values.runs || r.includes(values.runs));
if (!all.length) fail(`no recorded boundaries for ${name} under ${values.root}`, 1);
const kinds = new Map<string, { n: number; lost: boolean; eg: string }>();
const ends = (first: string) => /^(kit, then )?ends /.test(first);
let same = 0;
for (const b of all) {
    const [first, knew] = [await firstOf(plan, b), await firstOf(plan, b, true)];
    if (first === knew) {
        same++;
        continue;
    }
    const kind = `${knew} -> ${first}`;
    const k = kinds.get(kind);
    if (k) {
        k.n++;
        continue;
    }
    const s = b.state;
    const pack = new Map<string, number>();
    for (const i of s.inventory) pack.set(i.name, (pack.get(i.name) ?? 0) + i.count);
    const holds = [...pack].map(([i, c]) => (c > 1 ? `${c} ${i}` : i)).join(', ');
    const at = `${s.player!.worldX},${s.player!.worldZ},${s.player!.level}`;
    kinds.set(kind, {
        n: 1,
        lost: ends(first) && !ends(knew),
        eg: `${b.run} after ${b.before}, before ${b.next}, at ${at} [${holds}]`,
    });
}
const rows = [...kinds].sort(([, a], [, b]) => Number(b.lost) - Number(a.lost) || b.n - a.n);
for (const [kind, { n, lost, eg }] of rows) console.log(`${lost ? 'LOST ' : ''}${n}x ${kind}\n     ${eg}`);
console.log(`${name}: ${same} of ${all.length} boundaries choose the same without the history`);
