// The way back for a bot that woke in Lumbridge from a player's kill: 1 Hitpoint and three items (death.rs2). Left to a
// plan it can walk out like that, past Draynor's jail guard, on a fetch the low-HP guard stands down for, or find no phase
// that applies. Read from the state alone, so a restart in the middle goes on: the food it holds, else a bank's, else
// kebabs, else waiting where it stands. The plan runner calls it before a phase is chosen (`wakeUp`), the route before it
// opens the bank (`wakeAtStart`).
import type { BotWorldState } from '../../../sdk/types';
import { bankBeside } from '../../actions/bank';
import { COINS, kebabRoom } from '../../actions/kebab';
import bankTask from '../../tasks/bank';
import eatTask from '../../tasks/eat';
import kebabsTask from '../../tasks/kebabs';
import teleportTask from '../../tasks/teleport';
import waitTask from '../../tasks/wait';
import { bankArea, BANK_STAND_RADIUS, BANKS } from '../banks';
import { bankMemory } from '../bank-memory';
import { embattled, poisonHit } from '../calm';
import { poisonOnlyBelieved } from '../poison';
import { NEAR_RESPAWN, RESPAWN } from '../deaths';
import { escapeSpell } from '../epilogue/teleport-out';
import { KEBAB_HEAL } from '../food';
import { diedSince, findFood } from '../interrupts';
import { type Phase, phase } from '../plan';
import type { TaskDef, TaskResult } from '../task';
import { LOW_HP_FRACTION } from '../threat';
import { countItems, INVENTORY_SLOTS } from '../util';
import { type Counts, healStep, TARGET_FRACTION } from '../vitals';
import { bodyOf, larderOf } from './feed';
import { endApart, runPhase } from './phase-run';
import { bankRecord, observe, type PlanRun, stateOrNull } from './run';
import { type WakeMemory, wakeMemory } from './wake-memory';

/** The name its runs have in the plan's log; no summary. */
export const WAKE_PHASE = 'wake';
/** Under this share of its Hitpoints a bot on the cure's ground is taken for one that woke hurt. */
const WOKEN_FRACTION = 0.25;
/** A new account's Hitpoints: it is never taken for one, as no player can reach it where it plays. */
const NEW_ACCOUNT_HP = 10;
/** Kinds of item a player's kill leaves: the three worth most, four with Protect Item. */
const KEPT_KINDS = 4;
/** The highest combat level a Dark wizard (level 20) on the walk to Varrock West still attacks. */
const WALK_COMBAT = 40;
/** Al Kharid's toll gate. */
const TOLL = 10;
/** Steps one cure takes at most, before it lets the plan have the bot. */
const MAX_STEPS = 30;

/** The ground the cure's own walks cross, so that a restart in the middle of one goes on: [x, z] corners. */
const WALKS: readonly (readonly (readonly [number, number])[])[] = [
    // to Varrock West
    [
        [RESPAWN.x, RESPAWN.z],
        [3233, 3242],
        [3240, 3262],
        [3240, 3302],
        [3209, 3338],
        [3212, 3403],
        [3185, 3436],
    ],
    // to the Kebab seller
    [
        [RESPAWN.x, RESPAWN.z],
        [3253, 3225],
        [3268, 3205],
        [3280, 3183],
        [3273, 3180],
    ],
];
/** Tiles off a walk that are still on it. */
const WALK_WIDTH = 12;
const EDGEVILLE = [3094, 3492] as const;
const AL_KHARID = [3269, 3167] as const;
const VARROCK_WEST = BANKS.find(b => b.id === 'bank:varrock-west-bank:0')!;

function offSegment(x: number, z: number, [ax, az]: readonly [number, number], [bx, bz]: readonly [number, number]) {
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.max(Math.abs(x - ax - t * dx), Math.abs(z - az - t * dz));
}

function onCureGround({ worldX: x, worldZ: z, level }: NonNullable<BotWorldState['player']>): boolean {
    if (level !== 0) return false;
    const near = ([px, pz]: readonly [number, number]) => Math.max(Math.abs(x - px), Math.abs(z - pz)) <= NEAR_RESPAWN;
    return (
        near([RESPAWN.x, RESPAWN.z]) ||
        near(EDGEVILLE) ||
        near(AL_KHARID) ||
        WALKS.some(way => way.slice(1).some((to, i) => offSegment(x, z, way[i]!, to) <= WALK_WIDTH))
    );
}

/**
 * A poison this client has seen. One only believed from the record does not count: a death clears it (death.rs2), and a
 * process that did not see the death believes it still.
 */
