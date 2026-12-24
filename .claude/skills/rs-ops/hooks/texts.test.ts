import { expect, test } from 'claude-code/testing'

import {
  AUTOCOMPACT_CANCELLED_TOAST,
  AUTOCOMPACT_FAILSAFE_TOAST,
  CONDUCTOR_SUMMARY_MAX_CHARS,
  conductorInstructions,
  failsafeInstructions,
  staleInstructions,
  statusText,
} from './autocompact-model'

/**
 * Every text rs-ops puts in front of the model or the person names rs-ops first. The transcript
 * records a compaction's instructions with no plugin field, so the text is the only way to tell
 * which mod wrote it. A compaction's instructions open with the provenance line, so their second
 * line is the one held to the prefix. Toasts and status lines are held to `rs-ops <feature>: `.
 */

const MODEL = /^rs-ops[ :]/
const TOAST_OR_STATUS = /^rs-ops autocompact: /

function secondLine(text: string): string {
  return text.split('\n')[1] ?? ''
}

const BRIEF = { percent: 40, statePath: '/r/.durable-state/state.json', inFlight: [{ kind: 'agent', id: 'a1', what: 'runner' }], standingCount: 3 }

// A new text belongs in this table, or it ships unchecked.
const TEXTS: Readonly<Record<string, { text: string; opens: RegExp }>> = {
  'conductorInstructions': { text: secondLine(conductorInstructions(BRIEF)), opens: MODEL },
  'failsafeInstructions': { text: secondLine(failsafeInstructions(80)), opens: MODEL },
  'staleInstructions': { text: secondLine(staleInstructions(30, 7 * 3_600_000)), opens: MODEL },
  'statusText compacted': { text: statusText('conductor', 40, null), opens: TOAST_OR_STATUS },
  'statusText vetoed': { text: statusText('failsafe', 80, 'blocked'), opens: TOAST_OR_STATUS },
  'AUTOCOMPACT_FAILSAFE_TOAST': { text: AUTOCOMPACT_FAILSAFE_TOAST, opens: TOAST_OR_STATUS },
  'AUTOCOMPACT_CANCELLED_TOAST': { text: AUTOCOMPACT_CANCELLED_TOAST, opens: TOAST_OR_STATUS },
}

test('every rs-ops text names rs-ops first', () => {
  for (const [name, { text, opens }] of Object.entries(TEXTS)) {
    expect({ name, isNamed: opens.test(text) }).toEqual({ name, isNamed: true })
  }
})

// Lessons from conductor transcripts (2026-10..12): a summary that called a 4-hour-old user
// message the latest made a resumed conductor take live runners for dead; estimated counters and
// interim agent notices misled resumes too. Every rule's instructions carry these lines.
test('every compaction asks for timed user messages; the conductor also for exact counters, runner directives and interim notices', () => {
  const timed = /Give every user message you keep its time \(UTC\)/
  for (const text of [conductorInstructions(BRIEF), failsafeInstructions(80), staleInstructions(30, 7 * 3_600_000)]) {
    expect(timed.test(text)).toBe(true)
  }
  const conductor = conductorInstructions(BRIEF)
  expect(conductor).toContain('never estimate them')
  expect(conductor).toContain('what it was last told and when')
  expect(conductor).toContain('waiting on its own background work is still in flight')
})

// Without these a conductor's summary grew at each compaction, from 15k to 99k characters, and the
// compaction with it, from 45 s to over 4 min (2026-12-20..24).
test('the conductor summary is capped, and points at what is on disk or loaded again', () => {
  const conductor = conductorInstructions(BRIEF)
  expect(conductor).toContain(`under ${CONDUCTOR_SUMMARY_MAX_CHARS} characters, however long the previous summary was`)
  expect(conductor).toContain("Do not copy state.json's standingInstructions (3 now)")
  expect(conductor).toContain(`Read every entry of standingInstructions in ${BRIEF.statePath}`)
  expect(conductor).toContain('Keep verbatim only a user instruction that is not in there yet')
  expect(conductor).toContain('Leave out rules from CLAUDE.md, memory')
  expect(conductor).toContain('Leave out finished requests')
  expect(conductor).toContain('only here: save it to state.json')
})
