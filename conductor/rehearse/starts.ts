// Where rehearsals start: made-up accounts that hold, or have banked, everything a plan's own declarations name.
import { isIntent, type ItemSpec, pattern, tiers } from '../lib/intents';
import type { PlanDef, PlanNeed } from '../lib/plan';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { objInfo } from '../lib/packs';
import { type At, objNamed, objName, objs } from './data';
import type { Shape } from './game';

const FOOD = 'shark';
const GEAR = ['rune_full_helm', 'rune_platebody', 'rune_platelegs', 'rune_kiteshield', 'rune_scimitar'];
const LUMBRIDGE: At = { x: 3222, z: 3218, level: 0 };
const SEERS: At = { x: 2725, z: 3493, level: 0 };
const DRAYNOR: At = { x: 3092, z: 3243, level: 0 };
const PACK = 28;

/** The obj a need names: of a pattern, the first in the packs. */
function objOf(item: ItemSpec): string | undefined {
    if (typeof item === 'string') return objNamed(item);
    const like = pattern(item);
    return [...objs.keys()].find(o => !objs.get(o)!.certlink && like.test(objName(o)));
}
const bagOf = (needs: readonly PlanNeed[]): Record<string, number> =>
    Object.fromEntries(needs.flatMap(n => (objOf(n.item) ? [[objOf(n.item)!, n.count ?? 1]] : [])));

/** What the plan's bank phases ask for by name, as far as their params are fixed. */
const withdrawn = (plan: PlanDef): string[] =>
    plan.phases.flatMap(({ params }) => {
        const take = (params as { withdraw?: unknown } | null)?.withdraw;
        return Array.isArray(take)
            ? take.flatMap(w => {
                  const asked: unknown = isIntent(w) ? w : (w as { fill?: unknown }).fill;
                  return isIntent(asked) ? tiers(asked) : String((w as { item: unknown }).item);
              })
            : [];
    });

/** The default accounts of a plan: packed, all banked, a pack full of food, geared, and hurt. */
export function startsOf(plan: PlanDef, facts: QuestFacts): Shape[] {
    const needs = bagOf(plan.needs ?? []);
    const kit = bagOf(plan.kit ?? []);
    const bank: Record<string, number> = { [FOOD]: 200, coins: 10_000 };
    for (const name of withdrawn(plan)) {
        const o = objNamed(name);
        // The quest's own items come from the quest.
        if (o && !facts.items[o]) bank[o] = Math.max(bank[o] ?? 0, 100);
    }
    for (const [o, n] of Object.entries({ ...bagOf(plan.bankNeeds ?? []), ...kit }))
        bank[o] = Math.max(bank[o] ?? 0, n * 10);
    const held = { ...needs };
    const room = PACK - Object.entries(needs).reduce((n, [o, k]) => n + (objInfo(o)?.stackable ? 1 : k), 0);
    return [
        { name: 'packed at Lumbridge', at: LUMBRIDGE, held: { ...kit, ...held }, bank },
        { name: "banked at Seers' Village", at: SEERS, held, bank },
        { name: 'a pack full of food', at: SEERS, held: { ...held, [FOOD]: (held[FOOD] ?? 0) + room }, bank },
        { name: 'geared at Draynor', at: DRAYNOR, held, worn: GEAR, bank },
        {
            name: 'geared with a full pack',
            at: DRAYNOR,
            held: { ...held, [FOOD]: (held[FOOD] ?? 0) + room },
            worn: GEAR,
            bank,
        },
        { name: 'packed and hurt', at: LUMBRIDGE, held: { ...kit, ...held }, bank, hp: 30 },
    ];
}
