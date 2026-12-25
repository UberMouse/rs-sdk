import type { RsOpsAutocompact, RsOpsAutocompactCheck, RsOpsAutocompactMode, RsOpsIdle } from '../types'
import { asNonEmptyString, asRecord, asString, cleanWhat, formatAge, isIdle, msSince } from './util'

/**
 * Autocompact's pure half: no `$`, no atoms, so autocompact.tsx and its tests share one copy of
 * each rule. Main-loop rules only: subagent compaction is out of scope. Ported from kawaka's kx-ops
 * autocompact-model.ts, without its PR-done rule (rule 4) and its in-flight registry: here rule 1
 * reads the conductor's hand-kept `inFlight` alone.
 */

/**
 * Rule 1 fires above this context percent (of the model's full window: about 250k tokens on a 1M
 * model; it goes off near 270k, at the next idle moment). Measured over 52 cycles, 2026-12-25: a
 * compaction costs as much as some 13 working calls, so lower is dearer, not cheaper. Best with the short
 * resume: 260k, and 220k to 310k within 2%. Claude Code compacts by itself near 367k, so stay under 33.
 */
export const CONDUCTOR_PERCENT = 25
/** Rule 2, the failsafe, arms at or above this. */
export const FAILSAFE_PERCENT = 75
/** At most one attempt (compaction, veto or failure) in this window. */
export const DEBOUNCE_MS = 20 * 60_000
/** After an attempt, a re-trigger also needs the percent this far above the first reading after it. */
export const REGROWTH_POINTS = 10
/** How long the failsafe's toast gives the person to type before it compacts. */
export const FAILSAFE_WINDOW_MS = 60_000
/** `compact` holds the hook that calls it for the whole compaction, so turn.complete defers its check. */
export const DEFER_MS = 1_000
export const TICK_MS = 60_000
/**
 * How long a prompt submitted into a turn keeps checks off after that turn ends, when no turn has
 * started since. One typed over the turn starts its own once the turn ends; one delivered into
 * it never does, and nothing at submit time tells the two apart.
 */
export const QUEUED_HOLD_MS = 5 * 60_000
/**
 * Rule 3, opt-in per session (`/rs-autocompact stale on`): a main loop idle this long is compacted
 * at STALE_PERCENT or more. A session left open overnight comes back to a cold prompt cache, so its
 * first prompt re-reads the whole window; compacting while nobody waits makes that read small.
 * Off by default: it also compacts sessions that are never resumed, and a session resumed into a
 * new process (`claude --resume`) starts with no idle time to measure.
 */
export const STALE_IDLE_MS = 6 * 60 * 60_000
export const STALE_PERCENT = 20
/**
 * The opening line every rs-ops compaction asks its summary to start with. A compaction a plugin
 * starts is recorded with `trigger: "manual"`, the same as a typed `/compact`, so the summary is
 * the only place the transcript can say rs-ops made it.
 */
export const COMPACTION_MARK = 'Compacted by rs-ops autocompact'

/** The run's state file under the directory the session works in (the durable-state skill). */
export const RUN_STATE_FILE = '.durable-state/state.json'

/**
 * The run rule 1 judges, from the state files found (the working directory's first, then the
 * project root's): the one naming this session, else the first found, so the status line still
 * says whose run sits there; null when none was found.
 */
export function pickRun<R extends { json: unknown }>(runs: readonly R[], sessionId: string): R | null {
  return runs.find(run => asString(asRecord(run.json)?.sessionId) === sessionId) ?? runs[0] ?? null
}

/**
 * The length rule 1 asks its summary to stay under. A compaction takes as long as its summary is to
 * write, and each summary is input to the next: with no limit, one conductor's grew from 15k to 99k
 * characters over four days, and its compactions from 45 s to over 4 min (2026-12-24). Asked for 15k it
 * writes 17k, some 5k of it rules that the run's rules file holds.
 */
