// The Driver over a connected BotSDK, for real runs. It holds the only wall clock in a run: `now()` (host sleeps left out)
// for the engine's watchdog and `minutes:` stops, and the tick-stall timer that keeps a wait from
// hanging on a client that stopped publishing. Given a Recorder, it records what the run's code
// observes through it (recording.ts), for replay.
import type { BotSDK } from '../../../sdk/index';
import type { ActionResult, BotAction, BotWorldState, NearbyLoc } from '../../../sdk/types';
import type { BankNote } from '../../actions/context';
import type { Sinks } from '../../lib/task';
import { type Driver, TickStall } from '../interpret';
import type { Recorder } from './recording';
import { processAwakeClock } from '../../lib/awake-clock';
import { takeRefusal } from '../../lib/ground-owner';
import { dropWatch } from '../../lib/hidden-drops';
import { spawnProof } from '../../lib/spawn-proof';
import { noteBuy } from '../../lib/shop-audit';
import { countSaved, dearMayGo, leftInLife } from '../../lib/shop-ledger';
import { buyRefusal, isDear, mostSaved, orderAdvantage } from '../../lib/shop-stock';
import { errMessage } from '../../lib/util';
import { outageOf } from '../../lib/outage';
import { poisonPin } from '../../lib/poison';
import { type ClientClock, clientClock } from '../../lib/client-clock';
import { settleCombatFlags } from '../../lib/combat-flag';

/**
 * The refusal of a take of what is, or may be, another player's, null when the item may be taken: the last look, on the
 * newest state, behind every op that takes from the ground. A client that does not say whose an item is (one started
 * before it could) takes nothing.
 */
function othersItem(sdk: BotSDK, a: { x: number; z: number; itemId: number }): ActionResult | null {
    const raw = sdk.getState();
    if (!raw) return { success: false, message: 'no world state from client', reason: 'no-state' };
    const why = takeRefusal(pinOf(sdk)(raw), { id: a.itemId, x: a.x, z: a.z }, true);
    return why ? { success: false, message: why, reason: 'not-ours' } : null;
}

/**
 * How the conductor reads a bot's states: the combat flags in server ticks (lib/combat-flag.ts), one memory per bot
 * of the poisoning and of other players' hidden drops, and one clock over all its game clients (lib/client-clock.ts),
 * shared by every driver on its SDK (a run's and its epilogue's).
 */
const clientClocks = new WeakMap<BotSDK, ClientClock>();
const clientClockOf = (sdk: BotSDK, poisoned = false): ClientClock => {
    let clock = clientClocks.get(sdk);
    if (!clock) {
        const poison = poisonPin(poisoned);
        const drops = dropWatch();
        const proof = spawnProof();
        const c = clientClock(s => settleCombatFlags(poison(drops(proof(s)))));
        clientClocks.set(sdk, (clock = c));
        // Also between two runs, when no driver listens: a tick not seen counts against a take (lib/hidden-drops.ts).
        sdk.onStateUpdate(s => c.read(s));
        outageOf(sdk);
    }
    return clock;
};
/** Before anything else reads a state: the last process left the bot poisoned (lib/poison-record.ts). */
export const startPoisoned = (sdk: BotSDK): void => void clientClockOf(sdk, true);
export const pinOf = (sdk: BotSDK): ((s: BotWorldState) => BotWorldState) => clientClockOf(sdk).read;

/** The SDK's states read as `pinOf` does, for what keeps ticks beside a run and is asked with the run's own. */
export const pinnedStates = (sdk: BotSDK) => ({
    getState: () => {
        const s = sdk.getState();
        return s && pinOf(sdk)(s);
    },
    onStateUpdate: (listener: (s: BotWorldState) => void) => sdk.onStateUpdate(s => listener(pinOf(sdk)(s))),
});

/** The next tick's state with no driver there (between two phases); rejects when none comes for `ms`. */
export function nextPinned(sdk: BotSDK, ms: number): Promise<BotWorldState> {
    const states = pinnedStates(sdk);
    const from = states.getState()?.tick ?? -1;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            off();
            reject(new Error(`no tick from the client for ${ms / 1000}s`));
        }, ms);
        const off = states.onStateUpdate(s => {
            if (s.tick <= from) return;
            clearTimeout(timer);
            off();
            resolve(s);
        });
    });
}

/** The gateway's answer while no game client plays the bot (server/gateway/gateway.ts): nothing was sent. */
const noClient = (v: ActionResult | NearbyLoc[]): v is ActionResult =>
    !Array.isArray(v) && !v.success && v.message === 'Bot not connected';

