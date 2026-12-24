// Prints the Iron Man route's legs in order as JSON, for the split timer. A process of its own, as importing the route takes
// every plan and task with it (450 MB, 3 s), which the viewer must not keep.
//
//   bun conductor/tools/plan-view/route-legs.ts <checkout>
import { join, resolve } from 'node:path';
import type { RouteDef } from '../../lib/route';

const file = join(resolve(process.argv[2] ?? '.'), 'conductor/routes/ironman.ts');
const route = ((await import(file)) as { default: RouteDef }).default;
console.log(JSON.stringify(route.legs.map(l => l.name)));
