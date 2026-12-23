// The protection prayers the engine (settle-protect.ts) or a `disengage` switched on and could not switch off: the bot was
// still attacked, or held a dialog a prayer click would close. They are kept apart from the prayers the plan's phases keep
// on, handed to the next `disengage`, and switched off before a phase starts once nothing attacks the bot.
import { prayerActive, prayerIndex, PRAYERS } from '../../actions/prayer';
import prayerTask from '../../tasks/prayer';
import { isAttacked } from '../interrupts';
import { type Phase, phase } from '../plan';
import type { TaskResult } from '../task';
import { wayPrayerAt } from '../way';
import { emitPhaseEnd, runPhase } from './phase-run';
import { type PlanRun, stateOrNull } from './run';

/** The name its runs have in the plan's log; no summary, as an escape has none. */
export const PROTECTION_OFF_PHASE = 'protection-off';

/** Those of `run.ownPrayers` still on; the others are forgotten. */
export function ownPrayersOn(run: PlanRun): string[] {
    const s = stateOrNull(run);
    if (!s) return [];
    for (const i of run.ownPrayers) if (!prayerActive(s, i)) run.ownPrayers.delete(i);
    return [...run.ownPrayers].map(i => PRAYERS[i]!);
}

/** After a run of a phase: takes what the engine left on, and gives up what the phase keeps on by the plan's choice. */
export function noteOwnPrayers(run: PlanRun, result: TaskResult): void {
    for (const name of result.prayersLeftOn ?? []) run.ownPrayers.add(prayerIndex(name)!);
    const p = result.params as
        | { on?: string[]; prayers?: string[]; keepPrayersOn?: boolean | 'next-fight' }
        | undefined;
    for (const name of [...(p?.on ?? []), ...(p?.keepPrayersOn ? (p.prayers ?? []) : [])])
        run.ownPrayers.delete(prayerIndex(name) ?? -1);
}

/** Switches them off, best effort, unless the bot is attacked or a dialog is open. */
export async function dropOwnPrayers(run: PlanRun): Promise<void> {
    if (run.ownPrayers.size === 0) return;
    const s = stateOrNull(run);
    // The stretch the bot stands in needs it: the walk out of it switches it off.
    const stays = s && run.def.ways ? wayPrayerAt(s) : null;
    const off = ownPrayersOn(run).filter(name => prayerIndex(name) !== stays);
    if (off.length === 0 || !s || isAttacked(s) || s.dialog.isOpen) return;
    const params = { off, handOver: true };
    const drop: Phase = phase(prayerTask, params, { name: PROTECTION_OFF_PHASE });
    const ended = await runPhase(run, drop, { params: () => params, state: s }, { now: run.now });
    run.inFlight = null;
    run.screenshots.push(...ended.result.screenshots);
    emitPhaseEnd(run, PROTECTION_OFF_PHASE, ended);
    // One try: a prayer that will not switch off must not hold the plan up.
    for (const name of off) run.ownPrayers.delete(prayerIndex(name)!);
}
