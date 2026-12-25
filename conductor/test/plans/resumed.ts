// What a quest plan does first when it is started again with the client: the quest begun, the dialog and message history
// gone, and the quest journal read (`journal`) or not yet (undefined).
import type { PlanDef, PlanView } from '../../lib/plan';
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
    /** The ids of the held or worn items the plan knows by id. */
    ids?: Record<string, number>;
    worn?: string[];
    /** The npcs in sight. */
    npcs?: string[];
    /** The npcs in sight on tiles of their own. */
    npcAt?: { name: string; x: number; z: number; inCombat?: boolean; attacking?: boolean; options?: string[] }[];
    /** The other players in sight. */
    players?: { name: string; x: number; z: number }[];
    inCombat?: boolean;
    /** Of 76. */
    hp?: number;
    /** The index of the prayer that is on. */
    prayer?: number;
    /** Prayer points left; the level is the same unless given. */
    points?: number;
    prayerLevel?: number;
    journal?: string;
    /** The bank as last seen: an item not named is not in it. Not seen yet when absent. */
    bank?: Record<string, number>;
    /** Times the journal read has run without the journal being seen. */
    reads?: number;
    /** A level-up box is still open from before the plan. */
    levelUp?: boolean;
    /** The phase that ran last, and failed. */
    failed?: string;
    /** The phase that ran last, and ended done. */
    last?: string;
    /** The phases that ended done before, as often as they did. */
    ran?: string[];
    /** The phases that failed before, as often as they did. */
    fell?: string[];
    /** What the phases' `counts` have named, beside what those of `ran` name. */
    counted?: string[];
    /** What lies on the ground. */
    ground?: { name: string; id: number; x: number; z: number }[];
    /** The things of the map in sight. */
    locAt?: { name: string; x: number; z: number }[];
}

/** The first phase whose `when` holds, as the runner picks it. */
export function resumed(plan: PlanDef, r: Resumed): string | undefined {
    const v = resumedView(plan, r);
    return plan.phases.find(p => !p.when || p.when(v))?.name;
}

/** What that choice is made on. */
export function resumedView(
    plan: PlanDef,
    {
        quest,
        done = [],
        at,
        held = [],
        ids = {},
        worn = [],
        npcs = [],
        npcAt = [],
        players = [],
        inCombat = false,
        hp,
        prayer,
        journal,
        bank,
        reads = 0,
        levelUp,
        failed,
        last,
        ran = [],
        fell = [],
        counted: named = [],
        ground = [],
        locAt = [],
        points,
        prayerLevel = points,
    }: Resumed,
): PlanView {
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
            .equipment(...worn.map((name, i) => ({ name, id: ids[name] ?? 100 + i }))),
    );
    const base = points === undefined ? w : w.skill('Prayer', prayerLevel!);
    let seen = npcs.reduce((sum, name) => sum.npc(name, at.x, at.z), base);
    for (const { name, x, z, ...more } of npcAt) seen = seen.npc(name, x, z, more);
    players.forEach(({ name, x, z }, i) => (seen = seen.otherPlayer(name, i + 2, { x, z })));
    for (const { name, id, x, z } of ground) seen = seen.ground(name, x, z, 1, { id });
    for (const { name, x, z } of locAt) seen = seen.loc(name, x, z);
    const state = seen.build();
    if (prayer !== undefined)
        state.prayers = { ...state.prayers, activePrayers: Array.from({ length: 18 }, (_, i) => i === prayer) };
    if (points !== undefined) state.prayers = { ...state.prayers, prayerPoints: points, prayerLevel: prayerLevel! };
    if (levelUp)
        state.dialog = { ...state.dialog, isOpen: true, text: 'Congratulations, you just advanced a thieving level.' };
    const viewWith = (counted: string[]) =>
        planView(state, {
            def: plan,
            counted: new Map(counted.map(name => [name, counted.filter(n => n === name).length])),
            summaries: new Map(
                plan.phases.map(({ name }) => {
                    const times = (of: string[], one?: string) =>
                        Math.max(of.filter(n => n === name).length, name === one ? 1 : 0);
                    return [name, ended(name === 'journal-read' ? reads : times(ran, last), times(fell, failed))];
                }),
            ),
            last: failed
                ? { phase: failed, status: 'failed', reason: '' }
                : last
                  ? { phase: last, status: 'done', reason: '' }
                  : null,
            bank: bank ? new Map(Object.entries(bank)) : null,
            journal: { text: () => journal, age: () => (journal === undefined ? undefined : 1) },
            slayer: undefined,
        });
    const before = viewWith([]);
    return viewWith([
        ...named,
        ...plan.phases
            .filter(p => ran.includes(p.name))
            .flatMap(p => p.counts?.({ status: 'done' } as EndedRun, before) ?? []),
    ]);
}
