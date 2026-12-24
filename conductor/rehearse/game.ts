// A small model of the game for rehearsing a quest plan without a server: what each catalog task would do to the account,
// from the game's own data (data.ts) and the quest facts. It knows nothing of the plan: it is given a task name and
// params, as a server would be given clicks. `tools/rehearse.ts <plan> --check` holds it against recorded runs.
import type { BotAction, BotWorldState } from '../../sdk/types';

import type { Act, QuestFacts, Raise, Step, Way } from '../../wiki/world/quest-facts/types';
import { prayerIndex, PRAYERS } from '../actions/prayer';
import { RETALIATE_OFF, RETALIATE_ON } from '../actions/retaliate';
import { TELEPORTS, type TeleportName } from '../actions/teleport';
import { type Account, accountOf, meetsToken } from '../lib/account';
import { nearestBank } from '../lib/banks';
import { CONNECTORS, MAX_HOPS } from '../lib/connectors';
import {
    ableOf,
    describe,
    type Intent,
    isIntent,
    type ItemSpec,
    pattern,
    type Stock,
    tiers,
    toKeep,
    toFill,
    toTake,
    toWield,
} from '../lib/intents';
import { PLAYER_TARGET_OFFSET } from '../lib/interrupts';
import { JOURNAL_INTERFACE } from '../lib/journal-memory';
import { configId, configName, objInfo } from '../lib/packs';
import { isSlotName, WORN_SLOTS } from '../tasks/items';
import { deathOf, RESPAWN as DIED_TO } from '../tools/lib/death';
import { baseState } from '../lib/plan-coverage';
import { QUESTS, type QuestProgress } from '../lib/quests';
import { levelForXp, xpForLevel } from '../lib/xp';
import type { ShelfLack } from '../lib/restock';
import { planWay } from '../lib/walk-graph';
import { WORLD } from '../lib/world-index';
import { holds, value } from './conditions';
import {
    allMoves,
    type At,
    dropChance,
    dropOf,
    forbidden,
    isFood,
    locName,
    locs,
    near,
    npcLevel,
    npcName,
    npcs,
    objName,
    objNamed,
    objs,
    optionsOf,
    placed,
} from './data';
import { asksFor, dropsAtDeath, heardAt, madeAt, npcLeaves, scriptOf } from './heard';
import type { Shelves } from './shelves';

interface Live {
    npc: string;
    at: At;
    /** Game time it is gone at. */
    until: number;
    /** On the bot. */
    fights: boolean;
}
/** An account to start from. Objs by config name. */
export interface Shape {
    name: string;
    at: At;
    /** Default 0. */
    stage?: number;
    /** Base levels by skill name; default 70. */
    levels?: Record<string, number>;
    /** Experience where it is more than the level's least. */
    xp?: Record<string, number>;
    held?: Record<string, number>;
    worn?: string[];
    bank?: Record<string, number>;
    hp?: number;
    /** Current levels where they are not the base ones: drained Prayer. */
    current?: Record<string, number>;
    /** The other quests as the tab shows them; default done. */
    quests?: Record<string, QuestProgress>;
    /** Dialog lines the client still shows. */
    said?: string[];
}
/** What the player did, to what. */
type Did =
    | { k: 'npc'; npc: string; op: number; at: At }
    | { k: 'loc'; loc: string; op: number; at: At }
    | { k: 'item'; obj: string; op: number }
    | { k: 'ground'; obj: string }
    | { k: 'kill'; npc: string }
    | { k: 'use'; item: string; on: { npc: string } | { loc: string; at: At } | { obj: string } };
/** A task's params, already through its own schema; the tasks do not export their types. */
type Params = Record<string, any>;

/** What a recorded run of a task with the same params came to, for what no quest fact knows (rehearse/learned.ts). */
export interface Effect {
    loses: Record<string, number>;
    gains: Record<string, number>;
    off: string[];
    on: string[];
    /** Levels gained, by skill; `trains` when any experience was. */
    levels: Record<string, number>;
    trains: boolean;
    /** Experience gained, by skill, and the ticks it took: what a run with shelves counts by. */
    xp?: Record<string, number>;
    ticks?: number;
    at: At;
    /** A dialog was open at the end, and it was a question. */
    talks: boolean;
    asks: boolean;
    /** Why the run failed, if it did. */
    fails: string | null;
    said: string[];
}
export type Learned = (task: string, params: unknown, game: Game, phase?: string) => Effect | null;

/** Facts of no quest: a plan whose goal is a level or a bank count. */
export const NO_QUEST = {
    id: '',
    varp: '',
    complete: Infinity,
    stages: {},
    steps: {},
    flags: {},
    items: {},
    notRead: [],
} as unknown as QuestFacts;

/** A task the model does not play: the plan cannot be rehearsed past it. */
export class NotModelled extends Error {}

const DEFAULT_LEVEL = 70;
/** What a fight under a protection prayer takes of the prayer points, about. */
const PRAYER_A_FIGHT = 10;
const COLOURS = { none: 0xff0000, started: 0xffff00, done: 0x00ff00 } as const;
const VIEW = 14;
/** The Drop option of a held item. */
const DROP = 5;
/** Ticks a waited-for npc stands before it walks on. */
const STROLL = 10;
/** How far an npc is from its spawn after its nth walk: 0 at first, then anything up to 4 tiles, the same each time. */
const stroll = (npc: string, n: number) =>
    n === 0 ? 0 : (([...npc].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) + (n + 100) * 7919) % 9) - 4;
/** Game time a killed npc of the map is gone for. */
const RESPAWN = 60;
/** Kills after which a hunt for a drop is given up. */
const MAX_KILLS = 200;
const re = (s: unknown) => new RegExp(String(s), 'i');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const countIn = (bag: ReadonlyMap<string, number>, name: string) =>
    [...bag].reduce((n, [o, k]) => n + (same(objName(o), name) ? k : 0), 0);
/** An item as a task names it: an exact name, a pattern, or an id. */
const pat = (i: string | { name?: string; id?: number }) => {
    const name = typeof i === 'string' ? i : i.name;
    return (o: string) =>
        name === undefined ? configId('obj', o) === (i as { id: number }).id : re(name).test(objName(o));
};
/** A config a fact names: itself, or (`_x`) one of its category. */
const isOf = (configs: typeof npcs, fact: string, name: string) =>
    fact.startsWith('_') ? configs.get(name)?.category?.[0] === fact.slice(1) : fact === name;

/** The op of an npc's option a task names by its text; 0 for one it does not have. */
const opOf = (n: Live, option: unknown) =>
    optionsOf(npcs.get(n.npc)).find(o => re(option ?? '^Talk').test(o.text))?.opIndex ?? 0;

/** A script may name the tile a door opens onto (Baxtorian's second door): a loc of the same config a tile off is it. */
const beside = (a: At, b: At) => a.level === b.level && near(a, b) <= 1;

/** Whether what was done is the act a fact names. */
function fits(a: Act, d: Did): boolean {
    if (a.k !== d.k) return false;
    if (a.k === 'npc' && d.k === 'npc') return isOf(npcs, a.npc, d.npc) && a.op === d.op;
    if (a.k === 'kill' && d.k === 'kill') return isOf(npcs, a.npc, d.npc);
    if (a.k === 'loc' && d.k === 'loc')
        return isOf(locs, a.loc, d.loc) && a.op === d.op && (!a.at || beside(a.at, d.at));
    if (a.k === 'item' && d.k === 'item') return isOf(objs, a.obj, d.obj) && a.op === d.op;
    if (a.k === 'ground' && d.k === 'ground') return a.obj === d.obj;
    if (a.k !== 'use' || d.k !== 'use' || (a.items && !a.items.includes(d.item))) return false;
    if ('npc' in a.on) return 'npc' in d.on && isOf(npcs, a.on.npc, d.on.npc);
    if ('loc' in a.on) return 'loc' in d.on && isOf(locs, a.on.loc, d.on.loc) && (!a.on.at || beside(a.on.at, d.on.at));
    return 'obj' in a.on && 'obj' in d.on && a.on.obj === d.on.obj;
}
/** Whether the act of a fact is on the same target, whatever the option. */
const about = (a: Act, d: Did): boolean =>
    (d.k !== 'npc' && d.k !== 'loc' && fits(a, d)) ||
    (d.k === 'npc' && a.k === 'npc' && isOf(npcs, a.npc, d.npc)) ||
    (d.k === 'loc' && a.k === 'loc' && isOf(locs, a.loc, d.loc));

