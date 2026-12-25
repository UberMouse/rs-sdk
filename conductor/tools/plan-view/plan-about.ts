// Prints what a leg says of itself as JSON, for the "right now" panel: what its `until` waits for, and for a Slayer plan the
// spots it fights at. A process of its own, as importing the route takes every plan and task with it (450 MB, 3 s), which the
// viewer must not keep. It imports from the checkout the run plays in, so the figures are those of the build that plays.
//
//   bun conductor/tools/plan-view/plan-about.ts <checkout> <leg, or <leg>/<prep>, or ''> <plan file, or ''> '<reads, JSON>'
//
// `reads` is what the run last logged its `until` read (`planReads`). The plan's own `until` comes first; the leg's
// stands in for one that is absent or says no goal.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { goalsOf, type PlanAbout } from '../../lib/now/goals';
import { methodRateOf } from '../../lib/method-rate';
import type { PlanDef, Predicate } from '../../lib/plan';
import type { RouteDef } from '../../lib/route';
import type { SlayerSpot } from '../../lib/slayer/spots';

const [root = '.', named = '', file = '', logged = '{}'] = process.argv.slice(2);
const conductor = join(resolve(root), 'conductor');
const reads = JSON.parse(logged) as Record<string, unknown>;

const [leg, prep] = named.split('/');
const routeFile = join(conductor, 'routes/ironman.ts');
const route = leg && existsSync(routeFile) ? ((await import(routeFile)) as { default: RouteDef }).default : undefined;
const legDef = route?.legs.find(l => l.name === leg);
const spec = prep ? legDef?.prep?.find(p => p.name === prep) : legDef;

const plan =
    file && existsSync(file) ? ((await import(file)) as { default: PlanDef; spec?: { spots?: SlayerSpot[] } }) : null;
const goals = (until: Predicate | undefined) => (until ? goalsOf(until, reads) : []);
const own = goals(plan?.default.until);
const wayOf = ({ area: { x, z, radius: r }, way }: SlayerSpot) =>
    [way?.zone, way?.behind].some(b => b && x - r >= b.minX && x + r <= b.maxX && z - r >= b.minZ && z + r <= b.maxZ)
        ? 'past'
        : 'ahead';
const rate = methodRateOf(plan?.default.method, plan?.default.rateSkill);
const about: PlanAbout = {
    goals: own.length ? own : goals(spec?.until),
    spots: (plan?.spec?.spots ?? []).map(s => ({
        key: s.key,
        target: s.target,
        x: s.area.x,
        z: s.area.z,
        level: s.area.level ?? 0,
        radius: s.area.radius,
        food: s.food.min,
        // The way out is made on the food kept, so a flicked fight keeps all of it too (rules.ts, `baseFood`).
        reserve: s.quest !== undefined || s.toll !== undefined,
        ...(s.toll && { toll: true as const }),
        ...(s.swarm && { swarm: true as const }),
        ladder: s.ladder !== undefined,
        ...(s.way && { way: wayOf(s) }),
    })),
    quests: {},
    ...(rate && { methodRate: rate }),
};
const quests = join(conductor, 'lib/quests.ts');
if (existsSync(quests)) {
    const { QUESTS } = (await import(quests)) as { QUESTS: Record<string, { name: string }> };
    for (const g of about.goals) if (g.kind === 'quest') about.quests[g.name] = QUESTS[g.name]?.name ?? g.name;
}
console.log(JSON.stringify(about));
