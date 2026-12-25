// The start of routes/skill-magic.ts by what tools/magic-shelf.ts reckons.

/** With a run 1,000 slower than reckoned (played) and one death with the coins on it (7,600), still under the record of 24,243. */
const YES_TO = 15_600;
const NO_FROM = 19_900;

/** Whether to start, for a run of `ticks` without a death and as many of the two staffs as the shelf has. */
export function verdict(ticks: number, staffs: number, enough = true): string {
    if (!enough || staffs === 0 || ticks >= NO_FROM) return 'NO';
    return ticks <= YES_TO ? 'YES' : 'DO NOT START, ask the Conductor';
}
