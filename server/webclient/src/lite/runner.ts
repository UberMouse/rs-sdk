// Headless bot runner: a LiteClient session wired to the SDK gateway.
//
// This is BotOverlay minus the browser - same StateCollector, ActionExecutor
// and BotActionQueue, but the gateway socket is a plain Bun WebSocket instead
// of the in-page GatewayConnection (which needs window.location). Controlling
// SDKs (sdk/runner.ts scripts, sdk/cli.ts, MCP execute_code) pair with it
// exactly as they would with a browser tab.
//
//   bun src/lite/runner.ts <botname>          # reads bots/<botname>/bot.env
//
// Run from server/webclient so the '#/*' import map resolves.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { LoginError, OutdatedClientError } from './net/GameConnection.js';
import { keeperLives, type LineFile, Logins, noOwnLogin, PROBE_AFTER_MS, Silence, takeUp, type Turn } from './line.js';
import { startSession, type LiteSession, type SessionEnd } from './session.js';
import { type ActionResult } from '#/bot/ActionExecutor.js';
import { BotActionQueue, type QueuedBotAction } from '#/bot/ActionQueue.js';
import type { BotAction, BotWorldState } from '#/bot/types.js';
import { PUBLISH_AT, type LiteClient, type PublishAt } from './LiteClient.js';
import {
    FAST_KBD_RUNTIME_MODE,
    findFastKbdAttackTarget,
    findFastKbdPrayerOffIndices,
    findFastKbdPrayerOnIndices,
    isFastKbdPolicyState,
} from './fast-kbd.js';

const TICK_MS = 20; // matches the browser draw loop that drives BotOverlay.tick()
/** How long the first action of a batch waits for the rest of it, so that their packets leave together. */
const BATCH_MS = 2;
const RECONNECT_MS = 3000;
/** How often the line file is written anew while the line is gone, so that a reader knows this process still tries. */
const LINE_BEAT_MS = 1000;
/** How often a refusal is tried to be put on file for the other bots, and for how long: a supervisor that starts the next client does it too. */
const REFUSAL_AGAIN_MS = 500;
const REFUSAL_TRY_MS = 60_000;
/**
 * So long after a press of the logout button somebody may still want the player out: one refused in a fight is pressed again up to 22
 * ticks later (conductor/lib/epilogue/logout.ts).
 */
const LOGOUT_TICKS = 25;

export interface RunnerOptions {
    /** Take a broken line up again (line.ts) instead of ending. */
    relogin?: boolean;
    turn?: Turn;
    /** Whether somebody still plays this bot. */
    kept?(): Promise<boolean>;
    /** Told what the line file is to say. */
    onLine?(line: LineFile): void;
}

/** The turn of `bot` on `server` by the module at `path` (conductor/lib/login-turn.ts `clientTurn`). */
async function loadTurn(path: string, server: string, bot: string): Promise<Turn> {
    const module = (await import(path)) as { clientTurn(server: string, bot: string): Turn };
    return module.clientTurn(server, bot);
}

/**
 * Whether somebody still plays the bot: its supervisor watches over it (`keeper`, see `keeperLives`), or its gateway has a controller for it. A
 * gateway that does not answer says no.
 */
export async function isKept(keeper: string | undefined, gatewayUrl: string, bot: string): Promise<boolean> {
    if (keeper && keeperLives(keeper)) return true;
    try {
        const { origin } = new URL(gatewayUrl.replace(/^ws/, 'http'));
        const answer = await fetch(`${origin}/status/${encodeURIComponent(bot)}`, { signal: AbortSignal.timeout(1_000) });
        const { controllers } = (await answer.json()) as { controllers?: unknown };
        return Array.isArray(controllers) && controllers.length > 0;
    } catch {
        return false;
    }
}