/** The open form of a closed cupboard, chest, drawer or manhole: as its config names it, or as they are named. */
const otherOf = (loc: string): string | undefined => {
    // A door is gone through, not looked into (see wentThrough).
    if (/^(door|gate)$/i.test(locName(loc))) return undefined;
    if (locs.has(`${loc}_open`)) return `${loc}_open`;
    if (!/closed|shut/.test(`${loc} ${locs.get(loc)?.category?.[0] ?? ''}`)) return undefined;
    const named = locs.get(loc)?.param?.flatMap(p => /_other,(\w+)$/.exec(p)?.[1] ?? [])[0];
    const guess = loc.replace(/closed|shut/, 'open');
    return named ?? (guess !== loc && locs.has(guess) ? guess : undefined);
};
const slot = (o: string) => objs.get(o)?.wearpos?.[0];
/** The worn slot of an obj, by the config's name for it. */
const SLOTS: Record<string, number> = {
    hat: 0,
    back: 1,
    front: 2,
    righthand: 3,
    torso: 4,
    lefthand: 5,
    legs: 7,
    hands: 9,
    feet: 10,
    ring: 12,
    quiver: 13,
};
const slotOf = (o: string) => SLOTS[slot(o) ?? ''];
/** An item as a save has it. */
const saved = (o: string, n: number): [number, number] => [configId('obj', o)!, n];
const costOf = (o: string) => Math.max(1, Number(objs.get(o)?.cost?.[0] ?? 1));
/** Ways already planned, by from, to and reach: a plan's cases walk the same ones over and over. */
const planned = new Map<string, { ticks: number; at: At } | null>();

export class Game {
    at: At;
    stage: number;
    held: Map<string, number>;
    worn: string[];
    bank: Map<string, number>;
    hp: number;
    live: Live[] = [];
    /** Npcs of the map killed a moment ago, until they are back. */
    private dead: Live[] = [];
    ground: { obj: string; at: At }[] = [];
    /** Where the bot lit a fire. */
    private fire: At | null = null;
    private readonly praying = new Set<number | undefined>();
    clock = 0;
    lastHit = -1;
    deaths = 0;
    said: string[];
    readonly levels: Record<string, number>;
    readonly current: Record<string, number>;
    private readonly quests: Record<string, QuestProgress>;
    /** The quest's other vars, as its steps have set them. */
    readonly vars = new Map<string, number>();
    /** What the model took for granted: conditions it cannot read, acts no fact knows. */
    readonly assumed = new Set<string>();
    /** What the published state shows besides the world: an open bank or journal, a dialog left open. */
    shows: 'bank' | 'journal' | 'dialog' | null = null;
    private readonly fresh: boolean;
    /** What was done to open the dialog that waits for an answer. */
    private waiting: Did | null = null;
    /** The open dialog is a question. */
    private asked = false;
    private retaliates = true;
    /** Experience of runs that came to no level: it only shows that some was gained. */
    private xp = 0;
    private readonly gained: Record<string, number>;
    /** The shop that stands open, by its keeper's config and the option taken. */
    private counter: { keeper: string; option: string; wants: string[] } | null = null;
    private shopSaid: { tick: number; text: string }[] = [];
    /** The run has more of the same to do: run it again a tick later. */
    unfinished = false;
    /** Cupboards, chests and drawers opened, by their closed form. */
    private readonly opened = new Set<string>();
    /** How often the npcs in view have walked since the bot came, and the ticks of the wait under way. */
    private strolls = 0;
    private waited = 0;
    /** The act under way has done all it does: it has put the bot elsewhere, or opened something. */
    private went = false;
    /** The act under way is one no fact knows: a recorded run may. */
    private unknown = false;

    constructor(
        readonly facts: QuestFacts,
        shape: Shape,
        readonly rng: () => number,
        private readonly learned: Learned = () => null,
        /** What other players leave on the shelves; without it a shop has all it is asked for, at an item's base value. */
        readonly shelves: Shelves | null = null,
    ) {
        this.gained = { ...shape.xp };
        this.said = [...(shape.said ?? [])];
        this.at = { ...shape.at };
        this.stage = shape.stage ?? 0;
        this.fresh = this.stage === 0;
        this.levels = Object.fromEntries(
            // the client's name for it, where the lint's state has the SDK's
            baseState(1).skills.map(({ name }) => {
                const skill = name === 'Runecrafting' ? 'Runecraft' : name;
                return [skill, shape.levels?.[skill] ?? DEFAULT_LEVEL];
            }),
        );
        this.current = { ...shape.current };
        this.quests = shape.quests ?? {};
        this.held = new Map(Object.entries(shape.held ?? {}));
        this.worn = [...(shape.worn ?? [])];
        this.bank = new Map(Object.entries(shape.bank ?? {}));
        this.hp = shape.hp ?? this.maxHp;
    }
    get maxHp(): number {
        return this.levels.Hitpoints!;
    }

    private get combatLevel(): number {
        const { Attack, Strength, Defence, Hitpoints, Prayer } = this.levels;
        return Math.floor((Defence! + Hitpoints! + Prayer! / 2) / 4 + (Attack! + Strength!) * 0.325);
    }

    /** The account as it stands, for a game with another quest's facts to go on from. */
    shape(name: string): Shape {
        const own = this.stage >= this.facts.complete ? 'done' : this.stage > 0 ? 'started' : undefined;
        return {
            name,
            at: { ...this.at },
            levels: { ...this.levels },
            xp: Object.fromEntries(Object.keys(this.levels).map(s => [s, this.xpOf(s)])),
            current: { ...this.current },
            hp: this.hp,
            held: Object.fromEntries(this.held),
            worn: [...this.worn],
            bank: Object.fromEntries(this.bank),
            quests: { ...this.quests, ...(own && { [this.facts.id]: own }) },
        };
    }

    // ---- the pack ----
    free(): number {
        return 28 - [...this.held].reduce((n, [o, k]) => n + (objInfo(o)?.stackable ? 1 : k), 0);
    }
    /** Puts items in the pack; what has no room falls to the ground, as `inv_add` has it. */
    private give(o: string, n = 1): void {
        const stacks = objInfo(o)?.stackable;
        const fit =
            stacks && this.held.has(o) ? n : Math.min(n, stacks && this.free() > 0 ? n : Math.max(0, this.free()));
        if (fit > 0) this.held.set(o, (this.held.get(o) ?? 0) + fit);
        for (let i = fit; i < n; i += stacks ? n : 1) this.ground.push({ obj: o, at: { ...this.at } });
    }
    private take(o: string, n = 1): void {
        const left = (this.held.get(o) ?? 0) - n;
        if (left > 0) this.held.set(o, left);
        else this.held.delete(o);
    }
    private heldLike(is: (obj: string) => boolean): string | undefined {
        return [...this.held.keys()].find(is);
    }
    /** Eats, drinks a dose of or buries an item. */
    private consume(o: string): void {
        this.take(o);
        const dose = /^(.*)\((\d)\)$/.exec(objName(o));
        const left = dose && objNamed(`${dose[1]}(${Number(dose[2]) - 1})`);
        if (left) this.give(left);
        if (isFood(o)) this.hp = Math.min(this.hp + 14, this.maxHp);
    }
    eat(): boolean {
        const food = [...this.held.keys()].find(o => isFood(o));
        if (!food) return false;
        this.consume(food);
        return true;
    }

    /** What of the account decides which ways are open to it (planWay's `account`), as text; food opens none. */
    private means(): string {
        const held = [...this.held].filter(([o]) => !isFood(o)).sort();
        // A way over a trap asks for the hit points it may take: at most a few.
        return JSON.stringify([held, [...this.worn].sort(), this.levels, this.stage, Math.min(this.hp, 20)]);
    }

    // ---- what is around ----
    /** Npcs in view: those a script raised or that are on the bot, and the map's spawns. */
    around(): Live[] {
        this.live = this.live.filter(n => n.until > this.clock);
        this.dead = this.dead.filter(d => d.until > this.clock);
        const down = [...this.dead];
        const spawns = WORLD.npcSpawns
            .filter(s => s.centre.level === this.at.level && near(s.centre, this.at) <= VIEW)
            .filter(s => {
                const i = down.findIndex(d => d.npc === s.config && d.at === s.centre);
                if (i >= 0) down.splice(i, 1);
                return i < 0;
            })
            .map(s => ({ npc: s.config, at: s.centre as At, until: Infinity, fights: false }));
        const raised = this.live.filter(l => l.fights || (l.at.level === this.at.level && near(l.at, this.at) <= VIEW));
        return [...raised, ...spawns];
    }
    /** The tile an npc is on now: beside the bot it fights, else as far from its spawn as it has walked. */
    private stands(n: Live): { x: number; z: number } {
        if (n.fights) return { x: this.at.x + 1, z: this.at.z };
        return { x: n.at.x + stroll(n.npc, this.strolls), z: n.at.z + stroll(n.npc, -this.strolls) };
    }
    foes(): Live[] {
        return this.live.filter(n => n.fights && n.until > this.clock);
    }

    /** The floor of a spot that names none: the bot's own when it is there, else the ground. */
    private floorOf(a: { x: number; z: number; level?: number; radius?: number }): number {
        return a.level ?? (near(this.at, a) <= (a.radius ?? 0) + VIEW ? this.at.level : 0);
    }

