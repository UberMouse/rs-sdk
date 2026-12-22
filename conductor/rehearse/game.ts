// A small model of the game for rehearsing a quest plan without a server: what each catalog task would do to the account,
// from the game's own data (data.ts) and the quest facts. It knows nothing of the plan: it is given a task name and
// params, as a server would be given clicks. `tools/rehearse.ts <plan> --check` holds it against recorded runs.
import type { BotAction, BotWorldState } from '../../sdk/types';

import type { Act, QuestFacts, Raise, Step, Way } from '../../wiki/world/quest-facts/types';
import { TELEPORTS, type TeleportName } from '../actions/teleport';
import { type Account, accountOf, meetsToken } from '../lib/account';
import { nearestBank } from '../lib/banks';
import { CONNECTORS, MAX_HOPS } from '../lib/connectors';
import { PLAYER_TARGET_OFFSET } from '../lib/interrupts';
import { JOURNAL_INTERFACE } from '../lib/journal-memory';
import { configId, objInfo } from '../lib/packs';
import { isSlotName, WORN_SLOTS } from '../tasks/items';
import { baseState } from '../lib/plan-coverage';
import { QUESTS } from '../lib/quests';
import { planWay } from '../lib/walk-graph';
import { WORLD } from '../lib/world-index';
import { holds, value } from './conditions';
import {
    allMoves,
    type At,
    dropChance,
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
import { heardAt, npcLeaves } from './heard';

interface Live {
    npc: string;
    at: At;
    /** Game time it is gone at. */
    until: number;
    /** On the bot. */
    fights: boolean;
}
/** An account to start from. Objs by config name; `tools/rehearse.ts --starts` reads a list of these. */
export interface Shape {
    name: string;
    at: At;
    /** Default 0. */
    stage?: number;
    /** Base levels by skill name; default 70. */
    levels?: Record<string, number>;
    held?: Record<string, number>;
    worn?: string[];
    bank?: Record<string, number>;
    hp?: number;
    /** Dialog lines the client still shows. */
    said?: string[];
}
/** What the player did, to what. */
type Did =
    | { k: 'npc'; npc: string; op: number; at: At }
    | { k: 'loc'; loc: string; op: number; at: At }
    | { k: 'item'; obj: string }
    | { k: 'ground'; obj: string }
    | { k: 'kill'; npc: string }
    | { k: 'use'; item: string; on: { npc: string } | { loc: string; at: At } | { obj: string } };
/** A task's params, already through its own schema; the tasks do not export their types. */
type Params = Record<string, any>;

/** A task the model does not play: the plan cannot be rehearsed past it. */
export class NotModelled extends Error {}

const DEFAULT_LEVEL = 70;
const VIEW = 14;
/** Kills after which a hunt for a drop is given up. */
const MAX_KILLS = 200;
const re = (s: unknown) => new RegExp(String(s), 'i');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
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

/** Whether what was done is the act a fact names. */
function fits(a: Act, d: Did): boolean {
    if (a.k !== d.k) return false;
    if (a.k === 'npc' && d.k === 'npc') return isOf(npcs, a.npc, d.npc) && a.op === d.op;
    if (a.k === 'kill' && d.k === 'kill') return isOf(npcs, a.npc, d.npc);
    if (a.k === 'loc' && d.k === 'loc')
        return isOf(locs, a.loc, d.loc) && a.op === d.op && (!a.at || near(a.at, d.at) === 0);
    if (a.k === 'item' && d.k === 'item') return isOf(objs, a.obj, d.obj);
    if (a.k === 'ground' && d.k === 'ground') return a.obj === d.obj;
    if (a.k !== 'use' || d.k !== 'use' || (a.items && !a.items.includes(d.item))) return false;
    if ('npc' in a.on) return 'npc' in d.on && isOf(npcs, a.on.npc, d.on.npc);
    if ('loc' in a.on)
        return 'loc' in d.on && isOf(locs, a.on.loc, d.on.loc) && (!a.on.at || near(a.on.at, d.on.at) === 0);
    return 'obj' in a.on && 'obj' in d.on && a.on.obj === d.on.obj;
}
/** Whether the act of a fact is on the same target, whatever the option or item. */
const about = (a: Act, d: Did): boolean =>
    (d.k === 'npc' && a.k === 'npc' && isOf(npcs, a.npc, d.npc)) ||
    (d.k === 'loc' && a.k === 'loc' && isOf(locs, a.loc, d.loc));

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
    ground: { obj: string; at: At }[] = [];
    clock = 0;
    lastHit = -1;
    deaths = 0;
    /** Set for one act: a talk that would make a step stops just before it. `cut`: it did. */
    cuts = false;
    cut = false;
    said: string[];
    readonly levels: Record<string, number>;
    /** The quest's other vars, as its steps have set them. */
    readonly vars = new Map<string, number>();
    /** What the model took for granted: conditions it cannot read, acts no fact knows. */
    readonly assumed = new Set<string>();
    /** What the published state shows besides the world: an open bank or journal, a dialog left open. */
    shows: 'bank' | 'journal' | 'dialog' | null = null;
    private readonly fresh: boolean;

    constructor(
        readonly facts: QuestFacts,
        shape: Shape,
        readonly rng: () => number,
    ) {
        this.said = [...(shape.said ?? [])];
        this.at = { ...shape.at };
        this.stage = shape.stage ?? 0;
        this.fresh = this.stage === 0;
        this.levels = Object.fromEntries(
            baseState(1).skills.map(s => [s.name, shape.levels?.[s.name] ?? DEFAULT_LEVEL]),
        );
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
        const spawns = WORLD.npcSpawns
            .filter(s => s.centre.level === this.at.level && near(s.centre, this.at) <= VIEW)
            .map(s => ({ npc: s.config, at: s.centre as At, until: Infinity, fights: false }));
        const raised = this.live.filter(l => l.fights || (l.at.level === this.at.level && near(l.at, this.at) <= VIEW));
        return [...raised, ...spawns];
    }
    foes(): Live[] {
        return this.live.filter(n => n.fights && n.until > this.clock);
    }

    /** Walks as the live walker plans it; the reason when there is no way. */
    walk(to: { x: number; z: number; level?: number }, within: number, via: readonly { x: number; z: number }[] = []) {
        for (const p of [...via, to]) {
            const dest: At = { x: p.x, z: p.z, level: p === to ? (to.level ?? 0) : 0 };
            if (near(this.at, dest) <= (p === to ? within : 2) && this.at.level === dest.level) continue;
            const key = JSON.stringify([this.at, dest, within, this.means()]);
            let way = planned.get(key);
            if (way === undefined) {
                // Any tile within reach will do: the spot itself may be the loc's own, blocked tile.
                const account = this.account();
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
            // What was on the bot is outrun.
            if (near(from, dest) > 10) this.live = this.live.filter(l => !l.fights);
            this.at = { ...way.at };
            this.hunt(from, this.at);
        }
        return null;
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
        // Three single items are kept, the dearest, of what was carried and worn; the rest lies where the bot fell.
        const all = [...this.held].flatMap(([o, n]) => Array.from({ length: Math.min(n, 3) }, () => o));
        const kept = [...all, ...this.worn].sort((a, b) => costOf(b) - costOf(a)).slice(0, 3);
        const lost = new Map(this.held);
        for (const o of this.worn) lost.set(o, (lost.get(o) ?? 0) + 1);
        this.held = new Map();
        this.worn = [];
        for (const o of kept) {
            this.give(o);
            lost.set(o, lost.get(o)! - 1);
        }
        for (const [obj, n] of lost) if (n > 0) this.ground.push({ obj, at: { ...this.at } });
        this.at = { x: 3222, z: 3218, level: 0 };
        this.hp = this.maxHp;
    }
    private kill(f: Live): void {
        this.live = this.live.filter(l => l !== f);
        const did: Did = { k: 'kill', npc: f.npc };
        if (!this.made(did, [])) this.source(did, []);
    }

    // ---- the quest ----
    private account(): Account {
        const a = accountOf(this.state(0));
        return { ...a, met: new Set([...(a.met ?? []), `quest:${this.facts.id}>=${this.stage}`]) };
    }
    private holds(text: string): boolean | null {
        return holds(text, {
            varp: name => (name === this.facts.varp ? this.stage : (this.vars.get(name) ?? (this.fresh ? 0 : null))),
            held: obj => this.held.get(obj) ?? 0,
            free: () => this.free(),
            npc: name => this.around().some(n => n.npc === name),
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
    private open(way: Way, d: Did, say: readonly RegExp[]): boolean {
        return (
            way.from.includes(this.stage) &&
            fits(way.act, d) &&
            this.answers(way, say) !== null &&
            this.meets(way.needs)
        );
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
        if (this.cuts && d.k === 'npc') {
            this.cut = true;
            this.said.push(...heardAt(s.src, true));
            return true;
        }
        const left = say.slice(this.answers(s, say)!);
        this.effects(s);
        this.stage = s.to;
        if (d.k === 'npc' && left.length) this.made(d, left);
        return true;
    }
    private effects({ does, act, src }: Pick<Step, 'does' | 'act' | 'src'>): void {
        for (const [o, n] of Object.entries(does.takes ?? {})) this.take(o, n);
        for (const [o, n] of Object.entries(does.gives ?? {})) this.give(o, n);
        for (const d of does.drops ?? []) this.ground.push({ obj: d.obj, at: d.at ?? this.at });
        for (const s of does.spawns ?? []) this.raise(s.npc, s, false);
        for (const [v, to] of Object.entries(does.sets ?? {})) this.set(v, to);
        if (does.lands) this.at = { ...does.lands };
        this.said.push(...heardAt(src));
        if (act.k === 'npc' && npcLeaves(src)) this.live = this.live.filter(l => l.npc !== act.npc);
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
        const open = asked.find(m => m.requires.some(reqs => this.meets({ reqs: [...reqs] })));
        if (!open) return `refused: needs ${asked[0]!.requires.map(r => r.join(' + ')).join(' or ')}`;
        this.at = { ...open.lands };
        this.live = [];
        return true;
    }

    /** What an act on a target the bot stands at does. Returns why it failed, or null. */
    private act(d: Did, say: readonly RegExp[]): string | null {
        if (this.made(d, say)) return null;
        const flag = Object.values(this.facts.flags).find(f => this.open(f, d, say));
        if (flag) return (this.effects(flag), null);
        const given = this.source(d, say);
        if (given !== false) return given;
        if (this.raised(d, say)) return null;
        const moved = this.moved(d, say);
        if (moved !== false) return moved === true ? null : moved;
        if (d.k !== 'npc' && d.k !== 'loc') return 'nothing interesting happens';
        const known = this.ways().some(w => about(w.act, d));
        // A shopkeeper asks what to buy when the quest has no part for him: a menu, and no answer fits it.
        if (d.k === 'npc' && optionsOf(npcs.get(d.npc), 'op').some(o => o.text === 'Trade'))
            return 'no answer for his shop menu';
        // A conversation or a door the quest has no part in ends as any does, unless answers were left over.
        if (known) return say.length || d.k === 'loc' ? 'nothing interesting happens' : null;
        this.assumed.add(`does nothing to the quest: ${JSON.stringify(d.k === 'npc' ? d.npc : d.loc)}`);
        return null;
    }

    /** Takes away a held quest item that the quest gives again at this stage; whether there was one. */
    lose(): boolean {
        const again = Object.entries(this.facts.items).find(
            ([o, ways]) => this.held.has(o) && ways.some(w => w.from.includes(this.stage)),
        );
        if (again) this.held.delete(again[0]);
        return again !== undefined;
    }

    // ---- the tasks ----
    /** Does what a run of the catalog task would. `null` is done, a string why it failed. */
    run(task: string, p: Params): string | null {
        this.cut = false;
        const say = ((p.choices as string[] | undefined) ?? []).map(re);
        const s = p.at as { x: number; z: number; level?: number; tolerance?: number } | undefined;
        if (task === 'talk' && p.continue) {
            this.shows = null;
            return null;
        }
        if (s && ['talk', 'interact', 'shop'].includes(task)) {
            const r = s.tolerance ?? 3;
            const why = this.walk({ ...s, level: s.level ?? (near(this.at, s) <= r ? this.at.level : 0) }, r);
            if (why) return why;
        }
        switch (task) {
            case 'travel': {
                const why = this.walk(p.to, p.tolerance ?? 3, p.waypoints ?? []);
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
            case 'journal':
                this.shows = 'journal';
                return null;
            case 'wait':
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
        for (const n of this.npcsLike(name)) {
            const before = [this.stage, this.assumed.size];
            why = this.act(did(n), say);
            if (why === null && (this.stage !== before[0] || this.assumed.size === before[1])) return null;
        }
        return why;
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
            return this.act({ k: 'item', obj: o }, say);
        }
        if (p.target === 'npc')
            return this.withNpc(p.name, say, n =>
                item
                    ? { k: 'use', item, on: { npc: n.npc } }
                    : { k: 'npc', npc: n.npc, op: opOf(n, p.option), at: n.at },
            );
        const option = (loc: string) => optionsOf(locs.get(loc)).find(o => p.option && re(p.option).test(o.text));
        const wanted = (loc: string) => re(p.name).test(locName(loc)) && (!!item || !!option(loc));
        const act = (loc: { name: string; at: At }) =>
            this.act(
                item
                    ? { k: 'use', item, on: { loc: loc.name, at: loc.at } }
                    : { k: 'loc', loc: loc.name, op: option(loc.name)!.opIndex, at: loc.at },
                say,
            );
        const seen = placed('locs', this.at, VIEW).find(l => wanted(l.name) && (!p.tile || near(l.at, p.tile) === 0));
        const why = seen ? act(seen) : `no ${p.name} with "${p.option ?? 'use'}" near (${this.at.x},${this.at.z})`;
        if (seen && why === null) return null;
        // A loc a script puts there (a chest or coffin once opened) is on no map: the facts name it.
        const name = this.ways()
            .flatMap(({ act: a }) => (a.k === 'loc' ? [a.loc] : a.k === 'use' && 'loc' in a.on ? [a.on.loc] : []))
            .find(l => wanted(l) && l !== seen?.name && !this.mapped(l));
        if (!name) return why;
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
            return why && this.act({ k: 'use', item: b, on: { obj: a } }, []);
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
        for (const i of p.equip ?? []) {
            if (this.worn.some(pat(i))) continue;
            const o = this.heldLike(pat(i));
            if (!o) return `no ${JSON.stringify(i)} held`;
            this.take(o);
            this.wear(o);
        }
        for (const d of p.drop ?? []) {
            const o = this.heldLike(pat(d.item));
            if (!o) return 'nothing to drop';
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
        const why = this.walk({ x: area.x, z: area.z, level: area.level ?? this.at.level }, area.radius);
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
                if (!obj) return `no ${item} in the area`;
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
        const why = p.area && this.walk({ x: p.area.x, z: p.area.z, level: this.at.level }, p.area.radius);
        if (why) return why;
        const obj = objNamed(p.item);
        if (!obj || !placed('locs', this.at, VIEW).some(l => same(locName(l.name), p.loc)))
            return `no ${p.loc} in view`;
        const want = p.count === undefined ? this.free() : p.count - (this.held.get(obj) ?? 0);
        if (want > this.free()) return 'the inventory is full';
        if (want > 0) this.give(obj, want);
        return null;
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
        const is = (n: Live) => same(npcName(n.npc), p.target);
        if (!p.onlyAttackers && !this.foes().some(is)) {
            const why = this.walk({ x: p.area.x, z: p.area.z, level: this.at.level }, p.area.radius);
            if (why) return why;
        }
        const want = ((p.loot as string[] | undefined) ?? []).flatMap(l =>
            [...objs.keys()].filter(o => same(objName(o), l) && !objs.get(o)!.certlink),
        );
        let looted = false;
        for (let kills = 1; kills <= MAX_KILLS; kills++) {
            const foe = this.around().find(is);
            if (!foe) return p.onlyAttackers || kills > 1 ? null : `no free reachable ${p.target}`;
            this.clock += 25;
            // Hit by hit, the bot eating at half of its hit points as the task does.
            for (let hits = Math.floor(this.rng() * 5); hits > 0; hits--) {
                this.hp -= Math.floor(this.rng() * (npcLevel(foe.npc) / 10 + 1));
                if (this.hp <= 0) return (this.die(), 'died');
                while (this.hp < this.maxHp / 2 && this.eat());
            }
            this.kill(foe);
            const lies = this.ground.find(g => want.includes(g.obj) && near(g.at, this.at) <= VIEW);
            const drops = lies !== undefined || (want.length > 0 && this.rng() < dropChance(foe.npc, want));
            if (lies) this.ground = this.ground.filter(g => g !== lies);
            if (drops && this.free() < 1) this.eat();
            if (drops) this.give(lies?.obj ?? want[0]!);
            looted ||= drops;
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
        const keep = p.depositAllExcept as string[] | undefined;
        for (const [o, n] of keep ? [...this.held] : [])
            if (!keep!.some(k => same(k, objName(o)))) {
                deposit(o, n);
            }
        const fetch = (is: (name: string) => boolean, want: number): number => {
            const o = [...this.bank].filter(([b, n]) => n > 0 && is(objName(b))).sort((a, b) => b[1] - a[1])[0]?.[0];
            if (!o) return 0;
            const room = !objInfo(o)?.stackable ? this.free() : this.held.has(o) || this.free() > 0 ? Infinity : 0;
            const n = Math.max(0, Math.min(want, this.bank.get(o)!, room));
            if (n) this.give(o, n);
            this.bank.set(o, this.bank.get(o)! - n);
            return n;
        };
        const count = (is: (name: string) => boolean) =>
            [...this.held].reduce((n, [o, k]) => n + (is(objName(o)) ? k : 0), 0);
        for (const w of p.withdraw ?? []) {
            const short = w.fillTo
                ? w.fillTo.count - count(n => w.fillTo.items.some((i: string) => same(i, n)))
                : Infinity;
            const got = fetch(n => same(n, w.item), Math.min(w.count, short));
            if (!w.upTo && got < w.count) return `bank holds too few ${w.item}`;
        }
        const kept = [...(p.kit ?? []).map((k: { item: string }) => k.item), ...(p.keep ?? [])].map(re);
        for (const k of p.kit ?? []) {
            const is = (n: string) => re(k.item).test(n);
            const short = k.count - count(is) - this.worn.filter(o => is(objName(o))).length;
            if (short <= 0) continue;
            const stack = [...this.bank].find(([b, n]) => n > 0 && is(objName(b)) && objInfo(b)?.stackable)?.[0];
            const slots = !stack ? short : this.held.has(stack) ? 0 : 1;
            // Room is made one item at a time, never of what the kit itself or a phase keeps.
            while (this.free() < slots) {
                const spare = this.heldLike(o => !kept.some(w => w.test(objName(o))));
                if (!spare) break;
                deposit(spare, 1);
            }
            if (slots > 0 && this.free() < 1) return `kit: no free inventory slot for ${k.item} and nothing to deposit`;
            if (fetch(is, short) < short && !k.optional) return `kit: bank holds too few ${k.item}`;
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
            level: name === 'Hitpoints' ? this.hp : n,
            baseLevel: n,
            experience: n * 1000,
        }));
        const { complete, id: quest, journal } = this.facts;
        // Every other quest is done: what the plan requires of them is the caller's to have.
        const colour = (id: string) =>
            id !== quest || this.stage >= complete ? 0x00ff00 : this.stage === 0 ? 0xff0000 : 0xffff00;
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
        s.autoRetaliateEnabled = true;
        s.nearbyNpcs = this.around().map((n, index) => {
            const at = n.fights ? { x: this.at.x + 1, z: this.at.z } : n.at;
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
            const text = [...(page?.lines ?? []), ...extra.map(l => l.line)].join('|');
            const debugInfo = [dumpLine(8144, journal?.title ?? ''), dumpLine(8145, text)];
            s.interface = {
                isOpen: true,
                interfaceId: JOURNAL_INTERFACE,
                options: [],
                debugInfo,
            } as typeof s.interface;
        }
        s.recentDialogs = this.said.map(text => ({ text: [text], tick, interfaceId: 4882 }));
        if (this.shows === 'dialog') s.dialog = { isOpen: true, options: [], isWaiting: false, text: 'Hello.' };
        return s;
    }
    /** What a send of the engine's guards does: an eat, a dialog clicked away. */
    sent(a: BotAction): void {
        if (a.type === 'useInventoryItem') this.eat();
        else if (this.shows === 'dialog') this.shows = null;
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
