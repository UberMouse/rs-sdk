// The conditions a path of the gate scan took (gate-walker.ts), settled into the requirement sets a move needs.
import { requirementSet, subsetOf } from '../requirements';
import { cmp } from '../util';
import type { QuestRef } from './conditions';
import type { GateOption } from './gate-types';

/** What one condition a path took means, when it is one the scan reads. */
export type Cond =
    /** A requirement's canonical string. */
    | { k: 'req'; req: string; text: string }
    /** A quest varp compared with n; `shown` as the path took it, `` `%grandtree ! ^grandtree_released_prison` (file:line) ``. */
    | { k: 'quest'; ref: QuestRef; op: string; n: number; name?: string; text: string; shown: string }
    /** Holds at least n coins: met by a toll that takes as many, else other:<text>. */
    | { k: 'coins'; n: number; text: string }
    /** Read, and says only that the player lacks something: a path for that player, no requirement. */
    | { k: 'free'; text: string }
    /**
     * A bound run's condition taken the way a requirement other than `members` meets, the requirement in
     * `passing`: the path needs something.
     */
    | { k: 'met'; text: string }
    /** About a subject the scan reads, with a value it can't: other:<text>. */
    | { k: 'other'; text: string }
    /** The side of the loc the player stands on (Side), or the condition when it names none. */
    | { k: 'side'; side: string }
    /** A condition the scan can't read, taken `want` way: it needs nothing, but can make the trigger a candidate. */
    | { k: 'unread'; text: string; want: boolean }
    /**
     * A bound run's condition it can't read, taken either way (meaning): it settles nothing, so it goes onto the path
     * (Path.passed) rather than its conditions, `wait` when taken so it is a wait (waits).
     */
    | { k: 'passed'; text: string; wait: boolean }
    /**
     * A bound run's `stat_random` roll, taken the way it succeeds (`ok`) or fails; `low` and `high` undefined
     * when they are not known offline.
     */
    | { k: 'roll'; text: string; ok: boolean; stat: string; low?: number; high?: number; at: string };

/** Whether a whole number satisfies `v op n`. */
export const holds = (v: number, op: string, n: number): boolean =>
    (({ '=': v === n, '!': v !== n, '<': v < n, '<=': v <= n, '>': v > n, '>=': v >= n }) as Record<string, boolean>)[
        op
    ] ?? false;

/** What a path's conditions and payments need at one point (a move, or the end of a blocked path). */
interface Settled {
    requires: string[];
    sides: string[];
    /** The quest conditions that hold neither before the quest nor once it is done. */
    window?: string;
    /**
     * Quests whose conditions here hold before the quest but not once it is done (`%upass <
     * ^upass_complete`), with the conditions as shown: propose decides whether that shuts the path.
     */
    before: { quest: string; varp: string; settled: boolean; shown: string }[];
    /** The quest conditions contradict: no account takes this path. */
    dead?: true;
    stages: Record<string, string>;
}

/**
 * What the conditions a path took need. Each quest varp's comparisons are tested on the values that
 * decide them (0, complete, and each compared value and its neighbours): holding at 0 and at complete
 * needs nothing; at complete, the least value that holds (`quest:<id>` when that is complete); at a value
 * past complete only, that value; at none of these, a window. A varp with no value that holds is a path no
 * account takes.
 *
 * Holding at 0 but not once the quest is done (`%upass < ^upass_complete`, Iban's temple turning the
 * player away once Underground Pass is done, quests/quest_upass/scripts/quest_upass.rs2:593) needs
 * nothing, and is listed in `before` for propose (beforeOnly) to judge: on a settled account the path may
 * be shut.
 */
