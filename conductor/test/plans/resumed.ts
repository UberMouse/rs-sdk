// What a quest plan does first when it is started again with the client: the quest begun, the dialog and message history
// gone, and the quest journal read (`journal`) or not yet (undefined).
import type { PlanDef } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import type { EndedRun } from '../../lib/task';
import { ended } from '../view';
import { world } from '../world';

export interface Resumed {
    quest: string;
    /** The quests done before it. */
    done?: string[];
    at: { x: number; z: number; level?: number };
    /** What the pack holds: names, or counts by name. */
    held?: string[] | Record<string, number>;
    /** The ids of the held items the plan knows by id. */
    ids?: Record<string, number>;
    worn?: string[];
    /** The npcs in sight. */
    npcs?: string[];
    inCombat?: boolean;
    /** Of 76. */
    hp?: number;
    /** The index of the prayer that is on. */
    prayer?: number;
    journal?: string;
    /** Times the journal read has run without the journal being seen. */
    reads?: number;
    /** A level-up box is still open from before the plan. */
    levelUp?: boolean;
    /** The phase that ran last, and failed. */
    failed?: string;
    /** The phase that ran last, and ended done; name it in `ran` too. */
    last?: string;
    /** The phases that ended done before. */
    ran?: string[];
}

/** The first phase whose `when` holds, as the runner picks it. */
export function resumed(
    plan: PlanDef,
    {
        quest,
        done = [],
        at,
        held = [],
        ids = {},
        worn = [],
        npcs = [],
        inCombat = false,
        hp,
        prayer,
        journal,
        reads = 0,
        levelUp,
        failed,
        last,
        ran = [],
    }: Resumed,
): string | undefined {
    const items = Array.isArray(held) ? held.map(i => [i, 1] as const) : Object.entries(held);
    const w = items.reduce(
        (sum, [name, count], i) => sum.inv(name, count, { id: ids[name] ?? 10 + i }),
        world()
            .player({
                at,
                inCombat,
                ...(hp !== undefined && { hp, maxHp: 76 }),
                ...(inCombat ? { lastDamageTick: world().build().tick } : {}),
            })
            .quests({ ...Object.fromEntries(done.map(q => [q, 'done' as const])), [quest]: 'started' })
            .skill('Attack', 85)
            .skill('Strength', 85)
            .equipment(...worn.map((name, i) => ({ name, id: 100 + i }))),
    );
    const seen = npcs.reduce((sum, name) => sum.npc(name, at.x, at.z), w);
    const state = seen.build();
    if (prayer !== undefined)
        state.prayers = { ...state.prayers, activePrayers: Array.from({ length: 18 }, (_, i) => i === prayer) };
    if (levelUp)
        state.dialog = { ...state.dialog, isOpen: true, text: 'Congratulations, you just advanced a thieving level.' };
    const viewWith = (counted: string[]) =>
        planView(state, {
            def: plan,
            counted: new Map(counted.map(name => [name, 1])),
            summaries: new Map(
                plan.phases.map(({ name }) => {
                    const did = name === 'journal-read' ? reads : ran.includes(name) ? 1 : 0;
                    return [name, ended(did, name === failed ? 1 : 0)];
                }),
            ),
            last: failed
                ? { phase: failed, status: 'failed', reason: '' }
                : last
                  ? { phase: last, status: 'done', reason: '' }
                  : null,
            bank: null,
            journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
            slayer: undefined,
        });
    const before = viewWith([]);
    const v = viewWith(
        plan.phases
            .filter(p => ran.includes(p.name))
            .flatMap(p => p.counts?.({ status: 'done' } as EndedRun, before) ?? []),
    );
    return plan.phases.find(p => !p.when || p.when(v))?.name;
}
