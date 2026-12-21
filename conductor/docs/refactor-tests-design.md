# Refactor round 3, part B: test suite and dead code

Measured on clean `main` (f247b7e27 plus the R3 plan slices), 2026-12-21.

## Coverage baseline

`kx-build-slot -- bun test conductor/test --coverage`: 3621 tests in 170 files, 3619 pass, 1 fail.
All files: 67.94% functions, 90.52% lines. The one failure is `ranged-dragons: what applies > with a bow,
arrows and food on the surface it walks down, and with no arrows it does not`, stale after the promoted
ranged-dragons revision (98edc883b); that plan is on the hold list, so it is reported, not fixed here.
Any later test slice must keep both percentages at or above these.

## Measurements

- Test code: 56.9k lines of `.ts` under `conductor/test/`; the largest files are `lib/plan.test.ts` (2.7k),
  `tasks/combat.test.ts` (2.6k) and `plans/slayer.test.ts` (2.2k).
- Duplication: a normalized 8-line window scan over every test file finds 27 repeated windows (29 redundant
  starts), the biggest being a three-way `dialogGuardOn` copy in three integration tests and a `withPrayer`
  state helper in `actions/prayer.test.ts` and `tasks/combat.test.ts`. A shared world/state builder already
  exists (`test/world.ts`, `test/core/fixtures.ts`); inline `worldX` literals appear in only ~10 files, a few
  lines each. There are no giant repeated state literals left to replace.
- Dead code: a script over every `export` in non-test `conductor/**/*.ts`, counting identifier uses in
  conductor, wiki, sdk, `.claude`, bots and the lite client (scratchpad `dead2.ts`), then confirmed by grep.
    - No unreferenced module and no function declared and never used.
    - 182 exports are used only inside their own file (mostly `*Result`/`*Options` types and tuning constants):
      removing `export` changes no line count and no behaviour.
    - 142 exports are used only by tests. All but four are tuning constants or helpers deliberately exposed as
      test seams. The four with a single declaration (`patternsWithoutNote`, `knownTickRate`,
      `consistentWithRecord`, `checkPlanMethods`) are test-time guards or fixture builders (a catalog lint, a
      ledger fixture, an integration check, a plan-method guard), so deleting them would delete coverage, not dead code.

## Slices

| Slice                          | Scope                                  | Verdict                                                                               |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------- |
| B1 dead code plus tests        | none found beyond the 182 over-exports | not done: nothing to delete; un-exporting is churn at net 0 lines                     |
| B2 giant inline state literals | none repeat enough to matter           | not done: builders exist; ~30 duplicated lines in total                               |
| B3 table-driving               | about 43 lines                         | not done: under 0.1% of the suite, and each rewrite risks losing a distinct assertion |

Halving the suite is not realistic: the suite is lean (647 duplicate lines and about 43 table-drivable lines in
50.9k, from the first measurement), and coverage of functions is 68% already.
