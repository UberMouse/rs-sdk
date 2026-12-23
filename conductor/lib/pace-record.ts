// What a plan measured of its present job's spots (lib/pace.ts) and the crowds it found, kept between processes in conductor/runs/<bot>/pace.json: a
// restart in the middle of a crowded Slayer task goes on counting instead of giving the spot another whole window. It is dropped
// where it may be another life's: another server, a save with less XP than it was written at (load.ts removes the file itself), or
// one too old to say who is at the spot now.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from './env';
import { crowdHolds, NO_PACE, type PaceRecord } from './pace';
import { errMessage } from './util';

export const paceRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'pace.json');

/** What was measured longer ago than this is not gone on with (wall clock). A crowd found holds by its own time (CROWD_KEPT_MS). */
export const PACE_KEPT_MS = 60 * 60_000;

interface PaceFile extends PaceRecord {
    server: string;
    /** The account's total XP, and the wall clock (ms), when it was written. */
    xp: number;
    at: number;
}

/** Where a plan run's pace memory starts from and writes to. */
export interface PaceStore {
    kept(): PaceRecord;
    write(record: PaceRecord): void;
}

/** Removes the bot's record: its save was replaced. */
export const dropPaceRecord = (path: string): void => rmSync(path, { force: true });

/** `xp`: the account's total XP now, undefined while no state shows it. */
export function paceStore(o: {
    path: string;
    server: string;
    xp(): number | undefined;
    warn(msg: string): void;
    now?: () => number;
}): PaceStore {
    const now = o.now ?? Date.now;
    return {
        kept() {
            if (!existsSync(o.path)) return NO_PACE;
            try {
                const f = JSON.parse(readFileSync(o.path, 'utf8')) as Partial<PaceFile> | null;
                if (f?.server !== o.server || (f.xp ?? Infinity) > (o.xp() ?? 0)) return NO_PACE;
                const age = now() - (f.at ?? 0);
                const crowds = Object.entries(f.crowds ?? {}).filter(([, c]) => crowdHolds(c, now()));
                return {
                    spots: age >= 0 && age <= PACE_KEPT_MS ? (f.spots ?? {}) : {},
                    crowds: Object.fromEntries(crowds),
                    ...(f.counts && { counts: f.counts }),
                };
            } catch {
                return NO_PACE;
            }
        },
        write(record) {
            const xp = o.xp();
            if (xp === undefined) return;
            try {
                mkdirSync(dirname(o.path), { recursive: true });
                writeFileSync(
                    `${o.path}.tmp`,
                    JSON.stringify({ server: o.server, xp, at: now(), ...record } satisfies PaceFile),
                );
                renameSync(`${o.path}.tmp`, o.path);
            } catch (e) {
                o.warn(`pace record not kept: ${errMessage(e)}`);
            }
        },
    };
}
