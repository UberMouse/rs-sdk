// The guards of one run: the shared ones it leaves on, the task's and its params' own, each wrapped for the interpreter
// with its episode and its count.
import type { BotWorldState } from '../../../sdk/types';
import type { Guard } from '../../core/interpret';
import {
    deathGuard,
    findFood,
    guardLabel,
    GUARDS,
    lowHpGuard,
    retaliateGuard,
    type TaskGuard,
    wildernessGuard,
} from '../interrupts';
import { playerAttack } from '../player-guard';
import { AsyncGuard, strayPromise } from './end';
import type { TaskRun } from './run';

export class RunGuards {
    /** The shared guards the run leaves on, with those against another player: all that a wait after the run has. */
    readonly shared: readonly TaskGuard[];
    /** Every guard of the loop, the first that holds first. */
    readonly all: readonly Guard[];
    readonly critical: readonly Guard[];
    /** Each guard's episode state, from when it first runs until its `when` is next checked false. */
    private readonly episodes = new Map<string, object>();
    /** The guards whose last check held but had to wait (`TaskGuard.waits`): that check ends no episode. */
    private readonly waiting = new Set<string>();
    /**
     * At low HP with no food a task that keeps going holds the guard off, in a fight or not: out of combat the guard would
     * wait in place for HP to regenerate (re-firing every loop and aborting the walk), where the task's own walk
     * reaches somewhere it can regenerate or bank. `when` is pure, so food is read there.
     */
    private readonly goesOnWithoutFood: boolean;

    constructor(private readonly run: TaskRun) {
        const { def, ctx, wilderness } = run;
        const allowed = ctx.allowed ?? [];
        ctx.entersWilderness = wilderness === true;
        // Built for the end of a run refused for its params too: they say nothing then.
        const said = run.parsed.success;
        const retaliatesOff = said && !!def.retaliatesOff?.(ctx.params);
        const shared: TaskGuard[] = GUARDS.filter(
            g =>
                !allowed.includes(g.name) &&
                !(wilderness && g.name === wildernessGuard.name) &&
                !(retaliatesOff && g.name === retaliateGuard.name),
        );
        // Another player's attack goes ahead of the low-HP guard.
        const beforeLowHp = shared.findIndex(g => g.name !== deathGuard.name && g.name !== wildernessGuard.name);
        shared.splice(beforeLowHp, 0, ...run.playerGuards);
        this.shared = shared;
        this.goesOnWithoutFood = said && !!def.keepGoingWithoutFood?.(ctx.params);
        this.all = this.wrapped([...shared, ...(def.guards ?? []), ...run.paramGuards]);
        this.critical = this.all.filter(g => g.critical);
    }

    wrapped(guards: readonly TaskGuard[]): Guard[] {
        return guards.map(g => this.wrap(g));
    }

    private wrap(g: TaskGuard): Guard {
        const { run, waiting, episodes } = this;
        const label = guardLabel(g.name);
        return {
            name: label,
            policy: g.policy,
            critical: g.critical,
            urgent: g.urgent,
            yieldsToUrgent: g.yieldsToUrgent,
            when: s => {
                const holds = g.when(s, run.ctx) && !this.standsBack(g, s);
                const waits = holds && !!g.waits?.(s);
                if (waits && !waiting.has(g.name)) run.ran.add(`${label} put off`);
                if (waits) waiting.add(g.name);
                else waiting.delete(g.name);
                return holds && !waits;
            },
            cleared: () => {
                if (!waiting.has(g.name)) episodes.delete(g.name);
            },
            run: s => {
                run.stepRuns[label] = (run.stepRuns[label] ?? 0) + 1;
                run.ran.add(label);
                let episode = episodes.get(g.name);
                if (!episode) {
                    episode = g.episode();
                    episodes.set(g.name, episode);
                }
                const out: unknown = g.run(s, run.ctx, episode);
                if (strayPromise(out))
                    throw new AsyncGuard(`guard "${label}" returned a promise: async guards are not supported`);
                return out as ReturnType<Guard['run']>;
            },
        };
    }

    /** `g` holds in `s`, but something else of the run does its work there. */
    private standsBack(g: TaskGuard, s: BotWorldState): boolean {
        const { run } = this;
        const eats = g.name === lowHpGuard.name;
        return (
            (eats && ((this.goesOnWithoutFood && !findFood(s)) || run.healing(s) || run.holdsDialog(s))) ||
            // A player's attack has one that eats and one that clicks prayers.
            (!!run.wilderness && (eats || !!g.clicksPrayer) && playerAttack(run.ctx).on(s))
        );
    }
}
