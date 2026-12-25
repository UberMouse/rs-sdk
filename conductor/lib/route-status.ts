// The route's status file, conductor/runs/<bot>/route-status.json: what runRoute hands RouteDeps.writeStatus at each
// leg start and end, then the route's end (RouteEndStatus) once its RESULT is out, plus the pid of the process running
// it and the wall-clock time of the write, for a reader in another process.
import type { RouteEndStatus, RouteStatusUpdate } from './route-result';
import { replaceFile } from './kept-file';

/** What the file holds. */
type RouteStatusFile = (RouteStatusUpdate | RouteEndStatus) & {
    pid: number;
    /** When it was written, ISO: with `pid` alive, how a reader tells a live route's `running` from a dead one's. */
    updatedAt: string;
};

export { routeStatusPath } from './run-dirs';

/** Throws when it cannot (runRoute keeps that as a warning). */
export function writeRouteStatus(path: string, status: RouteStatusUpdate | RouteEndStatus): void {
    // wall clock on purpose: bookkeeping for a reader in another process, not game time (the ticks are in `status`)
    const file: RouteStatusFile = { ...status, pid: process.pid, updatedAt: new Date().toISOString() };
    replaceFile(path, `${JSON.stringify(file)}\n`);
}
