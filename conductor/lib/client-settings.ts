// The two settings of the lite client that change how many ticks the same work takes. The tools start every client with both
// (tools/lib/client.ts); a run records what it was played with, so that runs of one kind are compared. The others only shorten
// the time a bot stands with nobody at the controls.
import type { TickRate } from './tick-rate';

/** What the tools start a lite client with where neither bot.env nor the environment sets it. */
export const CLIENT_DEFAULTS = {
    // The state as the server had it at the tick's end; else it is sent before the tick is read, and each walk stands its first tick.
    LITE_PUBLISH: 'tick-end',
    // Opposite prayer clicks in one packet (server/webclient/src/lite/prayer-pair.ts).
    LITE_PAIR_PRAYERS: '1',
    // Else each login to a server elsewhere waits up to 5 s, which spreads a fleet's: after a dropped line the bot stands there for it.
    LITE_LOGIN_JITTER_MS: '0',
    // A line that breaks is taken up again by the client itself (server/webclient/src/lite/line.ts): a new one takes 10 s, on which a bot in a fight can die.
    LITE_RELOGIN: '1',
} as const;

type Env = Record<string, string | undefined>;

/**
 * The environment a client is started with: each setting from its bot's bot.env, else from `env`, else the default. One that
 * logs in only in its turn (`inTurn`: an UberBot, lib/login-turn.ts) never does so by itself.
 */
export function clientEnv(env: Env, botEnv: Env, inTurn = false): Env {
    const set = Object.entries(CLIENT_DEFAULTS).map(([k, v]) => [k, botEnv[k] || env[k] || v]);
    return { ...env, ...Object.fromEntries(set), ...(inTurn && { LITE_RELOGIN: '0' }) };
}

/** What a run knows of its client: a setting it cannot tell is absent. */
export type ClientMode = Pick<TickRate, 'tickEnd' | 'prayersPaired'>;

/** Whether the client pairs prayer clicks, from the line it prints at its login (lite/runner.ts); undefined without one. */
export function pairsPrayers(clientLog: string): boolean | undefined {
    const line = /logged into .*, state published at \S+?(, prayer flicks paired)?$/m.exec(clientLog);
    return line ? line[1] !== undefined : undefined;
}

/** The bot.env lines of the settings that are off. */
export const settingsOff = (m: ClientMode): string[] => [
    ...(m.tickEnd === false ? [`LITE_PUBLISH=${CLIENT_DEFAULTS.LITE_PUBLISH}`] : []),
    ...(m.prayersPaired === false ? [`LITE_PAIR_PRAYERS=${CLIENT_DEFAULTS.LITE_PAIR_PRAYERS}`] : []),
];

/** The one line a run warns with at its start; undefined with both on. */
export function clientWarning(m: ClientMode): string | undefined {
    const off = settingsOff(m);
    const unknown =
        m.prayersPaired === undefined ? 'whether it pairs prayer clicks (LITE_PAIR_PRAYERS=1) cannot be seen' : '';
    if (off.length > 0)
        return `the game client runs without ${off.join(' and ')}: this run's ticks do not compare with runs that have ${off.length > 1 ? 'them' : 'it'}${unknown && `; ${unknown}`}`;
    return unknown ? `the game client was not started by the tools here: ${unknown}` : undefined;
}

/** Why a route does not start with this client; undefined when nothing is known to be off. */
export function routeClientRefusal(m: ClientMode, bot: string): string | undefined {
    const off = settingsOff(m);
    if (off.length === 0) return undefined;
    return (
        `the game client runs without ${off.join(' and ')}, so the route would take more ticks than it is timed at: ` +
        `put ${off.length > 1 ? 'the lines' : 'the line'} ${off.map(l => `"${l}"`).join(' and ')} in bots/${bot}/bot.env and restart the client, ` +
        'or go on as it is with --any-client'
    );
}

const LOCAL_HOST = /^(localhost|127(\.\d+){3}|\[::1\])$/;
/** Whether `where` (a URL, or a host with or without a port) is on this machine. */
function isLocal(where: string): boolean {
    try {
        return LOCAL_HOST.test(new URL(where.includes('://') ? where : `ws://${where}`).hostname);
    } catch {
        return false;
    }
}

/**
 * Why a route does not start on `server` (bot.env's SERVER) through the gateway at `gatewayUrl`: with both elsewhere a
 * state and the click it leads to make three trips over the line in place of two, which costs up to a tick on every
 * click (docs/tick-transfer.md). Undefined when either is on this machine.
 */
export function routeGatewayRefusal(server: string | undefined, gatewayUrl: string, bot: string): string | undefined {
    if (!server || isLocal(server) || isLocal(gatewayUrl)) return undefined;
    return (
        `the server is ${server} and the gateway ${gatewayUrl}, not on this machine, so every click may cost a tick more: ` +
        `run a gateway here, put its address in bots/${bot}/bot.env ("GATEWAY_URL=ws://localhost:7780") and restart the client, ` +
        'or go on as it is with --any-gateway'
    );
}

/** How a recorded run's client played, for telling runs apart: `old` published late, `unpaired` sent each prayer click by itself. */
export const playedAs = (r: ClientMode): 'old' | 'tick-end' | 'unpaired' =>
    !r.tickEnd ? 'old' : r.prayersPaired === false ? 'unpaired' : 'tick-end';
