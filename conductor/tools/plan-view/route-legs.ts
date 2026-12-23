// Prints the Iron Man route's parts and their legs as JSON, for the split timer. A process of its own, as importing the
// route takes every plan and task with it (450 MB, 3 s), which the viewer must not keep.
//
//   bun conductor/tools/plan-view/route-legs.ts <checkout>
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RouteDef } from '../../lib/route';
import type { RoutePart } from './splits';

const dir = join(resolve(process.argv[2] ?? '.'), 'conductor/routes');
const load = async (file: string) => ((await import(join(dir, file))) as { default: RouteDef }).default;
const whole = new Set((await load('ironman.ts')).legs.map(l => l.name));
const parts: RoutePart[] = [];
for (const file of readdirSync(dir)
    .filter(f => /^ironman-\d+-.*\.ts$/.test(f))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const route = await load(file);
    parts.push({ name: route.name, legs: route.legs.map(l => l.name).filter(l => whole.has(l)) });
}
console.log(JSON.stringify(parts));
