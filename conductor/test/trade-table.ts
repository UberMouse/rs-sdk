// The two trade screens as server/content/scripts/interface_trade/scripts/trade.rs2 runs them, with one side the bot's
// sends and the other a script. A send reaches the server `lag` ticks later, as on the public server.
import type { ActionResult, BotAction, BotWorldState, TradeItem } from '../../sdk/types';
import { TimelineDriver } from '../core/drivers/timeline';
import { configId, configName } from '../lib/packs';

type Side = 'bot' | 'other';
type Pile = { item: string; count: number }[];
const itemId = (item: string) => configId('obj', item)!;

const show = (pile: Pile): TradeItem[] =>
    pile.map((p, slot) => ({ slot, id: itemId(p.item), name: configName('obj', itemId(p.item))!, count: p.count }));

export interface TableOptions {
    /** Who stands by the bot, index to name. */
    players: Record<number, string>;
    /** What the bot's pack holds, one of each a slot. */
    pack: string[];
    /** Ticks from a send to the server's reading of it, 0 the next tick's. */
    lag?: (tick: number) => number;
    /** Tiles east of the start the players stand on, and the bot; 1 and 0 when absent. */
    away?: { players?: (tick: number) => number; bot?: (tick: number) => number };
    /** What the other side does at the start of each tick. */
    other: (table: TradeTable, tick: number) => void;
}

export class TradeTable extends TimelineDriver {
    /** Trade requests the bot sent, by player index. */
    readonly asked: number[] = [];
    /** The tick each packet was sent on. */
    readonly sentAt: number[] = [];
    /** What changed hands, by who gave it; null while no trade was made. */
    made: { bot: Pile; other: Pile } | null = null;
    screen: 'offer' | 'confirm' | null = null;
    /** The client shows the screen: it shuts one it closes at once, before the server has read the close. */
    private shown = false;
    private messages: BotWorldState['gameMessages'] = [];
    /** Name on the screen. */
    partner: string | null = null;
    pack: (string | null)[];
    readonly offers: Record<Side, Pile> = { bot: [], other: [] };
    accepted: Side | null = null;
    /** Set, the next request of the bot opens the screen. */
    willing = false;
    opened = 0;
    private inFlight: { due: number; action: BotAction }[] = [];
    private at = 0;
    private clean: BotWorldState;

    constructor(
        base: BotWorldState,
        private readonly table: TableOptions,
    ) {
        super([base]);
        this.clean = base;
        this.pack = [...table.pack];
    }

    override state(): BotWorldState {
        const tick = this.clean.tick + this.at;
        const start = this.clean.player!;
        const x = start.worldX + (this.table.away?.players?.(this.at) ?? 1);
        const screen = this.shown ? this.screen : null;
        return {
            ...this.clean,
            tick,
            player: { ...start, worldX: start.worldX + (this.table.away?.bot?.(this.at) ?? 0) },
            inventory: this.pack.flatMap((item, slot) =>
                item ? [{ slot, id: itemId(item), name: item, count: 1, optionsWithIndex: [] }] : [],
            ),
            nearbyPlayers: Object.entries(this.table.players).map(([index, name]) => ({
                kind: 'player' as const,
                index: Number(index),
                name,
                combatLevel: 3,
                x,
                z: start.worldZ,
                distance: 1,
            })),
            gameMessages: this.messages,
            trade: {
                isOpen: screen !== null,
                screen,
                partner: screen && this.partner,
                myOffer: screen ? show(this.offers.bot) : [],
                theirOffer: screen ? show(this.offers.other) : [],
                myAccepted: screen !== null && this.accepted === 'bot',
                partnerAccepted: screen !== null && this.accepted === 'other',
            },
        };
    }

    override async nextTick(): Promise<BotWorldState> {
        await Promise.resolve();
        this.at++;
        this.table.other(this, this.at);
        const now = this.inFlight.filter(p => p.due <= this.at);
        this.inFlight = this.inFlight.filter(p => p.due > this.at);
        for (const { action } of now) this.read(action);
        return this.state();
    }

    override async send(action: BotAction): Promise<ActionResult> {
        this.commands.push({ type: 'send', action });
        this.sentAt.push(this.at);
        if (action.type === 'closeModal') this.shown = false;
        const due = this.at + 1 + (this.table.lag?.(this.at) ?? 0);
        // Packets are read in the order they were sent.
        this.inFlight.push({ due: Math.max(due, ...this.inFlight.map(p => p.due)), action });
        return { success: true, message: 'ok' };
    }

    get sent(): string[] {
        return this.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
    }

    /** The accept clicks sent, by screen. */
    get accepts(): string[] {
        return this.sent.filter(r => r.startsWith('accept'));
    }

    open(partner: string): void {
        this.close();
        this.opened++;
        this.partner = partner;
        this.screen = 'offer';
        this.shown = true;
    }

    /** Either side declines: everybody has his own again. */
    close(): void {
        for (const p of this.offers.bot) for (let n = 0; n < p.count; n++) this.stow(p.item);
        this.wipe();
    }

    put(side: Side, item: string, count = 1): void {
        if (this.screen !== 'offer') return;
        this.offers[side].push({ item, count });
        this.accepted = null;
    }

    take(side: Side, index: number): void {
        if (this.screen !== 'offer' || !this.offers[side][index]) return;
        this.offers[side].splice(index, 1);
        this.accepted = null;
    }

    accept(side: Side, screen: 'offer' | 'confirm'): void {
        if (this.screen !== screen) return;
        if (this.accepted === null || this.accepted === side) {
            this.accepted = side;
            return;
        }
        this.accepted = null;
        if (screen === 'offer') {
            this.screen = 'confirm';
            this.shown = true;
            return;
        }
        this.messages = [
            ...this.messages,
            { type: 0, text: 'Accepted trade.', sender: '', fromSelf: false, tick: this.clean.tick + this.at },
        ];
        this.made = { bot: [...this.offers.bot], other: [...this.offers.other] };
        for (const p of this.offers.other) for (let n = 0; n < p.count; n++) this.stow(p.item);
        this.wipe();
    }

    private stow(item: string): void {
        const free = this.pack.indexOf(null);
        if (free < 0) this.pack.push(item);
        else this.pack[free] = item;
    }

    private wipe(): void {
        this.offers.bot = [];
        this.offers.other = [];
        this.accepted = null;
        this.screen = null;
        this.partner = null;
    }

    private read(a: BotAction): void {
        if (a.type === 'interactPlayer') {
            this.asked.push(a.playerIndex);
            // OpPlayerHandler clears what is open, a trade too.
            this.close();
            const name = this.table.players[a.playerIndex];
            if (name && this.willing) this.open(name);
        } else if (a.type === 'closeModal') this.close();
        else if (a.type === 'clickComponentWithOption' && a.componentId === 3322 && a.optionIndex === 1) {
            const item = this.pack[a.slot!];
            if (this.screen !== 'offer' || !item) return;
            this.pack[a.slot!] = null;
            this.put('bot', item);
        } else if (a.type === 'clickComponent' && a.componentId === 3420) this.accept('bot', 'offer');
        else if (a.type === 'clickComponent' && a.componentId === 3546) this.accept('bot', 'confirm');
    }
}
