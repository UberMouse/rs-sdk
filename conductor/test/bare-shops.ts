// A plan played with no shop having anything: how it ends then, and which counters it asked at.
import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { wait } from '../core/op';
import type { Phase, PlanDef, PlanResult } from '../lib/plan';
import type { ShelfLack } from '../lib/restock';
import { defineTask } from '../lib/task';
import type { Purchased } from './shop-counter';
import { simulatePlan } from './simulate';

type Line = NonNullable<Purchased['buy']>[number] & { minCount?: number };
const linesOf = (params: object): Line[] => (params as Purchased).buy ?? [];
/** Asked of a shelf with nothing on it. As with tasks/shop.ts a line that may bring nothing counts as made, its lack optional. */
const bareShop = defineTask({
    name: 'shop',
    description: 'a stub',
    params: z.looseObject({}),
    outcomes: { 'sold-out': 'The shelf was empty.' },
    diagnostics: ({ params }) => ({
        diagnostics: {
            soldOut: linesOf(params).map((b): ShelfLack => ({
                shop: String(params.npc),
                item: b.item,
                short: b.count,
                each: 100,
                ...(b.minCount === 0 && { optional: true as const }),
            })),
        },
    }),
    steps: [
        {
            name: 'ask',
            when: () => true,
            *run({ params }) {
                yield* wait('a tick', () => true, 1);
                if (linesOf(params).every(b => b.minCount === 0)) return { done: 'made without' };
                return { fail: `nothing at ${String(params.npc)}`, code: 'sold-out' };
            },
        },
    ],
});
/** Anything else a plan does: done, with nothing changed. */
const nothing = defineTask({
    name: 'nothing',
    description: 'a stub',
    params: z.looseObject({}),
    steps: [
        {
            name: 'nothing',
            when: () => true,
            *run() {
                yield* wait('a tick', () => true, 1);
                return { done: 'stub' };
            },
        },
    ],
});
/** `plan` from `state`, its shop phases at empty shelves and every other one a stub: how it ends, and the phases it ran. */
export async function withBareShops(
    plan: PlanDef,
    state: BotWorldState,
    more: { bank?: ReadonlyMap<string, number>; waitsOut?: true | 'again' } = {},
): Promise<{ result: PlanResult; ran: string[]; asked: string[] }> {
    const def = {
        ...plan,
        // the stand is not the start of the leg: what it brings along is held already
        kit: [],
        bankNeeds: [],
        requires: {},
        phases: plan.phases.map((p): Phase => ({ ...p, task: p.task.name === 'shop' ? bareShop : nothing })),
    };
    const { result, runs } = await simulatePlan(def, {
        timeline: Array.from({ length: 500 }, (_, t) => ({ ...state, tick: state.tick + t })),
        stops: [{ kind: 'ticks', ticks: 400 }],
        ...more,
    });
    return {
        result,
        ran: runs.map(r => r.phase),
        asked: runs.flatMap(r => (def.phases.find(p => p.name === r.phase)!.task === bareShop ? [r.phase] : [])),
    };
}