export class LiteGatewayRunner {
    private client!: LiteClient;
    /** How the last session ended, for good: nothing is tried any more. */
    readonly ended: Promise<SessionEnd>;
    private resolveEnded!: (end: SessionEnd) => void;
    private over = false;
    private readonly logins = new Logins(performance.now());
    private silence = new Silence();
    private silentMs = 0;
    /** The line to the game is being taken up again. */
    private takingUp = false;
    /** Nothing sent now would reach the game: a new login is on its way to take the old line's place. */
    private away = false;
    /** The new login's first state is not out yet: what a controller sends now it decided on the old one. */
    private unseen = false;
    private stopping = false;
    /** This silence is left to the supervisor: nothing more is tried in it. */
    private leftAlone = false;
    /** The presses of the logout button seen, and the tick of the last. */
    private logoutPresses = 0;
    private logoutTick = Number.NEGATIVE_INFINITY;
    private actionQueue = new BotActionQueue();
    private waitTicks = 0;
    private runSoon: ReturnType<typeof setTimeout> | null = null;
    private serverTick = 0;
    private lastFastKbdAttackTick = -1;
    private fastKbdPolicyEligible = false;
    private fastKbdWasVisible = false;
    private fastKbdRawWasVisible = false;
    private fastKbdLastState: BotWorldState | null = null;
    private lastFastKbdPrayerOnTick = -1;
    private lastFastKbdPrayerOnIndices: number[] = [];
    private fastKbdPrayerOffPending = false;
    private lastFastKbdPrayerOffDispatchTick = -1;

    private ws: WebSocket | null = null;
    private wsConnected = false;
    private preventReconnect = false;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private resolvingGateway = false;
    private tickTimer: ReturnType<typeof setInterval> | null = null;

    constructor(
        private session: LiteSession,
        private gatewayUrl: string,
        private fastKbdAttackEnabled = false,
        private readonly opts: RunnerOptions = {},
    ) {
        this.ended = new Promise(resolve => (this.resolveEnded = resolve));
        this.attach(session);
        this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    }

    /** Plays on `session`. Its ticks and states count from 0, by which a run knows it for a new client (conductor/lib/client-clock.ts). */
    private attach(session: LiteSession): void {
        this.session = session;
        this.client = session.client;
        this.silence = new Silence();
        this.silentMs = 0;
        this.leftAlone = false;
        this.serverTick = 0;
        this.logoutPresses = 0;
        this.logoutTick = Number.NEGATIVE_INFINITY;
        this.waitTicks = 0;
        this.actionQueue.clear();
        this.lastFastKbdAttackTick = this.lastFastKbdPrayerOnTick = this.lastFastKbdPrayerOffDispatchTick = -1;
        this.lastFastKbdPrayerOnIndices = [];
        this.fastKbdPolicyEligible = this.fastKbdWasVisible = this.fastKbdRawWasVisible = this.fastKbdPrayerOffPending = false;
        this.fastKbdLastState = null;
        void session.stopped.then(end => this.sessionEnded(session, end));
        // State collection and action execution go through the client, which
        // activates this bot's interface table first - see LiteClient.activate.
        this.client.setOnGameTickCallback(() => {
            this.serverTick++;
            // Reuse the previous authoritative one-item policy snapshot and
            // probe the newly decoded raw NPC table before full state
            // collection. This puts KBD op2 ahead of reachability, nearby
            // player/loc/item scans, and UI serialization.
            if (this.fastKbdAttackEnabled) {
                const targetIndex = this.fastKbdPolicyEligible
                    ? this.client.findNpcIndexByExactName('King black dragon')
                    : undefined;
                if (targetIndex !== undefined
                    && this.lastFastKbdAttackTick !== this.serverTick) {
                    if (!this.fastKbdRawWasVisible && this.fastKbdLastState) {
                        this.dispatchFastKbdPrayerOn(this.fastKbdLastState);
                    }
                    this.dispatchFastKbdAttack(targetIndex);
                }
                this.fastKbdRawWasVisible = targetIndex !== undefined;
            }
            this.sendState();
        });
    }

    private end(end: SessionEnd): void {
        this.over = true;
        this.resolveEnded(end);
    }

    private sessionEnded(session: LiteSession, end: SessionEnd): void {
        // the one before: the server closes it once the new login has the player
        if (session !== this.session || (this.away && end.reason !== 'stopped')) return;
        const broke = end.reason === 'disconnected' || end.reason === 'idle';
        this.silentMs = Infinity;
        if (!broke || !this.mayTakeUp()) return this.end(end);
        this.away = true;
        void this.takeUpAgain(end);
    }

    /** Whether the player is meant to be in the game: nobody stopped this client, asked for the logout, or restarts the server. */
    private mayTakeUp(): boolean {
        return !!this.opts.relogin && !this.over && !this.stopping && !this.client.rebootSoon && this.serverTick - this.logoutTick >= LOGOUT_TICKS;
    }

