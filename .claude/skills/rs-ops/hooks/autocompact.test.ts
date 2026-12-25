import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On, PromptEditInput } from 'claude-code'

import { COMPACTION_MARK, conductorInFlight } from './autocompact-model'
import { MINUTE, NOON, ROOT, SID, STATE_JSON, mockFs, mockSession, mockState, mockUi, passPrompts, passTurns, startSession } from './testkit'

const RUNNER_ID = 'a269d29eafaea444e'
const STANDING = "Don't assume any prior methods from your knowledge base are good"
const FAILSAFE_TOAST = 'rs-ops autocompact: compacting in 60s · type to cancel'

const OTHER_SID = '7f3c2a10-5b4e-4d8a-9c61-0e2f4b7a8d93'

const RUNNER = { kind: 'agent', id: RUNNER_ID, what: 'task-runner melee20 on conductor3' }
const GATE = { kind: 'gate', id: 'members-route', what: 'user to pick the Fishing route' }

const CONDUCTOR = {
  skill: 'conductor',
  phase: 'run',
  sessionId: SID,
  standingInstructions: [STANDING],
  inFlight: [RUNNER],
}

interface World {
  clock: MockClock;
  state: Map<string, unknown>;
  compactions: string[];
  toasts: string[];
  statuses: (string | undefined)[];
  /** `$.ui.log` lines, the debug sink's included. */
  logs: string[];
  /** What the engine's `$.session.usage()` reads: undefined for a window with no response yet. */
  usagePercent: number | undefined;
  /** A veto beneath rs-ops (a hook's, or a classic PreCompact block). */
  skip: string | undefined;
}

interface Setup {
  state?: unknown;
  /** A git worktree the session works in, with its own state.json; the project root stays ROOT. */
  worktree?: { cwd: string; state: unknown };
  /** Further files, by absolute path. */
  files?: Readonly<Record<string, string>>;
  usagePercent?: number;
  /** The main loop idle since this time (ms), as a session left open for hours finds it. */
  idleSince?: number;
}

function world(on: On, setup: Setup = {}): World {
  const state = mockState(
    on,
    setup.idleSince === undefined
      ? {}
      : { 'rs-ops.idle': { running: false, idleSince: new Date(setup.idleSince).toISOString(), queued: 0, pendingSubmits: 0 } },
  )
  const clock = mock.clock(on, { now: NOON })
  mockSession(on, { root: ROOT, cwd: setup.worktree?.cwd })
  mockFs(on, {
    ...setup.files,
    ...(setup.state === undefined ? {} : { [STATE_JSON]: JSON.stringify(setup.state) }),
    ...(setup.worktree === undefined ? {} : { [`${setup.worktree.cwd}/.durable-state/state.json`]: JSON.stringify(setup.worktree.state) }),
  })
  const ui = mockUi(on)
  const w: World = {
    clock,
    state,
    compactions: [],
    toasts: ui.toasts,
    statuses: ui.statuses,
    logs: ui.logs,
    usagePercent: setup.usagePercent,
    skip: undefined,
  }
  on('session.usage', () => ({ value: { startedAt: NOON, context: { window: 1_000_000, percent: w.usagePercent }, rateLimits: [] } }))
  on('session.compact', (_$, e) => {
    w.compactions.push(e.instructions ?? '')
    // A compaction leaves at least one message: its summary.
    return w.skip === undefined ? { messages: [{ role: 'user' as const, text: 'summary', toolUses: [] }] } : { skip: w.skip }
  })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  passPrompts(on)
  on('prompt.edit', (_$, e) => ({ text: e.text, cursor: e.cursor }))
  on('prompt.change', (_$, e) => ({ text: e.text }))
  passTurns(on)
  return w
}

async function measure($: Engine, w: World, percent: number | undefined): Promise<void> {
  await $.session.measure({ context: { window: 1_000_000, percent }, rateLimits: [], changed: ['context'] })
  await w.clock.settle()
}

