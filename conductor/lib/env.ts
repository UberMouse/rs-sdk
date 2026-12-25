import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BotSDK, deriveGatewayUrl } from '../../sdk/index';
import { loadEnvFile, webOriginFor } from '../../sdk/runner';
import { errMessage, fail } from './util';

export const REPO_ROOT = resolve(import.meta.dir, '../..');

/**
 * A checkout's conductor durable state (`.durable-state/state.json`, the durable-state skill), with
 * `sessionId` kept only when it is a non-empty string; null when there is none or it won't parse.
 */
export function readDurableState(
    root: string = REPO_ROOT,
): (Record<string, unknown> & { sessionId: string | null }) | null {
    try {
        const s: unknown = JSON.parse(readFileSync(join(root, '.durable-state/state.json'), 'utf8'));
        if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
        const o = s as Record<string, unknown>;
        return { ...o, sessionId: typeof o.sessionId === 'string' && o.sessionId ? o.sessionId : null };
    } catch {
        return null;
    }
}

/** The public server: the one the template of a bot names. */
export const publicServer = (): string =>
    /^SERVER=(.*)$/m.exec(readFileSync(join(REPO_ROOT, 'bots/_template/bot.env'), 'utf8'))![1]!.trim();

/** The line of bots/<name>/bot.env that names the one account the bot may trade with (actions/hand-over.ts). */
export const PARTNER_ENV = 'RS_PARTNER';
/** That account's name, or undefined for a bot that has none: loadBotEnv exports it for the run's own bot only. */
export const partnerName = (): string | undefined => process.env[PARTNER_ENV]?.trim() || undefined;

export interface BotEnv {
    username: string;
    password: string;
    server?: string;
    /** Engine web origin serving /bot, e.g. http://localhost:8888 */
    webOrigin: string;
    /**
     * Where the gateway the bot's client is on answers `/status`: bot.env's GATEWAY_URL, else the engine's web origin, which
     * passes the question on to its own gateway. That one knows nothing of a bot on another, as in a run on a remote
     * server through a gateway here.
     */
    gatewayOrigin: string;
    raw: Record<string, string>;
}

/**
 * Read bots/<name>/bot.env and export it into process.env for the SDK. `root` is the checkout whose
 * `bots/` holds it: bot.env files are untracked, so they live only where the bot was made.
 */
export function loadBotEnv(name: string, root: string = REPO_ROOT): BotEnv {
    const path = join(root, 'bots', name, 'bot.env');
    if (!existsSync(path)) throw new Error(`No bot.env for "${name}" at ${path}`);
    const raw = loadEnvFile(path);
    if (!raw.BOT_USERNAME || !raw.PASSWORD) throw new Error(`${path} is missing BOT_USERNAME or PASSWORD`);

    // loadEnvFile exports only the keys a file has, so another bot's GATEWAY_URL (an instance's) would
    // otherwise carry over into this bot's connection.
    if (!raw.GATEWAY_URL) delete process.env.GATEWAY_URL;
    // Nor another bot's partner: the only account this one may trade with.
    if (!raw[PARTNER_ENV]) delete process.env[PARTNER_ENV];
    const server = raw.SERVER || undefined;
    const webOrigin = webOriginFor(server);
    const gatewayOrigin = raw.GATEWAY_URL ? httpOriginOf(raw.GATEWAY_URL) : webOrigin;
    return { username: raw.BOT_USERNAME, password: raw.PASSWORD, server, webOrigin, gatewayOrigin, raw };
}

/** The http(s) address of a gateway given as ws(s)://. A hosted one is behind the web server, at `/gateway`. */
const httpOriginOf = (gatewayUrl: string): string => gatewayUrl.replace(/^ws/, 'http').replace(/\/(gateway)?$/, '');

/** loadBotEnv for CLI tools: a missing or incomplete bot.env is a usage error (exit 2), not a stack trace. */
export function loadBotEnvOrFail(name: string): BotEnv {
    try {
        return loadBotEnv(name);
    } catch (e) {
        fail(errMessage(e), 2);
    }
}

export function botClientUrl(env: BotEnv): string {
    return `${env.webOrigin}/bot?bot=${encodeURIComponent(env.username)}&password=${encodeURIComponent(env.password)}`;
}

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Longest a request to the engine or gateway may take before it counts as failed. */
export const FETCH_TIMEOUT_MS = 5_000;

/** What the bot's gateway says of it (`/status/<bot>`). */
export interface GatewayStatus {
    /** The bot's client is connected and in the game. */
    inGame: boolean;
    /** Milliseconds since the client's last state; null before the first. */
    stateAge: number | null;
    /** Control connections to the bot. */
    controllers: number;
}

/** Asks the bot's gateway for it. Throws when it can't tell. */
export async function gatewayStatus(env: Pick<BotEnv, 'gatewayOrigin' | 'username'>): Promise<GatewayStatus> {
    const url = `${env.gatewayOrigin}/status/${encodeURIComponent(env.username)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const s = (await res.json()) as { inGame?: unknown; stateAge?: unknown; controllers?: unknown };
    if (typeof s.inGame !== 'boolean') throw new Error(`${url}: no inGame field`);
    if (s.controllers !== undefined && !Array.isArray(s.controllers))
        throw new Error(`${url}: unexpected controllers field`);
    return {
        inGame: s.inGame,
        stateAge: typeof s.stateAge === 'number' ? s.stateAge : null,
        controllers: s.controllers?.length ?? 0,
    };
}

/** Whether the bot's client is connected and in the game, as the gateway has it; null when it can't say. */
export const botInGame = (env: BotEnv): Promise<boolean | null> =>
    gatewayStatus(env).then(
        s => s.inGame,
        () => null,
    );

/** Connect a BotSDK that never launches a browser or reconnects. Caller must disconnectQuietly it. */
export async function connectSdk(env: BotEnv, mode: 'observe' | 'control'): Promise<BotSDK> {
    const sdk = new BotSDK({
        botUsername: env.username,
        password: env.password,
        gatewayUrl: deriveGatewayUrl(env.server),
        connectionMode: mode,
        autoLaunchBrowser: false,
        autoReconnect: false,
        showChat: false,
    });
    try {
        await sdk.connect();
    } catch (e) {
        await disconnectQuietly(sdk);
        throw e;
    }
    return sdk;
}

/** Disconnect, but never wait more than `ms`; the timeout timer is cleared so it cannot hold the process open. */
export async function disconnectQuietly(sdk: Pick<BotSDK, 'disconnect'>, ms = 3000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            sdk.disconnect(),
            new Promise(r => {
                timer = setTimeout(r, ms);
            }),
        ]);
    } catch {
        // already disconnected
    } finally {
        clearTimeout(timer);
    }
}