    /** Walks as the live walker plans it; the reason when there is no way. */
    walk(
        to: { x: number; z: number; level?: number },
        within: number,
        via: readonly { x: number; z: number }[] = [],
        // what the plan says the account meets beside its state, as the live walk is told
        met: readonly string[] = [],
    ) {
        for (const p of [...via, to]) {
            const dest: At = { x: p.x, z: p.z, level: p === to ? (to.level ?? 0) : 0 };
            if (near(this.at, dest) <= (p === to ? within : 2) && this.at.level === dest.level) continue;
            const key = JSON.stringify([this.at, dest, within, met, this.means()]);
            let way = planned.get(key);
            if (way === undefined) {
                // Any tile within reach will do: the spot itself may be the loc's own, blocked tile.
                const own = this.account();
                const account = { ...own, met: new Set([...(own.met ?? []), ...met]) };
                way = null;
                for (const r of [1, 3, 8].filter((_, i, rs) => i === 0 || rs[i - 1]! < within)) {
                    const targets: At[] = [];
                    for (let dx = -r; dx <= r; dx++)
                        for (let dz = -r; dz <= r; dz++) targets.push({ ...dest, x: dest.x + dx, z: dest.z + dz });
                    const found = planWay(this.at, targets, { account, connectors: CONNECTORS, maxHops: MAX_HOPS });
                    if (!found) continue;
                    way = { ticks: found.runTicks, at: targets[found.target]! };
                    break;
                }
                planned.set(key, way);
            }
            if (way === null) return `no way from (${this.at.x},${this.at.z}) to (${dest.x},${dest.z})`;
            this.clock += way.ticks;
            const from = this.at;
            if (near(from, dest) > VIEW) this.strolls = 0;
            // What was on the bot is outrun.
            if (near(from, dest) > 10) this.live = this.live.filter(l => !l.fights);
            this.at = { ...way.at };
            this.wentThrough(from);
            this.hunt(from, this.at);
        }
        return null;
    }
    /** A door the walker opens on its way makes the quest's step, too: one that puts the player where the walk ended. */
    private wentThrough(from: At): void {
        const s = Object.values(this.facts.steps).find(
            ({ from: at, act, say, does, needs }) =>
                act.k === 'loc' &&
                act.opName === 'Open' &&
                !say.length &&
                at.includes(this.stage) &&
                does.lands?.level === this.at.level &&
                near(does.lands, this.at) <= 3 &&
                near(does.lands, from) > 3 &&
                this.meets(needs),
        );
        if (!s) return;
        this.effects(s);
        this.stage = s.to;
    }
    /** Npcs that hunt 3 tiles or further get on a bot that passes them, half of the time. */
    private hunt(a: At, b: At): void {
        for (const s of WORLD.npcSpawns) {
            const range = Number(npcs.get(s.config)?.huntrange?.[0] ?? 0);
            // A player over twice its level is left alone.
            if (
                range < 3 ||
                this.combatLevel > 2 * npcLevel(s.config) ||
                s.centre.level !== a.level ||
                near(s.centre, b) > 60
            )
                continue;
            const [dx, dz] = [b.x - a.x, b.z - a.z];
            const along = ((s.centre.x - a.x) * dx + (s.centre.z - a.z) * dz) / (dx * dx + dz * dz || 1);
            const t = Math.max(0, Math.min(1, along));
            if (near({ x: a.x + t * dx, z: a.z + t * dz }, s.centre) <= range + 1 && this.rng() < 0.5)
                this.live.push({ npc: s.config, at: b, until: this.clock + 200, fights: true });
        }
    }

    /** A tick of whatever is on the bot: it hits, and the bot hits back by itself. */
    tick(): void {
        this.clock++;
        if (this.clock % 100 === 0) this.hp = Math.min(this.hp + 1, this.maxHp);
        for (const f of this.foes()) {
            if (this.rng() < 0.25) {
                this.lastHit = this.clock;
                this.hp -= Math.floor(this.rng() * (npcLevel(f.npc) / 10 + 1));
            }
            if (this.rng() < 4 / (40 + npcLevel(f.npc))) this.kill(f);
        }
        if (this.hp <= 0) this.die();
    }
    private die(): void {
        this.deaths++;
        this.live = [];
        // What the server's death leaves (tools/lib/death.ts). What falls is left out: it is gone in 200 ticks.
        const { kept } = deathOf(
            [...this.held].map(([o, n]) => saved(o, n)),
            this.worn.map(o => saved(o, 1)),
        );
        this.held = new Map();
        this.worn = [];
        for (const k of kept) this.give(configName('obj', k.id)!);
        this.at = { ...DIED_TO };
        this.hp = this.maxHp;
        for (const skill of Object.keys(this.current)) delete this.current[skill];
        this.praying.clear();
    }
    /** A death asked for (`--die`), which is not one the plan walked into. */
    killed(): void {
        this.die();
        this.deaths--;
    }
    /** The plan and its client start again: what was on the client's screen or waiting for its answer is gone. */
    restarted(): void {
        this.said = [];
        this.shows = null;
        this.waiting = null;
        this.asked = false;
        this.praying.clear();
        this.waited = 0;
        this.unfinished = false;
    }
    private kill(f: Live): void {
        this.live = this.live.filter(l => l !== f);
        this.dead.push({ ...f, until: this.clock + RESPAWN });
        const did: Did = { k: 'kill', npc: f.npc };
        if (this.made(did, []) || this.source(did, []) !== false) return;
        if (!this.asks(did)) {
            // What such a fight ends in, only a recorded one knows (the Titan's: it throws the bot out).
            this.unknown = this.ways().some(w => w.act.k === 'kill' && w.act.npc === f.npc);
            return;
        }
        // The fight ends in a question of somebody's, for a later run to answer (`continue`).
        this.waiting = did;
        this.asked = true;
        this.shows = 'dialog';
        const [ends] = Object.values(this.facts.steps).filter(e => e.from.includes(this.stage) && fits(e.act, did));
        for (const s of ends?.does.spawns ?? []) this.raise(s.npc, s, false);
    }