export function settle(conds: readonly Cond[], fare: number, taken: ReadonlyMap<string, number>): Settled {
    const reqs = new Set<string>();
    const sides = new Set<string>();
    const stages: Record<string, string> = {};
    const byVarp = new Map<string, Extract<Cond, { k: 'quest' }>[]>();
    for (const c of conds)
        if (c.k === 'req') reqs.add(c.req);
        else if (c.k === 'other') reqs.add(`other:${c.text}`);
        else if (c.k === 'coins' && c.n > fare) reqs.add(`other:${c.text}`);
        else if (c.k === 'side') sides.add(c.side);
        else if (c.k === 'quest') byVarp.set(c.ref.varp, [...(byVarp.get(c.ref.varp) ?? []), c]);
    const windows: string[] = [];
    const before: Settled['before'] = [];
    for (const comps of byVarp.values()) {
        const { ref } = comps[0]!;
        const points = [
            ...new Set([0, ref.complete, ...comps.flatMap(c => [c.n - 1, c.n, c.n + 1])].filter(v => v >= 0)),
        ].sort((a, b) => a - b);
        const sat = (v: number) => comps.every(c => holds(v, c.op, c.n));
        const least = points.find(sat);
        if (least === undefined) return { requires: [], sides: [], dead: true, stages: {}, before: [] };
        // Open before the quest and once it is done: no requirement.
        if (sat(0) && sat(ref.complete)) continue;
        // Open before the quest only (see above).
        if (sat(0)) {
            before.push({
                quest: ref.quest.id,
                varp: ref.varp,
                settled: ref.own && !ref.quest.or?.length,
                shown: comps.map(c => c.shown).join(' & '),
            });
            continue;
        }
        // Open from complete on, or (when complete is not) from a stage past it that a comparison names:
        // Priest in Peril's holy barrier opens at ^priestperil_access_holy_barrier, 61, after complete at 60
        // (areas/area_mausoleum/scripts/holy_barrier.rs2:2).
        const isNamed = (v: number) =>
            comps.some(c => (c.op === '>' ? c.n + 1 : c.n) === v && (c.op === '=' || c.op === '>=' || c.op === '>'));
        const from = sat(ref.complete) ? least : points.find(v => v > ref.complete && sat(v) && isNamed(v));
        if (from === undefined) {
            windows.push(comps.map(c => c.shown).join(' & '));
            continue;
        }
        // `quest:<id>` is done on any of its varps (Quest.or): done on one in particular (Shield of Arrav with
        // one gang, quests/quest_hero/scripts/locs/brimhaven_restaurant.rs2:2) has no form of its own.
        if (from === ref.complete && !ref.quest.or?.length) reqs.add(`quest:${ref.quest.id}`);
        else if (!ref.own || from === ref.complete) reqs.add(`other:${comps.map(c => c.shown).join(' & ')}`);
        else {
            const req = `quest:${ref.quest.id}>=${from}`;
            reqs.add(req);
            // The comparison that sets the stage: `>= n` or `= n` at it, or `> n` / `! n` (from 0) one past n.
            const past = (c: (typeof comps)[number]) => c.op === '>' || (c.op === '!' && c.n === 0);
            const at = comps.find(
                c => ((c.op === '>=' || c.op === '=') && c.n === from) || (past(c) && c.n + 1 === from),
            );
            // Named by its constant, `+1` when one past it (the constant holds the stage before); by the
            // number the script writes when it names no constant (`%itwatchtower < 4`).
            if (at) stages[req] = `${at.name ?? at.n}${past(at) ? '+1' : ''}`;
        }
    }
    if (fare > 0) reqs.add(`coins:${fare}`);
    for (const [obj, n] of taken)
        if (n > 0) {
            reqs.add(`consume:${obj}:${n}`);
            // Taking it means holding it.
            reqs.delete(`item:${obj}:held`);
        }
    return {
        requires: requirementSet([...reqs]),
        sides: [...sides].sort(cmp),
        ...(windows.length ? { window: windows.join(' | ') } : {}),
        stages,
        before,
    };
}

/**
 * The windows a move's paths get for conditions that hold only before a quest is done (Settled.before).
 * Such a path is still open on a settled account when another path to the same tile needs that quest:
 * the script splits on it and takes the done account the other way (the Al Kharid toll: 10 coins until
 * Prince Ali is saved, free after, areas/area_alkharid/scripts/border_gate.rs2:28), or tests the same
 * varp. Otherwise the path is shut once the quest is done: a window. On a quest with `or` varps it is not
 * settled, since the quest can be done with this varp at 0 (Shield of Arrav with the other gang): the
 * condition stays in the set as other:<text>. On a blocked path it is only the gate's other side, a
 * player who has not got there yet, so it needs nothing either way.
 */