interface Pending {
    promise: Promise<BotWorldState>;
    resolve(state: BotWorldState): void;
    reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
}

/** Below this a tick is a fast local clock's: nothing is far away there, and half a tick is less than a busy machine's delays. */
const HOLD_FROM_TICK_MS = 300;
/** The longest hold: half a 400 ms tick and some. The median lags, so after a slow stretch half of it can be 1.5 ticks. */
const HOLD_MOST_MS = 250;
/** The arrivals a tick's length is taken from (their median), and the fewest that give one. */
const GAPS_KEPT = 15;
const GAPS_NEEDED = 5;

/** When a bot's newest tick came, and the milliseconds between the last ticks that came one after another. */
interface TickClock {
    tick: number;
    at: number;
    gaps: number[];
}

/** One clock per bot, kept between its runs: a run that began its own sent its first beats unheld, on the wrong tick. */
const clocks = new WeakMap<BotSDK, TickClock>();
const clockOf = (sdk: BotSDK): TickClock => {
    let clock = clocks.get(sdk);
    if (!clock) {
        const c: TickClock = { tick: sdk.getState()?.tick ?? -1, at: performance.now(), gaps: [] };
        clocks.set(sdk, (clock = c));
        sdk.onStateUpdate(s => {
            if (s.tick === c.tick) return;
            const now = performance.now();
            // a new game client counts from 0
            if (s.tick < c.tick) c.gaps = [];
            else if (s.tick === c.tick + 1) c.gaps.push(now - c.at);
            if (c.gaps.length > GAPS_KEPT) c.gaps.shift();
            c.tick = s.tick;
            c.at = now;
        });
    }
    return clock;
};

export class LiveDriver implements Driver {
    private readonly clock: TickClock;
    /** The newest tick seen and when it arrived; tracked even with no caller waiting, so a stall counts from it. */
    private lastTick: number;
    private lastTickAt: number;
    /** Set when the stall timer fires, cleared by the next tick; later callers are rejected at once while it is. */
    private stalled = false;
    /** One request shared by every caller until the next tick (see Driver.nextTick). */
    private pending: Pending | null = null;
    private closed: Error | null = null;
    private readonly pin: (s: BotWorldState) => BotWorldState;
    private readonly client: ClientClock;
    /** The clients that had taken over by the last state (ClientClock.replaced). */
    private replaced: number;
    /** What waits for an answer of the client now there. */
    private readonly unanswered = new Set<() => void>();
    /** The units asked for on one state, by shop slot: its shelf does not show them gone yet. */
    private asked: { on: BotWorldState | null; units: Map<number, number> } = { on: null, units: new Map() };
    private readonly unsubscribe: (() => void)[];

    /**
     * `stallMs`: no new tick for this long rejects `nextTick` with TickStall. `recorder`: records the
     * run; the caller closes it after the driver.
     */
    constructor(
        private readonly sdk: BotSDK,
        private readonly sinks: Sinks,
        private readonly stallMs: number,
        private readonly recorder?: Recorder,
        /** The process keeps the bank for the next one (lib/bank-record.ts); without it a note is dropped. */
        private readonly bankKeeper?: (note: BankNote) => void,
        /** The thefts the process keeps (lib/theft-memory.ts); null, or without it: not known. */
        private readonly thefts?: (owner: string) => boolean | null,
    ) {
        this.client = clientClockOf(sdk);
        this.pin = this.client.read;
        this.clock = clockOf(sdk);
        const raw = sdk.getState();
        const initial = raw && this.pin(raw);
        this.replaced = this.client.replaced;
        if (initial) recorder?.publish(initial);
        this.lastTick = initial?.tick ?? -1;
        this.lastTickAt = performance.now();
        this.unsubscribe = [
            sdk.onStateUpdate(s => this.onState(s)),
            sdk.onConnectionStateChange(c => {
                // 'reconnecting' may still recover; the stall timer bounds it.
                if (c === 'disconnected') this.rejectPending(new Error('the SDK disconnected'));
            }),
        ];
    }

    state(): BotWorldState {
        this.recorder?.call();
        const s = this.sdk.getState();
        if (!s) throw new Error('no world state from client');
        return this.pin(s);
    }

