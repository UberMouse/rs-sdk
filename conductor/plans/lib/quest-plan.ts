// What every quest plan declares alike: the quest tab among its requires, and done once the quest is.
import { definePlan, type PlanDef, type PlanView } from '@conductor/lib/plan';
import { QUEST_TAB_REQUIRED } from '@conductor/lib/quests';

/**
 * definePlan for the quest `id` (a lib/quests.ts id): `requires` gets QUEST_TAB_REQUIRED ahead of the plan's own,
 * and `until` defaults to the quest tab showing it done.
 */
export function questPlan(id: string, def: PlanDef): PlanDef {
    return definePlan({
        ...def,
        requires: { ...QUEST_TAB_REQUIRED, ...def.requires },
        until: def.until ?? (v => v.questDone(id)),
    });
}

/**
 * A progress signature of the quest tab and flags: `[v.quest(id), ...each flag's tag or '']` joined by `|`, the
 * form most quest plans' `progress` spells out.
 */
export const progressFlags = (
    v: PlanView,
    id: string,
    flags: readonly (readonly [string, (v: PlanView) => boolean])[],
) => [v.quest(id), ...flags.map(([tag, p]) => (p(v) ? tag : ''))].join('|');