export const CONDUCTOR_SUMMARY_MAX_CHARS = 12_000

/** The skills whose state.json runs dispatch background agents and idle waiting on them. */
const CONDUCTOR_SKILLS: readonly string[] = ['conductor', 'sdd-loop']

/** The userConfig value as a mode; anything unexpected reads as the default, `on`. */
export function parseMode(value: unknown): RsOpsAutocompactMode {
  return value === 'conductor-only' || value === 'off' ? value : 'on'
}

/** Whether state.json is a conductor run that is still going: its skill is a conductor's and its phase is not `done`. */
export function isConductorRun(stateJson: unknown): boolean {
  const state = asRecord(stateJson)
  const skill = state?.skill
  return typeof skill === 'string' && CONDUCTOR_SKILLS.includes(skill) && state?.phase !== 'done'
}

/** One hand-kept `inFlight` entry of state.json. */
export interface InFlightEntry {
  kind: string;
  id: string;
  what: string;
}

/**
 * state.json's hand-kept `inFlight` entries that will wake the conductor: everything but a `gate`,
 * which waits on the person, not on background work. Read defensively: a missing or malformed
 * part contributes nothing.
 */
export function wakingInFlight(stateJson: unknown): InFlightEntry[] {
  const handKept = asRecord(stateJson)?.inFlight
  return (Array.isArray(handKept) ? handKept : []).flatMap(entry => {
    const record = asRecord(entry)
    if (record === null || record.kind === 'gate') {
      return []
    }
    return [{ kind: asString(record.kind) ?? '', id: asString(record.id) ?? '', what: asString(record.what) ?? '' }]
  })
}

/**
 * What rule 1 counts as in flight for this session's run, or null when rule 1 does not apply to
 * it: no conductor run, or state.json's `sessionId` names another session or none (state.json is
 * per worktree, and other sessions may share the worktree, so a hand-kept entry of a run with no
 * owner may be another session's).
 */
export function conductorInFlight(stateJson: unknown, sessionId: string): InFlightEntry[] | null {
  if (!isConductorRun(stateJson)) {
    return null
  }
  return asNonEmptyString(asRecord(stateJson)?.sessionId) === sessionId ? wakingInFlight(stateJson) : null
}

/** How many `standingInstructions` state.json holds, the strings only. */
export function standingCount(stateJson: unknown): number {
  const list = asRecord(stateJson)?.standingInstructions
  return Array.isArray(list) ? list.filter(item => typeof item === 'string').length : 0
}

/** The path of the run's rules file: state.json's `workingRules` when it is absolute, else null. */
export function rulesFile(stateJson: unknown): string | null {
  const path = asNonEmptyString(asRecord(stateJson)?.workingRules)
  return path?.startsWith('/') === true ? path : null
}

/**
 * Whether a rules file holds the one reading order (the durable-state skill). The resume hook
 * (`.claude/hooks/durable-state-resume.sh`) makes the same check, so both point to the same place.
 */
export function hasReadingOrder(rulesText: string): boolean {
  return /^## After a compaction/m.test(rulesText)
}

/**
 * Whether a prompt submitted into a turn still keeps checks off at `now`: while that turn runs,
 * and for QUEUED_HOLD_MS after it ends unless a turn starts first (turn.start clears the hold).
 * An end time that does not parse keeps the hold.
 */
export function isQueuedHold(ac: RsOpsAutocompact, now: number): boolean {
  if (ac.queuedTurnId === null) {
    return false
  }
  if (ac.queuedTurnEndedAt === null) {
    return true
  }
  const sinceEnd = msSince(ac.queuedTurnEndedAt, now)
  return sinceEnd === null || sinceEnd < QUEUED_HOLD_MS
}

/**
 * `ac` with `percent` taken as a reading: the first defined one after a compaction becomes the
 * baseline the regrowth rule measures from.
 */
