// A scripted Wilderness with players that attack the bot by the server's rules (skill_combat/scripts/pvp), for the tests of
// lib/player-guard.ts: the bot walks, eats, prays and teleports, each click taken by the server `lag` - 1 ticks after the
// tick it was sent in, so its effect shows in the state `lag` ticks later.
import type { ActionResult, BotAction, BotWorldState, NearbyPlayer } from '../../sdk/types';
import { RETALIATE_OFF } from '../actions/retaliate';
import { TELEPORTS } from '../actions/teleport';
import { TimelineDriver } from '../core/drivers/timeline';
import { wildernessLevel } from '../lib/wilderness';
import { world } from './world';

type Tile = { x: number; z: number };
const level = (t: Tile) => wildernessLevel(0, t.x, t.z);
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const toward = (from: Tile, to: Tile, steps: number): Tile => {
    let at = from;
    for (let i = 0; i < steps; i++) at = { x: at.x + Math.sign(to.x - at.x), z: at.z + Math.sign(to.z - at.z) };
    return at;
};
/** mulberry32 */
export const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const [MAGIC, MISSILES, MELEE] = [12, 13, 14] as const;
const WEAPONS = { melee: 'Abyssal whip', ranged: 'Magic shortbow', magic: 'Staff of air' } as const;
type Style = keyof typeof WEAPONS;
const SHIELD: Record<Style, number> = { melee: MELEE, ranged: MISSILES, magic: MAGIC };

export interface Foe {
    at: Tile;
    level?: number;
    style: Style;
    /** He casts Entangle, staff in hand for the tick, while the bot is free and out of his blade's reach. */
    holds?: boolean;
    /** Every hold he casts misses. */
    splashes?: boolean;
    /** Once his hold has landed he walks off. */
    leaves?: boolean;
    /** The highest hit unprotected. */
    max?: number;
    /** The client shows that he faces the bot: from the start, before he has struck. */
    faces?: boolean;
    /** He only stands there, weapon in hand. */
    idle?: boolean;
    /** He takes up another weapon at this tick of the fight. */
    changes?: { after: number; to: Style };
}

/** A monster that hunts the bot: it follows it up to `leash` tiles from where it stood, and a protection stops its hits whole. */
export interface Monster {
    name: string;
    at: Tile;
    style: Style;
    max: number;
    range: number;
    leash: number;
}

export interface PvpOptions {
    monsters?: Monster[];

    at?: Tile;
    hp?: number;
    maxHp?: number;
    combat?: number;
    points?: number;
    food?: { name: string; id: number; heals: number; count: number };
    items?: { name: string; count: number }[];
    magic?: number;
    foes?: Foe[];
    lag?: number;
    seed?: number;
    /** The attackers swing before the bot's clicks of the tick are taken; default behind them. */
    foesFirst?: boolean;
    /** Ticks from the blow that kills to "Oh dear" and the respawn. */
    diesIn?: number;
    /** Clicks the server never gets, by the count of prayer clicks so far (from 1). */
    loses?: (click: number) => boolean;
    /** Changes the first state: a box open, a prayer on. */
    edit?: (s: BotWorldState) => BotWorldState;
}

interface FoeState extends Foe {
    level: number;
    ready: number;
    anim: number;
    weapon: Style;
    /** Arrows or spells under way. */
    flying: { at: number; land: () => void }[];
}

export interface Landed {
    tick: number;
    damage: number;
    style: Style;
    /** The protection against it was on. */
    shielded: boolean;
}

export class PvpDriver extends TimelineDriver {
    readonly hits: Landed[] = [];
    readonly holds: { from: number; until: number; halved: boolean }[] = [];
    readonly seen: BotWorldState[] = [];
    lowest: number;
    diedAt: number | null = null;
    private s: BotWorldState;
    private readonly foes: FoeState[];
    private readonly monsters: (Monster & { home: Tile; ready: number; hits: boolean })[];
    private readonly random: () => number;
    private readonly due: { at: number; action: BotAction }[] = [];
    private readonly start: number;
    private goal: Tile | null = null;
    /** The server's %frozen, which a new hold waits for, and whether the bot still cannot step. */
    private frozen = -Infinity;
    private stuck = false;
    private binder: FoeState | null = null;
    private eatAfter = -Infinity;
    private jump: { at: number; to: Tile } | null = null;
    /** The spot animation on the bot and how long it shows. */
    private spot = { id: -1, until: -Infinity };
    private clicks = 0;
    private promise: Promise<BotWorldState> | null = null;