    // ---- the quest ----
    private account(): Account {
        const a = accountOf(this.state(0));
        return { ...a, met: new Set([...(a.met ?? []), `quest:${this.facts.id}>=${this.stage}`]) };
    }
    /** What an intent is resolved against (lib/intents.ts). */
    private stock(): Stock {
        return {
            ...ableOf(this.state(0)),
            held: name => countIn(this.held, name) + (this.worn.some(o => same(objName(o), name)) ? 1 : 0),
            bank: name => countIn(this.bank, name),
        };
    }
    private holds(text: string, stage = this.stage): boolean | null {
        return holds(text, {
            varp: name => (name === this.facts.varp ? stage : (this.vars.get(name) ?? (this.fresh ? 0 : null))),
            held: obj => this.held.get(obj) ?? 0,
            free: () => this.free(),
            npc: (name, r = VIEW) => this.around().some(n => n.npc === name && near(this.stands(n), this.at) <= r),
        });
    }
    private meets(n: Step['needs']): boolean {
        const account = this.account();
        const ok = (t: string) => {
            const rule = /^loadout:(\w+)$/.exec(t)?.[1];
            if (!rule) return meetsToken(account, t);
            return (
                ![...this.held.keys()].some(o => forbidden(rule, o, 'held')) &&
                !this.worn.some(o => forbidden(rule, o, 'worn'))
            );
        };
        return (
            Object.entries(n.held ?? {}).every(([o, k]) => (this.held.get(o) ?? 0) >= k) &&
            (n.worn ?? []).every(o => this.worn.includes(o)) &&
            !(n.lacks?.held ?? []).some(o => this.held.has(o)) &&
            !(n.lacks?.worn ?? []).some(o => this.worn.includes(o)) &&
            this.free() >= (n.free ?? 0) &&
            (n.reqs ?? []).every(ok) &&
            (n.anyOf ?? []).every(any => any.some(ok)) &&
            (n.other ?? []).every(c => {
                const held = this.holds(c);
                if (held === null) this.assumed.add(`holds: ${c}`);
                return held !== false;
            })
        );
    }
    /** Where the task's answers stand once they have given, in order, those the script asks for; null when they do not. */
    private answers(way: Pick<Way, 'say' | 'or'>, say: readonly RegExp[]): number | null {
        let next = 0;
        for (const [i, asked] of way.say.entries()) {
            const right = [asked, ...(way.or?.[i] ?? [])];
            const at = say.findIndex((r, j) => j >= next && right.some(o => r.test(o)));
            if (at < 0) return null;
            next = at + 1;
        }
        return next;
    }
    /** The way is open but for the answers. */
    private opensBut(way: Way, d: Did): boolean {
        return way.from.includes(this.stage) && fits(way.act, d) && this.meets(way.needs);
    }
    private open(way: Way, d: Did, say: readonly RegExp[]): boolean {
        return this.opensBut(way, d) && this.answers(way, say) !== null;
    }
    /**
     * Makes the step the act fits at this stage, if what it needs holds; whether one was made. Of several, the one with
     * the most to answer; answers left over go on in the same conversation, which may make the next step, too.
     */
    private made(d: Did, say: readonly RegExp[]): boolean {
        const [s] = Object.values(this.facts.steps)
            .filter(e => this.open(e, d, say))
            .sort((a, b) => b.say.length - a.say.length);
        if (!s) return false;
        const left = say.slice(this.answers(s, say)!);
        this.effects(s);
        this.stage = s.to;
        if (d.k === 'npc' && left.length) this.made(d, left);
        return true;
    }
    private effects(s: Pick<Step, 'does' | 'act' | 'src'> & Partial<Pick<Step, 'to' | 'trigger'>>): void {
        const { does, act } = s;
        const src = this.srcOf(s);
        for (const [o, n] of Object.entries(does.takes ?? {})) this.take(o, n);
        for (const [o, n] of Object.entries(does.gives ?? {})) this.give(o, n);
        for (const d of does.drops ?? []) this.ground.push({ obj: d.obj, at: d.at ?? this.at });
        for (const up of does.spawns ?? []) this.raise(up.npc, up, false);
        for (const [v, to] of Object.entries(does.sets ?? {})) this.set(v, to);
        if (does.lands) this.at = { ...does.lands };
        this.went ||= does.lands !== undefined;
        // The stage is written by now: the branches after it are asked of the new one.
        this.said.push(...heardAt(src, t => this.holds(t, s.to) === false));
        if (act.k === 'npc' && npcLeaves(src)) this.live = this.live.filter(l => l.npc !== act.npc);
    }
    /** The script line that makes a step. */
    private srcOf({ src, trigger, to }: Pick<Step, 'src'> & Partial<Pick<Step, 'to' | 'trigger'>>): string {
        const stage = Object.entries(this.facts.stages).find(([, n]) => n === to)?.[0];
        return madeAt(src, trigger, stage);
    }
    private set(name: string, to: string): void {
        const n = value(to, {
            varp: v => this.vars.get(v) ?? 0,
            held: o => this.held.get(o) ?? 0,
            free: () => this.free(),
            npc: () => false,
        });
        if (n !== null) this.vars.set(name.replace('%', ''), n);
    }
    private raise(npc: string, r: Pick<Raise, 'at' | 'ticks'>, fights: boolean): void {
        if (this.live.some(l => l.npc === npc)) return;
        this.live.push({ npc, at: { ...(r.at ?? this.at) }, until: this.clock + (r.ticks ?? 100), fights });
    }
    private raised(d: Did, say: readonly RegExp[]): boolean {
        for (const { act, npc } of Object.values(this.facts.steps)) {
            if (act.k !== 'npc' && act.k !== 'kill') continue;
            const r = npc?.raisedBy?.find(w => this.open(w, d, say));
            if (!r) continue;
            this.raise(act.npc, r, act.k === 'kill');
            return true;
        }
        return false;
    }
    /** An act that gives one of the quest's items: null, or a reason once he has given it and an answer is left over. */
    private source(d: Did, say: readonly RegExp[]): string | null | false {
        for (const [obj, ways] of Object.entries(this.facts.items)) {
            const w = ways.find(s => this.open(s, d, say));
            if (!w) continue;
            for (const [o, n] of Object.entries(w.takes ?? {})) this.take(o, n);
            if (w.ground) this.ground.push({ obj, at: w.ground.at ?? this.at });
            else this.give(obj, w.n ?? 1);
            this.said.push(...heardAt(w.src));
            return this.answers(w, say)! < say.length ? 'an answer was never asked for' : null;
        }
        return false;
    }
    /** A move of the world index. The npc at the ladder asks what the ladder does, so the answers find it, too. */
    private moved(d: Did, say: readonly RegExp[]): string | boolean {
        const at = d.k === 'npc' || d.k === 'loc' ? d.at : d.k === 'use' && 'loc' in d.on ? d.on.at : null;
        if (!at) return false;
        const answered = (m: { say?: readonly string[] }) => this.answers({ say: [...(m.say ?? [])] }, say) !== null;
        const found = allMoves().filter(({ act, at: from, say: asks }) => {
            if (from.level !== at.level || near(from, at) > 8) return false;
            if (d.k === 'npc')
                return 'npc' in act ? act.npc === d.npc && act.op === d.op : !!asks?.length && answered({ say: asks });
            if (near(from, at) > 0 || 'npc' in act) return false;
            if (d.k === 'loc') return act.loc === d.loc && 'op' in act && act.op === d.op;
            return (
                d.k === 'use' &&
                'loc' in d.on &&
                act.loc === d.on.loc &&
                'item' in act &&
                (!act.item || act.item === d.item)
            );
        });
        if (!found.length) return false;
        const asked = found.filter(answered);
        if (!asked.length) return 'the dialog was not answered';
        // A stile is there both ways: the one that leads to the other side.
        const [open] = asked
            .filter(m => m.requires.some(reqs => this.meets({ reqs: [...reqs] })))
            .sort((a, b) => near(b.lands, this.at) - near(a.lands, this.at));
        if (!open) return `refused: needs ${asked[0]!.requires.map(r => r.join(' + ')).join(' or ')}`;
        this.at = { ...open.lands };
        this.went = true;
        this.live = [];
        return true;
    }

    /** What an act on a target the bot stands at does. Returns why it failed, or null. */
    /** The act would do something, once what it asks is answered. */
    private asks(d: Did): boolean {
        return this.ways().some(
            w => w.say.length > 0 && w.from.includes(this.stage) && fits(w.act, d) && this.meets(w.needs),
        );
    }
    private act(d: Did, say: readonly RegExp[]): string | null {
        if (this.made(d, say)) return null;
        const flag = Object.values(this.facts.flags).find(f => this.open(f, d, say));
        if (flag) return (this.effects(flag), null);
        const given = this.source(d, say);
        if (given !== false) return given;
        if (this.raised(d, say)) return null;
        const moved = this.moved(d, say);
        if (moved !== false) return moved === true ? null : moved;
        // Nobody has answered yet: the dialog stays open, for a later run to answer (`continue`).
        if (d.k === 'loc' && !say.length && this.asks(d)) {
            this.waiting = d;
            this.asked = true;
            this.shows = 'dialog';
            return null;
        }
        const known = this.ways().some(w => about(w.act, d));
        // Asked again, he says what he said when the quest came to this stage (a clue, an errand).
        // Answers the facts do not list, in the act's own script: another way to the same place.
        const other = Object.values(this.facts.steps).find(
            e => e.say.length > 0 && this.opensBut(e, d) && asksFor([e.trigger.split('] ')[1] ?? e.src], say),
        );
        if (say.length && other) {
            this.assumed.add(`these answers lead on, too: ${say.map(r => r.source).join(', ')}`);
            this.effects(other);
            this.stage = other.to;
            return null;
        }
        const srcs = known ? this.ways().map(w => w.src) : [];
        if (d.k === 'npc' && say.length && asksFor([...srcs, ...scriptOf(d.npc)], say)) {
            const [told] = Object.values(this.facts.steps)
                .filter(e => e.to <= this.stage && e.act.k === 'npc' && isOf(npcs, e.act.npc, d.npc))
                .sort((a, b) => b.to - a.to);
            this.assumed.add(`says it again: ${d.npc}`);
            this.said.push(...(told ? heardAt(this.srcOf(told)) : scriptOf(d.npc).flatMap(src => heardAt(src))));
            // What he hands over for it, only a recorded run knows.
            this.unknown = !told;
            return null;
        }
        // A shopkeeper asks what to buy when the quest has no part for him: a menu, and no answer fits it.
        this.unknown = !known;
        if (d.k === 'npc' && optionsOf(npcs.get(d.npc), 'op').some(o => o.text === 'Trade'))
            return 'no answer for his shop menu';
        // The quest's own book opens again whatever the stage.
        if (d.k === 'item' && this.ways().some(w => fits(w.act, d))) return null;
        if (d.k !== 'npc' && d.k !== 'loc') return 'nothing interesting happens';
        // A conversation or a door the quest has no part in ends as any does, unless answers were left over.
        if (known) return say.length || d.k === 'loc' ? 'nothing interesting happens' : null;
        this.assumed.add(`does nothing to the quest: ${JSON.stringify(d.k === 'npc' ? d.npc : d.loc)}`);
        return null;
    }

