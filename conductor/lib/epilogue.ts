// The end-of-run safety step: a run that ends with the bot under attack or poisoned (any status, `done` included: a
// plan that reaches its time limit mid-fight) must not leave it defenceless. Nothing runs once the process exits, so the
// low-HP and death guards stop with it and a fight the run left open goes on unwatched.
//
// It runs from run-task.ts after the plan or task has its result, under no guards and no stops, bounded by
// EPILOGUE_TICKS (a done route leg that has a next one, and the first SIGTERM or SIGHUP, get SIGNAL_EPILOGUE_TICKS),
// plus a logout wait past it when the bot is to be left, and only adds an `epilogue` to the RESULT: the run's status
// and reason are the run's own.
//
// What it tries, in order, is the list of moves in epilogue/keep-alive.ts: eat, pray, wait out the last hits, teleport,
// hold a fight of its own that it is winning, else get away (epilogue/ways-out.ts), never deeper into the Wilderness,
// and stand its ground where that fails. It never attacks, picks nothing up, and does nothing at all when the bot is
// neither under attack nor poisoned, nor (with `leave`) standing where it may be attacked. A run with a full budget
// goes on past it while still hit with food held, for as long again (`overtimeTicks`), and teleports when the food or
// that time runs out. A death earlier in the run (runStartTick) ends it `died` at once, the state shown being a
// respawn, unless a bot to be left is in danger again.
//
// A poisoned bot (lib/poison.ts) is not safe once nothing attacks it: the poison goes on taking HP with nothing
// watching. So a run that ends poisoned gets the epilogue too, whatever its HP and food. It drinks a held antipoison
// and eats while HP is low. With neither food nor antipoison it walks to a bank within BANK_REACH (teleporting toward
// one when there is none in reach) for both; if something still attacks such a bot it teleports at once. Ends
// `poisoned` when it is still poisoned, food held or not.
//
// Where nothing is to take over (`leave`: run-task.ts gives it for every end but a route leg with a next one), being out
// of combat is not enough. A spot within reach of a monster that attacks on sight, near where one attacked during the
// run, or in the Wilderness (lib/exposure.ts) is not one to leave a bot in: the epilogue logs it out instead, which no
// monster can follow. It holds no fight there, not even the bot's own. The server refuses a logout for
// LOGOUT_COMBAT_TICKS after a hit, so it first gets clear (walking on, past the leg cap, or teleporting when it cannot
// shake the fight), eating as above, and presses the button again until the client is gone; a bot that got clear
// shortly before the budget ran out is waited on past it. A bot logged out needs its client started again before the
// next run.
import type { BotWorldState } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import type { Pathfinder } from '../actions/paths';
import { setPrayer } from '../actions/prayer';
import { type Driver, interpret } from '../core/interpret';
import { log, type Op, wait } from '../core/op';
import { deadSince, KeepAlive } from './epilogue/keep-alive';
import { LOGOUT_OVERTIME_TICKS, LogoutWatch } from './epilogue/logout';
import type { SafeSpot } from './epilogue/safe-spot';
import type { Hunters } from './exposure';
import { diedSince, inFight } from './interrupts';
import { playerAttack } from './player-guard';
import { isPoisoned } from './poison';
import type { TaskResult } from './task';
import { errMessage, TICK_MS } from './util';
import type { WalkWorld } from './walk-graph';

/**
 * The whole epilogue's budget: 60 s of game time (a run that did not finish, or any run whose bot is to be left). A
 * logout may be waited for past it (LOGOUT_OVERTIME_TICKS), and a bot still hit with food held gets it again.
 */
export const EPILOGUE_TICKS = Math.ceil(60_000 / TICK_MS);
/** The budget when the process is being killed (SIGTERM, SIGHUP) and for a done route leg with a next one: 20 s. */
export const SIGNAL_EPILOGUE_TICKS = Math.ceil(20_000 / TICK_MS);
/**
 * Ticks past the budget before the interpreter cancels whatever op is running: the logout overtime, and an op that
 * began inside the budget.
 */