/** A main-loop turn that ends with the context at `percent`, then the 1 s deferred check. */
async function turn($: Engine, w: World, turnId: string, percent: number | undefined): Promise<void> {
  await $.turn.start({ text: 'go', turnId })
  await measure($, w, percent)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId, reason: 'answer' })
  await w.clock.advance(1_000)
}

/**
 * The person typing into the prompt box. The kit's `Engine` type lists no `prompt.edit` call (it
 * is not an `EventCalls` member), so it is reached through the runtime noun.
 */
async function edit($: Engine, e: PromptEditInput): Promise<unknown> {
  const prompt = $.prompt as unknown as { edit: (input: PromptEditInput) => Promise<unknown> }
  return prompt.edit(e)
}


async function autocompactCommand($: Engine, w: World, args: string): Promise<string | undefined> {
  const result = await $.command.run({ command: 'rs-autocompact', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  await w.clock.settle()
  return result.text
}

test('an idle conductor over 25% compacts 1 s after its turn, listing its inFlight verbatim', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await measure($, w, 45)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await w.clock.advance(999)
  expect(w.compactions).toEqual([])

  await w.clock.advance(1)
  expect(w.compactions.length).toBe(1)
  const instructions = w.compactions[0] ?? ''
  expect(instructions.split('\n')[0]).toBe(`Begin the summary with this line, verbatim: "${COMPACTION_MARK} (rule 1, 45%)."`)
  expect(instructions).toContain(`  - agent ${RUNNER_ID}: task-runner melee20 on conductor3`)
  expect(instructions).not.toContain(STANDING)
  expect(instructions).toContain(`re-read ${STATE_JSON}`)
  expect(w.statuses).toEqual(['rs-ops autocompact: compacted at 45% (conductor idle)'])
})

const RULES = `${ROOT}/.durable-state/rules.md`

test('a run with a rules file has its summary name that file, and no second reading list', async ($, on) => {
  const w = world(on, {
    state: { ...CONDUCTOR, workingRules: RULES },
    files: { [RULES]: '# Rules\n\n## After a compaction, in this order\n1. This file.\n' },
  })
  await startSession($, w.clock)
  await turn($, w, 't1', 45)
  const instructions = w.compactions[0] ?? ''
  expect(instructions).toContain(`Before any other action read ${RULES}`)
  expect(instructions).toContain(`stand in ${STATE_JSON}. Step 2 of that section says which of them to read`)
  expect(instructions).not.toContain('re-read')
  expect(instructions).toContain(`  - agent ${RUNNER_ID}: task-runner melee20 on conductor3`)
})

test('a rules file that is missing leaves the summary with the skill resume steps', async ($, on) => {
  const w = world(on, { state: { ...CONDUCTOR, workingRules: RULES } })
  await startSession($, w.clock)
  await turn($, w, 't1', 45)
  expect(w.compactions).toHaveLength(1)
  expect(w.compactions[0]).toContain(`re-read ${STATE_JSON}`)
  expect(w.compactions[0]).not.toContain(RULES)
})

test('a rules file without the heading leaves the summary with the skill resume steps', async ($, on) => {
  const w = world(on, {
    state: { ...CONDUCTOR, workingRules: RULES },
    files: { [RULES]: '# Rules\n\nSee "## After a compaction" elsewhere.\n' },
  })
  await startSession($, w.clock)
  await turn($, w, 't1', 45)
  expect(w.compactions).toHaveLength(1)
  expect(w.compactions[0]).toContain(`re-read ${STATE_JSON}`)
  expect(w.compactions[0]).not.toContain(RULES)
})

test('conductorInFlight counts the hand-kept entries, gates aside, only when the run names this session', () => {
  expect(conductorInFlight(CONDUCTOR, SID)).toEqual([RUNNER])
  expect(conductorInFlight({ ...CONDUCTOR, inFlight: [GATE, RUNNER] }, SID)).toEqual([RUNNER])
  expect(conductorInFlight({ ...CONDUCTOR, inFlight: 'not a list' }, SID)).toEqual([])
  expect(conductorInFlight({ ...CONDUCTOR, sessionId: OTHER_SID }, SID)).toBeNull()
  const { sessionId: _owner, ...unowned } = CONDUCTOR
  expect(conductorInFlight(unowned, SID)).toBeNull()
  expect(conductorInFlight({ ...CONDUCTOR, sessionId: '' }, SID)).toBeNull()
  expect(conductorInFlight({ ...CONDUCTOR, phase: 'done' }, SID)).toBeNull()
  expect(conductorInFlight({ ...CONDUCTOR, skill: 'durable-state' }, SID)).toBeNull()
})

test('a conductor waiting only on a gate does not compact under rule 1', async ($, on) => {
  const w = world(on, { state: { ...CONDUCTOR, inFlight: [GATE] } })
  await startSession($, w.clock)
  await turn($, w, 't1', 60)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])
})

