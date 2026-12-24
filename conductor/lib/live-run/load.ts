// What run-task.ts is to run, loaded and linted before anything touches the bot. What does not load, or would fail on its own shape,
// ends the process here with a RESULT and exit 2.
import { loadTask, taskNames } from '../catalog';
import type { RouteDef } from '../route';
import { lintRoute, loadPlan, loadRoute, loadRoutePlans } from '../run-cli';
import type { TaskDef } from '../task';
import { errMessage } from '../util';
import { type LoadedPlan, type RouteRun, type RunSession, warn } from './session';

export type Job = { task: TaskDef } | { plan: LoadedPlan } | { route: RouteRun };

const refuse = (session: RunSession, reason: string): never => {
    warn(reason);
    return session.bail(reason, 2);
};

/** The route and every plan its legs name, linted. */
async function loadRouteRun(session: RunSession, file: string): Promise<RouteRun> {
    const { args } = session;
    let def: RouteDef;
    try {
        ({ def } = await loadRoute(file));
    } catch (e) {
        return refuse(session, errMessage(e));
    }
    const { plans, errors: loadErrors } = await loadRoutePlans(def);
    const run: RouteRun = { def, plans, soFar: null, leg: null, result: null };
    session.route = run;
    const say = (line: string) => warn(`route ${def.name}: ${line}`);
    loadErrors.forEach(say);
    const { errors, warnings } = lintRoute(def, plans, { live: !args.check });
    warnings.forEach(say);
    if (args.from !== undefined && !def.legs.some(l => l.name === args.from))
        errors.push(`--from: no leg "${args.from}"; legs: ${def.legs.map(l => l.name).join(', ')}`);
    if (errors.length) {
        errors.forEach(say);
        session.bail(`route ${def.name} refused: ${errors.join('; ')}`, 2);
    }
    return run;
}

/** What to run: a catalog task, a plan or a route. */
export async function loadJob(session: RunSession): Promise<Job> {
    const { route, plan, task } = session.args;
    if (route !== undefined) return { route: await loadRouteRun(session, route) };
    if (plan !== null) {
        try {
            session.plan = await loadPlan(plan);
        } catch (e) {
            return refuse(session, errMessage(e));
        }
        return { plan: session.plan };
    }
    try {
        return { task: await loadTask(task) };
    } catch (e) {
        return refuse(session, `no task "${task}" (${errMessage(e)}). Known: ${taskNames().join(', ')}`);
    }
}