export function withReading(ac: RsOpsAutocompact, percent: number | undefined): RsOpsAutocompact {
  if (percent === undefined || !ac.isAwaitingBaseline) {
    return ac
  }
  return { ...ac, baseline: percent, isAwaitingBaseline: false }
}

/**
 * Why no attempt may run at `percent`, or null when one may: none in the last DEBOUNCE_MS, a
 * reading since the last compaction, and the percent REGROWTH_POINTS above that first reading. A
 * last attempt whose time does not parse does not debounce.
 */
export function retriggerBlock(ac: RsOpsAutocompact, percent: number, now: number): string | null {
  const sinceAttempt = msSince(ac.lastAttemptAt, now)
  if (sinceAttempt !== null && sinceAttempt < DEBOUNCE_MS) {
    return `debounced: the last attempt was ${formatAge(sinceAttempt)} ago, quiet for ${formatAge(DEBOUNCE_MS - sinceAttempt)} more`
  }
  if (ac.isAwaitingBaseline) {
    return 'awaiting the first context reading since the last compaction'
  }
  if (ac.baseline !== null && percent < ac.baseline + REGROWTH_POINTS) {
    return `regrowth: at ${percent}%, needs ${ac.baseline + REGROWTH_POINTS}% (the first reading since the last attempt was ${ac.baseline}%)`
  }
  return null
}

/** Whether another attempt may run at `percent` (`retriggerBlock` finds nothing in the way). */
export function canRetrigger(ac: RsOpsAutocompact, percent: number, now: number): boolean {
  return retriggerBlock(ac, percent, now) === null
}

/** Why the main loop is not idle, for a decision's reason. */
function notIdleReason(idle: RsOpsIdle): string {
  if (idle.running) {
    return 'a main-loop turn is running'
  }
  if (idle.pendingSubmits > 0) {
    return `${idle.pendingSubmits} submitted prompt(s) have not started their turn yet`
  }
  return 'no main-loop turn has ended yet this session'
}

/** Why `isQueuedHold` holds, for a decision's reason. */
function queuedHoldReason(ac: RsOpsAutocompact, now: number): string {
  const turn = `a prompt was submitted into turn ${ac.queuedTurnId ?? '?'}`
  if (ac.queuedTurnEndedAt === null) {
    return `held: ${turn}, still running`
  }
  const sinceEnd = msSince(ac.queuedTurnEndedAt, now)
  return sinceEnd === null
    ? `held: ${turn}, whose end time does not parse`
    : `held: ${turn}; the hold lapses in ${formatAge(QUEUED_HOLD_MS - sinceEnd)} unless a turn starts`
}

/** Rule 1's view of this session's run: its in-flight work, and one line saying what was read. */
export interface ConductorStatus {
  /** `conductorInFlight`'s answer: null when rule 1 does not apply to this session's run. */
  inFlight: InFlightEntry[] | null;
  note: string;
}

/**
 * `conductorInFlight` with the reason beside it. `run` is the state.json found (its path and
 * parsed JSON), or null when there is none or it does not parse.
 */
export function conductorStatus(run: { path: string; json: unknown } | null, sessionId: string): ConductorStatus {
  if (run === null) {
    return { inFlight: null, note: `no readable state.json (${RUN_STATE_FILE})` }
  }
  const state = asRecord(run.json)
  const skill = asString(state?.skill) ?? 'no skill'
  const phase = asString(state?.phase) ?? 'no phase'
  const described = `${run.path} (${skill}, phase ${phase})`
  if (!isConductorRun(run.json)) {
    return { inFlight: null, note: `${described} is not a running conductor (${CONDUCTOR_SKILLS.join(' or ')}, phase not done)` }
  }
  const owner = asNonEmptyString(state?.sessionId)
  if (owner === null) {
    return { inFlight: null, note: `${described} names no session, so its inFlight may be another session's` }
  }
  if (owner !== sessionId) {
    return { inFlight: null, note: `${described} belongs to session ${owner}` }
  }
  return { inFlight: conductorInFlight(run.json, sessionId), note: `${described} is this session's` }
}

