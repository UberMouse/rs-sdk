// When tools/run-host.ts tells a person about a run nobody watches: what a look at it each minute found, against what was
// said before. Each thing is said once. All it knows of the run comes in as `Look`; sending is the caller's.

/** One look at the run. */
export interface Look {
    now: number;
    /** The lines of supervise.log since the run was started by hand: `<ISO time> <text>`. */
    log: readonly string[];
    /** The route drives the bot in the game; null when it does not. */
    playing: { xp: number; x: number; z: number; /** The newest phase's log. */ phase: string } | null;
    /** Its unit was gone and had to be started again: whether it now runs. */
    revived: boolean | null;
    diskFreeGb: number;
}

export interface Message {
    /** The same for every try at sending it, so that a try that did arrive is not posted twice. */
    key: string;
    text: string;
}

/** Kept on disk between looks. */
export interface AlarmState {
    at: number;
    /** What was last seen of the bot, and for how long nothing of it has changed while it played. */
    last: Look['playing'];
    idleMs: number;
    awayMs: number;
    /** Conditions that were said, and when each was last true. */
    said: Record<string, number>;
    /** Lines of the log that were said. */
    lines: string[];
    /** Not sent yet. */
    outbox: Message[];
}

export const freshAlarm = (now: number): AlarmState => ({
    at: now,
    last: null,
    idleMs: 0,
    awayMs: 0,
    said: {},
    lines: [],
    outbox: [],
});

/** 1,000 ticks of 400 ms. */
export const IDLE_MS = 400_000;
/** The supervisor's own waits between tries are shorter, but for a server that stays down. */
export const AWAY_MS = 10 * 60_000;
export const RESTARTS_AN_HOUR = 5;
export const DISK_LOW_GB = 3;
/** A look counts for no more than this: after a pause of the whole machine the clock is far on and nothing was idle. */
const LOOK_MS = 90_000;
/** A condition said once is said again only after it was gone this long. */
export const REARM_MS = 60 * 60_000;

/** The supervisor's lines (lib/supervise.ts) after which it has ended for good. */
const OVER = /^(route complete|stopped for good \(|route stopped at its --until)/;
/** Those after which it waits for somebody. */
const WAITS = /^(waiting for changed code or a route-reload: |nothing left to play until this is fixed: )/;

interface Line {
    at: number;
    text: string;
}
const parseLine = (l: string): Line => {
    const gap = l.indexOf(' ');
    return { at: Date.parse(l.slice(0, gap)), text: l.slice(gap + 1) };
};

/** The line the run ended for good with, if it has. */
export const overLine = (log: readonly string[]): string | undefined =>
    log.map(l => parseLine(l).text).findLast(t => OVER.test(t));

const clock = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const clip = (s: string): string => (s.length > 300 ? `${s.slice(0, 300)}...` : s);

/** What `l` adds to what was known, with any new message in the outbox. */
export function look(prev: AlarmState, l: Look, bot: string): AlarmState {
    const s: AlarmState = {
        ...prev,
        at: l.now,
        said: { ...prev.said },
        lines: [...prev.lines],
        outbox: [...prev.outbox],
    };
    const step = Math.min(Math.max(0, l.now - prev.at), LOOK_MS);
    const tell = (key: string, text: string) =>
        s.outbox.push({ key: `${bot}-${key}`, text: `The run of ${bot}: ${text}` });
    /** Says `text` when `on` turns true. */
    const condition = (name: string, on: boolean, text: () => string) => {
        const was = s.said[name];
        if (on) {
            if (was === undefined) tell(`${name}-${l.now}`, text());
            s.said[name] = l.now;
        } else if (was !== undefined && l.now - was >= REARM_MS) delete s.said[name];
    };

    const lines = l.log.map(parseLine);
    let over = false;
    for (const { at, text } of lines) {
        const ended = OVER.test(text);
        over ||= ended;
        if (!ended && !WAITS.test(text)) continue;
        // the supervisor looks again by itself every ten minutes and says the same
        const id = text.startsWith('nothing left') ? text : `${at} ${text}`;
        if (s.lines.includes(id)) continue;
        s.lines.push(id);
        tell(
            `line-${at}`,
            ended
                ? `it ended at ${clock(at)} and does not start again by itself: ${clip(text)}`
                : `it waits for a look since ${clock(at)}, logged out: ${clip(text)}`,
        );
    }

    const recent = lines.filter(x => l.now - x.at < 60 * 60_000);
    const count = (text: RegExp) => recent.filter(x => text.test(x.text)).length;
    const first = lines.length > 0 && l.now - lines[0]!.at < 60 * 60_000 ? 1 : 0;
    // a supervisor that dies before its route starts writes the second line alone
    const restarts =
        Math.max(count(/^route started$/) - count(/^loading changed code/), count(/^supervising route /)) - first;
    const lastText = lines.at(-1)?.text ?? 'none';
    condition('restarts', !over && restarts > RESTARTS_AN_HOUR, () => {
        const why = recent.findLast(x => /starting (it|both) again/.test(x.text))?.text ?? lastText;
        return `it was started again ${restarts} times in the last hour. The last reason: ${clip(why)}`;
    });

    const p = l.playing;
    const same = p && s.last && p.xp === s.last.xp && p.x === s.last.x && p.z === s.last.z && p.phase === s.last.phase;
    s.idleMs = same ? s.idleMs + step : 0;
    if (p) s.last = p;
    condition(
        'idle',
        !over && s.idleMs >= IDLE_MS,
        () =>
            `no progress for ${Math.round(s.idleMs / 60_000)} minutes: no XP, no new step, and it stands at (${p!.x},${p!.z}). It says it is playing ${p!.phase}`,
    );
    s.awayMs = p ? 0 : s.awayMs + step;
    // one that waits for a look was said above
    const waits = lines.findLastIndex(x => WAITS.test(x.text)) > lines.findLastIndex(x => x.text === 'route started');
    condition(
        'away',
        !over && !waits && s.awayMs >= AWAY_MS,
        () =>
            `nobody has played the bot for ${Math.round(s.awayMs / 60_000)} minutes. The last line of its log: ${clip(lastText)}`,
    );
    condition('unit', l.revived !== null, () =>
        l.revived
            ? `all its processes were gone at ${clock(l.now)}. They were started again and it goes on`
            : `all its processes were gone at ${clock(l.now)} and could not be started again`,
    );
    condition(
        'disk',
        l.diskFreeGb < DISK_LOW_GB,
        () => `only ${l.diskFreeGb.toFixed(1)} GB of disk is free. With none left the run stops`,
    );
    return s;
}