    constructor(private readonly o: PvpOptions) {
        const at = o.at ?? { x: 3243, z: 3715 };
        const maxHp = o.maxHp ?? 99;
        const food = o.food ?? { name: 'Tuna', id: 361, heals: 10, count: 26 };
        let w = world()
            .player({ at, hp: o.hp ?? maxHp, maxHp })
            .autoRetaliate(false)
            .skill('Magic', o.magic ?? 1);
        if (food.count > 0) w = w.inv(food.name, food.count, { id: food.id, options: [{ text: 'Eat', opIndex: 1 }] });
        for (const i of o.items ?? []) w = w.inv(i.name, i.count);
        let s = w.build();
        s = {
            ...s,
            tick: 1000,
            player: {
                ...s.player!,
                combatLevel: o.combat ?? 125,
                combat: { ...s.player!.combat, inCombat: false, lastDamageTick: -1 },
            },
            prayers: {
                ...s.prayers,
                prayerLevel: 70,
                prayerPoints: o.points ?? 80,
                activePrayers: Array.from({ length: 15 }, () => false),
            },
        };
        s = o.edit?.(s) ?? s;
        super([s]);
        this.s = s;
        this.start = s.tick;
        this.lowest = s.player!.hp;
        this.random = seeded(o.seed ?? 1);
        this.monsters = (o.monsters ?? []).map(m => ({ ...m, home: m.at, ready: s.tick + 1, hits: false }));
        this.foes = (o.foes ?? []).map(f => ({
            level: 126,
            max: 33,
            ...f,
            ready: s.tick + 1,
            anim: -1,
            weapon: f.style,
            flying: [],
        }));
        this.publish();
        this.seen.push(this.s);
    }

    override state(): BotWorldState {
        return this.s;
    }

    override get ticksElapsed(): number {
        return this.s.tick - this.start;
    }

    override nextTick(): Promise<BotWorldState> {
        this.promise ??= Promise.resolve().then(() => {
            this.promise = null;
            this.step();
            this.seen.push(this.s);
            return this.s;
        });
        return this.promise;
    }

    override now(): number {
        return this.s.tick * 400;
    }

    override async send(action: BotAction): Promise<ActionResult> {
        this.commands.push({ type: 'send', action });
        this.due.push({ at: this.s.tick + (this.o.lag ?? 1), action });
        return { success: true, message: 'ok' };
    }

    get at(): Tile {
        return { x: this.s.player!.worldX, z: this.s.player!.worldZ };
    }

    private edit(change: Partial<BotWorldState>): void {
        this.s = { ...this.s, ...change };
    }
    private say(text: string): void {
        const { tick, gameMessages } = this.s;
        this.edit({ gameMessages: [...gameMessages, { text, tick, type: 0, sender: '', fromSelf: false }].slice(-60) });
    }
    private on = (index: number) => this.s.prayers.activePrayers[index] === true;

    private take(action: BotAction): void {
        const { s } = this;
        if (this.jump || s.player!.hp <= 0) return;
        const close = () => this.edit({ dialog: { ...this.s.dialog, isOpen: false }, modalOpen: false });
        if (action.type === 'walkTo') {
            close();
            this.goal = { x: action.x, z: action.z };
        } else if (action.type === 'togglePrayer') {
            if (this.o.loses?.(++this.clicks)) return;
            close();
            if (s.prayers.prayerPoints <= 0) return;
            const i = action.prayerIndex;
            const activePrayers = s.prayers.activePrayers.map((was, k) =>
                k === i ? !was : was && !([MAGIC, MISSILES, MELEE] as number[]).includes(k),
            );
            this.edit({ prayers: { ...s.prayers, activePrayers } });
        } else if (action.type === 'useInventoryItem') {
            const item = s.inventory.find(i => i.slot === action.slot);
            if (!item || s.tick < this.eatAfter) return;
            close();
            this.eatAfter = s.tick + 3;
            const p = s.player!;
            const heals = this.o.food?.heals ?? 10;
            this.edit({
                inventory: s.inventory.filter(i => i !== item),
                player: { ...p, hp: Math.min(p.maxHp, p.hp + heals) },
            });
            this.say(`You eat the ${item.name.toLowerCase()}.`);
        } else if (action.type === 'clickComponent' && action.componentId === RETALIATE_OFF) {
            this.edit({ autoRetaliateEnabled: false });
        } else if (action.type === 'clickComponent') {
            const spell = Object.values(TELEPORTS).find(t => t.component === action.componentId);
            if (!spell || wildernessLevel(0, this.at.x, this.at.z) > 20) return;
            this.edit({
                inventory: s.inventory.map(i => (i.name === 'Law rune' ? { ...i, count: i.count - 1 } : i)),
            });
            this.jump = { at: s.tick + 2, to: spell.dest };
        }
    }