    // ---- the tasks ----
    /**
     * Does what a run of the catalog task would. `null` is done, a string why it failed. What neither the model nor a
     * fact knows is done as a recorded run of the same task did it.
     */
    run(task: string, p: Params, phase?: string): string | null {
        this.unfinished = false;
        // Training is what the recordings show; a quest's fight is the model's.
        this.unknown = task === 'combat' && this.facts === NO_QUEST;
        let why: string | null = null;
        let lacks: unknown = null;
        this.went = false;
        const before = new Map(this.held);
        try {
            if (!this.unknown || !this.learned(task, p, this, phase)) why = this.play(task, p);
        } catch (e) {
            if (!(e instanceof NotModelled)) throw e;
            lacks = e;
        }
        const effect =
            lacks ||
            this.unknown ||
            (!this.went &&
                this.shows !== 'dialog' &&
                ((task === 'interact' && p.target === 'loc') || (task === 'talk' && (p.use?.onLoc || p.onLoc))))
                ? this.learned(task, p, this, phase)
                : null;
        if (!lacks && !this.unknown) {
            // A loc no fact lets the bot past, or one whose step says nothing of where it leads: the way as recorded.
            if ([...before].join() !== [...this.held].join()) {
                // What a door's step does is the facts' to say, and that the bot walks through it is the recorded run's.
                const past = !this.went && task === 'interact' && p.target === 'loc' && why === null;
                const now = this.held;
                this.held = before;
                const done = past ? this.learned(task, p, this, phase) : null;
                this.held = now;
                if (done && near(done.at, this.at) <= VIEW) this.at = { ...done.at };
                return why;
            }
            if (!effect || !this.foreign(effect)) return why;
        }
        if (!effect) {
            if (lacks) throw lacks;
            return why;
        }
        this.assumed.add(`as recorded: ${task} ${p.name ?? p.npc ?? p.item ?? ''}`.trim());
        for (const [o, n] of Object.entries(effect.loses)) this.take(o, n);
        for (const [o, n] of Object.entries(effect.gains)) this.give(o, n);
        this.worn = [...this.worn.filter(o => !effect.off.includes(o)), ...effect.on];
        if (this.shelves && effect.xp) for (const [skill, n] of Object.entries(effect.xp)) this.train(skill, n);
        else
            for (const [skill, n] of Object.entries(effect.levels))
                this.levels[skill] = Math.min(99, (this.levels[skill] ?? 1) + n);
        if (this.shelves) this.clock += effect.ticks ?? 0;
        if (effect.trains) this.xp++;
        if (task !== 'items') this.at = { ...effect.at };
        this.said.push(...effect.said);
        this.asked = effect.asks;
        this.shows = effect.talks ? 'dialog' : null;
        return effect.fails;
    }
    /** The experience in a skill: the level's least where the start says no more. */
    private xpOf(skill: string): number {
        return Math.max(xpForLevel(this.levels[skill] ?? 1), this.gained[skill] ?? 0);
    }
    private train(skill: string, xp: number): void {
        this.gained[skill] = this.xpOf(skill) + xp;
        const [was, is] = [this.levels[skill] ?? 1, levelForXp(this.gained[skill])];
        if (is <= was) return;
        this.levels[skill] = is;
        // a level gained raises the current one with it
        if (skill === 'Hitpoints') this.hp += is - was;
        else if (this.current[skill] !== undefined) this.current[skill] += is - was;
    }
    /** A recorded run changed nothing the quest's facts speak of: only where the bot is, or items of no quest. */
    private foreign({ gains, loses, on, off }: Effect): boolean {
        const own = new Set(Object.keys(this.facts.items));
        for (const { does, needs } of Object.values(this.facts.steps))
            for (const bag of [does.gives, does.takes, needs.held]) for (const o of Object.keys(bag ?? {})) own.add(o);
        return ![...Object.keys(gains), ...Object.keys(loses), ...on, ...off].some(o => own.has(o));
    }
    private play(task: string, p: Params): string | null {
        const s = p.at as { x: number; z: number; level?: number; tolerance?: number } | undefined;
        const say = ((p.choices as string[] | undefined) ?? []).map(re);
        if (task === 'talk' && p.continue) {
            this.shows = null;
            const asked = this.waiting;
            this.waiting = null;
            this.asked = false;
            if (asked && this.made(asked, say)) return null;
            // No fact says what the rest of any other conversation does.
            this.unknown = true;
            return null;
        }
        if (s && ['talk', 'interact', 'shop'].includes(task)) {
            const r = s.tolerance ?? 3;
            const why = this.walk({ ...s, level: s.level ?? (near(this.at, s) <= r ? this.at.level : 0) }, r);
            if (why) return why;
        }
        switch (task) {
            case 'travel': {
                const why = this.walk(p.to, p.tolerance ?? 3, p.waypoints ?? [], p.met);
                if (!why && p.flee) this.live = this.live.filter(l => !l.fights);
                return why;
            }
            case 'talk':
                return this.talk(p, say);
            case 'interact':
                return this.interact(p, say);
            case 'items':
                return this.items(p);
            case 'combat':
                return this.combat(p);
            case 'bank':
                return this.visitBank(p);
            case 'pickup':
                return this.pickup(p);
            case 'pick':
                return this.pick(p);
            case 'shop':
                return this.shop(p);
            case 'teleport': {
                const spell = TELEPORTS[p.spell as TeleportName];
                const runes = spell.runes.map(r => [r.name.toLowerCase().replace(' ', ''), r.count] as const);
                if (runes.some(([o, n]) => (this.held.get(o) ?? 0) < n)) return 'not enough runes';
                for (const [o, n] of runes) this.take(o, n);
                this.at = { ...spell.dest };
                this.live = [];
                return null;
            }
            case 'prayer':
                for (const n of p.on ?? []) this.praying.add(prayerIndex(n));
                for (const n of p.off ?? []) this.praying.delete(prayerIndex(n));
                return null;
            case 'eat':
                while (this.hp < this.maxHp * p.to && this.eat());
                return null;
            case 'goutweed':
                return this.interact({ target: 'loc', name: '^Goutweed Crate$', option: '^Search$' }, []);
            case 'firemaking': {
                const why =
                    p.area && this.walk({ x: p.area.x, z: p.area.z, level: this.floorOf(p.area) }, p.area.radius);
                const logs = this.heldLike(pat(p.logs));
                if (why || !logs) return why || `no ${p.logs} held`;
                this.take(logs);
                this.fire = { ...this.at };
                return null;
            }
            case 'journal':
                this.shows = 'journal';
                return null;
            case 'wait':
                // Whoever stood there walks on now and then.
                this.waited++;
                if (this.waited % STROLL === 0) this.strolls++;
                this.unfinished = this.waited < p.ticks;
                if (!this.unfinished) this.waited = 0;
                return null;
            default:
                throw new NotModelled(`the rehearsal has no "${task}" task`);
        }
    }
    /** The npcs in view a pattern names, nearest first, each config once. */
    private npcsLike(name: unknown): Live[] {
        const seen = new Set<string>();
        return this.around()
            .filter(n => re(name).test(npcName(n.npc)))
            .sort((a, b) => near(a.at, this.at) - near(b.at, this.at))
            .filter(n => !seen.has(n.npc) && seen.add(n.npc));
    }
    private talk(p: Params, say: readonly RegExp[]): string | null {
        for (const i of p.use?.items ?? []) {
            const why = this.interact(
                { target: 'loc', name: p.use.onLoc, tile: p.use.tile, use: { item: i } },
                p.npc ? [] : say,
            );
            if (why) return why;
        }
        if (!p.npc) return null;
        this.clock += 10;
        return this.withNpc(p.npc, say, n => ({ k: 'npc', npc: n.npc, op: opOf(n, p.option), at: n.at }));
    }
    /** Acts on the nearest npc of the name that has a part in it, as a plan that picks the wrong one of two is caught by live runs, not here. */
    private withNpc(name: unknown, say: readonly RegExp[], did: (n: Live) => Did): string | null {
        let why: string | null = `no ${name} in view`;
        let there = this.npcsLike(name);
        // Brought by a door the walker opens on its way to him.
        if (!there.length && this.raisedByDoor(name)) there = this.npcsLike(name);
        if (!there.length) {
            // One the facts have acts of and nobody's script or spawn brings: it is there when the plan looks for it.
            const lost = Object.values(this.facts.steps).find(
                s => s.act.k === 'npc' && re(name).test(npcName(s.act.npc)) && !s.npc?.placed && !s.npc?.raisedBy,
            )?.act;
            if (lost?.k === 'npc') {
                this.assumed.add(`stands there, though nothing the facts know brings it: ${lost.npc}`);
                there.push({ npc: lost.npc, at: this.at, until: Infinity, fights: false });
            } else this.unknown = true;
        }
        for (const n of there) {
            const before = [this.stage, this.assumed.size];
            why = this.act(did(n), say);
            if (why === null && (this.stage !== before[0] || this.assumed.size === before[1])) return null;
        }
        return why;
    }
    /** Raises the npc a closed door in view brings when it is opened, if the quest has one of this name. */
    private raisedByDoor(name: unknown): boolean {
        for (const { act, npc } of Object.values(this.facts.steps)) {
            if (act.k !== 'npc' || !re(name).test(npcName(act.npc))) continue;
            const r = npc?.raisedBy?.find(
                ({ act: a, from, needs }) =>
                    a.k === 'loc' &&
                    a.opName === 'Open' &&
                    from.includes(this.stage) &&
                    this.meets(needs) &&
                    placed('locs', this.at, VIEW).some(l => l.name === a.loc),
            );
            if (!r) continue;
            this.raise(act.npc, { ...r, at: this.at }, false);
            return true;
        }
        return false;
    }
    private interact(p: Params, say: readonly RegExp[]): string | null {
        const item = p.use && this.heldLike(pat(p.use.item));
        if (p.use && !item) return `no ${JSON.stringify(p.use.item)} held`;
        if (p.target === 'item') {
            const o = this.heldLike(pat(p.name));
            if (!o) return `no ${p.name} held`;
            if (/^(wear|wield|equip)/i.test(String(p.option).replace(/^\W+/, ''))) {
                this.take(o);
                this.wear(o);
                return null;
            }
            if (/eat|drink|bury/i.test(String(p.option))) {
                this.consume(o);
                return null;
            }
            const op = optionsOf(objs.get(o), 'iop').find(x => re(p.option).test(x.text))?.opIndex;
            return op === undefined ? `no "${p.option}" on ${objName(o)}` : this.act({ k: 'item', obj: o, op }, say);
        }
        if (p.target === 'npc')
            return this.withNpc(p.name, say, n =>
                item
                    ? { k: 'use', item, on: { npc: n.npc } }
                    : { k: 'npc', npc: n.npc, op: opOf(n, p.option), at: n.at },
            );
        const option = (loc: string) => optionsOf(locs.get(loc)).find(o => p.option && re(p.option).test(o.text));
        const wanted = (loc: string) => re(p.name).test(locName(loc)) && (!!item || !!option(loc));
        // A cupboard or chest: opened, it is another loc, which the search is of.
        const shut = placed('locs', this.at, VIEW).find(
            l =>
                otherOf(l.name) &&
                !this.ways().some(w => w.act.k === 'loc' && w.act.loc === l.name) &&
                re(p.name).test(locName(l.name)) &&
                (!p.tile || near(l.at, p.tile) === 0),
        );
        if (shut && !item && !this.opened.has(shut.name) && option(shut.name)) {
            // Nothing for a recorded run to say.
            this.went = true;
            this.opened.add(shut.name);
            return null;
        }
        if (shut && this.opened.has(shut.name)) {
            const open = otherOf(shut.name)!;
            const op = option(open);
            // The world index has a way down by the closed one.
            const down = allMoves().find(m => 'loc' in m.act && m.act.loc === shut.name && beside(m.at, shut.at));
            if (op && down && /climb/i.test(op.text)) {
                this.at = { ...down.lands };
                this.went = true;
                return null;
            }
            if (!item) {
                if (op) return this.act({ k: 'loc', loc: open, op: op.opIndex, at: shut.at }, say);
                this.went = true;
                return `no ${p.name} to open`;
            }
        }
        const act = (loc: { name: string; at: At }) =>
            this.act(
                item
                    ? { k: 'use', item, on: { loc: loc.name, at: loc.at } }
                    : { k: 'loc', loc: loc.name, op: option(loc.name)!.opIndex, at: loc.at },
                say,
            );
        const altar = !item && /pray/i.test(String(p.option));
        const seen = placed('locs', this.at, VIEW).find(l => wanted(l.name) && (!p.tile || near(l.at, p.tile) === 0));
        const why = seen ? act(seen) : `no ${p.name} with "${p.option ?? 'use'}" near (${this.at.x},${this.at.z})`;
        if (seen && why === null) {
            if (altar) this.current.Prayer = this.levels.Prayer!;
            return null;
        }
        // A loc a script puts there (a chest or coffin once opened) is on no map: the facts name it.
        const name = this.ways()
            .flatMap(({ act: a }) => (a.k === 'loc' ? [a.loc] : a.k === 'use' && 'loc' in a.on ? [a.on.loc] : []))
            .find(l => wanted(l) && l !== seen?.name && !this.mapped(l));
        if (!name) {
            this.unknown ||= !seen;
            return why;
        }
        this.assumed.add(`stands there, though on no map: ${name}`);
        return act({ name, at: p.tile ? { ...p.tile, level: this.at.level } : this.at });
    }
    /** Every way the facts have to a step, a flag or an item. */
    private ways(): Way[] {
        const { steps, flags, items } = this.facts;
        return [...Object.values(steps), ...Object.values(flags), ...Object.values(items).flat()];
    }
    private mapped(loc: string): boolean {
        return WORLD.features.some(f => f.config === loc);
    }
    private items(p: Params): string | null {
        if (p.combine) {
            const [a, b] = [this.heldLike(pat(p.combine.use)), this.heldLike(pat(p.combine.on))];
            if (!a || !b) return 'not held';
            // The scripts have one trigger for a pair, either way round.
            const why = this.act({ k: 'use', item: a, on: { obj: b } }, []);
            const other = why && this.act({ k: 'use', item: b, on: { obj: a } }, []);
            this.unknown = other !== null;
            return other;
        }
        if (p.unequip) {
            const off = this.worn.filter(o =>
                p.unequip.some((sel: string) => {
                    const low = sel.toLowerCase();
                    return (
                        low === 'all' || (isSlotName(low) ? slotOf(o) === WORN_SLOTS[low] : re(sel).test(objName(o)))
                    );
                }),
            );
            if (this.free() < off.length) return 'preflight: the inventory has no room for the worn items';
            this.worn = this.worn.filter(o => !off.includes(o));
            for (const o of off) this.give(o);
            return null;
        }
        for (const named of p.equip ?? []) {
            const i = isIntent(named) ? toWield(named, this.stock()) : named;
            if (i === undefined) return `no ${describe(named)} held that can be worn`;
            if (this.worn.some(pat(i))) continue;
            const o = this.heldLike(pat(i));
            if (!o) return `no ${JSON.stringify(i)} held`;
            this.take(o);
            this.wear(o);
        }
        if (p.at && p.drop) {
            const why = this.walk({ ...p.at, level: p.at.level ?? this.floorOf(p.at) }, p.at.tolerance ?? 1);
            if (why) return why;
        }
        for (const d of p.drop ?? []) {
            const o = this.heldLike(pat(d.item));
            if (!o) return 'nothing to drop';
            // A script may take the drop over (bat bones on the symbol): the item then stays in the pack.
            if (this.made({ k: 'item', obj: o, op: DROP }, ((p.choices as string[] | undefined) ?? []).map(re)))
                continue;
            this.take(o, d.count ?? Infinity);
            this.ground.push({ obj: o, at: { ...this.at } });
        }
        return null;
    }
    /** Wears an obj; what was in its slot goes to the pack. */
    private wear(o: string): void {
        const was = this.worn.find(w => slot(w) !== undefined && slot(w) === slot(o));
        if (was) {
            this.worn = this.worn.filter(w => w !== was);
            this.give(was);
        }
        this.worn.push(o);
    }
    private pickup(p: Params): string | null {
        const { area } = p;
        const why = this.walk({ x: area.x, z: area.z, level: this.floorOf(area) }, area.radius);
        if (why) return why;
        for (const { item, count } of p.items as { item: string; count: number }[]) {
            const is = (o: string) => same(objName(o), item);
            const have = () => [...this.held].reduce((n, [o, k]) => n + (is(o) ? k : 0), 0);
            while (have() < count) {
                const lies = this.ground.find(g => is(g.obj) && near(g.at, area) <= area.radius);
                const spawn = placed('objs', { ...area, level: this.at.level }, area.radius).find(g =>
                    is(g.name),
                )?.name;
                const scripted = this.ways().find(w => w.act.k === 'ground' && is(w.act.obj))?.act;
                const obj = lies?.obj ?? spawn ?? (scripted?.k === 'ground' ? scripted.obj : undefined);
                if (!obj) {
                    this.unknown = true;
                    return `no ${item} in the area`;
                }
                if (this.free() < 1 && !(objInfo(obj)?.stackable && this.held.has(obj))) return 'the inventory is full';
                const before = have();
                // One whose taking the quest's scripts decide on is taken as they have it.
                if (scripted && this.act({ k: 'ground', obj }, []) !== null) return `${item} cannot be taken now`;
                if (lies) this.ground = this.ground.filter(g => g !== lies);
                if (have() === before) this.give(obj);
                this.clock += 3;
            }
        }
        return null;
    }
    private pick(p: Params): string | null {
        const why = p.area && this.walk({ x: p.area.x, z: p.area.z, level: this.floorOf(p.area) }, p.area.radius);
        if (why) return why;
        const obj = objNamed(p.item);
        if (!obj || !placed('locs', this.at, VIEW).some(l => same(locName(l.name), p.loc)))
            return `no ${p.loc} in view`;
        const want = p.count === undefined ? this.free() : p.count - (this.held.get(obj) ?? 0);
        if (want > this.free()) return 'the inventory is full';
        if (want > 0) this.give(obj, want);
        return null;
    }
    /** Walks to the shop, for the real shop task to trade in (`shelves`). */
    toShop(p: { npc: string; at?: { x: number; z: number; level?: number } }): string | null {
        const why = p.at && this.walk({ ...p.at, level: p.at.level ?? this.floorOf(p.at) }, 3);
        return why || (this.npcsLike(`^${p.npc.replace(/[\^$]/g, '')}$`).length ? null : `no ${p.npc} in view`);
    }
    /** The memory of the last shop run that has walked there. */
    walked: unknown = null;
    /** What the visit under way is for: it tells the shop of a keeper whose own script opens it. */
    wants: string[] = [];
    /** One of an item for the runner's kit: bought at once, or as one comes back within `patience`; else what was sold out. */
    buyOne(keeper: string, item: string, price: number, patience: number): ShelfLack | null {
        const [npc] = this.npcsLike(`^${keeper}$`);
        if (!npc) return null;
        const drawn = Math.min(this.bank.get('coins') ?? 0, Math.max(0, price - (this.held.get('coins') ?? 0)));
        if (drawn) this.give('coins', drawn);
        this.bank.set('coins', (this.bank.get('coins') ?? 0) - drawn);
        for (const end = this.clock + patience; this.clock <= end; this.clock++) {
            const lines = this.shelves!.shows(npc.npc, 'Trade', [item], this.clock)?.shopItems;
            if (!lines) return null;
            const at = lines.findIndex(i => same(i.name, item) && i.count > 0);
            if (at < 0) continue;
            this.buyFrom(npc.npc, 'Trade', at, 1);
            return null;
        }
        return this.shelves!.lack(npc.npc, item);
    }
    private buyFrom(keeper: string, option: string, line: number, amount: number): boolean {
        const coins = this.held.get('coins') ?? 0;
        const [now, room] = [this.clock, this.free()];
        const stacks = (o: string) => objInfo(o)?.stackable && (this.held.has(o) || room > 0);
        const obj = configName('obj', this.shelves!.shows(keeper, option, this.wants, now)!.shopItems[line]!.id)!;
        const r = this.shelves!.sell(keeper, option, line, { amount, coins, room: stacks(obj) ? Infinity : room, now });
        if (r.refused) this.shopSaid.push({ tick: this.clock, text: r.refused });
        if (!r.sold) return false;
        this.take('coins', r.paid);
        this.give(r.obj, r.sold);
        return true;
    }
    /** Sells and buys at an item's base value; whether the shop stocks it is not checked. */
    private shop(p: Params): string | null {
        if (!this.npcsLike(`^${p.npc}$`).length) return `no ${p.npc} in view`;
        for (const { item, count } of p.sell ?? []) {
            const o = this.heldLike(x => same(objName(x), item));
            if (!o) return `no ${item} to sell`;
            const n = Math.min(count ?? Infinity, this.held.get(o)!);
            this.take(o, n);
            this.give('coins', Math.floor(n * costOf(o) * 0.4));
        }
        for (const { item, count } of p.buy ?? []) {
            const o = objNamed(item);
            if (!o) return `no ${item} in the game`;
            this.assumed.add(`the shop of ${p.npc} stocks ${item}`);
            if (this.free() < (objInfo(o)?.stackable ? 1 : count)) return 'the inventory is full';
            if ((this.held.get('coins') ?? 0) < count * costOf(o)) return `not enough coins for ${count} ${item}`;
            this.take('coins', count * costOf(o));
            this.give(o, count);
        }
        return null;
    }
    private combat(p: Params): string | null {
        const is = (n: Pick<Live, 'npc'>) => same(npcName(n.npc), p.target);
        if (!p.onlyAttackers && !this.foes().some(is)) {
            const why = this.walk({ x: p.area.x, z: p.area.z, level: this.floorOf(p.area) }, p.area.radius);
            if (why) return why;
        }
        const want = ((p.loot as string[] | undefined) ?? []).flatMap(l =>
            [...objs.keys()].filter(o => same(objName(o), l) && !objs.get(o)!.certlink),
        );
        let looted = false;
        for (let kills = 1; kills <= MAX_KILLS; kills++) {
            // Of several kinds of one name (one of which has the key), whichever is free.
            const foes = this.foes().filter(is);
            // A hunt goes on once one is back.
            if (!p.onlyAttackers && !foes.length && this.dead.some(is) && !this.around().some(is))
                this.clock += RESPAWN;
            const any = foes.length ? foes : this.around().filter(is);
            const foe = any[Math.floor(this.rng() * any.length)];
            if (!foe) {
                if (p.onlyAttackers || kills > 1) return null;
                // On another floor or raised by what no fact knows: a recorded fight tells.
                this.unknown = true;
                return `no free reachable ${p.target}`;
            }
            this.clock += 25;
            // Hit by hit, the bot eating at half of its hit points as the task does.
            for (let hits = Math.floor(this.rng() * 5); hits > 0; hits--) {
                // Armour and Defence turn most of a weak npc's blows.
                if (this.rng() * this.levels.Defence! > npcLevel(foe.npc)) continue;
                this.hp -= Math.floor(this.rng() * (npcLevel(foe.npc) / 10 + 1));
                if (this.hp <= 0) return (this.die(), 'died');
                while (this.hp < this.maxHp / 2 && this.eat());
            }
            if (p.prayers?.length) {
                const points = (this.current.Prayer ?? this.levels.Prayer!) - PRAYER_A_FIGHT;
                this.current.Prayer = Math.max(0, points);
                if (points <= 0) this.praying.clear();
            }
            this.kill(foe);
            const scripted = dropsAtDeath(
                foe.npc,
                this.ways().map(w => w.src),
            );
            for (const obj of scripted) this.ground.push({ obj, at: { ...this.at } });
            const lies = this.ground.find(g => want.includes(g.obj) && near(g.at, this.at) <= VIEW);
            const drops =
                lies !== undefined || (want.length > 0 && !scripted.length && this.rng() < dropChance(foe.npc, want));
            if (lies) this.ground = this.ground.filter(g => g !== lies);
            if (drops && this.free() < 1) this.eat();
            if (drops) this.give(lies?.obj ?? dropOf(foe.npc, want, this.rng())!);
            looted ||= drops;
            // With nothing to end it, a fight goes on until the phase's own end holds.
            this.unfinished = p.kills === undefined && !want.length && !p.onlyAttackers && this.shows !== 'dialog';
            if (p.kills === undefined ? looted || !want.length : kills >= p.kills) return null;
        }
        return `stopped after ${MAX_KILLS} kills`;
    }
    private visitBank(p: Params): string | null {
        // As the task does: a booth or banker in view is used where the bot stands.
        const inView =
            placed('locs', this.at, VIEW).some(l => same(locName(l.name), 'Bank booth')) ||
            this.around().some(n => /banker/i.test(npcName(n.npc)));
        const stand = p.area ?? (inView ? this.at : nearestBank(this.at, this.account())?.stand);
        if (!stand) return 'preflight: no bank is reached from here';
        const why = this.walk({ x: stand.x, z: stand.z, level: stand.level ?? 0 }, p.area?.radius ?? 3);
        if (why) return why;
        this.shows = 'bank';
        const deposit = (o: string, n: number) => {
            this.bank.set(o, (this.bank.get(o) ?? 0) + n);
            this.take(o, n);
        };
        for (const d of p.deposit ?? []) {
            const o = this.heldLike(x => same(objName(x), d.item));
            if (!o || this.held.get(o)! < (d.count ?? 1)) return `preflight: too few ${d.item} to deposit`;
            deposit(o, d.count ?? this.held.get(o)!);
        }
        const keep = (p.depositAllExcept as ItemSpec[] | undefined)?.flatMap(k =>
            isIntent(k) ? (toKeep(k, this.stock()) ?? []) : String(k),
        );
        for (const [o, n] of keep ? [...this.held] : []) {
            if (keep!.some(k => same(k, objName(o)))) continue;
            deposit(o, n);
            // One name a tick, as the task does: the plan's goal, met half way, ends the run there.
            this.unfinished = [...this.held.keys()].some(h => !keep!.some(k => same(k, objName(h))));
            if (this.unfinished) return null;
        }
        const fetch = (is: (name: string, obj: string) => boolean, want: number): number => {
            const o = [...this.bank].filter(([b, n]) => n > 0 && is(objName(b), b)).sort((a, b) => b[1] - a[1])[0]?.[0];
            if (!o) return 0;
            const room = !objInfo(o)?.stackable ? this.free() : this.held.has(o) || this.free() > 0 ? Infinity : 0;
            const n = Math.max(0, Math.min(want, this.bank.get(o)!, room));
            if (n) this.give(o, n);
            this.bank.set(o, this.bank.get(o)! - n);
            return n;
        };
        const count = (is: (name: string) => boolean) =>
            [...this.held].reduce((n, [o, k]) => n + (is(objName(o)) ? k : 0), 0);
        /** The best of a kind, when the bank has a better one than is held: a worse one in the pack is banked for it. */
        const fetchBest = (intent: Intent) => {
            const best = toTake(intent, this.stock());
            if (best === undefined) return;
            const kind = tiers({ best: intent.best });
            const worse = [...this.held].filter(([o]) => kind.includes(objName(o)));
            for (const [o, n] of worse) deposit(o, n);
            fetch(n => same(n, best), 1);
        };
        for (const w of p.withdraw ?? []) {
            if (isIntent(w)) {
                fetchBest(w);
                continue;
            }
            if (w.fill) {
                for (const { item, count: n } of toFill(w, this.stock())) fetch(name => same(name, item), n);
                continue;
            }
            const short = w.fillTo
                ? w.fillTo.count - count(n => w.fillTo.items.some((i: string) => same(i, n)))
                : Infinity;
            const mine = (n: string, o: string) => same(n, w.item) && (w.ids?.includes(configId('obj', o)) ?? true);
            const got = fetch(mine, Math.min(w.count, short));
            if (!w.upTo && got < w.count) return `bank holds too few ${w.item}`;
        }
        const kept = [
            ...(p.kit ?? []).map((k: { item: string | Intent }) => (isIntent(k.item) ? pattern(k.item) : re(k.item))),
            ...(p.keep ?? []).map(re),
        ];
        // Room is made one item at a time, never of what the kit itself or a phase keeps.
        const roomFor = (slots: number): boolean => {
            while (this.free() < slots) {
                const spare = this.heldLike(o => !kept.some(w => w.test(objName(o))));
                if (!spare) return false;
                deposit(spare, 1);
            }
            return true;
        };
        /** The slots `n` more of a banked item take: none when the bank holds none, or a stack of it is held. */
        const slotsFor = (is: (name: string) => boolean, n: number): number => {
            const obj = [...this.bank].find(([b, has]) => has > 0 && is(objName(b)))?.[0];
            if (!obj) return 0;
            return !objInfo(obj)?.stackable ? n : this.held.has(obj) ? 0 : 1;
        };
        for (const k of p.kit ?? []) {
            if (isIntent(k.item) && k.count > 1) {
                const takes = toFill({ fill: k.item, count: k.count }, this.stock());
                for (const { item, count: n } of takes) {
                    const named = (name: string) => same(name, item);
                    if (!roomFor(slotsFor(named, n))) return `kit: no room for ${item} x${n} and nothing to deposit`;
                    fetch(named, n);
                }
                if (count(n => pattern(k.item).test(n)) < k.count && !(k.optional && !takes.length))
                    return `kit: bank holds too few ${describe(k.item)}`;
                continue;
            }
            const best = isIntent(k.item) ? toTake(k.item, this.stock()) : undefined;
            if (isIntent(k.item) && best === undefined) {
                if (toKeep(k.item, this.stock()) || k.optional) continue;
                return `kit: no best ${k.item.best} in the bank`;
            }
            const is = (n: string) => (best === undefined ? re(k.item).test(n) : same(n, best));
            const short = (k.count ?? 1) - count(is) - this.worn.filter(o => is(objName(o))).length;
            if (short <= 0) continue;
            if (!roomFor(slotsFor(is, short))) return `kit: no room for ${k.item} x${short} and nothing to deposit`;
            const got = fetch(is, short);
            if (got < short && !(k.optional && got === 0)) return `kit: bank holds too few ${k.item}`;
        }
        return null;
    }