    nextTick(): Promise<BotWorldState> {
        this.recorder?.call();
        if (this.pending) return this.pending.promise;
        if (this.closed) return Promise.reject(this.closed);
        if (this.sdk.getConnectionState() === 'disconnected') return this.refuse(new Error('the SDK disconnected'));
        // Monotonic, like the timers, so a wall-clock jump is no false stall and a timer firing a
        // millisecond early is not recomputed as time left.
        const left = this.lastTickAt + this.stallMs - performance.now();
        if (this.stalled || left <= 0) return this.refuse(this.stall());
        let resolve!: (s: BotWorldState) => void;
        let reject!: (e: Error) => void;
        const promise = new Promise<BotWorldState>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        const timer = setTimeout(() => {
            this.stalled = true;
            this.rejectPending(this.stall());
        }, left);
        this.pending = { promise, resolve, reject, timer };
        return promise;
    }

    /** For an op run on the driver itself (ActionContext): no engine, so no step whose ticks run out. */
    stepTicksLeft(): undefined {}

    noteBank(note: BankNote): void {
        this.bankKeeper?.(note);
    }

    robbed(owner: string): boolean | null {
        const known = this.thefts?.(owner) ?? null;
        this.recorder?.robbed(owner, known);
        return known;
    }

    async midTick(): Promise<boolean> {
        const { gaps, at } = this.clock;
        if (gaps.length < GAPS_NEEDED) return false;
        const tickMs = gaps.toSorted((a, b) => a - b)[gaps.length >> 1]!;
        const left = at + Math.min(tickMs / 2, HOLD_MOST_MS) - performance.now();
        if (tickMs < HOLD_FROM_TICK_MS || left <= 0) return false;
        await new Promise(r => setTimeout(r, left));
        this.recorder?.held();
        return true;
    }

    /** A tick request refused on the spot, recorded like one rejected while pending. */
    private refuse(e: Error): Promise<never> {
        if (e instanceof TickStall) this.stalled = true;
        this.recorder?.tickError(e.message, e instanceof TickStall);
        return Promise.reject(e);
    }

    private rejectPending(e: Error): void {
        if (!this.pending) return;
        this.recorder?.tickError(e.message, e instanceof TickStall);
        this.settle(p => p.reject(e));
    }

    private onState(raw: BotWorldState): void {
        const s = this.pin(raw);
        this.recorder?.publish(s);
        if (this.client.replaced !== this.replaced) this.newClient(s);
        if (s.tick <= this.lastTick) return;
        this.lastTick = s.tick;
        this.lastTickAt = performance.now();
        this.stalled = false;
        this.settle(p => p.resolve(s));
    }

    /**
     * A new client goes on where the last one was (lib/client-clock.ts). What was asked of that one is never answered: it
     * is given up now, not at the SDK's limit of a minute, in which no guard could act.
     */
    private newClient(s: BotWorldState): void {
        this.replaced = this.client.replaced;
        this.log(`another game client plays the bot: ${this.client.missed} ticks not seen`, { tick: s.tick });
        const given = [...this.unanswered];
        // after this state, as an answer would come: a replay delivers them in the recorded order
        if (given.length) setTimeout(() => given.forEach(give => give()), 0);
    }

    /**
     * The answer to command `id`, recorded as it comes, or `lost` (when given) once another client has taken the place of
     * the one that was asked. The caller hears it as many turns after the answer as an `await` in between would take:
     * with more (Promise.race) the engine's checks fall otherwise than in a replay, which then stops on another one.
     */
    private answered<T extends ActionResult | NearbyLoc[]>(
        id: number | undefined,
        answer: Promise<T>,
        lost?: T,
    ): Promise<T> {
        return new Promise((resolve, reject) => {
            let open = true;
            const once = (settle: () => void) => {
                if (!open) return;
                open = false;
                this.unanswered.delete(give);
                settle();
            };
            const told = (v: T) =>
                once(() => {
                    if (id !== undefined) this.recorder?.settled(id, v);
                    resolve(v);
                });
            const give = () => lost !== undefined && told(lost);
            if (lost !== undefined) this.unanswered.add(give);
            answer.then(
                v => {
                    if (!noClient(v)) return told(v);
                    // As in an outage (`lost`): said once there is a newer state to choose on.
                    const unsent = { ...v, message: `${v.message}: not sent`, reason: 'disconnected' };
                    const say = () => told(unsent);
                    nextPinned(this.sdk, this.stallMs).then(say, say);
                },
                e =>
                    once(() => {
                        if (id !== undefined) this.recorder?.failed(id, e);
                        reject(e);
                    }),
            );
        });
    }

    private settle(act: (p: Pending) => void): void {
        const p = this.pending;
        if (!p) return;
        this.pending = null;
        clearTimeout(p.timer);
        act(p);
    }

