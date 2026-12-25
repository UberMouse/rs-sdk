// The Slayer plan (plans/slayer-chaeldar.ts, lib/slayer/): which phase each state picks and with which computed params, the
// lost-fight, reroll and gear rules, and the spot tables against the content's own task lists (skill_slayer/configs) so a rename
// in a revision shows here.
import type { CastRule } from '../../actions/context';
import { foodOf } from '../../lib/food';
import { describe, expect, test } from 'bun:test';
import { z as zod } from 'zod/v4';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { send, wait as waitFor } from '../../core/op';
import { REPO_ROOT } from '../../lib/env';
import { POISON_LASTS_TICKS, poisonPin } from '../../lib/poison';
import poisonedLogin from '../fixtures/poisoned-login.json';
import { guardLabel, PLAYER_TARGET_OFFSET, RECENT_HIT_TICKS } from '../../lib/interrupts';
import { NO_GAIN_AGAIN_TICKS, NO_GAIN_CODE, NO_GAIN_TICKS } from '../../lib/gain-watch';
import { LOST_TICKS, type PaceRecord, type PaceSpec, plannedRate } from '../../lib/pace';
import {
    definePlan,
    phase as planPhase,
    type Phase,
    type PlanDef,
    type PlanView,
    type Predicate,
} from '../../lib/plan';
import { bankArea, SLAYER_CROWD_AREAS } from '../../lib/slayer/spots';
import { SLAYER_MASTERS, slayerKey, type SlayerTask } from '../../lib/slayer';
import {
    bankHasFood,
    bestSpot,
    AMULET,
    CLIMBING_BOOTS,
    ENTRY_COIN_RESERVE,
    FINISH_MAX_TICKS,
    FOOD,
    KEEP,
    MAX_ENTRIES,
    paceOf,
    QUICK_TICKS,
    SLAYER_ALERTS,
    SLAYER_SUPPLIES,
    slayerRules,
    TASK_REQUIREMENT,
    tripNeeds,
} from '../../lib/slayer/rules';
import { TELEPORT_RUNES } from '../../lib/slayer/runes';
import { SLAYER_WEAPON } from '../../lib/slayer/rules';
import { ANTIDOTE_ITEMS, potionWithdrawals, strengthDue } from '../../lib/slayer/potions';
import { BLACK_DRAGONS_WAY, BLUE_DRAGONS_WAY, THROWER_TROLLS_WAY } from '../../lib/way';
import bankTask from '../../tasks/bank';
import {
    KIND_YIELD,
    killXp,
    ownVerdict,
    PRAYER_XP_PER_TICK,
    REFERENCE_XP_PER_TICK,
    REROLL_TICKS,
    skipVerdict,
    TURAEL_TASK,
} from '../../lib/slayer/yield';
import { inArea } from '../../lib/area';
import { RUNECRAFT_LOOT, SLAYER_LOOT, slayerLoot, type SlayerSpot } from '../../lib/slayer/spots';
import {
    BAG_OF_SALT,
    CHAELDAR_SPOTS,
    EARMUFFS,
    FREMENNIK_SPOTS,
    KARAMJA,
    LEAF_BLADED_SPEAR,
    MIRROR_SHIELD,
    NOSE_PEG,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TURAEL_KINDS,
    TURAEL_SPOTS,
    SLAYER_SPOTS,
    TAVERLEY_SPOTS,
    WEREWOLF_SPOTS,
} from '../../lib/slayer/spots';
import { defineTask, type EndedRun, type TaskResult } from '../../lib/task';
import type { BotAction, BotWorldState, CombatEvent } from '../../../sdk/types';
import waitTask from '../../tasks/wait';
import { act } from '../core/fixtures';
import combatTask from '../../tasks/combat';
import { simulate, simulatePlan } from '../simulate';
import { bankReact, consume, type React, shopReact, walking } from '../react';
import type { Effect } from '../../core/drivers/timeline';
import { world } from '../world';
import { SKILLS } from '../leg-walk';
import chaeldar from '../../plans/slayer-chaeldar';
import { withIntents } from '../stock';

const FISH = ['Lobster', 'Swordfish', 'Salmon', 'Trout'];
/** The food of a restock's withdrawals: one entry, the best banked first, up to `count` in the pack. */
const isFood = (w: object): w is { fill: unknown; count: number } => 'fill' in w;
const foodCount = (withdraw: unknown) => (withdraw as object[]).find(isFood)!.count;
interface Opts {
    /** undefined: not known yet; null: no task; else the task as the game words it. */
    task?: string | null;
    fish?: number;
    combat?: number;
    gem?: boolean;
    key?: boolean;
    at?: [number, number];
    /** The floor the bot stands on. */
    level?: number;
    bankFish?: number;
    /** The bank holds the teleport runes (as last seen open). */
    bankRunes?: boolean;
    /** Coins in the bank as last seen open (default: not seen). */
    bankCoins?: number;
    /** Other items in the bank as last seen open, by name. */
    bankItems?: Record<string, number>;
    /** Coins the route may still take (`PlanView.purse`). */
    ahead?: number;
    /** Death Plateau not done (it is by default): no Climbing boots. */
    noDeath?: boolean;
    /** Priest in Peril done. */
    pip?: boolean;
    /** In a fight, with this NPC beside the bot. */
    fighting?: string;
    /** Base levels of the melee skills (default 80 each). */
    levels?: {
        Attack?: number;
        Strength?: number;
        Defence?: number;
        Hitpoints?: number;
        Herblore?: number;
        Magic?: number;
        Smithing?: number;
    };
    coins?: number;
    /** Items worn, and items in the pack besides fish (by name; a stack by `[name, count]`). */
    worn?: string[];
    pack?: (string | [string, number])[];
    /** Slayer level (default 80, which every spot allows). */
    slayer?: number;
    /** Finished runs of phases, by name (default 0). */
    ran?: Record<string, number>;
    /** What the plan has counted (`v.count`). */
    counts?: Record<string, number>;
    /** Attack and Strength potions' boost on now, over a base level of 99 (default: the skills are not shown). */
    boost?: { Attack: number; Strength: number };
    /** Prayer points (default unknown: no prayer is flicked, no altar is due) and level (default 80). */
    prayer?: { points?: number; level?: number };
    hp?: [number, number];
    /** Kills the task asks (and has left): default 30. */
    kills?: number;
    /** Spots other players hold, by their target or `target@x`, as `v.outpaced` says (lib/pace.ts): the XP a tick made there. */
    crowd?: Record<string, number>;
    /** Players the world feed counts, by their area's x (`v.crowdAt`); no feed without it. */
    feed?: Record<number, number>;
    /** Spots worked at for this task (`v.workedAt`), by `target@x`. */
    worked?: string[];
    /** Slayer XP gained since the master said the kills. */
    slayerXp?: number;
    /** Ticks since the first kill paid, and the Prayer XP trained in them; the Slayer XP of them is `slayerXp`. */
    made?: { ticks: number; prayer?: number };
    /** Ticks since the last kill (absent: none seen). */
    killed?: number;
    /** The previous phase run: its name and how it ended. */
    last?: { phase: string; status: 'done' | 'failed'; code?: string };
}

/** The equipment slot of a worn item, by its name (server obj `wearpos`): helm 0, weapon 3, shield 5. */
const wornSlot = (name: string) =>
    /boots/.test(name)
        ? 10
        : /helm|Earmuffs|Nose peg/.test(name)
          ? 0
          : /shield/.test(name)
            ? 5
            : /Amulet/.test(name)
              ? 2
              : 3;

/** At the Hellhounds with a vial of each super potion and no boost on: a dose of both is due. */
const HOUNDS_DOSE = {
    task: 'hellhounds',
    combat: 100,
    fish: 20,
    key: true,
    at: [2859, 9845] as [number, number],
    prayer: { points: 60, level: 80 },
    pack: ['Super attack(3)', 'Super strength(2)'],
    boost: { Attack: 0, Strength: 0 },
};

/** A view with what the Slayer rules read. */
function view(o: Opts = {}): PlanView {
    const task: SlayerTask | null | undefined =
        o.task === undefined
            ? undefined
            : o.task === null
              ? null
              : {
                    name: o.task,
                    key: slayerKey(o.task),
                    count: o.kills ?? 30,
                    left: o.kills ?? 30,
                    xp: 0,
                    ...(o.killed !== undefined && { killedAt: 1 - o.killed }),
                    ...(o.made && { paid: { tick: 1 - o.made.ticks, slayer: 0, prayer: 0 } }),
                };
    const packed = (name: string) =>
        (o.pack ?? []).reduce<number>(
            (n, p) => n + (typeof p === 'string' ? (p === name ? 1 : 0) : p[0] === name ? p[1] : 0),
            0,
        );
    const held = (name: string) =>
        packed(name) > 0
            ? packed(name)
            : name === 'Coins'
              ? (o.coins ?? 0)
              : FISH[0] === name
                ? (o.fish ?? 10)
                : name === 'Dusty key'
                  ? o.key
                      ? 1
                      : 0
                  : name === 'Enchanted gem'
                    ? o.gem === false
                        ? 0
                        : 1
                    : 0;
    const [x, z] = o.at ?? [3094, 3492];
    return {
        slayer: task,
        combatLevel: o.combat ?? 80,
        inv: withIntents(held),
        held: withIntents(n => held(n) + (o.worn ?? []).filter(w => w === n).length),
        worn: (n: string) => (o.worn ?? []).filter(w => w === n).length,
        bank: withIntents((item: string) =>
            o.bankItems?.[item] !== undefined
                ? o.bankItems[item]
                : item === 'Coins' && o.bankCoins !== undefined
                  ? o.bankCoins
                  : o.bankRunes !== undefined && item.endsWith('rune')
                    ? o.bankRunes
                        ? 40
                        : 0
                    : o.bankFish === undefined
                      ? undefined
                      : item === 'Lobster'
                        ? o.bankFish
                        : 0,
        ),
        x,
        z,
        within: (s: { x: number; z: number; radius?: number; level?: number }) =>
            (s.level === undefined || s.level === (o.level ?? 0)) &&
            Math.max(Math.abs(x - s.x), Math.abs(z - s.z)) <= (s.radius ?? 0),
        hp: { current: o.hp?.[0] ?? 100, max: o.hp?.[1] ?? 100 },
        state: {
            prayers:
                o.prayer?.points === undefined
                    ? undefined
                    : { prayerPoints: o.prayer.points, prayerLevel: o.prayer.level ?? 80 },
            nearbyNpcs: [],
            nearbyPlayers: [],
            skills: [
                ...Object.entries(o.boost ?? {}).map(([name, up]) => ({ name, level: 99 + up, baseLevel: 99 })),
                ...(o.slayerXp === undefined
                    ? []
                    : [{ name: 'Slayer', level: 99, baseLevel: 99, experience: o.slayerXp }]),
                ...(o.made ? [{ name: 'Prayer', level: 80, baseLevel: 80, experience: o.made.prayer ?? 0 }] : []),
            ],
            tick: 1,
            player: {
                worldX: x,
                worldZ: z,
                level: o.level ?? 0,
                hp: o.hp?.[0] ?? 100,
                maxHp: o.hp?.[1] ?? 100,
                combat: { inCombat: o.fighting !== undefined, lastDamageTick: o.fighting ? 1 : -1 },
            },
            gameMessages: [],
            equipment: (o.worn ?? []).map(name => ({ name, slot: wornSlot(name) })),
            inventory: (o.pack ?? []).map(p =>
                typeof p === 'string' ? { name: p, count: 1 } : { name: p[0], count: p[1] },
            ),
        },
        npcs: (name: string) => (name === o.fighting ? 1 : 0),
        attackedBy: (name: string) => (name === o.fighting ? 1 : 0),
        outpaced: (spec: PaceSpec) => {
            const measured = o.crowd?.[`${spec.target}@${spec.area.x}`] ?? o.crowd?.[spec.target!];
            if (measured === undefined) return undefined;
            return {
                why: measured ? 'slow' : 'taken',
                measured,
                planned: plannedRate(spec),
                ticks: 1200,
                others: 0.9,
                at: 0,
            };
        },
        workedAt: (spec: PaceSpec) => o.worked?.includes(`${spec.target}@${spec.area.x}`) ?? false,
        crowdAt: (a: { x: number }) =>
            o.feed?.[a.x] === undefined ? undefined : { players: o.feed[a.x], age: 30_000 },
        runs: (name: string) => o.ran?.[name] ?? 0,
        timesDone: (n: string) =>
            (o.ran?.[n] ?? 0) - (o.last?.phase === n && o.last.status === 'failed' && o.ran?.[n] ? 1 : 0),
        count: (name: string) => o.counts?.[name] ?? 0,
        // By the name in any case, as the plan's view reads it: the weapon data writes `attack`.
        level: (skill: string) => {
            const levels: Record<string, number | undefined> = {
                ...o.levels,
                Slayer: o.slayer,
                Prayer: o.prayer?.level,
            };
            return Object.entries(levels).find(([k]) => k.toLowerCase() === skill.toLowerCase())?.[1] ?? 80;
        },
        last: o.last ? { ...o.last, reason: 'x' } : null,
        lastDone: (...names: string[]) =>
            o.last?.status === 'done' && (names.length === 0 || names.includes(o.last.phase)),
        lastFailed: (...names: string[]) =>
            o.last?.status === 'failed' && (names.length === 0 || names.includes(o.last.phase)),
        floor: o.level ?? 0,
        free: 28 - (o.pack ?? []).length,
        purse: { need: 0, keep: 0, ...(o.ahead !== undefined && { ahead: o.ahead }) },
        questDone: (id: string) =>
            (id === 'priestperil' && o.pip === true) || id === 'zanaris' || (id === 'death' && !o.noDeath),
    } as unknown as PlanView;
}

/** The phase a plan runs in this state: the first whose `when` holds, as the runner chooses. */
/** As the plan's runner chooses (lib/plan/select.ts): the first whose `when` holds and whose `until` does not. */
const pickPhase = (plan: PlanDef, v: PlanView): Phase | undefined =>
    plan.phases.find(p => (p.when?.(v) ?? true) && !p.until?.(v));
const chosen = (plan: PlanDef, v: PlanView) => pickPhase(plan, v)?.name;
/** Tiles from the middle of an area, as its radius counts them. */
const off = (a: { x: number; z: number }, [x, z]: number[]) => Math.max(Math.abs(a.x - x!), Math.abs(a.z - z!));
/** Chaeldar's kinds with two spots, the second for when others hold the first. */
const TWO_SPOT_KINDS = ['bears', 'blue dragons', 'hellhounds', 'monkeys', 'spiders'];
/** What takes the bot from one of them to the other: the fight that walks out, or the errand before the way there. */
const WAY_TO_NEXT = /^(next-room|via|sail-in|sail-home|restock|regear)$/;
/** The params the chosen phase computes for that state. */
const paramsOf = (plan: PlanDef, v: PlanView): Record<string, unknown> => {
    const p = pickPhase(plan, v)!;
    return (typeof p.params === 'function' ? p.params(v) : p.params) as Record<string, unknown>;
};
/** What the plan's regear phase would equip in that state. */
const slayerRegear = (v: PlanView): string[] =>
    (phaseOf(chaeldar, 'regear').params as (v: PlanView) => { equip: string[] })(v).equip;
const phaseOf = (plan: PlanDef, name: string): Phase => {
    const p = plan.phases.find(x => x.name === name);
    if (!p) throw new Error(`no phase ${name}`);
    return p;
};
const ended = (status: string) => ({ status, reason: 'x' }) as TaskResult;
const failure = (endedBy?: string) => ({ status: 'failed', reason: 'x', ...(endedBy && { endedBy }) }) as TaskResult;
const result = (code?: string, xp = 0) =>
    ({ status: 'failed', reason: 'x', xpGained: { Slayer: xp }, ...(code && { code }) }) as unknown as TaskResult;

const ALL_SPOTS = SLAYER_SPOTS;
const spotOfKey = (k: string) => ALL_SPOTS.find(sp => sp.key === k && !sp.shoot && !sp.shield)!;
const spotOfKind = (k: string) => ALL_SPOTS.find(sp => sp.kind === k) ?? spotOfKey(k);
/** The spot shot at over a fence. */
const ZOO = ALL_SPOTS.find(sp => sp.key === 'monkeys' && sp.shoot)!;
/** In Morytania (the Tower's first floor), with Priest in Peril done. */
const TOWER = { at: [3422, 3564] as [number, number], level: 1, pip: true };

const GOBLINS = { task: 'Goblins', at: [3000, 3208] as [number, number], combat: 120 };
/** A kind whose Big bones are buried, with the bot at its spot on the Slayer Tower's first floor. */
const BLOODVELD_THERE: Opts = { task: 'Bloodveld', combat: 126, slayer: 60, pip: true, at: [3420, 3560], level: 1 };

const skill = (levels: Opts['levels']) => paramsOf(chaeldar, view({ ...GOBLINS, levels })).skill;
const flick = (key: string, o: Opts) => paramsOf(chaeldar, view({ ...o, task: key, combat: 126, pip: true }));
const veldFlick = (prayer: Opts['prayer']) => flick('Bloodveld', { ...TOWER, prayer });
/** The phase chosen, and whether the flee waits for no fight. */
const fleesAtOnce = (v: PlanView) => [chosen(chaeldar, v), phaseOf(chaeldar, 'flee').atOnce!(v)];
const phaseNames = (o: Opts) => chosen(chaeldar, view({ ...GOBLINS, ...o }));

const purse = (names: string[]) => names.map(k => (k === 'Coins' ? (['Coins', 1915] as [string, number]) : k));
/** The dead end the plan would end with in that state. */
const named = (plan: PlanDef, v: PlanView) => Object.entries(plan.deadEnds ?? {}).find(([, holds]) => holds(v))?.[0];
/** The requirements it would end on. */
const endsOn = (plan: PlanDef, v: PlanView) =>
    Object.entries(plan.requires ?? {}).flatMap(([label, holds]) => (holds(v) ? [] : [label]));
/** A pack at the end of a restock, and the plan's next step with it. */
const afterRestock = (plan: PlanDef, o: Omit<Opts, 'pack'> & { pack: string[]; bankItems: Record<string, number> }) => {
    const before = view({ ...o, pack: purse(o.pack), fish: 1 });
    if (chosen(plan, before) !== 'restock') return undefined;
    const { withdraw, depositAllExcept } = paramsOf(plan, before) as {
        withdraw: { item: string; fillTo?: { count: number } }[];
        depositAllExcept: string[];
    };
    const vials = ['strength', 'attack'].flatMap(kind => {
        const asked = withdraw.filter(w => w.item?.toLowerCase().includes(kind)).map(w => w.fillTo?.count ?? 0);
        const banked = Object.entries(o.bankItems).filter(([name]) => name.toLowerCase().includes(kind));
        return banked.flatMap(([name, n]) => Array<string>(n).fill(name)).slice(0, Math.max(0, ...asked));
    });
    const pack = [...o.pack.filter(k => depositAllExcept.includes(k)), ...vials];
    const filled = foodCount(withdraw);
    const after = view({ ...o, pack: purse(pack), fish: filled, last: { phase: 'restock', status: 'done' } });
    return { slots: pack.length + filled, next: chosen(plan, after), after };
};
const USUAL = ['Enchanted gem', 'Coins', 'Law rune', 'Air rune', 'Earth rune', 'Water rune', 'Fire rune'].concat([
    'Dramen staff',
    'Dusty key',
    'Adamant axe',
    'Mirror shield',
]);
const CROWDED = [...USUAL, 'Earmuffs', 'Leaf-bladed spear', 'Climbing boots', 'Dragonfire shield', 'Rope', 'Nose peg'];
/** Potions banked: none, Attack ones only (four of them fill the Strength ones' slots too), and both. */
const STORES: Record<string, number>[] = [
    {},
    { 'Super attack(3)': 7, 'Attack potion(3)': 70 },
    { 'Super strength(3)': 9, 'Super attack(3)': 9 },
];
const bankTile = (id: Parameters<typeof bankArea>[0]) => [bankArea(id).x, bankArea(id).z] as [number, number];
const FULL_BANK = {
    kills: 60,
    slayer: 99,
    combat: 126,
    pip: true,
    worn: ['Amulet of power', 'Dragon longsword'],
    coins: 1915,
    bankCoins: 20_000,
    bankFish: 105,
    prayer: { points: 80, level: 80 },
};

describe('a task other players hold', () => {
    const TOP = { at: [3419, 3566] as [number, number], level: 2, pip: true, combat: 126, worn: ['Nose peg'] };
    const demons = { ...TOP, task: 'Abyssal demons', kills: 70, slayer: 99, prayer: { points: 80, level: 99 } };
    const OUT = { at: [3094, 3492] as [number, number], level: 0 };
    const paramsOut = (o: Opts) => paramsOf(chaeldar, view({ ...demons, ...OUT, ...o }));

    test('Abyssal demons with every spawn taken: the fight ends, the bot leaves the Tower and rerolls, and the log says why', () => {
        const until = phaseOf(chaeldar, 'fight').until!;
        expect(until(view(demons))).toBe(false);
        const crowd = { 'Abyssal demon': 0 };
        expect(until(view({ ...demons, crowd }))).toBe(true);
        expect(chosen(chaeldar, view({ ...demons, crowd }))).not.toBe('fight');
        expect(chosen(chaeldar, view({ ...demons, ...OUT, crowd }))).toBe('reroll');
        expect(paramsOut({ crowd }).note).toContain('[slayer-crowded] abyssal demons: every target taken');
        expect(paramsOut({ crowd: { 'Abyssal demon': 3 } }).note).toContain(
            '3.0 xp/tick over 1200 ticks (planned 18.5)',
        );
    });

    test('the fight in hand is finished first', () => {
        const v = view({ ...demons, crowd: { 'Abyssal demon': 0 } });
        const me = v.state.player!;
        const own = {
            ...v,
            state: {
                ...v.state,
                nearbyNpcs: [
                    { index: 7, name: 'Abyssal demon', hp: 90, distance: 1, options: ['Attack'], targetIndex: -1 },
                ],
                player: { ...me, combat: { ...me.combat, inCombat: true, targetType: 'npc', targetIndex: 7 } },
            },
        } as unknown as PlanView;
        expect(phaseOf(chaeldar, 'fight').until!(own)).toBe(false);
    });

    test('a held spot is left at the kill, with the next monster on the bot already', () => {
        const held = { ...demons, crowd: { 'Abyssal demon': 0 }, fighting: 'Abyssal demon' };
        const { until } = phaseOf(chaeldar, 'fight');
        expect([0, 1, 2].map(killed => until!(view({ ...held, killed })))).toEqual([true, true, false]);
        expect(until!(view({ ...held, crowd: {}, killed: 0 }))).toBe(false);
    });

    test('a slow spot is fought out when the kills left cost less there than a reroll, by the XP gained since the master spoke', () => {
        const slow = { ...demons, crowd: { 'Abyssal demon': 5 } };
        const until = phaseOf(chaeldar, 'fight').until!;
        expect(until(view(slow))).toBe(true);
        // 68 of the 70 killed: two at 5 XP a tick are 600 ticks, against 1,140 for a reroll
        expect(until(view({ ...slow, slayerXp: 68 * 1500 }))).toBe(false);
        // 40 of the 68 shared with another player, at half the XP: two are left all the same
        const shared = view({ ...slow, slayerXp: 48 * 1500 });
        const gains = [...Array(28).fill(1500), ...Array(40).fill(750)];
        expect(until(shared)).toBe(true);
        expect(until({ ...shared, slayer: { ...shared.slayer!, gains } })).toBe(false);
        // every target taken: no rate at which the last two would ever come
        expect(until(view({ ...slow, crowd: { 'Abyssal demon': 0 }, slayerXp: 68 * 1500 }))).toBe(true);
    });

    test('no reroll again once one failed, and none for a task of Turael', () => {
        const until = phaseOf(chaeldar, 'fight').until!;
        const crowd = { 'Abyssal demon': 0, Goblin: 0, Nechryael: 0 };
        const missed = { 'reroll-missed:abyssal demons': 1, 'reroll-missed:abyssal demons@3': 1 };
        const o = { ...demons, crowd, counts: missed };
        expect(until(view({ ...o, ran: { 'slayer-assign': 3 } }))).toBe(false);
        // the next assignment is another try
        expect(until(view({ ...o, ran: { 'slayer-assign': 4 } }))).toBe(true);
        expect(until(view({ ...GOBLINS, crowd }))).toBe(false);
    });

    describe('rerolls for a crowd loosen no limit of the kind', () => {
        const { counts } = phaseOf(chaeldar, 'reroll');
        /** The counts after `n` rerolls, each made in the state `o` with `crowd` at the spots. */
        const after = (n: number, o: Opts, crowd: Record<string, number>, from: Record<string, number> = {}) => {
            const now = { ...from };
            for (let i = 0; i < n; i++)
                for (const k of counts!(ended('done'), view({ ...o, crowd, counts: { ...now } })))
                    now[k] = (now[k] ?? 0) + 1;
            return now;
        };
        const hounds: Opts = { ...OUT, task: 'Hellhounds', combat: 126, key: true, prayer: { points: 80, level: 89 } };
        const black: Opts = {
            ...OUT,
            task: 'Black demons',
            combat: 126,
            key: true,
            kills: 5,
            prayer: { points: 80, level: 89 },
        };
        const slugs: Opts = { ...OUT, task: 'Rockslugs', combat: 120, kills: 67, coins: 5000 };

        test.each([1, 2, 3])('after %i: two lost fights still park the Hellhounds', n => {
            const now = after(n, hounds, { Hellhound: 0 });
            expect(now).toEqual({});
            const lost = (times: number) =>
                chosen(chaeldar, view({ ...hounds, counts: { ...now, 'lost:hellhounds': times } }));
            expect(lost(1)).not.toBe('reroll');
            expect(lost(2)).toBe('reroll');
        });

        test.each([1, 2, 3])(
            'after %i: a spot that reached nothing is still parked, and only until its own reroll',
            n => {
                const now = after(n, black, { 'Black Demon': 0 });
                const parked = { ...now, 'parked:black demons': 1 };
                expect(chosen(chaeldar, view({ ...black, counts: now }))).not.toBe('reroll');
                expect(chosen(chaeldar, view({ ...black, counts: parked }))).toBe('reroll');
                // parked and crowded at once: the reroll answers the park, so the next assignment is tried again
                const both = after(1, black, { 'Black Demon': 0 }, parked);
                expect(both['rerolled-parked:black demons']).toBe(1);
                expect(chosen(chaeldar, view({ ...black, counts: both }))).not.toBe('reroll');
            },
        );

        test.each([1, 2, 3])('after %i: a slow task is still skipped, twice', n => {
            // few kills are no slow task, but a crowd rerolls them
            const now = after(n, { ...slugs, kills: 2 }, { Rockslug: 0 });
            expect(now).toEqual({});
            expect(chosen(chaeldar, view({ ...slugs, counts: now }))).toBe('reroll');
            const skipped = after(2, slugs, {}, now);
            expect(skipped).toEqual({ 'skipped:rockslugs': 2 });
            expect(chosen(chaeldar, view({ ...slugs, counts: skipped }))).not.toBe('reroll');
        });
    });

    test('another spot of the same task comes first; with both held, the first again and a reroll', () => {
        const spots = SLAYER_SPOTS.filter(s => s.key === 'blue dragons');
        const [adult, baby] = [spots.find(s => s.shield)!, spots.find(s => !s.shield)!];
        const o = { task: 'Blue dragons', combat: 126, worn: ['Dragonfire shield'], prayer: { points: 70, level: 80 } };
        expect(bestSpot(spots, view(o))).toBe(adult);
        expect(bestSpot(spots, view({ ...o, crowd: { [adult.target]: 0 } }))).toBe(baby);
        expect(bestSpot(spots, view({ ...o, crowd: { [adult.target]: 0, [baby.target]: 0 } }))).toBe(adult);
    });

    test('the Hellhounds have a second room, taken only once the first is held, and no reroll before it was tried', () => {
        const spots = SLAYER_SPOTS.filter(s => s.key === 'hellhounds');
        const [north, south] = [spots[0]!, spots[1]!];
        const o = { task: 'Hellhounds', combat: 126, key: true, prayer: { points: 80, level: 89 } };
        const at = (s: typeof north) => ({ at: [s.area.x, s.area.z] as [number, number] });
        const held = { [`Hellhound@${north.area.x}`]: 0 };
        expect(bestSpot(spots, view(o))).toBe(north);
        expect(bestSpot(spots, view({ ...o, crowd: held }))).toBe(south);
        expect(bestSpot(spots, view({ ...o, crowd: { Hellhound: 0 } }))).toBe(north);
        const { until, counts } = phaseOf(chaeldar, 'fight');
        expect(until!(view({ ...o, ...at(north), crowd: held }))).toBe(true);
        expect(until!(view({ ...o, ...at(south), crowd: held }))).toBe(false);
        // The respawn wait ends a run at a held spot before the gate does: parked only with nowhere left to go.
        const nothing = {
            status: 'failed',
            code: 'nothing-reached',
            reason: '',
            xpGained: {},
        } as unknown as TaskResult;
        const park = (crowd: Record<string, number>, s: typeof north) =>
            counts!(nothing, view({ ...o, ...at(s), crowd }))!.includes('parked:hellhounds');
        expect(park(held, north)).toBe(false);
        expect(park(held, south)).toBe(true);
        expect(park({ Hellhound: 0 }, north)).toBe(true);
        // A fight without a gain (lib/gain-watch.ts) is no matter of who holds which room: parked in either, at once.
        const parks = (crowd: Record<string, number>, s: typeof north) =>
            counts!(result('no-gain'), view({ ...o, ...at(s), crowd }))!.includes('parked:hellhounds');
        expect([parks({}, north), parks(held, north), parks(held, south)]).toEqual([true, true, true]);
    });

    test('from the held room the bot goes to the other: the public run ended there, no phase left to run (2026-12-23)', () => {
        const [north, south] = SLAYER_SPOTS.filter(s => s.key === 'hellhounds');
        const o = {
            task: 'Hellhounds',
            combat: 126,
            key: true,
            kills: 70,
            prayer: { points: 80, level: 89 },
            fish: 13,
        };
        const crowd = { [`Hellhound@${north!.area.x}`]: 0 };
        const inside = view({ ...o, crowd, at: [2871, 9841] });
        expect(chosen(chaeldar, inside)).toBe('next-room');
        expect(paramsOf(chaeldar, inside)).toMatchObject({
            area: { x: south!.area.x, z: south!.area.z },
            flick: 'Protect from Melee',
        });
        // out of the room (the south one overlaps it by a few tiles) the fight takes over, and is not ended
        for (const at of [[2871, 9833] as const, [2876, 9838] as const])
            expect(chosen(chaeldar, view({ ...o, crowd, at: [...at] })), at.join()).toBe('fight-sparse');
        // in the other room it ends at a kill too, with the next hound on the bot
        const there = { ...o, crowd, at: [2871, 9833] as [number, number], fighting: 'Hellhound' };
        const { until } = phaseOf(chaeldar, 'next-room');
        expect([0, 2].map(killed => until!(view({ ...there, killed })))).toEqual([true, false]);
        // with too few fish for a fight there, the bank first
        expect(chosen(chaeldar, view({ ...o, crowd, fish: 2, bankFish: 100, at: [2871, 9841] }))).toBe('restock');
    });

    test('from the tiles between the two Hellhound rooms it walks on, with no hound to be seen', async () => {
        const [north, south] = SLAYER_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
        // floor of the one way between them: still in the north room, 11 and 12 tiles from the middle of the south one
        for (const at of [
            [2871, 9835],
            [2868, 9836],
            [2860, 9836],
        ] as [number, number][]) {
            expect(off(north!, at)).toBeLessThanOrEqual(north!.radius);
            expect(off(south!, at)).toBeGreaterThan(south!.radius);
            const o: Opts = { task: 'Hellhounds', combat: 126, key: true, kills: 60, fish: 20, at };
            const v = view({ ...o, prayer: { points: 80, level: 89 }, crowd: { [`Hellhound@${north!.x}`]: 0 } });
            expect(chosen(chaeldar, v)).toBe('next-room');
            const there = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Slayer', 'Prayer']
                .reduce((w, name) => w.skill(name, 99), world())
                .inv('Lobster', 20, { id: 379 })
                .player({ at: { x: at[0], z: at[1] }, combatLevel: 126 });
            const r = await simulate(combatTask, {
                params: { ...paramsOf(chaeldar, v) },
                timeline: there
                    .series(40)
                    .map(w => ({ ...w, prayers: { ...w.prayers, prayerPoints: 80, prayerLevel: 89 } })),
                react: walking(),
                externalStop: s => (off(south!, [s.player!.worldX, s.player!.worldZ]) <= south!.radius ? 'in' : null),
            });
            expect(r.steps[0], at.join()).toBe('return-to-area');
            expect(r.result.reason).toContain('in');
            const { worldX, worldZ } = r.driver.state().player!;
            expect(off(south!, [worldX, worldZ]), at.join()).toBeLessThanOrEqual(south!.radius);
        }
    });

    test('every kind with two spots: from each of them, held, the bot is taken on to the other', () => {
        const spots = SLAYER_SPOTS.filter((s, _, all) => all.some(t => t !== s && t.key === s.key));
        expect([...new Set(spots.map(s => s.key))].sort()).toEqual(TWO_SPOT_KINDS);
        for (const s of spots) {
            const o: Opts = {
                task: s.key,
                combat: 126,
                slayer: 99,
                key: true,
                fish: 24,
                bankFish: 200,
                coins: 2_000,
                kills: 60,
                worn: s.key === 'blue dragons' ? ['Dragonfire shield'] : [],
                pack: s.key === 'monkeys' ? ['Magic shortbow', ['Iron arrow', 300]] : [],
                prayer: { points: 80, level: 89 },
                at: [s.area.x, s.area.z],
            };
            const v = view({ ...o, crowd: { [`${s.target}@${s.area.x}`]: 0 } });
            expect(bestSpot(SLAYER_SPOTS, view(o))!.key, s.key).toBe(s.key);
            expect(bestSpot(SLAYER_SPOTS, v)!.area, s.key).not.toBe(s.area);
            const p = pickPhase(chaeldar, v);
            expect(p?.name, `${s.key} from ${s.area.x},${s.area.z}`).toMatch(WAY_TO_NEXT);
        }
    });

    test('both rooms held and the reroll missed: fought in the first one, not walked to and fro', () => {
        const [north, south] = SLAYER_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
        const at = (area: { x: number; z: number }) =>
            view({
                task: 'Hellhounds',
                combat: 126,
                key: true,
                kills: 60,
                fish: 20,
                prayer: { points: 80, level: 89 },
                counts: { 'reroll-missed:hellhounds@0': 1 },
                crowd: { [`Hellhound@${north!.x}`]: 0, [`Hellhound@${south!.x}`]: 0 },
                at: [area.x, area.z],
            });
        expect(chosen(chaeldar, at(south!))).toBe('next-room');
        expect(paramsOf(chaeldar, at(south!))).toMatchObject({ area: { x: north!.x, z: north!.z } });
        expect(chosen(chaeldar, at(north!))).toBe('fight-sparse');
    });

    test('whatever ends a fight at a spot, some phase goes on from there', () => {
        {
            const spots = SLAYER_SPOTS;
            for (const s of spots) {
                const held = { [`${s.target}@${s.area.x}`]: 0 };
                const slow = { ran: { fight: 1 }, slayerXp: 100, made: { ticks: 1500 } };
                const others = Object.fromEntries(
                    spots.filter(t => t.key === s.key).map(t => [`${t.target}@${t.area.x}`, 0]),
                );
                for (const [why, over] of Object.entries({
                    held: { crowd: held },
                    all: { crowd: others },
                    slow,
                    both: { ...slow, crowd: held },
                }))
                    for (const fish of [2, 5, 9, 20]) {
                        const v = view({
                            task: s.key,
                            combat: 126,
                            slayer: 99,
                            key: true,
                            pip: true,
                            kills: 60,
                            fish,
                            bankFish: 200,
                            bankCoins: 50_000,
                            coins: 2_000,
                            prayer: { points: 80, level: 89 },
                            at: [s.area.x, s.area.z],
                            level: s.area.level ?? 0,
                            ...over,
                        });
                        const at = `${s.key} (${s.target}) ${why}, ${fish} fish`;
                        const unmet = Object.entries(chaeldar.requires ?? {}).filter(([, holds]) => !holds(v));
                        if (unmet.length === 0) expect(chosen(chaeldar, v), at).toBeDefined();
                    }
            }
        }
    });

    describe('played: two Hellhound rooms that others hold', () => {
        const [north, south] = SLAYER_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
        const NOW = Date.now();
        /** Each room holds a hound: `held` by another player, else free. The bot starts in the north one, taken before; `worked`: in this task. */
        const inTurn = async (southHeld: boolean, worked: boolean) => {
            const key = paceOf(SLAYER_SPOTS.find(s => s.area === north)!).key;
            const taken = { why: 'taken' as const, measured: 0, planned: 15.7, ticks: 100, others: 1, at: NOW };
            const record: PaceRecord = {
                spots: worked ? { [key]: { slices: [], quiet: { ticks: 0, taken: 0 }, most: 1 } } : {},
                crowds: { [key]: taken },
            };
            // a new task forgets who was seen at work where; the gem only repeats the one there is
            const told = worked ? "You're assigned to kill hellhounds; only 60 more to go." : assigned('Hellhounds');
            const fight = scripted('fight', t =>
                southHeld || t < 30 ? undefined : scriptedEnd({ done: 'killed one' }, 'xp'),
            );
            const tasks: Record<string, Phase['task']> = {
                'next-room': scripted('next-room', () => scriptedEnd({ done: 'walked' }, 'walk')),
                'fight-sparse': fight,
                reroll: scripted('swap', () => scriptedEnd({ done: 'swapped' }, 'swap')),
            };
            const phases = chaeldar.phases.map((p): Phase =>
                tasks[p.name] ? { ...p, task: tasks[p.name]!, params: {} } : { ...p, when: () => false },
            );
            const gem = planPhase(waitTask, { ticks: 1 }, { name: 'gem', when: v => v.slayer === undefined });
            const start = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Slayer', 'Prayer', 'Magic', 'Ranged']
                .reduce((w, name) => w.skill(name, 99), world())
                .inv('Lobster', 24, { id: 379 })
                .inv('Dusty key', 1, { id: 1590 })
                .player({ at: { x: north!.x, z: north!.z }, combatLevel: 126 })
                .npc('Hellhound', north!.x + 2, north!.z, { inCombat: true })
                .npc('Hellhound', south!.x + 2, south!.z, { inCombat: southHeld })
                .otherPlayer('A', 2, { x: north!.x + 3, z: north!.z });
            const all = southHeld ? start.otherPlayer('B', 3, { x: south!.x + 3, z: south!.z }) : start;
            let inNorth = true;
            const r = await simulatePlan(
                definePlan({
                    name: 'two-rooms',
                    phases: [gem, ...phases],
                    until: v => v.slayer?.key === 'bats' || (v.timesDone('fight-sparse') > 0 && !southHeld),
                }),
                {
                    timeline: all.series(1500, (w, i) => (i === 1 ? w.message(told) : w)),
                    ...NO_RAILS,
                    pace: { kept: () => record, write: () => {} },
                    react: (a, s) => {
                        if (a.reason === 'walk') {
                            inNorth = !inNorth;
                            const to = inNorth ? north! : south!;
                            return now => ({
                                ...now,
                                player: { ...now.player!, worldX: to.x, worldZ: to.z },
                            });
                        }
                        if (a.reason === 'swap') {
                            const bats = world(s).message(assigned('Bats')).build().gameMessages.slice(-1);
                            return now => ({ ...now, gameMessages: [...now.gameMessages, ...bats] });
                        }
                        if (a.reason === 'xp')
                            return now => ({
                                ...now,
                                skills: now.skills.map(k => ({ ...k, experience: k.experience + 1 })),
                            });
                        return consume(a, s);
                    },
                },
            );
            expect(r.result.reason).toBe('plan until met');
            return r.runs.map(x => x.phase).filter(p => p !== 'gem');
        };

        test('the second one free: it walks there and fights', async () => {
            expect(await inTurn(false, true)).toEqual(['next-room', 'fight-sparse']);
        });

        test('the second one held too: the task is swapped, with no way back to a room left in this task', async () => {
            expect(await inTurn(true, true)).toEqual(['next-room', 'fight-sparse', 'reroll']);
        });

        test('the first one held in an earlier task: walked to once more, then swapped, not to and fro', async () => {
            expect(await inTurn(true, false)).toEqual(['next-room', 'fight-sparse', 'next-room', 'reroll']);
        });
    });

    describe('the players counted at a spot before the walk (world feed)', () => {
        const hounds = { task: 'Hellhounds', combat: 126, key: true, kills: 60, prayer: { points: 80, level: 89 } };
        const rooms = SLAYER_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
        const [north, south] = [rooms[0]!, rooms[1]!];
        const pick = (o: Opts) => chosen(chaeldar, view({ ...hounds, ...OUT, ...o }));
        const feed = (n: number, s: number) => ({ feed: { [north.x]: n, [south.x]: s } });
        const roomOf = (o: Opts) => bestSpot(SLAYER_SPOTS, view({ ...hounds, ...OUT, ...o }))!.area.x;

        test('no feed, an empty spot and a few players there leave every choice as it is', () => {
            const without = pick({})!;
            expect(without).not.toBe('reroll');
            for (const f of [feed(0, 0), feed(1, 0), feed(2, 9)]) {
                expect(pick(f)).toBe(without);
                expect(roomOf(f)).toBe(north.x);
            }
        });

        test('a crowd in the first room sends the bot to the second, one in both to Turael, and the log says why', () => {
            expect(roomOf(feed(8, 0))).toBe(south.x);
            expect(pick(feed(8, 0))).not.toBe('reroll');
            expect(pick(feed(9, 6))).toBe('reroll');
            const { note } = paramsOf(chaeldar, view({ ...hounds, ...OUT, ...feed(9, 6) }));
            // it loosens no limit of the kind either
            const v = view({ ...hounds, ...OUT, ...feed(9, 6) });
            expect(phaseOf(chaeldar, 'reroll').counts!(ended('done'), v)).toEqual([]);
            expect(note).toContain(
                '[slayer-crowded] hellhounds: 9.0 players at its 8 spawns by the world feed (30 s old)',
            );
        });

        test('Basilisks with their herbs are fought among six others, as alone, and swapped among more', () => {
            const o = { ...hounds, task: 'Basilisks', kills: 69, bankItems: { 'Mirror shield': 1 }, ...OUT };
            const x = SLAYER_SPOTS.find(s => s.key === 'basilisks')!.area.x;
            const among = (players: number) => chosen(chaeldar, view({ ...o, feed: { [x]: players } }));
            const alone = chosen(chaeldar, view(o));
            expect(alone).not.toBe('reroll');
            for (const players of [0, 5.6, 6.6]) expect(among(players), `${players}`).toBe(alone!);
            for (const players of [7.2, 10]) expect(among(players), `${players}`).toBe('reroll');
        });

        test('a player or two at the adult dragons do not send the bot to the babies', () => {
            const spots = SLAYER_SPOTS.filter(s => s.key === 'blue dragons');
            const o = { task: 'Blue dragons', combat: 126, worn: ['Dragonfire shield'], kills: 60 };
            const [adult, baby] = [spots.find(s => s.shield)!, spots.find(s => !s.shield)!];
            const counted = { [adult.area.x]: 2, [baby.area.x]: 0 };
            const v = view({ ...o, prayer: { points: 70, level: 80 }, feed: counted });
            expect(bestSpot(spots, v)).toBe(adult);
        });

        test('once at the spot, or once it has worked there, the bot goes by what it sees', () => {
            const at = { at: [north.x, north.z] as [number, number] };
            expect(pick({ ...feed(9, 9), ...at })).not.toBe('reroll');
            const worked = { ...feed(9, 9), worked: [`Hellhound@${north.x}`] };
            expect(pick(worked)).not.toBe('reroll');
            // begun in the second room: a first room that has emptied since does not call it back
            expect(roomOf({ ...feed(0, 9), worked: [`Hellhound@${south.x}`] })).toBe(south.x);
        });

        test('with the way in paid the bot is not turned round: in the dungeon, on the island, in Morytania', () => {
            // [task, area x of the spot, on the way outside, just inside]
            const cases: [Opts, number, [number, number]][] = [
                [{ ...hounds, feed: { [north.x]: 9, [south.x]: 9 } }, north.x, [2884, 9797]],
                [{ task: 'Fire giants', kills: 60 }, 2661, [2710, 9564]],
                [{ task: 'Fire giants', kills: 60 }, 2661, [2760, 3178]],
                [{ task: 'Nechryael', kills: 60, slayer: 90 }, 3440, [3425, 3556]],
                [{ task: 'Kurask', kills: 60, slayer: 90, pack: ['Leaf-bladed spear'] }, 2698, [2800, 10000]],
            ];
            for (const [task, x, inside] of cases) {
                const o = { combat: 126, prayer: { points: 80, level: 89 }, feed: { [x]: 60 }, ...task };
                const parkedAt = (at: [number, number]) => crowdNote({ ...o, at });
                expect(parkedAt([3094, 3491]), `${task.task} outside`).toContain('by the world feed');
                expect(parkedAt(inside), `${task.task} at ${inside.join()}`).toBeUndefined();
                // Nor for a crowd met there in an earlier task, whether the count has risen since or gone stale.
                const target = SLAYER_SPOTS.find(s => s.area.x === x)!.target;
                for (const counted of [{ [x]: 60, [south.x]: 60 }, undefined]) {
                    const met = { ...o, feed: counted, crowd: { [target]: 0 } };
                    expect(chosen(chaeldar, view({ ...met, at: [3094, 3491] })), `${task.task} met`).toBe('reroll');
                    expect(crowdNote({ ...met, at: inside }), `${task.task} met, inside`).toBeUndefined();
                    const goesOn = chosen(chaeldar, view({ ...o, feed: undefined, at: inside }));
                    expect(chosen(chaeldar, view({ ...met, at: inside })), `${task.task} goes on`).toBe(goesOn!);
                }
            }
            // and to the other room only while that is in the same dungeon
            expect(roomOf({ ...feed(8, 0), at: [2884, 9797] })).toBe(south.x);
        });

        test('few in the room now: a crowd found there in an earlier task has gone', () => {
            const crowd = { [`Hellhound@${north.x}`]: 0, [`Hellhound@${south.x}`]: 0 };
            expect(pick({ crowd })).toBe('reroll');
            expect(roomOf({ crowd, ...feed(1, 9) })).toBe(north.x);
            expect(pick({ crowd, ...feed(1, 9) })).not.toBe('reroll');
            expect(pick({ crowd, ...feed(9, 9) })).toBe('reroll');
            // found in this task, it stands: the bot has seen it
            const worked = [`Hellhound@${north.x}`, `Hellhound@${south.x}`];
            expect(pick({ crowd, worked, ...feed(1, 1) })).toBe('reroll');
        });

        test('few kills left, a reroll that failed, or a task of Turael: no reroll for a count', () => {
            expect(pick({ ...feed(9, 9), kills: 2 })).not.toBe('reroll');
            expect(pick({ ...feed(9, 9), counts: { 'reroll-missed:hellhounds@0': 1 } })).not.toBe('reroll');
            expect(chosen(chaeldar, view({ ...GOBLINS, feed: { 3000: 50 } }))).toBe(chosen(chaeldar, view(GOBLINS))!);
        });

        test("each spot's spawns are those of the server's maps in its area", () => {
            const content = join(REPO_ROOT, 'server/content');
            const ids = new Map(
                [...readFileSync(join(content, 'pack/npc.pack'), 'utf8').matchAll(/^(\d+)=(\w+)$/gm)].map(m => [
                    m[1]!,
                    m[2]!,
                ]),
            );
            const npcs = new Map<string, { name: string; respawn: number }>();
            for (const file of new Bun.Glob('scripts/**/*.npc').scanSync(content))
                for (const block of readFileSync(join(content, file), 'utf8').split(/\n(?=\[)/)) {
                    const id = /^\[(\w+)\]/m.exec(block)?.[1];
                    const name = /^name=(.*)$/m.exec(block)?.[1]?.trim();
                    // 100 is the server's default (NpcType.ts)
                    if (id && name)
                        npcs.set(id, { name, respawn: Number(/^respawnrate=(\d+)/m.exec(block)?.[1] ?? 100) });
                }
            const counted = ALL_SPOTS.filter(s => s.spawns);
            expect(counted.length).toBe(SLAYER_CROWD_AREAS.length);
            for (const { area, target, spawns } of counted) {
                const found: number[] = [];
                for (let mx = (area.x - area.radius) >> 6; mx <= (area.x + area.radius) >> 6; mx++)
                    for (let mz = (area.z - area.radius) >> 6; mz <= (area.z + area.radius) >> 6; mz++) {
                        const path = join(content, `maps/m${mx}_${mz}.jm2`);
                        const rows = existsSync(path)
                            ? readFileSync(path, 'utf8').split(/^==== NPC ====$/m)[1]
                            : undefined;
                        for (const m of (rows?.split(/^====/m)[0] ?? '').matchAll(/^(\d) (\d+) (\d+): (\d+)/gm)) {
                            const npc = npcs.get(ids.get(m[4]!) ?? '');
                            const p = { x: mx * 64 + Number(m[2]), z: mz * 64 + Number(m[3]) };
                            if (npc?.name === target && Number(m[1]) === (area.level ?? 0) && inArea(area, p))
                                found.push(npc.respawn);
                        }
                    }
                expect({ target, count: found.length, respawn: [...new Set(found)] }).toEqual({
                    target,
                    count: spawns!.count,
                    respawn: [spawns!.respawn],
                });
            }
        });
    });

    test('each Hellhound spawn is in one room only', () => {
        const [north, south] = SLAYER_SPOTS.filter(s => s.key === 'hellhounds').map(s => s.area);
        const map = readFileSync(join(REPO_ROOT, 'server/content/maps/m44_153.jm2'), 'utf8');
        const id = /^(\d+)=hellhound$/m.exec(readFileSync(join(REPO_ROOT, 'server/content/pack/npc.pack'), 'utf8'))![1];
        const spawns = [...map.matchAll(new RegExp(`^0 (\\d+) (\\d+): ${id}$`, 'gm'))].map(m => ({
            x: 44 * 64 + Number(m[1]),
            z: 153 * 64 + Number(m[2]),
        }));
        const inNorth = spawns.filter(p => inArea(north, p));
        const inSouth = spawns.filter(p => inArea(south, p));
        expect([inNorth.length, inSouth.length]).toEqual([8, 5]);
        expect(spawns.filter(p => inNorth.includes(p) === inSouth.includes(p))).toEqual([]);
    });

    test('a slow spot is left for another only when the kills left cost more there than the way', () => {
        const [zoo, karamja] = SLAYER_SPOTS.filter(s => s.key === 'monkeys');
        const crowd = { [`Monkey@${zoo!.area.x}`]: 1.5 };
        const o = { task: 'Monkeys', combat: 126, at: [zoo!.area.x, zoo!.area.z] as [number, number], crowd };
        const best = (kills: number, more: Partial<Opts> = {}) =>
            bestSpot([zoo!, karamja!], view({ ...o, kills, ...more }));
        expect(best(12)).toBe(zoo!);
        expect(best(40)).toBe(karamja!);
        // from elsewhere the way is walked in any case, and nothing at all is no rate to finish at
        expect(best(12, { at: [3094, 3492] })).toBe(karamja!);
        expect(best(12, { crowd: { [`Monkey@${zoo!.area.x}`]: 0 } })).toBe(karamja!);
    });

    test('every kind that is rerolled or has a second spot has the XP of its kill, 10 for each Hitpoint', () => {
        const kinds = new Map<string, number>();
        for (const s of ALL_SPOTS) kinds.set(s.key, (kinds.get(s.key) ?? 0) + 1);
        const wanted = ALL_SPOTS.filter(
            s => !TURAEL_KINDS.includes(s.key) || SLAYER_SPOTS.filter(t => t.key === s.key).length > 1,
        );
        for (const s of wanted) expect(killXp(s.kind ?? s.key), s.key).toBeGreaterThan(0);
        // one kill to go is never worth a reroll
        const last = { task: 'Bloodveld', kills: 1, slayer: 99, combat: 126, crowd: { Bloodveld: 2 } };
        const spot = spotOfKey('bloodveld');
        const v = view({
            ...last,
            at: [spot.area.x, spot.area.z],
            ...(spot.area.level !== undefined && { level: spot.area.level }),
        });
        expect(phaseOf(chaeldar, 'fight').until!(v)).toBe(false);
    });

    test('the ticks a slow spot may lose are what a reroll costs, its own XP taken off', () => {
        const cost = REROLL_TICKS + TURAEL_TASK.ticks - TURAEL_TASK.xp / REFERENCE_XP_PER_TICK.bones;
        expect(Math.abs(LOST_TICKS - cost)).toBeLessThan(50);
    });

    test('an attacker on the bot is fought before the spot is left', () => {
        const v = view({ ...demons, crowd: { 'Abyssal demon': 0 }, fighting: 'Abyssal demon' });
        expect(phaseOf(chaeldar, 'fight').until!(v)).toBe(false);
    });

    test('every spot has a key of its own and a pace', () => {
        const paces = [...new Set(ALL_SPOTS)].map(paceOf);
        for (const p of paces) expect(plannedRate(p), p.key).toBeGreaterThan(0);
        const keys = SLAYER_SPOTS.map(s => paceOf(s).key);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

test('the plan is a few phases, not one per monster: at most 55, each with its own name', () => {
    expect(chaeldar.phases.length).toBeLessThanOrEqual(55);
    expect(new Set(chaeldar.phases.map(x => x.name)).size).toBe(chaeldar.phases.length);
});

describe('choosing the phase', () => {
    test('a task not known is read from the gem, then asked of the master, with the gem bought first when there is none', () => {
        expect(chosen(chaeldar, view({}))).toBe('slayer-check');
        expect(chosen(chaeldar, view({ task: undefined, ran: { 'slayer-check': 1 } }))).not.toBe('slayer-check');
        // A read cut short (a hit closes the gem's dialog) is asked again.
        const cut = view({ ran: { 'slayer-check': 1 }, last: { phase: 'slayer-check', status: 'failed' } });
        expect(chosen(chaeldar, cut)).toBe('slayer-check');
        expect(chosen(chaeldar, view({ task: null }))).toBe('slayer-assign');
        expect(chosen(chaeldar, view({ gem: false, coins: 100 }))).toBe('slayer-gem');
        expect(chosen(chaeldar, view({ gem: false, coins: 0, bankCoins: 500 }))).toBe('gem-coins');
    });

    test('a banked gem is fetched before one is bought, and a last coin buys one', () => {
        const banked = { gem: false, coins: 100, bankItems: { 'Enchanted gem': 1 } };
        expect(chosen(chaeldar, view({ ...banked, pack: ['Dramen staff'] }))).toBe('wield-dramen');
        const inside = { at: [3153, 9578] as [number, number], worn: ['Dramen staff'] };
        expect(chosen(chaeldar, view({ ...inside, ...banked }))).toBe('gem-coins');
        expect(chosen(chaeldar, view({ ...inside, ...banked, coins: 0, bankCoins: 0 }))).toBe('gem-coins');
        // the trip found none: bought after all
        expect(chosen(chaeldar, view({ ...inside, ...banked, ran: { 'gem-coins': 1 } }))).toBe('slayer-gem');
        expect(chosen(chaeldar, view({ ...inside, gem: false, coins: 1 }))).toBe('slayer-gem');
    });

    test('refused a new task with neither gem nor coin anywhere, the plan ends at once and says so', () => {
        const [, holds] = Object.entries(chaeldar.requires!).find(([need]) => need.includes('coin to buy one'))!;
        const refused = { phase: 'slayer-assign', status: 'failed', code: 'task-active' } as const;
        const broke = { gem: false, coins: 0, bankCoins: 0 };
        expect(holds(view({ ...broke, last: refused }))).toBe(false);
        // the first ask tells whether a task is live at all
        expect(holds(view(broke))).toBe(true);
        expect(holds(view({ ...broke, coins: 1, last: refused }))).toBe(true);
        expect(holds(view({ ...broke, bankCoins: 25, last: refused }))).toBe(true);
        expect(holds(view({ ...broke, bankItems: { 'Enchanted gem': 1 }, last: refused }))).toBe(true);
    });

    test('the gem check skips a rest at low HP only with a bank in view', () => {
        const bare = view({});
        const seeing = (w: ReturnType<typeof world>) => ({
            ...bare,
            state: { ...bare.state, nearbyLocs: w.build().nearbyLocs },
        });
        const away = seeing(world());
        const beside = seeing(world().loc('Bank booth', 3100, 3490, { options: ['Bank'] }));
        expect(paramsOf(chaeldar, away)).toMatchObject({ mode: 'check', bankBeside: false });
        expect(paramsOf(chaeldar, beside)).toMatchObject({ mode: 'check', bankBeside: true });
    });

    test('a task with a spot is fought with the params its spot and the view give', () => {
        const p = paramsOf(chaeldar, view({ ...GOBLINS, levels: { Attack: 99 } }));
        expect(chosen(chaeldar, view(GOBLINS))).toBe('fight');
        expect(p).toMatchObject({
            target: 'Goblin',
            skill: 'Strength',
            area: spotOfKey('goblins').area,
            stopOnTaskComplete: true,
        });
        expect(p).not.toHaveProperty('flick');
    });

    test('big bones are buried until Prayer 99, and left after', () => {
        for (const [level, buries] of [
            [98, true],
            [99, false],
        ] as const) {
            const v = view({ ...BLOODVELD_THERE, prayer: { points: 40, level } });
            expect(paramsOf(chaeldar, v).buryBones).toBe(buries);
            // Plain Bones cost more ticks than their Prayer XP saves.
            expect(paramsOf(chaeldar, v)).toMatchObject({
                bones: ['Big bones', 'Babydragon bones', 'Dragon bones'],
                boneSlot: true,
            });
        }
    });

    test('the melee skill is Attack to 60, Strength to 99, then Attack, then Defence; all three at 99 still fights', () => {
        expect(skill({ Attack: 59, Strength: 1 })).toBe('Attack');
        expect(skill({ Attack: 60, Strength: 98 })).toBe('Strength');
        expect(skill({ Attack: 86, Strength: 85 })).toBe('Strength');
        expect(skill({ Attack: 98, Strength: 99 })).toBe('Attack');
        expect(skill({ Attack: 99 })).toBe('Strength');
        expect(skill({ Attack: 99, Strength: 99 })).toBe('Defence');
        expect(skill({ Attack: 99, Strength: 99, Defence: 99 })).toBe('Strength');
    });

    test('the protection prayer of the monster style is flicked when the bot has the level and a point', () => {
        const on = { prayer: { points: 40 }, ...TOWER };
        // The set flicks together, protection first; Ultimate Strength needs Prayer 31.
        const set = ['Protect from Melee', 'Ultimate Strength'];
        expect(flick('Bloodveld', on)).toMatchObject({ flick: 'Protect from Melee', prayers: set });
        expect(flick('Infernal Mages', on)).toMatchObject({ flick: 'Protect from Magic' });
        expect(flick('Bloodveld', { ...on, prayer: { points: 40, level: 43 } })).toMatchObject({ prayers: set });
        expect(flick('Bloodveld', { ...on, prayer: { points: 0 } })).not.toHaveProperty('flick');
        expect(flick('Bloodveld', { ...on, prayer: { points: 40, level: 30 } })).not.toHaveProperty('flick');
    });

    test('under the level of the protection the attack prayers are flicked alone', () => {
        expect(veldFlick({ points: 40, level: 42 })).toMatchObject({
            flick: 'Ultimate Strength',
            prayers: ['Ultimate Strength', 'Incredible Reflexes'],
        });
        expect(veldFlick({ points: 0, level: 42 })).not.toHaveProperty('prayers');
        expect(veldFlick({ points: 40, level: 33 })).toMatchObject({ prayers: ['Ultimate Strength'] });
        expect(veldFlick({ points: 40, level: 30 })).not.toHaveProperty('flick');
    });

    test('among the specters, which no protection stops, the attack prayers are flicked', () => {
        // fought once its two swaps are used up (yield.ts)
        const counts = { 'skipped:aberrant specters': 2 };
        const fight = view({
            ...TOWER,
            task: 'Aberrant Specters',
            prayer: { points: 80, level: 89 },
            pack: ['Nose peg'],
            combat: 124,
            fish: 17,
            counts,
        });
        expect(chosen(chaeldar, fight)).toBe('fight');
        expect(paramsOf(chaeldar, fight)).toMatchObject({
            flick: 'Ultimate Strength',
            prayers: ['Ultimate Strength', 'Incredible Reflexes'],
        });
    });

    test('herbs are picked up where they drop, and only there', () => {
        expect(
            paramsOf(chaeldar, view({ task: 'Basilisks', pack: ['Mirror shield'], combat: 126, at: [2742, 10009] })),
        ).toMatchObject({
            loot: SLAYER_LOOT.basilisks,
        });
        expect(SLAYER_LOOT.basilisks).toEqual(['Herb', 'Coins', 'Nature rune', 'Law rune', 'Water rune']);
        expect(paramsOf(chaeldar, view(GOBLINS))).toMatchObject({
            loot: [],
            lootNear: ['Nature talisman', ...RUNECRAFT_LOOT],
        });
    });

    test('with too few fish the restock is at the spot bank, with the spot bank as its area', () => {
        const v = view({ ...GOBLINS, fish: 1, bankFish: 40, at: [3000, 3208] });
        expect(chosen(chaeldar, v)).toBe('restock');
        expect(paramsOf(chaeldar, v)).toMatchObject({ area: { level: 0 } });
        // Draynor's bank, not Zanaris's (a Chaeldar task is live and the bot is far from her).
        expect((paramsOf(chaeldar, v).area as { x: number }).x).toBeLessThan(3200);
    });

    test('a task with no spot is rerolled at Turael, unless it is one of his kinds', () => {
        expect(chosen(chaeldar, view({ task: 'Steel Dragons', combat: 120 }))).toBe('reroll');
        expect(chosen(chaeldar, view({ task: 'Iron Dragons', combat: 120 }))).toBe('reroll');
        // A task whose floor the bot is under is rerolled too (the Brimhaven spots are fought from combat 90 and 100).
        expect(chosen(chaeldar, view({ task: 'Greater Demons', combat: 95 }))).toBe('reroll');
        // Not rerolled with too few fish to walk on.
        expect(chosen(chaeldar, view({ task: 'Bronze Dragons', combat: 120, fish: 2, bankFish: 0 }))).not.toBe(
            'reroll',
        );
    });

    test('every kind Turael hands out has a spot the Chaeldar plan fights: a reroll can never land on one it would be stuck with', () => {
        const spotKeys = new Set(SLAYER_SPOTS.map(s => s.key));
        for (const kind of TURAEL_KINDS) expect(spotKeys.has(kind), kind).toBe(true);
        // Dogs, which only a few plain monsters count: fought in East Ardougne.
        expect(spotOfKey('dogs').target).toBe('Guard dog');
    });

    test('Monkeys has a spot on Karamja (the boat from Port Sarim, then the road by the volcano)', () => {
        expect(spotOfKey('monkeys')).toMatchObject({ target: 'Monkey', isle: KARAMJA });
        expect(chaeldar.requires![TASK_REQUIREMENT]!(view({ task: 'Monkeys', combat: 120 }))).toBe(true);
    });

    test('an account Chaeldar takes no task from is told what it lacks, before any phase', () => {
        expect(endsOn(chaeldar, view({ combat: 69 }))).toEqual(['combat level 70+']);
        const noCity = { ...view({ combat: 70 }), questDone: () => false } as PlanView;
        expect(endsOn(chaeldar, noCity)).toEqual(['Lost City done']);
        expect(endsOn(chaeldar, view({ combat: 70 }))).toEqual([]);
    });
});

const kebabDemons = (hp: number, fish: number, o: Opts = {}) =>
    view({
        task: 'Black Demons',
        combat: 120,
        key: true,
        fish: 0,
        bankFish: fish,
        bankItems: { Kebab: 100 },
        pack: [['Kebab', 20]],
        levels: { Hitpoints: hp },
        ...o,
    });
/** The log line of a reroll made for a crowd. */
const crowdNote = (o: Opts) => slayerRules().crowdNoteOf(view(o));
const kebabReady = (key: string, v: PlanView) => slayerRules().ready(spotOfKey(key), v);

/** The food healing at a bank leaves ten of. */
const tripFoods = (v: PlanView) =>
    tripNeeds(v)
        .filter(n => n.count! >= 10)
        .map(n => n.item);

describe('kebabs as the only food', () => {
    test('enough against a hit of a fifth of the Hitpoints level or less', () => {
        expect(kebabReady('black demons', kebabDemons(99, 0))).toBe(true);
        expect(chosen(chaeldar, kebabDemons(99, 0))).not.toBe('reroll');
    });

    test('a harder hit wants the fish the spot fights on, else the task is rerolled', () => {
        expect(kebabReady('black demons', kebabDemons(70, 0))).toBe(false);
        expect(chosen(chaeldar, kebabDemons(70, 0))).toBe('reroll');
        expect(kebabReady('black demons', kebabDemons(70, 9))).toBe(false);
        expect(kebabReady('black demons', kebabDemons(70, 10))).toBe(true);
        expect(
            kebabReady(
                'black demons',
                kebabDemons(70, 4, {
                    pack: [
                        ['Lobster', 6],
                        ['Kebab', 20],
                    ],
                }),
            ),
        ).toBe(true);
        // a bank never seen counts as enough
        expect(kebabReady('black demons', kebabDemons(70, 0, { bankFish: undefined, bankItems: undefined }))).toBe(
            true,
        );
    });

    test('with no kebab held or banked the fish count is left to the food checks', () => {
        expect(kebabReady('black demons', kebabDemons(70, 3, { pack: [], bankItems: undefined }))).toBe(true);
    });

    test('never at the specters, whatever the Hitpoints', () => {
        // The task is fought once its two swaps are used up (yield.ts).
        const counts = { 'skipped:aberrant specters': 2 };
        const specters = (fish: number) =>
            kebabDemons(99, fish, {
                task: 'Aberrant Specters',
                ...TOWER,
                pack: [['Kebab', 20], 'Nose peg'],
                counts,
            });
        expect(kebabReady('aberrant specters', specters(14))).toBe(true);
        expect(kebabReady('aberrant specters', specters(0))).toBe(false);
        expect(chosen(chaeldar, specters(0))).not.toMatch(/fight/);
        const outside = kebabDemons(99, 0, {
            task: 'Aberrant Specters',
            pip: true,
            pack: [['Kebab', 20], 'Nose peg'],
        });
        expect(chosen(chaeldar, outside)).toBe('reroll');
    });

    test('healing at a bank leaves the fish such a spot wants, for which kebabs do not stand in', () => {
        for (const fish of [4, 40]) expect(tripFoods(kebabDemons(70, fish))).toContainEqual(foodOf(1));
        expect(tripFoods(kebabDemons(99, 40))).toEqual([foodOf()]);
        expect(chaeldar.healAtBank).toEqual({ leave: expect.any(Function) });
    });

    test('a Turael kind, which cannot be rerolled, takes kebabs whatever it hits', () => {
        expect(slayerRules().ready(spotOfKey('scorpions'), kebabDemons(10, 0))).toBe(true);
    });
});

/** At 70 Hitpoints a black demon's 16 is over a fifth: the spot fights on 10 fish. */
const kebabStockView = (lobsters: number, kebabs: number, banked: number, hp = 70, o: Opts = {}) =>
    kebabDemons(hp, banked, {
        pack: [...(lobsters ? [['Lobster', lobsters] as [string, number]] : []), ['Kebab', kebabs]],
        ...o,
    });
const atDemons = { at: [2861, 9775] as [number, number] };
const demonFightSpent = (v: PlanView) => phaseOf(chaeldar, 'fight-sparse').until!(v);
const kebabRerollNote = 'rerolled black demons: kebabs only, under 10 fish for a monster they are not food enough for';

describe('kebabs at a spot they are not food enough for: the food count', () => {
    test('a pack of kebabs with fish banked restocks before it fights', () => {
        expect(chosen(chaeldar, kebabStockView(0, 20, 40))).toBe('restock');
        expect(chosen(chaeldar, kebabStockView(0, 20, 40, 70, atDemons))).toBe('restock');
        expect(chosen(chaeldar, kebabStockView(10, 10, 40, 70, atDemons))).toBe('fight-sparse');
    });

    test('the fight is left once the pack fish fall under the minimum, kebabs held or not', () => {
        expect(demonFightSpent(kebabStockView(10, 15, 40, 70, atDemons))).toBe(false);
        expect(demonFightSpent(kebabStockView(9, 15, 40, 70, atDemons))).toBe(true);
        // and once pack and bank together are too few
        expect(demonFightSpent(kebabStockView(9, 15, 0, 70, atDemons))).toBe(true);
    });

    test('with too few fish anywhere the task is rerolled, saying why, on whatever food there is', () => {
        for (const v of [kebabStockView(0, 20, 0), kebabStockView(9, 5, 0)]) {
            expect(chosen(chaeldar, v)).toBe('reroll');
            expect(paramsOf(chaeldar, v).note).toBe(kebabRerollNote);
        }
        // kebabs still in the bank: one restock for the walk, then the reroll
        const empty = kebabDemons(70, 0, { pack: [] });
        expect(chosen(chaeldar, empty)).toBe('restock');
        expect(chosen(chaeldar, kebabStockView(0, 20, 0, 70, { last: { phase: 'restock', status: 'done' } }))).toBe(
            'reroll',
        );
    });

    test("Death Plateau's Trout are no food while it is not done, other banked fish are", () => {
        for (const [bankItems, noDeath, food] of [
            [{ Trout: 10 }, true, false],
            [{ Trout: 11 }, true, true],
            [{ Tuna: 10 }, true, true],
            [{ Trout: 10 }, false, true],
        ] as [Record<string, number>, boolean, boolean][])
            expect(bankHasFood(view({ fish: 0, bankFish: 0, bankItems, noDeath }))).toBe(food);
    });

    test('where kebabs are food enough, and with fish alone, the count is as before', () => {
        expect(demonFightSpent(kebabStockView(0, 15, 0, 99, atDemons))).toBe(false);
        expect(chosen(chaeldar, kebabStockView(0, 20, 0, 99, atDemons))).toBe('fight-sparse');
        const fishOnly = (n: number) =>
            kebabDemons(70, 0, { ...atDemons, pack: [['Lobster', n]], bankItems: undefined });
        expect(demonFightSpent(fishOnly(10))).toBe(false);
        expect(demonFightSpent(fishOnly(9))).toBe(true);
        expect(chosen(chaeldar, fishOnly(10))).toBe('fight-sparse');
    });
});

describe('after a lost fight', () => {
    const lost = { counts: { lost: 1, 'lost:goblins': 1 } };

    test('the bot flees the attacker, rests, refills, and only then fights again', () => {
        const fighting = {
            fighting: 'Goblin',
            fish: 8,
            bankFish: 40,
            last: { phase: 'fight', status: 'failed' as const, code: 'losing-fight' },
        };
        expect(phaseNames({ ...lost, ...fighting })).toBe('flee');
        // Out of combat: rest until HP is high, with fish in the pack.
        expect(phaseNames({ ...lost, fish: 8, bankFish: 40, hp: [30, 100] })).toBe('rest-lost');
        // Rested (or too far gone to rest: the rest is single-shot per loss): the restock refills even with fish enough.
        expect(phaseNames({ ...lost, fish: 8, bankFish: 40, counts: { ...lost.counts, rested: 1 } })).toBe('restock');
        // Refilled: the fight goes on.
        expect(
            phaseNames({ ...lost, fish: 10, bankFish: 40, counts: { ...lost.counts, rested: 1, recovered: 1 } }),
        ).toBe('fight');
    });

    test('the flee runs once per loss while a finish fight can take the attacker on', () => {
        const near = { ...lost, fighting: 'Goblin', fish: 8, bankFish: 40 };
        expect(phaseNames({ ...near, counts: { ...lost.counts } })).toBe('flee');
        expect(phaseNames({ ...near, counts: { ...lost.counts, fled: 1 } })).toBe('finish');
    });

    test('down to the last fish with something still hitting: flee, whatever the history', () => {
        expect(phaseNames({ fighting: 'Goblin', fish: 1, bankFish: 40 })).toBe('flee');
    });

    test('a refill with no fish in the bank ends the recovery instead of holding the fight off', () => {
        expect(phaseNames({ ...lost, fish: 10, bankFish: 0 })).toBe('fight');
    });

    test('the fight counts a loss, per monster; a fight that reached nothing is counted for a task that can be rerolled', () => {
        const fight = phaseOf(chaeldar, 'fight');
        const v = view({ task: 'Bloodveld', ...TOWER, combat: 126 });
        expect(fight.counts!(result('losing-fight'), v)).toEqual(['lost', 'lost:bloodveld']);
        expect(fight.counts!(result('nothing-reached'), v)).toEqual(['parked:bloodveld']);
        expect(fight.counts!(result('nothing-reached'), view({ task: 'Goblins' }))).toEqual([]);
        expect(fight.counts!(result(undefined), v)).toEqual([]);
    });

    test('a monster lost twice, or parked, is rerolled; a count of rerolls since keeps the next try', () => {
        const tower = { ...TOWER, combat: 126, task: 'Bloodveld', fish: 10, bankFish: 40 };
        expect(chosen(chaeldar, view({ ...tower, counts: { 'lost:bloodveld': 1 } }))).not.toBe('reroll');
        expect(chosen(chaeldar, view({ ...tower, at: [3094, 3492], level: 0, counts: { 'lost:bloodveld': 2 } }))).toBe(
            'reroll',
        );
        expect(
            chosen(chaeldar, view({ ...tower, at: [3094, 3492], level: 0, counts: { 'parked:bloodveld': 1 } })),
        ).toBe('reroll');
        const again = view({
            ...tower,
            at: [3094, 3492],
            level: 0,
            counts: { 'lost:bloodveld': 2, 'rerolled-lost:bloodveld': 1 },
        });
        expect(chosen(chaeldar, again)).not.toBe('reroll');
        // Counted when the reroll ends, whatever its status; one that ended failed is also a miss (the slow-task skip is not retried).
        const twice = view({ ...tower, at: [3094, 3492], level: 0, counts: { 'lost:bloodveld': 2 } });
        expect(phaseOf(chaeldar, 'reroll').counts!(result(), twice)).toEqual([
            'rerolled-lost:bloodveld',
            'reroll-missed:bloodveld',
            'reroll-missed:bloodveld@0',
        ]);
        expect(phaseOf(chaeldar, 'reroll').counts!(ended('done'), twice)).toEqual(['rerolled-lost:bloodveld']);
    });

    test('a loss of a Turael kind keeps its recovery only: it cannot be rerolled', () => {
        expect(phaseNames({ counts: { lost: 2, recovered: 2, 'lost:goblins': 2 }, fish: 10, bankFish: 40 })).toBe(
            'fight',
        );
    });

    test('a death ends the plan, anything else is tried again; a spot with no target at all fails', () => {
        const fight = phaseOf(chaeldar, 'fight');
        const onFail = fight.onFail as (r: TaskResult, v: PlanView) => string;
        const v = view({ ...GOBLINS });
        expect(onFail(failure(guardLabel('death')), v)).toBe('fail');
        expect(onFail(failure(), v)).toBe('retry');
        const nothing = { ...failure(), reason: 'no free reachable Goblin in the area', xpGained: {} } as TaskResult;
        expect(onFail(nothing, v)).toBe('fail');
        expect(onFail({ ...nothing, xpGained: { Attack: 5 } } as unknown as TaskResult, v)).toBe('retry');
    });

    test('a spot with a long respawn wait is its own phase and survives more no-free-reachable runs', () => {
        const dogs = { task: 'Dogs', at: [2641, 3319] as [number, number], combat: 120, fish: 20, bankFish: 40 };
        const v = view(dogs);
        expect(chosen(chaeldar, v)).toBe('fight-sparse');
        expect(chosen(chaeldar, view({ ...GOBLINS }))).toBe('fight');
        const sparse = phaseOf(chaeldar, 'fight-sparse');
        expect(sparse.maxFails).toBeGreaterThan(8);
        expect(phaseOf(chaeldar, 'fight').maxFails).toBe(8);
        const nothing = { ...failure(), reason: 'no free reachable Guard dog in the area', xpGained: {} } as TaskResult;
        expect((sparse.onFail as (r: TaskResult, v: PlanView) => string)(nothing, v)).toBe('retry');
    });

    test('a computed bank phase declares what it keeps, the Dragonfire shield among them', () => {
        for (const name of ['restock', 'topup']) expect(phaseOf(chaeldar, name).keeps).toContain('Dragonfire shield');
    });

    test('the keep list a computed bank phase declares is the one its params deposit around', () => {
        const v = view({ ...GOBLINS });
        for (const name of ['restock', 'topup']) {
            const p = phaseOf(chaeldar, name);
            const params = (p.params as (v: PlanView) => { depositAllExcept: string[] })(v);
            // a stop in passing keeps the food too
            expect(params.depositAllExcept.filter(i => !FOOD.includes(i))).toEqual([...p.keeps!]);
        }
    });
});

const restockParams = (o: Opts) => paramsOf(chaeldar, view({ ...GOBLINS, fish: 2, bankFish: 40, ...o }));

type Withdraw = { item: string; count: number; upTo: boolean; fillTo: { items: string[]; count: number } };

const fish = (o: Opts) => foodCount(restockParams(o).withdraw);

describe('teleport runes: carried through the restock, cast on the walks back', () => {
    const RUNES = TELEPORT_RUNES.map(r => [r.item, r.count] as const);

    test('the keep list holds the runes, so the restock does not bank them', () => {
        for (const [item] of RUNES) expect(KEEP).toContain(item);
        for (const name of ['restock', 'topup'])
            for (const [item] of RUNES) expect(phaseOf(chaeldar, name).keeps).toContain(item);
    });

    test('the restock fills the pack with the runes first, as up-to withdrawals (none in the bank: skipped)', () => {
        const withdraw = restockParams({ pack: ['Dramen staff', 'Coins'] }).withdraw as Withdraw[];
        expect(withdraw.slice(0, RUNES.length)).toEqual(
            RUNES.map(([item, count]) => ({ item, count, upTo: true, fillTo: { items: [item], count } })),
        );
        // No potion is known to be banked: the food is next.
        expect(withdraw[RUNES.length] as unknown).toEqual({ fill: foodOf(), count: expect.any(Number) });
    });

    test('the restock walk to its bank may cast a teleport', () => {
        expect(restockParams({}).spells).toBe(true);
    });

    // Take 24: Chaeldar's bank carries a hard spot's; take 28: the Tower's specters, banked at Canifis.
    const TAKE_24 = { task: 'Hellhounds', combat: 126, at: [3094, 3492] as [number, number] };
    const TAKE_28 = {
        ...TOWER,
        task: 'Bloodveld',
        combat: 126,
        pip: true,
        at: [3422, 3564] as [number, number],
    };
    const PACK = ['Dramen staff', 'Coins'];

    test('with no runes banked the fish take is what it was without runes, or what fits beside the two kept items', () => {
        const none = { pack: PACK, bankRunes: false };
        expect(fish({ ...TAKE_24, ...none })).toBe(24);
        expect(fish({ ...TAKE_28, ...none })).toBe(26);
        // Bank not seen open yet: unknown counts as none.
        expect(fish({ ...TAKE_28, pack: PACK })).toBe(26);
    });

    test('with runes banked the fish leave room for them and two slots for the gem and a piece of gear', () => {
        // Two kept items (Dramen staff, Coins) and five runes to come: 28 - 7 - 2.
        const banked = { pack: PACK, bankRunes: true };
        expect(fish({ ...TAKE_24, ...banked })).toBe(19);
        expect(fish({ ...TAKE_28, ...banked })).toBe(19);
    });

    test('runes already held take their slots, which the fish then need not leave for the withdrawal', () => {
        const held = RUNES.map(([item, n]) => [item, n] as [string, number]);
        expect(fish({ ...TAKE_24, pack: [...PACK, ...held], bankRunes: true })).toBe(19);
    });

    describe('runes left in the bank (another run banked them): the restock fetches them with the fish high', () => {
        const ENOUGH = { fish: 24, bankFish: 40, bankRunes: true, pack: PACK };
        test('a rune short in the pack and held by the bank starts the restock away from the spot', () => {
            const v = view({ ...TAKE_24, ...ENOUGH, at: [3000, 3208] });
            expect(chosen(chaeldar, v)).toBe('restock');
            const withdraw = paramsOf(chaeldar, v).withdraw as Withdraw[];
            expect(withdraw.slice(0, RUNES.length).map(w => w.item)).toEqual(RUNES.map(([item]) => item));
            expect(paramsOf(chaeldar, v).depositAllExcept).toEqual(expect.arrayContaining(RUNES.map(([i]) => i)));
        });

        test('with no task (an assignment is due) the trip is made too', () => {
            // The staff is worn already (`wield-dramen` comes first otherwise).
            expect(
                chosen(
                    chaeldar,
                    view({ task: null, ...ENOUGH, pack: ['Coins'], worn: ['Dramen staff'], at: [3000, 3208] }),
                ),
            ).toBe('restock');
        });

        test('not when the bank holds no runes (non-strict: no trip, no failure) or the pack holds them all', () => {
            const away = { ...TAKE_24, ...ENOUGH, at: [3000, 3208] as [number, number] };
            expect(chosen(chaeldar, view({ ...away, bankRunes: false }))).not.toBe('restock');
            expect(chosen(chaeldar, view({ ...away, bankRunes: undefined }))).not.toBe('restock');
            const held = RUNES.map(([item, n]) => [item, n] as [string, number]);
            expect(chosen(chaeldar, view({ ...away, pack: [...PACK, ...held] }))).not.toBe('restock');
        });

        test('not at the fight spot, and not again after a restock that ended', () => {
            expect(chosen(chaeldar, view({ ...TAKE_24, ...ENOUGH, at: [2859, 9845] }))).not.toBe('restock');
            const away = { ...TAKE_24, ...ENOUGH, at: [3000, 3208] as [number, number] };
            expect(chosen(chaeldar, view({ ...away, last: { phase: 'restock', status: 'done' } }))).not.toBe('restock');
            expect(chosen(chaeldar, view({ ...away, last: { phase: 'restock', status: 'failed' } }))).not.toBe(
                'restock',
            );
        });

        test('one rune short, the other three held: the restock withdraws it first', () => {
            const held = RUNES.slice(1).map(([item, n]) => [item, n] as [string, number]);
            const v = view({ ...TAKE_24, ...ENOUGH, pack: [...PACK, ...held], at: [3000, 3208] });
            expect(chosen(chaeldar, v)).toBe('restock');
            expect((paramsOf(chaeldar, v).withdraw as Withdraw[])[0]!.item).toBe(RUNES[0]![0]);
        });

        test('not in Morytania (a quest spot task), and not in combat away from the spot', () => {
            expect(chosen(chaeldar, view({ ...ENOUGH, ...TOWER, task: 'Bloodveld', combat: 126 }))).not.toBe('restock');
            const away = { ...TAKE_24, ...ENOUGH, at: [3000, 3208] as [number, number] };
            expect(chosen(chaeldar, view({ ...away, fighting: 'Hellhound' }))).not.toBe('restock');
        });

        test('the loop guard: not after a done restock, again once another phase ran with the runes still missing', () => {
            const away = { ...TAKE_24, ...ENOUGH, at: [3000, 3208] as [number, number] };
            expect(chosen(chaeldar, view({ ...away, last: { phase: 'restock', status: 'done' } }))).not.toBe('restock');
            expect(chosen(chaeldar, view({ ...away, last: { phase: 'fight', status: 'done' } }))).toBe('restock');
        });

        test('a failed rune-only trip is counted, and the rune clause stays off after another phase ran', () => {
            const away = { ...TAKE_24, ...ENOUGH, at: [3000, 3208] as [number, number] };
            const restock = chaeldar.phases.find(p => p.name === 'restock')!;
            const failed = { status: 'failed' } as TaskResult;
            expect(restock.counts!(failed, view(away))).toEqual(['runeTripFailed']);
            expect(restock.counts!({ status: 'done' } as TaskResult, view(away))).toEqual([]);
            const dropped = view({ ...away, counts: { runeTripFailed: 1 }, last: { phase: 'fight', status: 'done' } });
            expect(chosen(chaeldar, dropped)).not.toBe('restock');
        });

        test('loot is no want of room, the restock banks it; a pack full of what it keeps is', () => {
            const [loot, gear] = ['Herb', 'Mirror shield'].map(name =>
                chosen(
                    chaeldar,
                    view({ ...TAKE_24, ...ENOUGH, pack: Array.from({ length: 27 }, () => name), at: [3000, 3208] }),
                ),
            );
            expect(loot).toBe('restock');
            expect(gear).not.toBe('restock');
        });
    });

    test('after a restock to the capped take no top-up is due', () => {
        const held = RUNES.map(([item, n]) => [item, n] as [string, number]);
        const state = { ...TAKE_24, pack: [...PACK, ...held], bankRunes: true, bankFish: 40 };
        const take = fish({ ...state, fish: 2 });
        expect(take).toBeLessThan(24);
        expect(phaseNames({ ...state, fish: take })).not.toBe('topup');
    });
});

describe('gear: bought once at the master, worn by the fight, put back after', () => {
    const banshees = { task: 'Banshees', combat: 126, coins: 1000, pip: true };
    const AT_BANSHEES = { at: [3436, 3552] as [number, number] };
    test('a missing piece is bought when the pack holds the price; the coins come from the bank first', () => {
        const at = { at: [3094, 3492] as [number, number], level: 0 };
        expect(chosen(chaeldar, view({ ...banshees, ...at }))).toBe('gear-buy');
        expect(paramsOf(chaeldar, view({ ...banshees, ...at }))).toMatchObject({
            npc: 'Chaeldar',
            buy: [{ item: 'Earmuffs', count: 1, maxUnitPrice: EARMUFFS.atEmpty! }],
        });
        const poor = view({ ...banshees, ...at, coins: 10, bankCoins: 5000 });
        expect(chosen(chaeldar, poor)).toBe('gear-coins');
    });

    test('the coins errand banks what the plan does not keep first, and withdraws the shortfall as a must (not an upTo that a full pack skips)', () => {
        const poor = view({
            ...banshees,
            at: [3094, 3492],
            level: 0,
            coins: 10,
            bankCoins: 5000,
            pack: ['Elemental shield', 'Grimy guam', ['Fire rune', 300]],
        });
        const p = pickPhase(chaeldar, poor)!;
        expect(p.name).toBe('gear-coins');
        const params = paramsOf(chaeldar, poor) as {
            depositAllExcept: string[];
            withdraw: { item: string; count: number; upTo?: boolean }[];
        };
        expect(params.depositAllExcept).toEqual(expect.arrayContaining(['Coins', 'Earmuffs']));
        expect(params.depositAllExcept).not.toContain('Elemental shield');
        expect(params.depositAllExcept).not.toContain('Grimy guam');
        // the last on the shelf costs more
        expect(params.withdraw).toEqual([{ item: 'Coins', count: EARMUFFS.atEmpty! - 10 }]);
        const known = (bankCoins: number | undefined, coins = 10) =>
            (paramsOf(chaeldar, view({ ...banshees, at: [3094, 3492], level: 0, coins, bankCoins })) as typeof params)
                .withdraw[0]!.count;
        expect([known(195), known(191)]).toEqual([195, 191]);
        expect(p.keeps).toEqual(params.depositAllExcept);
    });

    test('a refused purchase on the full-shelf price goes back for the rest before the task is given away', () => {
        const at = { ...banshees, at: [3094, 3492] as [number, number], level: 0, bankCoins: 5000 };
        // the coins in the pack do until a purchase has failed
        expect(chosen(chaeldar, view({ ...at, coins: EARMUFFS.cost }))).not.toBe('gear-coins');
        const refused = view({ ...at, coins: EARMUFFS.cost, counts: { 'buyFailed:0': 1, 'unsold:0': 1 } });
        expect(chosen(chaeldar, refused)).toBe('gear-coins');
        expect(paramsOf(chaeldar, refused)).toMatchObject({ withdraw: [{ item: 'Coins', count: 9 }] });
        // the bank has no more: the pack's coins try again
        const poor = view({ ...at, bankCoins: 0, coins: EARMUFFS.cost, counts: { 'unsold:0': 1 } });
        expect(chosen(chaeldar, poor)).not.toBe('gear-coins');
    });

    test('a failed coins errand rerolls a task that can be, and is tried again for one that cannot', () => {
        const failed = { coins: 10, bankCoins: 50_000, at: [3094, 3492] as [number, number], level: 0 };
        const last = { phase: 'gear-coins', status: 'failed' as const };
        expect(chosen(chaeldar, view({ ...failed, task: 'Basilisks', combat: 126, last }))).not.toBe('gear-coins');
        // Banshees are Turael's own kind: no reroll, so giving up would end the plan with no task.
        expect(chosen(chaeldar, view({ ...banshees, ...failed, last }))).toBe('gear-coins');
    });

    test('the piece is worn at the start of the fight, a two-handed spear and a shield by params', () => {
        expect(paramsOf(chaeldar, view({ ...banshees, ...AT_BANSHEES, pack: ['Earmuffs'] }))).toMatchObject({
            wear: ['Earmuffs'],
        });
        expect(
            paramsOf(chaeldar, view({ ...banshees, task: 'Cockatrice', pack: ['Mirror shield'], at: [2792, 10034] })),
        ).toMatchObject({
            shield: 'Mirror shield',
        });
        expect(MIRROR_SHIELD.wield).toEqual({ skill: 'Defence', level: 20 });
        expect(LEAF_BLADED_SPEAR.twoHanded).toBe(true);
        expect(NOSE_PEG.slot).toBe('head');
    });

    test('rockslugs take a stack of salt, bought again when fewer than the minimum are left', () => {
        const slugs = view({ task: 'Rockslugs', kills: 2, coins: 5000, pack: [[BAG_OF_SALT.item, 2]] });
        expect(chosen(chaeldar, slugs)).toBe('gear-buy');
        expect(paramsOf(chaeldar, slugs)).toMatchObject({ buy: [{ item: 'Bag of salt', count: 70 }] });
        expect(
            paramsOf(
                chaeldar,
                view({ task: 'Rockslugs', kills: 2, pack: [[BAG_OF_SALT.item, 30]], at: [2799, 10018] }),
            ),
        ).toMatchObject({
            finisher: true,
        });
    });

    test('the bot own kit goes back on, the best metal first, once the task needs no Slayer gear', () => {
        const v = view({
            task: 'Goblins',
            worn: ['Earmuffs'],
            pack: ['Rune full helm', 'Steel full helm', 'Rune kiteshield'],
        });
        expect(chosen(chaeldar, v)).toBe('regear');
        expect(paramsOf(chaeldar, v)).toEqual({
            equip: ['^Rune kiteshield$', '^Rune full helm$'],
        });
        // Still needed for banshees: kept on.
        expect(chosen(chaeldar, view({ ...banshees, worn: ['Earmuffs'], pack: ['Rune full helm'] }))).not.toBe(
            'regear',
        );
        // The weapon first when two slots are free (the spear took both).
        const spear = view({
            task: 'Goblins',
            worn: ['Leaf-bladed spear'],
            pack: ['Rune scimitar', 'Rune kiteshield'],
        });
        expect(paramsOf(chaeldar, spear)).toEqual({
            equip: ['^Rune scimitar$', '^Rune kiteshield$'],
        });
    });
});

/** A pack of `n` entries: these, then looted swords. */
const fill = (n: number, ...pack: (string | [string, number])[]) => [
    ...pack,
    ...Array<string>(n - pack.length).fill('Rune longsword'),
];

describe('a two-handed weapon needs a slot for the shield it takes off', () => {
    const last = { phase: 'restock', status: 'done' as const };
    // As c6fresh1 stood at the cave: Dramen staff and Mirror shield worn, no slot free (28 pack entries).
    const worn = ['Dramen staff', 'Mirror shield'];
    const cave = {
        task: 'Kurask',
        combat: 124,
        slayer: 94,
        fish: 10,
        at: [2797, 3611] as [number, number],
        worn,
        last,
    };
    const levels = { Attack: 99, Strength: 99, Defence: 99, Ranged: 99 };
    const zoo = {
        task: 'Monkeys',
        kills: 40,
        combat: 126,
        levels,
        at: [2598, 3280] as [number, number],
        fish: 6,
        worn,
        last,
    };
    for (const [what, at, weapon] of [
        ['spear', cave, ['Leaf-bladed spear']],
        ['bow', zoo, ['Magic shortbow', ['Iron arrow', 200]]],
    ] as [string, Opts, (string | [string, number])[]][]) {
        const room = (o: Opts) => chosen(chaeldar, view({ ...at, ...o }));
        const given = (...pack: string[]) => {
            const v = view({ ...at, pack: fill(28, ...weapon, ...pack) });
            expect(chosen(chaeldar, v)).toBe('shield-room');
            return paramsOf(chaeldar, v);
        };
        test(`${what}: a full pack gives up what is worth nothing first, then a kebab, a fish`, () => {
            expect(given('Kebab', 'Ashes')).toEqual({ drop: [{ item: '^Ashes$', count: 1 }] });
            expect(given('Vial', 'Kebab')).toEqual({ drop: [{ item: '^Vial$', count: 1 }] });
            expect(given('Kebab', 'Trout')).toEqual({ drop: [{ item: '^Kebab$', count: 1 }] });
            expect(given()).toEqual({ drop: [{ item: '^Lobster$', count: 1 }] });
        });
        test(`${what}: nothing with a slot free, no shield on, or the weapon on`, () => {
            expect(room({ pack: fill(27, ...weapon, 'Vial') })).toStartWith('fight');
            expect(room({ pack: fill(28, ...weapon, 'Vial'), worn: ['Dramen staff'] })).toStartWith('fight');
            expect(room({ pack: fill(28, ...weapon.slice(1), 'Vial'), worn: [weapon[0] as string] })).toStartWith(
                'fight',
            );
        });
    }
});

/** What Chaeldar's restock keeps in the pack. */
const deposit = (v: PlanView) =>
    (phaseOf(chaeldar, 'restock').params as (v: PlanView) => { depositAllExcept: string[] })(v).depositAllExcept;

describe('a restock banks looted weapons, never the kit', () => {
    const at = {
        task: 'Kurask',
        combat: 124,
        slayer: 94,
        levels: { Attack: 99, Strength: 99 },
        at: [2945, 3368] as [number, number],
    };
    const kept = (worn: string[], pack: string[]) => deposit(view({ ...at, worn, pack }));
    test('the Dragon weapon stays in the pack while the staff or the spear is wielded', () => {
        for (const weapon of ['Dragon dagger', 'Dragon dagger(p)', 'Dragon longsword'])
            for (const wielded of ['Dramen staff', 'Leaf-bladed spear', 'Magic shortbow']) {
                const keep = kept([wielded], [weapon, 'Rune longsword', 'Rune longsword']);
                expect(keep).toContain(weapon);
                expect(keep).not.toContain('Rune longsword');
                expect(keep).toContain('Leaf-bladed spear');
                expect(keep).toContain('Dramen staff');
            }
    });
    test('with the Dragon weapon worn the loot is banked; without one the best metal is the kit', () => {
        expect(kept(['Dragon dagger'], ['Rune longsword'])).not.toContain('Rune longsword');
        expect(kept(['Dragon dagger'], ['Iron dagger'])).not.toContain('Iron dagger');
        const keep = kept(['Dramen staff'], ['Rune longsword', 'Mithril longsword']);
        expect(keep).toContain('Rune longsword');
        expect(keep).not.toContain('Mithril longsword');
        // a looted scimitar beats the dagger, which the route still asks for (Attack 60)
        const both = kept(['Dramen staff'], ['Rune scimitar', 'Dragon dagger', 'Rune longsword']);
        expect(both).toEqual(expect.arrayContaining(['Rune scimitar', 'Dragon dagger', 'Rune axe']));
        expect(both).not.toContain('Rune longsword');
        // shields and helms are not judged
        expect(kept(['Dragon dagger'], ['Rune kiteshield'])).toContain('Rune kiteshield');
    });
    test('a Dragon weapon the bot cannot wield does not make its own weapon loot', () => {
        const v = view({
            ...at,
            levels: { Attack: 40 },
            worn: ['Dramen staff'],
            pack: ['Dragon longsword', 'Rune longsword'],
        });
        expect(deposit(v)).toEqual(expect.arrayContaining(['Dragon longsword', 'Rune longsword']));
    });
});

test('after a food trip banked the pack and the kit came back, a Kurask task restocks and goes on', () => {
    const v = view({
        task: 'Kurask',
        kills: 85,
        combat: 124,
        slayer: 94,
        fish: 0,
        at: [3269, 3167],
        worn: ['Dramen staff', 'Mirror shield'],
        pack: ['Dragon dagger', 'Leaf-bladed spear'],
        levels: { Attack: 99 },
        bankItems: { Kebab: 130, Trout: 4, 'Law rune': 57, Coins: 50_000 },
    });
    expect(chosen(chaeldar, v)).toBe('restock');
    // Camelot's bank, beside the cave by its teleport: the runes for it come out with the weapon (ironman-8-slayer.ts)
    expect(paramsOf(chaeldar, v)).toMatchObject({ area: { x: 2727, z: 3493 } });
});

test('a fight eats for loot only the food its kills left cannot take, and drops empty vials first', () => {
    for (const task of ['Hellhounds', 'Kurask', 'Goblins']) {
        const v = view({ task, combat: 126, key: true, slayer: 94, prayer: { points: 80, level: 89 } });
        const params = phaseOf(chaeldar, 'fight').params as (v: PlanView) => { roomFood: number; lootJunk: string[] };
        const { roomFood, lootJunk } = params(v);
        expect(roomFood, task).toBeGreaterThanOrEqual(4);
        expect(lootJunk).toEqual(['Vial', 'Jug', 'Shantay disclaimer']);
    }
    // Crawlers cost 160 HP and 5 a kill: with 60 left no Lobster of a full pack is spare. Basilisks behind the prayer cost 1.
    const params = phaseOf(chaeldar, 'fight').params as (v: PlanView) => { roomFood: number };
    const kept = (task: string, kills: number) =>
        params(
            view({
                task,
                kills,
                combat: 126,
                slayer: 94,
                fish: 24,
                prayer: { points: 80, level: 89 },
                counts: { quickTicks: 1 },
            }),
        ).roomFood;
    expect(kept('Cave Crawlers', 60)).toBe(28);
    expect(kept('Cave Crawlers', 2)).toBeLessThan(28);
    expect(kept('Basilisks', 60)).toBeLessThan(kept('Cave Crawlers', 2));
});

test('loot leaves food for twice what the kills left took at worst, less the Hitpoints lost before a bite', () => {
    const params = phaseOf(chaeldar, 'fight').params as (v: PlanView) => { roomFood: number };
    const kept = (task: string, o: Opts) =>
        params(
            view({
                task,
                combat: 126,
                slayer: 94,
                fish: 12,
                hp: [99, 99],
                prayer: { points: 80, level: 89 },
                counts: { quickTicks: 1 },
                ...o,
            }),
        ).roomFood;
    // Nothing hits a flicked bot there: the fight's minimum is all that stays, of any task.
    for (const task of ['Cockatrice', 'Basilisks']) expect(kept(task, { kills: 120 }), task).toBe(4);
    // 20 HP in the worst 50 kills: 60 kills leave food for 48, under the 49 lost before a bite; 120 for 96, four Lobsters more.
    expect(kept('Fire Giants', { kills: 60 })).toBe(4);
    expect(kept('Fire Giants', { kills: 120 })).toBe(8);
    // Hurt to where it eats, all of it is food.
    expect(kept('Fire Giants', { kills: 60, hp: [49, 99] })).toBe(8);
    // Before a tick length is seen the 100 ms figures stand, and crawlers keep the restock's.
    expect(kept('Fire Giants', { kills: 60, counts: {} })).toBe(28);
    expect(kept('Cave Crawlers', { kills: 20 })).toBe(28);
});

test("a fight that ate for low Hitpoints where none should brings the restock's figure back for the loot", () => {
    const { params, counts } = phaseOf(chaeldar, 'fight');
    const o = {
        combat: 126,
        slayer: 94,
        fish: 12,
        hp: [99, 99],
        prayer: { points: 80, level: 89 },
        kills: 60,
    } as const;
    const at = (task: string, seen: Record<string, number>) =>
        view({ ...o, hp: [99, 99], task, counts: { quickTicks: 1, ...seen } });
    const kept = (v: PlanView) => (params as (v: PlanView) => { roomFood: number })(v).roomFood;
    const counted = (task: string, stepRuns: Record<string, number>) =>
        counts!({ tickMs: 400, stepRuns } as unknown as EndedRun, at(task, {}));
    // The engine's guard ate, or the task's own step. A bite for a slot (`make-room`) is no sign of a hit.
    expect(counted('Basilisks', { fight: 9, 'interrupt:low-hp': 1 })).toEqual(['quickTicks', 'ateLow']);
    expect(counted('Fire Giants', { eat: 1 })).toEqual(['quickTicks', 'ateLow']);
    expect(counted('Fire Giants', { fight: 9, 'make-room': 4 })).toEqual(['quickTicks']);
    // Crawlers bite through the prayer in any fight: nothing new.
    expect(counted('Cave Crawlers', { 'interrupt:low-hp': 3 })).toEqual(['quickTicks']);
    // One such fight holds for every spot after it.
    expect(kept(at('Cockatrice', {}))).toBe(4);
    expect(kept(at('Cockatrice', { ateLow: 1 }))).toBe(kept(at('Jellies', {})));
});

const junk = (n: number) => Array.from({ length: n }, (_, i) => `Junk ${i}`);

test('a full pack at a bones spot gives one fish for their slot, never one of the minimum nor with a vial to drop', () => {
    const params = phaseOf(chaeldar, 'fight').params as (v: PlanView) => {
        roomFood: number;
        lootMakeRoom?: string;
        roomFor?: string[];
        loot: string[];
    };
    const dragons = (o: Opts) => {
        const v = view({
            task: 'Blue Dragons',
            combat: 126,
            slayer: 94,
            key: true,
            hp: [99, 99],
            prayer: { points: 80, level: 89 },
            counts: { quickTicks: 1 },
            kills: 60,
            ...o,
        });
        return { ...params(v), free: v.free };
    };
    const room = view({ task: 'Blue Dragons', combat: 126, slayer: 94, key: true, fish: 12 }).free;
    expect(dragons({ fish: 12, pack: junk(room - 1) })).toMatchObject({ free: 1, roomFood: 28, lootMakeRoom: 'eat' });
    expect(dragons({ fish: 12, pack: junk(room) })).toMatchObject({ free: 0, roomFood: 11, lootMakeRoom: 'eat' });
    expect(dragons({ fish: 12, pack: [...junk(room - 1), 'Vial'] })).toMatchObject({ free: 0, roomFood: 28 });
    expect(dragons({ fish: 4, pack: junk(room) })).toMatchObject({ free: 0, roomFood: 4 });
    // Three bones are not worth a fish, and at Prayer 99 none is.
    expect(dragons({ fish: 12, pack: junk(room), kills: 3 }).roomFood).toBeGreaterThan(11);
    const maxed = dragons({ fish: 12, pack: junk(room), prayer: { points: 80, level: 99 } });
    expect(maxed.roomFood).toBe(28);
    expect(maxed.lootMakeRoom).toBeUndefined();
    // A fish goes for herbs, never for the runes and coins of the same table.
    const giants = dragons({ task: 'Fire Giants', fish: 12, pack: junk(room) });
    expect(giants.loot).toContain('Chaos rune');
    expect(giants.roomFor).toContain('Herb');
    for (const spare of ['Chaos rune', 'Blood rune', 'Fire rune', 'Coins']) expect(giants.roomFor).not.toContain(spare);
});

test('a protected fight goes on at high Hitpoints with two fish; hurt, poisoned or on the way it does not', () => {
    const at = {
        task: 'Basilisks',
        combat: 126,
        slayer: 90,
        worn: ['Mirror shield'],
        prayer: { points: 80, level: 89 },
        at: [2742, 10010] as [number, number],
        bankFish: 40,
        pack: [
            ['Law rune', 1],
            ['Air rune', 5],
        ] as [string, number][],
    };
    const fights = (o: Opts) => chosen(chaeldar, view({ ...at, ...o }))?.startsWith('fight') === true;
    expect(fights({ fish: 2, hp: [99, 99] })).toBe(true);
    // With no cast to leave by the walk out is made on the whole minimum.
    expect(fights({ fish: 3, hp: [99, 99], pack: [] })).toBe(false);
    expect(fights({ fish: 4, hp: [99, 99], pack: [] })).toBe(true);
    expect(fights({ fish: 1, hp: [99, 99] })).toBe(false);
    expect(fights({ fish: 3, hp: [70, 99] })).toBe(false);
    expect(fights({ fish: 4, hp: [70, 99] })).toBe(true);
    // Set out with the full minimum.
    expect(chosen(chaeldar, view({ ...at, fish: 3, hp: [99, 99], at: [2722, 3493] }))).toBe('restock');
    // With no prayer to stop the hits the minimum stands.
    expect(fights({ fish: 3, hp: [99, 99], prayer: { points: 0, level: 89 } })).toBe(false);
    expect(chosen(chaeldar, stung(view({ ...at, fish: 3, hp: [99, 99] })))).toBe('restock');
});

describe('Taverley: the Dusty key', () => {
    // The bank seen and holding no key: unread, a restock looks there first.
    const task = {
        task: 'Hellhounds',
        combat: 126,
        at: [3094, 3492] as [number, number],
        bankItems: { 'Dusty key': 0 },
    };
    test('a task behind the gate with no key fetches it: the Jailer, his Jail key, Velrak', () => {
        expect(chosen(chaeldar, view(task))).toBe('key-jailer');
        expect(chosen(chaeldar, view({ ...task, pack: ['Jail key'] }))).toBe('key-cell');
        expect(chosen(chaeldar, view({ ...task, pack: ['Jail key'], ran: { 'key-cell': 1 } }))).toBe('key-velrak');
        expect(chosen(chaeldar, view({ ...task, key: true, at: [2946, 3368] }))).toBe('fight-sparse');
    });

    test("with the Dusty key the bot leaves Velrak's cell first, and only then walks to the hounds", () => {
        const inCell = { ...task, key: true, at: [2932, 9686] as [number, number] };
        expect(chosen(chaeldar, view(inCell))).toBe('leave-cell');
        expect(paramsOf(chaeldar, view(inCell))).toMatchObject({ to: { x: 2929, z: 9690 } });
        expect(chosen(chaeldar, view({ ...inCell, at: [2929, 9690] }))).toBe('fight-sparse');
        expect(chosen(chaeldar, view({ ...inCell, key: false, pack: ['Jail key'] }))).not.toBe('leave-cell');
    });

    test('a restock banks the used Jail key and a second Enchanted gem', () => {
        const restock = phaseOf(chaeldar, 'restock').params as (v: PlanView) => {
            deposit?: unknown;
            depositAllExcept: string[];
        };
        const spare = restock(view({ ...task, key: true, pack: ['Jail key', ['Enchanted gem', 2]] }));
        expect(spare.deposit).toEqual([{ item: 'Enchanted gem', count: 1 }]);
        expect(spare.depositAllExcept).not.toContain('Jail key');
        const needed = restock(view({ ...task, pack: ['Jail key'] }));
        expect(needed.deposit).toBeUndefined();
        expect(needed.depositAllExcept).toContain('Jail key');
    });

    test('a full pack makes room for both keys: a fish eaten for the Jail key, one dropped before Velrak', () => {
        expect(paramsOf(chaeldar, view(task))).toMatchObject({ loot: ['Jail key'], lootMakeRoom: 'eat' });
        const full = view({ ...task, fish: 0, pack: ['Jail key', 'Swordfish', ...Array<string>(26).fill('Kebab')] });
        expect(chosen(chaeldar, full)).toBe('key-room');
        expect(paramsOf(chaeldar, full)).toEqual({ drop: [{ item: '^Kebab$', count: 1 }] });
        const roomy = view({ ...task, pack: ['Jail key', ...Array<string>(26).fill('Swordfish')] });
        expect(chosen(chaeldar, roomy)).toBe('key-cell');
    });

    test('a key in the bank is fetched by a restock, not fetched again from the Jailer', () => {
        const banked = { ...task, bankItems: { 'Dusty key': 1 } };
        expect(chosen(chaeldar, view(banked))).toBe('restock');
        const restock = phaseOf(chaeldar, 'restock').params as (v: PlanView) => { withdraw: { item: string }[] };
        expect(restock(view(banked)).withdraw.map(w => w.item)).toContain('Dusty key');
        // After that restock the key is in the pack, and the fight is on.
        expect(chosen(chaeldar, view({ ...banked, key: true, at: [2946, 3368] }))).toBe('fight-sparse');
    });

    test('with the bank unread a restock looks for the key before the errand', () => {
        expect(chosen(chaeldar, view({ ...task, bankItems: {} }))).toBe('restock');
        expect(chosen(chaeldar, view(task))).toBe('key-jailer');
        // with the Jail key held the errand is finished, not left for a bank
        expect(chosen(chaeldar, view({ ...task, bankItems: {}, pack: ['Jail key'] }))).not.toBe('restock');
    });

    test('a restock that did not bring the key, or an errand phase after it, never chooses restock again', () => {
        const banked = { ...task, bankItems: { 'Dusty key': 1 } };
        for (const phase of ['restock', 'key-jailer', 'key-cell', 'key-velrak'])
            for (const status of ['done', 'failed'] as const)
                expect(chosen(chaeldar, view({ ...banked, last: { phase, status } })), `${phase} ${status}`).not.toBe(
                    'restock',
                );
        expect(chosen(chaeldar, view({ ...banked, last: { phase: 'key-jailer', status: 'failed' } }))).toBe(
            'key-jailer',
        );
    });

    test('the fish take leaves a slot for the banked key, and none when the key is held or the bank has none', () => {
        const pack = ['Coins', 'Dramen staff', 'Enchanted gem', 'Dragonfire shield'];
        const take = (o: Opts) =>
            foodCount(paramsOf(chaeldar, view({ ...task, fish: 2, bankFish: 40, pack, ...o })).withdraw);
        // 28 slots, the four kept items, the key and the two reserved: 21 fish; the take is otherwise 24.
        expect(take({ bankItems: { 'Dusty key': 1, Lobster: 40 } })).toBe(21);
        expect(take({ bankItems: { Lobster: 40 } })).toBe(24);
        // With the key five are kept: 23 fit.
        expect(take({ key: true, pack: [...pack, 'Dusty key'], bankItems: { 'Dusty key': 1, Lobster: 40 } })).toBe(23);
        // The slot is reserved even once the once-only guard has sent the bot to the errand.
        expect(
            take({ bankItems: { 'Dusty key': 1, Lobster: 40 }, last: { phase: 'key-jailer', status: 'failed' } }),
        ).toBe(21);
    });

    test('the restock withdraws no Dusty key at a bank that serves no key spot', () => {
        const withdraw = restockParams({}).withdraw as Withdraw[];
        expect(withdraw.map(w => w.item)).not.toContain('Dusty key');
    });

    test('a restock that did not bring the key leaves the Jailer errand, not a loop', () => {
        const banked = { ...task, bankItems: { 'Dusty key': 1 } };
        expect(chosen(chaeldar, view({ ...banked, last: { phase: 'restock', status: 'done' } }))).toBe('key-jailer');
        expect(chosen(chaeldar, view({ ...banked, last: { phase: 'restock', status: 'failed' } }))).toBe('key-jailer');
    });
});

describe('the Slayer Tower and Canifis', () => {
    const tower = { task: 'Bloodveld', combat: 126, pip: true, at: [3094, 3492] as [number, number] };
    test('outside Morytania the barrier is tried, Drezel talked to once it is refused', () => {
        expect(chosen(chaeldar, view(tower))).toBe('tower-barrier');
        expect(chosen(chaeldar, view({ ...tower, ran: { 'tower-barrier': 1 } }))).toBe('tower-drezel');
        expect(chosen(chaeldar, view({ ...tower, ran: { 'tower-barrier': 1, 'tower-drezel': 1 } }))).toBe(
            'tower-barrier',
        );
    });

    test('a barrier refused after Drezel makes the task one to reroll, not a loop', () => {
        const v = view({ ...tower, ran: { 'tower-barrier': 2, 'tower-drezel': 1 } });
        expect(chosen(chaeldar, v)).toBe('reroll');
    });

    test('inside, the fight is on; with no fish and none to be had the bot walks out', () => {
        expect(chosen(chaeldar, view({ ...tower, ...TOWER }))).toBe('fight');
        expect(chosen(chaeldar, view({ ...tower, ...TOWER, fish: 0, bankFish: 0 }))).toBe('morytania-open');
    });

    describe('out of Morytania by a teleport', () => {
        const leaving = { ...tower, ...TOWER, fish: 0, bankFish: 0 };
        const runes = [
            ['Law rune', 2],
            ['Air rune', 10],
            ['Earth rune', 2],
        ] as [string, number][];

        test('with its runes the bot casts out instead of climbing the trapdoor', () => {
            const v = view({ ...leaving, pack: runes });
            expect(chosen(chaeldar, v)).toBe('cast-out');
            expect(paramsOf(chaeldar, v)).toEqual({ spell: 'lumbridge' });
        });

        test('Camelot Teleport (air and law) is enough too, at Magic 45', () => {
            const v = view({
                ...leaving,
                pack: [
                    ['Law rune', 1],
                    ['Air rune', 5],
                ],
            });
            expect(chosen(chaeldar, v)).toBe('cast-out');
            expect(paramsOf(chaeldar, v)).toEqual({ spell: 'camelot' });
        });

        test('too few runes, and the trapdoor is the way out', () => {
            expect(
                chosen(
                    chaeldar,
                    view({
                        ...leaving,
                        pack: [
                            ['Law rune', 1],
                            ['Air rune', 2],
                            ['Earth rune', 1],
                        ],
                    }),
                ),
            ).toBe('morytania-open');
            expect(
                chosen(
                    chaeldar,
                    view({
                        ...leaving,
                        pack: [
                            ['Air rune', 10],
                            ['Earth rune', 2],
                        ],
                    }),
                ),
            ).toBe('morytania-open');
        });

        test('a failed cast is not tried again at once', () => {
            const v = view({ ...leaving, pack: runes, last: { phase: 'cast-out', status: 'failed' } });
            expect(chosen(chaeldar, v)).toBe('morytania-open');
        });

        test('from the Paterdomus dungeon too, instead of the walk to the ladder', () => {
            const v = view({ ...GOBLINS, pack: runes, at: [3420, 9880], level: 0 });
            expect(chosen(chaeldar, v)).toBe('cast-out');
        });

        test('the casts count as exits: the barrier is not read as refused after two of them', () => {
            const v = view({ ...tower, ran: { 'tower-barrier': 2, 'tower-drezel': 1 }, counts: { 'cast-out': 2 } });
            expect(chosen(chaeldar, v)).not.toBe('reroll');
        });

        test('a cast that failed is no exit: a refusal after it and the trapdoor still reads as denied', () => {
            const ran = { 'tower-barrier': 3, 'tower-drezel': 1, 'morytania-climb': 1, 'cast-out': 1 };
            expect(chosen(chaeldar, view({ ...tower, ran }))).toBe('reroll');
            expect(chosen(chaeldar, view({ ...tower, ran, counts: { 'cast-out': 1 } }))).not.toBe('reroll');
        });

        test('only a cast that landed is counted', () => {
            const p = phaseOf(chaeldar, 'cast-out');
            expect(p.counts?.(ended('done'), view())).toEqual(['cast-out']);
            expect(p.counts?.(ended('failed'), view())).toEqual([]);
        });
    });

    test("the trapdoor out is walked to on floor 0, from the Tower's upper floor too", () => {
        const v = view({ ...tower, ...TOWER, fish: 0, bankFish: 0, at: [3412, 3531], level: 1 });
        expect(chosen(chaeldar, v)).toBe('morytania-open');
        expect(paramsOf(chaeldar, v).at).toMatchObject({ x: 3422, z: 3485, level: 0 });
        const climb = view({
            ...tower,
            ...TOWER,
            fish: 0,
            bankFish: 0,
            at: [3412, 3531],
            level: 1,
            last: { phase: 'morytania-open', status: 'failed' },
        });
        expect(paramsOf(chaeldar, climb).at).toMatchObject({ level: 0 });
    });

    test('with fish short the restock is Canifis, from inside the Tower', () => {
        const v = view({ ...tower, ...TOWER, fish: 3, bankFish: 40 });
        expect(chosen(chaeldar, v)).toBe('restock');
        expect((paramsOf(chaeldar, v).area as { x: number }).x).toBeGreaterThan(3400);
    });

    test('the way in is by a tile of the spot (`via`), with its met tokens', () => {
        const v = view({ ...tower, ...TOWER, at: [3430, 3500], level: 0 });
        expect(chosen(chaeldar, v)).toBe('via');
        expect(paramsOf(chaeldar, v)).toMatchObject({
            to: { x: 3425, z: 3566, level: 1 },
            met: ['quest:priestperil>=61'],
        });
    });

    test('the `via` walk may cast a teleport toward the spot', () => {
        const v = view({ ...tower, ...TOWER, at: [3430, 3500], level: 0 });
        expect(paramsOf(chaeldar, v).spells).toBe(true);
    });
});

/** Whether Chaeldar's plan ends for want of the lair's Rope or pass. */
const noKit = (o: object) =>
    chaeldar.deadEnds!['no-kit']!(view({ task: 'Kalphite', combat: 126, bankFish: 40, fish: 10, ...o }));

describe("Chaeldar's plan: Zanaris and the Dramen staff", () => {
    const outside = {
        at: [3202, 3173] as [number, number],
        combat: 126,
        worn: ['Dragon longsword'],
        pack: ['Dramen staff'],
    };
    test('a task to ask for wields the staff, then asks; with nothing due the bot walks out of Zanaris', () => {
        expect(chosen(chaeldar, view({ ...outside, task: null }))).toBe('wield-dramen');
        const inside = { ...outside, at: [3212, 9551] as [number, number], worn: ['Dramen staff'] };
        expect(chosen(chaeldar, view({ ...inside, task: null }))).toBe('slayer-assign');
        expect(chosen(chaeldar, view({ ...inside, ...GOBLINS, at: [3212, 9551] }))).toBe('leave-zanaris');
    });

    test('the way out of Zanaris goes toward what comes next, by a teleport cast inside, and ends once out', () => {
        const at = [3212, 9551] as [number, number];
        const leave = phaseOf(chaeldar, 'leave-zanaris');
        const going = (o: Parameters<typeof view>[0]) =>
            paramsOf(chaeldar, view({ worn: ['Dragon longsword'], at, ...o }));
        const hounds = { task: 'Hellhounds', combat: 126, bankItems: { 'Dusty key': 0 } };
        expect(going({ ...hounds, key: true })).toMatchObject({ to: { x: 2859, z: 9845 }, spells: true, flee: true });
        // No Dusty key yet: the Jailer.
        expect(going(hounds)).toMatchObject({ to: { x: 2933, z: 9693 } });
        // The Slayer Tower: the temple's barrier.
        expect(going({ task: 'Bloodveld', combat: 126, pip: true })).toMatchObject({ to: { x: 3440, z: 9889 } });
        // A way that failed is left by the ladder.
        const failed = { last: { phase: 'leave-zanaris', status: 'failed' as const } };
        expect(going({ ...hounds, key: true, ...failed })).toMatchObject({ to: { x: 3202, z: 3173 } });
        expect(leave.until?.(view({ ...hounds, at: [2965, 3378] }))).toBe(true);
        expect(leave.until?.(view({ ...hounds, at }))).toBe(false);
    });

    test('the Dragon dagger goes back on like the longsword; one of another metal beats the staff, a tool does not', () => {
        const at = { ...outside, task: 'Goblins', worn: ['Dramen staff'] };
        expect(chosen(chaeldar, view({ ...at, pack: ['Dragon dagger(p)'] }))).toBe('regear');
        expect(chosen(chaeldar, view({ ...at, pack: ['Rune dagger'] }))).toBe('regear');
        expect(chosen(chaeldar, view({ ...at, pack: ['Rune pickaxe'] }))).not.toBe('regear');
    });

    test('the staff comes off for a fight: the best weapon in the pack goes back on', () => {
        const v = view({ ...outside, task: 'Goblins', worn: ['Dramen staff'], pack: ['Dragon longsword'] });
        expect(chosen(chaeldar, v)).toBe('regear');
        expect(paramsOf(chaeldar, v)).toEqual({ equip: ['^Dragon longsword$'] });
    });

    test('a wielded Staff of fire is no refusal: the staff swaps for the Dramen staff, the kit sword goes on after Zanaris', () => {
        const fire = {
            ...outside,
            task: 'Goblins',
            worn: ['Staff of fire'],
            pack: ['Dramen staff', 'Dragon longsword'],
        };
        const refused = Object.entries(chaeldar.requires ?? {}).filter(([, holds]) => !holds(view(fire)));
        expect(refused.map(([k]) => k)).toEqual([]);
        expect(chaeldar.kit).toEqual([
            { item: 'Dramen staff' },
            { item: SLAYER_WEAPON, label: 'a melee weapon of Attack 60', optional: true },
        ]);
        // Zanaris due (a task to ask for): the staff goes on first, the sword is not put on over it.
        expect(chosen(chaeldar, view({ ...fire, task: null }))).toBe('wield-dramen');
        // Nothing due in Zanaris: the sword replaces the Staff of fire.
        const v = view(fire);
        expect(chosen(chaeldar, v)).toBe('regear');
        expect(paramsOf(chaeldar, v)).toEqual({ equip: ['^Dragon longsword$'] });
    });

    test('a worn Staff of fire with no sword in the pack is no refusal and regears nothing', () => {
        const fire = { ...outside, task: 'Goblins', worn: ['Staff of fire'], pack: ['Dramen staff'] };
        const v = view(fire);
        const refused = Object.entries(chaeldar.requires ?? {}).filter(([, holds]) => !holds(v));
        expect(refused.map(([k]) => k)).toEqual([]);
        expect(chosen(chaeldar, v)).not.toBe('regear');
        expect(slayerRegear(v)).toEqual([]);
    });

    test('another worn weapon that is no kit weapon stays refused: nothing is regeared over it', () => {
        const v = view({
            ...outside,
            task: 'Goblins',
            worn: ['Abyssal whip'],
            pack: ['Dramen staff', 'Dragon longsword'],
        });
        expect(chosen(chaeldar, v)).not.toBe('regear');
        expect(slayerRegear(v)).toEqual([]);
    });

    describe('an Abyssal whip', () => {
        const demons: Opts = {
            ...TOWER,
            task: 'Abyssal Demons',
            slayer: 90,
            combat: 126,
            fish: 12,
            at: [3419, 3566],
            level: 2,
            prayer: { points: 40 },
            worn: ['Dragon longsword', 'Nose peg'],
        };
        const near = (o: Opts) => paramsOf(chaeldar, view(o)).lootNear as string[];

        test('is picked up from beside the bot, no kill waited out for it, until one is owned', () => {
            expect(near(demons)).toContain('Abyssal whip');
            expect(paramsOf(chaeldar, view(demons)).loot).toEqual([]);
            expect(near({ ...demons, worn: ['Abyssal whip', 'Nose peg'] })).not.toContain('Abyssal whip');
            expect(near({ ...TOWER, task: 'Bloodveld' })).not.toContain('Abyssal whip');
        });

        test('goes on over the sword once nothing fights the bot, and the fight goes on with it', () => {
            const held: Opts = { ...demons, pack: ['Abyssal whip'] };
            const { until } = phaseOf(chaeldar, chosen(chaeldar, view(demons))!);
            expect(until!(view(demons))).toBe(false);
            // not at a kill with the next one on the bot either: no wield starts in a fight, it would be waited out
            expect(until!(view({ ...held, fighting: 'Abyssal demon', killed: 0 }))).toBe(false);
            const free = view(held);
            expect([until!(free), chosen(chaeldar, free)]).toEqual([true, 'regear']);
            expect(slayerRegear(free)).toEqual(['^Abyssal whip$']);
            const worn = view({ ...demons, worn: ['Abyssal whip', 'Nose peg'], pack: ['Dragon longsword'] });
            expect([chosen(chaeldar, worn), slayerRegear(worn), until!(worn)]).toEqual(['fight', [], false]);
        });

        test('one that cannot be put on ends no fight', () => {
            const held: Opts = { ...demons, pack: ['Abyssal whip'] };
            const { until } = phaseOf(chaeldar, 'fight');
            for (const o of [{ levels: { Attack: 69 } }, { counts: { regearFailed: 1 } }] as Opts[]) {
                const v = view({ ...held, ...o });
                expect([chosen(chaeldar, v), until!(v)]).toEqual(['fight', false]);
            }
            const failed = { status: 'failed', reason: '' } as TaskResult;
            expect(phaseOf(chaeldar, 'regear').counts!(failed, view(held))).toEqual(['regearFailed']);
        });

        test('waits while the task is fought with a weapon of its own, and stays in the pack at a bank', () => {
            const kurask: Opts = { task: 'Kurask', slayer: 90, combat: 126, worn: ['Leaf-bladed spear'] };
            expect(slayerRegear(view({ ...kurask, pack: ['Abyssal whip'] }))).toEqual([]);
            const banked: Opts = { task: 'Goblins', combat: 126, at: [2722, 3493], fish: 0, bankFish: 40 };
            const v = view({ ...banked, worn: ['Abyssal whip', 'Nose peg'], pack: ['Dragon longsword'] });
            expect(chosen(chaeldar, v)).toBe('restock');
            const { depositAllExcept } = paramsOf(chaeldar, v) as { depositAllExcept: string[] };
            expect([depositAllExcept.includes('Abyssal whip'), depositAllExcept.includes('Dragon longsword')]).toEqual([
                true,
                false,
            ]);
        });
    });

    test('no ping-pong: the Dramen staff worn with a task live regears, with nothing to ask for it does not', () => {
        const worn = { ...outside, worn: ['Dramen staff'], pack: ['Dragon longsword'] };
        expect(chosen(chaeldar, view({ ...worn, task: 'Goblins' }))).toBe('regear');
        const idle = view({ ...worn, task: null });
        expect(chosen(chaeldar, idle)).not.toBe('regear');
        expect(slayerRegear(idle)).toEqual([]);
    });

    test('a Kalphite task with no Rope or pass left ends the plan by name, but not once they are used up on the way in', () => {
        const kit = ['Rope', 'Shantay pass'];
        expect([[], ['Rope'], ['Shantay pass'], kit].map(pack => noKit({ pack }))).toEqual([true, true, true, false]);
        expect(noKit({ pack: [], task: 'Goblins' })).toBe(false);
        expect(noKit({ pack: [], task: null })).toBe(false);
        expect(noKit({ pack: [], at: [3492, 9518], level: 2 })).toBe(false);
        // another reason it cannot be fought is not waited for
        expect(noKit({ pack: kit, combat: 99 })).toBe(false);
    });

    test('a Kalphite task is fought inside the lair, entered by a rope on the tunnel entrance', () => {
        const kalphite = {
            task: 'Kalphite',
            combat: 126,
            pack: ['Rope', 'Shantay pass'],
            bankFish: 40,
            fish: 10,
            at: [3227, 3110] as [number, number],
        };
        expect(chosen(chaeldar, view(kalphite))).toBe('rope');
        expect(chosen(chaeldar, view({ ...kalphite, ran: { rope: 1 }, last: { phase: 'rope', status: 'done' } }))).toBe(
            'enter-ladder',
        );
        // Inside, fought; a finished task leaves by the ladder; the fish short, the flee goes to the ladder foot.
        const inside = { ...kalphite, at: [3492, 9518] as [number, number], level: 2 };
        expect(chosen(chaeldar, view(inside))).toBe('fight');
        expect(chosen(chaeldar, view({ ...inside, task: null }))).toBe('leave-ladder');
        const fled = view({ ...inside, fighting: 'Kalphite Worker', fish: 1 });
        expect(chosen(chaeldar, fled)).toBe('flee');
        expect(paramsOf(chaeldar, fled)).toMatchObject({ to: { x: 3483, z: 9509 }, flee: true });
    });
});

const spawnRows = (npc: string, layer: number) => {
    const text = readFileSync(join(REPO_ROOT, 'wiki/npcs', `${npc}.md`), 'utf8');
    return [...text.matchAll(/^\| \[Brimhaven Dungeon\][^|]*\| \([^)]*\)(?: L\d)? \| ([^|]+) \|/gm)]
        .map(m => m[1]!.trim())
        .filter(b => b.endsWith(' L2') === (layer === 2))
        .map(b => {
            const n = b.replace(/ L2$/, '').match(/\d+/g)!.map(Number);
            return n.length === 4 ? { x: [n[0]!, n[1]!], z: [n[2]!, n[3]!] } : { x: [n[0]!, n[0]!], z: [n[1]!, n[1]!] };
        });
};
const spawnWithin = (a: { x: number; z: number; radius: number }, b: { x: number[]; z: number[] }, wander: number) =>
    [b.x[0]!, b.x[1]!].every(x => [b.z[0]!, b.z[1]!].every(z => Math.hypot(x - a.x, z - a.z) + wander <= a.radius));

describe('the Brimhaven Dungeon: fire giants, greater demons and bronze dragons', () => {
    const rich = {
        task: 'Fire Giants',
        combat: 126,
        coins: 1000,
        pack: ['Steel axe'],
        bankFish: 40,
        bankCoins: 5000,
        fish: 24,
        prayer: { points: 80, level: 88 },
    };
    const dock = { ...rich, at: [2679, 3275] as [number, number] };
    const island = { ...rich, at: [2745, 3152] as [number, number] };
    const inside = { ...rich, at: [2661, 9490] as [number, number] };
    const demons = { ...rich, task: 'Greater Demons', at: [2640, 9490] as [number, number], level: 2 };
    const paid = { counts: { paid: 1 }, coins: 125 };

    test('from the dock: the captain, the gangplank, Saniboch, then the entrance, with a wait for the teleport to land', () => {
        const out = view(dock);
        expect(chosen(chaeldar, out)).toBe('sail-in');
        expect(paramsOf(chaeldar, out)).toMatchObject({
            npc: 'Captain Barnaby',
            at: { x: 2679, z: 3275 },
            choices: ['Yes please'],
            travels: true,
        });
        const deck = { ...rich, at: [2774, 3234] as [number, number], level: 1 };
        expect(chosen(chaeldar, view(deck))).toBe('disembark');
        expect(paramsOf(chaeldar, view(deck))).toMatchObject({
            name: '^Gangplank$',
            tile: { x: 2774, z: 3234, level: 1 },
        });
        expect(chosen(chaeldar, view(island))).toBe('pay-entry');
        expect(paramsOf(chaeldar, view(island))).toMatchObject({ target: 'npc', name: '^Saniboch$', option: '^Pay$' });
        const payer = phaseOf(chaeldar, 'pay-entry');
        expect(payer.counts?.({ status: 'done' } as TaskResult, view(island))).toEqual(['paid']);
        expect(payer.counts?.({ status: 'failed' } as TaskResult, view(island))).toEqual([]);
        // Paid: the entrance (which counts the entry), and never a second payment while it lands.
        expect(chosen(chaeldar, view({ ...island, ...paid }))).toBe('enter-ladder');
        expect(paramsOf(chaeldar, view({ ...island, ...paid }))).toMatchObject({
            name: '^Dungeon entrance$',
            option: '^Enter$',
        });
        expect(phaseOf(chaeldar, 'enter-ladder').counts?.({ status: 'done' } as TaskResult, view(island))).toEqual([
            'entered',
            'entries:fire giants:0',
        ]);
        const clicked = {
            ...island,
            coins: 125,
            counts: { paid: 1, entered: 1 },
            last: { phase: 'enter-ladder', status: 'done' as const },
        };
        expect(chosen(chaeldar, view(clicked))).toBe('await-entry');
        // A payment failed: the entrance is tried anyway (the game answers, and the fails end the plan).
        expect(chosen(chaeldar, view({ ...island, last: { phase: 'pay-entry', status: 'failed' } }))).toBe(
            'enter-ladder',
        );
    });

    test('an entry that has not landed is waited for again, never paid or clicked a second time', () => {
        const unlanded = {
            ...island,
            coins: 125,
            counts: { paid: 1, entered: 1 },
            last: { phase: 'await-entry', status: 'done' as const },
        };
        expect(chosen(chaeldar, view(unlanded))).toBe('await-entry');
    });

    test('the Saniboch fee is bounded: a coin reserve beyond it, and two entries an assignment', () => {
        // The pack holds the fee and fares but not the reserve, and the bank nothing: no way in, so the task is rerolled.
        expect(chosen(chaeldar, view({ ...dock, coins: 1000, bankCoins: 0 }))).toBe('reroll');
        const withReserve = { ...dock, coins: 1000 + ENTRY_COIN_RESERVE, bankCoins: 0 };
        expect(chosen(chaeldar, view(withReserve))).toBe('sail-in');
        // Two entries made for this assignment (the first one, ordinal 0): the third is not paid for.
        const twice = { ...dock, counts: { 'entries:fire giants:0': MAX_ENTRIES } };
        expect(chosen(chaeldar, view(twice))).toBe('reroll');
        expect(phaseOf(chaeldar, 'enter-ladder').counts?.({ status: 'done' } as TaskResult, view(island))).toContain(
            'entries:fire giants:0',
        );
        // A new assignment (or a reroll) starts a new count: the entries of finished tasks do not carry over.
        expect(chosen(chaeldar, view({ ...twice, ran: { 'slayer-assign': 1 } }))).toBe('sail-in');
        // Two tasks of the same monster with one entry each: the third task's first entry is still gettable.
        const oneEach = {
            ...dock,
            ran: { 'slayer-assign': 2 },
            counts: { 'entries:fire giants:0': 1, 'entries:fire giants:1': 1 },
        };
        expect(chosen(chaeldar, view(oneEach))).toBe('sail-in');
    });

    test('the island phases retry a failure, bounded by maxFails', () => {
        for (const name of ['disembark', 'sail-home', 'sail-in', 'enter-ladder']) {
            const p = phaseOf(chaeldar, name);
            expect(p.onFail).toBe('retry');
            expect(p.maxFails).toBeGreaterThan(1);
        }
    });

    test('the coins of the fee and fares and an axe come from the bank first; with neither the task is rerolled', () => {
        const noCoins = view({ ...dock, coins: 100 });
        expect(chosen(chaeldar, noCoins)).toBe('restock');
        const withdraw = (paramsOf(chaeldar, noCoins).withdraw as { item: string; count: number }[]).map(w => [
            w.item,
            w.count,
        ]);
        expect(withdraw).toContainEqual(['Coins', 1000]);
        expect(paramsOf(chaeldar, noCoins)).toMatchObject({ area: { x: 2655, z: 3283 } });
        const noAxe = view({ ...dock, pack: [], bankItems: { 'Bronze axe': 1 } });
        expect(chosen(chaeldar, noAxe)).toBe('restock');
        expect(paramsOf(chaeldar, noAxe).withdraw).toContainEqual({ best: 'axe' });
        // The coins and the axe are kept through a restock (never deposited), not just withdrawn.
        for (const keep of ['Coins', 'Bronze axe', 'Rune axe'])
            expect(paramsOf(chaeldar, noAxe).depositAllExcept).toContain(keep);
        // A bank seen with neither coins nor an axe: not gettable, so the task goes down the reroll path.
        const broke = view({ ...dock, coins: 100, pack: [], bankCoins: 0 });
        expect(chosen(chaeldar, broke)).toBe('reroll');
        // Too weak for the floor.
        expect(chosen(chaeldar, view({ ...dock, combat: 85 }))).toBe('reroll');
    });

    test('with the Prayer points low the altar of East Ardougne comes first, once the pack is ready', () => {
        const low = { ...dock, prayer: { points: 10, level: 88 } };
        expect(chosen(chaeldar, view(low))).toBe('altar');
        expect(paramsOf(chaeldar, view(low))).toMatchObject({
            name: '^Altar( of Guthix)?$',
            option: '^Pray-at$',
            at: { x: 2616, z: 3309 },
        });
        // Not on the island or inside (no altar), nor with the points up, nor after a failed try, nor below the prayer's level.
        expect(chosen(chaeldar, view({ ...low, at: [2745, 3152] }))).not.toBe('altar');
        expect(chosen(chaeldar, view({ ...low, at: [2661, 9490] }))).not.toBe('altar');
        expect(chosen(chaeldar, view({ ...dock, prayer: { points: 80, level: 88 } }))).toBe('sail-in');
        expect(chosen(chaeldar, view({ ...low, counts: { 'altarFailed:0': 1 } }))).toBe('sail-in');
        // (Without the Prayer level there is no flick, so the fish top-up comes before the ship, as for any island spot.)
        expect(chosen(chaeldar, view({ ...low, prayer: { points: 10, level: 40 } }))).not.toBe('altar');
        // Without the coins and the axe the restock comes first, then the altar.
        expect(chosen(chaeldar, view({ ...low, coins: 100 }))).toBe('restock');
    });

    test('any other protected fight about to begin with next to no Prayer points prays first, at the nearest mainland altar', () => {
        const spent = { points: 0, level: 80 };
        const falador = { task: 'hellhounds', combat: 100, fish: 20, key: true, at: [2946, 3368] as [number, number] };
        expect(chosen(chaeldar, view({ ...falador, prayer: spent }))).toBe('altar');
        // Falador: the Druids' Circle by Taverley; the shed out of Zanaris: Lumbridge's church.
        expect(paramsOf(chaeldar, view({ ...falador, prayer: spent }))).toMatchObject({ at: { x: 2924, z: 3483 } });
        const shed = { ...falador, at: [3202, 3173] as [number, number], prayer: spent };
        expect(paramsOf(chaeldar, view(shed))).toMatchObject({ at: { x: 3242, z: 3205 } });
        // At the spot itself the trip is still made (underground: the surface above decides which altar), but never in a fight.
        const there = { ...falador, at: [2859, 9845] as [number, number], prayer: spent };
        expect(paramsOf(chaeldar, view(there))).toMatchObject({ at: { x: 2924, z: 3483 } });
        expect(chosen(chaeldar, view({ ...there, fighting: 'Hellhound' }))).not.toBe('altar');
        // The flick barely drains: a tenth of the level is enough. After one failed try the run fights on without it.
        expect(chosen(chaeldar, view({ ...falador, prayer: { points: 8, level: 80 } }))).toBe('fight-sparse');
        expect(chosen(chaeldar, view({ ...falador, prayer: { points: 7, level: 80 } }))).toBe('altar');
        expect(chosen(chaeldar, view({ ...falador, prayer: spent, counts: { 'altarFailed:0': 1 } }))).not.toBe('altar');
        // The next assignment tries again: it may not begin at 0 points for an earlier task's failed trip.
        const next = { ...falador, prayer: spent, counts: { 'altarFailed:0': 1 }, ran: { 'slayer-assign': 1 } };
        expect(chosen(chaeldar, view(next))).toBe('altar');
        // A Fremennik spot prays at Seers', on its own side of White Wolf Mountain, though the Druids' Circle is nearer on the map.
        const cave = {
            ...falador,
            task: 'cockatrice',
            worn: ['Mirror shield'],
            at: [2799, 3618] as [number, number],
            prayer: spent,
        };
        expect(chosen(chaeldar, view(cave))).toBe('altar');
        expect(paramsOf(chaeldar, view(cave))).toMatchObject({ at: { x: 2693, z: 3462 } });
        // Without the prayer's level there is nothing to flick.
        expect(chosen(chaeldar, view({ ...falador, prayer: { points: 0, level: 40 } }))).not.toBe('altar');
    });

    describe('potions', () => {
        const at = HOUNDS_DOSE;

        test('a dose of each is drunk at the spot, then the fight goes on until half the boost is gone', () => {
            expect(chosen(chaeldar, view(at))).toBe('drink');
            expect(paramsOf(chaeldar, view(at))).toEqual({ potions: ['Super strength', 'Super attack'] });
            // 99 gives 19: the next dose is due at 9.
            const fight = phaseOf(chaeldar, 'fight-sparse');
            const up = view({ ...at, boost: { Attack: 10, Strength: 10 } });
            expect(chosen(chaeldar, up)).toBe('fight-sparse');
            expect(fight.until!(up)).toBe(false);
            const worn = view({ ...at, boost: { Attack: 10, Strength: 9 } });
            expect(fight.until!(worn)).toBe(true);
            expect(paramsOf(chaeldar, worn)).toEqual({ potions: ['Super strength'] });
        });

        test('the fight is not stopped for a dose while something is on the bot: the kill comes first', () => {
            const v = view(at);
            const hound = { index: 5, name: 'Hellhound', healthPercent: 60, options: ['Attack'], distance: 1 };
            const fighting = {
                ...v,
                state: {
                    ...v.state,
                    combatEvents: [],
                    nearbyNpcs: [hound],
                    player: { combat: { inCombat: true, targetIndex: 5, targetType: 'npc' } },
                },
            } as unknown as PlanView;
            const { until } = phaseOf(chaeldar, 'fight-sparse');
            expect(until!(fighting)).toBe(false);
            expect(until!(v)).toBe(true);
        });

        test('at the kill the dose is drunk at once, though the next hound is on the bot', () => {
            const on = { ...at, fighting: 'Hellhound' };
            const { until } = phaseOf(chaeldar, 'fight-sparse');
            expect([0, 1, 2].map(killed => until!(view({ ...on, killed })))).toEqual([true, true, false]);
            const v = view({ ...on, killed: 0 });
            expect(chosen(chaeldar, v)).toBe('drink');
            expect(phaseOf(chaeldar, 'drink').atOnce!(v)).toBe(true);
            expect(until!(view({ ...on, boost: { Attack: 19, Strength: 19 }, killed: 0 }))).toBe(false);
        });

        test('not on the way there, without a potion, for the last kills, or after a failed drink', () => {
            const none = [
                { ...at, at: [2946, 3368] as [number, number] },
                { ...at, pack: [] },
                { ...at, kills: 3 },
                { ...at, counts: { drinkFailed: 1 } },
            ];
            for (const o of none) {
                expect(chosen(chaeldar, view(o))).not.toBe('drink');
                expect(phaseOf(chaeldar, 'fight-sparse').until!(view(o))).toBe(false);
            }
        });

        test('the plain potions stand in for the super ones, and are drunk again at their own half', () => {
            const plain = { ...at, pack: ['Attack potion(1)', 'Strength potion(4)'] };
            expect(paramsOf(chaeldar, view(plain))).toEqual({ potions: ['Strength potion', 'Attack potion'] });
            // 99 gives 12.
            expect(chosen(chaeldar, view({ ...plain, boost: { Attack: 7, Strength: 7 } }))).toBe('fight-sparse');
            expect(chosen(chaeldar, view({ ...plain, boost: { Attack: 6, Strength: 7 } }))).toBe('drink');
        });

        test('banked Strength potions are worth a restock on the way, Attack ones only come along with one', () => {
            const away = { ...at, at: [2946, 3368] as [number, number], pack: ['Super attack(3)'] };
            expect(chosen(chaeldar, view({ ...away, bankItems: { 'Super strength(3)': 5 } }))).toBe('restock');
            expect(chosen(chaeldar, view({ ...away, pack: [], bankItems: { 'Super attack(3)': 5 } }))).not.toBe(
                'restock',
            );
            for (const kept of ['Super strength(3)', 'Super attack(1)', 'Strength potion(4)'])
                expect(KEEP).toContain(kept);
        });

        test('after a restock no task wants another: at its own bank, or at any on the way to one behind the barrier (c5slay stood at Catherby with 11 fish of the 12 for the Werewolves, 2026-12-24)', () => {
            let seen = 0;
            for (const plan of [chaeldar])
                for (const { key, quest, bank: own } of SLAYER_SPOTS) {
                    // Chaeldar's spots hold the other plans' tasks behind the barrier: the hungriest of them is swept for all three.
                    const everywhere = quest !== undefined && (plan === chaeldar || key === 'werewolves');
                    const banks = everywhere ? [...new Set(SLAYER_SPOTS.map(sp => sp.bank))] : [own];
                    for (const bank of banks)
                        for (const pack of [USUAL, CROWDED])
                            for (const bankItems of bank === own ? STORES : STORES.slice(0, 2)) {
                                const end = afterRestock(plan, {
                                    ...FULL_BANK,
                                    task: key,
                                    at: bankTile(bank),
                                    pack,
                                    bankItems,
                                });
                                // No restock to make, or the plan ends by a requirement's name (a Kalphite task without its Rope).
                                if (end === undefined || endsOn(plan, end.after).length > 0) continue;
                                seen++;
                                const state = [plan.name, key, bank, pack.length, Object.keys(bankItems).length];
                                expect([...state, end.slots <= 28]).toEqual([...state, true]);
                                // One pack is too full for it: the plan's end names that (below).
                                if (key === 'werewolves' && bank === 'al-kharid-bank' && pack === CROWDED) continue;
                                expect([...state, end.next]).not.toEqual([...state, 'restock']);
                                expect([...state, end.next]).not.toEqual([...state, undefined]);
                            }
                }
            expect(seen).toBeGreaterThan(500);
        });

        test('a pack with no room for the food the task asks ends the plan by that name; a bank short of it by the requirement', () => {
            const full = {
                ...FULL_BANK,
                task: 'werewolves',
                at: bankTile('al-kharid-bank'),
                pack: CROWDED,
                bankItems: {},
            };
            const { next, after } = afterRestock(chaeldar, full)!;
            expect(next).toBe('restock');
            for (const plan of [chaeldar]) expect(named(plan, after)).toBe('no-room-for-food');
            const fed = afterRestock(chaeldar, { ...full, at: bankTile('catherby-bank'), pack: USUAL })!;
            expect(named(chaeldar, fed.after)).toBeUndefined();
            const done = { phase: 'restock', status: 'done' } as const;
            const short = view({
                ...full,
                at: bankTile('catherby-bank'),
                pack: USUAL,
                fish: 1,
                bankFish: 9,
                last: done,
            });
            expect(named(chaeldar, short)).toBeUndefined();
            expect(endsOn(chaeldar, short)).toEqual([
                expect.stringContaining("fish (or the spot's minimum) in the pack and the bank"),
            ]);
        });

        test('a crowded pack takes fewer potions, or none: the fish stay over the floor of the fights banked there', () => {
            const store = { 'Super strength(3)': 9, 'Super attack(3)': 9 };
            const low = { ...at, at: [2946, 3368] as [number, number], fish: 0, bankFish: 90, pack: [] as string[] };
            const taken = (pack: string[]) => {
                const { withdraw } = paramsOf(chaeldar, view({ ...low, pack, bankItems: store })) as {
                    withdraw: { item: string; count: number }[];
                };
                // A potion is listed twice: once for the part-used vial, then to fill.
                const of = (item: string) => Math.max(0, ...withdraw.filter(w => w.item === item).map(w => w.count));
                return { fish: foodCount(withdraw), strength: of('Super strength(3)'), attack: of('Super attack(3)') };
            };
            const kit = KEEP.filter(k => !/potion|Super|rune$|Coins|gem|staff|key/i.test(k));
            const loads = [0, 6, 11, 13, 16].map(n => taken(kit.slice(0, n)));
            expect(loads[0]).toMatchObject({ strength: 2, attack: 2 });
            expect(loads.at(-1)).toMatchObject({ strength: 0, attack: 0 });
            expect(loads.some(l => l.strength === 1 && l.attack === 1)).toBe(true);
            // More held than fit, none banked: they are banked and the fitting ones taken out again.
            const over = ['Super strength(3)', 'Super strength(3)', 'Super strength(3)'];
            const { withdraw } = paramsOf(chaeldar, view({ ...low, pack: over })) as { withdraw: { item: string }[] };
            expect(withdraw.map(w => w.item)).toContain('Super strength(3)');
            // Black demons, banked there too, are left under 10 fish.
            for (const l of loads) expect(l.fish).toBeGreaterThanOrEqual(10);
        });
    });

    test('with the task done and no fish left the flee goes to the nearest bank, not Zanaris (no walk gets there without the staff worn)', () => {
        const spent = {
            task: null,
            combat: 100,
            fish: 0,
            bankFish: 40,
            at: [2856, 9838] as [number, number],
            fighting: 'Hellhound',
        };
        expect(chosen(chaeldar, view(spent))).toBe('flee');
        const { x, z } = paramsOf(chaeldar, view(spent)).to as { x: number; z: number };
        expect(Math.max(Math.abs(x - 2946), Math.abs(z - 3368))).toBeLessThan(10);
    });

    test('inside, the fight is the spot with its area, the wild dogs fought back; the second layer for the demons', () => {
        expect(chosen(chaeldar, view(inside))).toBe('fight-sparse');
        expect(paramsOf(chaeldar, view(inside))).toMatchObject({
            target: 'Fire giant',
            area: { x: 2661, z: 9490, radius: 18 },
            prefer: { x: 2660, z: 9481, radius: 9 },
            fightBack: true,
            buryBones: true,
        });
        expect(paramsOf(chaeldar, view(demons))).toMatchObject({
            target: 'Greater demon',
            area: { x: 2637, z: 9490, radius: 24, level: 2 },
            fightBack: true,
        });
        // The coins are not asked for again inside (the fee is paid), nor the axe.
        expect(chosen(chaeldar, view({ ...inside, coins: 0, pack: [] }))).toBe('fight-sparse');
    });

    test('a hit by a dog with the fish short climbs out (no finish fight in a ladder dungeon); the flee goes to the landing', () => {
        const dog = view({ ...demons, fighting: 'Wild dog', fish: 3 });
        expect(chosen(chaeldar, dog)).toBe('leave-ladder');
        const fled = view({ ...inside, fighting: 'Fire giant', fish: 1 });
        expect(chosen(chaeldar, fled)).toBe('flee');
        expect(paramsOf(chaeldar, fled)).toMatchObject({ to: { x: 2713, z: 9564 }, flee: true });
        const done = view({ ...inside, task: null });
        expect(chosen(chaeldar, done)).toBe('leave-ladder');
        expect(paramsOf(chaeldar, done)).toMatchObject({ name: '^Exit$', option: '^Leave$', at: { x: 2713, z: 9564 } });
    });

    test('back on the island with nothing to do there (task done, fish or coins short): by ship to Ardougne, then over its gangplank', () => {
        const done = view({ ...island, task: null });
        expect(chosen(chaeldar, done)).toBe('sail-home');
        expect(paramsOf(chaeldar, done)).toMatchObject({
            npc: 'Customs officer',
            at: { x: 2772, z: 3228 },
            travels: true,
        });
        expect(chosen(chaeldar, view({ ...island, fish: 2 }))).toBe('sail-home');
        expect(chosen(chaeldar, view({ ...island, coins: 100 }))).toBe('sail-home');
        const deck = view({ ...rich, task: null, at: [2683, 3268], level: 1 });
        expect(chosen(chaeldar, deck)).toBe('disembark');
        expect(paramsOf(chaeldar, deck)).toMatchObject({ tile: { x: 2683, z: 3269, level: 1 } });
    });

    test('the areas cover every spawn box of the wiki on their layer, wander included', () => {
        const fire = spotOfKey('fire giants').area;
        const first = spawnRows('fire-giant', 0);
        expect(first.length).toBe(3);
        for (const b of first) expect(spawnWithin(fire, b, 3), JSON.stringify(b)).toBe(true);
        // The part fought in first holds the three southern giants whole, and neither of the others.
        const { prefer } = spotOfKey('fire giants');
        expect(first.map(b => spawnWithin(prefer!, b, 3)).filter(Boolean).length).toBe(1);
        expect(spawnWithin(prefer!, { x: [2655, 2664], z: [9480, 9482] }, 3)).toBe(true);
        const demon = spotOfKey('greater demons').area;
        const second = spawnRows('greater-demon', 2);
        expect(second.length).toBe(5);
        for (const b of second) expect(spawnWithin(demon, b, 6), JSON.stringify(b)).toBe(true);
    });

    test('bronze dragons: the lair east of the landing, on the first layer, covering its three spawns with the wander', () => {
        const dragons = spotOfKey('bronze dragons');
        const rows = spawnRows('bronze-dragon', 0);
        expect(rows.length).toBe(3);
        for (const b of rows) expect(spawnWithin(dragons.area, b, 3), JSON.stringify(b)).toBe(true);
        expect(dragons).toMatchObject({ bank: 'ardougne-south-bank', respawn: 60, bones: true });
        expect(dragons.ladder!.name).toBe('brimhaven-dungeon');
        // Inside the dungeon wherever the area reaches, so the way out and the flee see the bot as there.
        const l = dragons.ladder!;
        for (const [x, z] of [
            [dragons.area.x - dragons.area.radius, dragons.area.z - dragons.area.radius],
            [dragons.area.x + dragons.area.radius, dragons.area.z + dragons.area.radius],
        ] as [number, number][])
            expect(l.inside(x, z), `${x},${z}`).toBe(true);
        // The surface entrance and the town stay outside.
        expect(l.inside(2743, 3153)).toBe(false);
        expect(l.defend).toContain('Bronze dragon');
    });

    test("a bronze dragon task needs the Dragonfire shield (pack or worn), else it is rerolled; with it the way is the giants'", () => {
        const task = { ...rich, task: 'Bronze Dragons', pack: ['Steel axe', 'Dragonfire shield'] };
        expect(chosen(chaeldar, view({ ...task, at: [2679, 3275] }))).toBe('sail-in');
        const lair = { ...task, at: [2735, 9487] as [number, number] };
        expect(chosen(chaeldar, view(lair))).toBe('fight-sparse');
        expect(paramsOf(chaeldar, view(lair))).toMatchObject({
            target: 'Bronze dragon',
            area: { x: 2735, z: 9487, radius: 14 },
            fightBack: true,
            buryBones: true,
            wear: ['Dragonfire shield'],
        });
        // Worn already (the fight put it on): the task goes on, with nothing more to wear.
        const wornShield = { ...lair, pack: ['Steel axe'], worn: ['Dragonfire shield'] };
        expect(chosen(chaeldar, view(wornShield))).toBe('fight-sparse');
        expect(paramsOf(chaeldar, view(wornShield))).toMatchObject({ wear: [] });
        // No shield: rerolled at the dock and on the island, never fought bare (a live combat-126 bot died in two kills).
        const bare = { ...rich, task: 'Bronze Dragons', at: [2679, 3275] as [number, number] };
        expect(chosen(chaeldar, view(bare))).toBe('reroll');
        // The fight ends at the fish minimum and leaves through the landing, as for the giants.
        expect(chosen(chaeldar, view({ ...lair, fighting: 'Bronze dragon', fish: 1 }))).toBe('flee');
        // Under the floor of the dungeon spots it is rerolled.
        expect(chosen(chaeldar, view({ ...task, at: [2679, 3275], combat: 90 }))).toBe('reroll');
    });

    test('the fish leave a slot for the axe the bank hands over, with the shield, staff, gem and coins already in the pack', () => {
        const noAxe = view({
            ...dock,
            task: 'Bronze Dragons',
            coins: 100,
            pack: ['Dragonfire shield', 'Dramen staff', 'Enchanted gem', 'Coins'],
            bankItems: { 'Steel axe': 1 },
        });
        // The state's pack is what the slot count reads: shield, staff, gem and coins are four of its items.
        expect(chosen(chaeldar, noAxe)).toBe('restock');
        const fishTaken = foodCount(paramsOf(chaeldar, noAxe).withdraw);
        // 28 slots less the four held, the axe and the two reserved ones.
        expect(fishTaken).toBe(21);
    });

    test('the fish leave a slot for the axe too when the pack also holds the teleport runes', () => {
        const withRunes = view({
            ...dock,
            task: 'Bronze Dragons',
            coins: 100,
            pack: ['Dragonfire shield', 'Dramen staff', 'Enchanted gem', 'Coins', ...TELEPORT_RUNES.map(r => r.item)],
            bankItems: { 'Steel axe': 1 },
        });
        expect(chosen(chaeldar, withRunes)).toBe('restock');
        const fishTaken = foodCount(paramsOf(chaeldar, withRunes).withdraw);
        // 28 slots less the nine held (shield, staff, gem, coins, five runes), the axe and the two reserved ones.
        expect(fishTaken).toBe(16);
    });

    test('the entry coins are the fee and both fares, and the axe is any of the bank axes', () => {
        const ladder = spotOfKey('fire giants').ladder!;
        expect(ladder.fee!.coins).toBe(875);
        const isle = spotOfKey('fire giants').isle!;
        expect(ladder.fee!.carry + isle.fare * 2).toBeGreaterThanOrEqual(ladder.fee!.coins + isle.fare * 2);
        // The fee is Saniboch's (karam_dungeon.rs2) and the fares are the captains' (learnings/ships.md).
        const rs2 = readFileSync(join(CONTENT, 'areas/area_karamja/scripts/karam_dungeon.rs2'), 'utf8');
        expect(rs2).toContain(`inv_del(inv, coins, ${ladder.fee!.coins})`);
        expect(rs2).toMatch(/%karam_dungeon_varbit = \^false;\s*p_teleport\(0_42_149_25_28\)/);
    });
});

describe('plan lint: computed params', () => {
    test('every computed phase gives params its task accepts, in the states it is chosen in', () => {
        const states: Opts[] = [
            { task: 'Goblins' },
            BLOODVELD_THERE,
            { task: 'Banshees', coins: 1000 },
            { task: 'Rockslugs', kills: 2, coins: 5000 },
            { task: 'Hellhounds', combat: 126 },
            { task: 'Greater Demons', combat: 126 },
            { task: 'Fire Giants', combat: 126, coins: 1000, pack: ['Steel axe'], at: [2679, 3275] },
            { task: 'Fire Giants', combat: 126, coins: 100, at: [2679, 3275], bankFish: 40 },
            { task: 'Fire Giants', combat: 126, coins: 1000, pack: ['Steel axe'], at: [2745, 3152] },
            { task: 'Fire Giants', combat: 126, coins: 1000, level: 1, at: [2774, 3234] },
            { task: 'Greater Demons', combat: 126, coins: 100, at: [2745, 3152], fish: 2 },
            { task: 'Greater Demons', combat: 126, at: [2640, 9490], level: 2 },
            { task: 'Greater Demons', combat: 126, at: [2640, 9490], level: 2, fighting: 'Wild dog', fish: 3 },
            { task: 'Fire Giants', combat: 126, at: [2661, 9490], fighting: 'Fire giant', fish: 1 },
            { task: null },
            { gem: false, coins: 50 },
            { task: 'Goblins', fish: 1, bankFish: 40 },
            { task: 'Goblins', fighting: 'Goblin', fish: 1 },
        ];
        for (const plan of [chaeldar])
            for (const o of states) {
                const p = pickPhase(plan, view(o));
                if (!p) continue;
                const params = typeof p.params === 'function' ? p.params(view(o)) : p.params;
                const parsed = p.task.params.safeParse(params);
                expect(parsed.success, `${plan.name} ${p.name} ${JSON.stringify(o)}`).toBe(true);
            }
    });
});

// A row of wiki/npcs/<npc>.md: the box is `x a-b, z c-d` or one tile `(x, z)`.
function boxes(npc: string): { x: [number, number]; z: [number, number] }[] {
    const text = readFileSync(join(REPO_ROOT, 'wiki/npcs', `${npc}.md`), 'utf8');
    return [...text.matchAll(/^\| \[[^\]]+\]\([^)]*\) \| \([^)]*\) \| ([^|]+) \|/gm)].map(m => {
        const box = m[1]!.trim();
        const r = /^x (\d+)-(\d+), z (\d+)-(\d+)$/.exec(box);
        if (r) return { x: [Number(r[1]), Number(r[2])], z: [Number(r[3]), Number(r[4])] };
        const t = /^\((\d+), (\d+)\)$/.exec(box)!;
        return { x: [Number(t[1]), Number(t[1])], z: [Number(t[2]), Number(t[2])] };
    });
}
const covered = (a: { x: number; z: number; radius: number }, b: { x: [number, number]; z: [number, number] }) =>
    b.x[0] >= a.x - a.radius && b.x[1] <= a.x + a.radius && b.z[0] >= a.z - a.radius && b.z[1] <= a.z + a.radius;

/** The NPC spawns of a map square from its .jm2 (`<floor> <x> <z>: <npc id>` rows), by NPC name in npc.pack, as world tiles. */
function mapSpawns(square: string, namePrefix: string): { x: number; z: number; floor: number }[] {
    const [mx, mz] = square.slice(1).split('_').map(Number) as [number, number];
    const pack = readFileSync(join(CONTENT, '../pack/npc.pack'), 'utf8');
    const ids = new Set(
        [...pack.matchAll(/^(\d+)=(\w+)$/gm)].filter(m => m[2]!.startsWith(namePrefix)).map(m => Number(m[1])),
    );
    const text = readFileSync(join(CONTENT, '../maps', `${square}.jm2`), 'utf8');
    return [...text.matchAll(/^(\d+) (\d+) (\d+): (\d+)$/gm)]
        .filter(m => ids.has(Number(m[4])))
        .map(m => ({ floor: Number(m[1]), x: mx * 64 + Number(m[2]), z: mz * 64 + Number(m[3]) }));
}

const TROLL_TRIP = { task: 'Trolls', combat: 126, fish: 20, bankFish: 40 };
const TROLL_BANK = [2809, 3441] as [number, number];
const TROLL_POCKET = [2872, 3584] as [number, number];
const TROLL_CROSSING = [2860, 3604] as [number, number];

// A Mountain Troll beside the bot: attacking it (`attacking`), or only standing there with the flag of a fight long over.
const besideTroll = (attacking: boolean, o: Parameters<typeof view>[0]) => {
    const base = view({ ...TROLL_TRIP, ...o, at: TROLL_POCKET, hp: [55, 99], fighting: 'Mountain Troll' });
    const npcs = world()
        .npcBeside('Mountain Troll', { attacking, options: ['Attack'] })
        .build().nearbyNpcs;
    const player = { ...base.state.player, combat: { inCombat: true, lastDamageTick: 0 } };
    return { ...base, state: { ...base.state, tick: 500, player, nearbyNpcs: npcs } } as unknown as PlanView;
};

/** On a trolls trip with fish and HP enough, with these counts. */
const trollTrip = (at: [number, number], counts: Record<string, number>, o: object = {}) =>
    view({ ...TROLL_TRIP, at, hp: [95, 99], ...o, counts });

describe("Death Plateau: the trolls keep out of the Thrower Trolls' range", () => {
    const trolls = spotOfKey('trolls');
    const area = trolls.area;
    const THROWER_HUNT_RANGE = 8;
    // The bot attacks from the tile next to its target, so its own tile can lie one outside the area.
    const MELEE_REACH = 1;

    test("the area is the plateau's south-east corner: every tile the bot stands on, one beyond a target, is 9 or more from every Thrower Troll spawn", () => {
        const throwers = mapSpawns('m44_56', 'death_troll_thrower');
        expect(throwers.length).toBe(6);
        for (const t of throwers) {
            const dx = Math.max(0, Math.abs(t.x - area.x) - area.radius - MELEE_REACH);
            const dz = Math.max(0, Math.abs(t.z - area.z) - area.radius - MELEE_REACH);
            expect(Math.max(dx, dz), `thrower (${t.x},${t.z})`).toBeGreaterThan(THROWER_HUNT_RANGE);
        }
        // They are aggressive (so the area must keep off them) and the Mountain Trolls are not.
        const npc = readFileSync(join(CONTENT, 'quests/quest_death/configs/quest_death.npc'), 'utf8');
        expect(npc).toMatch(/\[death_troll_thrower1\][^[]*huntrange=8[^[]*huntmode=aggressive_ranged/);
        expect(npc).toMatch(/\[death_troll_melee1\][^[]*huntmode=cowardly/);
    });

    test('it holds the six melee spawns of the south-east, wander included, on the surface', () => {
        const melee = mapSpawns('m44_56', 'death_troll_melee').filter(t => t.floor === 0 && t.x >= 2866 && t.z <= 3590);
        expect(melee.length).toBe(6);
        for (const m of melee) {
            expect(Math.abs(m.x - area.x), `(${m.x},${m.z})`).toBeLessThanOrEqual(area.radius);
            expect(Math.abs(m.z - area.z), `(${m.x},${m.z})`).toBeLessThanOrEqual(area.radius);
        }
        expect(trolls.target).toBe('Mountain Troll');
    });

    test("the task is one of Chaeldar's (weight 11, 55-85), the fight is a sparse one (100-tick respawn), burying the big bones, from Catherby", () => {
        expect(trolls).toMatchObject({ bank: 'catherby-bank', respawn: 100, bones: true });
        expect(trolls.minCombat).toBeGreaterThanOrEqual(69);
        const hers = readFileSync(join(SLAYER, 'slayer_tasks.dbrow'), 'utf8');
        expect(hers).toMatch(/\[chaeldar_trolls\][^[]*slayer_troll[^[]*weight,11[^[]*min_amount,55[^[]*max_amount,85/);
        const respawn = readFileSync(join(CONTENT, 'quests/quest_death/configs/quest_death.npc'), 'utf8');
        expect(respawn).toMatch(/\[death_troll_melee1\][^[]*respawnrate=100/);
    });

    test('a plan that ends in the toll zone leaves by the flee phase, one that ends at the bank does not', () => {
        const flee = phaseOf(chaeldar, 'flee');
        expect(flee.atStop!(view({ ...TROLL_TRIP, at: TROLL_POCKET }))).toBe(true);
        expect(flee.atStop!(view({ ...TROLL_TRIP, at: TROLL_BANK }))).toBe(false);
    });

    test('a trolls task is fought whatever its length, with the bones or with Prayer done', () => {
        for (const kills of [55, 70, 85])
            for (const level of [80, 99]) {
                const o = { task: 'Trolls', combat: 126, fish: 20, bankFish: 40, at: TROLL_BANK, kills };
                expect(chosen(chaeldar, view({ ...o, prayer: { points: level, level } }))).toBe('fight-sparse');
            }
        // Too low for Protect from Missiles it is slow.
        const low = view({
            task: 'Trolls',
            combat: 126,
            fish: 20,
            bankFish: 40,
            at: TROLL_BANK,
            kills: 70,
            prayer: { points: 39, level: 39 },
        });
        expect(chosen(chaeldar, low)).toBe('reroll');
    });

    test('a trolls task is fought from the Catherby restock, and rerolled under the combat floor', () => {
        const at = { ...TROLL_TRIP, at: [2872, 3584] as [number, number] };
        expect(chosen(chaeldar, view(at))).toBe('fight-sparse');
        expect(paramsOf(chaeldar, view(at))).toMatchObject({
            target: 'Mountain Troll',
            area,
            buryBones: true,
            // A Thrower Troll that followed the bot in has to be killed before a Mountain Troll can be attacked.
            fightBack: true,
        });
        expect(chosen(chaeldar, view({ ...at, combat: 90 }))).toBe('reroll');
        expect(chosen(chaeldar, view({ ...at, fish: 2 }))).toBe('restock');
    });

    test('a hurt bot does not set out across the Thrower range: it eats first, or restocks, or stays', () => {
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_BANK, hp: [52, 99] }))).toBe('eat-up');
        expect(paramsOf(chaeldar, view({ ...TROLL_TRIP, at: TROLL_BANK, hp: [52, 99] }))).toEqual({
            food: 'Lobster',
            to: 90 / 99,
        });
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_BANK, hp: [90, 99], fish: 24 }))).toBe('fight-sparse');
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_BANK, hp: [52, 99], fish: 0 }))).toBe('restock');
        // No fish anywhere: whatever runs then, it is not the fight.
        const none = view({ ...TROLL_TRIP, at: TROLL_BANK, hp: [52, 99], fish: 0, bankFish: 0 });
        expect(pickPhase(chaeldar, none)?.name).not.toBe('fight-sparse');
    });

    test('with the points to pray through the range it sets out hurt, in and out; under the least it still eats first', () => {
        const prayer = { points: 40, level: 80 };
        for (const at of [TROLL_BANK, TROLL_POCKET]) {
            const task = at === TROLL_POCKET ? null : 'Trolls';
            expect(chosen(chaeldar, view({ ...TROLL_TRIP, at, task, prayer, hp: [60, 99] }))).not.toBe('eat-up');
            const hurt = view({ ...TROLL_TRIP, at, task, prayer, hp: [55, 99] });
            expect(chosen(chaeldar, hurt)).toBe('eat-up');
            expect(paramsOf(chaeldar, hurt)).toMatchObject({ to: 60 / 99 });
        }
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_BANK, prayer, hp: [60, 99] }))).toBe('fight-sparse');
    });

    test('the way covers every tile in reach of a Thrower spawn north of the fight, and its pocket holds the fight', () => {
        const { zone, behind } = THROWER_TROLLS_WAY;
        expect(trolls.way).toBe(THROWER_TROLLS_WAY);
        for (const t of mapSpawns('m44_56', 'death_troll_thrower')) {
            expect(zone.minX).toBeLessThanOrEqual(t.x - THROWER_HUNT_RANGE);
            expect(zone.maxX).toBeGreaterThanOrEqual(t.x + THROWER_HUNT_RANGE);
            expect(zone.maxZ).toBeGreaterThanOrEqual(t.z + THROWER_HUNT_RANGE);
        }
        expect(zone.minZ).toBe(area.z + area.radius + MELEE_REACH + 1);
        expect(behind!.maxZ).toBe(zone.minZ - 1);
        expect(behind!.minX).toBeLessThanOrEqual(area.x - area.radius - MELEE_REACH);
        expect(behind!.maxX).toBeGreaterThanOrEqual(area.x + area.radius + MELEE_REACH);
    });

    test('the Throwers are prayed against, and the fish for the walk out are kept while it flicks', () => {
        const prayer = { points: 40 };
        const fight = view({ ...TROLL_TRIP, at: TROLL_POCKET, combat: 126, prayer });
        expect(paramsOf(chaeldar, fight)).toMatchObject({ flick: 'Protect from Missiles' });
        const short = view({ ...TROLL_TRIP, at: TROLL_POCKET, fish: 9, prayer, hp: [90, 99] });
        expect(pickPhase(chaeldar, short)?.name).not.toBe('fight-sparse');
    });

    // Three fish a trip were eaten and ten carried back, 8 or 9 trips a task of 70 (c5slay, 2026-12-25): no such walk is made any more.
    test('a bot that can teleport out keeps no fish for that walk: it fights down to five', () => {
        const CAMELOT = [
            ['Law rune', 9],
            ['Air rune', 99],
        ] as [string, number][];
        const spent = (o: Partial<Opts>) => {
            const v = view({
                ...TROLL_TRIP,
                at: TROLL_POCKET,
                hp: [55, 99],
                prayer: { points: 40 },
                pack: CAMELOT,
                ...o,
            });
            return pickPhase(chaeldar, v)?.name !== 'fight-sparse';
        };
        expect(spent({ fish: 5 })).toBe(false);
        expect(spent({ fish: 4 })).toBe(true);
        // Without the runes or the level for Camelot it walks: Falador, though it can be cast, is farther from the bank than the pocket.
        const FALADOR = [...CAMELOT, ['Water rune', 9]] as [string, number][];
        for (const o of [{ pack: [] }, { levels: { Magic: 40 }, pack: FALADOR }]) {
            expect(spent({ fish: 10, ...o })).toBe(false);
            expect(spent({ fish: 9, ...o })).toBe(true);
        }
    });

    // tasks/combat/outside.ts ends so after two trips in a row out for a Thrower that gained nothing.
    test('a fight ended on `losing-fight` with fish and HP left: out to the bank and back, and the second time a reroll', () => {
        const last = { phase: 'fight-sparse', status: 'failed' as const, code: 'losing-fight' };
        const lost = { lost: 1, 'lost:trolls': 1 };
        const fight = phaseOf(chaeldar, 'fight-sparse');
        expect(fight.counts!(result('losing-fight'), trollTrip(TROLL_POCKET, {}))).toEqual(['lost', 'lost:trolls']);
        const onFail = fight.onFail as (r: unknown, v: PlanView) => string;
        expect(onFail(result('losing-fight'), trollTrip(TROLL_POCKET, {}))).toBe('retry');
        expect(chosen(chaeldar, trollTrip(TROLL_POCKET, lost, { last, fighting: 'Thrower Troll' }))).toBe('flee');
        expect(chosen(chaeldar, trollTrip(TROLL_POCKET, { ...lost, fled: 1 }))).toBe('restock');
        expect(chosen(chaeldar, trollTrip(TROLL_BANK, { ...lost, fled: 1, recovered: 1 }, { fish: 24 }))).toBe(
            'fight-sparse',
        );
        const twice = { lost: 2, 'lost:trolls': 2, fled: 2, recovered: 2 };
        expect(chosen(chaeldar, trollTrip(TROLL_BANK, twice))).toBe('reroll');
    });

    test('with the fight over and the combat flag up, the pocket is walked out of, not fought or waited in', () => {
        for (const o of [{ fish: 9 }, { task: null }]) {
            expect(chosen(chaeldar, besideTroll(true, o))).toBe('flee');
            expect(paramsOf(chaeldar, besideTroll(true, o))).toMatchObject({ flee: true });
            // No finish fight for a bystander, and the flag of the last fight is no fight: fed, then the walk.
            expect(chosen(chaeldar, besideTroll(false, o))).toBe('eat-up');
        }
        expect(chosen(chaeldar, besideTroll(true, {}))).toBe('fight-sparse');
    });

    test('the way out is eaten for in the pocket, before the walk; between fights and mid-crossing it is not', () => {
        // Down to the fish the fight leaves with, or with the task done: fed before the walk back over.
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_POCKET, hp: [52, 99], fish: 9 }))).toBe('eat-up');
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_POCKET, hp: [52, 99], task: null }))).toBe('eat-up');
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_POCKET, hp: [52, 99] }))).toBe('fight-sparse');
        expect(chosen(chaeldar, view({ ...TROLL_TRIP, at: TROLL_CROSSING, hp: [30, 99] }))).toBe('fight-sparse');
    });
});

describe('the spawn areas cover the spawn boxes of the wiki', () => {
    test('banshees, turoth, kurask, rockslugs and the rest of the Fremennik spots', () => {
        const wiki: [string, string][] = [
            ['banshees', 'banshee'],
            ['turoth', 'turoth'],
            ['kurask', 'kurask'],
            ['rockslugs', 'rockslug'],
            ['cockatrice', 'cockatrice'],
            ['basilisks', 'basilisk'],
            ['pyrefiends', 'pyrefiend'],
            ['jellies', 'jelly'],
        ];
        for (const [key, npc] of wiki) {
            const area = spotOfKey(key).area;
            const rows = boxes(npc);
            expect(rows.length, npc).toBeGreaterThan(0);
            for (const b of rows)
                expect(covered(area, b), `${key} area ${JSON.stringify(area)} misses ${JSON.stringify(b)}`).toBe(true);
        }
    });
});

// ---- the tables against the content

const CONTENT = join(REPO_ROOT, 'server/content/scripts');
const SLAYER = join(CONTENT, 'skill_slayer/configs');
const read = (f: string) => readFileSync(join(SLAYER, f), 'utf8');

/** `^slayer_x` task constants to the name task_name.enum gives them, lower-cased. */
const NAMES = new Map(
    [...read('task_name.enum').matchAll(/val=\^(slayer_\w+),(.+)/g)].map(m => [m[1]!, slayerKey(m[2]!)]),
);

/** A master's task table: the `^slayer_x` of each row, in order, with its weight. */
function table(name: string): { task: string; weight: number }[] {
    const text = read('slayer_master_tasks.dbrow');
    const rows = new Map<string, { task: string; weight: number }>();
    let cur = '';
    for (const l of [...text.split('\n'), ...read('slayer_tasks.dbrow').split('\n')]) {
        const h = /^\[(.+)\]/.exec(l);
        if (h) {
            cur = h[1]!;
            continue;
        }
        const task = /^data=task,\^(slayer_\w+)/.exec(l);
        const weight = /^data=weight,(\d+)/.exec(l);
        if (task) rows.set(cur, { task: task[1]!, weight: rows.get(cur)?.weight ?? 0 });
        if (weight) rows.set(cur, { task: rows.get(cur)?.task ?? '', weight: Number(weight[1]) });
    }
    const out: { task: string; weight: number }[] = [];
    let inTable = false;
    for (const l of text.split('\n')) {
        const h = /^\[(.+)\]/.exec(l);
        if (h) inTable = h[1] === name;
        const row = inTable ? /^data=task,(\w+)/.exec(l) : null;
        if (row) out.push(rows.get(row[1]!)!);
    }
    return out;
}

/** The NPC names of each Slayer category, from every `.npc` config that sets `param=slayer_category`. */
function categoryNames(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
            const p = join(dir, f);
            if (statSync(p).isDirectory()) walk(p);
            else if (f.endsWith('.npc')) {
                let name = '';
                for (const l of readFileSync(p, 'utf8').split('\n')) {
                    if (l.startsWith('[')) name = '';
                    const n = /^name=(.*)/.exec(l);
                    if (n) name = n[1]!;
                    const c = /^param=slayer_category,\^(slayer_\w+)/.exec(l);
                    if (c) (out.get(c[1]!) ?? out.set(c[1]!, new Set()).get(c[1]!)!).add(name);
                }
            }
        }
    };
    walk(CONTENT);
    return out;
}

const key = (task: string) => NAMES.get(task)!;
/** A `.enum` of `^slayer_x,N` rows as a map from the task's key to N. */
const levels = (f: string) =>
    new Map([...read(f).matchAll(/val=\^(slayer_\w+),(\d+)/g)].map(m => [NAMES.get(m[1]!)!, Number(m[2])]));

describe('the spot tables against the content', () => {
    const vannakaTable = table('vannaka_task_table');
    const turaelTable = table('turael_task_table');

    test("every Vannaka spot is a task he hands out, every Turael spot one of Turael's", () => {
        const vk = new Set(vannakaTable.map(r => key(r.task)));
        const tk = new Set(turaelTable.map(r => key(r.task)));
        for (const s of [...TAVERLEY_SPOTS, ...SPECTER_SPOTS, ...FREMENNIK_SPOTS]) expect(vk.has(s.key)).toBe(true);
        for (const s of [...TURAEL_SPOTS, ...TOWER_SPOTS, ...WEREWOLF_SPOTS])
            expect(tk.has(s.key) || vk.has(s.key)).toBe(true);
    });

    test('a wolf task takes every wolf of the mountain, and a spot of one monster names no others', () => {
        const wolves = view({ task: 'Wolves', combat: 100, at: [2850, 3490] });
        expect(paramsOf(chaeldar, wolves)).toMatchObject({
            target: 'White wolf',
            alsoTargets: ['Wolf', 'Big Wolf'],
            area: { radius: 30 },
        });
        expect(paramsOf(chaeldar, view(GOBLINS))).not.toHaveProperty('alsoTargets');
    });

    test("TURAEL_KINDS is Turael's table: the tasks he will not replace", () => {
        expect([...TURAEL_KINDS].sort()).toEqual(turaelTable.map(r => key(r.task)).sort());
    });

    test('a spot fights an NPC the task counts, or one that turns into it (the combat target matches the name exactly)', () => {
        const names = categoryNames();
        const byKey = new Map([...NAMES].map(([task, k]) => [k, task]));
        for (const s of ALL_SPOTS) {
            const task = byKey.get(s.key);
            expect(task).toBeDefined();
            const counted = [...(names.get(task!) ?? [])];
            expect(counted).toContain(s.key === 'werewolves' ? 'Wolfman' : s.target); // a citizen turns into the Wolfman the task counts
            for (const name of s.also ?? []) expect(counted).toContain(name);
        }
    });

    test('the Slayer level and combat floor of a spot match the content (slayer_req.enum, combat_req.enum)', () => {
        const slayerReq = levels('slayer_req.enum');
        const combatReq = levels('combat_req.enum');
        for (const s of ALL_SPOTS) {
            expect(s.minCombat, `${s.key} floor`).toBeGreaterThanOrEqual(combatReq.get(s.key) ?? 0);
            // A spot states its Slayer level whenever the task has one the new spots depend on; a stated one is the content's.
            if (s.slayer !== undefined) expect(s.slayer, `${s.key} Slayer`).toBe(slayerReq.get(s.key)!);
        }
        for (const s of [...SPECTER_SPOTS, ...FREMENNIK_SPOTS, spotOfKey('banshees')])
            expect(s.slayer, `${s.key} states its Slayer level`).toBe(slayerReq.get(s.key)!);
    });

    test('the gear is in the Slayer shop at the content price, and its wear levels are what the spots ask', () => {
        const stock = read('slayershop.inv');
        const obj = read('slayer.obj');
        const objects: [string, string][] = [
            [EARMUFFS.item, 'slayer_earmuffs'],
            [NOSE_PEG.item, 'slayer_nosepeg'],
            [MIRROR_SHIELD.item, 'slayer_mirror_shield'],
            [LEAF_BLADED_SPEAR.item, 'slayer_leafbladed_spear'],
            [BAG_OF_SALT.item, 'slayer_bag_of_salt'],
        ];
        for (const [name, id] of objects) {
            expect(stock, `${name} stocked`).toMatch(new RegExp(`stock\\d+=${id},`));
            const def = new RegExp(`\\[${id}\\]\\nname=${name}\\n`).test(obj);
            expect(def, `${name} is ${id}`).toBe(true);
        }
        const equipment = read('../scripts/slayer_equipment.rs2');
        expect(equipment).toMatch(/slayer_nosepeg\]\nif \(stat_base\(slayer\) < 60\)/);
        expect(equipment).toMatch(/slayer_earmuffs\]\nif \(stat_base\(slayer\) < 15\)/);
        expect(equipment).toMatch(
            /slayer_leafbladed_spear\]\n.*\n.*stat_base\(slayer\) < 55 \| stat_base\(attack\) < 50/,
        );
        expect(equipment).toMatch(/slayer_mirror_shield\]\nif \(stat_base\(slayer\) < 25 \| stat_base\(defence\) < 20/);
        // The spots' own Slayer levels cover the wear levels (the nose peg's 60 is the specters', the spear's 55 the turoth's).
        expect(spotOfKey('aberrant specters').slayer).toBeGreaterThanOrEqual(60);
        expect(spotOfKey('turoth').slayer).toBeGreaterThanOrEqual(55);
        expect(spotOfKey('cockatrice').slayer).toBeGreaterThanOrEqual(25);
        expect(spotOfKey('banshees').slayer).toBeGreaterThanOrEqual(15);
    });

    test('one spot per task in the Slayer plans, banks and keys named', () => {
        const keys = ALL_SPOTS.map(s => s.key);
        // Spiders twice: the deadly red ones for a combat level their neighbours leave alone, else the giant ones. Monkeys: the zoo's with a bow, else Karamja's.
        // Blue dragons: the adults with the Dragonfire shield, else the babies. Bears: by Seers' Village, else west of the Goblin Village road.
        // Hellhounds: the south room once other players hold the north one.
        expect(keys.filter((k, i) => keys.indexOf(k) !== i).sort()).toEqual([
            'bears',
            'blue dragons',
            'hellhounds',
            'monkeys',
            'spiders',
        ]);
        for (const s of [...TAVERLEY_SPOTS, ...SPECTER_SPOTS, ...FREMENNIK_SPOTS])
            expect(TURAEL_KINDS).not.toContain(s.key);
    });
});

describe("slayer-chaeldar against the content's own list", () => {
    const hers = table('chaeldar_task_table');
    const herKeys = new Set(hers.map(r => key(r.task)));
    const herSpots = SLAYER_SPOTS;

    test('every spot of the plan is a task she hands out, or one of Turael or the reroll (Turael list)', () => {
        const turaelTasks = new Set(table('turael_task_table').map(r => key(r.task)));
        for (const s of herSpots) expect(herKeys.has(s.key) || turaelTasks.has(s.key), s.key).toBe(true);
        // Her own-only spots are all in her table.
        for (const s of CHAELDAR_SPOTS) expect(herKeys.has(s.key), s.key).toBe(true);
    });

    test('her list is 30 tasks of 55-85 kills (the dragons 10-20), no Slayer level below the tasks she gives', () => {
        expect(hers.length).toBe(30);
        const slayerReq = levels('slayer_req.enum');
        for (const r of hers) expect(slayerReq.get(key(r.task)) ?? 0).toBeLessThanOrEqual(85);
        const text = read('slayer_tasks.dbrow');
        for (const row of ['chaeldar_gargoyles', 'chaeldar_nechryael', 'chaeldar_abyssaldemons'])
            expect(text).toMatch(new RegExp(`\\[${row}\\][^\\[]*min_amount,55[^\\[]*max_amount,85`));
    });

    test('the tasks the plan cannot fight are named: each is in her list with no spot, so it is rerolled (Kalphite, which Turael cannot take back, has its spot)', () => {
        const unsupported = ['gargoyles', 'iron dragons', 'steel dragons', 'dagannoth', 'elves', 'shadow warriors'];
        const spotKeys = new Set(herSpots.map(s => s.key));
        for (const k of unsupported) {
            expect(herKeys.has(k), `${k} is hers`).toBe(true);
            expect(spotKeys.has(k), `${k} has no spot`).toBe(false);
        }
        // Everything else she hands out has a spot.
        for (const k of herKeys) if (!unsupported.includes(k)) expect(spotKeys.has(k), `${k} has a spot`).toBe(true);
    });

    test('a Turael kind is never left without a spot: his reroll cannot be undone by another master (slayer_task.rs2 has_turael_task)', () => {
        const spotKeys = new Set(herSpots.map(s => s.key));
        for (const r of table('turael_task_table')) expect(spotKeys.has(key(r.task)), key(r.task)).toBe(true);
    });

    test('a task she hands out with no spot is not a Turael kind (so the reroll takes it back), and all of them are known', () => {
        const spotKeys = new Set(herSpots.map(s => s.key));
        for (const k of herKeys) expect(spotKeys.has(k) || !TURAEL_KINDS.includes(k), k).toBe(true);
    });
});

describe('a combat flag with nothing to fight (poison)', () => {
    test('the bot waits for it to drop, in Zanaris too, instead of failing the walk out', () => {
        const poisoned = view({
            at: [3208, 9549],
            task: 'Pyrefiends',
            combat: 126,
            fish: 2,
            bankFish: 40,
            fighting: 'nothing-near',
        });
        expect(chosen(chaeldar, poisoned)).toBe('settle');
        // An attacker beside the bot is fought, and the task's fight goes on while it is on.
        expect(chosen(chaeldar, view({ ...GOBLINS, fighting: 'Goblin', fish: 10 }))).toBe('fight');
    });
});

const wear = (task: string, pack: string[]) =>
    paramsOf(
        chaeldar,
        view({ task, pack, key: true, combat: 126, at: [2946, 3368], bankItems: { 'Dragonfire shield': 0 } }),
    ).wear;

describe('settling a poisoned login (fixture poisoned-login)', () => {
    // `later`: the same hits in a client that came back to a bot still in the world, where the first proves nothing.
    test.each([
        ['known at its first hit it settles nothing', 0, 0],
        ['off the beat of a login it settles only while a hit is fresh, and no more once the hits prove it', 100, 2],
    ])('%s', async (_name, later, settles) => {
        const moved = <T extends { combatEvents: CombatEvent[] }>(s: T): T => ({
            ...s,
            combatEvents: s.combatEvents.map(e => ({ ...e, tick: e.tick + later })),
        });
        const base = moved(poisonedLogin.base as unknown as BotWorldState);
        const changes = (
            poisonedLogin.changes as { tick: number; lastDamageTick: number; combatEvents: CombatEvent[] }[]
        ).map(c => ({ ...moved(c), tick: c.tick + later, lastDamageTick: c.lastDamageTick + later }));
        const first = changes[0]!;
        const pin = poisonPin();
        // Every tick from shortly after the first recorded hit (32), which raised the flag, to past the last: the third
        // hit is 46 ticks on, and a run does not start under a fresh hit.
        const timeline = Array.from({ length: 130 }, (_, i) => {
            const tick = base.combatEvents[0]!.tick + 14 + i;
            const at = changes.findLast(c => c.tick <= tick) ?? {
                ...first,
                lastDamageTick: base.combatEvents[0]!.tick,
            };
            const events = tick < first.tick ? base.combatEvents : at.combatEvents;
            const combat = { ...base.player!.combat, lastDamageTick: at.lastDamageTick };
            // Full HP: under the recorded 48 the low-HP guard eats, and a scripted world does not heal.
            return pin({ ...base, tick, combatEvents: events, player: { ...base.player!, hp: 99, combat } });
        });
        const settle = phaseOf(chaeldar, 'settle');
        const r = await simulatePlan(
            { ...chaeldar, phases: [settle], requires: {}, bankNeeds: [], kit: [], alerts: {} },
            { timeline },
        );
        // Ended by the phase's `until`, not by its ticks running out under attack: one settle for each hit before the proof.
        for (const run of r.runs) expect(run.result.reason).not.toStartWith('waited');
        expect(r.runs).toHaveLength(settles);
    });
});

describe('setup of a fight', () => {
    test('with Attack, Strength and Defence at 99 the fight trains Strength (aggressive: the most damage)', () => {
        expect(skill({ Attack: 99, Strength: 99, Defence: 99 })).toBe('Strength');
    });

    test('a Dragonfire shield in the pack is worn on a dragon task only', () => {
        expect(wear('Blue Dragons', ['Dragonfire shield'])).toContain('Dragonfire shield');
        expect(wear('Blue Dragons', [])).not.toContain('Dragonfire shield');
        expect(wear('Goblins', ['Dragonfire shield'])).not.toContain('Dragonfire shield');
    });
});

describe('the Fremennik dungeon', () => {
    test('a long way off the walk to the cave mouth is its own step; at the mouth or inside the fight goes on', () => {
        const crawlers = { task: 'Cave Crawlers', combat: 126, key: true };
        expect(chosen(chaeldar, view({ ...crawlers, at: [3222, 3218] }))).toBe('via');
        expect(chosen(chaeldar, view({ ...crawlers, at: [2797, 3611] }))).toBe('fight');
        expect(chosen(chaeldar, view({ ...crawlers, at: [2788, 9996] }))).toBe('fight');
    });
});

describe('banking is kept to what the fight needs', () => {
    test('a flicked fight with some fish left goes to the spot; it banks only when the fish run low', () => {
        const base = { ...GOBLINS, bankFish: 40 };
        expect(chosen(chaeldar, view({ ...base, fish: 12 }))).not.toBe('topup');
        expect(chosen(chaeldar, view({ ...base, fish: 0 }))).not.toBe('fight');
    });
});

describe('Karamja: monkeys and the lesser demons under the volcano (a boat from Port Sarim, no bank there)', () => {
    const PORT_SARIM: [number, number] = [3030, 3218];
    const MUSA: [number, number] = [2956, 3143];
    /** No bow in the bank: the monkeys are Karamja's. */
    const NO_BOW = { bankItems: { 'Magic shortbow': 0 } };
    const COINS60 = { coins: 60, combat: 120, ...NO_BOW };

    test('every spot of the island is reached by the boat and its fare is carried: a pack short of both legs restocks coins first', () => {
        const v = view({ task: 'Monkeys', at: PORT_SARIM, coins: 30, combat: 120, bankFish: 40, bankCoins: 5000 });
        expect(chosen(chaeldar, v)).toBe('restock');
        expect(paramsOf(chaeldar, v).withdraw).toContainEqual({
            item: 'Coins',
            count: 60,
            upTo: true,
            fillTo: { items: ['Coins'], count: 60 },
        });
    });

    test('with the fare in the pack the bot talks to the Port Sarim sailor, paying the way in', () => {
        const v = view({ task: 'Monkeys', at: PORT_SARIM, ...COINS60 });
        expect(chosen(chaeldar, v)).toBe('sail-in');
        expect(paramsOf(chaeldar, v)).toMatchObject({
            npc: 'Captain Tobias',
            choices: ['Yes please'],
            travels: true,
        });
    });

    test('no fare in the pack or the bank: the task is not fightable (a Turael kind ends the plan, a lesser demon is rerolled)', () => {
        const none = { at: PORT_SARIM, coins: 0, combat: 120, bankCoins: 0, bankFish: 40 };
        expect(chaeldar.requires![TASK_REQUIREMENT]!(view({ task: 'Monkeys', ...none }))).toBe(false);
        expect(chosen(chaeldar, view({ task: 'Lesser Demons', ...none }))).toBe('reroll');
    });

    test('on the ship deck the gangplank is crossed first, at the deck the ship landed on', () => {
        for (const [at, plank] of [
            [MUSA, KARAMJA.in.gangplank],
            [[3032, 3217], KARAMJA.out.gangplank],
        ] as const) {
            const v = view({ task: 'Monkeys', at: [...at], level: 1, ...COINS60 });
            expect(chosen(chaeldar, v)).toBe('disembark');
            expect(paramsOf(chaeldar, v)).toMatchObject({ name: '^Gangplank$', tile: { ...plank, level: 1 } });
        }
    });

    test('on Karamja the monkeys are walked to by a via, then fought as a sparse spot with their area', () => {
        const far = view({ task: 'Monkeys', at: MUSA, level: 0, coins: 30, combat: 120, ...NO_BOW });
        expect(chosen(chaeldar, far)).toBe('via');
        expect(paramsOf(chaeldar, far)).toMatchObject({ to: { x: 2877, z: 3156 } });
        const near = view({ task: 'Monkeys', at: [2878, 3157], coins: 30, combat: 120, ...NO_BOW });
        expect(chosen(chaeldar, near)).toBe('fight-sparse');
        expect(paramsOf(chaeldar, near)).toMatchObject({
            target: 'Monkey',
            area: spotOfKey('monkeys').area,
            respawnWaitTicks: 74,
        });
    });

    test("the monkeys' area holds every spawn of the wiki page with the wander range", () => {
        const a = spotOfKey('monkeys').area;
        // The (2875,3151) box x 2873-2877, z 3148-3154 and the single spawn (2879,3161), each wandering 11.
        for (const [x, z] of [
            [2873, 3148],
            [2877, 3154],
            [2879, 3161],
        ] as [number, number][])
            expect(Math.hypot(x - a.x, z - a.z) + 0).toBeLessThanOrEqual(a.radius);
    });

    test('the lesser demons are fought flicked against melee from the dungeon, with their six spawns inside the area', () => {
        const a = spotOfKey('lesser demons').area;
        for (const [x, z] of [
            [2831, 9552],
            [2843, 9568],
        ] as [number, number][])
            expect(Math.hypot(x - a.x, z - a.z)).toBeLessThanOrEqual(a.radius - 2);
        const v = view({ task: 'Lesser Demons', at: [2837, 9565], coins: 30, combat: 126, prayer: { points: 40 } });
        expect(chosen(chaeldar, v)).toBe('fight-sparse');
        expect(paramsOf(chaeldar, v)).toMatchObject({
            target: 'Lesser demon',
            flick: 'Protect from Melee',
            prayers: ['Protect from Melee', 'Ultimate Strength'],
        });
        // Not before the way in: from the surface of Karamja the entrance is walked to first.
        expect(chosen(chaeldar, view({ task: 'Lesser Demons', at: MUSA, coins: 30, combat: 126 }))).toBe('via');
        // Below the floor the task is rerolled at Turael on the mainland.
        expect(chosen(chaeldar, view({ task: 'Lesser Demons', at: PORT_SARIM, ...COINS60, combat: 80 }))).toBe(
            'reroll',
        );
    });

    test('Vannaka hands out lesser demons too, and fights them', () => {
        expect(SLAYER_SPOTS.map(sp => sp.key)).toContain('lesser demons');
        expect(chosen(chaeldar, view({ task: 'Lesser Demons', at: PORT_SARIM, ...COINS60 }))).toBe('sail-in');
    });

    test('on the island with nothing to fight (task done, no fish) the boat home is taken, not a walk to the bank', () => {
        const done = view({ task: null, at: [2900, 3150], coins: 30, combat: 120 });
        expect(chosen(chaeldar, done)).toBe('sail-home');
        expect(paramsOf(chaeldar, done)).toMatchObject({ npc: 'Customs officer', travels: true });
        // Out of fish (the walk to the bank is not planned from there): same.
        expect(chosen(chaeldar, view({ task: 'Monkeys', at: [2878, 3157], fish: 0, coins: 30, combat: 120 }))).toBe(
            'sail-home',
        );
        // With the wrong task for the island, too.
        expect(chosen(chaeldar, view({ task: 'Goblins', at: [2878, 3157], coins: 30, combat: 120 }))).toBe('sail-home');
    });

    test('the task ends with two more demons on the bot: they are fought out first (the engine refuses a boat talk under attack)', () => {
        const endedFight = view({
            task: null,
            at: [2833, 9563],
            coins: 30,
            combat: 126,
            fighting: 'Lesser demon',
            last: { phase: 'fight-sparse', status: 'done' },
        });
        expect(chosen(chaeldar, endedFight)).toBe('finish');
        expect(paramsOf(chaeldar, endedFight)).toMatchObject({
            target: 'Lesser demon',
            area: spotOfKey('lesser demons').area,
        });
        // Nothing of the plan's near the bot, or a flag with no fight run behind it: not a finish fight.
        // Only what attacks the bot is fought (no next demon of the area), with the protection prayer on.
        expect(paramsOf(chaeldar, endedFight)).toMatchObject({ onlyAttackers: true });
        const prayed = view({
            task: null,
            at: [2833, 9563],
            coins: 30,
            combat: 126,
            fighting: 'Lesser demon',
            prayer: { points: 40 },
            last: { phase: 'fight-sparse', status: 'done' },
        });
        expect(paramsOf(chaeldar, prayed)).toMatchObject({ onlyAttackers: true, flick: 'Protect from Melee' });
        // Once the finish fight found none left, it is not armed again while the combat flag lingers.
        const settled = view({
            task: null,
            at: [2833, 9563],
            coins: 30,
            combat: 126,
            fighting: 'Lesser demon',
            last: { phase: 'finish', status: 'done', code: 'no-attackers' },
        });
        expect(chosen(chaeldar, settled)).not.toBe('finish');
        // ... unless one has turned on the bot since.
        const turned = {
            ...settled,
            state: {
                ...settled.state,
                nearbyNpcs: [{ targetIndex: PLAYER_TARGET_OFFSET, distance: 1, options: ['Attack'] }],
            },
        } as PlanView;
        expect(chosen(chaeldar, turned)).toBe('finish');
        expect(chosen(chaeldar, { ...endedFight, npcs: () => 0, attackedBy: () => 0 } as PlanView)).toBe('settle');
        expect(chosen(chaeldar, view({ task: null, at: [2833, 9563], coins: 30, fighting: 'Lesser demon' }))).toBe(
            'settle',
        );
    });

    test('a lost fight on the island flees to the quay, not the bank', () => {
        const v = view({
            task: 'Lesser Demons',
            at: [2837, 9560],
            coins: 30,
            combat: 126,
            fish: 1,
            fighting: 'Lesser demon',
        });
        expect(chosen(chaeldar, v)).toBe('flee');
        // From the dungeon the rope's foot comes first; at the foot, the quay.
        expect(paramsOf(chaeldar, v)).toMatchObject({ to: { x: 2856, z: 9569 }, flee: true });
        const atRope = view({
            task: 'Lesser Demons',
            at: [2856, 9569],
            coins: 30,
            combat: 126,
            fish: 1,
            fighting: 'Lesser demon',
        });
        expect(paramsOf(chaeldar, atRope)).toMatchObject({ to: { x: 2954, z: 3147 }, flee: true });
        // On the surface of the island: the quay at once.
        const onSurface = view({
            task: 'Monkeys',
            at: [2878, 3157],
            coins: 30,
            combat: 126,
            fish: 1,
            fighting: 'Monkey',
        });
        expect(paramsOf(chaeldar, onSurface)).toMatchObject({ to: { x: 2954, z: 3147 }, flee: true });
    });

    test('Karamja is the island of its box: the volcano dungeon and the surface, not Port Sarim, Crandor or the Taverley dungeon', () => {
        for (const [x, z] of [
            [2956, 3143],
            [2954, 3147],
            [2877, 3156],
            [2837, 9560],
            [2830, 3200],
        ] as [number, number][])
            expect(KARAMJA.inside(x, z), `${x},${z}`).toBe(true);
        for (const [x, z] of [
            // Brimhaven's town and quay are BRIMHAVEN_ISLE's: a bot on them sails the Ardougne ship home, not Musa Point's.
            [2775, 3234],
            [2829, 3200],
            [3028, 3216],
            [2957, 3214],
            [2835, 3279],
            [2898, 9766],
            [2679, 3275],
        ] as [number, number][])
            expect(KARAMJA.inside(x, z), `${x},${z}`).toBe(false);
    });
});

/** The drop-table lines of a spot's target: item name and chance in 128ths. */
function dropsOf(target: string) {
    const text = readFileSync(join(REPO_ROOT, 'wiki/npcs', `${target.toLowerCase().replaceAll(' ', '-')}.md`), 'utf8');
    const rows = [...text.slice(text.indexOf('## Drops')).matchAll(/^\| ([^|]+?)(?: \(x([^|]*)\))? \| (\d+)\/\d+/gm)];
    return rows.map(m => ({
        name: m[1]!.replace(/^Herbs \(varies\)$/, 'Herb').replace(/^Herbs$/, 'Herb'),
        // The stack: the upper bound of "(xN)" or "(xN-M)"; 1 when absent. A scripted expression, "add(3, randominc(1))", is
        // its largest literal (the wiki prints no range for it).
        stack: Math.max(1, ...(m[2]?.match(/\d+/g) ?? []).map(Number)),
        chance: Number(m[3]),
    }));
}

/** The least chance (in 128ths) and stack the SLAYER_LOOT comment claims for an item. */
const need = (name: string): { chance: number; stack: number } | undefined =>
    /^(Fire|Air|Water|Earth) rune$/.test(name)
        ? { chance: 3, stack: 15 }
        : /^(Chaos|Death|Blood) rune$/.test(name) || name === 'Rune longsword'
          ? { chance: 3, stack: 1 }
          : /^(Law|Nature) rune$/.test(name)
            ? { chance: 2, stack: 1 }
            : undefined;

/** The loot of a kind fought underground. */
const lootOf = (kind: string, herblore: number) =>
    slayerLoot({ key: kind, area: { z: 9800 } }, view({ levels: { Herblore: herblore } }));

/** Falador's teleport, after four Pyrefiends' Ashes: 13 Tuna, no slot free. */
const DRAGONS_LANDED = {
    task: 'Blue Dragons',
    at: [2965, 3378] as [number, number],
    combat: 124,
    slayer: 90,
    levels: { Attack: 99, Strength: 99, Defence: 99, Herblore: 88, Magic: 99, Smithing: 99 },
    prayer: { points: 80, level: 89 },
    worn: ['Rune longsword'],
    fish: 0,
    // seen open: what it does not list it does not hold
    bankFish: 0,
    last: { phase: 'leave-cast', status: 'done' as const },
};
const DRAGONS_PACK: (string | [string, number])[] = [
    ['Law rune', 25],
    ['Air rune', 141],
    ['Earth rune', 18],
    ['Water rune', 14],
    ['Fire rune', 68],
    ['Coins', 49],
    'Dramen staff',
    'Antipoison(3)',
    'Antipoison(3)',
    'Dusty key',
    'Enchanted gem',
];
const tunas = (n: number) => Array.from({ length: n }, () => 'Tuna');
const ashes = (n: number) => Array.from({ length: n }, () => 'Ashes');
const DRAGONS_BANK = { Ashes: 62, Tarromin: 11, Herb: 6, Tuna: 123, Coins: 67_307, 'Law rune': 48, 'Air rune': 136 };
const fightParams = (o: Opts) =>
    (phaseOf(chaeldar, 'fight').params as (v: PlanView) => Record<string, unknown>)(view(o));
const demonLoot = (o: Opts) =>
    slayerLoot({ key: 'greater demons', area: { z: 9800 } }, view({ ...DRAGONS_LANDED, ...o }));

describe("Ashes and what else nobody needs more of (the public run's Blue dragons, 2026-12-24)", () => {
    test('with more banked than there are leaves they are left lying, and dropped before a fish is eaten', () => {
        const full = { ...DRAGONS_LANDED, pack: [...DRAGONS_PACK, ...tunas(13), ...ashes(4)], bankItems: DRAGONS_BANK };
        expect(fightParams({ ...full, task: 'Pyrefiends' }).lootNear).not.toContain('Ashes');
        expect(fightParams(full).lootJunk).toContain('Ashes');
        // the bones' slot costs an Ashes and no fish: the fightParams keeps what it would with a slot free
        const { roomFood } = fightParams(full);
        expect(roomFood).toBe(fightParams({ ...full, pack: [...DRAGONS_PACK, ...tunas(13)] }).roomFood);
    });
    test('while a leaf is left for them they are taken, and held', () => {
        for (const [bankItems, bankFish] of [
            [{ ...DRAGONS_BANK, Tarromin: 65 }, 0],
            [undefined, undefined],
        ] as const) {
            const o = {
                ...DRAGONS_LANDED,
                bankFish,
                task: 'Pyrefiends',
                pack: [...DRAGONS_PACK, ...tunas(13), ...ashes(4)],
                bankItems,
            };
            expect(fightParams(o).lootNear).toContain('Ashes');
            expect(fightParams(o).lootJunk).not.toContain('Ashes');
        }
    });
    test('the bank passed on the way is used when its slots fill with fish the task is short of', () => {
        const short = {
            ...DRAGONS_LANDED,
            kills: 150,
            pack: [...DRAGONS_PACK, ...tunas(9), ...ashes(4)],
            bankItems: DRAGONS_BANK,
        };
        expect(chosen(chaeldar, view(short))).toBe('topup');
        const params = paramsOf(chaeldar, view(short)) as {
            area: { x: number; z: number };
            depositAllExcept: string[];
        };
        expect(params.area).toMatchObject({ x: 2947, z: 3368 });
        for (const kept of [...DRAGONS_PACK.map(p => (typeof p === 'string' ? p : p[0])), 'Tuna'])
            expect(params.depositAllExcept).toContain(kept);
        expect(params.depositAllExcept).not.toContain('Ashes');
        // once for the assignment, not when far from a bank, not with the bank unseen
        expect(chosen(chaeldar, view({ ...short, counts: { 'passed-bank:0': 1 } }))).toStartWith('fight');
        expect(chosen(chaeldar, view({ ...short, at: [2900, 3420] }))).toStartWith('fight');
        expect(chosen(chaeldar, view({ ...short, bankItems: undefined, bankFish: undefined }))).not.toBe('topup');
    });
    test('the stop leaves what the way into the spot takes, and does not count it as a slot to free', () => {
        const bow = ['Magic shortbow', ['Iron arrow', 400]] as (string | [string, number])[];
        const pack = [...DRAGONS_PACK, ...bow, ...tunas(5), ...Array.from({ length: 8 }, () => 'Emerald')];
        const monkeys = { ...DRAGONS_LANDED, task: 'Monkeys', kills: 40, pack, bankItems: DRAGONS_BANK };
        const { depositAllExcept } = slayerRules().passParams(view(monkeys));
        expect(depositAllExcept).toContain('Magic shortbow');
        expect(depositAllExcept).toContain('Iron arrow');
        expect(depositAllExcept).not.toContain('Emerald');
        // three emeralds and the bow make no four slots
        const few = view({
            ...monkeys,
            pack: [...DRAGONS_PACK, ...bow, ...tunas(12), ...Array.from({ length: 3 }, () => 'Emerald')],
        });
        expect(few.free).toBe(0);
        expect(slayerRules().passedBank(few)).toBeUndefined();
    });
    test('at a bank that stays shut or is full a top-up fails twice in an assignment, and many of them do not end the plan', () => {
        const p = phaseOf(chaeldar, 'topup');
        expect(p.maxFails).toBeGreaterThanOrEqual(100);
        // an ordinary top-up: under its share of the trip's fish
        const o: Opts = {
            task: 'hellhounds',
            combat: 120,
            key: true,
            kills: 60,
            at: [3201, 3172],
            level: 0,
            fish: 4,
            bankFish: 200,
            prayer: { points: 60, level: 80 },
        };
        expect(slayerRules().topUpDue(view(o))).toBe(true);
        const counts: Record<string, number> = {};
        let last: Opts['last'];
        const picks: string[] = [];
        for (let i = 0; i < 12; i++) {
            const v = view({ ...o, counts, last });
            const name = chosen(chaeldar, v)!;
            picks.push(name);
            const status = name === 'topup' ? ('failed' as const) : ('done' as const);
            for (const counted of phaseOf(chaeldar, name).counts?.({ status } as never, v) ?? [])
                counts[counted] = (counts[counted] ?? 0) + 1;
            last = { phase: name, status };
        }
        expect(picks.filter(n => n === 'topup')).toHaveLength(2);
    });
    test('and passed by when the fish at hand are enough: the Ashes make the room', () => {
        const enough = {
            ...DRAGONS_LANDED,
            kills: 20,
            pack: [...DRAGONS_PACK, ...tunas(13), ...ashes(4)],
            bankItems: DRAGONS_BANK,
        };
        expect(chosen(chaeldar, view(enough))).toStartWith('fight');
    });
    test('coins and runes only as long as something ahead takes them, and no pile that costs more than it holds', () => {
        const poor = demonLoot({ bankItems: { Coins: 20_000 }, ahead: 55_000 });
        expect(poor.lootNear).toContain('Coins');
        expect(poor.lootLeast.Coins).toBe(48);
        const rich = demonLoot({ bankItems: { Coins: 60_000, 'Fire rune': 200 }, ahead: 55_000 }).lootNear;
        for (const item of ['Coins', 'Fire rune', 'Chaos rune', 'Death rune']) expect(rich).not.toContain(item);
        // outside a route nobody knows what is still to be paid
        expect(demonLoot({ bankItems: { Coins: 60_000 } }).lootNear).toContain('Coins');
    });
});

describe('the Leaf-bladed spear waits in the bank for its next task (the public run, 2026-12-24)', () => {
    const kit: (string | [string, number])[] = [...DRAGONS_PACK.filter(i => i !== 'Dramen staff'), 'Leaf-bladed spear'];
    // After the Turoth: a new task, at the Seers bank its trip starts from, too few fish left.
    const at = { ...DRAGONS_LANDED, at: [2722, 3493] as [number, number], worn: ['Rune longsword', 'Mirror shield'] };
    const o = { ...at, task: 'Basilisks', kills: 69, pack: kit, bankItems: DRAGONS_BANK, last: undefined };
    const kept = (more: Opts) => paramsOf(chaeldar, view({ ...o, ...more })).depositAllExcept as string[];

    test('a restock leaves it there for a task without use for it, and takes a fish more', () => {
        expect(chosen(chaeldar, view(o))).toBe('restock');
        expect(kept({})).not.toContain('Leaf-bladed spear');
        // whatever else a later step asks for stays
        for (const item of KEEP.filter(i => !['Leaf-bladed spear', 'Jail key'].includes(i)))
            if (view(o).inv(item) > 0) expect(kept({})).toContain(item);
    });
    test('kept for its own task, with no task, and with the bank unseen', () => {
        for (const more of [{ task: 'Turoth' }, { task: 'Kurask' }, { bankItems: undefined, bankFish: undefined }])
            expect(kept(more), JSON.stringify(more)).toContain('Leaf-bladed spear');
        expect(phaseOf(chaeldar, 'restock').keeps).toContain('Leaf-bladed spear');
    });
    test('its task fetches it and buys none; missing after that restock it is bought', () => {
        const pack = [...kit.slice(0, -1), ...tunas(9)];
        const bankItems = { ...DRAGONS_BANK, 'Leaf-bladed spear': 1 };
        const turoth = { ...o, task: 'Turoth', pack, bankItems };
        expect(chosen(chaeldar, view(turoth))).toBe('restock');
        const withdraw = paramsOf(chaeldar, view(turoth)).withdraw as { item?: string }[];
        const spear = withdraw.findIndex(w => w.item === 'Leaf-bladed spear');
        expect(spear).toBeGreaterThanOrEqual(0);
        expect(spear).toBeLessThan(withdraw.findIndex(isFood));
        // no coins at all: the banked one makes the task doable
        expect(chosen(chaeldar, view({ ...turoth, bankItems: { ...bankItems, Coins: 0 } }))).toBe('restock');
        const { counts, onFail } = phaseOf(chaeldar, 'restock');
        const endOf = (status: 'done' | 'failed', v = view(turoth)) => [{ status } as never, v] as const;
        expect(counts!(...endOf('done'))).toContain('gear-fetched:0');
        const after = { ...turoth, last: { phase: 'restock', status: 'done' as const } };
        const buys = ['wield-dramen', 'gear-coins', 'gear-buy'];
        expect(buys).toContain(chosen(chaeldar, view({ ...after, counts: { 'gear-fetched:0': 1 } }))!);
        // a restock that opened a bank unseen before, and so asked for no spear, is followed by one that does
        expect(chosen(chaeldar, view(after))).toBe('restock');
        // a failed one is tried again and nothing bought, nor the task rerolled for want of its price
        expect(counts!(...endOf('failed'))).not.toContain('gear-fetched:0');
        expect((onFail as (...a: unknown[]) => string)(...endOf('failed'))).toBe('retry');
        expect((onFail as (...a: unknown[]) => string)(...endOf('failed', view(o)))).toBe('continue');
        for (const Coins of [60_000, 20_000]) {
            const failed = {
                ...turoth,
                bankItems: { ...bankItems, Coins },
                last: { phase: 'restock', status: 'failed' as const },
            };
            expect(chosen(chaeldar, view(failed)), `${Coins} coins`).toBe('restock');
        }
    });
});

describe('the loot list of a kind (SLAYER_LOOT)', () => {
    /** The kinds whose herb drop is a script (`randomherb`), not a wiki drop table. */
    const SCRIPTED = new Set(['cockatrice', 'aberrant specters']);
    test('herbs are taken, a fish eaten for room, until Herblore is 99; then nothing Herblore uses is', () => {
        expect(lootOf('cockatrice', 98)).toMatchObject({
            loot: ['Herb', 'Limpwurt root'],
            lootNear: RUNECRAFT_LOOT,
            lootMakeRoom: 'eat',
        });
        expect(lootOf('cockatrice', 99)).toMatchObject({ loot: [], lootNear: RUNECRAFT_LOOT });
        expect(lootOf('fire giants', 99)).toMatchObject({
            loot: [],
            lootNear: ['Coins', 'Fire rune', 'Chaos rune', 'Blood rune', ...RUNECRAFT_LOOT],
        });
        // Coins and runes nothing later needs: no kill is waited out for them.
        expect(lootOf('pyrefiends', 80)).toMatchObject({
            loot: [],
            lootNear: ['Ashes', ...SLAYER_LOOT.pyrefiends!, ...RUNECRAFT_LOOT],
        });
        expect(lootOf('jellies', 99)).toMatchObject({
            loot: [],
            lootNear: [...SLAYER_LOOT.jellies!, ...RUNECRAFT_LOOT],
        });
        expect(lootOf('greater demons', 80)).toMatchObject({
            loot: [],
            lootNear: ['Ashes', ...SLAYER_LOOT['greater demons']!, ...RUNECRAFT_LOOT],
        });
        // Nor do they hold a herb or a root: for those a kill is waited out.
        for (const k of ['pyrefiends', 'jellies', 'bloodveld']) {
            expect(lootOf(k, 1).loot).toEqual([]);
            for (const i of SLAYER_LOOT[k]!) expect(i).toMatch(/^Coins$| rune$/);
        }
        // Ashes: from beside the bot and with a slot free only, and none once Herblore is 99.
        expect(lootOf('lesser demons', 80)).toMatchObject({ loot: [], lootNear: ['Ashes', ...RUNECRAFT_LOOT] });
        expect(lootOf('lesser demons', 99)).toMatchObject({ loot: [], lootNear: RUNECRAFT_LOOT });
        expect(lootOf('hellhounds', 80)).toMatchObject({ loot: [], lootNear: RUNECRAFT_LOOT });
        expect(paramsOf(chaeldar, view(BLOODVELD_THERE))).toMatchObject({ lootMakeRoom: 'eat' });
        // The Nature talisman of the gem table: on the surface only.
        expect(
            slayerLoot({ key: 'crawling hands', area: { z: 3556 } }, view({ levels: { Herblore: 99 } })),
        ).toMatchObject({
            loot: [],
            lootNear: ['Nature talisman', ...RUNECRAFT_LOOT],
        });
    });

    test('every kind is a spot the plans fight', () => {
        const keys = new Set(ALL_SPOTS.map(sp => sp.kind ?? sp.key));
        for (const k of Object.keys(SLAYER_LOOT)) expect(keys.has(k), k).toBe(true);
    });

    test("every wanted item is in the monster's drop table, with a real chance", () => {
        for (const [k, items] of Object.entries(SLAYER_LOOT)) {
            if (SCRIPTED.has(k)) continue;
            const drops = dropsOf(spotOfKind(k).target);
            // The hide is dropped by every one: not in the table of chances.
            for (const item of items.filter(i => i !== 'Dragonhide')) {
                const best = Math.max(0, ...drops.filter(d => d.name === item).map(d => d.chance));
                expect(best, `${k}: ${item}`).toBeGreaterThanOrEqual(1);
            }
        }
    });

    test('the demons and giants of the Karamja and Brimhaven spots take coins and runes', () => {
        expect(SLAYER_LOOT['lesser demons']).toEqual([]);
        expect(SLAYER_LOOT['greater demons']).toEqual(['Coins', 'Fire rune', 'Chaos rune', 'Death rune']);
        expect(SLAYER_LOOT['fire giants']).toEqual(
            expect.arrayContaining(['Coins', 'Fire rune', 'Blood rune', 'Herb']),
        );
    });

    test('the trolls and bronze dragons take herbs, coins and the runes of their tables, no more', () => {
        expect(SLAYER_LOOT.trolls).toEqual(['Herb', 'Coins', 'Nature rune', 'Law rune']);
        expect(SLAYER_LOOT['bronze dragons']).toEqual(['Coins', 'Law rune', 'Fire rune', 'Blood rune']);
    });

    test('Law and Nature runes are taken wherever they drop at 3/128 or more', () => {
        for (const [k, items] of Object.entries(SLAYER_LOOT)) {
            if (SCRIPTED.has(k)) continue;
            for (const d of dropsOf(spotOfKind(k).target))
                if ((d.name === 'Law rune' || d.name === 'Nature rune') && d.chance >= 3)
                    expect(items, `${k} ${d.name}`).toContain(d.name);
        }
    });

    test('the runes and the longsword are listed only at the chance and stack the comment claims', () => {
        for (const [k, items] of Object.entries(SLAYER_LOOT)) {
            if (SCRIPTED.has(k)) continue;
            const drops = dropsOf(spotOfKind(k).target);
            // The hide is dropped by every one: not in the table of chances.
            for (const item of items.filter(i => i !== 'Dragonhide')) {
                const best = Math.max(0, ...drops.filter(d => d.name === item).map(d => d.chance));
                expect(best, `${k}: ${item}`).toBeGreaterThanOrEqual(1);
            }
        }
    });

    test('the demons and giants of the Karamja and Brimhaven spots take coins and runes', () => {
        expect(SLAYER_LOOT['lesser demons']).toEqual([]);
        expect(SLAYER_LOOT['greater demons']).toEqual(['Coins', 'Fire rune', 'Chaos rune', 'Death rune']);
        expect(SLAYER_LOOT['fire giants']).toEqual(
            expect.arrayContaining(['Coins', 'Fire rune', 'Blood rune', 'Herb']),
        );
    });

    test('Law and Nature runes are taken wherever they drop at 3/128 or more', () => {
        for (const [k, items] of Object.entries(SLAYER_LOOT)) {
            if (SCRIPTED.has(k)) continue;
            for (const d of dropsOf(spotOfKind(k).target))
                if ((d.name === 'Law rune' || d.name === 'Nature rune') && d.chance >= 3)
                    expect(items, `${k} ${d.name}`).toContain(d.name);
        }
    });

    test('the runes and the longsword are listed only at the chance and stack the comment claims', () => {
        for (const [k, items] of Object.entries(SLAYER_LOOT)) {
            if (SCRIPTED.has(k)) continue;
            const drops = dropsOf(spotOfKind(k).target);
            for (const item of items) {
                const n = need(item);
                if (!n) continue;
                const ok = drops.some(d => d.name === item && d.chance >= n.chance && d.stack >= n.stack);
                expect(ok, `${k}: ${item}`).toBe(true);
            }
        }
    });

    test('the restock keeps the teleport runes and coins that were looted, and banks the other loot', () => {
        const all = new Set(Object.values(SLAYER_LOOT).flat());
        for (const kept of ['Coins', 'Law rune', 'Air rune', 'Earth rune']) expect(KEEP).toContain(kept);
        // Water rune: kept now (the Falador Teleport to Turael's reroll).
        expect(KEEP).toContain('Water rune');
        // Fire rune: the Varrock Teleport to the Slayer Tower's barrier.
        expect(KEEP).toContain('Fire rune');
        for (const banked of ['Nature rune', 'Chaos rune', 'Death rune', 'Blood rune', 'Herb'])
            expect(all.has(banked) && !KEEP.includes(banked), banked).toBe(true);
        for (const name of ['restock', 'topup']) expect(phaseOf(chaeldar, name).keeps).toEqual(KEEP);
    });

    test('emeralds and the Fire talisman are taken by every kind fought in melee, never for a bite, and banked', () => {
        for (const sp of ALL_SPOTS) {
            const { loot, lootNear } = slayerLoot(sp, view());
            expect(lootNear, sp.key).toEqual(expect.arrayContaining([...RUNECRAFT_LOOT]));
            // `loot` is what a full pack eats a fish for
            for (const item of RUNECRAFT_LOOT) expect(loot, sp.key).not.toContain(item);
        }
        // Whatever a bank stop of the block keeps, these are not in it.
        for (const plan of [chaeldar])
            for (const p of plan.phases.filter(ph => ph.task.name === 'bank'))
                for (const item of RUNECRAFT_LOOT) expect(p.keeps ?? [], p.name).not.toContain(item);
        for (const item of RUNECRAFT_LOOT) expect(KEEP).not.toContain(item);
    });
});

const slugs = (o: Opts = {}) => view({ task: 'Rockslugs', kills: 67, coins: 5000, combat: 126, ...o });

describe("the Slayer Tower's second floor (abyssal demons, nechryael)", () => {
    const GEARED = { combat: 126, slayer: 90, pip: true, fish: 20, bankFish: 200, prayer: { points: 99, level: 99 } };
    const PEG = [NOSE_PEG.item];

    test.each([
        ['Abyssal demons', 'Abyssal demon', [3419, 3566]],
        ['Nechryael', 'Nechryael', [3440, 3566]],
    ] as [string, string, [number, number]][])(
        '%s: the peg goes on before the way up, then the flicked fight',
        (task, target, at) => {
            const outside = { ...GEARED, task, at: [3430, 3530] as [number, number], pack: PEG };
            expect(chosen(chaeldar, view(outside))).toBe('wear-way');
            expect(paramsOf(chaeldar, view(outside))).toMatchObject({ equip: [`^${NOSE_PEG.item}$`] });
            const pegged = { ...outside, pack: [], worn: PEG };
            expect(chosen(chaeldar, view(pegged))).toBe('via');
            expect(paramsOf(chaeldar, view(pegged))).toMatchObject({ to: { x: 3430, z: 3560, level: 2 } });
            const up = view({ ...pegged, at, level: 2 });
            expect(chosen(chaeldar, up)).toBe('fight');
            expect(paramsOf(chaeldar, up)).toMatchObject({
                target,
                area: { level: 2 },
                flick: 'Protect from Melee',
                wear: PEG,
            });
        },
    );

    test('restarted with no points and the bank unread: fought on unflicked while the fish last, then left', () => {
        const dry = {
            ...GEARED,
            bankFish: undefined,
            task: 'Abyssal demons',
            at: [3419, 3566] as [number, number],
            level: 2,
            worn: PEG,
            prayer: { points: 0, level: 99 },
        };
        expect(chosen(chaeldar, view(dry))).toBe('fight');
        expect(paramsOf(chaeldar, view(dry))).not.toHaveProperty('flick');
        // below the trip's least fish the fight is not taken up again
        expect(chosen(chaeldar, view({ ...dry, fish: 3 }))).not.toBe('fight');
    });

    test('the peg is bought before the trip, and nothing is worn twice', () => {
        const bare = view({ ...GEARED, task: 'Nechryael', coins: 1000, at: [3202, 3173] });
        expect(chosen(chaeldar, bare)).not.toBe('via');
        expect(chosen(chaeldar, bare)).not.toBe('wear-way');
    });

    test('without Priest in Peril, the Slayer level or the combat floor the task is rerolled', () => {
        for (const lack of [{ pip: false }, { slayer: 79 }, { combat: 100 }, { prayer: { points: 42, level: 42 } }])
            expect(chosen(chaeldar, view({ ...GEARED, task: 'Nechryael', pack: PEG, ...lack }))).toBe('reroll');
    });

    test('their Slayer levels are those of the content, their areas hold the spawns', () => {
        expect(spotOfKey('abyssal demons').slayer).toBe(85);
        expect(spotOfKey('nechryael').slayer).toBe(80);
    });
});

const targetOf = (o: Opts) => bestSpot(SLAYER_SPOTS, view(o))!.target;

describe('adult blue dragons with the Dragonfire shield', () => {
    const TASK = {
        task: 'Blue Dragons',
        kills: 60,
        combat: 126,
        key: true,
        fish: 20,
        bankFish: 100,
        prayer: { points: 80, level: 80 },
    };
    const SHIELD = 'Dragonfire shield';
    const ROOM: [number, number] = [2901, 9801];

    test('the shield held or banked chooses the adults, else the babies', () => {
        expect(targetOf({ ...TASK, pack: [SHIELD] })).toBe('Blue dragon');
        expect(targetOf({ ...TASK, worn: [SHIELD] })).toBe('Blue dragon');
        expect(targetOf({ ...TASK, bankItems: { [SHIELD]: 1 } })).toBe('Blue dragon');
        expect(targetOf({ ...TASK, bankItems: { [SHIELD]: 0 } })).toBe('Baby blue dragon');
        expect(targetOf({ ...TASK, combat: 100, pack: [SHIELD] })).toBe('Baby blue dragon');
        // With Prayer 99 the adults' task would be rerolled, so the babies are fought.
        expect(targetOf({ ...TASK, pack: [SHIELD], prayer: { points: 99, level: 99 } })).toBe('Baby blue dragon');
    });

    test('a banked shield is fetched by the restock first, and worn in the fight', () => {
        const banked = view({ ...TASK, bankItems: { [SHIELD]: 1, Lobster: 100 }, at: [2946, 3368] });
        expect(chosen(chaeldar, banked)).toBe('restock');
        const { withdraw } = paramsOf(chaeldar, banked) as { withdraw: Withdraw[] };
        expect(withdraw.some(w => w.item === SHIELD)).toBe(true);
        const there = view({ ...TASK, at: ROOM, pack: [SHIELD] });
        expect(paramsOf(chaeldar, there)).toMatchObject({
            target: 'Blue dragon',
            wear: [SHIELD],
            buryBones: true,
            loot: expect.arrayContaining(['Dragonhide']),
            flick: 'Protect from Melee',
        });
        // Once the task is no dragon's, the bot's own shield goes back on.
        const own = { worn: [SHIELD], pack: ['Rune kiteshield'] };
        expect(slayerRegear(view({ ...TASK, task: 'Goblins', ...own }))).toEqual(['^Rune kiteshield$']);
        expect(slayerRegear(view({ ...TASK, ...own }))).toEqual([]);
        // Just finished, the bot may still be among the adults.
        expect(slayerRegear(view({ ...TASK, task: null, at: ROOM, ...own }))).toEqual([]);
        // Worn, it is not fetched again.
        expect(chosen(chaeldar, view({ ...TASK, at: ROOM, worn: [SHIELD] }))).toMatch(/^fight/);
    });
});

const restockWithdraw = (o: Opts) =>
    (phaseOf(chaeldar, 'restock').params as (v: PlanView) => { withdraw: Withdraw[] })(view(o)).withdraw;

describe("monkeys over the zoo's fence", () => {
    const BOW = {
        task: 'Monkeys',
        kills: 40,
        combat: 126,
        levels: { Attack: 99, Strength: 99, Defence: 99, Ranged: 99 },
    };
    const banked = { ...BOW, bankItems: { 'Magic shortbow': 1, 'Iron arrow': 380, Lobster: 100 } };
    const IN_ARDOUGNE: [number, number] = [2653, 3283];

    test('the bow and arrows held or banked choose the zoo; without them, or enough arrows, or the Ranged level, Karamja', () => {
        const spot = (o: Opts) => bestSpot(TURAEL_SPOTS, view(o));
        expect(spot(banked)).toBe(ZOO);
        expect(spot({ ...BOW, pack: ['Magic shortbow', ['Iron arrow', 200]] })).toBe(ZOO);
        const karamja = spotOfKey('monkeys');
        expect(spot({ ...BOW, bankItems: { 'Magic shortbow': 0 } })).toBe(karamja);
        // A bank not seen open yet may hold them.
        expect(spot(BOW)).toBe(ZOO);
        expect(spot({ ...banked, bankItems: { 'Magic shortbow': 1, 'Iron arrow': 50 } })).toBe(karamja);
        expect(spot({ ...banked, bankItems: { 'Magic shortbow': 0, 'Iron arrow': 380 } })).toBe(karamja);
        expect(spot({ ...banked, levels: { ...BOW.levels, Ranged: 49 } as Opts['levels'] })).toBe(karamja);
        // At the pen the last arrows are shot before the task moves.
        expect(spot({ ...BOW, at: [2598, 3280], pack: ['Magic shortbow', ['Iron arrow', 5]] })).toBe(ZOO);
        // All shot there with more banked: the zoo's restock fetches them, not a voyage.
        expect(spot({ ...banked, at: [2598, 3280], pack: ['Magic shortbow'] })).toBe(ZOO);
        // A weapon `regear` cannot put back is not taken off for the bow.
        expect(spot({ ...banked, worn: ['Dragon halberd'] })).toBe(karamja);
    });

    test('below the level the wolves leave alone, nothing near Ardougne is taken', () => {
        expect(bestSpot(TURAEL_SPOTS, view({ ...banked, combat: 50 }))).toBe(spotOfKey('monkeys'));
        expect(bestSpot(TURAEL_SPOTS, view({ task: 'Bears', combat: 50 }))!.bank).toBe('falador-west-bank');
        expect(bestSpot(TURAEL_SPOTS, view({ task: 'Bears', combat: 51 }))!.bank).toBe('ardougne-north-bank');
    });

    test('the restock takes the bow and the arrows for the kills, only for this task', () => {
        const got = restockWithdraw({ ...banked, at: IN_ARDOUGNE });
        expect(got.find(w => w.item === 'Magic shortbow')).toMatchObject({ count: 1 });
        expect(got.find(w => w.item === 'Iron arrow')).toMatchObject({ count: 40 * ZOO.shoot!.arrowsPerKill });
        expect(
            restockWithdraw({ ...banked, task: 'Fire Giants', at: IN_ARDOUGNE }).some(w => w.item === 'Magic shortbow'),
        ).toBe(false);
    });

    test('at the pen the bow is shot over the fence, with no prayer', () => {
        const at: Opts = { ...BOW, at: [2598, 3280], pack: ['Magic shortbow', ['Iron arrow', 160]], fish: 10 };
        const v = view({ ...at, prayer: { points: 40, level: 89 } });
        expect(paramsOf(chaeldar, v)).not.toHaveProperty('flick');
        expect(paramsOf(chaeldar, v)).toMatchObject({
            target: 'Monkey',
            skill: 'Ranged',
            weapon: 'Magic shortbow',
            ammo: 'Iron arrow',
            overFence: true,
            thenSkills: [],
            loot: [],
            lootNear: [],
        });
    });

    test('the kit goes back on after it: the longsword, then the shield the bow held off', () => {
        const v = view({
            task: 'Goblins',
            levels: { Attack: 99, Defence: 99 },
            worn: ['Magic shortbow'],
            pack: ['Dragon longsword', 'Rune kiteshield'],
        });
        expect(slayerRegear(v)).toEqual(['^Dragon longsword$', '^Rune kiteshield$']);
    });
});

/** Scripted runs change little: the rails for a plan whose runs leave everything as it was are not what is played with them. */
const NO_RAILS = { maxIdlePhases: 99, maxNoProgressDones: 99, maxWaits: 99 };
/** How a scripted fight ends: lost, never (the plan ends it as one without a gain, lib/gain-watch.ts), or with XP after `walk` ticks. */
type FightEnd = 'losing-fight' | 'no-gain' | 'xp';
interface Script {
    /** The first task, as the game words it, and its kind: the bot stands at the kind's spot throughout. */
    task: string;
    kind: string;
    /** How the fights end, in turn; the last one holds for all after it. */
    fights: FightEnd[];
    /** The tasks Turael gives in turn. */
    swaps?: string[];
    /** The ticks a swap takes, and those a fight that gains XP takes first. */
    swapTicks?: number;
    walk?: number;
    until: (v: PlanView) => boolean;
}
/** How a step of a scripted run ends it, and what it sends first. */
const scriptedEnd = (ends: { done: string } | { fail: string; code: string }, sends?: string) =>
    ({ ends, sends }) as { ends: typeof ends; sends?: string } | undefined;
const assigned = (name: string) => `Your new task is to kill 75 ${name}.`;
/** A task of one step, asked every 3 ticks till it ends: `step` gets the ticks its run has taken. */
const scripted = (name: string, step: (ticks: number) => ReturnType<typeof scriptedEnd>) => {
    const began = new WeakMap<object, number>();
    return defineTask({
        name,
        description: `slayer test: a scripted ${name}`,
        params: zod.object({}).loose(),
        outcomes: { 'losing-fight': 'the script says so' },
        steps: [
            {
                name,
                when: () => true,
                *run(ctx) {
                    const { tick } = ctx.state();
                    if (!began.has(ctx)) began.set(ctx, tick);
                    const end = step(tick - began.get(ctx)!);
                    yield* send(act(end?.sends ?? 'attack'));
                    yield* waitFor('what comes of it', () => false, 3);
                    return end?.ends;
                },
            },
        ],
    });
};
/** Chaeldar's own fights, restock and reroll, chosen and counted as they are there, with scripted runs in place of their tasks. */
const playScript = async ({ task, kind, fights, swaps = [], swapTicks = 2, walk = 0, until }: Script) => {
    const { area } = spotOfKey(kind);
    const [ends, given] = [[...fights], [...swaps]];
    const fight = scripted('fight', ticks => {
        const end = ends[0]!;
        if (end === 'no-gain' || (end === 'xp' && ticks < walk)) return undefined;
        if (ends.length > 1) ends.shift();
        return end === 'xp' ? scriptedEnd({ done: 'killed one' }, 'xp') : scriptedEnd({ fail: 'lost', code: end });
    });
    const swap = scripted('swap', ticks => {
        if (ticks < swapTicks) return undefined;
        // The stuck fight before it is over.
        if (ends[0] === 'no-gain' && ends.length > 1) ends.shift();
        return scriptedEnd({ done: 'swapped' }, 'swap');
    });
    const tasks: Record<string, Phase['task']> = { fight, 'fight-sparse': fight, reroll: swap, restock: waitTask };
    const phases = chaeldar.phases.map((p): Phase => {
        const stand = tasks[p.name];
        return stand
            ? { ...p, task: stand, params: stand === waitTask ? { ticks: 1 } : {} }
            : { ...p, when: () => false };
    });
    const gem = planPhase(waitTask, { ticks: 1 }, { name: 'gem', when: v => v.slayer === undefined });
    const start = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Slayer', 'Prayer', 'Magic']
        .reduce((w, name) => w.skill(name, 99), world())
        .inv('Lobster', 24, { id: 379 });
    const timeline = start.series(NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS + 200, (w, i) => {
        const walked = w.player({ at: { x: area.x + (i % 2), z: area.z }, combatLevel: 126 });
        return i === 1 ? walked.message(assigned(task)) : walked;
    });
    const r = await simulatePlan(definePlan({ name: 'test-plan', phases: [gem, ...phases], until }), {
        timeline,
        ...NO_RAILS,
        react: (a, s) => {
            if (a.reason === 'swap') {
                const said = world(s).message(assigned(given.shift()!)).build().gameMessages.slice(-1);
                return now => ({ ...now, gameMessages: [...now.gameMessages, ...said] });
            }
            if (a.reason === 'xp')
                return now => ({ ...now, skills: now.skills.map(k => ({ ...k, experience: k.experience + 1 })) });
            return consume(a, s);
        },
    });
    const ran = r.runs.map(x => x.phase).filter(p => p !== 'gem' && p !== 'restock');
    return { ran, result: r.result, ticks: r.driver.state().tick };
};

const otherThan = (kind: string) => (v: PlanView) => !!v.slayer && v.slayer.key !== kind;

/** Each plays 3,000 ticks and more: 4 s here, which a busy computer takes past the 5 s a test has by itself. */
const PLAYED_MS = 30_000;
describe('a fight that gains nothing (lib/gain-watch.ts)', () => {
    const TROLLS = { task: 'Trolls', kind: 'trolls', until: otherThan('trolls') };
    const [fought, swapped] = ['fight-sparse', 'reroll'];

    test(
        'trolls: the task is swapped at Turael after the first one, not fought at the same spot again',
        async () => {
            const r = await playScript({ ...TROLLS, fights: ['no-gain'], swaps: ['Bats'] });
            expect(r.ran).toEqual([fought, swapped]);
            expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
            expect(r.ticks).toBeLessThan(NO_GAIN_TICKS + 50);
        },
        PLAYED_MS,
    );

    test(
        "one of Turael's own kinds, which he does not take back: fought once more, and the plan ends in time",
        async () => {
            const r = await playScript({
                task: 'Skeletons',
                kind: 'skeletons',
                fights: ['no-gain'],
                until: otherThan('skeletons'),
            });
            expect(r.ran).toEqual(['fight', 'fight']);
            expect(r.result).toMatchObject({ status: 'stuck', code: NO_GAIN_CODE, failedPhase: 'fight' });
            expect(r.ticks).toBeLessThan(NO_GAIN_TICKS + NO_GAIN_AGAIN_TICKS + 50);
        },
        PLAYED_MS,
    );

    test(
        'a swap for two lost fights answers the losses alone: the first one without a gain after it is swapped too',
        async () => {
            const r = await playScript({
                ...TROLLS,
                fights: ['losing-fight', 'losing-fight', 'no-gain'],
                swaps: ['Trolls', 'Bats'],
            });
            expect(r.ran).toEqual([fought, fought, swapped, fought, swapped]);
            expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        },
        PLAYED_MS,
    );

    test(
        'a swap for a fight without a gain answers that alone: two lost fights after it are enough, not four',
        async () => {
            const r = await playScript({ ...TROLLS, fights: ['no-gain', 'losing-fight'], swaps: ['Trolls', 'Bats'] });
            expect(r.ran).toEqual([fought, swapped, fought, fought, swapped]);
            expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        },
        PLAYED_MS,
    );

    test.each([
        [1000, { status: 'done', reason: 'plan until met' }],
        [NO_GAIN_AGAIN_TICKS + 100, { status: 'stuck', code: NO_GAIN_CODE }],
    ])(
        'the swap and the way to the new spot take %i ticks without a gain',
        async (ticks, end) => {
            const r = await playScript({
                ...TROLLS,
                fights: ['no-gain', 'xp'],
                swaps: ['Skeletons'],
                swapTicks: 300,
                walk: ticks - 300,
                until: v => v.timesDone('fight') > 0,
            });
            expect(r.ran).toEqual([fought, swapped, 'fight']);
            expect(r.result).toMatchObject(end);
            expect(r.ticks).toBeGreaterThan(NO_GAIN_TICKS + Math.min(ticks, NO_GAIN_AGAIN_TICKS));
        },
        PLAYED_MS,
    );
});

/** Chaeldar's own reroll, fights and assignment, as waits, with the masters' lines at the ticks `said` gives. */
const phasesPlayed = async (said: Record<number, string>, ticks: number) => {
    const wait = (name: string, when: Predicate, until?: Predicate) =>
        planPhase(
            waitTask,
            { ticks: until ? 300 : 5 },
            { name, when, counts: phaseOf(chaeldar, name).counts, ...(until && { until }) },
        );
    const played = [
        wait('reroll', phaseOf(chaeldar, 'reroll').when!),
        wait(
            'fight-sparse',
            v => !!v.slayer,
            v => v.slayer === null,
        ),
        wait(
            'slayer-assign',
            v => v.slayer === null,
            v => !!v.slayer,
        ),
        planPhase(waitTask, { ticks: 1 }, { name: 'gem', when: v => v.slayer === undefined }),
    ];
    // The rules read the runs of the plan's other phases, which are never chosen here.
    const others = chaeldar.phases
        .filter(p => !played.some(q => q.name === p.name))
        .map(p => ({ ...p, when: () => false }));
    const plan = definePlan({ name: 'test-plan', phases: [...played, ...others] });
    const timeline = world()
        .player({ at: { x: 3094, z: 3492 }, combatLevel: 126 })
        .inv('Lobster', 20, { id: 379 })
        .inv('Coins', 5000)
        .skill('Attack', 99)
        .skill('Strength', 99)
        .skill('Defence', 99)
        .skill('Hitpoints', 99)
        .skill('Slayer', 80)
        .skill('Prayer', 70)
        // The bot moves on: two rerolls done in one place end the plan by the runner's idle rail, before the bound is asked.
        .series(ticks, (w, i) => {
            const walked = w.player({ at: { x: 3094 + Math.floor(i / 10), z: 3492 } });
            return said[i] ? walked.message(said[i]!) : walked;
        });
    const r = await simulatePlan(plan, { timeline, stops: [{ kind: 'ticks', ticks: ticks - 10 }], ...NO_RAILS });
    return r.runs.map(x => x.phase).filter(p => p !== 'gem');
};

describe('the slow-task skip (lib/slayer/yield.ts)', () => {
    test('the verdict of the measured kinds at the lengths Chaeldar gives', () => {
        const v = skipVerdict('rockslugs', 67)!;
        expect(v.rate).toBeCloseTo(3.96, 1);
        expect(v.floor).toBeCloseTo(12.5, 1);
        const slow = ['rockslugs', 'aberrant specters'];
        for (const kills of [55, 70, 85]) {
            for (const kind of slow) expect(skipVerdict(kind, kills)!.skip, `${kind} ${kills}`).toBe(true);
            for (const kind of Object.keys(KIND_YIELD).filter(k => !slow.includes(k) && !TURAEL_KINDS.includes(k)))
                expect(skipVerdict(kind, kills)!.skip, `${kind} ${kills}`).toBe(false);
        }
        expect(skipVerdict('turoth', 70)).toBeUndefined();
        expect(skipVerdict('rockslugs', 0)).toBeUndefined();
    });

    test('the bones buried come off the ticks of a kill, until Prayer is 99', () => {
        const y = KIND_YIELD['bronze dragons']!;
        const [fresh, done] = [
            skipVerdict('bronze dragons', 70)!,
            skipVerdict('bronze dragons', 70, { prayerDone: true })!,
        ];
        expect(done.ticks).toBe(y.overhead + 70 * (y.ticks - y.loot!));
        expect(done.ticks - fresh.ticks).toBeCloseTo((70 * y.prayer!) / PRAYER_XP_PER_TICK, -1);
        expect([fresh.skip, done.skip]).toEqual([false, true]);
        // The baby blue dragons are quick enough to be fought without their bones.
        const babies = {
            task: 'Blue Dragons',
            kills: 15,
            combat: 126,
            key: true,
            fish: 16,
            bankItems: { 'Dragonfire shield': 0 },
        };
        for (const level of [80, 99])
            expect(chosen(chaeldar, view({ ...babies, prayer: { points: level, level } }))).not.toBe('reroll');
    });

    test('the way in is not charged again to a bot at the spot: the last kills are made', () => {
        expect(skipVerdict('bronze dragons', 10, { prayerDone: true })!.skip).toBe(true);
        expect(skipVerdict('bronze dragons', 10, { prayerDone: true, atSpot: true })!.skip).toBe(false);
        expect(skipVerdict('hellhounds', 70, { atSpot: true })!.ticks).toBe(70 * KIND_YIELD.hellhounds!.ticks);
    });

    test('a long rockslug task is rerolled at Turael with a [slayer-skip] note, a short one is fought', () => {
        const v = slugs();
        expect(chosen(chaeldar, v)).toBe('reroll');
        const note = paramsOf(chaeldar, v);
        expect(note).toMatchObject({ master: 'Turael', reroll: true });
        expect(note.note).toMatch(
            /^\[slayer-skip\] rockslugs x67: 4\.0 xp\/tick \(18090 xp in 4571 ticks\) under the 12\.5 floor \(reference 14\.3\/tick/,
        );
        expect(chosen(chaeldar, slugs({ kills: 10, at: [2799, 10018], pack: [[BAG_OF_SALT.item, 30]] }))).toBe('fight');
        // The same long task at the spot with the salt, away from the master: still skipped, though the walk in is no longer charged.
        expect(chosen(chaeldar, slugs({ at: [2799, 10018], pack: [[BAG_OF_SALT.item, 30]] }))).toBe('reroll');
    });

    test('the specters go back to Turael too: before the peg is bought, and from among them; the last few are killed', () => {
        const base: Opts = { task: 'Aberrant Specters', combat: 124, pip: true, fish: 17, bankFish: 40 };
        const given = view({ ...base, kills: 80 });
        expect(chosen(chaeldar, given)).toBe('reroll');
        expect(paramsOf(chaeldar, given)).toMatchObject({ master: 'Turael', reroll: true });
        expect(paramsOf(chaeldar, given).note).toMatch(/^\[slayer-skip\] aberrant specters x80: 5\.5 xp\/tick/);
        const among: Opts = { ...base, ...TOWER, at: [3424, 3541], worn: ['Nose peg'] };
        const runes: Opts['pack'] = [
            ['Law rune', 30],
            ['Air rune', 150],
            ['Earth rune', 20],
            ['Water rune', 15],
            ['Fire rune', 10],
        ];
        // Out of the Tower first: by a teleport, or the trapdoor.
        expect(chosen(chaeldar, view({ ...among, kills: 67, pack: runes }))).toBe('cast-out');
        expect(chosen(chaeldar, view({ ...among, kills: 67 }))).toBe('morytania-open');
        expect(chosen(chaeldar, view({ ...base, kills: 67, at: [2965, 3378], worn: ['Nose peg'] }))).toBe('reroll');
        expect(chosen(chaeldar, view({ ...among, kills: 3 }))).toBe('fight');
    });

    describe('with specters on the bot and the fight there over, it walks out at once, with no finishing fight', () => {
        const last = { phase: 'fight', status: 'done' as const };
        const hit: Opts = {
            ...TOWER,
            task: 'Aberrant Specters',
            combat: 124,
            bankFish: 40,
            at: [3424, 3541],
            worn: ['Nose peg'],
            fighting: 'Aberrant specter',
            // few enough to be fought out, not swapped
            kills: 3,
        };
        const held = (...pack: [string, number][]) =>
            chosen(chaeldar, view({ ...hit, fish: 0, pack, last, bankItems: { Swordfish: 100 } }));
        // 84 HP are kept for the way, 12 a Lobster: 8 is the least one more may be eaten of
        const least = 8;

        test('the food kept is counted by what it heals: 6 Swordfish, 12 Trout, or some of each', () => {
            expect(held(['Swordfish', 7])).toBe('fight');
            expect(held(['Swordfish', 6])).toBe('flee');
            expect(held(['Trout', 13])).toBe('fight');
            expect(held(['Trout', 12])).toBe('flee');
            // more pieces than Swordfish would need, 78 HP
            expect(held(['Salmon', 4], ['Trout', 6])).toBe('flee');
            // one more Swordfish eaten would leave 77
            expect(held(['Swordfish', 2], ['Trout', 9])).toBe('flee');
        });

        test('with too weak a stock for a trip the task goes back, a bank not seen is looked at first', () => {
            // fought once its two swaps are used up (yield.ts)
            const counts = { 'skipped:aberrant specters': 2 };
            const out: Opts = { ...hit, fighting: undefined, at: [2965, 3378], level: 0, fish: 0, counts };
            const stock = (bankItems: Opts['bankItems'], o: Opts = {}) =>
                view({ ...out, pack: [['Trout', 10]], bankItems, ...o });
            expect(chosen(chaeldar, stock({ Swordfish: 100 }))).not.toBe('reroll');
            const weak = stock({ Trout: 13 }, { bankFish: 0 });
            expect(chosen(chaeldar, weak)).toBe('reroll');
            expect(paramsOf(chaeldar, weak).note).toBe(
                'rerolled aberrant specters: a full load of food heals under 168 HP',
            );
            expect(chosen(chaeldar, stock(undefined, { bankFish: undefined }))).not.toBe('reroll');
        });

        describe('a trip sets out from Canifis on a pack that heals twice what the way out is eaten for', () => {
            // fought once its two swaps are used up (yield.ts); no potion or rune is known to be banked
            const counts = { 'skipped:aberrant specters': 2 };
            const CANIFIS: [number, number] = [3512, 3480];
            const at = (where: Opts['at'], food: Record<string, number>, bankItems: Opts['bankItems'], o: Opts = {}) =>
                view({
                    ...hit,
                    fighting: undefined,
                    fish: 0,
                    at: where,
                    level: 0,
                    counts,
                    bankFish: 0,
                    pack: Object.entries(food).map(([name, n]) => [name, n]),
                    bankItems,
                    ...o,
                });

            test('seven Swordfish and five banked: the five are fetched first, then it goes', () => {
                const short = at(CANIFIS, { Swordfish: 7 }, { Swordfish: 5 });
                expect(chosen(chaeldar, short)).toBe('restock');
                expect(foodCount(paramsOf(chaeldar, short).withdraw)).toBeGreaterThanOrEqual(12);
                expect(chosen(chaeldar, at(CANIFIS, { Swordfish: 12 }, { Swordfish: 0 }))).toBe('via');
                // on the road there still, in from Paterdomus
                expect(chosen(chaeldar, at([3480, 3480], { Swordfish: 7 }, { Swordfish: 5 }))).toBe('restock');
            });

            test('at the Tower what is left counts: it fights on down to the food for the way out', () => {
                const bank = { Swordfish: 100 };
                expect(chosen(chaeldar, at([3428, 3540], { Swordfish: 7 }, bank))).toBe('via');
                expect(chosen(chaeldar, at([3424, 3541], { Swordfish: 7 }, bank, { level: 1 }))).toBe('fight');
                expect(chosen(chaeldar, at([3424, 3541], { Swordfish: 6 }, bank, { level: 1 }))).not.toBe('fight');
            });

            test('the last twelve Swordfish are a trip: a bite at the Tower does not end it, a bite before it does', () => {
                const none = { Swordfish: 0 };
                expect(chosen(chaeldar, at(CANIFIS, { Swordfish: 12 }, none))).toBe('via');
                for (const n of [11, 7]) {
                    expect([n, chosen(chaeldar, at([3428, 3540], { Swordfish: n }, none))]).toEqual([n, 'via']);
                    const up = at([3424, 3541], { Swordfish: n }, none, { level: 1 });
                    expect([n, chosen(chaeldar, up)]).toEqual([n, 'fight']);
                }
                expect(chosen(chaeldar, at([3424, 3541], { Swordfish: 6 }, none, { level: 1 }))).not.toBe('fight');
                expect(chosen(chaeldar, at(CANIFIS, { Swordfish: 11 }, none))).not.toBe('via');
            });

            test('a load counts only what fits in the pack: 24 Trout do, and with one more item kept 23 do not', () => {
                const bank = { Trout: 40 };
                const kept = ['Dramen staff', 'Coins', 'Dusty key', 'Dragonfire shield', 'Climbing boots'];
                const fits = (n: number) =>
                    kebabReady(
                        'aberrant specters',
                        at(CANIFIS, {}, bank, { pack: [...kept.slice(0, n), ['Trout', 10]] }),
                    );
                expect([4, 5].map(fits)).toEqual([true, false]);
            });

            const kinds = ['Shark', 'Swordfish', 'Lobster', 'Trout'];
            test.each(kinds)('what the restock brings is a load: it is never due again at once, with %s held', own => {
                let trips = 0;
                for (const banked of kinds)
                    for (const n of [0, 4, 7, 11, 13, 20])
                        for (const m of [3, 5, 9, 14, 30]) {
                            const before = at(CANIFIS, { [own]: n }, { [own]: 0, [banked]: m });
                            if (chosen(chaeldar, before) !== 'restock') continue;
                            trips++;
                            // the strongest of both, as many as are asked for (the food held is banked first)
                            const all = { [own]: n, [banked]: m + (own === banked ? n : 0) };
                            let left = foodCount(paramsOf(chaeldar, before).withdraw);
                            const pack: Record<string, number> = {};
                            const bank: Record<string, number> = {};
                            for (const k of kinds) {
                                const take = Math.min(left, all[k] ?? 0);
                                left -= take;
                                if (take > 0) pack[k] = take;
                                bank[k] = (all[k] ?? 0) - take;
                            }
                            const done = { phase: 'restock', status: 'done' as const };
                            expect(
                                chosen(chaeldar, at(CANIFIS, pack, bank, { last: done })),
                                `${n} ${own}, ${m} ${banked}`,
                            ).not.toBe('restock');
                        }
                expect(trips).toBeGreaterThan(30);
            });
        });

        test('a plan that ends among them leaves by the flee phase, one that ends in the hall below does not', () => {
            const flee = phaseOf(chaeldar, 'flee');
            for (const n of [3, 9, 20]) expect(flee.atStop!(view({ ...hit, fish: n }))).toBe(true);
            expect(flee.atStop!(view({ ...hit, fish: 9, at: [3428, 3540], level: 0, fighting: undefined }))).toBe(
                false,
            );
        });

        test('beyond the room too, as far as they hit, with other players there', () => {
            const at: [number, number] = [3424, 3557];
            const specter = { index: 7, name: 'Aberrant specter', distance: 6, targetIndex: -1, options: ['Attack'] };
            /** Not beside the bot, so none in `attackedBy`. */
            const edge = (npc: object, o: { hitAt?: number; target?: number } = {}, more: Opts = {}) => {
                const v = view({ ...hit, at, fish: 5, last, ...more });
                const { player } = v.state;
                return {
                    ...v,
                    npcs: () => 0,
                    attackedBy: () => 0,
                    state: {
                        ...v.state,
                        nearbyNpcs: [{ ...specter, healthPercent: null, ...npc }],
                        nearbyPlayers: [{ index: 3, name: 'Other' }],
                        player: {
                            ...player,
                            combat: {
                                inCombat: true,
                                lastDamageTick: o.hitAt ?? -1,
                                ...(o.target !== undefined && { targetType: 'npc', targetIndex: o.target }),
                            },
                        },
                    },
                } as unknown as PlanView;
            };
            const FACING = 32768;
            // it hits the bot, whose own index is not known; so does one 8 away
            expect(fleesAtOnce(edge({ targetIndex: FACING + 99 }, { hitAt: 1 }))).toEqual(['flee', true]);
            expect(fleesAtOnce(edge({ targetIndex: FACING + 99, distance: 8 }, { hitAt: 1 }))).toEqual(['flee', true]);
            // the bot's own target, not hitting back yet
            expect(fleesAtOnce(edge({}, { target: 7 }))).toEqual(['flee', true]);
            // hits land, and the one in reach faces another player, or no one, by now
            expect(fleesAtOnce(edge({ targetIndex: FACING + 3 }, { hitAt: 1 }))).toEqual(['flee', true]);
            expect(fleesAtOnce(edge({}, { hitAt: 1 }))).toEqual(['flee', true]);
            // a run that starts so: with food it fights, short of it or with the task done it leaves
            const counts = { 'skipped:aberrant specters': 2 };
            const start = (more: Opts) =>
                edge({ targetIndex: FACING + 99 }, { hitAt: 1 }, { last: undefined, counts, ...more });
            expect(chosen(chaeldar, start({ fish: 12 }))).toBe('fight');
            expect(fleesAtOnce(start({ fish: 5 }))).toEqual(['flee', true]);
            expect(fleesAtOnce(start({ fish: 12, task: null }))).toEqual(['flee', true]);
            // with a bloodveld on the bot, one that faces another player is that player's: the bloodveld is finished
            const veld = (targetIndex: number) => {
                const v = edge({ targetIndex }, { hitAt: 1 });
                const beside = {
                    index: 8,
                    name: 'Bloodveld',
                    distance: 1,
                    targetIndex: FACING + 99,
                    options: ['Attack'],
                };
                return {
                    ...v,
                    slayer: { ...v.slayer!, name: 'bloodveld', key: 'bloodveld' },
                    npcs: (name: string) => (name === 'Bloodveld' ? 1 : 0),
                    attackedBy: (name: string) => (name === 'Bloodveld' ? 1 : 0),
                    state: { ...v.state, nearbyNpcs: [...v.state.nearbyNpcs, beside] },
                } as unknown as PlanView;
            };
            expect(phaseOf(chaeldar, 'finish').when!(veld(FACING + 3))).toBe(true);
            expect(phaseOf(chaeldar, 'finish').when!(veld(FACING + 99))).toBe(false);
            // out of its reach: not theirs
            expect(fleesAtOnce(edge({ targetIndex: FACING + 99, distance: 9 }, { hitAt: 1 }))[0]).not.toBe('flee');
        });

        test('on the food kept for the way: at one too few to go on', () => {
            expect(chosen(chaeldar, view({ ...hit, fish: least }))).toBe('fight');
            for (let left = least - 1; left > 0; left--) {
                const v = view({ ...hit, fish: left, last });
                expect(chosen(chaeldar, v), `${left} fish`).toBe('flee');
                expect(paramsOf(chaeldar, v)).toMatchObject({ flee: true });
                // one specter only and the bot winning: not waited out, more of them join
                expect(phaseOf(chaeldar, 'flee').atOnce!(v)).toBe(true);
            }
            // elsewhere a fight that is being won is waited out before a flee
            const hound = view({ task: 'Hellhounds', combat: 126, key: true, fighting: 'Hellhound', fish: 1, last });
            expect(chosen(chaeldar, hound)).toBe('flee');
            expect(phaseOf(chaeldar, 'flee').atOnce!(hound)).toBe(false);
        });

        test('the task just done, and after a flee that failed', () => {
            expect(chosen(chaeldar, view({ ...hit, fish: 12, task: null, last }))).toBe('flee');
            const failed = { phase: 'flee', status: 'failed' as const };
            const v = view({ ...hit, fish: 5, last: failed });
            const next = chaeldar.phases.filter(p => p.name !== 'flee' && p.when?.(v) && !p.until?.(v));
            expect(next.map(p => p.name)).not.toContain('finish');
        });

        test('one bloodveld on the bot is still finished', () => {
            const veld = { ...hit, task: 'Bloodveld', fighting: 'Bloodveld', at: [3422, 3564] as [number, number] };
            expect(chosen(chaeldar, view({ ...veld, fish: 6, last }))).toBe('finish');
        });
    });

    describe('a kind with no row is judged by what its task makes', () => {
        const veld: Opts = { ...TOWER, task: 'Bloodveld', kills: 70, combat: 124, fish: 17, bankFish: 40 };
        // Five kills in 1,200 ticks, bank trips and all.
        const slowly: Opts = { ...veld, slayerXp: 6000, made: { ticks: 1200 } };
        const leaves = (o: Opts) => phaseOf(chaeldar, 'fight').until!(view(o));
        /** Whether the task goes back to Turael, once the bot is out of the Tower. */
        const swapped = (o: Opts) => chosen(chaeldar, view({ ...o, at: [2965, 3378], level: 0 })) === 'reroll';

        test('too slow for long enough, the fight ends between two kills and the task goes back to Turael', () => {
            expect(KIND_YIELD.bloodveld).toBeUndefined();
            expect([leaves(slowly), swapped(slowly)]).toEqual([true, true]);
            const v = view({ ...slowly, at: [2965, 3378], level: 0 });
            expect(paramsOf(chaeldar, v)).toMatchObject({ master: 'Turael', reroll: true });
            expect(paramsOf(chaeldar, v).note).toMatch(
                /^\[slayer-skip\] bloodveld x65: 6\.0 xp\/tick .* by its own rate over 1200 ticks \(reference 14\.3/,
            );
            // not in the middle of a kill
            expect(leaves({ ...slowly, fighting: 'Bloodveld' })).toBe(false);
        });

        test('with the next monster on the bot in the tick of the kill it ends there: one more is fought, then it walks out', () => {
            const on: Opts = { ...slowly, fighting: 'Bloodveld' };
            expect([0, 1, 2].map(killed => leaves({ ...on, killed }))).toEqual([true, true, false]);
            // a task at a good rate goes on
            expect(leaves({ ...on, slayerXp: 13 * 1200, killed: 0 })).toBe(false);
            const last = { phase: 'fight', status: 'done' as const };
            const atKill = view({ ...on, killed: 0, last });
            expect(chosen(chaeldar, atKill)).toBe('finish');
            const { counts } = phaseOf(chaeldar, 'finish');
            const done = counts!({ status: 'done', reason: '' } as TaskResult, atKill);
            const after = Object.fromEntries(done.map(name => [name, 1]));
            expect(chosen(chaeldar, view({ ...on, last: { phase: 'finish', status: 'done' }, counts: after }))).toBe(
                'walk-out',
            );
        });

        test('not before it has run long enough, not at a good rate, and not for the last few', () => {
            for (const o of [
                { ...slowly, made: { ticks: 1199 } },
                // 13 kills in the time: the rate of a bloodveld task on a server of one's own is higher still (22 XP a tick)
                { ...slowly, slayerXp: 13 * 1200 },
                { ...slowly, kills: 9 },
                { ...veld, slayerXp: 6000 },
            ])
                expect([leaves(o), swapped(o)], JSON.stringify(o)).toEqual([false, false]);
        });

        test('the bones buried count for it, until Prayer is 99', () => {
            // 9 kills: 10 XP a tick; the bones of 9 saved 340 ticks of Prayer training.
            const bones: Opts = {
                ...slowly,
                slayerXp: 9 * 1200,
                made: { ticks: 1200, prayer: 340 * PRAYER_XP_PER_TICK },
            };
            expect(swapped(bones)).toBe(false);
            expect(swapped({ ...bones, made: { ticks: 1200 } })).toBe(true);
            expect(swapped({ ...bones, prayer: { level: 99 } })).toBe(true);
        });

        test('a kind with a row keeps its row, one of Turael is never given back, and two swaps are the most', () => {
            const made = { ticks: 5000 };
            expect(ownVerdict('hellhounds', 70, { ticks: 5000, xp: 1160, prayer: 0 })).toBeUndefined();
            const hounds: Opts = { task: 'Hellhounds', kills: 70, combat: 126, key: true, fish: 17, bankFish: 40 };
            expect(chosen(chaeldar, view({ ...hounds, slayerXp: 1160, made }))).not.toBe('reroll');
            const lair: Opts = { task: 'Kalphite', kills: 70, combat: 126, pack: ['Rope', 'Shantay pass'], fish: 17 };
            expect(chosen(chaeldar, view({ ...lair, slayerXp: 400, made }))).not.toBe('reroll');
            const twice = { ...slowly, counts: { 'skipped:bloodveld': 2 } };
            expect([leaves(twice), swapped(twice)]).toEqual([false, false]);
        });
    });

    test('nothing else asks for a restock, the salt or the walk first: a skipped task is a task with no spot', () => {
        expect(chosen(chaeldar, slugs({ fish: 4, coins: 0, bankFish: 40 }))).toBe('reroll');
        expect(chosen(chaeldar, slugs({ coins: 0 }))).toBe('reroll');
    });

    test('a reroll that did not end done is not asked again for the kind: the fight goes on', () => {
        const v = slugs({ counts: { 'reroll-missed:rockslugs': 1 }, pack: [[BAG_OF_SALT.item, 30]] });
        expect(chosen(chaeldar, v)).not.toBe('reroll');
        expect(paramsOf(chaeldar, slugs()).note).toBeDefined();
        const reroll = phaseOf(chaeldar, 'reroll');
        const counted = (status: string) => reroll.counts!(ended(status), slugs());
        expect(counted('done')).toEqual(['skipped:rockslugs']);
        expect(counted('failed')).toEqual([
            'skipped:rockslugs',
            'reroll-missed:rockslugs',
            'reroll-missed:rockslugs@0',
        ]);
        // A stop or an interrupt is not a miss: the skip may be tried again.
        expect(counted('stopped')).toEqual(['skipped:rockslugs']);
        expect(counted('error')).toEqual(['skipped:rockslugs']);
    });

    test('the skip is bounded: after two skip rerolls of the kind that handed it back, the fight goes on', () => {
        expect(chosen(chaeldar, slugs({ counts: { 'skipped:rockslugs': 1 } }))).toBe('reroll');
        expect(
            chosen(chaeldar, slugs({ counts: { 'skipped:rockslugs': 2 }, pack: [[BAG_OF_SALT.item, 30]] })),
        ).not.toBe('reroll');
    });

    describe('the bound is of a kind handed back, not of a kind drawn again', () => {
        const SALT: [string, number][] = [[BAG_OF_SALT.item, 80]];
        // At the door of their dungeon: from farther a walk comes first.
        const SLUGS: Opts = {
            task: 'Rockslugs',
            kills: 75,
            combat: 126,
            slayer: 80,
            fish: 24,
            bankFish: 40,
            pack: SALT,
            at: [2797, 3615],
        };
        const BATS: Opts = { ...SLUGS, task: 'Bats', kills: 30 };
        const HANDED_BACK = { 'skipped:rockslugs': 2 };

        /** A plan run's memory as the runner keeps it: a run is added before its phase is asked what it counts. */
        const planRun = (from: Record<string, number> = {}) => {
            const counts = { ...from };
            const ran: Record<string, number> = {};
            const now = (o: Opts) => view({ ...o, counts: { ...counts }, ran: { ...ran } });
            const run = (name: string, o: Opts, r = ended('done')) => {
                ran[name] = (ran[name] ?? 0) + 1;
                for (const k of phaseOf(chaeldar, name).counts!(r, now(o))) counts[k] = (counts[k] ?? 0) + 1;
            };
            return {
                next: (o: Opts) => chosen(chaeldar, now(o)),
                rerollDue: (o: Opts) => phaseOf(chaeldar, 'reroll').when!(now(o)),
                reroll: (o: Opts) => run('reroll', o),
                /** The task is fought to its end, in two runs, and the master gives the next one. */
                done: (o: Opts) => {
                    run('fight', o);
                    run('fight', o);
                    run('slayer-assign', { ...o, task: null });
                },
                run,
            };
        };

        test('rockslugs drawn four times in one run are rerolled each time', () => {
            const plan = planRun();
            for (const draw of [1, 2, 3, 4]) {
                expect(plan.next(SLUGS), `draw ${draw}`).toBe('reroll');
                plan.reroll(SLUGS);
                plan.done(BATS);
            }
        });

        test('rockslugs handed back again and again are fought after two rerolls, and so is the next draw of them', () => {
            const plan = planRun();
            for (const again of [1, 2]) {
                expect(plan.next(SLUGS), `reroll ${again}`).toBe('reroll');
                plan.reroll(SLUGS);
            }
            expect(plan.next(SLUGS)).toBe('fight');
            // Rockslugs done are no task of another kind.
            plan.done(SLUGS);
            expect(plan.next(SLUGS)).toBe('fight');
            plan.done(SLUGS);
            plan.done(BATS);
            expect(plan.next(SLUGS)).toBe('reroll');
        });

        test('two rerolls are taken back whole, and the next hand-back is bounded at two again', () => {
            const plan = planRun(HANDED_BACK);
            plan.done(BATS);
            plan.reroll(SLUGS);
            expect(plan.next(SLUGS)).toBe('reroll');
            plan.reroll(SLUGS);
            expect(plan.next(SLUGS)).toBe('fight');
        });

        test('another kind fought but not done takes nothing back', () => {
            const plan = planRun(HANDED_BACK);
            plan.run('fight', BATS);
            expect(plan.next(SLUGS)).toBe('fight');
            // The master was asked and gave none.
            plan.run('slayer-assign', { ...BATS, task: null }, ended('failed'));
            expect(plan.next(SLUGS)).toBe('fight');
            // Given back for a rockslug task before it was done: the next task from the master ends the rockslugs.
            plan.reroll(BATS);
            plan.done(SLUGS);
            expect(plan.next(SLUGS)).toBe('fight');
        });

        test.each([
            ['losing-fight', 2],
            ['nothing-reached', 1],
        ])(
            'however many rockslugs were skipped, they are given up after the same number of fights ended %s: %i',
            (code, limit) => {
                const plan = planRun();
                for (let draw = 0; draw < 4; draw++) {
                    plan.reroll(SLUGS);
                    plan.done(BATS);
                }
                // A failed reroll ends the skips of the kind: from here on it is fought.
                plan.run('reroll', SLUGS, ended('failed'));
                for (let fight = 0; fight < limit; fight++) {
                    expect(plan.rerollDue(SLUGS), `after ${fight}`).toBe(false);
                    plan.run('fight', SLUGS, result(code));
                }
                expect(plan.rerollDue(SLUGS)).toBe(true);
            },
        );

        const COMPLETE = "You've completed your task, return to a Slayer Master.";
        const slugsGiven = 'Your new task is to kill 67 Rockslugs.';

        test('through the plan runner: a slow kind drawn four times', async () => {
            const said: Record<number, string> = { 1: slugsGiven };
            for (const draw of [0, 1, 2, 3])
                Object.assign(said, {
                    [draw * 40 + 5]: 'Your new task is to kill 30 Bats.',
                    [draw * 40 + 20]: COMPLETE,
                    [draw * 40 + 40]: slugsGiven,
                });
            const once = ['reroll', 'fight-sparse', 'slayer-assign'];
            expect((await phasesPlayed(said, 160)).slice(0, 12)).toEqual([...once, ...once, ...once, ...once]);
        });

        test('through the plan runner: a slow kind handed back', async () => {
            const said = { 1: slugsGiven, 40: COMPLETE, 60: slugsGiven, 90: COMPLETE };
            const fought = ['fight-sparse', 'slayer-assign'];
            expect(await phasesPlayed(said, 110)).toEqual(['reroll', 'reroll', ...fought, ...fought]);
        });
    });

    test('a task with no spot is rerolled with no note, and a fast kind is fought whatever its length', () => {
        expect(paramsOf(chaeldar, view({ task: 'Bronze Dragons', kills: 15, combat: 120 })).note).toBeUndefined();
        const cockatrice = view({
            task: 'Cockatrice',
            kills: 85,
            combat: 126,
            pack: ['Mirror shield'],
            at: [2796, 10002],
        });
        expect(chosen(chaeldar, cockatrice)).not.toBe('reroll');
    });

    test('the skip waits for fish to walk on, like any reroll', () => {
        expect(chosen(chaeldar, slugs({ fish: 2, bankFish: 0 }))).not.toBe('reroll');
    });
});

describe('the reroll trip and the loot of the lesser demons', () => {
    test('Water rune is among the teleport runes: the Falador Teleport shortens the walk from the shed to Turael', () => {
        expect(TELEPORT_RUNES.map(r => r.item)).toContain('Water rune');
        const restock = phaseOf(chaeldar, 'restock').params as (v: PlanView) => { withdraw: { item: string }[] };
        const withdraw = restock(view({ ...GOBLINS, fish: 1, bankFish: 40, bankRunes: true })).withdraw;
        expect(withdraw.map(w => w.item)).toContain('Water rune');
    });

    test('lesser demons are fought with no pickups; their kind keeps the other loot lists', () => {
        const v = view({ task: 'Lesser Demons', at: [2837, 9565], coins: 30, combat: 126, prayer: { points: 40 } });
        expect(chosen(chaeldar, v)).toBe('fight-sparse');
        expect(paramsOf(chaeldar, v)).toMatchObject({ loot: [] });
        expect(paramsOf(chaeldar, view({ task: 'Greater Demons', combat: 126, at: [2637, 9490] }))).toMatchObject({
            lootNear: ['Ashes', ...SLAYER_LOOT['greater demons']!, ...RUNECRAFT_LOOT],
        });
    });
});

/** The labels of Chaeldar's requirements the state does not meet. */
const unmet = (v: PlanView) =>
    Object.entries(chaeldar.requires ?? {})
        .filter(([, holds]) => !holds(v))
        .map(([k]) => k);

describe('a fish shortage ends the plan at the bank, not in the field', () => {
    const short = "10 fish (or the spot's minimum) in the pack and the bank";
    /** Zanaris bank stand: where a restock with no task goes. */
    const atBank = { at: [2384, 4458] as [number, number], task: null };
    const hellhounds = { task: 'Hellhounds', key: true, worn: ['Dragon longsword'] };

    test('after a restock the bank and pack must hold enough for a trip', () => {
        const restocked = { last: { phase: 'restock', status: 'done' as const } };
        expect(unmet(view({ ...atBank, ...restocked, fish: 9, bankFish: 0 }))).toEqual([short]);
        expect(unmet(view({ ...atBank, ...restocked, fish: 10, bankFish: 0 }))).toEqual([]);
        expect(unmet(view({ ...atBank, ...restocked, fish: 0, bankFish: 10 }))).toEqual([]);
        // A bank never seen open is not known to be short.
        expect(unmet(view({ ...atBank, ...restocked, fish: 0 }))).toEqual([]);
    });

    test('out of fish in the field with the bank empty, the plan goes on to flee and walk to the bank', () => {
        const dry = { ...hellhounds, at: [2856, 9849] as [number, number], bankFish: 0, fish: 0 };
        const attacked = view({ ...dry, fighting: 'Hellhound' });
        expect(unmet(attacked)).toEqual([]);
        expect(chosen(chaeldar, attacked)).toBe('flee');
        const out = view(dry);
        expect(unmet(out)).toEqual([]);
        expect(chosen(chaeldar, out)).toBe('restock');
    });

    test('a combat flag left up by a fight long over is no reason to flee again', () => {
        const v = view({ ...hellhounds, at: [2856, 9849], fish: 0, bankFish: 0, fighting: 'Hellhound' });
        const stale = {
            ...v,
            attackedBy: () => 0,
            npcs: () => 0,
            state: { ...v.state, tick: 200, player: { combat: { inCombat: true, lastDamageTick: 100 } } },
        } as unknown as PlanView;
        expect(chosen(chaeldar, stale)).not.toBe('flee');
    });
});

/** `v` poisoned at tick 27665 (the message still held), with the combat flag up and the last hit at `hitAt`. */
const poisonedView = (v: PlanView, tick: number, hitAt: number): PlanView => {
    const message = { type: 0, text: 'You have been poisoned!', tick: 27665 };
    const player = { combat: { inCombat: true, lastDamageTick: hitAt } };
    return { ...v, state: { ...v.state, tick, player, gameMessages: [message] } } as unknown as PlanView;
};

describe('poisoned in the Kalphite lair, the task done (conductor4, 2026-12-21)', () => {
    const LAIR = { task: null, at: [3495, 9526] as [number, number], level: 2, fish: 10, coins: 100 };
    // The live ticks: poisoned over 1200 ticks earlier, 2 damage every 30, the flag up between the hits.
    const TIMES = [
        ['a hit just taken', 28990, 28986],
        ['the last hit just over 10 ticks old', 28997, 28986],
    ] as const;

    test.each(TIMES)('%s: the plan leaves the lair, and does not settle or flee', (_, tick, hitAt) => {
        const v = poisonedView(view(LAIR), tick, hitAt);
        expect(chosen(chaeldar, v)).toBe('leave-ladder');
        expect(unmet(v)).toEqual([]);
    });

    test.each(TIMES)('%s: on the surface it goes on to the next task, then the bank', (_, tick, hitAt) => {
        const surface = { ...LAIR, at: [3227, 3108] as [number, number], level: 0 };
        const next = chosen(chaeldar, poisonedView(view(surface), tick, hitAt));
        expect(next).toBe(chosen(chaeldar, view(surface))!);
        expect(['settle', 'flee', 'finish']).not.toContain(next!);
    });

    test.each(TIMES)('%s: with no fish it goes to the bank, with no flee', (_, tick, hitAt) => {
        const dry = { task: 'Kalphite', at: [3227, 3108] as [number, number], fish: 0, bankFish: 40, coins: 100 };
        expect(chosen(chaeldar, poisonedView(view(dry), tick, hitAt))).toBe('restock');
    });
});

describe('short of fish and of Prayer points', () => {
    const low = {
        task: 'hellhounds',
        combat: 100,
        key: true,
        at: [2946, 3368] as [number, number],
        prayer: { points: 0, level: 80 },
    };

    test('the restock comes first; the altar only once the fish suffice', () => {
        expect(chosen(chaeldar, view({ ...low, fish: 0, bankFish: 40 }))).toBe('restock');
        expect(chosen(chaeldar, view({ ...low, fish: 20, bankFish: 40 }))).toBe('altar');
    });

    test('with the bank short too, the walk is to the bank, where the plan ends, and no altar in between', () => {
        const dry = { ...low, fish: 0, bankFish: 0 };
        expect(chosen(chaeldar, view({ ...dry, at: [2857, 9845] }))).toBe('restock');
        const restocked = view({ ...dry, at: [2384, 4458], last: { phase: 'restock', status: 'done' } });
        expect(unmet(restocked)).not.toEqual([]);
        expect(chosen(chaeldar, restocked)).not.toBe('altar');
    });
});

/** `v` with the poisoning message held. */
const stung = (v: PlanView): PlanView =>
    ({
        ...v,
        state: { ...v.state, gameMessages: [{ type: 0, text: 'You have been poisoned!', tick: 1 }] },
    }) as unknown as PlanView;

/** A brew kit's withdrawals for `count` potions. */
const kitOf =
    (count: number) =>
    (...items: string[]) =>
        items.map(item => ({ item, count, upTo: true }));
const one = kitOf(1);
const two = kitOf(2);

describe('the way out of a spot that poisons is in hand', () => {
    const at = {
        task: 'Cave crawlers',
        combat: 126,
        slayer: 99,
        prayer: { points: 80, level: 89 },
        at: [2792, 9997] as [number, number],
        bankFish: 60,
    };
    const CAST: [string, number][] = [
        ['Law rune', 1],
        ['Air rune', 5],
    ];
    /** The least fish the fight goes on with. */
    const floor = (o: Opts) =>
        [...Array(25).keys()].find(n => chosen(chaeldar, view({ ...at, ...o, fish: n }))?.startsWith('fight'));

    test('with no cast left and no cure it is food for the poison on the walk; a cast or a cure is enough', () => {
        const walks = floor({ pack: [] })!;
        const casts = floor({ pack: CAST })!;
        expect(walks - casts).toBeGreaterThanOrEqual(4);
        expect(floor({ pack: ['Antipoison(3)'] })).toBeLessThan(walks);
        // Varrock's cast alone does not lead toward the bank, so a bot that is hurt walks out of there.
        const far: [string, number][] = [
            ['Law rune', 1],
            ['Air rune', 3],
            ['Fire rune', 1],
        ];
        const hurt = { hp: [70, 99] as [number, number] };
        expect(floor({ ...hurt, pack: far })).toBe(floor({ ...hurt, pack: [] })!);
        expect(floor({ ...hurt, pack: CAST })).toBeLessThan(walks);
        // UberBot3 ended its task with four Trout and 52 HP.
        expect(chosen(chaeldar, view({ ...at, pack: [], fish: 4, hp: [52, 99] }))?.startsWith('fight')).toBe(false);
    });

    test('nor is it asked for on top of what the way to the spot takes, with no more to be had', () => {
        const north = SLAYER_SPOTS.find(s => s.key === 'hellhounds')!.area;
        const crowd = { [`Hellhound@${north.x}`]: 0 };
        const o: Opts = { ...at, task: 'Hellhounds', key: true, crowd, at: [2946, 3368], bankFish: 0, pack: [] };
        const hurt = { levels: { Hitpoints: 50 }, hp: [30, 50] as [number, number] };
        for (const trout of [10, 11])
            expect(chosen(chaeldar, view({ ...o, ...hurt, fish: trout })), `${trout}`).toBeDefined();
    });

    test.each([10, 11])('with %i Trout and no more in the bank it goes on, on what it has', trout => {
        const last = { ...at, pack: [], fish: 0, bankFish: 0 };
        for (const place of [at.at, [2727, 3493] as [number, number]])
            expect([trout, place, chosen(chaeldar, view({ ...last, at: place, pack: [['Trout', trout]] }))]).toEqual([
                trout,
                place,
                place === at.at ? expect.stringMatching(/^fight/) : 'via',
            ]);
        // down to the spot's own floor
        const left = [...Array(12).keys()].find(n =>
            chosen(chaeldar, view({ ...last, pack: n ? [['Trout', n]] : [] }))?.startsWith('fight'),
        );
        expect(left).toBe(floor({ pack: CAST, hp: [70, 99] })!);
    });
});

describe('a cure for the poisonous kinds (cave crawlers, Kalphite)', () => {
    const CRAWLERS = { task: 'Cave Crawlers', combat: 126, fish: 10, at: [2788, 9996] as [number, number] };
    const BANKED = { bankItems: { 'Antipoison(4)': 2 }, bankFish: 40 };

    test('a poisoned bot holding one drinks it first; one not poisoned keeps it', () => {
        const held = { ...CRAWLERS, pack: ['Antipoison(3)'] };
        expect(chosen(chaeldar, stung(view(held)))).toBe('antidote');
        expect(paramsOf(chaeldar, stung(view(held)))).toEqual({ potions: ['Antipoison'] });
        expect(chosen(chaeldar, view(held))).not.toBe('antidote');
        expect(chosen(chaeldar, stung(view(CRAWLERS)))).not.toBe('antidote');
        expect(KEEP).toContain('Antipoison(3)');
    });

    test('a poison that shows after the walk was chosen ends the walk, and the nearest bank is next', () => {
        // The first hit came 2 ticks into the walk to Zanaris's bank, which went on to 17 Hitpoints (c5slay, 2026-12-25).
        const over = { ...CRAWLERS, task: null, fish: 0, bankFish: 40, worn: ['Dramen staff'] };
        const before = view({ ...over, hp: [52, 99] });
        const walk = pickPhase(chaeldar, before)!;
        expect(walk.name).toBe('restock');
        expect(walk.until!(before)).toBe(false);
        const after = stung(view({ ...over, hp: [44, 99] }));
        expect(walk.until!(after)).toBe(true);
        expect(chosen(chaeldar, after)).toBe('poison-bank');
        // With that bank failing each time the walk is not ended again: nothing else could go on.
        const tried = { ...after, runs: (name: string) => (name === 'poison-bank' ? 3 : after.runs(name)) };
        expect(walk.until!(tried)).toBe(false);
        expect(chosen(chaeldar, tried)).toBe('restock');
    });

    test('with no cure the nearest bank comes before the walk to the master, unless the food covers the poison', () => {
        // UberBot3, 2026-12-25: the task over in the crawlers' cave, 52 of 99 Hitpoints.
        const over = {
            ...CRAWLERS,
            task: null,
            hp: [52, 99] as [number, number],
            bankFish: 40,
            worn: ['Dramen staff'],
        };
        for (const left of [4, 2, 0]) {
            const v = stung(view({ ...over, fish: left }));
            expect([left, chosen(chaeldar, v)]).toEqual([left, 'poison-bank']);
            expect(paramsOf(chaeldar, v).area).not.toEqual(bankArea('zanaris-bank'));
        }
        // Fed at the bank it fills the pack again before it sets out.
        const last = { phase: 'eat-at-bank', status: 'done' as const };
        const fed = { ...over, at: [2727, 3493] as [number, number], hp: [91, 99] as [number, number], last };
        expect(chosen(chaeldar, stung(view({ ...fed, fish: 8 })))).toBe('poison-bank');
        expect(paramsOf(chaeldar, stung(view({ ...fed, fish: 8 }))).area).toMatchObject({ x: 2727, z: 3493 });
        expect(chosen(chaeldar, stung(view({ ...fed, fish: 10 })))).not.toBe('poison-bank');
        expect(chosen(chaeldar, view({ ...over, fish: 4 }))).toBe('slayer-assign');
        expect(chosen(chaeldar, stung(view({ ...over, fish: 9, hp: [99, 99] })))).toBe('slayer-assign');
    });

    test('after a lost fight a poisoned bot does not rest: it goes to the nearest bank', () => {
        // Seers' bank. UberBot3, 2026-12-25: cast out to Camelot at 51 of 99 Hitpoints with three Kebabs, which the poison ate while it rested.
        const lost = view({
            ...CRAWLERS,
            at: [2757, 3478],
            hp: [51, 99],
            fish: 3,
            bankFish: 40,
            counts: { lost: 1 },
        });
        expect(chosen(chaeldar, lost)).toBe('rest-lost');
        expect(chosen(chaeldar, stung(lost))).toBe('poison-bank');
        expect(paramsOf(chaeldar, stung(lost)).area).toMatchObject({ x: 2727, z: 3493 });
    });

    test('after a failed drink the fight goes on', () => {
        const last = { phase: 'antidote', status: 'failed' as const };
        const failed = stung(view({ ...CRAWLERS, pack: ['Antipoison(3)'], last }));
        // The runner skips the failed `antidote` for this selection (onFail 'continue'),
        // and starts no phase whose `until` holds.
        const next = chaeldar.phases.find(
            p => p.name !== 'antidote' && (p.when?.(failed) ?? true) && !p.until?.(failed),
        );
        expect(next?.name).toBe('fight');
    });

    test('neither it nor a dose ends a fight in the tick a flick leaves the bot without its target', () => {
        const due = [
            { v: stung(view({ ...CRAWLERS, pack: ['Antipoison(3)'] })), by: 'Cave crawler', phase: 'fight' },
            {
                v: view({ ...HOUNDS_DOSE, boost: { Attack: 0, Strength: 0 } }),
                by: 'Hellhound',
                phase: 'fight-sparse',
            },
        ];
        for (const { v, by, phase } of due) {
            /** The monster on the bot (`attacking`) or gone, with the bot's own target gone in both. */
            const blank = (attacking: boolean) => {
                const npcs = world().npcBeside(by, { attacking }).build().nearbyNpcs;
                const combat = { inCombat: true, targetIndex: -1, lastDamageTick: 0 };
                const player = { ...v.state.player, combat };
                return { ...v, state: { ...v.state, tick: 500, player, nearbyNpcs: npcs } } as unknown as PlanView;
            };
            const { until } = phaseOf(chaeldar, phase);
            expect([by, until!(blank(true)), until!(blank(false))]).toEqual([by, false, true]);
        }
    });

    test('a restock takes one for a poisonous task only', () => {
        const cure = { item: 'Antipoison(4)', count: 1, upTo: true };
        const low = { ...CRAWLERS, fish: 2, at: [2722, 3493] as [number, number], ...BANKED };
        expect(chosen(chaeldar, view(low))).toBe('restock');
        expect(paramsOf(chaeldar, view(low)).withdraw).toContainEqual(expect.objectContaining(cure));
        const goblins = view({ ...GOBLINS, fish: 1, ...BANKED });
        expect(paramsOf(chaeldar, goblins).withdraw).not.toContainEqual(expect.objectContaining(cure));
    });

    test('with one in the bank and none in the pack the bot goes to fetch it, away from the spot only', () => {
        const away = { ...CRAWLERS, at: [2722, 3493] as [number, number], ...BANKED };
        // A top-up or a restock, whichever comes first: both withdraw it.
        const trip = (v: PlanView) => ['topup', 'restock'].includes(chosen(chaeldar, v)!);
        expect(trip(view({ ...away, fish: 24 }))).toBe(true);
        expect(trip(view({ ...away, fish: 24, bankItems: { 'Antipoison(4)': 0 } }))).toBe(false);
        expect(chosen(chaeldar, view({ ...away, at: CRAWLERS.at }))).toBe('fight');
    });

    test('cures a vial short of the task are fetched, the best first; a smaller gap is no reason for a trip', () => {
        // 80 kills are some 1,100 ticks: two vials of Antipoison(3), or a Superantipoison(2).
        const away = { ...CRAWLERS, kills: 80, fish: 24, at: [2722, 3493] as [number, number], bankFish: 40 };
        const bankItems = { 'Superantipoison(3)': 1, 'Antipoison(4)': 2 };
        const short = view({ ...away, bankItems, pack: ['Antipoison(2)'] });
        expect(['topup', 'restock']).toContain(chosen(chaeldar, short)!);
        const cures = (
            paramsOf(chaeldar, view({ ...away, fish: 2, bankItems, pack: ['Antipoison(2)'] })).withdraw as {
                item: string;
            }[]
        ).filter(w => ANTIDOTE_ITEMS.includes(w.item));
        expect(cures[1]).toMatchObject({ item: 'Superantipoison(3)', count: 1, fillTo: { count: 2 } });
        for (const pack of [['Antipoison(3)', 'Antipoison(1)'], ['Superantipoison(1)']])
            expect(chosen(chaeldar, view({ ...away, bankItems, pack }))).toBe('via');
        // Fewer kills left want fewer: one dose does for the last 20.
        const few = { ...away, kills: 20, bankItems, pack: ['Antipoison(1)'] };
        expect(chosen(chaeldar, view(few))).toBe('via');
        // A restock takes as many vials as the task is short of.
        const plain = { bankItems: { 'Antipoison(3)': 5 }, pack: ['Antipoison(3)'] };
        expect(paramsOf(chaeldar, view({ ...away, fish: 2, ...plain })).withdraw).toContainEqual({
            item: 'Antipoison(3)',
            count: 1,
            upTo: true,
            fillTo: { items: ANTIDOTE_ITEMS, count: 2 },
        });
    });

    describe('a pack full of kit, loot and food', () => {
        // c6fresh1's pack at its two crawler assignments: 0 and 2 slots free.
        const kit = ['Dragon dagger', 'Mirror shield', 'Leaf-bladed spear', 'Dusty key', 'Bronze axe'];
        const runes = RUNES.map(([item]) => [item, 100] as [string, number]);
        const packOf = (loot: number, tuna: number) => [
            ...kit,
            ...runes,
            ...Array.from({ length: loot }, () => 'Herb'),
            ...Array.from({ length: tuna }, () => 'Tuna'),
        ];
        const bound = {
            task: 'Cave Crawlers',
            combat: 126,
            fish: 0,
            at: [2722, 3493] as [number, number],
            bankFish: 60,
            worn: ['Rune full helm', 'Dramen staff', 'Rune kiteshield'],
            prayer: { points: 80, level: 90 },
            levels: { Hitpoints: 99 },
            coins: 5000,
            key: true,
        };
        const at = (kills: number, free: number, tuna: number, more: Opts = {}) => {
            const pack = packOf(28 - free - kit.length - runes.length - tuna, tuna);
            return view({ ...bound, kills, pack, bankItems: { 'Antipoison(3)': 3 }, ...more });
        };

        test.each([
            [68, 0, 10],
            [84, 2, 12],
            [84, 1, 12],
        ])('%i kills, %i free, %i food: the banked cures are fetched first', (kills, free, tuna) => {
            const v = at(kills, free, tuna);
            expect(v.free).toBe(free);
            // one visit under either name: the spear left there makes room for more fish too
            expect(['restock', 'topup']).toContain(chosen(chaeldar, v)!);
            const params = paramsOf(chaeldar, v);
            expect(params.withdraw).toContainEqual(expect.objectContaining({ item: 'Antipoison(3)' }));
            expect(params.depositAllExcept).not.toContain('Herb');
            // the vials come before the food, which takes what they leave
            const withdraw = params.withdraw as { item?: string }[];
            expect(withdraw.findIndex(w => w.item === 'Antipoison(3)')).toBeLessThan(withdraw.findIndex(isFood));
        });

        test('once they are held the herbs go into the bank the bot stands at, and it goes on', () => {
            const held = [...packOf(3, 12), 'Antipoison(3)', 'Antipoison(3)'];
            const o = { ...bound, kills: 68, pack: held, bankItems: { 'Antipoison(3)': 1, Coins: 100 } };
            expect(chosen(chaeldar, view(o))).toBe('topup');
            expect(paramsOf(chaeldar, view(o)).depositAllExcept).not.toContain('Herb');
            expect(chosen(chaeldar, view({ ...o, counts: { 'passed-bank:0': 1 } }))).toBe('via');
        });

        test('a pack of kit and just the food to set out with has no room for them', () => {
            const pack = [
                ...kit,
                ...runes,
                ...Array.from({ length: 28 - kit.length - runes.length - 4 }, () => 'Mirror shield'),
                ...packOf(0, 4).slice(-4),
            ];
            const v = view({ ...bound, kills: 68, pack, bankItems: { 'Antipoison(3)': 3 } });
            expect(v.free).toBe(0);
            expect(chosen(chaeldar, v)).not.toBe('restock');
        });

        test.each(['Hellhounds', 'Fire Giants'])('%s: four fish and a pack of loot are topped up', task => {
            for (const free of [0, 1])
                expect(chosen(chaeldar, at(70, free, 4, { task, at: [3212, 3175] }))).toBe('topup');
        });
    });

    test('with none left the banked horn dust is brewed on the way: Superantipoison with Irit, else Antipoison', () => {
        const away = { ...CRAWLERS, kills: 60, fish: 24, at: [2722, 3493] as [number, number], bankFish: 40 };
        const dust = { 'Unicorn horn dust': 2, 'Vial of water': 5, Marrentill: 86 };
        const inputs = (o: Opts) => {
            const v = view({ ...away, ...o });
            expect(chosen(chaeldar, v)).toBe('potion-kit');
            return paramsOf(chaeldar, v).withdraw;
        };
        expect(inputs({ bankItems: dust })).toEqual(two('Marrentill', 'Vial of water', 'Unicorn horn dust'));
        // One Superantipoison lasts the task.
        expect(inputs({ bankItems: { ...dust, 'Irit leaf': 3 } })).toEqual(
            one('Irit leaf', 'Vial of water', 'Unicorn horn dust'),
        );
        expect(inputs({ bankItems: { ...dust, 'Irit leaf': 3 }, levels: { Herblore: 47 } })).toEqual(
            two('Marrentill', 'Vial of water', 'Unicorn horn dust'),
        );
        const kitted = view({
            ...away,
            bankItems: { ...dust, 'Unicorn horn dust': 0 },
            pack: ['Marrentill', 'Vial of water', 'Unicorn horn dust'],
            last: { phase: 'potion-kit', status: 'done' },
        });
        expect(chosen(chaeldar, kitted)).toBe('potion-brew');
        // Not with a cure in the pack or the bank, for a task that does not poison, or after a failed brew.
        for (const o of [
            { bankItems: dust, pack: ['Antipoison(3)'] },
            { bankItems: { ...dust, 'Antipoison(3)': 3 } },
            { bankItems: dust, ...GOBLINS, fish: 2 },
            { bankItems: dust, counts: { brewFailed: 1 } },
        ])
            expect(chosen(chaeldar, view({ ...away, ...o }))).not.toBe('potion-kit');
    });

    test('a restock banks the vials the task does not need, whose slots go to the fish', () => {
        const low = { ...CRAWLERS, fish: 2, at: [2722, 3493] as [number, number], bankFish: 90 };
        const params = (n: number) =>
            paramsOf(chaeldar, view({ ...low, pack: Array.from({ length: n }, () => 'Superantipoison(3)') }));
        expect(params(3).deposit).toEqual([{ item: 'Superantipoison(3)', count: 2 }]);
        expect(params(1).deposit).toBeUndefined();
        expect(params(3).withdraw).toEqual(params(1).withdraw);
    });

    test('poisoned with no food and no task, the restock is the nearest bank (Seers beside it), not Zanaris', () => {
        const beside = view({ task: null, fish: 0, at: [2731, 3489], combat: 126, bankFish: 40 });
        expect(chosen(chaeldar, stung(beside))).toBe('poison-bank');
        expect(paramsOf(chaeldar, stung(beside)).area).toMatchObject({ x: 2727, z: 3493 });
        // Not poisoned, the master's bank as before.
        expect(paramsOf(chaeldar, beside).area).not.toMatchObject({ x: 2727, z: 3493 });
    });
});

/** A Chaeldar account with the Lumbridge, Falador and Camelot runes in the pack. */
const RUNES: (string | [string, number])[] = [
    ['Law rune', 8],
    ['Air rune', 40],
    ['Earth rune', 8],
    ['Water rune', 8],
];

describe('a task over among monsters that respawn: the bot leaves, it does not fight on', () => {
    const DOGS = {
        task: null,
        combat: 124,
        fish: 12,
        at: [2667, 9495] as [number, number],
        fighting: 'Wild dog',
        last: { phase: 'fight-sparse', status: 'done' as const },
    };

    test('inside the Brimhaven Dungeon it climbs the exit under attack, with no finishing fight or settle', () => {
        expect(chosen(chaeldar, view(DOGS))).toBe('leave-ladder');
        expect(paramsOf(chaeldar, view(DOGS))).toMatchObject({ name: '^Exit$', escape: true });
        const quiet = view({ ...DOGS, fighting: undefined, last: undefined });
        expect(chosen(chaeldar, quiet)).toBe('leave-ladder');
    });

    test('with the runes it casts toward the next place instead, hit or not, out of a dungeon or off an island', () => {
        for (const o of [DOGS, { ...DOGS, fighting: undefined }]) {
            const v = view({ ...o, pack: RUNES });
            expect(chosen(chaeldar, v)).toBe('leave-cast');
            expect(paramsOf(chaeldar, v)).toEqual({ spell: 'lumbridge' });
        }
        const island = view({ task: null, combat: 124, at: [2772, 3228], pack: RUNES });
        expect(chosen(chaeldar, island)).toBe('leave-cast');
    });

    test('the block begun with 20 Law runes goes on when they reach 0: it walks, and neither stops nor tries a cast', () => {
        const others = RUNES.filter(([item]) => item !== 'Law rune');
        const banked = { bankRunes: true, bankItems: { 'Law rune': 0 }, bankFish: 40, bankCoins: 100_000 };
        const laws = (n: number, o: Opts) =>
            view({ ...banked, ...o, pack: ['Coins', ...others, ...(n ? [['Law rune', n] as [string, number]] : [])] });
        const HELD = { task: 'Hellhounds', combat: 126, fish: 24, worn: ['Dramen staff'] };
        const places: Opts[] = [
            DOGS,
            { ...DOGS, fighting: undefined },
            { ...DOGS, fighting: 'Fire giant', fish: 1 },
            { task: null, combat: 124, at: [2772, 3228] },
            { task: null, combat: 124, at: [2861, 9775], fighting: 'Black Demon', last: DOGS.last },
            { ...HELD, at: [3000, 3208] },
            { ...HELD, at: [3094, 3492] },
            { ...HELD, at: [2859, 9845] },
            { ...HELD, task: null, at: [3000, 3208] },
        ];
        const casts = new Set(chaeldar.phases.filter(p => p.task.name === 'teleport').map(p => p.name));
        for (const o of places) {
            const v = laws(0, o);
            const name = chosen(chaeldar, v);
            expect([o.at, name]).toEqual([o.at, expect.any(String)]);
            expect([o.at, casts.has(name!)]).toEqual([o.at, false]);
            expect(Object.values(chaeldar.requires ?? {}).every(holds => holds(v))).toBe(true);
            expect(Object.values(chaeldar.deadEnds ?? {}).some(holds => holds(v))).toBe(false);
        }
        expect(chosen(chaeldar, laws(20, DOGS))).toBe('leave-cast');
        expect(chosen(chaeldar, laws(0, DOGS))).toBe('leave-ladder');
    });

    test('on a surface spot the cast is taken only under attack (the walk casts for itself)', () => {
        const hill = {
            task: null,
            combat: 124,
            at: [2861, 9775] as [number, number],
            fighting: 'Black Demon',
            last: { phase: 'fight-sparse', status: 'done' as const },
            pack: RUNES,
        };
        expect(chosen(chaeldar, view(hill))).toBe('leave-cast');
        expect(chosen(chaeldar, view({ ...hill, fighting: undefined }))).not.toBe('leave-cast');
    });

    // c6fresh2, 2026-12-23: a Wild dog's hit landed on the tick of the jump, 2 tiles off the spell's own, and the plan ended.
    test('landed by the cast with its last hit still fresh, it waits that out and goes on to the master', () => {
        const last = { phase: 'leave-cast', status: 'done' as const };
        const landed = view({ ...DOGS, at: [3219, 3219], pack: RUNES, last });
        const tallied: string[] = [];
        expect(chosen(chaeldar, { ...landed, tally: name => tallied.push(name) })).toBe('settle');
        expect(tallied).toContain('leave-cast skipped');
        const at = (ticks: number) =>
            ({ ...landed, state: { ...landed.state, tick: landed.state.tick + ticks } }) as PlanView;
        const { until } = phaseOf(chaeldar, 'settle');
        expect([until!(at(RECENT_HIT_TICKS)), until!(at(RECENT_HIT_TICKS + 1))]).toEqual([false, true]);
        expect(chosen(chaeldar, at(RECENT_HIT_TICKS + 1))).toBe('slayer-assign');
    });

    test('a failed cast is not tried again: the way out is walked', () => {
        const v = view({ ...DOGS, pack: RUNES, last: { phase: 'leave-cast', status: 'failed' } });
        expect(chosen(chaeldar, v)).toBe('leave-ladder');
    });

    const DEMON = {
        task: null,
        combat: 124,
        fish: 12,
        at: [2861, 9775] as [number, number],
        fighting: 'Black Demon',
        last: { phase: 'fight-sparse', status: 'done' as const },
    };

    test('with no teleport one leftover on a surface spot is finished, one kill and bounded, then the bot walks off', () => {
        expect(chosen(chaeldar, view(DEMON))).toBe('finish');
        expect(paramsOf(chaeldar, view(DEMON))).toMatchObject({
            onlyAttackers: true,
            kills: 1,
            maxTicks: FINISH_MAX_TICKS,
            handOver: true,
        });
        // Away from the spot the name picked, the fight is where the bot stands.
        const elsewhere = view({ ...DEMON, at: [2900, 9700] });
        expect(paramsOf(chaeldar, elsewhere).area).toMatchObject({ x: 2900, z: 9700, radius: 10 });
        // The finishing fight is counted: still hit, it is not run again, and the bot walks.
        const counts = phaseOf(chaeldar, 'finish').counts!(ended('done'), view(DEMON));
        const again = view({ ...DEMON, counts: { [counts[0]!]: 1 }, last: { phase: 'finish', status: 'done' } });
        expect(chosen(chaeldar, again)).toBe('walk-out');
        expect(paramsOf(chaeldar, again)).toMatchObject({ flee: true });
    });

    test('every slayer fight hands its fight over when the task ends, to the phases that act under attack', () => {
        const inside = { task: 'Fire Giants', combat: 124, fish: 12, at: [2661, 9490] as [number, number] };
        for (const o of [inside, { ...GOBLINS, fish: 10 }])
            expect(paramsOf(chaeldar, view(o))).toMatchObject({ handOver: true });
    });
});

describe('an antidote drunk right after the task-finishing fight', () => {
    test('leaves the monsters on the bot still to be left: finished and then walked off', () => {
        const after = {
            task: null,
            combat: 124,
            fish: 12,
            at: [2861, 9775] as [number, number],
            fighting: 'Black Demon',
            last: { phase: 'antidote', status: 'done' as const },
        };
        expect(chosen(chaeldar, view(after))).toBe('finish');
    });
});

describe('leaving a finished spot: the cast', () => {
    const DOGS = {
        task: null,
        combat: 124,
        fish: 12,
        at: [2667, 9495] as [number, number],
        fighting: 'Wild dog',
        last: { phase: 'fight-sparse', status: 'done' as const },
    };
    const ARDOUGNE_RUNES: [string, number][] = [
        ['Law rune', 2],
        ['Water rune', 2],
    ];

    test('it goes before a flee when a teleport is held, and a worn staff stands in for its rune', () => {
        const short = { ...DOGS, fighting: 'Fire giant', fish: 1 };
        expect(chosen(chaeldar, view({ ...short, pack: RUNES }))).toBe('leave-cast');
        expect(chosen(chaeldar, view(short))).toBe('flee');
        const staffed = view({
            ...DOGS,
            worn: ['Staff of air'],
            pack: [
                ['Law rune', 1],
                ['Earth rune', 1],
            ],
        });
        expect(chosen(chaeldar, staffed)).toBe('leave-cast');
        expect(paramsOf(chaeldar, staffed)).toEqual({ spell: 'lumbridge' });
    });

    test('not between a paid entrance click and the landing', () => {
        const o = { task: null, combat: 124, at: [2772, 3228] as [number, number], pack: RUNES };
        const cast = phaseOf(chaeldar, 'leave-cast');
        expect(cast.when?.(view(o))).toBe(true);
        expect(cast.when?.(view({ ...o, last: { phase: 'enter-ladder', status: 'done' } }))).toBe(false);
    });

    test('a failed Ardougne cast (its scroll unread) is counted and not tried again; other failures count nothing', () => {
        const at = (o: Opts = {}): PlanView => {
            const v = view({ ...DOGS, at: [2500, 3200], fighting: 'Black Demon', pack: ARDOUGNE_RUNES, ...o });
            return { ...v, questDone: () => true } as unknown as PlanView;
        };
        expect(paramsOf(chaeldar, at())).toEqual({ spell: 'ardougne' });
        const cast = phaseOf(chaeldar, 'leave-cast');
        expect(cast.counts!(ended('failed'), at())).toEqual(['ardougneFailed']);
        expect(chosen(chaeldar, at({ counts: { ardougneFailed: 1 } }))).not.toBe('leave-cast');
        const lumbridge = view({ ...DOGS, pack: RUNES });
        expect(cast.counts!(ended('failed'), lumbridge)).toEqual([]);
        expect(cast.maxFails).toBeGreaterThan(10);
    });

    test('a finish fight refused now and then never ends the plan', () => {
        expect(phaseOf(chaeldar, 'finish').maxFails).toBeGreaterThanOrEqual(100);
    });

    test('a leftover is the monster that attacks the bot before one that only stands beside it', () => {
        const hills = view({
            task: null,
            combat: 124,
            fish: 12,
            at: [2861, 9775],
            fighting: 'Black Demon',
            last: { phase: 'fight-sparse', status: 'done' },
        });
        const spots = SLAYER_SPOTS.filter(sp => !sp.ladder);
        const beside = spots[0]!.target;
        const attacking = spots.at(-1)!.target;
        const v = {
            ...hills,
            npcs: (n: string) => (n === beside ? 1 : 0),
            attackedBy: (n: string) => (n === attacking ? 1 : 0),
        } as PlanView;
        expect(beside).not.toBe(attacking);
        expect(paramsOf(chaeldar, v).target).toBe(attacking);
    });
});

/** The named phases, after those the rules count the runs of, which are never chosen. */
const phasesNamed = (...names: string[]) => [
    ...names.map(n => phaseOf(chaeldar, n)),
    ...['slayer-assign', 'reroll', 'restock'].map(n => ({ ...phaseOf(chaeldar, n), when: () => false })),
];
const selected = (r: { events: Record<string, unknown>[] }) =>
    r.events.filter(e => e.type === 'select').map(e => e.phase);
/** The bot landed outside the dungeon, out of the fight. */
const out = (s: BotWorldState) =>
    world(s)
        .player({ at: { x: 2745, z: 3154 }, inCombat: false })
        .build();

const earlyHit = (i: number) => i < 12;

/** What the plan goes on to once the escape has left the attacker behind. */
const afterwards = planPhase(waitTask, { ticks: 1 }, { name: 'afterwards' });

/** A plan of some of Chaeldar's phases, run on scripted worlds: the task-complete message leaves the bot with no task. */
describe('leaving under attack, through the plan runner', () => {
    const COMPLETE = "You've completed your task, return to a Slayer Master.";
    /** At Lumbridge with fish and no task, hit by a rat (no plan monster) on the ticks `hit` says. */
    const hills = (ticks: number, hit: (tick: number) => boolean) =>
        world()
            .inv('Lobster', 8, { id: 379 })
            .message(COMPLETE)
            .series(ticks, (w, i) =>
                hit(i)
                    ? w
                          .player({ inCombat: true, lastDamageTick: i })
                          .npc('Dungeon rat', 3222, 3218, { index: 9, options: ['Attack'], attacking: true })
                    : w.player({ inCombat: false }),
            );

    test('a settle refused under attack is disengaged and chosen again, not failed', async () => {
        const plan = definePlan({
            name: 'test-plan',
            phases: [...phasesNamed('settle'), afterwards],
            until: v => v.runs('afterwards') >= 1,
        });
        const r = await simulatePlan(plan, { timeline: hills(200, earlyHit), react: walking() });
        expect(r.runs.map(x => x.phase).slice(0, 3)).toEqual(['settle', 'escape-attack', 'afterwards']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });

    test('a finish refused under attack is disengaged and chosen again, not failed', async () => {
        // `finish` follows a fight: a short wait stands for it, and hands on a fight in which the Black Demon only
        // stands beside the bot and something unknown hits it, so the finish fight cannot start.
        const fought = planPhase(
            waitTask,
            { ticks: 6, handOver: true },
            {
                name: 'fight-sparse',
                when: v => v.runs('fight-sparse') === 0,
            },
        );
        const plan = definePlan({
            name: 'test-plan',
            phases: [fought, ...phasesNamed('finish'), afterwards],
            until: v => v.runs('finish') + v.runs('afterwards') >= 1,
        });
        const timeline = hills(200, () => false).map((w, i) =>
            world(w)
                .player(i >= 3 && i < 20 ? { inCombat: true, lastDamageTick: i } : {})
                .npc('Black Demon', 3219, 3218, { index: 8, options: ['Attack'] })
                .skill('Attack', 70)
                .skill('Strength', 70)
                .skill('Defence', 70)
                .skill('Hitpoints', 70)
                .skill('Prayer', 43)
                .build(),
        );
        const r = await simulatePlan(plan, { timeline, react: walking() });
        expect(r.runs.map(x => x.phase).slice(0, 3)).toEqual(['fight-sparse', 'finish', 'escape-attack']);
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });

    test('a walk out that arrives still attacked is walked again, not the end of the plan', async () => {
        const plan = definePlan({
            name: 'test-plan',
            phases: [{ ...phaseOf(chaeldar, 'walk-out'), when: () => true }],
            until: v => v.runs('walk-out') >= 2,
        });
        const r = await simulatePlan(plan, { timeline: hills(300, i => i < 90), react: walking() });
        expect(selected(r).slice(0, 2)).toEqual(['walk-out', 'walk-out']);
        expect(r.runs[0]!.result.status).toBe('failed');
        expect(r.result.status).toBe('done');
    });

    test('a climb that does not take under attack is tried again', async () => {
        const exit = { x: 2713, z: 9564 };
        const inside = world()
            .player({ at: { x: exit.x, z: exit.z - 1 } })
            .inv('Lobster', 8, { id: 379 })
            .loc('Exit', exit.x, exit.z, { options: ['Leave'] })
            .message(COMPLETE)
            .series(400, (w, i) =>
                w
                    .player({ inCombat: true, lastDamageTick: i })
                    .npc('Wild dog', exit.x + 1, exit.z, { index: 9, options: ['Attack'], attacking: true }),
            );
        let climbs = 0;
        const react = walking((action: BotAction, s: BotWorldState) => {
            if (action.type !== 'interactLoc') return consume(action, s);
            return ++climbs > 1 ? out : undefined;
        });
        const plan = definePlan({ name: 'test-plan', phases: phasesNamed('leave-ladder'), until: v => v.z < 6400 });
        const r = await simulatePlan(plan, { timeline: inside, react });
        expect(r.runs[0]!.result.status).not.toBe('done');
        expect(selected(r).slice(0, 2)).toEqual(['leave-ladder', 'leave-ladder']);
        expect(r.result.status).toBe('done');
    });
});

describe('the gem asked where something attacks', () => {
    const MOUNTAIN = { x: 2848, z: 3495 };
    const BANK = bankArea('catherby-bank');
    const atBank = (s: BotWorldState) =>
        Math.max(Math.abs(s.player!.worldX - BANK.x), Math.abs(s.player!.worldZ - BANK.z)) <= 8;
    const PAGES = [
        { text: 'Hello there, what can I help you with?', options: [] },
        { text: 'page', options: ['How am I doing so far?', 'Nothing really.'] },
        { text: "You're currently assigned to kill hellhounds; only 17 more to go.", options: [] },
        { text: 'page', options: ["That's all thanks."] },
    ];
    /**
     * Chaeldar's plan from White Wolf Mountain, its task unknown: each time the gem is activated away from the bank a wolf is on the bot
     * two ticks later, for eight. `stands`: the bot does not get away, as no walk moves it.
     */
    const asked = (stands = false) => {
        let page = 0;
        const reads: boolean[] = [];
        const show = (): Effect => {
            const p = PAGES[page++];
            return s =>
                p
                    ? world(s).dialog({ text: p.text, options: p.options }).recentDialog([p.text]).build()
                    : world(s).dialog(false).build();
        };
        const walk = walking((action, s) => {
            if (action.type === 'clickDialogOption') return show();
            if (action.type !== 'useInventoryItem') return consume(action, s);
            reads.push(atBank(s));
            page = 0;
            if (atBank(s)) return show();
            const from = s.tick + 2;
            return now => {
                // the same state back would retire the effect
                if (now.tick < from) return { ...now };
                if (now.tick >= from + 8) return now;
                const hit = world(now).player({ inCombat: true, lastDamageTick: now.tick });
                return hit.npcBeside('White wolf', { attacking: true }).build();
            };
        });
        const base = SKILLS.reduce((w, name) => w.skill(name, 90), world())
            .player({ at: MOUNTAIN, hp: 90, maxHp: 90, combatLevel: 110 })
            .inv('Lobster', 10, { id: 379 })
            .inv('Enchanted gem', 1, { id: 4155, options: [{ text: 'Activate', opIndex: 1 }] });
        const plan = definePlan({
            name: 'gem',
            phases: chaeldar.phases,
            until: v => v.runs('restock') > 0,
        });
        const react: React = (a, s) => (stands && a.type === 'walkTo' ? undefined : walk(a, s));
        const stops = [{ kind: 'ticks' as const, ticks: 400 }];
        return simulatePlan(plan, { timeline: base.series(500), react, stops }).then(r => ({ ...r, reads }));
    };

    test('attacked there at every read, the bot walks to the bank first, learns its task and goes on', async () => {
        const { runs, result: end, reads } = await asked();
        expect(runs.slice(0, 3).map(r => [r.phase, r.result.status, r.result.code])).toEqual([
            ['slayer-check', 'failed', 'attacked'],
            ['flee', 'done', undefined],
            ['slayer-check', 'done', 'tasked'],
        ]);
        expect(reads).toEqual([false, true]);
        // the rest of the plan has no bank to open in this world
        expect([runs[3]!.phase, end.reason]).toEqual(['restock', 'plan until met']);
    });

    test('where the walk fails too, it reads on the spot, and four of those end the plan', async () => {
        const { runs, result: end, reads } = await asked(true);
        expect(runs.slice(0, 3).map(r => [r.phase, r.result.status])).toEqual([
            ['slayer-check', 'failed'],
            ['flee', 'failed'],
            ['slayer-check', 'failed'],
        ]);
        expect(runs.filter(r => r.phase === 'flee')).toHaveLength(1);
        expect(reads).toHaveLength(5);
        expect(end.reason).toStartWith('slayer-check failed 4 times in a row');
    });

    test('a read broken off by an attack counts as a failure only at the bank, and any other failure anywhere', () => {
        const { elsewhere, maxFails } = phaseOf(chaeldar, 'slayer-check');
        const broken = (at: { x: number; z: number; level?: number }, code?: string) =>
            elsewhere!({ status: 'failed', code } as EndedRun, view({ at: [at.x, at.z], level: at.level }));
        expect([broken(MOUNTAIN, 'attacked'), broken(BANK, 'attacked')]).toEqual([true, false]);
        expect([broken(MOUNTAIN), broken(MOUNTAIN, 'losing-fight')]).toEqual([false, false]);
        // in a dungeon left by its ladder, that ladder's foot is where it asks again
        const { area, ladder } = SLAYER_SPOTS.find(s => s.key === 'kalphite')!;
        const foot = { ...ladder!.foot, level: ladder!.footLevel };
        expect([broken(area, 'attacked'), broken(foot, 'attacked')]).toEqual([true, false]);
        expect(maxFails).toBe(4);
    });
});

describe('setting out with the fish the kills eat', () => {
    const HOUNDS = {
        task: 'hellhounds',
        combat: 120,
        key: true,
        kills: 60,
        at: [3201, 3172] as [number, number],
        level: 0,
        bankFish: 200,
        prayer: { points: 60, level: 80 },
    };
    test('a flicked hellhound task is not begun on 4 fish: the pack is topped up on the way', () => {
        expect(chosen(chaeldar, view({ ...HOUNDS, fish: 4 }))).toBe('topup');
    });
    test('a fish or two short is no trip, nor is one made from beyond the walk-in', () => {
        expect(chosen(chaeldar, view({ ...HOUNDS, fish: 21 }))).not.toBe('topup');
        expect(chosen(chaeldar, view({ ...HOUNDS, fish: 4, at: [2946, 3368] }))).not.toBe('topup');
    });
    const quick = { counts: { [QUICK_TICKS]: 1 } };
    test('enough for the kills left, or an empty bank, means no trip', () => {
        expect(chosen(chaeldar, view({ ...HOUNDS, ...quick, fish: 11, kills: 10 }))).not.toBe('topup');
        expect(chosen(chaeldar, view({ ...HOUNDS, fish: 4, bankFish: 0 }))).not.toBe('topup');
    });
    test("the restock's smaller amount bounds the trip: a pack near it, far under the full amount, sets out", () => {
        const near = { ...HOUNDS, fish: 12, kills: 20 };
        expect(chosen(chaeldar, view({ ...near, ...quick }))).not.toBe('topup');
        expect(chosen(chaeldar, view(near))).toBe('topup');
    });
    test('a pack at three quarters of the amount is no trip, however many fish that is short', () => {
        // No figure at 100 ms for greater demons: the full 24, of which 18 are held.
        const demons = { ...HOUNDS, task: 'greater demons', coins: 5000, pack: ['Steel axe'], fish: 18 };
        expect(chosen(chaeldar, view({ ...demons, bankItems: { Lobster: 200 } }))).not.toBe('topup');
        expect(chosen(chaeldar, view({ ...demons, fish: 15, bankItems: { Lobster: 200 } }))).toBe('topup');
    });
    // A leftover of one over the floor (4) as a new task starts; `greater demons` has no food row.
    test.each(['pyrefiends', 'blue dragons', 'greater demons'])(
        'a new %s task on a leftover tops up, once: the restock brings what the top-up asks for',
        task => {
            const kills = 60;
            const start = {
                ...HOUNDS,
                ...quick,
                task,
                fish: 5,
                kills,
                // The greater demons' fee, fares and axe in hand.
                coins: 5000,
                pack: ['Steel axe'],
                bankItems: { Lobster: 200 },
            };
            expect(chosen(chaeldar, view(start))).toBe('topup');
            const stocked = { ...start, fish: taken(start) };
            expect(chosen(chaeldar, view(stocked))).not.toBe('topup');
        },
    );
});

/** The food a restock in that state takes up to. */
const taken = (o: Opts) =>
    foodCount((phaseOf(chaeldar, 'restock').params as (v: PlanView) => { withdraw: Withdraw[] })(view(o)).withdraw);

describe("a flicked trip takes the food its kills can cost, not the spot's full amount", () => {
    const hounds = {
        task: 'hellhounds',
        combat: 120,
        key: true,
        kills: 20,
        at: [3201, 3172] as [number, number],
        fish: 0,
        bankFish: 0,
        bankItems: { Lobster: 200 },
        prayer: { points: 60, level: 80 },
        counts: { [QUICK_TICKS]: 1 },
    };

    const demons = (kebabs: number) =>
        taken({
            ...hounds,
            task: 'black demons',
            kills: 40,
            bankFish: 200,
            bankItems: { Kebab: 100 },
            pack: [['Kebab', kebabs]],
            levels: { Hitpoints: 70 },
        });
    test('where only fish count, kebabs in the pack take none of them off the amount', () => {
        expect(demons(20)).toBe(demons(1));
        expect(demons(20)).toBeLessThan(24);
    });
    test('the fish the fight is left at, plus the reserve and the HP a kill for the kills left', () => {
        // 4 floor Lobsters (48) + 100 + 1 x 20 = 168 HP.
        expect(taken(hounds)).toBe(14);
        expect(taken({ ...hounds, kills: 60 })).toBe(18);
        // More than the pack's full amount is never taken.
        expect(taken({ ...hounds, kills: 300 })).toBe(24);
    });
    test('weaker food takes more of it', () => {
        // 4 Trout (28) + 120 = 148 HP.
        expect(taken({ ...hounds, bankItems: { Trout: 200 } })).toBe(22);
    });
    test('never fewer than a trip is begun with', () => {
        expect(taken({ ...hounds, bankItems: { Shark: 200 } })).toBe(10);
    });
    test.each([
        ['unflicked: under the Prayer level', { prayer: { points: 30, level: 40 } }],
        ['the prayer points spent', { prayer: { points: 0, level: 80 } }],
        ['the prayer points near spent', { prayer: { points: 8, level: 80 } }],
        ['100 ms ticks, or none measured yet', { counts: {} }],
        ['a fight lost to them before', { counts: { [QUICK_TICKS]: 1, 'lost:hellhounds': 1 } }],
    ] as const)('%s: the full amount', (_, o) => {
        expect(taken({ ...hounds, ...o })).toBe(24);
    });
    test('a fight on ticks of 200 ms is counted, a faster or unmeasured one is not', () => {
        const counts = phaseOf(chaeldar, 'fight').counts as (r: TaskResult, v: PlanView) => string[];
        const at = (tickMs?: number) => counts({ ...failure(), tickMs }, view(hounds));
        expect(at(200)).toContain(QUICK_TICKS);
        expect(at(100)).not.toContain(QUICK_TICKS);
        expect(at()).not.toContain(QUICK_TICKS);
    });
});

describe('walk-ins cast toward Falador', () => {
    test.each(['hellhounds', 'blue dragons', 'black demons'])('%s go by the Falador via', task => {
        const v = view({ task, combat: 126, key: true, fish: 24, at: [3201, 3172], level: 0, bankFish: 0 });
        expect(chosen(chaeldar, v)).toBe('via');
        expect(paramsOf(chaeldar, v)).toMatchObject({ to: { x: 3012, z: 3355 }, spells: true });
    });
});

const spiderFor = (combat: number) => bestSpot(SLAYER_SPOTS, view({ task: 'spiders', combat }))?.target;

describe('spiders: the deadly red ones pay seven times the XP', () => {
    test.each([
        [50, 'Giant spider'],
        [84, 'Giant spider'],
        [85, 'Deadly red spider'],
        [126, 'Deadly red spider'],
    ] as const)('combat %i fights the %s', (combat, target) => {
        expect(spiderFor(combat)).toBe(target);
    });
});

describe('potions are spent on every task', () => {
    const at = {
        combat: 100,
        fish: 20,
        key: true,
        pack: ['Super attack(3)', 'Super strength(2)'],
        boost: { Attack: 0, Strength: 0 },
    };
    test('a pyrefiend fight drinks too', () => {
        const v = view({ ...at, task: 'pyrefiends', at: [2761, 10005] });
        expect(chosen(chaeldar, v)).toBe('drink');
    });
    test('a short fight makes no trip for a banked one', () => {
        const away = { ...at, pack: [], at: [2946, 3368] as [number, number], bankItems: { 'Super strength(3)': 5 } };
        expect(chosen(chaeldar, view({ ...away, task: 'pyrefiends' }))).not.toBe('restock');
    });
    test('a restock takes part-used doses first, whatever the task', () => {
        const away = { fish: 0, bankFish: 90, combat: 100, key: true, at: [2946, 3368] as [number, number] };
        const store = { 'Super strength(1)': 2, 'Super strength(3)': 3 };
        const withdrawn = (task: string) =>
            (
                paramsOf(chaeldar, view({ ...away, task, bankItems: store })) as { withdraw: { item: string }[] }
            ).withdraw.map(w => w.item);
        const hounds = withdrawn('hellhounds');
        expect(hounds.indexOf('Super strength(1)')).toBeGreaterThanOrEqual(0);
        expect(hounds.indexOf('Super strength(1)')).toBeLessThan(hounds.indexOf('Super strength(3)'));
        expect(withdrawn('black demons')).toContain('Super strength(3)');
        // Before the run has seen the bank they are asked for too (skipped if it holds none).
        const unseen = view({ ...away, task: 'hellhounds' });
        const asked = paramsOf(chaeldar, { ...unseen, bank: () => undefined }) as { withdraw: { item: string }[] };
        expect(asked.withdraw.map(w => w.item)).toContain('Super strength(3)');
    });
    test('a restock with no task takes them for the next one, which makes none of its own', () => {
        const away = { fish: 0, bankFish: 90, combat: 100, key: true, at: [2946, 3368] as [number, number] };
        const bankItems = { 'Super strength(3)': 3, 'Super attack(3)': 3 };
        const params = phaseOf(chaeldar, 'restock').params as (v: PlanView) => { withdraw: { item: string }[] };
        const { withdraw } = params(view({ ...away, task: null, bankItems }));
        expect(withdraw.map(w => w.item)).toContain('Super strength(3)');
        expect(withdraw.map(w => w.item)).toContain('Super attack(3)');
    });
});

const restockItems = (o: Opts) => {
    const away = { task: 'hellhounds', combat: 120, fish: 0, bankFish: 90, at: [2946, 3368] as [number, number] };
    return (paramsOf(chaeldar, view({ ...away, ...o })) as { withdraw: { item: string }[] }).withdraw.map(w => w.item);
};

describe('the climbing boots are worn over nothing better', () => {
    const at = { task: 'Goblins', combat: 120, fish: 10, at: [3000, 3208] as [number, number] };
    const worn = (o: Opts) => paramsOf(chaeldar, view({ ...at, ...o })).wear;
    test('held: worn by the fight; not over other boots; kept in the pack by the restock', () => {
        expect(worn({ pack: [CLIMBING_BOOTS] })).toContain(CLIMBING_BOOTS);
        expect(worn({})).not.toContain(CLIMBING_BOOTS);
        expect(worn({ pack: [CLIMBING_BOOTS], worn: ['Rune boots'] })).not.toContain(CLIMBING_BOOTS);
        expect(worn({ pack: [CLIMBING_BOOTS], worn: ['Leather boots'] })).toContain(CLIMBING_BOOTS);
        expect(KEEP).toContain(CLIMBING_BOOTS);
    });
    test('banked: the restock takes them out unless better ones are on', () => {
        const bankItems = { [CLIMBING_BOOTS]: 1 };
        expect(restockItems({ bankItems })).toContain(CLIMBING_BOOTS);
        expect(restockItems({ bankItems, worn: ['Rune boots'] })).not.toContain(CLIMBING_BOOTS);
        // The game refuses to put them on before Death Plateau.
        expect(restockItems({ bankItems, noDeath: true })).not.toContain(CLIMBING_BOOTS);
        expect(worn({ pack: [CLIMBING_BOOTS], noDeath: true })).not.toContain(CLIMBING_BOOTS);
    });
});

describe('the best amulet is worn', () => {
    const at = { task: 'Goblins', combat: 120, fish: 10, at: [3000, 3208] as [number, number] };
    const worn = (o: Opts) => paramsOf(chaeldar, view({ ...at, ...o })).wear;
    test('held: worn by the fight, not over a better amulet; kept in the pack by the restock', () => {
        expect(worn({ pack: [AMULET] })).toContain(AMULET);
        expect(worn({ pack: [AMULET], worn: ['Amulet of accuracy'] })).toContain(AMULET);
        expect(worn({ pack: [AMULET], worn: ['Ghostspeak amulet'] })).toContain(AMULET);
        expect(worn({ pack: [AMULET], worn: ['Amulet of glory'] })).not.toContain(AMULET);
        // a better one banked is the restock's to fetch: until then the one held goes on
        const glory = { pack: [AMULET], worn: ['Ghostspeak amulet'], bankItems: { 'Amulet of glory': 1 } };
        expect(worn(glory)).toContain(AMULET);
        expect(restockItems(glory)).toContain('Amulet of glory');
        expect(worn({})).not.toContain(AMULET);
        expect(KEEP).toContain(AMULET);
    });
    test('banked: the restock takes it out while the neck wants it', () => {
        const bankItems = { [AMULET]: 1 };
        expect(restockItems({ bankItems })).toContain(AMULET);
        expect(restockItems({ bankItems, worn: ['Ghostspeak amulet'] })).toContain(AMULET);
        expect(restockItems({ bankItems, worn: ['Amulet of glory'] })).not.toContain(AMULET);
        expect(restockItems({ bankItems: { 'Amulet of glory': 1, [AMULET]: 1 }, worn: [AMULET] })).toContain(
            'Amulet of glory',
        );
    });
});

const goblinsWith = (o: Opts) => view({ ...GOBLINS, ...o });

describe('the supplies of a whole run', () => {
    test('are stated as bank needs that warn and do not end the plan', () => {
        for (const n of SLAYER_SUPPLIES) expect(n.optional).toBe(true);
        for (const r of TELEPORT_RUNES) {
            expect(chaeldar.bankNeeds).toContainEqual({ item: r.item, count: r.block, optional: true });
        }
    });
    test('running dry is said when neither pack nor bank holds a Law rune, not before the bank was seen', () => {
        const dry = Object.values(SLAYER_ALERTS)[0]!;
        expect(dry(goblinsWith({ bankItems: { 'Law rune': 0 } }))).toBe(true);
        expect(dry(goblinsWith({ bankItems: { 'Law rune': 0 }, pack: [['Law rune', 3]] }))).toBe(false);
        expect(dry(goblinsWith({ bankItems: { 'Law rune': 40 } }))).toBe(false);
        expect(dry(goblinsWith({}))).toBe(false);
    });
});

/** The pack items a restock's potion withdrawals bring in from that bank. */
const withdrawPotions = async (banked: Record<string, number>, per: number, held: string[] = []) => {
    const contents = Object.entries(banked).map(([name, count], i) => ({ name, count, id: 100 + i }));
    let pack = world()
        .player({ at: { x: 3092, z: 3243 } })
        .loc('Bank booth', 3091, 3243, { options: ['Bank'] });
    for (const name of held) pack = pack.inv(name, 1, { id: 99 });
    const react = bankReact(contents);
    const v = view({ pack: held, bankFish: 0, bankItems: banked });
    const r = await simulate(bankTask, {
        params: { withdraw: potionWithdrawals(v, per), area: { x: 3092, z: 3243, radius: 3 } },
        timeline: pack.series(1),
        react,
    });
    expect(r.result.status).toBe('done');
    return r.result.inventoryDelta;
};

describe('the potion withdrawals reach their doses', () => {
    test('one part-used vial is used up and the rest are the fullest', async () => {
        expect(await withdrawPotions({ 'Super strength(1)': 5, 'Super strength(4)': 5 }, 2)).toEqual({
            'Super strength(1)': 1,
            'Super strength(4)': 1,
        });
        const three = { 'Super strength(3)': 1, 'Super strength(4)': 5, 'Super strength(2)': 4 };
        expect(await withdrawPotions(three, 2)).toEqual({ 'Super strength(2)': 1, 'Super strength(4)': 1 });
    });

    test('with none part-used both are full, and with room for one it is the fullest', async () => {
        expect(await withdrawPotions({ 'Super strength(4)': 5 }, 2)).toEqual({ 'Super strength(4)': 2 });
        expect(await withdrawPotions({ 'Super strength(1)': 5, 'Super strength(4)': 5 }, 1)).toEqual({
            'Super strength(4)': 1,
        });
    });

    test('a vial already in the pack stands for the part-used one', async () => {
        const both = { 'Super strength(1)': 5, 'Super strength(4)': 5 };
        expect(await withdrawPotions(both, 2, ['Super strength(2)'])).toEqual({ 'Super strength(4)': 1 });
    });

    test('Attack vials fill the slots the Strength ones are too few for, and no more', async () => {
        const attack = { 'Super attack(3)': 1, 'Attack potion(3)': 9 };
        const vials = async (strength: Record<string, number>, held: string[] = [], per = 2) => {
            const delta = await withdrawPotions({ ...attack, ...strength }, per, held);
            const of = (name: RegExp) =>
                Object.entries(delta).reduce((n, [item, count]) => n + (name.test(item) ? count : 0), 0);
            return [of(/strength/i), of(/attack/i)];
        };
        expect(await vials({ 'Super strength(3)': 5 })).toEqual([2, 2]);
        expect(await vials({ 'Super strength(3)': 1 })).toEqual([1, 3]);
        expect(await vials({})).toEqual([0, 4]);
        // a Strength vial in the pack has its slot, and the Attack ones held count
        expect(await vials({}, ['Super strength(1)', 'Attack potion(2)'])).toEqual([0, 2]);
        expect(await vials({}, [], 1)).toEqual([0, 2]);
    });
});

describe('with one of the two boosts missing, the other is used', () => {
    const at = {
        task: 'hellhounds',
        combat: 100,
        fish: 20,
        key: true,
        at: [2859, 9845] as [number, number],
        prayer: { points: 60, level: 80 },
        boost: { Attack: 0, Strength: 0 },
    };
    const away = { ...at, at: [2946, 3368] as [number, number] };
    test.each([
        ['Super attack', 'Super strength'],
        ['Super strength', 'Super attack'],
    ])('only %s: it alone is drunk, and no trip is made for %s', (has, lacks) => {
        const held = { ...at, pack: [`${has}(3)`] };
        expect(paramsOf(chaeldar, view(held))).toEqual({ potions: [has] });
        const stocked = view({ ...away, pack: [`${has}(3)`], bankItems: { [`${lacks}(4)`]: 0, [`${has}(4)`]: 5 } });
        expect(chosen(chaeldar, stocked)).not.toBe('restock');
    });

    test('a restock takes what the bank has', () => {
        const low = { ...away, fish: 0, bankFish: 90, bankItems: { 'Super attack(4)': 5 } };
        const { withdraw } = paramsOf(chaeldar, view(low)) as { withdraw: { item: string; upTo: boolean }[] };
        expect(withdraw.find(w => w.item === 'Super attack(4)')).toMatchObject({ upTo: true });
    });

    test('roots and Kwuarm banked: Super strength is brewed at a restock that is due, then the restock', () => {
        const store = { Kwuarm: 16, 'Limpwurt root': 10, 'Vial of water': 50, 'Super attack(3)': 5 };
        const low = { ...away, fish: 0, bankFish: 90, bankItems: store };
        const kit = view(low);
        expect(chosen(chaeldar, kit)).toBe('potion-kit');
        const { withdraw } = paramsOf(chaeldar, kit) as { withdraw: { item: string; count: number }[] };
        expect(withdraw.map(w => w.item)).toEqual(['Kwuarm', 'Vial of water', 'Limpwurt root']);
        const { count } = withdraw[0]!;
        expect(withdraw.every(w => w.count === count)).toBe(true);
        expect(count).toBeGreaterThan(6);
        expect(count * 3).toBeLessThan(28);
        const pack = ['Kwuarm', 'Vial of water', 'Limpwurt root'];
        const kitted = { ...low, pack, last: { phase: 'potion-kit', status: 'done' as const } };
        expect(chosen(chaeldar, view(kitted))).toBe('potion-brew');
        const brewed = { ...low, pack: ['Super strength(3)'] };
        for (const [status, counts] of [
            ['done', {}],
            ['failed', { brewFailed: 1 }],
        ] as const)
            expect(chosen(chaeldar, view({ ...brewed, counts, last: { phase: 'potion-brew', status } }))).toBe(
                status === 'done' ? 'potion-kit' : 'restock',
            );
        // After a failed brew the ingredients are no reason for a trip: no restock for Strength alone, at full fish.
        const full = { ...away, bankItems: store, pack: ['Super attack(3)'] };
        expect(strengthDue(view(full))).toBe(true);
        expect(strengthDue(view({ ...full, counts: { brewFailed: 1 } }))).toBe(false);
        // Nor once the task is begun: a brew comes along with a restock then, it is not one's reason.
        const begun = view(full);
        expect(strengthDue({ ...begun, slayer: { ...begun.slayer!, left: begun.slayer!.left - 1 } })).toBe(false);
        const spent = { ...store, 'Limpwurt root': 0 };
        const last = { phase: 'potion-brew', status: 'done' as const };
        expect(chosen(chaeldar, view({ ...brewed, bankItems: spent, last }))).toBe('restock');
    });

    test('no Super strength is brewed below Herblore 55 or with an ingredient missing; a short task brews too', () => {
        const store = { Kwuarm: 16, 'Limpwurt root': 10, 'Vial of water': 50 };
        const low = { ...away, fish: 0, bankFish: 90, bankItems: store };
        expect(chosen(chaeldar, view({ ...low, levels: { Herblore: 54 } }))).toBe('restock');
        // every task drinks, so a restock on a short one brews as well
        expect(chosen(chaeldar, view({ ...low, task: 'Goblins' }))).toBe('potion-kit');
        expect(chosen(chaeldar, view({ ...low, bankItems: { ...store, Kwuarm: 0 } }))).toBe('restock');
        // the bank not seen yet
        expect(chosen(chaeldar, view({ ...away, fish: 0 }))).toBe('restock');
    });

    test('Super attack alone: one warning a run, for Super strength', async () => {
        const stocked: [string, number][] = [
            ...TELEPORT_RUNES.map(r => [r.item, r.block] as [string, number]),
            ['Super attack(4)', 17],
            [CLIMBING_BOOTS, 1],
            [AMULET, 1],
        ];
        const plan = definePlan({
            name: 'supplies',
            description: 'a run with the slayer supplies as its bank needs',
            bankNeeds: SLAYER_SUPPLIES,
            until: v => v.runs('look') > 0,
            phases: [planPhase(waitTask, { ticks: 1 }, { name: 'look', when: () => true })],
        });
        const r = await simulatePlan(plan, {
            timeline: world()
                .bank(stocked.map(([name, count], i) => ({ name, count, id: 100 + i })))
                .series(1),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.warnings).toEqual([
            'short for the whole run: 17 Super strength vials (any dose) (held 0, bank 0)',
        ]);
    });

    test('Super strength missing leaves its slots to the Attack vials there are, then to the fish', () => {
        const low = { ...away, fish: 0, bankFish: 90 };
        const kit = KEEP.filter(k => !/potion|Super|rune$|Coins|gem|staff|key/i.test(k));
        const fishWith = (strength: number, attack: number) => {
            const bankItems = { 'Super attack(4)': attack, 'Super strength(4)': strength };
            const { withdraw } = paramsOf(chaeldar, view({ ...low, pack: kit.slice(0, 6), bankItems })) as {
                withdraw: { item: string; count: number }[];
            };
            return foodCount(withdraw);
        };
        const both = fishWith(5, 5);
        expect([fishWith(0, 5), fishWith(0, 3), fishWith(0, 2)]).toEqual([both, both + 1, both + 2]);
    });

    test('Attack vials beyond two are kept while no Strength one needs the slot', () => {
        const pack = Array.from({ length: 4 }, () => 'Attack potion(3)');
        const kept = (strength: number) => {
            const v = view({ ...away, fish: 0, bankFish: 90, pack, bankItems: { 'Super strength(3)': strength } });
            return (paramsOf(chaeldar, v) as { depositAllExcept: string[] }).depositAllExcept.includes(pack[0]!);
        };
        expect([0, 1, 2].map(kept)).toEqual([true, false, false]);
    });

    test('the alerts say nothing of potions', () => {
        expect(Object.keys(SLAYER_ALERTS).join()).not.toMatch(/super|potion/i);
    });
});

describe('a gear purchase', () => {
    const at = [3201, 3172] as [number, number];
    const owner = { combat: 126, coins: 50_000, pip: true, at, fish: 17 };
    const loot = Array.from({ length: 28 }, () => 'Grimy guam');
    type Room = { deposit: { item: string; count: number }[]; depositAllExcept: string[] };
    const failed = { phase: 'gear-buy', status: 'failed' as const };

    test.each([
        ['Mirror shield', 'Basilisks'],
        ['Earmuffs', 'Banshees'],
    ])('a full pack: %s is bought after loot and a fish are banked', (piece, task) => {
        const full = view({ ...owner, task, pack: loot });
        expect(chosen(chaeldar, full)).not.toBe('gear-buy');
        const room = view({ ...owner, task, pack: loot, at: [3094, 3492] });
        expect(chosen(chaeldar, room)).toBe('buy-room');
        const params = paramsOf(chaeldar, room) as Room;
        expect(params.deposit).toEqual([{ item: 'Lobster', count: 1 }]);
        expect(params.depositAllExcept).toContain('Lobster');
        expect(params.depositAllExcept).toContain('Coins');
        expect(params.depositAllExcept).not.toContain('Grimy guam');
        const roomy = view({ ...owner, task, pack: loot.slice(1), at: [3094, 3492] });
        expect(paramsOf(chaeldar, roomy)).toMatchObject({ buy: [{ item: piece }] });
    });

    test.each(['Banshees', 'Basilisks'])('failed once for %s: the bank, then the shop again', task => {
        const after = { ...owner, task, at: [3094, 3492] as [number, number], counts: { 'buyFailed:0': 1 } };
        expect(chosen(chaeldar, view({ ...after, last: failed }))).toBe('buy-room');
        expect(chosen(chaeldar, view({ ...after, last: { phase: 'buy-room', status: 'done' } }))).toBe('gear-buy');
    });

    test('failed twice: a task that can be rerolled is, Turael own kind goes on being bought', () => {
        const twice = { combat: 126, coins: 50_000, pip: true, fish: 17, counts: { 'buyFailed:0': 2 }, last: failed };
        expect(chosen(chaeldar, view({ ...twice, task: 'Basilisks' }))).toBe('reroll');
        const banshees = view({ ...twice, task: 'Banshees', at: [3094, 3492] });
        expect(chosen(chaeldar, banshees)).toBe('buy-room');
        for (const plan of [chaeldar])
            for (const [label, holds] of Object.entries(plan.requires!))
                if (label.startsWith('a task with')) expect(holds(banshees)).toBe(true);
    });

    test('each failure is counted for its assignment, and the errands end the plan only after many', () => {
        const v = view({ ...owner, task: 'Banshees' });
        for (const name of ['gear-buy', 'gear-coins']) {
            const p = phaseOf(chaeldar, name);
            expect(p.counts!(ended('failed'), v)).toEqual(
                name === 'gear-buy' ? ['buyFailed:0', 'unsold:0'] : ['buyFailed:0'],
            );
            expect(p.counts!(ended('done'), v)).toEqual([]);
            expect(p.maxFails).toBeGreaterThan(2);
        }
    });

    test('a pack of only kept things still frees a slot', () => {
        const spares = Array.from({ length: 28 }, () => 'Rune med helm');
        const full = view({ ...owner, task: 'Banshees', fish: 0, pack: spares, at: [3094, 3492] });
        expect((paramsOf(chaeldar, full) as Room).deposit).toEqual([{ item: 'Rune med helm', count: 1 }]);
    });

    test('a rune stack is not the spare: one rune deposited frees no slot', () => {
        const pack = [...Array.from({ length: 26 }, () => 'Rune med helm'), 'Law rune', ['Air rune', 40] as const];
        const full = view({ ...owner, task: 'Banshees', fish: 0, pack: pack as Opts['pack'], at: [3094, 3492] });
        expect((paramsOf(chaeldar, full) as Room).deposit).toEqual([{ item: 'Rune med helm', count: 1 }]);
    });

    test('after a failed purchase with a free slot no fish is banked', () => {
        const after = view({ ...owner, task: 'Banshees', at: [3094, 3492], last: failed });
        expect((paramsOf(chaeldar, after) as Room).deposit).toEqual([]);
    });

    test('a task rerolled for a failed purchase says so', () => {
        const twice = { task: 'Basilisks', coins: 50_000, counts: { 'buyFailed:0': 2 }, last: failed };
        expect(rerollNote(twice)).toBe('rerolled basilisks: could not buy the Mirror shield');
        const coins = { ...twice, counts: {}, last: { phase: 'gear-coins', status: 'failed' as const } };
        expect(rerollNote({ ...coins, coins: 70, bankCoins: 50_000 })).toBe(
            'rerolled basilisks: could not buy the Mirror shield',
        );
    });

    test('the gem the same way', () => {
        expect(chosen(chaeldar, view({ gem: false, coins: 100, fish: 17, pack: loot }))).toBe('buy-room');
    });

    test('a stack already held takes the salt without room', () => {
        const salted = { task: 'Rockslugs', kills: 2, coins: 5000, pack: [...loot.slice(1), [BAG_OF_SALT.item, 2]] };
        expect(chosen(chaeldar, view(salted as Opts))).toBe('gear-buy');
    });
});

/**
 * The whole Chaeldar plan from its Zanaris bank, with the pack logged on conductor4w5 and a Banshees task: the bank
 * booth does not answer the first phase run, which fails it.
 */
async function buyEarmuffs(coins: number, fishHeld: number) {
    let pack = world()
        .player({ at: { x: SLAYER_MASTERS.Chaeldar.x, z: SLAYER_MASTERS.Chaeldar.z }, combatLevel: 110 })
        .quests({ priestperil: 'done', zanaris: 'done' })
        .skill('Slayer', 60)
        .skill('Attack', 80)
        .skill('Strength', 80)
        .skill('Defence', 80)
        .skill('Ranged', 80)
        .skill('Magic', 80)
        .inv('Coins', coins)
        .inv('Enchanted gem', 1, { id: 4155 })
        .inv('Dragon longsword', 1, { id: 1305 });
    const runes = { 'Law rune': 563, 'Air rune': 556, 'Earth rune': 557, 'Water rune': 555 };
    for (const [rune, id] of Object.entries(runes)) pack = pack.inv(rune, 20, { id });
    pack = pack.inv('Swordfish', fishHeld, { id: 373 });
    const zanarisBank = bankArea('zanaris-bank');
    const timeline = pack
        .loc('Bank booth', zanarisBank.x, zanarisBank.z, { options: ['Bank'] })
        .npc('Chaeldar', SLAYER_MASTERS.Chaeldar.x, SLAYER_MASTERS.Chaeldar.z + 1, { options: ['Talk-to', 'Trade'] })
        .message('Your new task is to kill 30 Banshees.')
        .series(1);
    const bank = bankReact([{ name: 'Coins', count: 50_000, id: 995 }]);
    const shop = shopReact([{ name: 'Earmuffs', count: 5, buyPrice: EARMUFFS.cost, id: 4166 }]);
    let phaseRuns = 0;
    const react = walking((action, s) => {
        if (action.type === 'shopBuy' || action.type === 'closeShop' || /trade/i.test(action.reason))
            return shop(action, s);
        if (action.type === 'closeModal' && s.shop.isOpen) return shop(action, s);
        return phaseRuns === 1 && action.type === 'interactLoc' ? undefined : bank(action, s);
    });
    const plan = definePlan({
        name: 'test-plan',
        phases: chaeldar.phases,
        until: v => v.inv(EARMUFFS.item) > 0,
    });
    return simulatePlan(plan, { timeline, react, phaseRun: run => (phaseRuns++, run) });
}

describe('a failed bank trip for a gear purchase, through the plan runner', () => {
    test.each([
        ['with a full pack', 'buy-room', 50_000, 21],
        ['for the coins of a task that cannot be rerolled', 'gear-coins', 10, 15],
    ])('%s: %s is tried again and the purchase goes through', async (_, errand, coins, fishHeld) => {
        const r = await buyEarmuffs(coins, fishHeld);
        expect(r.runs.map(x => x.phase)).toEqual([errand, errand, 'gear-buy']);
        expect(r.runs[0]!.result.status).not.toBe('done');
        expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });
});

const rerollNote = (o: Opts) => paramsOf(chaeldar, view({ combat: 126, coins: 70, bankCoins: 0, fish: 10, ...o })).note;

describe('a task rerolled for want of coins says so', () => {
    test('the entry fee, the fare or a piece of gear', () => {
        const giants = { task: 'Fire Giants', at: [3000, 3208] as [number, number] };
        expect(rerollNote(giants)).toBe('rerolled fire giants: no coins for the entry fee');
        expect(rerollNote({ ...giants, coins: 0 })).toBe('rerolled fire giants: no coins for the boat fare');
        expect(rerollNote({ task: 'Basilisks' })).toBe('rerolled basilisks: no coins for the Mirror shield');
    });

    test('a task rerolled for another reason does not', () => {
        expect(rerollNote({ task: 'Steel Dragons' })).toBeUndefined();
        expect(rerollNote({ task: 'Fire Giants', coins: 5000, counts: { 'lost:fire giants': 2 } })).toBeUndefined();
    });
});

describe('the walk-in by Falador ends where the teleport lands', () => {
    const hounds = { task: 'hellhounds', combat: 100, fish: 20, key: true };
    const until = (at: [number, number]) => phaseOf(chaeldar, 'via').until!(view({ ...hounds, at }));
    test('the via phase stops at the landing and is not chosen again; a walk from the east goes to its tile', () => {
        expect(chosen(chaeldar, view({ ...hounds, at: [3201, 3172] }))).toBe('via');
        expect(until([3201, 3172])).toBe(false);
        expect(until([3100, 3360])).toBe(false);
        expect(until([3012, 3355])).toBe(false);
        expect(until([2965, 3378])).toBe(true);
        expect(chosen(chaeldar, view({ ...hounds, at: [2965, 3378] }))).not.toBe('via');
    });
});

const spellsAt = (name: string, o: Opts) =>
    (phaseOf(chaeldar, name).params as (v: PlanView) => { at: { spells?: boolean } })(view(o)).at.spells;

const casts = (name: string, v: PlanView) =>
    (phaseOf(chaeldar, name).params as (v: PlanView) => { spells?: CastRule })(v).spells;
/** Runes enough of each kind but Air. */
const airLow = (air: number): [string, number][] => [
    ['Law rune', 9],
    ['Air rune', air],
    ['Water rune', 9],
    ['Earth rune', 9],
    ['Fire rune', 9],
];

describe('the legs that may cast a teleport say so', () => {
    const rich = { task: 'Fire Giants', combat: 100, bankFish: 40, bankCoins: 5000, fish: 12 };
    const at = (xz: [number, number]) => ({ ...rich, prayer: { points: 80, level: 88 }, at: xz });
    test('the altar, the sails and the barrier', () => {
        expect(spellsAt('altar', at([2679, 3275]))).toBe(true);
        expect(spellsAt('sail-in', at([2679, 3275]))).toBe(true);
        expect(spellsAt('sail-home', at([2745, 3152]))).toBe(true);
        expect(spellsAt('tower-barrier', rich)).toBe(true);
    });

    test('ordinary walks leave the Falador escape its runes, a restock that refills them casts', () => {
        const pack = (law: number, air: number, water: number) => {
            const runes: Record<string, number> = { 'Law rune': law, 'Air rune': air, 'Water rune': water };
            const v = view({ ...rich, at: [2679, 3275], pack: Object.entries(runes) });
            const inventory = Object.entries(runes).map(([name, count]) => ({ name, count }));
            return { ...v, state: { ...v.state, inventory } } as PlanView;
        };
        // each cast is judged by the runes it takes (walk-spells.test.ts)
        const escape = { leaves: { 'Law rune': 1, 'Air rune': 3, 'Water rune': 1 } };
        for (const held of [pack(9, 90, 9), pack(2, 8, 1), pack(1, 3, 1)])
            expect(casts('buy-room', held)).toEqual(escape);
        // with no Water rune for Falador another way out is kept, so a walk never spends the last cast
        const camelot = { leaves: { 'Law rune': 1, 'Air rune': 5 } };
        expect(casts('buy-room', pack(5, 9, 0))).toEqual(camelot);
        expect(casts('buy-room', pack(1, 5, 0))).toEqual(camelot);
        // no cast to keep
        expect(casts('buy-room', pack(5, 2, 9))).toBe(true);
        // from behind the Taverley gate every walk out casts, the restock too
        const deep = { ...pack(1, 3, 1), x: 2859, z: 9845 };
        for (const name of ['buy-room', 'restock']) expect(casts(name, deep), name).toBe(true);
        // Zanaris lies as deep, but the walk out of it keeps them
        const market = { ...pack(1, 5, 1), x: 3212, z: 9549 };
        expect(casts('buy-room', market)).toEqual(escape);
        const stocked = view({ ...rich, at: [2679, 3275], bankItems: { 'Air rune': 100 } });
        const low = pack(3, 7, 3);
        expect(casts('restock', { ...low, bank: stocked.bank })).toBe(true);
        expect(casts('restock', low)).toEqual(escape);
    });

    test('a pack low on runes is filled up on the way, while the bank has them', () => {
        const low = { ...rich, at: [3094, 3492] as [number, number], fish: 24 };
        const due = (air: number, banked: number) =>
            chosen(chaeldar, view({ ...low, pack: airLow(air), bankItems: { 'Air rune': banked } }));
        expect(due(7, 100)).toBe('restock');
        expect(due(8, 100)).not.toBe('restock');
        expect(due(7, 7)).not.toBe('restock');
    });

    test('the coin and room errands at the bank', () => {
        const banshees = { task: 'Banshees', combat: 126, pip: true };
        for (const name of ['gear-coins', 'gem-coins', 'buy-room']) {
            const params = phaseOf(chaeldar, name).params as (v: PlanView) => { spells?: boolean };
            expect(params(view(name === 'gem-coins' ? { coins: 0 } : banshees)).spells, name).toBe(true);
        }
    });
});

describe('a spot behind a dangerous way (the adult blue dragons)', () => {
    const FALADOR: [number, number] = [2946, 3368];
    const GATE: [number, number] = [2926, 9802];
    const BEHIND: [number, number] = [2872, 9797];
    const trip: Opts = {
        task: 'hellhounds',
        combat: 120,
        key: true,
        kills: 10,
        at: FALADOR,
        fish: 0,
        bankFish: 0,
        bankItems: { Lobster: 200 },
        prayer: { points: 60, level: 80 },
        counts: { [QUICK_TICKS]: 1 },
        hp: [99, 99],
    };

    /** In the fight at the spot, hale, its task worked on. */
    const there = (s: SlayerSpot, points = 60, worn: string[] = []): Opts => ({
        ...trip,
        task: s.key,
        at: [s.area.x, s.area.z],
        prayer: { points, level: 80 },
        worn,
        bankItems: {},
    });

    test('every spot behind the Dusty-key gate names it, and the plans hand it to every walk', () => {
        const behind = SLAYER_SPOTS.filter(s => s.item === 'Dusty key').map(s => s.target);
        expect(behind.length).toBeGreaterThan(0);
        expect(SLAYER_SPOTS.filter(s => s.way === BLUE_DRAGONS_WAY).map(s => s.target)).toEqual(behind);
        expect(chaeldar.ways!.toSorted((a, b) => a.key.localeCompare(b.key))).toEqual([
            BLACK_DRAGONS_WAY,
            BLUE_DRAGONS_WAY,
            THROWER_TROLLS_WAY,
        ]);
    });

    test('what a bot may eat before it leaves every fight behind it its least food', () => {
        for (const { way, food, target } of SLAYER_SPOTS) {
            if (!way) continue;
            expect(way.hp.keep, target).toBeGreaterThanOrEqual(Math.ceil(food.min / 2));
            expect((way.bare ?? way.hp).keep, target).toBeGreaterThanOrEqual(food.min);
        }
    });

    test('a hale bot fights on down to 2 fish only where the way out needs none: the points for its prayer, or the shield', () => {
        // The adult dragons themselves are fought with the shield on only, and the trolls' whole reserve is kept whatever the points. The
        // first of the two Hellhound rooms stands for both.
        const spots = SLAYER_SPOTS.filter(
            (s, i, all) =>
                s.way === BLUE_DRAGONS_WAY && !s.shield && all.findIndex(o => o.key === s.key && !o.shield) === i,
        );
        expect(spots.map(s => s.key)).toEqual(expect.arrayContaining(['hellhounds', 'black demons']));
        for (const s of spots) {
            const { until } = pickPhase(chaeldar, view({ ...there(s), fish: 24 }))!;
            /** The least fish the fight goes on with. */
            const CAST = [...(there(s).pack ?? []), ['Law rune', 1], ['Air rune', 5]] as Opts['pack'];
            const floor = (points: number, worn: string[] = [], pack = CAST) =>
                [...Array(25).keys()].find(n => !until!(view({ ...there(s, points, worn), pack, fish: n })));
            const name = `${s.target} (${s.area.x}, ${s.area.z})`;
            expect(floor(5), name).toBe(2);
            expect(floor(4), name).toBe(Math.max(4, Math.ceil(s.food.min / 2)));
            // with the shield a blue dragon task goes to the adults
            if (s.key !== 'blue dragons') expect(floor(4, ['Dragonfire shield']), name).toBe(2);
        }
    });

    test('the restock takes the fish a hurt bot eats before it, and none for a hale one', () => {
        // 80 asked for, 32 left: 48 HP, four Lobsters.
        expect(taken({ ...trip, hp: [32, 99] }) - taken(trip)).toBe(4);
        expect(taken({ ...trip, hp: [85, 99] })).toBe(taken(trip));
    });

    describe('poisoned on leaving Falador with just the fish the fight is left at (c6fresh1, 2026-12-23)', () => {
        const least = { ...trip, at: [2946, 3368] as [number, number], fish: 4 };
        test('with no cure the pack is topped up first, by what the poison takes and more, and once', () => {
            expect(chosen(chaeldar, view(least))).toBe('fight-sparse');
            const v = stung(view(least));
            expect(chosen(chaeldar, v)).toBe('topup');
            // 40 HP on the walk are four Lobsters
            const take = foodCount(paramsOf(chaeldar, v).withdraw);
            expect(take).toBeGreaterThanOrEqual(4 + 4);
            for (let n = 4; n <= take; n++)
                expect(chosen(chaeldar, stung(view({ ...least, fish: n }))), `${n} fish`).toBe(
                    n < 4 + 4 ? 'topup' : 'fight-sparse',
                );
            // the poison of the message at tick 1 has worn off
            const later = { ...v, state: { ...v.state, tick: 2 + POISON_LASTS_TICKS } } as PlanView;
            expect(chosen(chaeldar, later)).toBe('fight-sparse');
        });
        test('the near death at Slayer 91: 9 fish at 52 HP and a crowded pack go up to all it takes, a cure is brewed first', () => {
            const kit = [
                'Leaf-bladed spear',
                'Bronze axe',
                'Super strength(1)',
                'Super strength(3)',
                'Super attack(1)',
            ];
            const recorded = {
                ...least,
                kills: 73,
                hp: [52, 99] as [number, number],
                fish: 0,
                coins: 15_954,
                bankItems: { Trout: 26, Kebab: 56, Marrentill: 86 },
                worn: ['Amulet of power', 'Dragon dagger', 'Mirror shield', 'Climbing boots'],
                pack: [
                    ...TELEPORT_RUNES.map(({ item, count }): [string, number] => [item, count]),
                    ...kit,
                    'Super attack(3)',
                    'Dramen staff',
                    ...Array<string>(2).fill('Rune longsword'),
                    ...Array<string>(6).fill('Salmon'),
                    ...Array<string>(3).fill('Trout'),
                ],
            };
            // It eats up at the bank first, then fills the pack again.
            expect(chosen(chaeldar, stung(view(recorded)))).toBe('eat-at-bank');
            Object.assign(recorded, { hp: [85, 99], last: { phase: 'eat-at-bank', status: 'done' } });
            const v = stung(view(recorded));
            expect(chosen(chaeldar, v)).toBe('poison-bank');
            expect(foodCount(paramsOf(chaeldar, v).withdraw)).toBeGreaterThan(9);
            const brew = { ...recorded.bankItems, 'Irit leaf': 3, 'Vial of water': 5, 'Unicorn horn dust': 2 };
            expect(chosen(chaeldar, stung(view({ ...recorded, levels: { Herblore: 80 }, bankItems: brew })))).toBe(
                'potion-kit',
            );
        });
        test('a cure in the pack is drunk, and in the dungeon or with an empty bank no trip is made', () => {
            expect(chosen(chaeldar, stung(view({ ...least, pack: ['Antipoison(3)'] })))).toBe('antidote');
            for (const o of [{ at: GATE }, { bankFish: 0, bankItems: {} }])
                expect(chosen(chaeldar, stung(view({ ...least, ...o })))).not.toBe('topup');
        });
        test('however crowded the pack, a trip is made only for fish it has the slots for', () => {
            for (let kit = 0; kit < 24; kit++) {
                const v = stung(view({ ...least, pack: Array<string>(kit).fill('Mirror shield') }));
                expect(chosen(chaeldar, v) === 'topup', `${28 - kit} slots`).toBe(28 - kit > 4);
            }
        });
    });

    test('too hurt and too short of fish for it, the bot turns back at the gate', () => {
        // 60 HP asked for under the prayer: from 5 that is five Lobsters, on top of the flicked minimum of 4.
        const weak = { ...trip, at: GATE, hp: [5, 99] as [number, number] };
        expect(chosen(chaeldar, view({ ...weak, fish: 8 }))).toBe('restock');
        expect(chosen(chaeldar, view({ ...weak, fish: 9 }))).toBe('fight-sparse');
        // Without the points it prays at an altar first.
        expect(chosen(chaeldar, view({ ...trip, at: GATE, fish: 8, prayer: { points: 0, level: 80 } }))).toBe('altar');
    });

    test('a hurt bot with a crowded pack asks for no more fish than its restock takes, so none is due after it', () => {
        const kit = KEEP.filter(k => !/potion|Super|rune$|Coins|gem|staff|key/i.test(k)).slice(0, 12);
        const runes: [string, number][] = [
            ['Law rune', 30],
            ['Air rune', 100],
            ['Water rune', 15],
        ];
        let asked = 0;
        for (const points of [0, 60])
            for (let hp = 5; hp <= 99; hp += 2) {
                const o: Opts = { ...trip, at: [2965, 3378], hp: [hp, 99], prayer: { points, level: 80 } };
                const pack = [...kit, ...runes];
                const before = view({ ...o, pack, fish: 1 });
                if (chosen(chaeldar, before) !== 'restock') continue;
                asked++;
                const { withdraw } = paramsOf(chaeldar, before) as { withdraw: { item: string; count: number }[] };
                const took = foodCount(withdraw);
                const after = view({ ...o, pack, fish: took, last: { phase: 'restock', status: 'done' } });
                expect(['restock', 'topup'], `${points} points, ${hp} HP, ${took} fish`).not.toContain(
                    chosen(chaeldar, after),
                );
            }
        expect(asked).toBeGreaterThan(40);
    });

    test('behind it the fight goes on by the usual minimum', () => {
        expect(chosen(chaeldar, view({ ...trip, at: BEHIND, fish: 4, hp: [5, 99] }))).toBe('fight-sparse');
    });
});