    /** How long the line has been silent, as of now. */
    private listen(): number {
        if (Number.isFinite(this.silentMs)) this.silentMs = this.silence.look(this.client.conn.stream.received);
        return this.silentMs;
    }

    /** Logs the player in anew where the line has broken; `end` is what is said of a line that closed. */
    private async takeUpAgain(end: SessionEnd = { reason: 'idle' }): Promise<void> {
        if (this.takingUp) return;
        this.takingUp = true;
        const brokeAt = performance.now() - (Number.isFinite(this.silentMs) ? this.silentMs : 0);
        const old = this.session;
        const say = (refused?: number) =>
            this.opts.onLine?.({ at: Date.now(), away: this.takingUp, logins: this.logins.count, ...(refused !== undefined && { refused }) });
        const beat = setInterval(say, LINE_BEAT_MS);
        say();
        console.warn(`[lite-runner] The line to the game ${this.away ? 'is gone' : 'is silent'}: making a new one ready`);
        try {
            const got = await takeUp<LiteSession>(
                {
                    now: () => performance.now(),
                    sleep: ms => Bun.sleep(ms),
                    silentMs: () => this.listen(),
                    stopped: () => !this.mayTakeUp(),
                    kept: () => this.opts.kept?.() ?? Promise.resolve(true),
                    refused: e => e instanceof LoginError,
                    turn: this.opts.turn,
                    open: (beforeLogin, signal, beforeKnock) =>
                        old.again({
                            signal,
                            beforeKnock,
                            beforeLogin: async () => {
                                const go = await beforeLogin();
                                if (go) this.away = true;
                                return go;
                            },
                        }),
                },
                this.logins,
                brokeAt,
            );
            this.takingUp = false;
            if (got === 'spoke') {
                this.away = false;
                console.log('[lite-runner] The line to the game speaks again');
            } else if (got === 'leave') {
                this.leave(end);
            } else if (this.stopping) {
                got.stop();
                this.end(end);
            } else {
                old.client.setOnGameTickCallback(null);
                this.unseen = true;
                this.attach(got);
                this.away = false;
                old.stop();
                console.log(`[lite-runner] Logged in again ${Math.round(performance.now() - brokeAt)} ms after the line broke`);
            }
            say();
        } catch (e) {
            clearInterval(beat);
            const code = (e as LoginError).code;
            console.error(`[lite-runner] login refused (${code}): ${(e as Error).message}`);
            // first for the supervisor, which does it before the next login where this process does not live to
            if (this.gone()) say(code);
            await this.tellRefusal(code, Date.now());
            this.takingUp = false;
            if (this.gone()) {
                say(code);
                this.end({ reason: 'error', error: e });
            } else this.leave(end);
        } finally {
            clearInterval(beat);
        }
    }

    /** Puts a refusal on file for the other bots, however long another process holds that file. */
    private async tellRefusal(code: number, at: number): Promise<void> {
        for (const end = performance.now() + REFUSAL_TRY_MS; ; await Bun.sleep(REFUSAL_AGAIN_MS)) {
            try {
                return this.opts.turn?.refused(code, at);
            } catch (e) {
                if (!this.stopping && performance.now() < end) continue;
                console.error('[lite-runner] The refusal is not on file for the other bots:', e);
                return;
            }
        }
    }

    /** Whether the old line is no use any more: it closed, or a login went out to take its place. */
    private gone(): boolean {
        return this.away || this.silentMs === Infinity;
    }

    /** Tries no more. A line that is only silent may still speak: that one is watched as ever, by session.ts and the supervisor. */
    private leave(end: SessionEnd): void {
        if (this.gone()) this.end(end);
        else this.leftAlone = true;
    }

    connect(): void {
        if (this.ws || this.resolvingGateway) return;
        // Re-checked on every (re)connect, so the direct port is picked up again
        // after a server restart and abandoned if it ever stops answering.
        this.resolvingGateway = true;
        void preferDirectGateway(this.gatewayUrl).then(url => {
            this.resolvingGateway = false;
            if (!this.ws && !this.preventReconnect) this.open(url);
        });
    }

