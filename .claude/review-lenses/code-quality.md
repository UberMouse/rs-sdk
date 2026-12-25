# Lens: code quality

Is this well-written TypeScript that the next author can read, trust and change? Game behaviour
belongs to the other lenses; this one judges the code as code.

## Criteria

- **Q1 Types.** `bun run verify:conductor` (which type-checks `tsconfig.verify.json`, conductor/ included) is clean. No `any`, `as`, or `!`
  hiding a value that can be absent or the wrong shape at runtime (SDK state fields marked
  optional, `find` results). `ctx.memory` is typed by the task's `memory` factory and read without
  a cast or a narrowing of `unknown`. Params types come from the zod schema
  (`z.infer`), not a hand-written copy. Unions over loose strings where the set is closed. A method that
  wrappers pass on is required in its interface, never optional and called with `?.`: a wrapper that
  forgets it must fail to compile, not switch it off.
- **Q2 Async hygiene.** Every promise is awaited or deliberately handled: no floating promises,
  no `async` callbacks in `forEach`, timers from `setTimeout`/`Promise.race` cleared, nothing left
  running after the step returns. In a step or op the answer is not `await` at all but `yield*` of
  an op (contract T7);
  `Date.now()` and timers in task logic are robustness R9. (Throwing for expected game outcomes is robustness R7, not this.)
- **Q3 Simplicity.** No dead code, unreachable branches or unused params/imports; no
  over-nesting a guard clause would flatten; standard array methods over manual index loops
  where they read better; game numbers (levels, coordinates, ids, limits) are named constants
  or params, not bare literals repeated across steps; no repeated work a local variable
  would hold (several `ctx.state()` scans for the same thing in one step).
- **Q4 Naming and shape.** Names say what a thing is in game terms (`logsInInventory`, not
  `n`); step names describe the state they handle; a step's `run` does one job, and logic two
  steps share is a helper in the task file (or `conductor/lib/` once a second task needs it).
- **Q5 Comments.** A comment explains **why** — the game behaviour, constraint or failure it
  guards against — and stands alone for a reader with only this file. Flag: comments that
  restate the code; references to the session, plan, review or a finding id; narration of the
  change ("now", "used to", "temporarily"); comments made wrong by the change, including
  existing ones above modified code; comments that survive the halving test (half as long,
  nothing a reader can act on lost) — give the shortened text.
- **Q6 Consistency.** `bun run fmt:check` and `bun run lint` (oxfmt, and oxlint with warnings
  denied) are clean for the changed files — mechanical style is theirs, so don't report what
  they check; a lint suppression comment (`oxlint-disable`) needs a reason that a plain-`run`
  decision step or another construct does not remove. Beyond them: relative imports, `zod/v4`, the
  reference task's layout (constants, params schema, memory type, `defineTask` with preflight then
  steps). Comment density like the
  neighbours'.
- **Q7 Logging.** `yield* log(…)` in a generator step (`ctx.log` elsewhere) for events the conductor or a runner will want in the NDJSON log
  (a failure with its message, a decision), not once per loop iteration. No stray
  `console.log`. Temporary debug logging carries one greppable tag (e.g. `[dbg:woodcutting]`)
  so it can be found and removed, and doesn't ship in a committed task.
- **Q8 Tests.** Each test is fast or guards a death, Iron Man status, lost items or a stop for good. Flag one that goes red only when somebody changes
  their mind: a removed thing still gone, a pinned number, name, wording or order, the code's table written twice, a copy of what a sweep, types or lint
  already catch. A rule of safety or of the game mode stays although it is a negative (user, 2026-12-25).
  A deleted test that touches one of the four things needs more than "a stronger test covers the same": flag it unless a trial fault was
  shown to turn the other test red. A fast one stays (2026-12-26: 11 of 16 trial faults went unseen).

## Bands

- **A** — a Q1 cast or `!` hiding a value you confirmed is absent on a normal path, or a Q2
  floating promise whose rejection goes unhandled or whose effect lands after the step
  returned (interleaving with the next step's actions).
- **B** — a Q1 hole on SDK data that can be absent (not yet seen absent) or an optional passed-on method; a Q2 promise or
  timer leak with no observed effect; a Q5 comment that is now wrong; duplicated logic within
  the change whose copies can drift; Q7 per-loop log spam or debug logging left in.
- **C** — Q3/Q4/Q6 clarity issues; a Q8 test that should go; Q5 trivial, narrating or over-long comments; magic numbers.
- **D** — style preferences the surrounding code doesn't follow either.
