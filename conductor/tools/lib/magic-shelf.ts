// The start of routes/skill-magic.ts by what tools/magic-shelf.ts reckons.

/**
 * The Conductor's. From 14,900 a run 1,000 slower than reckoned (played), or the dearest death (8,570 reckoned on 117 Natures and
 * 290 Laws), ends under the record of 24,243; both together may end some 200 over it.
 */
const YES_TO = 14_900;
const NO_FROM = 19_900;

/** Whether to start, for a run of `ticks` without a death and as many of the two staffs as the shelf has. */
export function verdict(ticks: number, staffs: number, enough = true): string {
    if (!enough || staffs === 0 || ticks >= NO_FROM) return 'NO';
    return ticks <= YES_TO ? 'YES' : 'DO NOT START, ask the Conductor';
}
