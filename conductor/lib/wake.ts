// Which of a supervised run's lines go to the agent that conducts it, and when. Pure: tools/lib/wake.ts sends them,
// tools/supervise.ts says each line.
//
// A finding of the leg's watchdog wakes: it is sent as soon as may be. The report of a leg that has ended (leg-report.ts) waits
// for the next finding, or an hour. All else (deaths, legs put off, stops) is in supervise.log and, for a hosted run, in its
// Inbox thread (run-alarm.ts).

export const wakes = (line: string): boolean => line.startsWith('WATCHDOG ');

/** One message of findings at most this often: one cause shows in several lines. */
export const WAKE_GAP_MS = 3 * 60_000;
/** Reports alone are sent at most this often. */
export const REPORTS_GAP_MS = 60 * 60_000;
/** A message that was not taken is tried again this often. */
export const WAKE_RETRY_MS = 60_000;
/** The lines of each sort a message holds, the latest: what came before them is in supervise.log. */
export const WAKE_LINES = 6;
export const REPORT_LINES = 15;
const LINE_CHARS = 500;

/** What is not sent yet, as it is kept over a restart of the supervisor. */
export interface Owed {
    findings: string[];
    reports: string[];
    /** When a message was last taken, or the first line was kept. */
    since: number;
}

const cut = (line: string) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}...` : line);
const latest = (lines: readonly string[], n: number) => [
    ...(lines.length > n ? [`(${lines.length - n} earlier lines are in the log)`] : []),
    ...lines.slice(-n),
];

/** Collects the lines for the conductor and gives them out as messages. */
export class WakeQueue {
    readonly owed: Owed;
    /** How many of each sort the message `due` last gave has. */
    private given = { findings: 0, reports: 0 };
    private next = 0;

    constructor(
        private readonly bot: string,
        /** Where the run's logs are. */
        private readonly dir: string,
        now: number,
        kept?: Owed | null,
    ) {
        this.owed = kept ?? { findings: [], reports: [], since: now };
    }

    /** Takes a line of the log; whether it is one to send. */
    add(line: string): boolean {
        if (wakes(line)) this.owed.findings.push(cut(line));
        return wakes(line);
    }
    addReport(line: string): void {
        this.owed.reports.push(cut(line));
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
                : `Legs of ${this.bot} that ended over their figure or short of their goal; nothing is urgent (${this.dir}/supervise.log):`,
            ...latest(findings, WAKE_LINES),
            ...(findings.length > 0 && reports.length > 0 ? ['Legs that ended since the last message:'] : []),
            ...latest(reports, REPORT_LINES),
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
    }
}
