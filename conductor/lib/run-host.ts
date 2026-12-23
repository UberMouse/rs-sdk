// What tools/run-host.ts decides from plain values: the arguments a run is kept with, and whose bots play from this machine.

/** The arguments behind `start`'s `--`, for supervise.ts, without `--looked`: that holds for one start and is never kept. */
export function runArgs(route: string, given: readonly string[]): { args: string[]; looked: boolean } {
    const more = given.filter(a => a !== '--looked');
    return {
        // the inner `--` always: run-host.sh adds `--looked` behind it
        args: ['--route', route, ...more, ...(more.includes('--') ? [] : ['--'])],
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
 * The bot that plays on the remote `server` from this machine already: another one, or this one from another checkout. Two at a
 * time from one address is what a server's rules and its limits count.
 */
export const otherOn = (
    server: string,
    self: { bot: string; root: string },
    playing: readonly Playing[],
): Playing | undefined =>
    playing.find(
        p =>
            p.server.toLowerCase() === server.toLowerCase() &&
            (p.bot.toLowerCase() !== self.bot.toLowerCase() || p.root !== self.root),
    );