    private open(url: string): void {
        console.log(`[lite-runner] Connecting to gateway ${url}`);
        this.ws = new WebSocket(url);

        this.ws.onopen = () => {
            this.wsConnected = true;
            const { username, password } = this.client.getCredentials();
            console.log(`[lite-runner] Gateway connected, registering as '${username}'`);
            this.send({
                type: 'connected',
                username,
                password,
                clientId: `${username}-lite-${Date.now()}`,
                maxMessageLength: this.client.getMaxMessageLength()
            });
            // Drop queued work from the previous connection (BotOverlay.onConnected)
            const active = this.actionQueue.active;
            this.actionQueue.beginGeneration();
            if (active && this.waitTicks > 0) {
                this.actionQueue.complete(active);
            }
            this.waitTicks = 0;
        };

        this.ws.onmessage = event => {
            try {
                this.handleMessage(JSON.parse(String(event.data)));
            } catch (e) {
                console.error('[lite-runner] Bad gateway message:', e);
            }
        };

        this.ws.onclose = () => {
            this.wsConnected = false;
            this.ws = null;
            if (!this.preventReconnect) {
                console.warn(`[lite-runner] Gateway closed, reconnecting in ${RECONNECT_MS}ms`);
                if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
                this.reconnectTimer = setTimeout(() => this.connect(), RECONNECT_MS);
            }
        };

        this.ws.onerror = () => {
            // onclose follows
        };
    }

    stop(): void {
        this.stopping = true;
        this.preventReconnect = true;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        if (this.tickTimer) clearInterval(this.tickTimer);
        if (this.runSoon) clearTimeout(this.runSoon);
        this.ws?.close();
        this.session.stop();
    }