export interface AutocompactInputs {
  mode: RsOpsAutocompactMode;
  ac: RsOpsAutocompact;
  idle: RsOpsIdle;
  /** `context.percent`; undefined right after a compaction (and in a fresh session) until the next response. */
  percent: number | undefined;
  /** Rule 1's view of the run; null when it was not read (at or under 25%, state.json is not). */
  conductor: ConductorStatus | null;
  now: number;
}

export type AutocompactVerdict = 'none' | 'conductor' | 'failsafe' | 'stale'

/** The rules as rs-ops numbers them in its texts. */
export type AutocompactRule = Exclude<AutocompactVerdict, 'none'>

const RULE_NUMBER: Readonly<Record<AutocompactRule, number>> = { conductor: 1, failsafe: 2, stale: 3 }

export interface AutocompactDecision {
  rule: AutocompactVerdict;
  /** One line: what made the rule apply, or the first thing in the way of each. */
  reason: string;
}

/** Why rule 1 does not apply at `percent`, or null when it does. */
function conductorBlock(conductor: ConductorStatus | null, percent: number): string | null {
  if (percent <= CONDUCTOR_PERCENT) {
    return `at ${percent}%, not over ${CONDUCTOR_PERCENT}%`
  }
  if (conductor === null) {
    return 'state.json was not read'
  }
  if (conductor.inFlight === null) {
    return conductor.note
  }
  if (conductor.inFlight.length === 0) {
    return `${conductor.note}, but nothing is in flight (no inFlight entry other than a gate)`
  }
  return null
}

/** Why rule 3 does not apply, or null when it does: switched on, idle STALE_IDLE_MS, at STALE_PERCENT. */
function staleBlock(ac: RsOpsAutocompact, idle: RsOpsIdle, percent: number, now: number): string | null {
  if (!ac.isStaleOn) {
    return 'off (opt in with /rs-autocompact stale on)'
  }
  const idleMs = msSince(idle.idleSince, now)
  if (idleMs === null || idleMs < STALE_IDLE_MS) {
    return `idle ${idleMs === null ? 'for an unreadable time' : formatAge(idleMs)}, needs ${formatAge(STALE_IDLE_MS)}`
  }
  if (percent < STALE_PERCENT) {
    return `idle ${formatAge(idleMs)} but at ${percent}%, under ${STALE_PERCENT}%`
  }
  return null
}

/**
 * Which rule applies now, and why. Rule 1: this session's conductor run with work in flight, above
 * 25%. Rule 3 (switched on per session): idle 6 h at 20% or more. Rule 2 (mode `on` only): any
 * other idle main session at 75% or more. None of them while a turn runs or may be about to
 * (`isQueuedHold`), nor with no percent known, nor inside the debounce.
 */
export function decide(inputs: AutocompactInputs): AutocompactDecision {
  const { mode, ac, idle, percent, now } = inputs
  const none = (reason: string): AutocompactDecision => ({ rule: 'none', reason })
  if (mode === 'off') {
    return none('the global setting is off')
  }
  if (!ac.isSessionOn) {
    return none('off for this session (/rs-autocompact on)')
  }
  if (!isIdle(idle)) {
    return none(notIdleReason(idle))
  }
  if (isQueuedHold(ac, now)) {
    return none(queuedHoldReason(ac, now))
  }
  if (percent === undefined) {
    return none('no context reading (a fresh window, or just compacted)')
  }
  const blocked = retriggerBlock(ac, percent, now)
  if (blocked !== null) {
    return none(blocked)
  }
  const conductorBlocked = conductorBlock(inputs.conductor, percent)
  if (conductorBlocked === null) {
    const count = inputs.conductor?.inFlight?.length ?? 0
    return { rule: 'conductor', reason: `rule 1: ${inputs.conductor?.note ?? ''}, ${count} in flight, at ${percent}%` }
  }
  // Before rule 2: whoever switched it on is away, so a toast's 60 s window would only delay it.
  const staleBlocked = staleBlock(ac, idle, percent, now)
  if (staleBlocked === null) {
    return { rule: 'stale', reason: `rule 3: idle ${formatAge(msSince(idle.idleSince, now) ?? 0)} at ${percent}%, at or over ${STALE_PERCENT}%` }
  }
  if (mode === 'on' && percent >= FAILSAFE_PERCENT) {
    return { rule: 'failsafe', reason: `rule 2: idle at ${percent}%, at or over ${FAILSAFE_PERCENT}%` }
  }
  const failsafe = mode === 'on' ? `at ${percent}%, under ${FAILSAFE_PERCENT}%` : `off (global setting ${mode})`
  const stale = ac.isStaleOn ? `; rule 3: ${staleBlocked}` : ''
  return none(`rule 1: ${conductorBlocked}; rule 2: ${failsafe}${stale}`)
}

