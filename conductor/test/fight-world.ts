// A small melee fight that answers the bot by the server's clock, for what a scripted timeline cannot say: when the next swing falls.
// The rules are those of server/content skill_combat, pickup.rs2 and bury_bone.rs2 (listed in tasks/combat/gap.ts): a swing on tick S
// gives its XP on S, its damage and splat on S+1, and the next is due on S+4; an NPC at 0 HP on D leaves, with its drop, on D+3 and
// locks the bot out of another fight on D; an item is taken from its own tile, the tick after a run to it; a bury holds the bot for
// its tick and the next, and an op it sends then is dropped; a prayer click drops the target. NPCs stand still, and one that `hits`
// never misses; a bot at 0 HP does not die. It reads five packets a tick.
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import { TimelineDriver } from '../core/drivers/timeline';
import { prayerIndex } from '../actions/prayer';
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
    /** From this tick on another player fights it, and the server refuses the bot. */
    takenAt?: number;
    /** It came for the bot and hits it for this much every fourth tick (needs `life`). */
    hits?: number;
    /** The damage another player did to it before he left: `hp` is what is left, and the kill is whose damage is the most (npc_findhero). */
    before?: number;
    id?: number;
    combatLevel?: number;
}
export interface FightOptions {
    /** What the monsters are (default Chicken). */
    name?: string;
    /** Damage of the bot's swings (default 1). */
    damage?: number;
    /** The bot's HP on each tick, until it eats (10 from then on). */
    hp?: (tick: number) => number;
    /** The bot's HP where a monster `hits` it: they fall by that and rise with food. */
    life?: { hp: number; max: number };
    /** What the bot carries. */
    pack?: string[];
    /** The kills left of a Slayer task: each death is credited (XP, and with the last the message) `late` ticks after the usual one. */
    slayer?: { left: number; late?: number };
    /** Prayers on from the start. */
    prayers?: string[];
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
const FOOD_HEALS = 12;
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
    /** The monsters whose death was the bot's kill, by index. */
    readonly won: number[] = [];
    /** Attacks the server refused for another player's fight. */
    refused = 0;
    private readonly foes: (Foe & { pending: number; deadAt: number | null; fullHp: number; byOther: number })[];
    private ground: (Tile & { name: string })[] = [];
    private readonly pack: string[];
    private target: { npc: number } | { item: Tile & { name: string } } | { to: Tile } | null = null;
    private readonly prayers: Set<number>;
    /** The tick the drain timer was last started on. */
    private timerFrom = 0;
    /** Times the drain timer ran out. */
    drained = 0;
    private ready = 0;
    private hp: number;
    private hitAt = -1;
    private readonly start: BotWorldState;
    private lockedAt = -1;
    private heldUntil = -1;
    private xp = 0;
    private readonly credits: number[] = [];
    private credited = 0;
    private splat: number | null = null;
    private said: { tick: number; text: string }[] = [];
    private inbox: BotAction[] = [];
    private shown: BotWorldState;
    private coming: Promise<BotWorldState> | null = null;