    private move(): void {
        if (this.jump) {
            if (this.s.tick < this.jump.at) return;
            this.goal = null;
            const { to } = this.jump;
            this.jump = null;
            this.edit({ player: { ...this.s.player!, worldX: to.x, worldZ: to.z } });
            return;
        }
        if (!this.goal) return;
        // The trigger is not set again past the reach: he walks from then on, whatever %frozen says.
        if (this.stuck && (this.s.tick >= this.frozen || far(this.binder!.at, this.at) > 10)) this.stuck = false;
        if (this.stuck) {
            this.say('A magical force stops you from moving.');
            this.goal = null;
            return;
        }
        const to = toward(this.at, this.goal, 2);
        if (far(to, this.goal) === 0) this.goal = null;
        this.edit({ player: { ...this.s.player!, worldX: to.x, worldZ: to.z } });
    }

    private attack(f: FoeState): void {
        const { tick } = this.s;
        f.anim = -1;
        const landed = f.flying.filter(x => tick >= x.at);
        f.flying = f.flying.filter(x => tick < x.at);
        for (const { land } of landed) if (this.s.player!.hp > 0) land();
        if (f.idle) return;
        const changed = f.changes && tick - this.start >= f.changes.after ? f.changes.to : f.style;
        f.weapon = changed;
        const may = Math.min(level(this.at), level(f.at)) >= Math.abs(f.level - this.s.player!.combatLevel);
        if (level(this.at) === 0 || far(f.at, this.at) > 20) return;
        const reach = changed === 'melee' ? 1 : 8;
        const casts =
            !!f.holds &&
            tick >= f.ready &&
            tick >= this.frozen + 5 &&
            far(f.at, this.at) > 1 &&
            far(f.at, this.at) <= 10;
        if (f.leaves && this.binder === f) {
            f.at = { x: f.at.x + 2, z: f.at.z };
            return;
        }
        if (!casts && far(f.at, this.at) > reach) {
            const there = toward(f.at, this.at, 2);
            f.at = far(there, this.at) === 0 ? toward(f.at, this.at, 1) : there;
        }
        if (!may || tick < f.ready || this.s.player!.hp <= 0) return;
        if (casts) {
            f.weapon = 'magic';
            f.anim = 1161;
            f.ready = tick + 5;
            if (this.random() < 0.6 && !f.splashes) this.freeze(f, this.on(MAGIC));
            else this.splash();
            return;
        }
        if (far(f.at, this.at) > reach) return;
        f.ready = tick + (changed === 'magic' ? 5 : 4);
        f.anim = { melee: 1658, ranged: 426, magic: 1162 }[changed];
        const shielded = this.on(SHIELD[changed]);
        const max = Math.floor(f.max! * (shielded ? 0.6 : 1));
        const hits = this.random() < 0.85;
        const damage = hits ? Math.floor(this.random() * (max + 1)) : 0;
        if (!hits && changed === 'magic') return this.splash();
        const land = () => {
            this.hits.push({ tick: this.s.tick, damage, style: changed, shielded });
            this.hurt(damage);
        };
        if (changed === 'melee') land();
        else {
            // pvp_ranged.rs2 and pvp_magic.rs2, whose damage waits a tick more
            const d = far(f.at, this.at);
            const flight = changed === 'ranged' ? (46 + 5 * d) / 30 : (46 + 10 * d) / 30 + 1;
            f.flying.push({ at: tick + Math.floor(flight), land });
        }
    }

    private hurt(damage: number): void {
        const { tick } = this.s;
        const p = this.s.player!;
        const hp = Math.max(0, p.hp - damage);
        this.lowest = Math.min(this.lowest, hp);
        const combat = { ...p.combat, inCombat: true, lastDamageTick: tick };
        this.edit({ player: { ...p, hp, combat } });
        if (hp === 0) this.diedAt ??= tick;
    }

