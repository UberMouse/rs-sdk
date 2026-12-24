// A small melee fight that answers the bot by the server's clock, for what a scripted timeline cannot say: when the next swing falls.
// The rules are those of server/content skill_combat, pickup.rs2 and bury_bone.rs2 (listed in tasks/combat/gap.ts): a swing on tick S
// gives its XP on S, its damage and splat on S+1, and the next is due on S+4; an NPC at 0 HP on D leaves, with its drop, on D+3 and
// locks the bot out of another fight on D; an item is taken from its own tile, the tick after a run to it; a bury holds the bot for
// its tick and the next, and an op it sends then is dropped; a prayer click drops the target. NPCs stand still. It reads five packets a tick.
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import { TimelineDriver } from '../core/drivers/timeline';
import { prayerIndex, PRAYERS } from '../actions/prayer';
import { chebyshev } from '../lib/util';
import type { World } from './world';

type Tile = { x: number; z: number };
export interface Foe extends Tile {
    index: number;
    hp: number;
    /** What it leaves on its tile. */
    drop?: string[];
    /** Only its item kills it: at 0 HP it heals 1 (rockslug.rs2), and the client goes on showing 0 (conductor4, 2026-12-21). */
    finisher?: string;
    /** Turns on the bot once no other monster it fought is alive, and stays on it. */
    aggressive?: boolean;
    /** Attacks the bot from its first swing at it until it dies. */
    fightsBack?: boolean;
    /** From this tick on another player fights it, and the server refuses the bot. */
    takenAt?: number;
}
export interface FightOptions {
    /** What the monsters are (default Chicken). */
    name?: string;
    /** Damage of the bot's swings (default 1). */
    damage?: number;
    /** The bot's HP on each tick, until it eats (10 from then on). */
    hp?: (tick: number) => number;
    /** What the bot carries. */
    pack?: string[];
    /** The kills left of a Slayer task: each death is credited (XP, and with the last the message) `late` ticks after the usual one. */
    slayer?: { left: number; late?: number };
    /** Prayers on from the start. */
    prayers?: string[];
    /** Prayer points at the start (default 43); each time the drain timer runs out takes one for every prayer on, and with none left all go off. */
    points?: number;
    /** The account's name, by which the plan remembers a drain (default the base's). */
    account?: string;
    /** The bot's level in Attack, Slayer and Prayer (default 1, and 43 to pray). */
    level?: number;
    /** Ticks between two swings (default 4). */
    swingTicks?: number;
    /** Every so many flicks one is read a tick late, as over a slow connection. */
    lateFlick?: number;
    /** More on each tick's state (another player, ...). */
    more?: (w: World, tick: number) => World;
}

const SWING_TICKS = 4;
const RUN_TILES = 2;
const DEATH_TICKS = 3;
const FULL_HP = 10;
/** At or under it a `finisher` item kills. */
const FINISH_HP = 4;
const DRAIN_TICKS = 5;
/** Ticks an eat puts the next swing off (consume.rs2). */
const EAT_DELAY = 3;
const PACKETS_PER_TICK = 5;
const FOOD = 'Lobster';
export const BONES = 'Big bones';
const IDS: Record<string, number> = {
    Feather: 314,
    Herb: 2485,
    [BONES]: 532,
    [FOOD]: 379,
    Vial: 229,
    'Bag of salt': 4161,
};

export class FightDriver extends TimelineDriver {
    /** Every swing of the bot. */
    readonly swings: { tick: number; index: number }[] = [];
    readonly taken: { tick: number; name: string }[] = [];
    readonly buried: number[] = [];
    readonly eaten: number[] = [];
    /** Attacks the server refused for another player's fight. */
    refused = 0;
    private readonly foes: (Foe & { pending: number; deadAt: number | null })[];
    private ground: (Tile & { name: string })[] = [];
    private readonly pack: string[];
    private target: { npc: number } | { item: Tile & { name: string } } | null = null;
    private readonly prayers: Set<number>;
    /** The tick the drain timer was last started on. */
    private timerFrom = 0;
    /** Times the drain timer ran out. */
    drained = 0;
    private ready = 0;
    private lockedAt = -1;
    private heldUntil = -1;
    private xp = 0;
    private readonly credits: number[] = [];
    private credited = 0;
    private splat: number | null = null;
    private said: { tick: number; text: string }[] = [];
    /** What was sent, in order, and the tick it reaches the server on. */
    private inbox: { action: BotAction; due: number }[] = [];
    /** The last tick a prayer was clicked on, and how many had one. */
    private clicked = { tick: -1, times: 0 };
    points: number;
    /** The prayers on and the points left as each tick ended. */
    readonly prayed: { tick: number; on: string[]; points: number }[] = [];
    private shown: BotWorldState;
    private coming: Promise<BotWorldState> | null = null;

