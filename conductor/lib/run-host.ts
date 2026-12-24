// What tools/run-host.ts decides from plain values: the arguments a run is kept with, and whose bots play from this machine.

import { isUberBot } from './login-turn';

/** The arguments behind `start`'s `--`, for supervise.ts, without `--looked`: that holds for one start and is never kept. */
export function runArgs(
    work: string,
    given: readonly string[],
    kind: '--route' | '--script' = '--route',
): { args: string[]; looked: boolean } {
    const more = given.filter(a => a !== '--looked');
    // all of them are the script's own: it has one `--` before them, whether one was given or not
    if (kind === '--script')
        return { args: [kind, work, '--', ...more.filter(a => a !== '--')], looked: more.length < given.length };
    return {
        // the inner `--` always: run-host.sh adds `--looked` behind it
        args: [kind, work, ...more, ...(more.includes('--') ? [] : ['--'])],
        looked: more.length < given.length,
    };
}

/** What logs a bot in, or keeps it logged in. Its first argument is the bot. */
const PLAYS = /(^|\/)(lite\/runner|tools\/supervise|tools\/client)\.ts$/;

/** The bot a process plays; null for any other process. */
export function botOf(argv: readonly string[]): string | null {
    if (!/(^|\/)bun$/.test(argv[0] ?? '')) return null;
    const at = argv.findIndex(a => PLAYS.test(a));
    return at < 0 ? null : (argv.slice(at + 1).find(a => !a.startsWith('-')) ?? null);
}

export interface Playing {
    bot: string;
    pid: number;
    /** The checkout whose bots/ holds its bot.env. */
    root: string;
    /** SERVER of that bot.env. */
    server: string;
}

/**
 * The bot whose play on the remote `server` from this machine keeps `self` from starting: this one from another checkout, or another of
 * the accounts that are to be alone. The bots named UberBot<n> may be several and beside one of those: they wait their turn to log in and
 * stop at a refusal (lib/login-turn.ts).
 */
export const otherOn = (
    server: string,
    self: { bot: string; root: string },
    playing: readonly Playing[],
): Playing | undefined =>
    playing.find(
        p =>
            p.server.toLowerCase() === server.toLowerCase() &&
            (p.bot.toLowerCase() === self.bot.toLowerCase()
                ? p.root !== self.root
                : !isUberBot(p.bot) && !isUberBot(self.bot)),
    );

/** What must stay free after the start of an UberBot: the live run and the desktop come before it. */
export const LEFT_FREE_MB = 3_000;
/** What one takes, all its processes (docs/parallel-bots.md, Several bots on the public server). */
const TAKES_MB = { route: 800, script: 350 } as const;
/** Why there is no memory for one more; null when there is. `meminfo` is /proc/meminfo. */
export function shortOfMemory(meminfo: string, kind: keyof typeof TAKES_MB): string | null {
    const free = Math.floor(Number(/^MemAvailable:\s+(\d+) kB/m.exec(meminfo)?.[1] ?? 0) / 1024);
    const need = TAKES_MB[kind] + LEFT_FREE_MB;
    return free >= need
        ? null
        : `${free} MB are available: a ${kind} takes some ${TAKES_MB[kind]}, and ${LEFT_FREE_MB} have to stay free`;
}

/** Why there is no memory for a start of `bot` with supervise.ts's `args`, its first or a new one; null for one that is no UberBot: that one goes before all else. */
export const noRoom = (bot: string, args: readonly string[], meminfo: string): string | null =>
    isUberBot(bot) ? shortOfMemory(meminfo, args[0] === '--script' ? 'script' : 'route') : null;

/** Why nobody would hear of a run's trouble; null when somebody does. An owner is told in the name of an agent session alone. */
export const nobodyTold = (
    host: { thread?: string | null; notify?: string | null; owner?: string | null },
    session: string | null,
): string | null => {
    if (host.thread || host.notify) return null;
    if (!host.owner) return 'nobody would be told of a stop: give --owner, --thread or --notify';
    return session
        ? null
        : '--owner names an agent of the swarm this shell is in, and no agent session started it: give --thread or --notify';
};

/** The supervisor's lines that are no trouble. */
const NO_TROUBLE =
    /^(host: |supervising route |route started|starting a client: |epilogue: |client connected|logging out|the bot is out|stopped$|LEG-REPORT \S+ done|gaining again|back at its pace|another bot has just|waiting \d+ minutes|loading changed code|route complete|the bot is free)/;
/** The latest line of supervise.log that says of a trouble, with its time; null when none does. */
export const lastTrouble = (log: string): string | null =>
    log
        .trimEnd()
        .split('\n')
        .findLast(l => l && !NO_TROUBLE.test(l.slice(l.indexOf(' ') + 1))) ?? null;