    private stall(): TickStall {
        return new TickStall(`client stopped publishing ticks for ${this.stallMs / 1000}s`);
    }

    /**
     * Stops listening to the SDK; a pending or later `nextTick` rejects, and so does every later
     * `send` and `scan`, so nothing can act on the game after the run ends.
     */
    close(): void {
        const closed = new Error('driver closed');
        this.closed = closed;
        for (const off of this.unsubscribe) off();
        this.settle(p => p.reject(closed));
    }

    send(a: BotAction): Promise<ActionResult> {
        if (this.closed) return Promise.reject(this.closed);
        const id = this.recorder?.command({ type: 'send', action: a });
        if (outageOf(this.sdk).on) return this.answered(id, this.lost(a));
        return this.answered(id, this.dispatch(a), {
            success: false,
            message: `the game client was gone before it answered ${a.type}; whether it was sent is not known`,
            reason: 'disconnected',
            phase: 'dispatch',
        });
    }

    /**
     * An action chosen on a state from before an outage is not sent, and nothing it would cost is counted. It settles once
     * there is a newer state to choose on, so that a caller trying again does not spin; the interpreter then refuses what
     * the same op had to follow it.
     */
    private async lost(a: BotAction): Promise<ActionResult> {
        const outage = outageOf(this.sdk);
        await outage.over(this.stallMs);
        if (this.closed) throw this.closed;
        if (!outage.on && this.sdk.getConnectionState() === 'disconnected') return this.dispatch(a);
        return {
            success: false,
            message: `the connection was lost before ${a.type} was sent; it was not sent`,
            reason: 'disconnected',
            phase: 'dispatch',
        };
    }

    /**
     * The same as `othersItem` for a purchase: one that would count too much against an Iron Man, or in a shop whose own
     * stock is not known. What one that goes out saves is counted first (lib/shop-ledger.ts).
     */
    private refusedBuy(a: { slot: number; amount: number }): ActionResult | null {
        const s = this.sdk.getState();
        const line = s?.shop.isOpen ? s.shop.shopItems.find(i => i.slot === a.slot) : undefined;
        if (!s || !line)
            return {
                success: false,
                message: `no shop open with anything on slot ${a.slot}: not bought`,
                reason: 'not-bought',
            };
        if (this.asked.on !== s) this.asked = { on: s, units: new Map() };
        const asked = this.asked.units.get(a.slot) ?? 0;
        const left = { ...line, count: line.count - asked };
        const why = buyRefusal(s.shop, left, a.amount, true);
        if (why) return { success: false, message: why.message, reason: 'not-bought' };
        const most = mostSaved(s.shop, line, a.amount);
        const dearOne = a.amount === 1 && isDear(s.shop, line);
        if (dearOne ? !dearMayGo(most) : most > leftInLife()) {
            const message = `${a.amount} ${line.name} not bought: could save ${most} coins, and an Iron Man's status has ${leftInLife()} left`;
            return { success: false, message, reason: 'not-bought' };
        }
        const saves = orderAdvantage(s.shop, left, a.amount);
        if (saves > 0) {
            try {
                countSaved(s.shop.title, line.id, saves);
            } catch (e) {
                const message = `${line.name} not bought: the ${saves} coins it saves cannot be kept (${errMessage(e)})`;
                return { success: false, message, reason: 'not-bought' };
            }
        }
        noteBuy(this.sdk, s, line, a.amount, saves);
        this.asked.units.set(a.slot, asked + a.amount);
        return null;
    }