    constructor(
        private readonly base: World,
        private at: Tile,
        foes: Foe[],
        private readonly fight: FightOptions = {},
    ) {
        super([base.build()]);
        this.foes = foes.map(f => ({ ...f, pending: 0, deadAt: null }));
        this.pack = [...(fight.pack ?? [])];
        this.prayers = new Set((fight.prayers ?? []).map(n => prayerIndex(n)!));
        this.points = fight.points ?? 43;
        this.shown = this.show(0);
    }

    override state(): BotWorldState {
        return this.shown;
    }
    override get ticksElapsed(): number {
        return this.shown.tick;
    }
    override now(): number {
        return this.shown.tick * 400;
    }
    override nextTick(): Promise<BotWorldState> {
        this.coming ??= Promise.resolve().then(() => {
            this.coming = null;
            return (this.shown = this.step(this.shown.tick + 1));
        });
        return this.coming;
    }
    override async send(action: BotAction): Promise<ActionResult> {
        this.commands.push({ type: 'send', action });
        const { tick } = this.shown;
        if (action.type === 'togglePrayer' && this.clicked.tick !== tick)
            this.clicked = { tick, times: this.clicked.times + 1 };
        const late = this.clicked.tick === tick && this.clicked.times % (this.fight.lateFlick ?? Infinity) === 0;
        this.inbox.push({ action, due: tick + (late ? 2 : 1) });
        return { success: true, message: 'ok' };
    }

    /** What still lies on the ground. */
    get lying(): string[] {
        return this.ground.map(g => g.name);
    }
    /** Ticks from the last swing at `from` to the first at another. */
    gapAfter(from: number): number {
        const last = this.swings.findLast(w => w.index === from)!.tick;
        return this.swings.find(w => w.tick > last)!.tick - last;
    }

    private step(t: number): BotWorldState {
        this.splat = null;
        // The server reads five packets a tick; the rest wait.
        const later = this.inbox.findIndex(p => p.due > t);
        const here = later < 0 ? this.inbox.length : later;
        for (const { action } of this.inbox.splice(0, Math.min(here, PACKETS_PER_TICK))) this.read(action, t);
        if (this.prayers.size > 0 && t - this.timerFrom >= DRAIN_TICKS) {
            this.drained++;
            this.timerFrom = t;
            this.points = Math.max(0, this.points - this.prayers.size);
            if (this.points === 0) this.prayers.clear();
        }
        this.prayed.push({ tick: t, on: [...this.prayers].map(i => PRAYERS[i]!), points: this.points });
        for (const f of this.foes) this.turnOf(f, t);
        if (this.credits.includes(t) && ++this.credited === this.fight.slayer!.left)
            this.said.push({ tick: t, text: "You've completed your task, return to a Slayer Master." });
        if (t > this.heldUntil) this.act(t);
        return this.show(t);
    }

    private read(a: BotAction, t: number): void {
        if (t <= this.heldUntil) return;
        if (a.type === 'togglePrayer') {
            this.target = null;
            if (this.prayers.size === 0) this.timerFrom = t;
            if (!this.prayers.delete(a.prayerIndex) && this.points > 0) this.prayers.add(a.prayerIndex);
            return;
        }
        if (a.type === 'interactNpc') this.target = { npc: a.npcIndex };
        if (a.type === 'pickupItem') {
            const item = this.ground.find(g => g.x === a.x && g.z === a.z && IDS[g.name] === a.itemId);
            this.target = item ? { item } : null;
        }
        if (a.type === 'useItemOnNpc') {
            const foe = this.foes.find(f => f.index === a.npcIndex && f.deadAt === null);
            const item = this.shown.inventory.find(i => i.slot === a.itemSlot)?.name;
            this.target = null;
            if (!foe || !item || foe.finisher !== item || foe.hp > FINISH_HP || chebyshev(this.at, foe) > 1) return;
            this.pack.splice(this.pack.indexOf(item), 1);
            this.said.push({ tick: t, text: 'The rockslug shrivels up and dies.' });
            this.kill(foe, t);
        }
        if (a.type !== 'useInventoryItem' && a.type !== 'dropItem') return;
        // Every op on a held item clears the interaction (OpHeldHandler.ts).
        this.target = null;
        const used = this.shown.inventory.find(i => i.slot === a.slot)?.name.toLowerCase();
        const at = this.pack.findIndex(n => n.toLowerCase() === used);
        if (at < 0) return;
        this.pack.splice(at, 1);
        if (a.type === 'dropItem') return;
        if (used === BONES.toLowerCase()) {
            this.buried.push(t);
            this.target = null;
            // `p_delay(0)` ends in the player's own turn of the next tick, after that tick's packets are read.
            this.heldUntil = t + 1;
        } else {
            this.eaten.push(t);
            this.ready = Math.max(this.ready, t) + EAT_DELAY;
        }
    }