const poisoned = (s: BotWorldState): boolean => poisonHit(s) > 0 && !poisonOnlyBelieved(s);

/** Whether the bot is one the cure takes up: hurt, stripped, unmolested, on the cure's ground. */
export function woken(s: BotWorldState): boolean {
    const p = s.player;
    return (
        !!p &&
        p.maxHp > NEW_ACCOUNT_HP &&
        p.hp > 0 &&
        p.hp < p.maxHp * WOKEN_FRACTION &&
        !embattled(s) &&
        !poisoned(s) &&
        // the coins it fetched for the toll are not what the kill left: a restart takes it up again with them
        new Set(s.inventory.flatMap(i => (COINS.test(i.name) ? [] : [i.name]))).size <= KEPT_KINDS &&
        onCureGround(p)
    );
}

export interface WakeStep {
    key: string;
    task: TaskDef<any, any>;
    params: unknown;
}

function over(memo: WakeMemory, givenUp: boolean): null {
    Object.assign(memo, wakeMemory(), { givenUp });
    return null;
}

/**
 * The next thing to do for a woken bot, null when there is none. `bank` is the bank as last seen (null: never), `reserve`
 * the food that must be left for what the plan needs.
 */
export function wakeStep(s: BotWorldState, bank: Counts | null, reserve: Counts, memo: WakeMemory): WakeStep | null {
    const p = s.player;
    if (!p) return null;
    if (memo.givenUp && p.hp >= p.maxHp * WOKEN_FRACTION) memo.givenUp = false;
    if (memo.givenUp) return null;
    if (!memo.curing && !woken(s)) return null;
    // a fight is the guards', and poison is not what a kill leaves
    if (embattled(s) || poisoned(s)) return over(memo, false);
    const goal = Math.ceil(p.maxHp * TARGET_FRACTION);
    if (p.hp >= goal) return over(memo, false);
    if (memo.steps >= MAX_STEPS) return over(memo, true);
    memo.curing = true;

    const step = (key: string, task: TaskDef<any, any>, params: unknown): WakeStep | null =>
        memo.failed.has(key) ? null : { key, task, params };
    const held = findFood(s);
    const eat = held && step(`eat ${held.name}`, eatTask, { food: held.name, to: TARGET_FRACTION, beforeGuard: true });
    if (eat) return eat;

    const beside = bankBeside(s, BANK_STAND_RADIUS);
    const coins = countItems(s, COINS);
    const walks = s.player!.combatLevel > WALK_COMBAT;
    const banks = beside || walks;
    const area = beside ? undefined : bankArea(VARROCK_WEST);
    const names = [...new Set(s.inventory.map(i => i.name))];
    const free = INVENTORY_SLOTS - s.inventory.length;
    if (!beside && !walks && escapeSpell(s, ['varrock'])) {
        const cast = step('teleport', teleportTask, { spell: 'varrock' });
        if (cast) return cast;
    }
    if (banks) {
        // only what fills slot upon slot: a tool stays, as the next plan may not fetch it again
        const single = names.filter(n => s.inventory.filter(i => i.name === n).length === 1);
        const keep = ['Coins', ...single];
        const emptied = free === 0 && step('room', bankTask, { depositAllExcept: keep, toRead: true, area });
        if (emptied) return emptied;
        const read = !bank && step('read', bankTask, { toRead: true, depositAllExcept: names, area });
        if (read) return read;
    }
    if (bank && banks) {
        const body = bodyOf(s, bank);
        const next = healStep(body, { reserve, keepPack: false }, body.pack);
        if (next.do === 'withdraw') {
            const leave = reserve.get(next.name) ?? 0;
            const withdraw = [{ item: next.name, count: next.count, upTo: true, ...(leave > 0 && { leave }) }];
            const fetch = step('food', bankTask, { withdraw, toEat: true, area });
            if (fetch) return fetch;
        }
        const price = TOLL + Math.ceil((goal - p.hp) / KEBAB_HEAL) + 1;
        const banked = bank.get('Coins') ?? 0;
        if (coins < price && banked > 0) {
            const withdraw = [{ item: 'Coins', count: Math.min(price - coins, banked), upTo: true }];
            const purse = step('coins', bankTask, { withdraw, area });
            if (purse) return purse;
        }
    }
    // without the toll the long way round passes a Bear: only a bot that may walk takes it
    if (coins > (walks ? 0 : TOLL) && kebabRoom(s) > 0) {
        const buy = step('kebabs', kebabsTask, {});
        if (buy) return buy;
    }
    // the low-HP guard rests in it, and it ends once that is through
    if (p.hp < p.maxHp * LOW_HP_FRACTION) {
        const rest = step('wait', waitTask, { ticks: 1 });
        if (rest) return rest;
        return over(memo, true);
    }
    return over(memo, false);
}

