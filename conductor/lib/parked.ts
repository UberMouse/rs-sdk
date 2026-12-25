// What a route that stands parked rings (lib/wake.ts), once each, over restarts of the supervisor too: a leg its
// repeat-failure ledger refuses from now on, and that nothing is left to play.
import { existsSync, readFileSync } from 'node:fs';
import { replaceFile } from './kept-file';
import { failureReason, type LegFailure, repeatsOut } from './leg-failures';
import { readRouteFailures } from './route-failures';
import { errMessage } from './util';

const LEG = 'leg ';
const IDLE = 'idle ';

/** Its cure first: a message cuts a long line. */
const refusedLine = (bot: string, row: string, rec: LegFailure): string =>
    `WATCHDOG ${bot} leg-refused ${row}: not played again until its plan or code changes, ` +
    `${rec.refusedOn === undefined ? '' : 'or the bot has other Hitpoints or another pack, '}or a run with --retry. ` +
    `Its last failure: ${rec.phase}: ${rec.reason}`;

export class ParkedRings {
    private readonly told: Set<string>;
    /** The route's name in the ledger, once its process has written it. */
    private route: string | null = null;

    constructor(
        private readonly o: {
            bot: string;
            /** route-failures.json. */
            failures: string;
            /** route-status.json, which names the route in the ledger: loading it for that alone costs 100 MB. */
            status: string;
            /** When the supervisor started: what was written before is an earlier run's, maybe of another route. */
            since: number;
            kept: string;
            ping(line: string): void;
            log(line: string): void;
        },
    ) {
        this.told = new Set(readKept(o.kept));
    }

    /**
     * Looks at the ledger. One that is played again by itself (LegFailure.refusedTill) is no refusal. A refusal that is
     * gone is forgotten, so the leg's next one rings; one of changed code is a new one.
     */
    look(): void {
        this.route ??= writtenRoute(this.o.status, this.o.since);
        const route = this.route;
        if (route === null) return;
        const { file, warning } = readRouteFailures(this.o.failures);
        // nothing is forgotten for a file that cannot be read
        if (warning !== undefined) return;
        const refused = new Map(
            Object.entries(file[route] ?? {})
                .filter(([, rec]) => repeatsOut(rec) && rec.refusedTill === undefined)
                .map(([row, rec]) => [`${LEG}${row} ${rec.planFingerprint}`, refusedLine(this.o.bot, row, rec)]),
        );
        this.forget(key => key.startsWith(LEG) && !refused.has(key));
        for (const [key, line] of refused) this.once(key, line);
    }

    /** Nothing is left to play: rung again only for another reason, or after a leg has met its goal. */
    idle(reason: string): void {
        const key = `${IDLE}${failureReason(reason)}`;
        this.forget(k => k.startsWith(IDLE) && k !== key);
        this.once(
            key,
            `WATCHDOG ${this.o.bot} nothing-left: nothing left to play until this is fixed, the bot logged out: ${reason}`,
        );
    }

    moved(): void {
        this.forget(k => k.startsWith(IDLE));
    }

    private once(key: string, line: string): void {
        if (this.told.has(key)) return;
        try {
            this.o.ping(line);
        } catch (e) {
            // not marked: said at the next look
            this.o.log(`not rung: ${errMessage(e)}: ${line}`);
            return;
        }
        this.told.add(key);
        this.keep();
    }

    private forget(gone: (key: string) => boolean): void {
        const was = this.told.size;
        for (const key of this.told) if (gone(key)) this.told.delete(key);
        if (this.told.size !== was) this.keep();
    }

    private keep(): void {
        try {
            replaceFile(this.o.kept, JSON.stringify([...this.told]));
        } catch (e) {
            this.o.log(`what was rung is not kept: ${errMessage(e)}`);
        }
    }
}

/** The route the status file names, if written at `since` or later; else null. */
function writtenRoute(path: string, since: number): string | null {
    try {
        const s = JSON.parse(readFileSync(path, 'utf8')) as { route?: unknown; updatedAt?: unknown } | null;
        return typeof s?.route === 'string' && Date.parse(String(s.updatedAt)) >= since ? s.route : null;
    } catch {
        return null;
    }
}

function readKept(path: string): string[] {
    try {
        const keys: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
        return Array.isArray(keys) ? keys.filter(k => typeof k === 'string') : [];
    } catch {
        return [];
    }
}