    private turnOf(f: FightDriver['foes'][number], t: number): void {
        if (f.deadAt === null && f.pending > 0) {
            this.splat = f.index;
            f.hp = Math.max(0, f.hp - f.pending);
            f.pending = 0;
            if (f.hp === 0 && !f.finisher) this.kill(f, t);
        } else if (f.deadAt === null && f.hp === 0) {
            f.hp = 1;
        } else if (f.deadAt !== null && t === f.deadAt + DEATH_TICKS)
            for (const name of f.drop ?? []) this.ground.push({ name, x: f.x, z: f.z });
    }

    private kill(f: FightDriver['foes'][number], t: number): void {
        f.hp = 0;
        f.deadAt = t;
        this.lockedAt = t;
        if (this.fight.slayer) this.credits.push(t + 1 + (this.fight.slayer.late ?? 0));
    }

    private act(t: number): void {
        const { target } = this;
        if (!target) return;
        if ('item' in target) {
            const { item } = target;
            if (chebyshev(this.at, item) > 0) return this.run(item, 0);
            this.target = null;
            this.ground = this.ground.filter(g => g !== item);
            this.pack.push(item.name);
            this.taken.push({ tick: t, name: item.name });
            return;
        }
        const foe = this.foes.find(f => f.index === target.npc);
        if (!foe || foe.deadAt !== null || t === this.lockedAt) {
            this.target = null;
            return;
        }
        if (foe.takenAt !== undefined && t >= foe.takenAt) {
            this.target = null;
            this.refused++;
            this.said.push({ tick: t, text: 'Someone else is fighting that.' });
            return;
        }
        this.run(foe, 1);
        if (chebyshev(this.at, foe) > 1 || t < this.ready) return;
        this.swings.push({ tick: t, index: foe.index });
        this.ready = t + (this.fight.swingTicks ?? SWING_TICKS);
        foe.pending = this.fight.damage ?? 1;
        this.xp += foe.pending * 4;
    }

    private attacks(f: FightDriver['foes'][number]): boolean {
        const fought = f.fightsBack === true && f.deadAt === null && this.swings.some(w => w.index === f.index);
        return fought || (f.aggressive === true && this.foes.some(o => o !== f && o.deadAt !== null));
    }

    private run(to: Tile, within: number): void {
        for (let i = 0; i < RUN_TILES && chebyshev(this.at, to) > within; i++)
            this.at = { x: this.at.x + Math.sign(to.x - this.at.x), z: this.at.z + Math.sign(to.z - this.at.z) };
    }

    private show(t: number): BotWorldState {
        const hp = this.eaten.length > 0 ? FULL_HP : (this.fight.hp?.(t) ?? FULL_HP);
        let w = this.base.tick(t).player({ at: this.at, hp });
        const { level = 1 } = this.fight;
        if (this.fight.slayer) w = w.skill('Slayer', level, this.credited * 100);
        w = w.skill('Attack', level, this.xp).skill('Prayer', level, this.buried.filter(b => b < t).length * 15);
        // The bones leave the pack, with their XP, a tick after the bury.
        const held = [...this.pack, ...(this.buried.includes(t) ? [BONES] : [])];
        for (const name of new Set(held)) {
            const options = name === BONES ? ['Bury'] : name === FOOD ? ['Eat'] : [];
            const given = options.map(text => ({ text, opIndex: 1 }));
            w = w.inv(name, held.filter(n => n === name).length, { id: IDS[name], options: given });
        }
        for (const f of this.foes) {
            if (f.deadAt !== null && t >= f.deadAt + DEATH_TICKS) continue;
            const attacking = this.attacks(f);
            const inCombat = attacking || (f.takenAt !== undefined && t >= f.takenAt);
            w = w.npc(this.fight.name ?? 'Chicken', f.x, f.z, {
                index: f.index,
                options: ['Attack'],
                hp: f.finisher && f.hp === 1 ? 0 : f.hp,
                maxHp: 10,
                inCombat,
                attacking,
            });
        }
        for (const g of this.ground) w = w.ground(g.name, g.x, g.z, 1, { id: IDS[g.name] });
        w = w.fighting(this.target && 'npc' in this.target ? this.target.npc : false);
        // A prayer click drops the target, not the fight.
        if (this.foes.some(f => f.fightsBack && f.deadAt === null && this.attacks(f))) w = w.player({ inCombat: true });
        if (this.splat !== null) w = w.hit(this.splat);
        const s = (this.fight.more?.(w, t) ?? w).build();
        const said = this.said.map(m => ({ type: 0, sender: '', fromSelf: false, ...m }));
        const activePrayers = Array.from({ length: 15 }, (_, i) => this.prayers.has(i));
        const prayers = {
            ...s.prayers,
            activePrayers,
            prayerPoints: this.points,
            prayerLevel: Math.max(43, this.fight.level ?? 0),
        };
        const player = s.player && { ...s.player, name: this.fight.account ?? s.player.name };
        return { ...s, player, prayers, gameMessages: [...s.gameMessages, ...said] };
    }
}
