// The route's status file, conductor/runs/<bot>/route-status.json: what runRoute hands RouteDeps.writeStatus at each
// leg start and end, plus the pid of the process running it, for a reader in another process (the shadow).
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RouteStatusUpdate } from './route';
import { runsDir } from './run-cli';

/** What the file holds. */
export type RouteStatusFile = RouteStatusUpdate & { pid: number };

export const routeStatusPath = (bot: string): string => join(runsDir(bot), 'route-status.json');

/** Where a write goes before its rename: the same directory, as a rename across file systems is not atomic. */
export const routeStatusTemp = (path: string): string => `${path}.${process.pid}.tmp`;

/**
 * Replaces the file whole: the JSON goes to a temp file that is then renamed over it, so a reader sees the previous
 * status or this one, never part of one. Throws when it cannot (runRoute keeps that as a warning).
 */
export function writeRouteStatus(path: string, status: RouteStatusUpdate): void {
    const file: RouteStatusFile = { ...status, pid: process.pid };
    const tmp = routeStatusTemp(path);
    mkdirSync(dirname(path), { recursive: true });
    try {
        writeFileSync(tmp, `${JSON.stringify(file)}\n`);
        renameSync(tmp, path);
    } catch (e) {
        try {
            rmSync(tmp, { force: true });
        } catch {
            // the write's own error is the one to report
        }
        throw e;
    }
}
