// Whether a phase run that ended done in a fight need not wait it out: the phase the plan would choose next can take the
// fight over, or leave it.
import type { BotWorldState } from '../../../sdk/types';
import type { Phase, PhaseSummary, PlanView } from '../plan';
import type { EndedRun } from '../task';
import { isAttacked, lowForAttackers, onlyOwnFight } from '../interrupts';
import { gameItems } from '../item-props';
import { keepKit } from './kit';
import { needsSlot } from './room';
import type { PlanRun } from './run';
import { chebyshev } from '../util';
import { viewWith } from './view';

/**
 * Tasks that only leave: no reason to break off a fight the bot is winning. An `interact` with `escape` is not one of
 * them: it may be a ladder out, but as often the click the plan is there for.
 */
const LEAVES: ReadonlySet<string> = new Set(['travel', 'teleport', 'disengage']);
/** Tasks that start in a fight but leave it as it is: the phase after them may be refused under attack (not with `atOnce`, by the plan's word). */
const PASSES_ON: ReadonlySet<string> = new Set(['prayer', 'drink', 'wait']);

/**
 * Whether `phase`'s run (chosen on `v`) fought with a spell: the bot casts no more once it has ended and does not swing by
 * itself, so waiting its fight out earns nothing.
 */
function castSpells(run: PlanRun, phase: Phase, s: BotWorldState, v: PlanView): boolean {
    if (phase.task.name !== 'combat') return false;
    return (keepKit(run.def, phase, s, v) as { spell?: unknown } | undefined)?.spell !== undefined;
}

/** A bow or crossbow is worn with nothing for it to shoot: the bot swings on and hits nothing, so no fight ends by waiting. */
function emptyBow(s: BotWorldState): boolean {
    const worn = gameItems().filter(i => s.equipment.some(e => e.name === i.name));
    return worn.some(i => i.shoots !== undefined) && !worn.some(i => i.slot === 'ammo');
}

/** A walk to where the bot stands gets it out of no fight. */
function leadsNowhere(task: string, params: unknown, s: BotWorldState): boolean {
    if (task !== 'travel' || !s.player) return false;
    const { to, tolerance = 0 } = params as { to: { x: number; z: number }; tolerance?: number };
    return chebyshev({ x: s.player.worldX, z: s.player.worldZ }, to) <= tolerance;
}

/** The view the selection after this run of `phase` will read, chosen on `v`: the run counted, and the plan's `last`. */
function viewAfter(run: PlanRun, phase: Phase, ended: EndedRun, v: PlanView, s: BotWorldState): PlanView {
    const summaries = new Map<string, Pick<PhaseSummary, 'runs' | 'statuses'>>(run.summaries);
    const { runs = 0, statuses = {} } = run.summaries.get(phase.name) ?? {};
    const ofStatus = (statuses[ended.status] ?? 0) + 1;
    summaries.set(phase.name, { runs: runs + 1, statuses: { ...statuses, [ended.status]: ofStatus } });
    const counted = new Map(run.counted);
    for (const name of phase.counts?.(ended, v) ?? []) counted.set(name, (counted.get(name) ?? 0) + 1);
    const { status, reason, code, endedBy } = ended;
    const how = { status, reason, ...(code !== undefined && { code }), ...(endedBy !== undefined && { endedBy }) };
    const last = phase.task.observes ? run.last : { phase: phase.name, ...how };
    return viewWith(run, s, { summaries, counted, last });
}

/**
 * Whether the fight that `phase`'s run (chosen on `v`) ended `done` in goes to the plan's next phase at once instead of
 * being waited out; `skip` names the phase that selection leaves out. The real selection follows either way, on what the bot sees then. False, so the wait is kept, when:
 * - the plan is over, no phase applies or the next cannot start: under attack its task must say it can, else a walk or teleport may too;
 * - the next phase only walks or teleports away and the bot, above the eat line, fights nothing but its own target
 *   (not with that phase's `atOnce`; nor after a run that cast spells: `castSpells`; nor with a bow that has nothing left to shoot: `emptyBow`);
 * - the next phase walks to where the bot stands already, or is the teleport that has just landed (the last hit lands with the bot);
 * - a predicate throws: the selection after the wait reports it.
 */
export function fightGoesOn(
    run: PlanRun,
    phase: Phase,
    ended: EndedRun,
    v: PlanView,
    s: BotWorldState,
    skip: string | null,
): boolean {
    const { def } = run;
    try {
        const after = viewAfter(run, phase, ended, v, s);
        if (def.until?.(after) || Object.values(def.requires ?? {}).some(holds => !holds(after))) return false;
        const next = def.phases.find(p => p.name !== skip && (!p.when || p.when(after)) && !p.until?.(after));
        if (!next || needsSlot(next, after)) return false;
        const { task } = next;
        if (next === phase && task.name === 'teleport') return false;
        const atOnce = next.atOnce?.(after) === true;
        if (PASSES_ON.has(task.name) && !atOnce) return false;
        const winning = onlyOwnFight(s) && !lowForAttackers(s) && !castSpells(run, phase, s, v) && !emptyBow(s);
        if (LEAVES.has(task.name) && winning && !atOnce) return false;
        const params = task.params.safeParse(keepKit(def, next, s, after));
        if (!params.success || leadsNowhere(task.name, params.data, s)) return false;
        // With nothing attacking the bot the engine starts a walk that takes no fight too (engine/start.ts).
        return task.startInCombat?.(params.data, s) === true || (LEAVES.has(task.name) && !isAttacked(s));
    } catch {
        return false;
    }
}