const mark = (s: BotWorldState) =>
    JSON.stringify([s.player?.hp, s.player?.worldX, s.player?.worldZ, s.inventory.map(i => [i.name, i.count])]);

/** Notes how a step went: one that failed, or left everything as it was, is not taken again. */
function took(memo: WakeMemory, { key }: WakeStep, result: TaskResult, before: string, after: BotWorldState | null) {
    memo.steps++;
    if (result.status !== 'done' || (after && mark(after) === before)) memo.failed.add(key);
}

/** One step of the cure inside a plan; whether it ran one and the plan must look again. */
export async function wakeUp(
    run: PlanRun,
    stopOf: (helper: Phase) => { now: () => number; planStop(s: BotWorldState): string | null },
): Promise<boolean> {
    const s = stateOrNull(run);
    if (!s?.player || run.holdsDialog || diedSince(s, run.first.tick)) return false;
    // a healthy bot costs a look and no more: the plan's needs are not even asked
    if (!run.wake.curing && !run.wake.givenUp && !woken(s)) return false;
    const bank = bankRecord(run) ? run.bankSeen.counts() : null;
    const reserve = larderOf(run, s, bodyOf(s, bank)).reserve;
    const curing = run.wake.curing;
    const step = wakeStep(s, bank, reserve, run.wake);
    if (!step) return false;
    if (!curing) {
        run.ran.add('woke hurt');
        run.say(`${s.player.hp}/${s.player.maxHp} HP and stripped: getting fit before any phase`);
        run.emit({ type: 'wake', hp: s.player.hp, maxHp: s.player.maxHp });
    }
    const helper = phase(step.task, step.params as never, { name: WAKE_PHASE });
    const stop = stopOf(helper);
    let stopped = false;
    const before = mark(s);
    const ended = await runPhase(
        run,
        helper,
        { params: () => step.params, state: s },
        {
            now: stop.now,
            externalStop: state => {
                const reason = stop.planStop(observe(run, state));
                stopped = reason !== null;
                return reason;
            },
            // waited out here, a fight is lost with the food at hand
            handsOver: () => true,
        },
    );
    endApart(run, WAKE_PHASE, ended);
    took(run.wake, step, ended.result, before, stateOrNull(run));
    return !stopped;
}

type WakeHost = Parameters<typeof wakeAtStart>[0];
/** Ticks of one wait, so a stop or an attack is not long unheard. */
const REST_STEP = 100;

/**
 * A wait in the game for a player's mark to run down, beside a bank and not where the last leg ended; false where the bot
 * did not get there, or a wait did not end quietly: no other one is begun.
 */
export async function restBeside(host: WakeHost, ticks: number): Promise<boolean> {
    await wakeAtStart(host);
    const quiet = async (task: TaskDef<any, any>, params: unknown) => {
        const result = await host.play(task, params, () => {});
        const s = host.state();
        return result.status === 'done' && !!s && !embattled(s);
    };
    // nothing is put in or taken out: the walk there is all
    const carried = host.state()?.inventory.map(i => i.name) ?? [];
    if (!(await quiet(bankTask, { toRead: true, depositAllExcept: carried }))) return false;
    for (let left = ticks; left > 0 && !host.stopping(); left -= REST_STEP)
        if (!(await quiet(waitTask, { ticks: Math.min(left, REST_STEP) }))) return false;
    return true;
}

/** The whole cure outside a plan, before the route opens its bank at a start. */
export async function wakeAtStart(host: {
    state(): BotWorldState | null;
    /** The bank as the route already knows it, if it does. */
    bank: Counts | null;
    /** The food that must be left. */
    reserve?(s: BotWorldState): Counts;
    play(task: TaskDef<any, any>, params: unknown, observe: (s: BotWorldState) => void): Promise<TaskResult>;
    stopping(): boolean;
}): Promise<void> {
    const memo = wakeMemory();
    const seen = bankMemory();
    let bank = host.bank;
    const notes = (s: BotWorldState) => {
        seen.observe(s);
        bank = seen.counts() ?? bank;
    };
    while (!host.stopping()) {
        const s = host.state();
        const step = s && wakeStep(s, bank, host.reserve?.(s) ?? new Map(), memo);
        if (!step) return;
        const before = mark(s);
        const result = await host.play(step.task, step.params, notes);
        const after = host.state();
        // the route's `--until`, the only stop these runs are given
        if (result.reason.startsWith('reached ') || (after && diedSince(after, s.tick))) return;
        took(memo, step, result, before, after);
    }
}