export const EPILOGUE_GRACE_TICKS = LOGOUT_OVERTIME_TICKS + 4;
/**
 * Ticks more a killed run's bot holds out beside a foe, with food or a logout in sight, and all it may take then. Whoever stops the
 * run kills it after a while: Epilogues.killWallMs keeps this within what the supervisor gives (supervise.ts STOP_GRACE_MS).
 */
export const HOLD_OUT_TICKS = 32;
export const KILL_EPILOGUE_TICKS = SIGNAL_EPILOGUE_TICKS + HOLD_OUT_TICKS + EPILOGUE_GRACE_TICKS;
/** A result whose reason says the client is gone: nothing to act through. */
const CLIENT_GONE = /client stopped publishing|the SDK disconnected|no world state from client/i;

/**
 * Why the epilogue stopped, one of:
 * - `safe`: not under attack at the last state read (not fighting, and no hit for RECENT_HIT_TICKS). A chaser outside
 *   attack reach that has not hit yet counts, so `safe` is not proof the chase is over. The epilogue also runs for
 *   `stopped` runs (an `--until` stop mid-fight), holding or defending up to its budget, deliberately. It cannot set
 *   auto-retaliate (no op for it). Ranged or fire attackers (Elvarg's dragonfire) are not solved by walking:
 *   eating or teleporting is the defence. With `leave` it also means nothing near says the bot may be attacked there;
 * - `logged out`: the bot was logged out, so it is safe and its client must be started again;
 * - `exposed`: out of combat in a spot it may be attacked in (lib/exposure.ts), and no logout took;
 * - `timeout`: still under attack when the budget (EPILOGUE_TICKS and its overtime, or SIGNAL_EPILOGUE_TICKS) ran out;
 * - `poisoned`: not under attack, but still poisoned: no antipoison drunk (see the file comment);
 * - `died`: the bot died during it, or earlier in the run (the respawn clears combat, so this is not `safe`);
 * - `no player in state`: the client published no player;
 * - `out of time`: the interpreter cancelled it past the budget, its overtime and EPILOGUE_GRACE_TICKS;
 * - `cut short`: it was aborted by something else (the reason is in `cutShort`).
 */
export type EpilogueEnd =
    | 'safe'
    | 'logged out'
    | 'exposed'
    | 'poisoned'
    | 'timeout'
    | 'died'
    | 'no player in state'
    | 'out of time'
    | 'cut short';

/** Given when nothing takes the bot over once the epilogue ends. */
export interface Leave {
    /** Why the bot cannot be left standing as the state shows it (lib/exposure.ts exposedBy); null when it can. */
    exposed(s: BotWorldState): string | null;
    /** What attacks on sight; default the server content's (lib/exposure.ts contentHunters). */
    hunters?: Hunters;
    /** Called at the first press of the logout button: from here the client may vanish. */
    loggingOut?(): void;
    /** Whether the client has left the game, when the state no longer says (the lite client just stops). */
    gone?(): boolean;
    /** The run holds its dialog open for a next one (`TaskResult.holdsDialog`): left so while the bot is left alone. */
    holdsDialog?: boolean;
}

/** What the bot needs looking after for, as `s` shows it; null for nothing. */
export const troubleOf = (s: BotWorldState, leave: Leave | undefined, poisonSeen: number | null): string | null =>
    inFight(s) ? 'under attack' : isPoisoned(s, poisonSeen) ? 'poisoned' : (leave?.exposed(s) ?? null);

/** Ticks a held dialog is watched for a hit before it is left open: longer than an NPC's slowest swing. */
export const HELD_DIALOG_WATCH_TICKS = 8;

/**
 * Whether the held dialog may be left as it is: still open after HELD_DIALOG_WATCH_TICKS with no new hit, no poison and
 * nothing that would attack the bot there. The fight that opened it still reads as one (Sir Mordred faces the bot and
 * the combat timer runs), and every eat, walk or click would close it.
 */
function* leftAlone(ctx: ActionContext, leave: Leave, poisonSeen: number | null): Op<boolean> {
    const hitAt = ctx.state().player?.combat.lastDamageTick;
    const troubled = (s: BotWorldState) =>
        !s.dialog.isOpen ||
        s.player?.combat.lastDamageTick !== hitAt ||
        isPoisoned(s, poisonSeen) ||
        !!leave.exposed(s);
    return !troubled((yield* wait('held dialog', troubled, HELD_DIALOG_WATCH_TICKS)).state);
}

