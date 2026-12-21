// The watchdog's seen-file (--since-last): which findings a watcher already reported, so two watchers on one bot do
// not both wake someone for one finding. Several watchers write it, so a claim re-reads the file right before writing,
// changes only its own ids and replaces the file in one rename. That narrows the race window, it does not close it:
// a double report is possible, a lost one is not.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseSeen, pruneSeen, REPORT_AGAIN_MS } from '../../lib/run-watchdog';

/**
 * Claims `ids` in the seen-file at `path`: returns those not reported by anyone within REPORT_AGAIN_MS, which are now
 * recorded as reported at `now`. Entries older than that are dropped. A missing or torn file is an empty one; a file
 * that cannot be written leaves every id fresh (better a double report than a lost one).
 */
export function claimSeen(path: string, ids: string[], now: number): string[] {
    let text = '';
    try {
        text = readFileSync(path, 'utf8');
    } catch {
        // none yet
    }
    const seen = pruneSeen(parseSeen(text), now);
    const fresh = ids.filter(id => seen[id] === undefined || now - seen[id]! >= REPORT_AGAIN_MS);
    if (fresh.length === 0) return fresh;
    for (const id of fresh) seen[id] = now;
    const tmp = `${path}.${process.pid}.tmp`;
    try {
        writeFileSync(tmp, JSON.stringify(seen));
        renameSync(tmp, path);
    } catch {
        // no runs dir: nothing to remember
    }
    return fresh;
}
