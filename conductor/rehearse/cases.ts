// A plan's rehearsals: one plain, and one killed and started again at each phase boundary of it.
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { baseState } from '../lib/plan-coverage';
import type { PlanDef } from '../lib/plan';
import { planView } from '../lib/plan/view';
import { seededRng } from '../lib/plan-literals';
import { QUESTS } from '../lib/quests';
import { Game, type Learned, type Shape } from './game';
import { failure, type Opts, type Rehearsal, rehearse } from './rehearse';

export interface Case {
    game: Game;
    result: Rehearsal;
    failure: { phase: string; reason: string } | null;
}

/**
 * One case per phase boundary of a start's plain run: the plan and its client are killed right there and started again,
 * and nothing else goes wrong. The plain run comes first; where it fails itself (`plain.failure`: the model's gap or the
 * plan's fault), a restart fails only by ending otherwise.
 */
export async function restartCases(
    plan: PlanDef,
    facts: QuestFacts,
    start: Shape,
    learned?: Learned,
    opts: Omit<Opts, 'restartAfter'> = {},
): Promise<Case[]> {
    const run = async (restartAfter?: number): Promise<Case> => {
        const game = new Game(facts, start, seededRng(1), learned);
        const result = await rehearse(plan, game, { ...opts, restartAfter });
        return { game, result, failure: failure(result, game) };
    };
    const plain = await run();
    const out = [plain];
    const stop = plain.failure && kindOf(plain.failure);
    for (let n = 1; n < plain.result.phases.length; n++) {
        const c = await run(n);
        out.push(c.failure && kindOf(c.failure) === stop ? { ...c, failure: null } : c);
    }
    return out;
}

/** A failure as its kind: the numbers in it (seeds, tiles, counts) do not make another, its stage does. */
export function kindOf(f: { phase: string; reason: string }): string {
    const [, why, stage = ''] = /^(.*?)( \(stage \d+\))?$/s.exec(f.reason)!;
    return `${f.phase}: ${why!.replace(/\d+/g, 'n').slice(0, 220)}${stage}`;
}

/** The quest a plan is for: the one that, once green in the quest tab, ends it. */
export function questOf(plan: PlanDef): string | undefined {
    const until = plan.until;
    if (!until) return undefined;
    const ends = (done: string | null) => {
        const state = {
            ...baseState(1),
            questTab: Object.entries(QUESTS).map(([id, q]) => ({
                name: q.name,
                colour: id === done ? 0x00ff00 : 0xff0000,
            })),
        };
        const view = planView(state, {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
            last: null,
            bank: null,
            journal: { text: () => undefined, age: () => undefined },
            slayer: undefined,
        });
        try {
            return until(view);
        } catch {
            return false;
        }
    };
    return ends(null) ? undefined : Object.keys(QUESTS).find(ends);
}