    private hunt(m: PvpDriver['monsters'][number]): void {
        const { tick } = this.s;
        const near = far(m.at, this.at);
        if (near > m.range) {
            const to = toward(m.at, this.at, 1);
            if (near <= m.range + m.leash && far(to, m.home) <= m.leash) m.at = to;
        }
        m.hits = far(m.at, this.at) <= m.range && this.s.player!.hp > 0;
        if (!m.hits || tick < m.ready) return;
        m.ready = tick + 4;
        const shielded = this.on(SHIELD[m.style]);
        const damage = shielded || this.random() < 0.3 ? 0 : Math.floor(this.random() * (m.max + 1));
        this.hits.push({ tick, damage, style: m.style, shielded });
        this.hurt(damage);
        // Auto-retaliate runs at it from where the bot stands.
        if (this.s.autoRetaliateEnabled && !this.goal && far(m.at, this.at) > 1) this.goal = m.at;
    }

    private freeze(by: FoeState, halved: boolean): void {
        const { tick } = this.s;
        this.goal = null;
        this.frozen = tick + (halved ? 12 : 24);
        this.stuck = true;
        this.binder = by;
        this.spot = { id: 179, until: tick + 4 };
        this.holds.push({ from: tick, until: this.frozen, halved });
    }

    /** A spell that misses only shows (pvp_magic.rs2 `pvp_spell_fail`), for 9 ticks and more. */
    private splash(): void {
        this.spot = { id: 85, until: this.s.tick + 9 };
    }

    /** In Lumbridge at 1 HP with nothing held, as after a player's kill (death.rs2). */
    private respawn(): void {
        this.say('Oh dear, you are dead!');
        this.goal = this.jump = null;
        this.stuck = false;
        const p = this.s.player!;
        const combat = { ...p.combat, inCombat: false };
        this.edit({ inventory: [], player: { ...p, hp: 1, worldX: 3221, worldZ: 3218, combat } });
    }

    private publish(): void {
        const nearbyPlayers = this.foes.map((f, i): NearbyPlayer => ({
            kind: 'player',
            index: 40 + i,
            name: `Foe ${i + 1}`,
            combatLevel: f.level,
            x: f.at.x,
            z: f.at.z,
            distance: far(f.at, this.at),
            animId: f.anim,
            spotanimId: -1,
            headicons: 1,
            weaponName: WEAPONS[f.weapon],
            // the bot is in no list of players: a target that is not there is the bot
            combatTargetType: f.faces ? 'player' : 'none',
            combatTargetIndex: f.faces ? 2047 : -1,
        }));
        const nearbyNpcs = this.monsters.flatMap((m, i) => {
            const w = world().player({ at: this.at });
            const on = { index: 60 + i, options: ['Attack'], attacking: m.hits };
            return w.npc(m.name, m.at.x, m.at.z, on).build().nearbyNpcs;
        });
        const spotanimId = this.s.tick < this.spot.until ? this.spot.id : -1;
        this.edit({
            nearbyPlayers: nearbyPlayers.filter(o => o.distance <= 15),
            ...(this.monsters.length > 0 && { nearbyNpcs }),
            player: { ...this.s.player!, spotanimId },
        });
    }

    private step(): void {
        this.edit({ tick: this.s.tick + 1 });
        const { tick } = this.s;
        if (this.diedAt !== null && tick === this.diedAt + (this.o.diesIn ?? 4)) this.respawn();
        const strike = () => {
            this.foes.forEach(f => this.attack(f));
            this.monsters.forEach(m => this.hunt(m));
        };
        if (this.o.foesFirst) strike();
        while (this.due[0] && this.due[0].at <= tick) this.take(this.due.shift()!.action);
        this.move();
        if (!this.o.foesFirst) strike();
        const on = [MAGIC, MISSILES, MELEE].some(this.on);
        if (on && tick % 5 === 0) {
            const points = this.s.prayers.prayerPoints - 1;
            const activePrayers =
                points > 0 ? this.s.prayers.activePrayers : this.s.prayers.activePrayers.map(() => false);
            this.edit({ prayers: { ...this.s.prayers, prayerPoints: Math.max(0, points), activePrayers } });
        }
        this.publish();
    }
}
