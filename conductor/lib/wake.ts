// Which of a supervised run's lines go to the agent that conducts it, and when. Pure: tools/lib/wake.ts sends them,
// tools/supervise.ts says each line.
//
// A finding of the leg's watchdog wakes: it is sent as soon as may be. So does the report of a leg that ended in a death or with
// none of its XP (leg-report.ts); any other report and the `unmeasured` finding wait for the next finding, or an hour. All else (deaths, legs put off, stops) is in supervise.log and, for a hosted run, in its
// Inbox thread (run-alarm.ts).

export const wakes = (line: string): boolean => line.startsWith('WATCHDOG ') && !isUnmeasured(line);
/** Work without a figure is not known to be slow: it goes with the reports. */
const isUnmeasured = (line: string): boolean => /^WATCHDOG \S+ unmeasured /.test(line);

/**
 * The report of a leg that got nowhere: it died, or played and earned none of the XP it is for. One that was refused its start is
 * no such, nor one at a dead end the route goes on after, or fetches for and plays on (LEG_REFILL).
 */
export const gotNowhere = (line: string): boolean =>
    / ENDED SHORT: (?!0 ticks)/.test(line) &&
    !/; (plan-(needs|requires)|planned dead end)\b/.test(line) &&
    /, none of its XP made|[;:] (died|deaths)\b/.test(line);

/** One message of findings at most this often: one cause shows in several lines. */
export const WAKE_GAP_MS = 3 * 60_000;
/** Reports alone are sent at most this often. */
export const REPORTS_GAP_MS = 60 * 60_000;
/** A message that was not taken is tried again this often. */
export const WAKE_RETRY_MS = 60_000;
/** The lines of each sort a message holds, the latest: what came before them is in supervise.log. */
export const WAKE_LINES = 6;
const REPORT_LINES = 15;
/** The lines of each sort that are kept while nobody can be reached: the latest. */
export const KEPT_LINES = 40;
const LINE_CHARS = 500;

/** How a message without a finding begins. */
export const NOT_URGENT = 'Nothing urgent';

/** What is not sent yet, as it is kept over a restart of the supervisor. */
export interface Owed {
    findings: string[];
    reports: string[];
    /** When a message was last taken, or the first line was kept. */
    since: number;
    /** How many lines of each sort were left out to keep to KEPT_LINES. */
    left?: { findings: number; reports: number };
    /** The last reports, sent or not: a leg that fails before it begins says the same at every restart. */
    told?: string[];
}

const cut = (line: string) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}...` : line);
const latest = (lines: readonly string[], n: number, left: number) => [
    ...(lines.length + left > n ? [`(${Math.max(0, lines.length - n) + left} earlier lines are in the log)`] : []),
    ...lines.slice(-n),
];

/** Collects the lines for the conductor and gives them out as messages. */
export class WakeQueue {
    readonly owed: Owed;
    /** How many of each sort the message `due` last gave has. */
    private given = { findings: 0, reports: 0 };
    private next = 0;
    private readonly left: { findings: number; reports: number };

    constructor(
        private readonly bot: string,
        /** Where the run's logs are. */
        private readonly dir: string,
        now: number,
        kept?: Owed | null,
    ) {
        this.owed = kept ?? { findings: [], reports: [], since: now };
        this.left = this.owed.left ??= { findings: 0, reports: 0 };
    }

    /** Takes a line of the log; whether it is one to send, now or with the reports. */
    add(line: string): boolean {
        if (wakes(line)) this.keep('findings', line);
        else if (isUnmeasured(line)) this.addReport(line);
        else return false;
        return true;
    }
    addReport(line: string): void {
        const told = (this.owed.told ??= []);
        if (told.includes(cut(line))) return;
        told.push(cut(line));
        if (told.length > KEPT_LINES) told.shift();
        this.keep(gotNowhere(line) ? 'findings' : 'reports', line);
    }
    private keep(sort: 'findings' | 'reports', line: string): void {
        const lines = this.owed[sort];
        lines.push(cut(line));
        if (lines.length <= KEPT_LINES) return;
        lines.shift();
        this.left[sort]++;
        // one the message on its way has: it is not the next one's to take off
        this.given[sort] = Math.max(0, this.given[sort] - 1);
    }

    /** The message due now; null when nothing is, or the last one was too short a time ago. `last`: none comes later. */
    due(now: number, last = false): string | null {
        const { findings, reports, since } = this.owed;
        const late = last || now - since >= REPORTS_GAP_MS;
        if (findings.length === 0 && (reports.length === 0 || !late)) return null;
        if (!last && now < this.next) return null;
        this.given = { findings: findings.length, reports: reports.length };
        return [
            findings.length > 0
                ? `The run of ${this.bot} needs a look (${this.dir}/supervise.log):`
                : `${NOT_URGENT} from the run of ${this.bot}: legs that ended over their figure or short of their goal, and work that has none (${this.dir}/supervise.log):`,
            ...latest(findings, WAKE_LINES, this.left.findings),
            ...(findings.length > 0 && reports.length > 0 ? ['Not urgent, since the last message:'] : []),
            ...latest(reports, REPORT_LINES, this.left.reports),
        ].join('\n');
    }

    /** What became of the message `due` gave: only one that was taken is done with. */
    sent(taken: boolean, now: number): void {
        this.next = now + (taken ? WAKE_GAP_MS : WAKE_RETRY_MS);
        if (!taken) return;
        // lines that came while it was on its way are for the next
        this.owed.findings = this.owed.findings.slice(this.given.findings);
        this.owed.reports = this.owed.reports.slice(this.given.reports);
        this.owed.since = now;
        this.left.findings = this.left.reports = 0;
    }
}