export interface ConductorBrief {
  percent: number;
  statePath: string;
  /** state.json's hand-kept `inFlight` entries that will wake the conductor. */
  inFlight: readonly InFlightEntry[];
  /** How many `standingInstructions` state.json holds; the summary points at them, never copies them. */
  standingCount: number;
  /** The rules file, when it was read and `hasReadingOrder`; else null. With one, the summary names it and gives no reading list of its own. */
  rulesPath: string | null;
}

function itemLine(item: InFlightEntry): string {
  const what = cleanWhat(item.what)
  return `  - ${cleanWhat(item.kind)} ${cleanWhat(item.id)}${what === '' ? '' : `: ${what}`}`
}

/**
 * The instructions' first line: the summary opens with the COMPACTION_MARK line, which is how the
 * transcript tells an rs-ops compaction from a typed `/compact`.
 */
export function provenanceLine(rule: AutocompactRule, percent: number): string {
  return `Begin the summary with this line, verbatim: "${COMPACTION_MARK} (rule ${RULE_NUMBER[rule]}, ${percent}%)."`
}

/**
 * A summary that kept "Latest user instruction: <a message hours old>" made a resumed conductor act
 * on it as current (it took live runners for dead after a restart the user had long recovered
 * from). Every kept user message carries its time and whether it was acted on.
 */
const TIMED_USER_LINE =
  "Give every user message you keep its time (UTC) and say whether it was already acted on; call one the latest only if nothing came after it."

/** Summaries estimated counters ("runsSinceRetro about 4" when it was 7); the resumed session trusts them. */
const COUNTERS_LINE = 'Quote counts and numbers from state.json exactly, or leave them out; never estimate them.'

/** A resumed conductor read interim agent notices as deaths and dispatched duplicates. */
const INTERIM_NOTICE_LINE =
  "An agent whose notification says it completed but is waiting on its own background work is still in flight: list it as running, not done."

/**
 * Rule 1's compaction instructions: what a conductor must still know when it wakes, and what to
 * leave out because it is on disk or loaded again anyway.
 */
