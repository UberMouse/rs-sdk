// A small model of the game for rehearsing a quest plan without a server: what each catalog task would do to the account,
// from the game's own data (data.ts) and the quest facts. It knows nothing of the plan: it is given a task name and
// params, as a server would be given clicks. `tools/rehearse.ts <plan> --check` holds it against recorded runs.
import type { BotAction, BotWorldState } from '../../sdk/types';
import type { QuestFacts, Raise, Step, Way } from '../../wiki/world/quest-facts/types';
import { RETALIATE_OFF, RETALIATE_ON } from '../actions/retaliate';
import { type Account, accountOf, meetsToken } from '../lib/account';
import { CONNECTORS, MAX_HOPS } from '../lib/connectors';
import { ableOf, type Stock } from '../lib/intents';
import { configId, configName, objInfo } from '../lib/packs';
import { baseState } from '../lib/plan-coverage';
import type { QuestProgress } from '../lib/quests';
import type { ShelfLack } from '../lib/restock';
import { planWay } from '../lib/walk-graph';
import { WORLD } from '../lib/world-index';
import { levelForXp, xpForLevel } from '../lib/xp';
import { deathOf, RESPAWN as DIED_TO } from '../tools/lib/death';
import { type Live, type Did, VIEW, RESPAWN, re, same, countIn, isOf, fits, about, slot } from './acts';
import { holds, value } from './conditions';
import {
    allMoves,
    type At,
    forbidden,
    isFood,
    near,
    npcLevel,
    npcName,
    npcs,
    objName,
    objNamed,
    optionsOf,
} from './data';
import { asksFor, heardAt, madeAt, npcLeaves, scriptOf } from './heard';
import { stateOf } from './publish';
import type { Shelves } from './shelves';
import { type Params, NotModelled, play } from './tasks';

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

const DEFAULT_LEVEL = 70;

/** How far an npc is from its spawn after its nth walk: 0 at first, then anything up to 4 tiles, the same each time. */
const stroll = (npc: string, n: number) =>
    n === 0 ? 0 : (([...npc].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) + (n + 100) * 7919) % 9) - 4;
