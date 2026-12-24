// A quest as a story: its beats in the order they happen, each saying when it is behind, where it happens and what to
// do. Nothing says when a beat runs: it is the next one once every beat before it is behind, and it waits until the bot
// is where it happens (the plan's route phases bring it there, reading `next` and `where`).
import type { PlanView } from '@conductor/lib/plan';
import { all, type Cond, type If, stage, type Step, toCond } from '@conductor/plans/lib/quest-steps';

export interface Beat<Place extends string> {
    name: string;
    done: Cond;
    /** Where it happens; anywhere when absent. */
    where?: Place;
    steps: Step[];
}

/** A beat called `name`: behind once `done` holds. With no steps, the plan places its phase itself with `isNext(name)`. */
export const beat = <Place extends string>(
    name: string,
    done: If,
    where: Place | undefined,
    ...steps: Step[]
): Beat<Place> => ({ name, done: toCond(done), ...(where && { where }), steps });

/** The story's beats as steps, and what the route phases ask of it; `places` says when the bot is at each. */
export function story<Place extends string>(places: Record<Place, Cond>, beats: Beat<Place>[]) {
    const nextBeat = (v: PlanView) => beats.find(b => !b.done(v));
    const isNext = (...names: string[]): Cond => {
        const unknown = names.find(n => !beats.some(b => b.name === n));
        if (unknown !== undefined) throw new Error(`no beat "${unknown}" in the story`);
        return v => names.includes(nextBeat(v)?.name ?? '');
    };
    return {
        next: (v: PlanView) => nextBeat(v)?.name ?? '',
        isNext,
        /** The place of the next beat; undefined when it has none or the story is over. */
        placeOf: (v: PlanView) => nextBeat(v)?.where,
        /** The next beat happens at one of `ps`. */
        nextAt:
            (...ps: Place[]): Cond =>
            v => {
                const where = nextBeat(v)?.where;
                return where !== undefined && ps.includes(where);
            },
        /** The next beat happens at some place, not one of `ps`. */
        elsewhere:
            (...ps: Place[]): Cond =>
            v => {
                const where = nextBeat(v)?.where;
                return where !== undefined && !ps.includes(where);
            },
        steps: beats.map(b => stage(b.where ? all(isNext(b.name), places[b.where]) : isNext(b.name), ...b.steps)),
    };
}