export interface Epilogue {
    /**
     * What it did, in order: `ate`, `walked`, `teleported <town>`, `drank antipoison`, `deposited <item>`,
     * `withdrew <item>`, repeats as `ate x2`; `retaliate off` once when auto-retaliate was off while the bot was under
     * attack. Empty when nothing worked.
     */
    actions: string[];
    ended: EpilogueEnd;
    /** Free text for `ended: 'cut short'`; absent otherwise. */
    cutShort?: string;
    hpBefore: number | null;
    hpAfter: number | null;
    maxHp: number | null;
    inCombat: boolean | null;
    ticks: number;
}

/** How a bot stands at the end of an epilogue; nulls where the state cannot be read. */
const standing = (s: BotWorldState | null): Pick<Epilogue, 'hpAfter' | 'maxHp' | 'inCombat'> => ({
    hpAfter: s?.player?.hp ?? null,
    maxHp: s?.player?.maxHp ?? null,
    inCombat: s?.player?.combat.inCombat ?? null,
});

/**
 * Whether a result is one the epilogue follows: any run, `done` included, unless the client is gone. The epilogue
 * itself does nothing when the bot is neither under attack nor poisoned (nor, when `leaving`, exposed), so a done run
 * out of combat in a safe spot is untouched. Nor
 * does it follow a run that holds its dialog (`holdsDialog`), even under attack: every eat, walk or click would close
 * or answer the dialog the task chose to stop on, and the next phase is the one that answers it. The cost: a bot still
 * under attack or poisoned gets no help after the hold; the engine holds only above its HP floor, checked once at the
 * run's end. A bot with nothing to take it over (`leaving`) is looked after even so: safety outranks the dialog, and in a
 * safe spot the epilogue touches nothing, and it leaves the dialog open while nothing hits the bot (`Leave.holdsDialog`).
 */
export const needsEpilogue = (r: Pick<TaskResult, 'status' | 'reason' | 'holdsDialog'>, leaving = false): boolean =>
    (leaving || !r.holdsDialog) && !CLIENT_GONE.test(r.reason);

/** `ate, ate, walked, walked` -> `ate x2, walked x2`. */
function collapse(actions: string[]): string[] {
    const out: string[] = [];
    let n = 0;
    for (let i = 0; i < actions.length; i++) {
        n++;
        if (actions[i + 1] !== actions[i]) {
            out.push(n > 1 ? `${actions[i]} x${n}` : actions[i]!);
            n = 0;
        }
    }
    return out;
}

/** What the generator has done so far, shared with its caller so a cut-short result keeps it. */
interface EpilogueProgress {
    actions: string[];
    hpBefore: number | null;
}

export interface EpilogueOptions {
    /** Where the bot last stood out of combat. */
    safe?: SafeSpot | null;
    /** Ticks it has, from its first state. Default EPILOGUE_TICKS. An eat or a cast may finish a few past them. */
    budgetTicks?: number;
    /** Ticks past the budget it goes on while still hit with food held. */
    overtimeTicks?: number;
    /** The tick the run began: a death since then means the state shown is a respawn. */
    runStartTick?: number;
    /** The last poisoning the run saw (safeSpotTracker), which the latest messages may no longer hold. */
    poisonSeen?: number | null;
    leave?: Leave;
    /** The run's own eat line, a fraction of max HP: eaten at below it too while the bot is hit. */
    eatBelow?: number;
    /** The last prayer clicks of the run before, which may still be landing, and their tick. */
    landing?: readonly { name: string; at: number }[];
    /**
     * `disengage`: it stands and fights only until it has been below the eat line, or an attacker has outlevelled it;
     * from then on it keeps walking, past the leg cap.
     */
    cautiousHold?: boolean;
    /** Protection prayers it was handed on, by a `disengage`'s plan or the run before it: to switch off as its own. */
    prayed?: readonly string[];
    /** Ticks more than the logout's wait it holds out past its budget beside a foe (HOLD_OUT_TICKS). */
    holdOutTicks?: number;
    /** Shown every state by the caller; default its own, which sees those it asks about. */
    logout?: LogoutWatch;
    /** Filled as it goes, for a caller that cuts it short. */
    progress?: EpilogueProgress;
}