    constructor(
        private readonly base: World,
        private at: Tile,
        foes: Foe[],
        private readonly fight: FightOptions = {},
    ) {
        super([base.build()]);
        this.foes = foes.map(f => ({
            ...f,
            pending: 0,
            deadAt: null,
            fullHp: f.hp + (f.before ?? 0),
            byOther: f.before ?? 0,
        }));
        this.hp = fight.life?.hp ?? FULL_HP;
        this.start = base.build();
        this.pack = [...(fight.pack ?? [])];
        this.prayers = new Set((fight.prayers ?? []).map(n => prayerIndex(n)!));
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
        this.inbox.push(action);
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
        for (const a of this.inbox.splice(0, PACKETS_PER_TICK)) this.read(a, t);
        if (this.prayers.size > 0 && t - this.timerFrom >= DRAIN_TICKS) {
            this.drained++;
            this.timerFrom = t;
        }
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
            if (!this.prayers.delete(a.prayerIndex)) this.prayers.add(a.prayerIndex);
            return;
        }
        if (a.type === 'walkTo') this.target = { to: { x: a.x, z: a.z } };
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
            this.hp = Math.min(this.fight.life?.max ?? FULL_HP, this.hp + FOOD_HEALS);
            this.ready = Math.max(this.ready, t) + EAT_DELAY;
        }
    }

    private turnOf(f: FightDriver['foes'][number], t: number): void {
        const swings = f.deadAt === null && t % SWING_TICKS === 0;
        if (swings && f.hits && chebyshev(this.at, f) <= 1) {
            this.hp = Math.max(0, this.hp - f.hits);
            this.hitAt = t;
        }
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
        if (f.byOther < f.fullHp / 2) this.won.push(f.index);
        this.lockedAt = t;
        if (this.fight.slayer) this.credits.push(t + 1 + (this.fight.slayer.late ?? 0));
    }

    private act(t: number): void {
        const { target } = this;
        if (!target) return;
        if ('to' in target) return this.run(target.to, 0);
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
        this.ready = t + SWING_TICKS;
        const damage = this.fight.damage ?? 1;
        foe.pending += damage;
        this.xp += damage * 4;
    }

    private run(to: Tile, within: number): void {
        for (let i = 0; i < RUN_TILES && chebyshev(this.at, to) > within; i++)
            this.at = { x: this.at.x + Math.sign(to.x - this.at.x), z: this.at.z + Math.sign(to.z - this.at.z) };
    }

    /** `name` as the base world has it (default level 1), with `xp` more. */
    private gained(w: World, name: string, xp: number): World {
        const skill = this.start.skills.find(s => s.name === name);
        return w.skill(name, skill?.baseLevel ?? 1, (skill?.experience ?? 0) + xp);
    }

    private show(t: number): BotWorldState {
        const { life } = this.fight;
        const hp = life ? this.hp : this.eaten.length > 0 ? FULL_HP : (this.fight.hp?.(t) ?? FULL_HP);
        let w = this.base.tick(t).player({
            at: this.at,
            hp,
            ...(life && { maxHp: life.max }),
            ...(this.hitAt >= 0 && { lastDamageTick: this.hitAt }),
        });
        if (this.fight.slayer) w = w.skill('Slayer', 1, this.credited * 100);
        w = this.gained(w, 'Attack', this.xp);
        w = this.gained(w, 'Prayer', this.buried.filter(b => b < t).length * 15);
        // The bones leave the pack, with their XP, a tick after the bury.
        const held = [...this.pack, ...(this.buried.includes(t) ? [BONES] : [])];
        for (const name of new Set(held)) {
            const options = name === BONES ? ['Bury'] : name === FOOD ? ['Eat'] : [];
            const given = options.map(text => ({ text, opIndex: 1 }));
            w = w.inv(name, held.filter(n => n === name).length, { id: IDS[name], options: given });
        }
        for (const f of this.foes) {
            if (f.deadAt !== null && t >= f.deadAt + DEATH_TICKS) continue;
            const attacking = !!f.hits || (f.aggressive === true && this.foes.some(o => o !== f && o.deadAt !== null));
            const inCombat = attacking || (f.takenAt !== undefined && t >= f.takenAt);
            w = w.npc(this.fight.name ?? 'Chicken', f.x, f.z, {
                index: f.index,
                options: ['Attack'],
                hp: f.finisher && f.hp === 1 ? 0 : f.hp,
                maxHp: Math.max(10, f.fullHp),
                ...(f.id !== undefined && { id: f.id }),
                ...(f.combatLevel !== undefined && { combatLevel: f.combatLevel }),
                inCombat,
                attacking,
            });
        }
        for (const g of this.ground) w = w.ground(g.name, g.x, g.z, 1, { id: IDS[g.name] });
        w = w.fighting(this.target && 'npc' in this.target ? this.target.npc : false);
        if (this.splat !== null) w = w.hit(this.splat);
        const s = (this.fight.more?.(w, t) ?? w).build();
        const said = this.said.map(m => ({ type: 0, sender: '', fromSelf: false, ...m }));
        const activePrayers = Array.from({ length: 15 }, (_, i) => this.prayers.has(i));
        const prayers = { ...s.prayers, activePrayers, prayerPoints: 43, prayerLevel: 43 };
        return { ...s, prayers, gameMessages: [...s.gameMessages, ...said] };
    }
}
