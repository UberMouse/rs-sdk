// When tools/run-host.ts tells a person about a run nobody watches: what a look at it each minute found, against what was
// said before. All it knows of the run comes in as `Look`; sending is the caller's.

import { DEATHS_WAIT, LEG_BARRED, LEG_FREE, PLAYER_KILL } from './barred';
import { NO_LOGIN_WAKES, NOTE_GONE, NOTE_WAKES, REFUSED_GONE, REFUSED_WAKES } from './login-turn';
import { PLAYER_KILLS } from './deaths';
import { LOGGED_IN_AGAIN } from './supervise';

/** One look at the run. */
export interface Look {
    now: number;
    /** The lines of supervise.log since the run was started by hand: `<ISO time> <text>`. */
    log: readonly string[];
    /** The route drives the bot in the game; null when it does not, undefined when that could not be seen. */
    playing?: { xp: number; x: number; z: number; /** The task it is at. */ phase: string } | null;
    /** It is a script that may stand and earn nothing (a scout at a shop): neither is a trouble. */
    mayStand?: boolean;
    /** The legs done, as far as the route's log goes back. */
    legs?: number;
    /** Its unit was gone: whether it was started again, or why not. */
    revived: { up: boolean; why?: string } | null;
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
    last: NonNullable<Look['playing']> | null;
    idleMs: number;
    awayMs: number;
    /** For how long no look has seen anything. */
    blindMs: number;
    /** The XP and the legs at the last gain of either, and how long ago that is. */
    gain: { xp: number; legs: number };
    noGainMs: number;
    /** The last error that nobody caught, with its stack, and when it ended a process of the run. */
    crash?: string;
    /** The game ticks without a gain as the run itself last said them (lib/gain-watch.ts): from 1,000 on, else 0. */
    noGainTicks?: number;
    /** What the run last said of a leg that gains next to nothing beside its own pace before; absent when it does not. */
    slow?: string;
    /** What the supervisor said of another bot's login note it waits for (lib/login-turn.ts); absent when it does not. */
    loginNote?: string;
    /** What it said of a refused login that keeps every bot out until somebody has looked; absent when none does. */
    loginRefused?: string;
    /** What it said of a server that has not let it in for ten minutes, until it is in again. */
    noLogin?: string;
    /** What it said of each leg that deaths hold back, and of a route that waits for a look because of them; absent when none does. */
    barred?: string[];
    /** The last player kills of the run, as said. */
    playerKills?: string[];
    deathsWait?: string;
    /** The troubles of the last message that shares its hour (`trouble`), and what began since and was not said. */
    shared: { told: number; names: string[]; owed: Record<string, string> };
    /** The other conditions that were said: when each was last true, and last said. */
    said: Record<string, { on: number; told: number }>;
    /** Lines of the log that were said. */
    lines: string[];
    /** Not sent yet. */
    outbox: Message[];
    /** When the whole unit was started again (tools/run-host.ts). */
    revivals?: number[];
}

export const freshAlarm = (now: number): AlarmState => ({
    at: now,
    last: null,
    idleMs: 0,
    awayMs: 0,
    blindMs: 0,
    gain: { xp: 0, legs: 0 },
    noGainMs: 0,
    shared: { told: 0, names: [], owed: {} },
    said: {},
    lines: [],
    outbox: [],
});

/** 1,000 ticks of 400 ms. */
export const IDLE_MS = 400_000;
/** The supervisor's own waits between tries are shorter, but for a server that stays down. */
export const AWAY_MS = 10 * 60_000;
const BLIND_MS = 10 * 60_000;
/**
 * Neither XP nor a leg done: 6,000 ticks. The longest stretch of a whole route was 1,849 and 1,866 ticks, the Waterfall Quest, in the
 * recordings of c6fresh1 and c6fresh2.
 */
const NO_GAIN_MS = 40 * 60_000;
export const RESTARTS_AN_HOUR = 5;
const DISK_LOW_GB = 3;
/** A look counts for no more than this: after a pause of the whole machine the clock is far on and nothing was idle. */
const LOOK_MS = 90_000;
/** A condition that was gone this long is a new one when it comes back. */
const REARM_MS = 5 * 60_000;
/** One that lasts is said again this often, and the troubles that share their messages speak no more than this often. */
const REMIND_MS = 60 * 60_000;

