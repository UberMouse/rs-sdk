// L2 of docs/setup-quality.md: a plan that names its training method (PlanDef.method) is held to the method's floor.
// At the end of the run the XP/h it made, over its game ticks, is set beside the floor wiki/world/methods.ts gives that
// method at the levels, tool and gear the run started with (the same figure `stats.ts --methods` prints per run). Under
// FLOOR_MIN_PCT of it is a warning in RESULT: the setup is worse than the method's own model, so look at the setup.
//
// Best effort, never a reason to fail a run: a method the model cannot rate (a worn item with no obj config, a level
// it lacks) gives `floorError` and no warning. The world model loads on the first call (a second or two).
import type { BotWorldState } from '../../sdk/types';
import type { Measured } from '../../wiki/world/methods';
import { errMessage, TICK_MS } from './util';

/** Game ticks in an hour (400 ms ticks). */
const TICKS_PER_HOUR = 3_600_000 / TICK_MS;

/** XP/h under this percentage of the floor is a warning. */
export const FLOOR_MIN_PCT = 70;
/** A run shorter than this many game ticks (20 game minutes) is too short to rate: the first cycle's start-up dominates. */
export const FLOOR_MIN_TICKS = 3000;

export interface FloorCheck {
    method: string;
    skill: string;
    /** The run's XP/h in the method's skill, over its game ticks. */
    xpPerHour: number;
    /** The method's floor at the run's start. */
    floor: number;
    /** `xpPerHour` as a percentage of `floor`. */
    pct: number;
    hours: number;
    /** Set when `pct` is under FLOOR_MIN_PCT. */
    warning?: string;
}

export type FloorResult = FloorCheck | { method: string; skipped: string };

/** The world model the check needs, loaded on the first call. */
export async function loadFloorModel() {
    return {
        ...(await import('./world-index')),
        ...(await import('../../wiki/world/model/families/index')),
        ...(await import('../../wiki/world/model/items')),
        ...(await import('../../wiki/world/model/method')),
        ...(await import('../../wiki/world/model/profile')),
        ...(await import('../tools/lib/methods')),
    };
}

/** The floor check of a finished plan run; undefined when the plan names no method or the run was too short. */
export async function floorCheck(input: {
    method: string | undefined;
    start: BotWorldState;
    /** The plan result's `xpGained` (skill display name to XP) and its game ticks (`timeShare.total`). */
    xpGained: Record<string, number>;
    ticks: number;
    bot: string;
    /** The plan result's status: only a `done` run is rated (a failed or stopped one has no XP/h worth judging). */
    status: string;
}): Promise<FloorResult | undefined> {
    const { method } = input;
    if (method === undefined) return undefined;
    if (input.status !== 'done') return { method, skipped: `run ended ${input.status}, not done` };
    if (input.ticks < FLOOR_MIN_TICKS)
        return { method, skipped: `run of ${input.ticks} ticks is under ${FLOOR_MIN_TICKS}` };
    try {
        const { WORLD, readGameData, readObjNames, methodModel, wornRead, bestTool, ...rest } = await loadFloorModel();
        const { toolKindOfSkill, measuredFloor, runStart } = rest;
        const def = WORLD.methods.find(m => m.id === method);
        if (!def) return { method, skipped: `world.json has no method ${method}` };
        const data = readGameData();
        const model = methodModel(data);
        const start = runStart(input.start);
        const read = wornRead(def, model);
        const objName = readObjNames(data.objs);
        const worn = (start.worn ?? []).flatMap(name => {
            const obj = objName(name);
            return obj !== undefined && (read === 'all' || read.has(obj)) ? [obj] : [];
        });
        const kind = toolKindOfSkill(def.skill);
        const held = new Set(start.held.map(objName));
        const tool = kind
            ? bestTool(
                  model.tools[kind].filter(t => held.has(t.obj)),
                  start.levels[def.skill] ?? 1,
              )
            : null;
        const hours = input.ticks / TICKS_PER_HOUR;
        const xp = input.xpGained[def.skill.charAt(0).toUpperCase() + def.skill.slice(1)] ?? 0;
        const xpPerHour = Math.round(xp / hours);
        const entry: Measured = {
            xpPerHour: { [def.skill]: xpPerHour },
            level: start.levels,
            ...(tool !== null && { tool }),
            ...(worn.length > 0 && { worn }),
            bot: input.bot,
            date: new Date().toISOString().slice(0, 10),
            hours,
            from: 'floor-check',
        };
        const floor = Math.round(measuredFloor(WORLD, model)(def, entry, def.skill).xpPerHour[def.skill] ?? 0);
        if (!(floor > 0)) return { method, skipped: 'the method has no floor at the run start' };
        const pct = Math.round((xpPerHour / floor) * 1000) / 10;
        const out: FloorCheck = {
            method,
            skill: def.skill,
            xpPerHour,
            floor,
            pct,
            hours: Math.round(hours * 100) / 100,
        };
        if (pct < FLOOR_MIN_PCT)
            out.warning = `${def.skill} ${xpPerHour}/h is ${pct}% of method ${method}'s floor ${floor}/h (under ${FLOOR_MIN_PCT}%): look at the setup (gear, tool, spot, banking trips)`;
        return out;
    } catch (e) {
        return { method, skipped: errMessage(e) };
    }
}