// 60% is under the failsafe's 75%, so the only rule that could compact here is rule 1.
test('a bystander at 60% is not compacted when the run names another session', async ($, on) => {
  const w = world(on, { state: { ...CONDUCTOR, sessionId: OTHER_SID } })
  await startSession($, w.clock)
  await turn($, w, 't1', 60)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])
})

const WORKTREE = `${ROOT}/.claude/worktrees/build`

test("a conductor working in a worktree compacts on its own run, not the project root's", async ($, on) => {
  const w = world(on, {
    state: { ...CONDUCTOR, sessionId: OTHER_SID },
    worktree: { cwd: WORKTREE, state: { ...CONDUCTOR, skill: 'sdd-loop', phase: 'implement' } },
  })
  await startSession($, w.clock)
  await turn($, w, 't1', 45)
  expect(w.compactions).toHaveLength(1)
  expect(w.compactions[0]).toContain(`${WORKTREE}/.durable-state/state.json`)
})

test('a state.json that does not parse never compacts under rule 1', async ($, on) => {
  const w = world(on)
  on('fs.exists', { path: STATE_JSON }, () => ({ value: true }))
  on('fs.read', { path: STATE_JSON }, () => ({ value: '{ not json' }))
  await startSession($, w.clock)
  await turn($, w, 't1', 60)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])
})

test('an undefined percent never compacts, measured or read from usage', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)
  // No measure yet: the tick falls back to usage(), which has no reading either.
  await w.clock.advance(MINUTE)
  await turn($, w, 't1', undefined)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])
  expect(w.toasts).not.toContain(FAILSAFE_TOAST)
})

test('nothing compacts mid-turn, nor between a turn and the prompt typed over it', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await measure($, w, 60)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])

  await $.prompt.submit({ text: 'also this', turnId: 't1', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await w.clock.advance(1_000)
  expect(w.compactions).toEqual([])

  await $.turn.start({ text: 'also this', turnId: 't2' })
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])
})

test('a task notification delivered into a turn holds checks off only for a while after that turn ends', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)

  await $.turn.start({ text: 'go', turnId: 't1' })
  await measure($, w, 60)
  await $.prompt.submit({ text: '<task-notification>', turnId: 't1', wait: false, origin: { kind: 'task-notification' } })
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])

  // No turn starts: the prompt reached the model inside t1.
  await w.clock.advance(5 * MINUTE)
  expect(w.compactions.length).toBe(1)
})

test('after a compaction the next waits 20 minutes and 10 points above the first reading after it', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)
  await turn($, w, 't1', 45)
  expect(w.compactions.length).toBe(1)

  // The compaction could not shrink the window: its first reading, 47, is the baseline.
  await turn($, w, 't2', 47)
  await w.clock.advance(20 * MINUTE)
  expect(w.compactions.length).toBe(1)

  await turn($, w, 't3', 56)
  expect(w.compactions.length).toBe(1)

  await turn($, w, 't4', 57)
  expect(w.compactions.length).toBe(2)
})

