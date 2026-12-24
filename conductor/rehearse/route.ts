// The quest legs of a route (lib/route.ts) as rehearsals: each starts from the save the live account left before the
// leg (`<stamp>-before-<leg>.sav`), runs the leg's preps and then its quest plan.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { configName, packFile } from '../lib/packs';
import { phase, type PlanDef } from '../lib/plan';
import { QUESTS, type QuestProgress } from '../lib/quests';
import { effectivePlan, type Leg, type LegSpec, type RouteDef } from '../lib/route';
import { beforeLabel, savesLabelled } from '../tools/lib/leg-saves';
import { decodeSave, type SaveItem, saveProgress } from '../tools/lib/save-file';
import type { Shape } from './game';

/** Varp ids by name (server/content/pack/varp.pack). */
const varpIds = () =>
    new Map(
        readFileSync(packFile('varp'), 'utf8')
            .split('\n')
            .flatMap(l => {
                const [id, name] = l.split('=');
                return name ? [[name.trim(), Number(id)] as const] : [];
            }),
    );

const bag = (items: readonly SaveItem[]): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const { id, count } of items) {
        const o = configName('obj', id);
        if (o) out[o] = (out[o] ?? 0) + count;
    }
    return out;
};

/** A save as an account to start from. A quest whose progress is in no plain varp is taken as not started. */
export function shapeOfSave(file: string, name: string): Shape {
    const bytes = readFileSync(file);
    const s = decodeSave(bytes);
    const ids = varpIds();
    const progress = (id: string): QuestProgress => {
        const { varp, complete } = QUESTS[id]!;
        const n = s.varps[ids.get(varp) ?? -1] ?? 0;
        return n >= complete ? 'done' : n > 0 ? 'started' : 'none';
    };
    return {
        name,
        at: s.position,
        levels: Object.fromEntries(Object.keys(s.current).map(k => [k, s.levels[k] ?? 1])),
        xp: saveProgress(bytes).xp,
        current: s.current,
        hp: s.current.Hitpoints,
        held: bag(s.inventory),
        worn: Object.keys(bag(s.worn)),
        bank: bag(s.bank),
        quests: Object.fromEntries(Object.keys(QUESTS).map(id => [id, progress(id)])),
    };
}

/** A leg's plan as the route runs it: the plan of its name or its one task, ended by the leg's goal if it has none. */
export async function planOfLeg(leg: LegSpec, load: (name: string) => Promise<PlanDef>): Promise<PlanDef> {
    const own: PlanDef = leg.plan ? await load(leg.plan) : { name: leg.name, phases: [phase(leg.task!, leg.params)] };
    return effectivePlan(own, leg).def;
}

/**
 * The route's legs that have a save taken before them, each with its newest. The quests of the legs before it count as
 * done and its own as not begun, whatever the save has: one save may stand in for a leg that was played in another order.
 */
export function legsWithSaves(
    route: RouteDef,
    dir: string,
    questOf: (leg: Leg) => string | undefined,
): { leg: Leg; start: Shape }[] {
    const done: Record<string, QuestProgress> = {};
    return route.legs.flatMap(leg => {
        const quest = leg.skip ? undefined : questOf(leg);
        const save = leg.skip ? undefined : savesLabelled(dir, beforeLabel(leg.name)).at(-1);
        const start = save && shapeOfSave(join(dir, save), save.replace(/\.sav$/, ''));
        const quests = { ...(start ? start.quests : {}), ...done, ...(quest && { [quest]: 'none' as const }) };
        if (quest) done[quest] = 'done';
        return start ? [{ leg, start: { ...start, quests } }] : [];
    });
}