    /** Each action through the SDK's public `send*` method for it, so the SDK's own checks still apply. */
    private async dispatch(a: BotAction): Promise<ActionResult> {
        const sdk = this.sdk;
        switch (a.type) {
            case 'none':
                return { success: true, message: `nothing sent: ${a.reason}` };
            case 'wait':
                return sdk.sendWait(a.ticks);
            case 'talkToNpc':
                return sdk.sendTalkToNpc(a.npcIndex);
            case 'interactNpc':
                return sdk.sendInteractNpc(a.npcIndex, a.optionIndex);
            case 'interactPlayer':
                return sdk.sendInteractPlayer(a.playerIndex, a.optionIndex);
            case 'clickDialogOption':
                return sdk.sendClickDialog(a.optionIndex, { ahead: a.ahead });
            case 'clickComponent':
                return sdk.sendClickComponent(a.componentId);
            case 'clickComponentWithOption':
                return sdk.sendClickComponentWithOption(a.componentId, a.optionIndex, a.slot);
            case 'acceptCharacterDesign':
                return sdk.sendAcceptCharacterDesign();
            case 'randomizeCharacterDesign':
                return sdk.sendRandomizeCharacterDesign();
            case 'walkTo':
                return sdk.sendWalk(a.x, a.z, a.running);
            case 'useInventoryItem':
                return sdk.sendUseItem(a.slot, a.optionIndex, a.interfaceId);
            case 'useEquipmentItem':
                return sdk.sendUseEquipmentItem(a.slot, a.optionIndex);
            case 'dropItem':
                return sdk.sendDropItem(a.slot);
            case 'pickupItem':
                return othersItem(sdk, a) ?? sdk.sendPickup(a.x, a.z, a.itemId);
            case 'interactGroundItem':
                return {
                    success: false,
                    message: 'the SDK has no public method for interactGroundItem',
                    reason: 'unsupported',
                };
            case 'interactLoc':
                return sdk.sendInteractLoc(a.x, a.z, a.locId, a.optionIndex);
            case 'shopBuy':
                return this.refusedBuy(a) ?? sdk.sendShopBuy(a.slot, a.amount);
            case 'shopSell':
                return sdk.sendShopSell(a.slot, a.amount);
            case 'closeShop':
                return sdk.sendCloseShop();
            case 'closeModal':
                return sdk.sendCloseModal();
            case 'setCombatStyle':
                return sdk.sendSetCombatStyle(a.style);
            case 'useItemOnItem':
                return sdk.sendUseItemOnItem(a.sourceSlot, a.targetSlot);
            case 'useItemOnLoc':
                return sdk.sendUseItemOnLoc(a.itemSlot, a.x, a.z, a.locId);
            case 'useItemOnNpc':
                return sdk.sendUseItemOnNpc(a.itemSlot, a.npcIndex);
            case 'say':
                return sdk.sendSay(a.message);
            case 'privateMessage':
                return sdk.sendPrivateMessage(a.targetName, a.message);
            case 'spellOnNpc':
                return sdk.sendSpellOnNpc(a.npcIndex, a.spellComponent);
            case 'spellOnPlayer':
                return sdk.sendSpellOnPlayer(a.playerIndex, a.spellComponent);
            case 'spellOnItem':
                return sdk.sendSpellOnItem(a.slot, a.spellComponent);
            case 'spellOnGroundItem':
                return othersItem(sdk, a) ?? sdk.sendSpellOnGroundItem(a.x, a.z, a.itemId, a.spellComponent);
            case 'setTab':
                return sdk.sendSetTab(a.tabIndex);
            case 'bankDeposit':
                return sdk.sendBankDeposit(a.slot, a.amount);
            case 'bankWithdraw':
                return sdk.sendBankWithdraw(a.slot, a.amount);
            case 'searchGE':
                return sdk.sendGESearch(a.query);
            case 'submitCountDialog':
                return sdk.sendCountDialog(a.value);
            // The SDK's scans return [] on failure too, so an empty `data` may mean either.
            case 'scanNearbyLocs': {
                const locs = await sdk.scanNearbyLocs(a.radius);
                return { success: true, message: `${locs.length} locs`, data: locs };
            }
            case 'scanGroundItems': {
                const items = await sdk.scanGroundItems(a.radius);
                return { success: true, message: `${items.length} ground items`, data: items };
            }
            case 'togglePrayer':
                return sdk.sendTogglePrayer(a.prayerIndex);
            case 'setSpecialAttack':
                return sdk.sendSpecialAttack(a.on);
            case 'spellOnLoc':
                return sdk.sendSpellOnLoc(a.x, a.z, a.locId, a.spellComponent);
            default: {
                // A BotAction type added upstream fails to compile here until it is mapped.
                const unmapped: never = a;
                throw new Error(`unmapped action ${JSON.stringify(unmapped)}`);
            }
        }
    }

    scan(radius?: number): Promise<NearbyLoc[]> {
        if (this.closed) return Promise.reject(this.closed);
        const id = this.recorder?.command({ type: 'scan', ...(radius !== undefined && { radius }) });
        return this.answered(id, this.sdk.scanNearbyLocs(radius), []);
    }

    log(msg: string, data?: Record<string, unknown>): void {
        this.sinks.print(msg);
        this.sinks.event({ type: 'log', msg, data });
    }

    screenshot(label: string): Promise<string | null> {
        return this.sinks.screenshot(label).catch(() => null);
    }

    now(): number {
        // the host's sleeps left out (lib/awake-clock.ts): a suspended VM must not run out a `minutes:` stop
        const t = processAwakeClock().now();
        this.recorder?.now(t);
        return t;
    }
}