    private send(msg: unknown): void {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    private handleMessage(msg: any): void {
        if (msg.type === 'action') {
            this.onAction(msg.action, msg.actionId || null, msg.actionTimeoutMs);
        } else if (msg.type === 'screenshot_request') {
            // Headless: no canvas. Answer so the requester doesn't hang on a timeout.
            this.send({ type: 'screenshot_response', dataUrl: '', screenshotId: msg.screenshotId });
        } else if (msg.type === 'save_and_disconnect') {
            console.log(`[lite-runner] save_and_disconnect: ${msg.reason || 'session replaced'}`);
            // Closing the game socket triggers the engine-side save, same as browser logout.
            this.stop();
        }
    }

    private onAction(action: BotAction, actionId: string | null, actionTimeoutMs?: number): void {
        if (this.away || this.unseen) {
            // the gateway's own words where there is no client: a run then waits for a newer state (conductor/core/drivers/live.ts)
            if (actionId)
                this.sendActionResult(actionId, { success: false, message: 'Bot not connected', phase: 'dispatch', reason: 'disconnected' } as ActionResult);
            return;
        }
        const queueTtlMs = actionTimeoutMs === undefined ? undefined : Math.max(0, actionTimeoutMs - 1_000);
        const queued = this.actionQueue.enqueue({ action, actionId }, queueTtlMs);
        if (!queued) {
            const result: ActionResult = {
                success: false,
                message: 'Action queue is full',
                phase: 'validation',
                reason: 'busy'
            };
            if (actionId) this.sendActionResult(actionId, result);
            return;
        }
        // An idle queue runs at once, not at the next poll, while its messages may leave; the actions of a batch come one
        // message after another.
        if (!this.client.pace?.ready || this.runSoon || this.waitTicks > 0 || this.actionQueue.active) return;
        this.runSoon = setTimeout(() => {
            this.runSoon = null;
            // This timer can fire late in a busy process, and the controller may have sent the click again by then.
            if (this.away) return;
            this.expireActions();
            if (this.waitTicks === 0) this.runQueued();
        }, BATCH_MS);
    }

    /** Answers what waited too long, before anything runs. */
    private expireActions(): void {
        for (const expired of this.actionQueue.expirePending()) {
            const result: ActionResult = {
                success: false,
                message: `Action expired in queue: ${expired.action.type}`,
                phase: 'validation',
                reason: 'queue_expired'
            };
            if (expired.actionId) this.sendActionResult(expired.actionId, result);
        }

        const activeExpired = this.actionQueue.expireActive();
        if (activeExpired) {
            // `expireActive` releases the queue first, so bypass finishAction's
            // identity guard and report a bounded failure to the controller.
            if (this.actionQueue.isCurrentGeneration(activeExpired) && activeExpired.actionId) {
                this.sendActionResult(activeExpired.actionId, {
                    success: false,
                    message: `Action expired while active: ${activeExpired.action.type}`,
                    phase: 'completion',
                    reason: 'queue_expired'
                });
            }
            this.sendState();
        }
    }

    private tick(): void {
        if (this.listen() < PROBE_AFTER_MS) this.leftAlone = false;
        else if (!this.takingUp && !this.leftAlone && this.mayTakeUp()) void this.takeUpAgain();
        if (this.away) return;
        this.expireActions();

        if (this.waitTicks > 0) {
            this.waitTicks--;
            const active = this.actionQueue.active;
            if (this.waitTicks === 0 && active) {
                this.finishAction(active, { success: true, message: 'Wait complete', phase: 'completion' });
            }
            return;
        }

        this.runQueued();
    }

    private runQueued(): void {
        // Every action already queued runs in this tick, so their packets leave together and the server reads
        // them in one game tick. It stops at one that takes time (a wait, a count dialog), which holds the rest.
        let ran = false;
        while (!this.actionQueue.active) {
            const queued = this.actionQueue.startNext();
            if (!queued) break;
            this.runAction(queued);
            ran = true;
        }
        if (ran) this.client.onFlushDue?.();
    }

    private runAction(queued: QueuedBotAction): void {
        const action = queued.action;
        const resultOrPromise = this.client.executeBotAction(action);
        if (this.client.logoutPresses !== this.logoutPresses) {
            this.logoutPresses = this.client.logoutPresses;
            this.logoutTick = this.serverTick;
        }

        if (resultOrPromise instanceof Promise) {
            resultOrPromise
                .then(result => this.finishAction(queued, result))
                .catch(e =>
                    this.finishAction(queued, {
                        success: false,
                        message: `Error: ${e}`,
                        phase: 'completion',
                        reason: 'execution_error'
                    })
                );
            return;
        }

        if (action.type === 'wait' && resultOrPromise.success) {
            this.waitTicks = (action as any).ticks || 1;
            return;
        }

        this.finishAction(queued, resultOrPromise);
    }

    private finishAction(entry: QueuedBotAction, result: ActionResult): void {
        if (this.actionQueue.active !== entry) return;

        const publishResult = this.actionQueue.isCurrentGeneration(entry);
        this.actionQueue.complete(entry);
        if (!publishResult) return;

        if (entry.actionId) {
            this.sendActionResult(entry.actionId, result);
        }
        this.sendState();
    }

    private sendActionResult(actionId: string, result: ActionResult): void {
        this.send({ type: 'actionResult', actionId, result });
    }

    private dispatchFastKbdAttack(targetIndex: number): void {
        const result = this.client.interactNpc(targetIndex, 2);
        if (result.success) this.lastFastKbdAttackTick = this.serverTick;
    }

    private dispatchFastKbdPrayerOn(state: BotWorldState): void {
        const emitted: number[] = [];
        for (const prayerIndex of findFastKbdPrayerOnIndices(state)) {
            const result = this.client.executeBotAction({
                type: 'togglePrayer',
                prayerIndex,
                reason: 'runner-fast KBD publication',
            });
            if (!(result instanceof Promise) && result.success) emitted.push(prayerIndex);
        }
        if (emitted.length > 0) {
            this.lastFastKbdPrayerOnTick = this.serverTick;
            this.lastFastKbdPrayerOnIndices = emitted;
        }
    }

    private sendState(): void {
        // An action publishes too. While the line is silent that would be the old state again, and look like news of the bot.
        if (!this.wsConnected || this.away || this.listen() >= PROBE_AFTER_MS) return;
        const state = this.client.collectBotState(this.serverTick);
        if (!state) return;
        if (this.fastKbdAttackEnabled) {
            const targetIndex = findFastKbdAttackTarget(state);
            if (targetIndex !== undefined && this.lastFastKbdAttackTick !== this.serverTick) {
                // This is intentionally in-process and before state publication:
                // the ordinary SDK path must traverse the gateway twice before
                // the same packet reaches this client.
                this.dispatchFastKbdPrayerOn(state);
                this.dispatchFastKbdAttack(targetIndex);
            }
            if (this.lastFastKbdAttackTick === this.serverTick) {
                state.fastKbdAttackTick = this.serverTick;
            }
            if (this.lastFastKbdPrayerOnTick === this.serverTick) {
                state.fastKbdPrayerOn = {
                    tick: this.serverTick,
                    prayerIndices: this.lastFastKbdPrayerOnIndices,
                };
            }

            const fastKbdVisible = targetIndex !== undefined;
            const policyEligible = isFastKbdPolicyState(state);
            if (this.fastKbdWasVisible && !fastKbdVisible && policyEligible) {
                this.fastKbdPrayerOffPending = true;
            }
            if (fastKbdVisible || !policyEligible) {
                this.fastKbdPrayerOffPending = false;
            }
            const prayerOffIndices = this.lastFastKbdPrayerOffDispatchTick === this.serverTick
                ? []
                : findFastKbdPrayerOffIndices(state, this.fastKbdPrayerOffPending);
            const emittedPrayerOffIndices: number[] = [];
            for (const prayerIndex of prayerOffIndices) {
                const result = this.client.executeBotAction({
                    type: 'togglePrayer',
                    prayerIndex,
                    reason: 'runner-fast KBD removal',
                });
                if (!(result instanceof Promise) && result.success) {
                    emittedPrayerOffIndices.push(prayerIndex);
                }
            }
            if (emittedPrayerOffIndices.length > 0) {
                this.lastFastKbdPrayerOffDispatchTick = this.serverTick;
                state.fastKbdPrayerOff = {
                    tick: this.serverTick,
                    prayerIndices: emittedPrayerOffIndices,
                };
            }
            if (this.fastKbdPrayerOffPending
                && !state.prayers.activePrayers.some(active => active)) {
                this.fastKbdPrayerOffPending = false;
            }
            this.fastKbdPolicyEligible = policyEligible;
            this.fastKbdWasVisible = fastKbdVisible;
            this.fastKbdRawWasVisible = fastKbdVisible;
            this.fastKbdLastState = state;
        }
        this.send({ type: 'state', state });
        this.unseen = false;
    }
}

// ------------------------------------------------------------------ CLI entry

function deriveGatewayUrl(server: string): string {
    if (!server) return 'ws://localhost:7780';
    if (server.startsWith('ws://') || server.startsWith('wss://')) return server;
    if (server.startsWith('localhost') || server.startsWith('127.')) {
        return `ws://${server.includes(':') ? server : server + ':7780'}`;
    }
    return `wss://${server}/gateway`;
}

// Same table as sdk/index.ts preferDirectGateway: publish straight to the
// gateway's own TLS port when it answers (compressed frames, no relay through
// the game server's tick thread), else keep the relayed /gateway URL.
const DIRECT_GATEWAYS: Record<string, string> = {
    'wss://rs-sdk.maxbittker.com/gateway': 'wss://rs-sdk.maxbittker.com:7443',
};
async function preferDirectGateway(url: string): Promise<string> {
    const direct = DIRECT_GATEWAYS[url];
    if (!direct || process.env.GATEWAY_DIRECT === 'false') return url;
    try {
        const res = await fetch(direct.replace(/^ws/, 'http') + '/', { signal: AbortSignal.timeout(3000) });
        return res.ok ? direct : url;
    } catch {
        return url;
    }
}

async function main(): Promise<void> {
    const botName = process.argv[2];
    if (!botName) {
        console.error('Usage: bun src/lite/runner.ts <botname>');
        process.exit(1);
    }

    const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
    const envPath = `${repoRoot}bots/${botName}/bot.env`;
    const env = Object.fromEntries(
        (await Bun.file(envPath).text())
            .split('\n')
            .filter(l => l.includes('=') && !l.startsWith('#'))
            .map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
    );

    const host = env.SERVER || 'localhost';
    // No config channel from the server (see LiteClient's maxMessageLength note), so
    // mirror the server's NODE_PROFANITY_FILTER by hand: PROFANITY_FILTER=false in
    // bot.env or the process env disables local chat censoring.
    const profanityRaw = (env.PROFANITY_FILTER ?? process.env.PROFANITY_FILTER ?? '').toLowerCase();
    // LITE_PUBLISH (bot.env or process env): when each tick's state is published, see PublishAt.
    const publishAt = (env.LITE_PUBLISH || process.env.LITE_PUBLISH || 'player-info') as PublishAt;
    if (!PUBLISH_AT.includes(publishAt)) {
        console.error(`[lite-runner] LITE_PUBLISH must be one of ${PUBLISH_AT.join(', ')}, not '${publishAt}'`);
        process.exit(1);
    }
    // LITE_PAIR_PRAYERS=1 (bot.env or process env): see prayer-pair.ts.
    const pairPrayers = (env.LITE_PAIR_PRAYERS || process.env.LITE_PAIR_PRAYERS) === '1';
    // LITE_ON_ARRIVAL=0 (bot.env or process env): answers only on the 20 ms frame, as before 2026-12-23.
    const onArrival = (env.LITE_ON_ARRIVAL || process.env.LITE_ON_ARRIVAL) !== '0';
    const session = await startSession({
        host,
        publishAt,
        pairPrayers,
        onArrival,
        username: env.BOT_USERNAME!,
        password: env.PASSWORD!,
        profanityFilter: ['false', '0', 'off', 'no'].includes(profanityRaw) ? false : undefined,
        quiet: true,
        // conductor/tools/lib/client.ts tells by it whether a start that failed was a login
        onLogin: () => console.log('[lite-runner] sending the login')
    }).catch((err: unknown) => {
        // A revision mismatch won't fix itself: exit 3 so a supervisor can stop restarting us
        if (err instanceof OutdatedClientError) {
            console.error(`[lite-runner] ${err.message}`);
            process.exit(3);
        }
        // the server answered and said no: a supervisor backs off further than for a line that is down
        if (err instanceof LoginError) {
            console.error(`[lite-runner] login refused (${err.code}): ${err.message}`);
            process.exit(4);
        }
        throw err;
    });

    console.log(`[lite-runner] '${env.BOT_USERNAME}' logged into ${host}, state published at ${publishAt}${pairPrayers ? ', prayer flicks paired' : ''}`);

    if (!onArrival) console.log('[lite-runner] answers on the 20 ms frame only (LITE_ON_ARRIVAL=0)');

    // SERVER doubles as game-server origin and gateway address, which breaks for
    // local hosts with an explicit web port (localhost:8888 is the engine, not the
    // gateway). GATEWAY_URL (bot.env or process env) overrides the derivation.
    const gatewayUrl = env.GATEWAY_URL || process.env.GATEWAY_URL || deriveGatewayUrl(host);
    const runtimeMode = await Bun.file(`${repoRoot}bots/logs/fleet-runtime.mode`).text()
        .then(value => value.trim())
        .catch(() => '');
    const fastKbdAttackEnabled = runtimeMode === FAST_KBD_RUNTIME_MODE;
    if (fastKbdAttackEnabled) {
        console.log('[lite-runner] in-process KBD op2 enabled');
    }
    // LITE_RELOGIN=1 (process env, else bot.env): a line that breaks is taken up again here, see line.ts.
    const wanted = (process.env.LITE_RELOGIN || env.LITE_RELOGIN) === '1';
    const not = noOwnLogin(host, wanted, !!process.env.LITE_LOGIN_TURN);
    let relogin = not === null;
    if (wanted && not) console.warn(`[lite-runner] A broken line is not taken up again here: ${not}`);
    const lineFile = process.env.LITE_LINE_FILE;
    const onLine = (line: LineFile): void => {
        if (!lineFile) return;
        try {
            writeFileSync(lineFile, JSON.stringify(line));
        } catch (e) {
            console.error('[lite-runner] The line file is not written:', e);
        }
    };
    // LITE_LOGIN_TURN: the module that keeps count of the logins of all bots here. Without the one it names, no login of its own.
    let turn: Turn | undefined;
    if (relogin && process.env.LITE_LOGIN_TURN) {
        try {
            turn = await loadTurn(process.env.LITE_LOGIN_TURN, host, botName);
        } catch (e) {
            relogin = false;
            console.error('[lite-runner] A broken line is left to the supervisor:', e);
        }
    }
    const runner = new LiteGatewayRunner(session, gatewayUrl, fastKbdAttackEnabled, {
        relogin,
        turn,
        kept: () => isKept(process.env.LITE_KEEPER, gatewayUrl, env.BOT_USERNAME!),
        onLine
    });
    runner.connect();

    process.on('SIGINT', () => {
        console.log('\n[lite-runner] SIGINT, shutting down');
        runner.stop();
        process.exit(0);
    });

    // Beyond a broken line (above) a re-login is the supervisor's job (systemd, a shell
    // loop, whatever launched us). Exit non-zero on anything we did not ask for, so
    // it can tell "finished" from "died".
    const end = await runner.ended;
    console.log(`[lite-runner] Game session ended (${end.reason})`, end.error ?? '');
    runner.stop();
    process.exit(end.reason === 'stopped' ? 0 : end.error instanceof LoginError ? 4 : 1);
}

if (import.meta.main) await main();