/**
 * The epilogue as an op. Null when there was nothing to do: the bot is neither under attack
 * nor poisoned, nor (with `leave`) exposed, or a held dialog (`leave.holdsDialog`) is left
 * open because nothing hits the bot over HELD_DIALOG_WATCH_TICKS, whatever the fight flag says.
 */
export function* epilogue(ctx: ActionContext, o: EpilogueOptions = {}): Op<Epilogue | null> {
    const { leave, runStartTick, poisonSeen = null, progress = { actions: [], hpBefore: null } } = o;
    const { actions } = progress;
    const first = ctx.state();
    if (!first.player || !first.inGame) return null;
    const startTick = first.tick;
    const exposed = (s: BotWorldState) => leave?.exposed(s) ?? null;
    // The bot died during the run (the death guard ended it): what the state shows now is the respawn, whose combat
    // flag and full HP say nothing about a fight. Nothing to defend.
    // A bot that went back into danger since is looked after all the same; the tick after the death it cannot have, but
    // still shows the fatal fight's flag.
    if (
        runStartTick !== undefined &&
        diedSince(first, runStartTick) &&
        (diedSince(first, startTick - 1) || !(leave && (exposed(first) || inFight(first))))
    )
        return { actions: [], ended: 'died', hpBefore: first.player.hp, ...standing(first), ticks: 0 };
    if (leave?.holdsDialog && (yield* leftAlone(ctx, leave, poisonSeen))) {
        yield* log('epilogue: skipped: nothing hits the bot, so the dialog held for the next phase is left open');
        return null;
    }
    // The held-dialog watch takes ticks: a hit or a hunter may have arrived during it.
    const now = ctx.state();
    if (!now.player || !now.inGame) return null;
    const attack = playerAttack(ctx);
    for (const c of o.landing ?? []) if (c.at <= now.tick) attack.clicked(c.at);
    const trouble = troubleOf(now, leave, poisonSeen);
    const { hp: hpBefore, maxHp } = now.player;
    if (!trouble && !attack.on(now)) {
        if (leave) {
            yield* log(`epilogue: nothing to do at tick ${now.tick} (hp ${hpBefore}/${maxHp})`);
            // What made the run leave them on is gone since.
            for (const name of o.prayed ?? []) yield* setPrayer(ctx, name, false);
        }
        return null;
    }
    progress.hpBefore = hpBefore;
    const bot = new KeepAlive(ctx, { ...o, actions, budgetTicks: o.budgetTicks ?? EPILOGUE_TICKS }, now, startTick);
    yield* log(`epilogue: bot ${trouble} at the end of the run (hp ${hpBefore}/${maxHp}); keeping it alive`);
    const ended = yield* bot.play(now);
    const last = ctx.state();
    return { actions: collapse(actions), ended, hpBefore, ...standing(last), ticks: last.tick - startTick };
}

/**
 * Runs the epilogue on `driver` (no guards, no stops), at most `budgetTicks` (default EPILOGUE_TICKS; as long again while still hit
 * with food held) plus the grace. Never throws: a driver that fails (the client gone) gives null, with the error logged.
 */