/** An item as a save has it. */
const saved = (o: string, n: number): [number, number] => [configId('obj', o)!, n];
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
    dead: Live[] = [];
    ground: { obj: string; at: At }[] = [];
    /** Where the bot lit a fire. */
    fire: At | null = null;
    readonly praying = new Set<number | undefined>();
    clock = 0;
    lastHit = -1;
    deaths = 0;
    said: string[];
    readonly levels: Record<string, number>;
    readonly current: Record<string, number>;
    readonly quests: Record<string, QuestProgress>;
    /** The quest's other vars, as its steps have set them. */
    readonly vars = new Map<string, number>();
    /** What the model took for granted: conditions it cannot read, acts no fact knows. */
    readonly assumed = new Set<string>();
    /** What the published state shows besides the world: an open bank or journal, a dialog left open. */
    shows: 'bank' | 'journal' | 'dialog' | null = null;
    private readonly fresh: boolean;
    /** What was done to open the dialog that waits for an answer. */
    waiting: Did | null = null;
    /** The open dialog is a question. */
    asked = false;
    retaliates = true;
    /** Experience of runs that came to no level: it only shows that some was gained. */
    xp = 0;
    private readonly gained: Record<string, number>;
    /** The shop that stands open, by its keeper's config and the option taken. */
    counter: { keeper: string; option: string; wants: string[] } | null = null;
    shopSaid: { tick: number; text: string }[] = [];
    /** The run has more of the same to do: run it again a tick later. */
    unfinished = false;
    /** Cupboards, chests and drawers opened, by their closed form. */
    readonly opened = new Set<string>();
    /** How often the npcs in view have walked since the bot came, and the ticks of the wait under way. */
    strolls = 0;
    waited = 0;
    /** The act under way has done all it does: it has put the bot elsewhere, or opened something. */
    went = false;
    /** The act under way is one no fact knows: a recorded run may. */
    unknown = false;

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

    get combatLevel(): number {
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
    give(o: string, n = 1): void {
        const stacks = objInfo(o)?.stackable;
        const fit =
            stacks && this.held.has(o) ? n : Math.min(n, stacks && this.free() > 0 ? n : Math.max(0, this.free()));
        if (fit > 0) this.held.set(o, (this.held.get(o) ?? 0) + fit);
        for (let i = fit; i < n; i += stacks ? n : 1) this.ground.push({ obj: o, at: { ...this.at } });
    }
    take(o: string, n = 1): void {
        const left = (this.held.get(o) ?? 0) - n;
        if (left > 0) this.held.set(o, left);
        else this.held.delete(o);
    }
    heldLike(is: (obj: string) => boolean): string | undefined {
        return [...this.held.keys()].find(is);
    }
    /** Eats, drinks a dose of or buries an item. */
    consume(o: string): void {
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
    stands(n: Live): { x: number; z: number } {
        if (n.fights) return { x: this.at.x + 1, z: this.at.z };
        return { x: n.at.x + stroll(n.npc, this.strolls), z: n.at.z + stroll(n.npc, -this.strolls) };
    }
    foes(): Live[] {
        return this.live.filter(n => n.fights && n.until > this.clock);
    }

    /** The floor of a spot that names none: the bot's own when it is there, else the ground. */
    floorOf(a: { x: number; z: number; level?: number; radius?: number }): number {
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
                // Any tile within reach will do: the spot itself may be the loc's own, blocked tile. Asked for the tile
                // itself, a real walk comes to it or fails.
                const own = this.account();
                const account = { ...own, met: new Set([...(own.met ?? []), ...met]) };
                way = null;
                for (const r of within === 0 ? [0] : [1, 3, 8].filter((_, i, rs) => i === 0 || rs[i - 1]! < within)) {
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
    die(): void {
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
    kill(f: Live): void {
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
    account(): Account {
        const a = accountOf(this.state(0));
        return { ...a, met: new Set([...(a.met ?? []), `quest:${this.facts.id}>=${this.stage}`]) };
    }
    /** What an intent is resolved against (lib/intents.ts). */
    stock(): Stock {
        return {
            ...ableOf(this.state(0)),
            held: name => countIn(this.held, name) + (this.worn.some(o => same(objName(o), name)) ? 1 : 0),
            bank: name => countIn(this.bank, name),
        };
    }
    holds(text: string, stage = this.stage): boolean | null {
        return holds(text, {
            varp: name => (name === this.facts.varp ? stage : (this.vars.get(name) ?? (this.fresh ? 0 : null))),
            held: obj => this.held.get(obj) ?? 0,
            free: () => this.free(),
            npc: (name, r = VIEW) => this.around().some(n => n.npc === name && near(this.stands(n), this.at) <= r),
        });
    }
    meets(n: Step['needs']): boolean {
        const account = this.account();
        const ok = (t: string) => {
            // The points are the other quests', which no made-up account has.
            if (t.startsWith('questpoints:')) return !!this.assumed.add(`has ${t}`);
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
    made(d: Did, say: readonly RegExp[]): boolean {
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
    raise(npc: string, r: Pick<Raise, 'at' | 'ticks'>, fights: boolean): void {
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
    act(d: Did, say: readonly RegExp[]): string | null {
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
            if (!this.unknown || !this.learned(task, p, this, phase)) why = play(this, task, p);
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
    xpOf(skill: string): number {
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
    /** The npcs in view a pattern names, nearest first, each config once. */
    npcsLike(name: unknown): Live[] {
        const seen = new Set<string>();
        return this.around()
            .filter(n => re(name).test(npcName(n.npc)))
            .sort((a, b) => near(a.at, this.at) - near(b.at, this.at))
            .filter(n => !seen.has(n.npc) && seen.add(n.npc));
    }
    /** Every way the facts have to a step, a flag or an item. */
    ways(): Way[] {
        const { steps, flags, items } = this.facts;
        return [...Object.values(steps), ...Object.values(flags), ...Object.values(items).flat()];
    }
    mapped(loc: string): boolean {
        return WORLD.features.some(f => f.config === loc);
    }
    /** Wears an obj; what was in its slot goes to the pack. */
    wear(o: string): void {
        const was = this.worn.find(w => slot(w) !== undefined && slot(w) === slot(o));
        if (was) {
            this.worn = this.worn.filter(w => w !== was);
            this.give(was);
        }
        this.worn.push(o);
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

    /** What the client publishes. */
    state(tick: number): BotWorldState {
        return stateOf(this, tick);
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
    /** What a send of the engine's guards does: an eat, auto-retaliate set, a dialog clicked away. */
    sent(a: BotAction): void {
        if (this.shelves && this.atCounter(a)) return;
        if (a.type === 'useInventoryItem') this.eat();
        else if (a.type === 'clickComponent' && (a.componentId === RETALIATE_ON || a.componentId === RETALIATE_OFF))
            this.retaliates = a.componentId === RETALIATE_ON;
        else if (this.shows === 'dialog' && !this.asked) this.shows = null;
    }
}