test('the failsafe toasts, then compacts an idle session at 75% after 60 s with keep-the-thread instructions', async ($, on) => {
  const w = world(on)
  await startSession($, w.clock)
  await turn($, w, 't1', 80)
  expect(w.toasts).toContain(FAILSAFE_TOAST)

  await w.clock.advance(59_000)
  expect(w.compactions).toEqual([])
  await w.clock.advance(1_000)
  expect(w.compactions.length).toBe(1)
  expect(w.compactions[0]).toContain('Keep the thread')
  expect(w.statuses).toEqual(['rs-ops autocompact: compacted at 80% (failsafe idle)'])
})

test('a turn inside the failsafe window ends the episode: the window closes without compacting', async ($, on) => {
  const w = world(on)
  await startSession($, w.clock)
  await turn($, w, 't1', 80)
  expect(w.toasts).toContain(FAILSAFE_TOAST)

  // A background agent's notification starts a turn of its own; no keystroke cancelled the window.
  await $.turn.start({ text: '<task-notification>', turnId: 't2' })
  await w.clock.advance(60_000)
  expect(w.compactions).toEqual([])
})



test('a session left idle for hours is not compacted while the idle-hours rule is off', async ($, on) => {
  const w = world(on, { usagePercent: 30, idleSince: NOON - 7 * 60 * MINUTE })
  await startSession($, w.clock)

  await w.clock.advance(2 * MINUTE)
  expect(w.compactions).toEqual([])
})

test('/rs-autocompact stale on compacts a session idle for hours, its summary told to name rule 3', async ($, on) => {
  const w = world(on, { usagePercent: 30, idleSince: NOON - 7 * 60 * MINUTE })
  await startSession($, w.clock)

  expect(await autocompactCommand($, w, 'stale on')).toBe(
    'the idle-hours rule is on for this session: idle 6 h at 20% or more compacts, unless autocompact is off.',
  )
  await w.clock.advance(MINUTE)

  expect(w.compactions.length).toBe(1)
  expect(w.compactions[0]?.split('\n')[0]).toBe(`Begin the summary with this line, verbatim: "${COMPACTION_MARK} (rule 3, 30%)."`)
  expect(w.statuses).toEqual(['rs-ops autocompact: compacted at 30% (idle for hours)'])
})

test('the failsafe is cancelled by prompt.edit and does not re-arm in that idle episode', async ($, on) => {
  const w = world(on)
  await startSession($, w.clock)
  await turn($, w, 't1', 80)
  expect(w.toasts).toContain(FAILSAFE_TOAST)

  await edit($, { origin: { kind: 'composer' }, text: '', cursor: 0, start: 0, end: 0, inputText: 'h' })
  await w.clock.settle()
  await w.clock.advance(3 * MINUTE)
  expect(w.compactions).toEqual([])
  expect(w.toasts.filter(text => text === FAILSAFE_TOAST).length).toBe(1)
  expect(w.toasts).toContain('rs-ops autocompact: cancelled')
})

test('off never compacts or arms', { options: { autocompact: 'off' } }, async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)
  await turn($, w, 't1', 90)
  await w.clock.advance(2 * MINUTE)
  expect(w.compactions).toEqual([])
  expect(w.toasts).not.toContain(FAILSAFE_TOAST)
  expect(await autocompactCommand($, w, '')).toContain('global setting: off')
})

test('a /compact the person ran leaves no stale percent for the next tick to act on', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)
  await autocompactCommand($, w, 'off')
  await turn($, w, 't1', 45)
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'long history', toolUses: [] }] })
  expect(w.compactions).toEqual([''])

  await autocompactCommand($, w, 'on')
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([''])
})

test('/rs-autocompact off stops this session compacting, and on lets it again', async ($, on) => {
  const w = world(on, { state: CONDUCTOR })
  await startSession($, w.clock)
  expect(await autocompactCommand($, w, 'off')).toContain('off for this session')
  await turn($, w, 't1', 45)
  await w.clock.advance(MINUTE)
  expect(w.compactions).toEqual([])

  expect(await autocompactCommand($, w, 'on')).toContain('on for this session')
  await turn($, w, 't2', 45)
  expect(w.compactions.length).toBe(1)
})