export function beforeOnly<T extends Settled & { to: string }>(settled: readonly T[]): T[] {
    const needs = (s: T, b: Settled['before'][number]) =>
        s.requires.some(
            r => r === `quest:${b.quest}` || r.startsWith(`quest:${b.quest}>=`) || r.includes(`\`${b.varp} `),
        );
    return settled.map(s => {
        const shut = s.before.filter(
            b =>
                !settled.some(
                    o => o !== s && o.to === s.to && o.window === undefined && !o.before.length && needs(o, b),
                ),
        );
        if (!shut.length) return s;
        const windows = shut.filter(b => b.settled).map(b => b.shown);
        const others = shut.filter(b => !b.settled).map(b => `other:${b.shown}`);
        return {
            ...s,
            requires: others.length ? requirementSet([...s.requires, ...others]) : s.requires,
            ...(windows.length ? { window: [...(s.window ? [s.window] : []), ...windows].join(' | ') } : {}),
        };
    });
}

/** Each quest's complete value, by id: what `quest:<id>` means as a stage. */
export type Completes = ReadonlyMap<string, number>;

/**
 * Whether requirement `b` holds whenever `a` does: the same one, or a quest stage at or past another of the
 * same quest (`quest:elena>=30`, past complete, meets `quest:elena`).
 */
export function implies(completes: Completes, a: string, b: string): boolean {
    if (a === b) return true;
    const [qa, qb] = [a, b].map(r => r.match(/^quest:([a-z0-9_]+)(?:>=(\d+))?$/));
    const complete = qa && qb && qa[1] === qb[1] ? completes.get(qa[1]!) : undefined;
    if (complete === undefined) return false;
    const stage = (m: RegExpMatchArray) => (m[2] === undefined ? complete : Number(m[2]));
    return stage(qa!) >= stage(qb!);
}

const optionKey = (o: GateOption) => `${o.requires.join('\n')}\t${o.sides.join('\n')}`;

/**
 * The options no other asks less than: no requirement it doesn't imply (implies) and no more sides. Sorted,
 * so deterministic.
 */
export function minimalOptions(options: readonly GateOption[], completes: Completes): GateOption[] {
    const unique = new Map(options.map(o => [optionKey(o), o]));
    // Two options alike but for `other:X` and `other:not X` (a condition the scan can't read, taken both
    // ways) hold whichever way it goes: add the option without it, on both options' sides, until no pair
    // is left.
    for (let changed = true; changed;) {
        changed = false;
        const all = [...unique.values()];
        for (const a of all)
            for (const x of a.requires.filter(r => r.startsWith('other:') && !r.startsWith('other:not '))) {
                const rest = a.requires.filter(r => r !== x);
                const not = requirementSet([...rest, `other:not ${x.slice('other:'.length)}`]).join('\n');
                // Either way holds where both options' sides do.
                for (const b of all.filter(o => o.requires.join('\n') === not)) {
                    const merged = { requires: rest, sides: [...new Set([...a.sides, ...b.sides])].sort(cmp) };
                    if (!unique.has(optionKey(merged))) {
                        unique.set(optionKey(merged), merged);
                        changed = true;
                    }
                }
            }
    }
    const all = [...unique.values()];
    const below = (a: GateOption, b: GateOption) =>
        a !== b &&
        a.requires.every(x => b.requires.some(y => implies(completes, y, x))) &&
        subsetOf(a.sides, b.sides) &&
        // Two that imply each other (the same sets) keep the first.
        !(
            b.requires.every(y => a.requires.some(x => implies(completes, x, y))) &&
            subsetOf(b.sides, a.sides) &&
            all.indexOf(a) > all.indexOf(b)
        );
    return all
        .filter(o => !all.some(p => below(p, o)))
        .sort(
            (a, b) =>
                a.requires.length - b.requires.length ||
                cmp(a.requires.join('\n'), b.requires.join('\n')) ||
                cmp(a.sides.join('\n'), b.sides.join('\n')),
        );
}
