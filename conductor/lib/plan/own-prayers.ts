// The protection prayers the engine (settle-protect.ts) or a `disengage` switched on and could not switch off: the bot was
// still attacked, or held a dialog a prayer click would close. They are kept apart from the prayers the plan's phases keep
// on, handed to the next `disengage`, and switched off before a phase starts once nothing attacks the bot.
import { prayerActive, prayerIndex, PRAYERS } from '../../actions/prayer';
import prayerTask from '../../tasks/prayer';
import { isAttacked } from '../interrupts';
import { type Phase, phase } from '../plan';
import type { TaskResult } from '../task';
import { foundOn, isProtection, stillOwed, wrongOn } from '../owed-prayers';
import { FLICK_PRAYERS } from '../prayer-flick';
import { wayPrayerAt } from '../way';
import { endApart, runPhase } from './phase-run';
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
    await switchOff(run, off);
    // One try: a prayer that will not switch off must not hold the plan up.
    for (const name of off) run.ownPrayers.delete(prayerIndex(name)!);
}

async function switchOff(run: PlanRun, off: string[], prayersGoOn = true): Promise<void> {
    const params = { off, handOver: true };
    const drop: Phase = phase(prayerTask, params, { name: PROTECTION_OFF_PHASE });
    const ended = await runPhase(
        run,
        drop,
        { params: () => params, state: run.opts.state() },
        {
            now: run.now,
            prayersGoOn,
            ...(!prayersGoOn && run.opts.unsafeEnd && { unsafeEnd: run.opts.unsafeEnd }),
        },
    );
    endApart(run, PROTECTION_OFF_PHASE, ended);
}

/** At the plan's start: those a process before it left on. */
export function noteFoundPrayers(run: PlanRun): void {
    const s = stateOrNull(run);
    if (s) run.owedPrayers = foundOn(s);
}

/**
 * With no phase to follow: sees off the prayers the runs left to be switched off, attacked or not, as nothing would later. Only
 * where an epilogue follows and the bot is not safe do its protections stay on for that one.
 */
export async function dropOwedPrayers(run: PlanRun): Promise<void> {
    const s = stateOrNull(run);
    const unsafe = !!s && !!run.opts.unsafeEnd?.(s);
    const off = s
        ? stillOwed(run.owedPrayers, s).flatMap(o =>
              o.kept || (o.found ? !wrongOn(o.name, s) : unsafe && isProtection(o.name)) ? [] : [o.name],
          )
        : [];
    if (off.length > 0) await switchOff(run, off, false);
}

/** At the plan's end: the protections it leaves on for the epilogue. */
export function prayersKept(run: PlanRun): string[] {
    const s = stateOrNull(run);
    if (!s || !run.opts.unsafeEnd?.(s)) return [];
    const owed = stillOwed(run.owedPrayers, s).filter(o => !o.kept && !o.found && isProtection(o.name));
    return [...new Set([...ownPrayersOn(run), ...owed.map(o => o.name)])];
}

/**
 * A `disengage` clicks protection prayers by itself: those owed go to it as the engine's own do, switched off once nothing
 * attacks the bot. One found on at the start is the plan's to keep, unless it is the wrong one there. Returns those that show off and that a click may still switch on: one of its own would undo that.
 */
export function giveOwedProtections(run: PlanRun): { name: string; at: number }[] {
    const s = stateOrNull(run);
    // In a dangerous stretch its own prayer is the right one, whatever stands beside the bot: the disengage puts that one on.
    const way = s && wayPrayerAt(s);
    const wrong = (name: string) => s !== null && (way === null ? wrongOn(name, s) : prayerIndex(name) !== way);
    const protections = run.owedPrayers.filter(
        o => !o.kept && (!o.found || wrong(o.name)) && FLICK_PRAYERS.some(name => name === o.name),
    );
    for (const o of protections) run.ownPrayers.add(prayerIndex(o.name)!);
    run.owedPrayers = run.owedPrayers.filter(o => !protections.includes(o));
    if (!s) return [];
    return stillOwed(protections, s).flatMap(({ name, at }) =>
        prayerActive(s, prayerIndex(name)!) ? [] : [{ name, at }],
    );
}