/** What it passes on of an error that ended the route's process (lib/live-run/kill.ts). */
const CRASHED = /^(WATCHDOG \S+ )?crashed: /;
/** The supervisor's lines (lib/supervise.ts) after which it has ended for good. */
const OVER = /^(route complete|stopped for good \(|route stopped at its --until)/;
/** Those after which it waits for somebody: for as long as it takes, or to look again by itself every ten minutes. */
const WAITS_FOR_EVER = /^waiting for changed code or a route-reload: /;
const NOTHING_LEFT = /^nothing left to play until this is fixed: /;
/** A wait it goes on from by itself, for so many minutes. */
const WAITS_A_WHILE = /^waiting (\d+) minutes for /;
/** What the supervisor passes on of lib/gain-watch.ts, and what ends it. */
const NO_GAIN = /^no gain for (\d+) ticks at /;
const GAIN_SAID = /^(no gain for \d+ ticks at |gaining again at |route started$)/;
const SLOW = /^hardly any gain for /;
const PACE_SAID = /^(hardly any gain for |back at its pace at |route started$)/;
/** The first line of a supervisor. */
const SUPERVISING = /^supervising route /;
/** The first word of a try at going on. */
const GOES_ON = /^(route started$|starting a client: )/;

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

/** The supervisor says `nothing left to play` anew after IDLE_RETRY_MS, a wait for the login and a route's start (lib/supervise.ts). */
const NOTHING_LEFT_MS = 25 * 60_000;
/** What the login may take after a wait that was said. */
const LOGIN_MS = 5 * 60_000;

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
    // also where the clock was set back
    const anHourSince = (told: number) => l.now < told || l.now - told >= REMIND_MS;
    /** Says `text` when `on` turns true, and again each hour while it stays so. */
    const condition = (name: string, on: boolean, text: () => string) => {
        const was = s.said[name];
        if (on) {
            const say = was === undefined || anHourSince(was.told);
            if (say) tell(`${name}-${l.now}`, text());
            s.said[name] = { on: l.now, told: say ? l.now : was!.told };
        } else if (was && l.now - was.on >= REARM_MS) delete s.said[name];
    };
    const now: Record<string, string> = {};
    /** A trouble that is on now. All of them share one message an hour, as one cause shows in several. */
    const trouble = (name: string, on: boolean, text: () => string) => {
        if (on) now[name] = text();
    };

    const lines = l.log.map(parseLine);
    let over = false;
    for (const { at, text } of lines) {
        const ended = OVER.test(text);
        over ||= ended;
        const refused = REFUSED_WAKES.test(text);
        if (!ended && !refused && !WAITS_FOR_EVER.test(text)) continue;
        const id = `${at} ${text}`;
        if (s.lines.includes(id)) continue;
        s.lines.push(id);
        tell(
            `line-${at}`,
            ended
                ? `it ended at ${clock(at)} and does not start again by itself: ${clip(text)}`
                : refused
                  ? `it does not log in since ${clock(at)}: ${text}`
                  : `it waits for a look since ${clock(at)}, logged out: ${clip(text)}`,
        );
    }
    const lastOf = (text: RegExp) => lines.findLastIndex(x => text.test(x.text));
    // said by the supervisor every ten minutes, its reason never quite the same: a condition while it is that fresh
    const left = lines[lastOf(NOTHING_LEFT)];
    const nothingLeft = left !== undefined && l.now - left.at < NOTHING_LEFT_MS;
    trouble(
        'nothing-left',
        !over && nothingLeft,
        () => `it has nothing left to play and tries again every ten minutes, logged out: ${clip(left!.text)}`,
    );

    const recent = lines.filter(x => l.now - x.at < 60 * 60_000);
    const count = (text: RegExp) => recent.filter(x => text.test(x.text)).length;
    const first = lines.length > 0 && l.now - lines[0]!.at < 60 * 60_000 ? 1 : 0;
    // a new start for changed code, after ten minutes with nothing to play or for a shelf, is as it should be
    const meant = count(/^loading changed code/) + count(NOTHING_LEFT) + count(WAITS_A_WHILE);
    // a supervisor that dies before its route starts writes the second line alone
    const restarts = Math.max(count(/^route started$/) - meant, count(SUPERVISING)) - first;
    const lastText = lines.at(-1)?.text ?? 'none';
    trouble('restarts', !over && restarts > RESTARTS_AN_HOUR, () => {
        const why = recent.findLast(x => /starting (it|both) again/.test(x.text))?.text ?? lastText;
        return `it was started again ${restarts} times in the last hour. The last reason: ${clip(why)}`;
    });

    // one that waits for a look was said above
    const shelf = lines[lastOf(WAITS_A_WHILE)];
    const shelfMs = 60_000 * Number(shelf && WAITS_A_WHILE.exec(shelf.text)![1]) + LOGIN_MS;
    const waitsForSomebody = nothingLeft || lastOf(WAITS_FOR_EVER) > lastOf(GOES_ON);
    const waits =
        waitsForSomebody ||
        (shelf !== undefined && l.now - shelf.at < shelfMs && lastOf(WAITS_A_WHILE) > lastOf(/^route started$/));

    // the supervisor has sent this line itself: here it only stands
    const crash = lines[lastOf(CRASHED)];
    s.crash = crash && `${clock(crash.at)} ${crash.text}`;

    const p = l.playing;
    const { last } = s;
    s.blindMs = p === undefined ? s.blindMs + step : 0;
    // a look that saw nothing counts neither way for the rest
    if (p !== undefined) {
        const same = p && last && p.xp === last.xp && p.x === last.x && p.z === last.z && p.phase === last.phase;
        s.idleMs = same ? s.idleMs + step : 0;
        s.awayMs = p || waits ? 0 : s.awayMs + step;
        s.last = p ?? last;
    }
    const gain = { xp: p?.xp ?? s.gain.xp, legs: l.legs ?? s.gain.legs };
    if (gain.xp !== s.gain.xp || gain.legs !== s.gain.legs) s.noGainMs = 0;
    // out of the game too, and in the waits for a shelf: one after another, or thrown out again and again, it gets nowhere either
    else if (p !== undefined && !waitsForSomebody) s.noGainMs += step;
    s.gain = gain;
    // a new route counts from 0
    s.noGainTicks = Number(NO_GAIN.exec(lines[lastOf(GAIN_SAID)]?.text ?? '')?.[1] ?? 0);
    const pace = lines[lastOf(PACE_SAID)]?.text;
    s.slow = pace && SLOW.test(pace) ? pace : undefined;
    // the supervisor has sent these lines itself: here they only stand. A new supervisor says its own
    const until = (wakes: RegExp, gone: string): string | undefined => {
        const saidAt = lastOf(wakes);
        const goneAt = lines.findLastIndex(x => x.text === gone || SUPERVISING.test(x.text));
        return !over && saidAt > goneAt ? lines[saidAt]!.text : undefined;
    };
    s.loginNote = until(NOTE_WAKES, NOTE_GONE);
    s.loginRefused = until(REFUSED_WAKES, REFUSED_GONE);
    s.noLogin = until(NO_LOGIN_WAKES, LOGGED_IN_AGAIN);
    const barred = new Map<string, string>();
    for (const { text } of lines) {
        const leg = LEG_BARRED.exec(text)?.[1];
        if (leg !== undefined) barred.set(leg, text);
        else barred.delete(LEG_FREE.exec(text)?.[1] ?? '');
    }
    s.barred = barred.size > 0 ? [...barred.values()] : undefined;
    const kills = lines.filter(x => PLAYER_KILL.test(x.text)).map(x => `${clock(x.at)} ${x.text}`);
    s.playerKills = kills.length > 0 ? kills.slice(-PLAYER_KILLS) : undefined;
    const deathsAt = lastOf(DEATHS_WAIT);
    s.deathsWait = !over && deathsAt > lastOf(GOES_ON) ? lines[deathsAt]!.text : undefined;
    trouble(
        'blind',
        !over && s.blindMs >= BLIND_MS,
        () =>
            `the bot could not be seen for ${Math.round(s.blindMs / 60_000)} minutes, so nobody knows whether it plays`,
    );
    const idle = !over && !l.mayStand && s.idleMs >= IDLE_MS;
    const away = !over && !waits && s.awayMs >= AWAY_MS;
    // that time was told of: what it plays after an outage starts anew
    if (away) s.noGainMs = 0;
    trouble(
        'idle',
        idle,
        () =>
            `no progress for ${Math.round(s.idleMs / 60_000)} minutes: no XP, no new step, and it stands at (${s.last!.x},${s.last!.z}). It says it is playing ${s.last!.phase}`,
    );
    trouble(
        'away',
        away,
        () =>
            `nobody has played the bot for ${Math.round(s.awayMs / 60_000)} minutes. The last line of its log: ${clip(lastText)}`,
    );
    // what those two say needs no second name
    trouble(
        'no-gain',
        !over && !l.mayStand && !idle && !away && s.noGainMs >= NO_GAIN_MS,
        () =>
            `no XP and no leg done for ${Math.round(s.noGainMs / 60_000)} minutes. It was last at (${s.last?.x},${s.last?.z}), at ${s.last?.phase}`,
    );
    // two names: that it could not be started is news also just after a time that it could
    trouble(
        'unit',
        l.revived?.up === true,
        () => `all its processes were gone at ${clock(l.now)}. They were started again and it goes on`,
    );
    condition(
        'unit-down',
        l.revived?.up === false,
        () =>
            `all its processes were gone at ${clock(l.now)} and it is NOT running: ${clip(l.revived!.why ?? 'it does not come up')}`,
    );
    condition(
        'disk',
        l.diskFreeGb < DISK_LOW_GB,
        () => `only ${l.diskFreeGb.toFixed(1)} GB of disk is free. With none left the run stops`,
    );
    const { told, names, owed } = s.shared;
    if (anHourSince(told)) {
        const said = { ...owed, ...now };
        const begun = Object.keys(said);
        s.shared = { told, names: [], owed: {} };
        if (begun.length > 0) {
            // what is on now first
            const texts = begun
                .toSorted((a, b) => Number(b in now) - Number(a in now))
                .map(n => (n in now ? said[n] : `Over by now: ${said[n]}`));
            tell(`${begun.join('-')}-${l.now}`, texts.join('. Also: '));
            s.shared = { told: l.now, names: begun, owed: {} };
        }
    } else {
        const others = Object.entries(now).filter(([n]) => !names.includes(n));
        s.shared = { told, names, owed: { ...owed, ...Object.fromEntries(others) } };
    }
    return s;
}
