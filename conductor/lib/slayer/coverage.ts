// What a Slayer plan can be handed against what it can work off, for plan-lint (`coverage-slayer-kind`): the task kinds a
// master assigns (server/content/scripts/skill_slayer/configs: slayer_master_tasks.dbrow, slayer_tasks.dbrow,
// task_name.enum) and the plan's spec registered by `slayerPhases` (a plan keeps only the phases it built from it).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDbrows } from '../../../wiki/world/sources/dbrows';
import { REPO_ROOT } from '../env';
import { slayerKey } from '../slayer';
import type { Phase } from '../plan';
import type { SlayerPlanSpec } from './rules';
import { TURAEL_KINDS, UNFIGHTABLE_KINDS } from './spots';

const specs = new WeakMap<readonly Phase[], SlayerPlanSpec>();

/** Remembers the spec `phases` were built from, and returns them: `slayerSpecOf(def.phases)` finds it again. */
export function registerSlayerSpec(phases: Phase[], spec: SlayerPlanSpec): Phase[] {
    specs.set(phases, spec);
    return phases;
}

/**
 * The spec a plan's phases were built from by `slayerPhases`, or undefined for a plan that is not one of those. Keyed on the
 * array itself: a plan that spreads or filters it loses the spec, and `coverage-slayer-kind` is then skipped.
 */
export const slayerSpecOf = (phases: readonly Phase[]): SlayerPlanSpec | undefined => specs.get(phases);

const CONFIGS = join(REPO_ROOT, 'server/content/scripts/skill_slayer/configs');
const read = (f: string) => readFileSync(join(CONFIGS, f), 'utf8');

/** The task kinds (`slayerKey` words) a master assigns, from the content's task table for him. */
export function masterKinds(master: SlayerPlanSpec['master']): string[] {
    const names = new Map([...read('task_name.enum').matchAll(/val=\^(slayer_\w+),(.+)/g)].map(m => [m[1]!, m[2]!]));
    const rows = parseDbrows(`${read('slayer_master_tasks.dbrow')}\n${read('slayer_tasks.dbrow')}`);
    const taskOf = new Map(
        rows.filter(r => r.table === 'slayer_master_task').map(r => [r.row, r.data.task?.[0]?.[0]?.replace(/^\^/, '')]),
    );
    const table = rows.find(r => r.row === `${master.toLowerCase()}_task_table`);
    if (!table) throw new Error(`no task table for ${master}`);
    return (table.data.task ?? []).flatMap(([row]) => {
        const name = names.get(taskOf.get(row!) ?? '');
        return name ? [slayerKey(name)] : [];
    });
}

/**
 * The kinds `spec`'s master assigns that its plan can neither fight (a spot) nor get rid of: a plan that rerolls hands a
 * kind with no spot to Turael, which takes back every kind but his own.
 */
export function unhandledKinds(spec: SlayerPlanSpec): string[] {
    const fought = new Set(spec.spots.map(s => s.key));
    return [...new Set(masterKinds(spec.master))].filter(
        k => !fought.has(k) && !(k in UNFIGHTABLE_KINDS) && !(spec.reroll && !TURAEL_KINDS.includes(k)),
    );
}
