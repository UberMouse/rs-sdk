// Which of a supervised run's lines wake the agent that conducts it, and when they are sent. Pure: tools/lib/wake.ts sends
// them, tools/supervise.ts says each line.

/**
 * A finding of the leg's watchdog, and nothing else: deaths, legs put off and stops are in supervise.log and, for a hosted run,
 * in its Inbox thread (lib/run-alarm.ts).
 */
export const wakes = (line: string): boolean => line.startsWith('WATCHDOG ');

/** One message at most this often: one cause shows in several lines. */
export const WAKE_GAP_MS = 3 * 60_000;
/** A message that was not taken is tried again this often. */
export const WAKE_RETRY_MS = 60_000;
/** The lines a message holds, the latest: what came before them is in supervise.log. */
export const WAKE_LINES = 6;
const LINE_CHARS = 500;

/** Collects the lines that wake and gives them out as messages. */
export class WakeQueue {
    private owed: string[] = [];
    /** How many of them the message `due` last gave has. */
    private given = 0;
    private next = 0;

    constructor(
        private readonly bot: string,
        /** Where the run's logs are. */
        private readonly dir: string,
    ) {}

    add(line: string): void {
        if (wakes(line)) this.owed.push(line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}...` : line);
    }

    /** The message due now; null when nothing is owed, or the last one was too short a time ago. */
    due(now: number): string | null {
        if (this.owed.length === 0 || now < this.next) return null;
        this.given = this.owed.length;
        const left = this.owed.length - WAKE_LINES;
        return [
            `The run of ${this.bot} needs a look (${this.dir}/supervise.log):`,
            ...(left > 0 ? [`(${left} earlier lines are in the log)`] : []),
            ...this.owed.slice(-WAKE_LINES),
        ].join('\n');
    }

    /** What became of the message `due` gave: only one that was taken is done with. */
    sent(taken: boolean, now: number): void {
        // lines that came while it was on its way are for the next
        if (taken) this.owed = this.owed.slice(this.given);
        this.next = now + (taken ? WAKE_GAP_MS : WAKE_RETRY_MS);
    }
}