export function conductorInstructions(brief: ConductorBrief): string {
  const items = brief.inFlight.map(itemLine)
  const statePath = cleanWhat(brief.statePath)
  const rulesPath = brief.rulesPath === null ? null : cleanWhat(brief.rulesPath)
  // One reading order: a list in the summary, one in the skill and one in the rules file had a
  // conductor re-read some 145k characters after each compaction, almost all of it unused.
  const resume =
    rulesPath === null
      ? [
          `After the compaction, before any other action, re-read ${statePath} and follow the resume steps of the skill it names.`,
          `Do not copy state.json's standingInstructions (${brief.standingCount} now). Write instead: "Read every entry of standingInstructions in ${statePath}; they are the user's words and still bind." Keep verbatim only a user instruction that is not in there yet.`,
        ]
      : [
          `Right after the first line write: "Before any other action read ${rulesPath}; its section 'After a compaction' is the whole reading order." Write no other list of things to read.`,
          `Leave out every rule that file holds. A rule, refusal or approval that may not be in it: one line, marked "(only here)".`,
          `Do not copy state.json's standingInstructions (${brief.standingCount} now); they are the user's words, still bind, and stand in ${statePath}. Step 2 of that section says which of them to read: name the step, and give no rule of your own for it. Keep verbatim only a user instruction that is not in there yet.`,
        ]
  return [
    provenanceLine('conductor', brief.percent),
    `rs-ops autocompact: this conductor was idle at ${brief.percent}% context, waiting on background work.`,
    `Keep the whole summary under ${CONDUCTOR_SUMMARY_MAX_CHARS} characters, however long the previous summary was: rewrite that one, never carry its sections over.`,
    'Keep in the summary, verbatim, the background work in flight (ids and what lines); its notifications will wake you:',
    ...items,
    ...resume,
    `Leave out rules from CLAUDE.md, memory, system reminders and skills: they are loaded again or read from disk after the compaction.${rulesPath === null ? ' Name a skill to re-read; do not restate it.' : ''}`,
    'Leave out finished requests, landed commits and settled problems, unless something still open depends on one: then one line.',
    'For a fact that is in a file, give the path, not the content. Keep a still-needed fact that is in no file, in one line, and mark it "(only here: save it to state.json)".',
    'Keep the current goal and task (id, status, the agent and bot or worker account on it) and any open gate.',
    'For each runner, keep what it was last told and when (UTC), and what you expect from it next.',
    'Keep every open promise (what is owed, to whom, on which event), and the ids of the agents, threads and messages still in use.',
    INTERIM_NOTICE_LINE,
    COUNTERS_LINE,
    TIMED_USER_LINE,
    'Drop tool payloads: file contents, command output, logs and diffs; keep only their conclusions.',
  ].join('\n')
}

/** Rule 2's compaction instructions: keep the thread, whatever the session was doing. */
export function failsafeInstructions(percent: number): string {
  return [
    provenanceLine('failsafe', percent),
    `rs-ops failsafe autocompact: this session was idle at ${percent}% context.`,
    "Keep the thread: the user's current request and goal, decisions made and why, open questions, and the next step.",
    'Keep every instruction the user gave verbatim.',
    TIMED_USER_LINE,
    'Drop tool payloads: file contents, command output, logs and diffs; keep only their conclusions.',
  ].join('\n')
}

/** Rule 3's compaction instructions: the person left this session idle for hours and will return to it. */
export function staleInstructions(percent: number, idleMs: number): string {
  return [
    provenanceLine('stale', percent),
    `rs-ops idle-hours autocompact: this session was idle ${formatAge(idleMs)} at ${percent}% context.`,
    "Keep the thread: the user's current request and goal, decisions made and why, open questions, and the next step.",
    'Keep every instruction the user gave verbatim, and any background work still in flight (ids and what it is).',
    TIMED_USER_LINE,
    'Drop tool payloads: file contents, command output, logs and diffs; keep only their conclusions.',
  ].join('\n')
}

const STATUS_WHY: Readonly<Record<AutocompactRule, string>> = {
  conductor: 'conductor idle',
  failsafe: 'failsafe idle',
  stale: 'idle for hours',
}

/** The status line's wording without its `rs-ops autocompact: ` prefix. */
export function statusBody(rule: AutocompactRule, percent: number, skip: string | null): string {
  const why = STATUS_WHY[rule]
  return skip === null ? `compacted at ${percent}% (${why})` : `vetoed at ${percent}% (${why}) · ${cleanWhat(skip)}`
}

/** The status line after an attempt, e.g. `rs-ops autocompact: compacted at 43% (conductor idle)`. */
export function statusText(rule: AutocompactRule, percent: number, skip: string | null): string {
  return `rs-ops autocompact: ${statusBody(rule, percent, skip)}`
}

