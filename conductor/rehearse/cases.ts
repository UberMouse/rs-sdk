// One rehearsal by its number: which start, which faults and which kills case n has, so that a seed replays it.
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { baseState } from '../lib/plan-coverage';
import type { PlanDef } from '../lib/plan';
import { planView } from '../lib/plan/view';
import { seededRng } from '../lib/plan-equiv';
import { QUESTS } from '../lib/quests';
import { Game, type Shape } from './game';
import { failure, type Rehearsal, rehearse } from './rehearse';

/** `lose` is asked for by name: a plan need not get back what only a death or a drop by hand loses. */
export const FAULTS = ['drop', 'misreport', 'cut', 'kill', 'lose'] as const;
export type Fault = (typeof FAULTS)[number];
/** The chance of each fault at an act. */
const CHANCE = 0.12;

export interface Case {
    start: Shape;
    /** The case has no fault and no kill: the first one of its start. */
    plain: boolean;
    kills: number[];
    game: Game;
    result: Rehearsal;
    failure: { phase: string; reason: string } | null;
}

const lengths = new WeakMap<PlanDef, Map<Shape, number>>();

/** Case `seed` (from 1) of a plan: the first of each start plain, the others with the faults asked for. */
export async function rehearseCase(
    plan: PlanDef,
    facts: QuestFacts,
    starts: readonly Shape[],
    seed: number,
    faults: readonly Fault[],
): Promise<Case> {
    const start = starts[(seed - 1) % starts.length]!;
    const run = async (random: number, kills: number[], faulty: boolean) => {
        const game = new Game(facts, start, seededRng(random));
        const chance = (f: Fault) => (faulty && faults.includes(f) ? CHANCE : 0);
        const result = await rehearse(
            plan,
            game,
            { drop: chance('drop'), misreport: chance('misreport'), cut: chance('cut'), lose: chance('lose') },
            kills,
        );
        return { start, plain: !faulty, kills, game, result, failure: failure(result, game) };
    };
    const own = (starts.indexOf(start) + 1) as number;
    if (seed === own) return run(seed, [], false);
    // A kill falls anywhere in the length of the start's plain run.
    let known = lengths.get(plan);
    if (!known) lengths.set(plan, (known = new Map()));
    let length = known.get(start);
    if (length === undefined) known.set(start, (length = (await run(own, [], false)).result.ticks));
    const rng = seededRng(seed * 7919);
    const count = faults.includes('kill') ? Math.floor(rng() * 3) : 0;
    const kills = Array.from({ length: count }, () => 1 + Math.floor(rng() * length!));
    return run(seed, kills, true);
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