export async function runEpilogue(
    driver: Driver,
    opts: Pick<
        EpilogueOptions,
        'safe' | 'budgetTicks' | 'runStartTick' | 'leave' | 'eatBelow' | 'landing' | 'prayed'
    > & {
        pathfinder?: Pathfinder;
        walkWorld?: WalkWorld;
        /** EpilogueOptions.poisonSeen */
        poisonedAt?: number | null;
    } = {},
): Promise<Epilogue | null> {
    let startTick: number;
    try {
        startTick = driver.state().tick;
    } catch {
        return null;
    }
    const { pathfinder, walkWorld, poisonedAt, ...rest } = opts;
    const ctx: ActionContext = {
        state: () => driver.state(),
        // no engine here: its own budget bounds it
        stepTicksLeft: () => undefined,
        noteBank: note => driver.noteBank(note),
        robbed: owner => driver.robbed(owner),
        ...(pathfinder && { pathfinder }),
        ...(walkWorld && { walkWorld }),
    };
    const progress: EpilogueProgress = { actions: [], hpBefore: null };
    // What a logged-out client leaves behind: the driver stops ticking (run-task.ts closes it once the bot is gone).
    let loggingOut = false;
    const leave = opts.leave && {
        ...opts.leave,
        loggingOut: () => {
            loggingOut = true;
            opts.leave!.loggingOut?.();
        },
    };
    const hasLeft = () => loggingOut && !!opts.leave?.gone?.();
    /** The result of one that did not come to its own end. */
    const cutShort = (s: BotWorldState | null, how: 'out of time' | 'cut short', why?: string): Epilogue => {
        const ended = hasLeft() ? 'logged out' : s && deadSince(s, startTick) ? 'died' : how;
        return {
            actions: collapse(progress.actions),
            ended,
            ...(why !== undefined && ended === 'cut short' && { cutShort: why }),
            hpBefore: progress.hpBefore,
            ...standing(s),
            ticks: s ? s.tick - startTick : 0,
        };
    };
    const budgetTicks = opts.budgetTicks ?? EPILOGUE_TICKS;
    // Not for a killed run or a leg with a next one.
    const overtimeTicks = budgetTicks >= EPILOGUE_TICKS ? budgetTicks : 0;
    const holdOutTicks = leave && budgetTicks < EPILOGUE_TICKS ? HOLD_OUT_TICKS : 0;
    const logout = new LogoutWatch(s => isPoisoned(s, poisonedAt));
    try {
        const r = await interpret(
            epilogue(ctx, {
                ...rest,
                budgetTicks,
                overtimeTicks,
                holdOutTicks,
                logout,
                poisonSeen: poisonedAt,
                leave,
                progress,
            }),
            {
                driver,
                onTick: s => {
                    logout.observe(s);
                    const all = budgetTicks + overtimeTicks + holdOutTicks + EPILOGUE_GRACE_TICKS;
                    return s.tick - startTick > all ? 'epilogue out of time' : null;
                },
            },
        );
        if (r.kind === 'returned') return r.value;
        return r.kind === 'cancelled'
            ? cutShort(driver.state(), 'out of time')
            : cutShort(driver.state(), 'cut short', `aborted by ${r.by}`);
    } catch (e) {
        try {
            // A client that left the game under it is the logout working, not a failure.
            // A closed driver is a deliberate cut (a kill, or the wall), not a failure.
            if (!hasLeft())
                driver.log(errMessage(e) === 'driver closed' ? 'epilogue cut' : `epilogue failed: ${errMessage(e)}`);
        } catch {
            // The log is best effort.
        }
        // Keep what it did before the driver failed.
        if (progress.actions.length === 0 && progress.hpBefore === null) return null;
        let s: BotWorldState | null = null;
        try {
            s = driver.state();
        } catch {
            // State unreadable: the hp fields stay null.
        }
        return cutShort(s, 'cut short', errMessage(e));
    }
}

/** One line for the console: what it did, why it ended, where the bot stands. */
export const epilogueSummary = (e: Epilogue): string =>
    `epilogue: ${e.actions.join(', ') || 'nothing done'} (${e.ended}${e.cutShort ? `: ${e.cutShort}` : ''})${e.ended === 'timeout' && e.inCombat ? ' GAVE UP STILL UNDER ATTACK,' : ','} hp ${e.hpAfter}/${e.maxHp}, inCombat ${e.inCombat}${e.ended === 'logged out' ? '; THE BOT IS LOGGED OUT: start its client before the next run' : ''}`;

/**
 * The run's result with its epilogue: status, reason, duration and XP are the run's own; the final position, HP and
 * combat state are the bot's now (`state`), after the epilogue moved, healed or teleported it.
 */
export function withEpilogueResult(result: TaskResult, ep: Epilogue, state: BotWorldState | null): TaskResult {
    const p = state?.player;
    return {
        ...result,
        epilogue: ep,
        ...(p && {
            finalPos: { x: p.worldX, z: p.worldZ, level: p.level },
            hp: { current: p.hp, max: p.maxHp },
            inCombat: p.combat.inCombat,
        }),
    };
}