export const AUTOCOMPACT_FAILSAFE_TOAST = 'rs-ops autocompact: compacting in 60s · type to cancel'

export const AUTOCOMPACT_CANCELLED_TOAST = 'rs-ops autocompact: cancelled'

/** What bare `/rs-autocompact` reports beyond the switches: everything a decision reads. */
export interface AutocompactDiagnostic {
  ac: RsOpsAutocompact;
  /** `currentPercent` as a check would read it. */
  percent: number | undefined;
  /** Whether this load's 60 s tick is running; a load whose session.start never ran has none. */
  isTicking: boolean;
  conductor: ConductorStatus;
  /** `decide` evaluated as the command ran, with state.json read whatever the percent. */
  now: AutocompactDecision;
  nowMs: number;
}

const MAX_LISTED = 5

function ago(iso: string | null, now: number): string {
  const since = msSince(iso, now)
  return since === null ? 'at an unreadable time' : `${formatAge(since)} ago`
}

function checkLine(check: RsOpsAutocompactCheck | null, now: number): string {
  if (check === null) {
    return 'last check: none since this session loaded the state'
  }
  const at = check.percent === null ? '' : ` at ${check.percent}%`
  return `last check: ${ago(check.at, now)}${at}: ${check.rule}: ${check.reason}`
}

function attemptLine(ac: RsOpsAutocompact, now: number): string {
  if (ac.lastAttemptAt === null) {
    return 'last attempt: none this session'
  }
  const baseline = ac.isAwaitingBaseline
    ? 'awaiting its first reading'
    : ac.baseline === null
      ? 'no baseline'
      : `first reading since ${ac.baseline}%, re-trigger at ${ac.baseline + REGROWTH_POINTS}%`
  return `last attempt: ${ago(ac.lastAttemptAt, now)} (${baseline})`
}

function inFlightLine(conductor: ConductorStatus): string {
  const list = conductor.inFlight ?? []
  const shown = list.slice(0, MAX_LISTED).map(entry => `${cleanWhat(entry.kind)} ${cleanWhat(entry.id)}`)
  const more = list.length > MAX_LISTED ? `, ${list.length - MAX_LISTED} more` : ''
  return `in flight: ${list.length === 0 ? 'nothing' : `${shown.join(', ')}${more}`}`
}

/** The diagnostic's lines, one fact each. */
export function diagnosticLines(d: AutocompactDiagnostic): string[] {
  const { ac, nowMs } = d
  const source = ac.isMeasured ? 'the last session.measure' : 'session usage, no measure seen yet'
  const hold = ac.queuedTurnId === null ? 'none' : isQueuedHold(ac, nowMs) ? queuedHoldReason(ac, nowMs) : 'lapsed'
  const failsafe = ac.failsafe === null ? 'closed' : `open (window ${ac.failsafe.id})`
  const cancelled = ac.cancelledFor === null ? '' : `; last cancelled for the idle episode from ${ac.cancelledFor}`
  return [
    `now: ${d.now.rule === 'none' ? 'would not compact' : `would act (${d.now.rule})`}: ${d.now.reason}`,
    checkLine(ac.lastCheck, nowMs),
    `checks: ${d.isTicking ? `every ${TICK_MS / 1000}s, and ${DEFER_MS / 1000}s after each main-loop turn` : 'NOT RUNNING: no tick in this load (expected only with the global setting off)'}`,
    `context: ${d.percent === undefined ? 'no reading' : `${d.percent}%`} (from ${source})`,
    attemptLine(ac, nowMs),
    `queued-prompt hold: ${hold}`,
    `failsafe window: ${failsafe}${cancelled}`,
    `run: ${d.conductor.note}`,
    inFlightLine(d.conductor),
    `idle-hours rule (3): ${ac.isStaleOn ? `on: compacts after ${formatAge(STALE_IDLE_MS)} idle at ${STALE_PERCENT}% or more` : 'off (/rs-autocompact stale on)'}`,
  ]
}