    // ---- what the client publishes ----
    state(tick: number): BotWorldState {
        const s = baseState(1);
        s.tick = tick;
        let next = 0;
        s.inventory = [...this.held].flatMap(([o, n]) =>
            objInfo(o)?.stackable ? [row(o, n, next++)] : Array.from({ length: n }, () => row(o, 1, next++)),
        );
        s.equipment = this.worn.map((o, i) => row(o, 1, slotOf(o) ?? i));
        s.skills = Object.entries(this.levels).map(([name, n]) => ({
            name,
            level: name === 'Hitpoints' ? this.hp : (this.current[name] ?? n),
            baseLevel: n,
            experience: this.xpOf(name) + (name === 'Hitpoints' ? this.xp : 0),
        }));
        s.prayers.activePrayers = PRAYERS.map((_, i) => this.praying.has(i));
        s.prayers.prayerLevel = this.levels.Prayer!;
        s.prayers.prayerPoints = this.current.Prayer ?? this.levels.Prayer!;
        const { complete, id: quest, journal } = this.facts;
        const own = this.stage >= complete ? 'done' : this.stage === 0 ? 'none' : 'started';
        const colour = (id: string) => COLOURS[id === quest ? own : (this.quests[id] ?? 'done')];
        s.questTab = Object.entries(QUESTS).map(([id, q]) => ({ name: q.name, colour: colour(id) }));
        const hit = this.lastHit >= 0 ? tick - (this.clock - this.lastHit) : -1;
        const inCombat = this.foes().length > 0 || (hit >= 0 && tick - hit <= 10);
        s.player = {
            ...s.player!,
            hp: Math.max(0, this.hp),
            maxHp: this.maxHp,
            combatLevel: this.combatLevel,
            worldX: this.at.x,
            worldZ: this.at.z,
            level: this.at.level,
            respawnCount: this.deaths,
            combat: { inCombat, targetIndex: -1, targetType: 'none', lastDamageTick: Math.max(-1, hit) },
        };
        s.autoRetaliateEnabled = this.retaliates;
        s.nearbyNpcs = this.around().map((n, index) => {
            const at = this.stands(n);
            const offered = optionsOf(npcs.get(n.npc));
            return {
                kind: 'npc',
                id: configId('npc', n.npc)!,
                index: index + 1,
                name: npcName(n.npc),
                combatLevel: npcLevel(n.npc),
                x: at.x,
                z: at.z,
                distance: near(at, this.at),
                hp: null,
                maxHp: null,
                healthPercent: null,
                targetIndex: n.fights ? PLAYER_TARGET_OFFSET + 1 : -1,
                inCombat: n.fights,
                lastCombatTick: null,
                animId: -1,
                spotanimId: -1,
                optionsWithIndex: offered,
                options: offered.map(o => o.text),
                reachable: true,
            };
        });
        const open =
            this.counter &&
            this.shelves!.shows(this.counter.keeper, this.counter.option, this.counter.wants, this.clock);
        if (open) s.shop = open;
        s.gameMessages = this.shopSaid.map(({ tick: said, text }) => ({
            type: 0,
            text,
            sender: '',
            tick: tick - (this.clock - said),
            fromSelf: false,
        }));
        s.nearbyLocs = this.locsInView();
        s.groundItems = this.ground
            .filter(({ at }) => at.level === this.at.level && near(at, this.at) <= VIEW)
            .map(({ obj, at }) => ({
                id: configId('obj', obj)!,
                name: objName(obj),
                count: 1,
                x: at.x,
                z: at.z,
                distance: near(at, this.at),
            }));
        if (this.shows === 'bank')
            s.bank = {
                isOpen: true,
                noteMode: false,
                items: [...this.bank].filter(([, n]) => n > 0).map(([o, n], i) => row(o, n, i)),
            } as typeof s.bank;
        if (this.shows === 'journal') {
            const page = journal?.pages.find(t => t.stages.includes(this.stage));
            const extra = (page?.sometimes ?? []).filter(
                l =>
                    (l.shown ?? []).every(c => this.holds(c)) &&
                    !(l.hidden?.length && l.hidden.every(c => this.holds(c))),
            );
            // One component a line, as the client shows them (journal-memory.ts).
            const lines = [...(page?.lines ?? []), ...extra.map(l => l.line)];
            const debugInfo = [
                dumpLine(8144, journal?.title ?? ''),
                ...lines.map((l, i) => dumpLine(i ? 8146 + i : 8145, l)),
            ];
            s.interface = {
                isOpen: true,
                interfaceId: JOURNAL_INTERFACE,
                options: [],
                debugInfo,
            } as typeof s.interface;
        }
        s.recentDialogs = this.said.map((text, i) => ({
            text: [text],
            tick: tick - this.said.length + i,
            interfaceId: 4882,
        }));
        if (this.shows === 'dialog')
            s.dialog = {
                isOpen: true,
                // A question: the engine clicks a dialog without options away.
                options: this.asked ? [{ index: 1, text: 'Yes.' }] : [],
                isWaiting: false,
                text: 'Hello.',
            } as typeof s.dialog;
        return s;
    }
    /** A send to or at a shop. */
    private atCounter(a: BotAction): boolean {
        if (a.type === 'interactNpc') {
            const npc = this.around()[a.npcIndex - 1];
            const option = npc && optionsOf(npcs.get(npc.npc)).find(o => o.opIndex === a.optionIndex)?.text;
            if (!option || !/trade/i.test(option)) return false;
            this.counter = { keeper: npc.npc, option, wants: this.wants };
            return true;
        }
        if (!this.counter) return false;
        if (a.type === 'shopBuy') this.buyFrom(this.counter.keeper, this.counter.option, a.slot, a.amount);
        else if (a.type === 'closeShop' || a.type === 'closeModal') this.counter = null;
        else return false;
        return true;
    }
    /** What plans look at: cupboards and chests in view, open or shut, and the fire the bot lit. */
    private locsInView(): BotWorldState['nearbyLocs'] {
        const seen = placed('locs', this.at, VIEW).flatMap(({ name, at }) => {
            const open = otherOf(name);
            return open ? [{ config: this.opened.has(name) ? open : name, at }] : [];
        });
        if (this.fire?.level === this.at.level && near(this.fire, this.at) <= VIEW)
            seen.push({ config: 'fire', at: this.fire });
        return seen.map(({ config, at }) => {
            const offered = optionsOf(locs.get(config));
            return {
                id: configId('loc', config)!,
                name: locName(config),
                x: at.x,
                z: at.z,
                level: at.level,
                distance: near(at, this.at),
                optionsWithIndex: offered,
                options: offered.map(o => o.text),
                reachable: true,
            };
        });
    }
    /** What a send of the engine's guards does: an eat, auto-retaliate set, a dialog clicked away. */
    sent(a: BotAction): void {
        if (this.shelves && this.atCounter(a)) return;
        if (a.type === 'useInventoryItem') this.eat();
        else if (a.type === 'clickComponent' && (a.componentId === RETALIATE_ON || a.componentId === RETALIATE_OFF))
            this.retaliates = a.componentId === RETALIATE_ON;
        else if (this.shows === 'dialog' && !this.asked) this.shows = null;
    }
}

/** An item row of a published container. */
const row = (o: string, count: number, index: number) => ({
    slot: index,
    id: configId('obj', o)!,
    name: objName(o),
    count,
    optionsWithIndex: optionsOf(objs.get(o), 'iop'),
});
const dumpLine = (id: number, text: string) => `  #${id} type=4 btn=0 text=${JSON.stringify(text)}`;
