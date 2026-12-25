// Guards every task runs under, so no task has to handle death, low HP, the Wilderness, blocking
// dialogs or leftover modals itself. The engine checks them at every tick of a generator step's waits
// and between steps for every task; a task opts out of one with `allow`, and adds its own with `guards`.
import type { BotWorldState } from '../../sdk/types';
import { ATTACK_OPTION } from '../actions/attack';
import type { ActionContext } from '../actions/context';
import { pageOf } from '../actions/dialog';
import { clearStrayChoice, closableInterface, dismiss, isSkillMenu } from '../actions/dismiss';
import { EAT_ATTEMPT_TICKS, eat, eatDelayLeft } from '../actions/eat';
import { setAutoRetaliate } from '../actions/retaliate';
import type { GuardOutcome } from '../core/interpret';
import { log, type Op, ticks } from '../core/op';
import { feeds, isQuestMeal, nextBite } from './food';
import { DEATH_MESSAGE, lastSystemMessage, poisonedAt, poisonOnly } from './poison';
import {
    attackable,
    facesListedPlayer,
    facingPlayer,
    hpMissing,
    isLowHp,
    PLAYER_TARGET_OFFSET,
    UNATTACKABLE_HITTERS,
} from './threat';
import { isInWilderness, standsInWilderness } from './wilderness';

type InventoryItem = BotWorldState['inventory'][number];

export { facingPlayer, PLAYER_TARGET_OFFSET };

/** The bot died on or after `tick`: the server's death message is among the game messages. */
export const diedSince = (s: BotWorldState, tick: number): boolean =>
    lastSystemMessage(s.gameMessages, DEATH_MESSAGE) >= tick;
/** How many of the latest game messages go into a death reason. */
const DEATH_REASON_MESSAGES = 3;

/** Eats (or failed eats) within one low-HP episode before the run gives up. */
const MAX_EATS_PER_EPISODE = 8;
/** Eats re-sent within one low-HP episode after the server ignored one while the player was held. */
const MAX_HELD_RETRIES = 3;
/** Eats re-sent when one under fire, or right after another, showed no effect; not counted against MAX_EATS_PER_EPISODE. */
const MAX_FIRE_RETRIES = 3;
/** Eats re-sent after the client refused the send (a slot the last eat just emptied, seen through a lagging state), each after a tick for the state to catch up. */
const MAX_REFUSED_RETRIES = 2;
/** Eats under fire after which the guard gives up if HP is no higher than when the episode began: the attackers out-damage the food, so standing to eat only feeds them. */
const FIRE_EAT_NO_GAIN_LIMIT = 3;
/** Ticks the guard waits for a hold (obstacle script, forced walk) to end before it re-sends the eat. */
const HOLD_WAIT_TICKS = 20;
/** Ticks waited per slice while regenerating HP with nothing to eat. */
const REGEN_SLICE_TICKS = 5;
/**
 * Ticks of regeneration waiting without a single HP gained before giving up. Natural regeneration is about 1 HP per
 * 100 game ticks, so this is several gains' worth; the count restarts at each HP gained, so a bot climbing back to the
 * eat line (which can take over 500 ticks from half of max) is never failed while it regenerates.
 */
const REGEN_CAP_TICKS = 500;
/**
 * The run fails on the dialog guard's Nth consecutive stuck pass (stuckRuns) within one episode: a pass that does not
 * clear the dialog; one that moves it on to another page resets the count.
 */
const DIALOG_STUCK_LIMIT = 6;
/** Ticks one fight with an attacker the state does not name may last while the bot waits for auto-retaliate. */
export const UNKNOWN_ATTACKER_TICK_LIMIT = 40;
/** The unknown-attacker wait fails once the bot lost this much hp. */
export const UNKNOWN_ATTACKER_HP_LOSS = 3;
/** A named fight fails when neither the bot's hp nor the attacker's health percent changed for this many ticks. */
export const NO_PROGRESS_TICKS = 60;
/** The under-attack guard's behaviour in plain words, for the descriptions of the tasks that install it. */
export const UNDER_ATTACK_NOTE =
    `When something attacks the bot, the task stops work and lets auto-retaliate finish the fight, then carries on, starting its current step again. ` +
    `It fails at once if auto-retaliate will not turn on or the attacker outlevels the bot. ` +
    `A named attacker fails it only after ${NO_PROGRESS_TICKS} ticks with no HP change on either side; ` +
    `an unknown attacker (a player, a ranged hit) after ${UNKNOWN_ATTACKER_TICK_LIMIT} ticks, or sooner once ${UNKNOWN_ATTACKER_HP_LOSS} HP is lost.`;
/** A hit this many ticks old still counts as an ongoing attack. */
export const RECENT_HIT_TICKS = 10;
/** An NPC farther than this (tiles) is not the one fighting the bot. */
export const ATTACKER_REACH = 2;
/** The run fails on the interface guard's Nth close within one episode that leaves the interface open. */
const INTERFACE_STUCK_LIMIT = 3;

/** The shared guards (GUARDS); a task's own guards take other names. */
export type GuardName = 'death' | 'wilderness' | 'low-hp' | 'dialog' | 'interface' | 'player-fight' | 'retaliate';
/**
 * The guards a task may turn off: the others protect the account and are always on (`retaliate` stands back for a task
 * that says so with `retaliatesOff`).
 */
export type AllowableGuard = Exclude<GuardName, 'death' | 'wilderness' | 'player-fight' | 'retaliate'>;

/** What a guard knows of the run besides the state it is checking; its ops read the latest state through it. */
export interface GuardRun extends ActionContext {
    /** Game tick the run started at; messages from earlier ticks are not this run's. */
    readonly startTick: number;
    /** Where the bot stood at the start of the previous loop; null without a player. */
    readonly previousPos: { x: number; z: number } | null;
    /** The guards the task turned off for this run. */
    readonly allowed?: readonly string[];
    /** The run may walk into the Wilderness (TaskDef.allowWilderness): auto-retaliate is off for all of it. */
    readonly entersWilderness?: boolean;
}

/**
 * A guard over a run. Its episode lasts from when `when` first holds until the engine next checks it
 * and finds it false; `run` gets that episode's state, so its limits bound one episode, not the run.
 */
export interface TaskGuard<E extends object = object, N extends string = string> {
    /** Unique among a run's guards; logs, step counts and fail reasons show it as `guardLabel(name)`. */
    name: N;
    /** `abort` cancels the running step and then runs; `suspend` runs inside the wait, which carries on. */
    policy: 'abort' | 'suspend';
    /** Also fires inside `uninterruptible` sections. */
    critical?: boolean;
    /** Never waits on a dialog or interface guard, and interrupts their handlers (Guard.urgent). */
    urgent?: boolean;
    /** Off under an urgent guard (Guard.yieldsToUrgent). */
    yieldsToUrgent?: boolean;
    /** It clicks prayers: off while a player attacks, when lib/player-guard.ts is the one sender. */
    clicksPrayer?: boolean;
    /** Fresh state for a new episode. */
    episode(): E;
    /** Pure: the engine calls it often, several times a tick inside waits. */
    when(state: BotWorldState, run: GuardRun): boolean;
    /** Pure: while `when` holds, nothing can be done on this state yet. The step goes on and the episode is kept. */
    waits?(state: BotWorldState): boolean;
    /** Given the state it fired on; returns the outcome directly when nothing needs doing in game. */
    run(state: BotWorldState, run: GuardRun, episode: E): GuardOutcome | Op<GuardOutcome>;
    /** Each code `run` can end the run with, mapped to one sentence on when (TaskDef.outcomes). */
    outcomes?: Record<string, string>;
}

/** The name a guard has in logs, step counts and failure reasons. */
export const guardLabel = (name: string) => `interrupt:${name}`;

/** An inventory item with an Eat option whose bite is worth taking (lib/food.ts `feeds`); Drink items are not food here. */
export const isFood = (item: InventoryItem): boolean =>
    item.optionsWithIndex.some(o => /^eat$/i.test(o.text)) && feeds(item.name);
/** Food items held (`isFood`), counting stacks. */
export const foodCount = (state: BotWorldState): number =>
    state.inventory.filter(isFood).reduce((n, i) => n + i.count, 0);
/** The food to eat in an emergency (lib/food.ts `nextBite`). */
export const findFood = (state: BotWorldState): InventoryItem | undefined =>
    nextBite(
        state.inventory.filter(i => isFood(i) && !isQuestMeal(i.name)),
        hpMissing(state),
    );

const noEpisode = () => ({});

/** Ends the run if the bot died since the task started. */
export const deathGuard: TaskGuard<object, GuardName> = {
    name: 'death',
    policy: 'abort',
    critical: true,
    outcomes: { died: 'The bot died during the run and has respawned.' },
    episode: noEpisode,
    when: (s, run) => diedSince(s, run.startTick),
    run: (s, run) => {
        const p = s.player;
        const recent = s.gameMessages
            .filter(m => m.tick >= run.startTick)
            .slice(-DEATH_REASON_MESSAGES)
            .map(m => m.text);
        const from = run.previousPos ? `died near (${run.previousPos.x},${run.previousPos.z}), ` : 'died, ';
        return {
            fail: `${from}respawned at (${p?.worldX},${p?.worldZ}); last messages: ${recent.join(' | ')}`,
            code: 'died',
        };
    },
};

/** Ends the run if the bot is in the Wilderness, on the surface or in the Edgeville dungeon (PvP, death drops items). */
export const wildernessGuard: TaskGuard<object, GuardName> = {
    name: 'wilderness',
    policy: 'abort',
    critical: true,
    episode: noEpisode,
    when: s => !!s.player && isInWilderness(s.player.level, s.player.worldX, s.player.worldZ),
    run: s => ({ fail: `in the Wilderness at (${s.player?.worldX},${s.player?.worldZ})` }),
};

/** The bot is in combat or took a hit lately: resting for HP here would not be quiet. */
export function underFire(s: BotWorldState): boolean {
    return !!s.player?.combat.inCombat || recentlyHit(s);
}

type Player = NonNullable<BotWorldState['player']>;

/** The player animates, or moved since `before`: a movement script may be holding it. */
function wasHeld(before: Player | null | undefined, now: Player | null | undefined): boolean {
    if (!now) return false;
    if (now.animId !== -1) return true;
    return !!before && (before.worldX !== now.worldX || before.worldZ !== now.worldZ);
}

/**
 * Waits until the player stands still and idle for a tick, at most HOLD_WAIT_TICKS; stops at once if
 * the bot comes under fire, where waiting only costs HP. Returns whether the hold ended.
 */
function* waitHoldEnd(): Op<boolean> {
    let last = yield* ticks(0);
    for (let i = 0; i < HOLD_WAIT_TICKS; i++) {
        const s = yield* ticks(1);
        if (underFire(s)) return false;
        const a = last.player;
        const b = s.player;
        if (b && b.animId === -1 && a && a.worldX === b.worldX && a.worldZ === b.worldZ) return true;
        last = s;
    }
    return false;
}

/** HP is under the eat line; the line rises with attackers only while the bot is under fire (an NPC fighting someone else beside it must not raise it). */
export function lowForAttackers(s: BotWorldState): boolean {
    return isLowHp(s, underFire(s) ? attackers(s).length : 0);
}

/**
 * Health regeneration is a normal server timer: none runs while a box is open, and the dialog and interface guards are
 * off under the low-HP guard. Closes what they would have. A run that allows `dialog` keeps its dialog, but for a
 * level-up box and the unlock page its click opens, which are part of no conversation. Returns why a box it tried to
 * close is still open, or null.
 */
function* closeBoxes(run: GuardRun): Op<string | null> {
    const allowed = run.allowed ?? [];
    const keepsDialog = allowed.includes('dialog');
    if (!keepsDialog) {
        const choice = yield* clearStrayChoice(run);
        if (!choice.ok) return choice.message;
    }
    const r = yield* dismiss(run, {
        modals: !allowed.includes('interface'),
        ...(keepsDialog && { page: levelUpPage }),
    });
    return r.ok ? null : r.message;
}

/** The state now, or with food held the first one on which the server takes an eat (eatDelayLeft). */
function* eatable(run: GuardRun): Op<BotWorldState> {
    const s = run.state();
    return yield* ticks(findFood(s) ? eatDelayLeft(s) : 0);
}

interface LowHpEpisode {
    /** HP when the guard last ran, to tell whether the bot is still losing HP. */
    lastHp: number | null;
    /** HP when the episode's first eat began. */
    startHp: number | null;
    eats: number;
    /** Ticks waited since HP last rose (or since the episode began). */
    regenTicks: number;
    /** Why a box in the way of regeneration would not close. */
    blocked: string | null;
}

/**
 * Eats when HP is low. With nothing to eat it fails the run if the bot is attacked, poisoned or still losing
 * HP, and otherwise waits for HP to regenerate.
 */
export const lowHpGuard: TaskGuard<LowHpEpisode, GuardName> = {
    name: 'low-hp',
    policy: 'abort',
    urgent: true,
    outcomes: {
        'low-hp':
            'The low-HP guard gave up out of fire or with no food: none held in a fight or while HP fell, HP not regenerating, a failed eat, or the eat cap.',
        'losing-fight':
            'The low-HP guard gave up under fire: repeated eats without HP gain, or the eat cap reached; a plan may flee on it.',
    },
    episode: () => ({ lastHp: null, startHp: null, eats: 0, regenTicks: 0, blocked: null }),
    when: s => lowForAttackers(s),
    // The server takes no bite yet: a walk goes on meanwhile rather than stand among what is hitting the bot.
    waits: s => !!findFood(s) && eatDelayLeft(s) > 0,
    *run(_fired, run, episode) {
        // The aborted step's cleanup may have taken ticks since the guard fired: decide on the state now, or, with food,
        // on the first one the server takes an eat on.
        const s = yield* eatable(run);
        if (!lowForAttackers(s)) return;
        const p = s.player;
        const where = `hp ${p?.hp}/${p?.maxHp} at (${p?.worldX},${p?.worldZ})`;
        const hpFell = episode.lastHp !== null && !!p && p.hp < episode.lastHp;
        const hpRose = episode.lastHp !== null && !!p && p.hp > episode.lastHp;
        episode.lastHp = p?.hp ?? null;
        episode.startHp ??= p?.hp ?? null;

        const food = findFood(s);
        if (!food) {
            // The combat flag outlasts a fight, so it is waited out; not with poison, which goes on taking HP.
            const poisoned = p?.combat.inCombat && poisonedAt(s) !== null;
            if (isAttacked(s) || poisoned || hpFell) return { fail: `${where}, no food`, code: 'low-hp' };
            if (hpRose) episode.regenTicks = 0;
            episode.regenTicks += REGEN_SLICE_TICKS;
            if (episode.regenTicks > REGEN_CAP_TICKS) {
                const open = episode.blocked ?? (s.dialog.isOpen ? 'a dialog is open' : null);
                const why = `no HP gained in ${REGEN_CAP_TICKS} ticks${open ? `; ${open}` : ''}`;
                return { fail: `${where} not regenerating: ${why}`, code: 'low-hp' };
            }
            // An eat closes an open box itself; a wait for regeneration has to.
            episode.blocked = yield* closeBoxes(run);
            yield* ticks(REGEN_SLICE_TICKS);
            return;
        }
        if (++episode.eats > MAX_EATS_PER_EPISODE) {
            const fail = `${where} after ${MAX_EATS_PER_EPISODE} eats`;
            return { fail, code: underFire(s) ? 'losing-fight' : 'low-hp' };
        }
        if (
            underFire(s) &&
            episode.eats > FIRE_EAT_NO_GAIN_LIMIT &&
            p &&
            episode.startHp !== null &&
            p.hp <= episode.startHp
        )
            return {
                fail: `${where}: ${episode.eats - 1} eats under fire and HP no higher than the ${episode.startHp} it began at`,
                code: 'losing-fight',
            };
        let eaten = food;
        let from = p;
        // Under fire a dead 13-tick wait is the worst case: try short and send again. The same for a second eat of the
        // episode, and for one after a refused send (client_rejected: the slot was emptied by an eat the state had not
        // shown yet; a tick later it does). Fire that starts during a long wait ends it.
        let quick = episode.eats > 1;
        const bite = (f: InventoryItem) =>
            quick || underFire(run.state()) ? eat(run, f, EAT_ATTEMPT_TICKS) : eat(run, f, undefined, underFire);
        let r = yield* bite(food);
        let ignored = 0;
        let refused = 0;
        let retries = 0;
        while (!r.ok) {
            const seen = run.state();
            if (r.reason === 'send-failed' && refused < MAX_REFUSED_RETRIES) {
                refused++;
                quick = true;
                yield* ticks(1);
            } else if (r.reason !== 'timeout' || !lowForAttackers(seen)) break;
            else if ((quick || underFire(seen)) && ignored < MAX_FIRE_RETRIES) ignored++;
            // The server ignores an eat while a movement script holds the player (an agility obstacle): when the eat
            // showed no effect and the player moved or animated during that attempt, wait the hold out and retry.
            // Never under fire: a fight animates the player, and waiting there only costs HP.
            // These retries are bounded by MAX_HELD_RETRIES, apart from MAX_EATS_PER_EPISODE.
            else if (!underFire(seen) && retries < MAX_HELD_RETRIES && wasHeld(from, seen.player)) {
                retries++;
                yield* log(
                    `low hp: eat ignored while held at (${seen.player?.worldX},${seen.player?.worldZ}); waiting`,
                );
                const ended = yield* waitHoldEnd();
                yield* log(`low hp: hold ${ended ? 'ended' : 'still going'}; eating again (retry ${retries})`);
                quick = false;
                from = run.state().player;
            } else break;
            const now = yield* eatable(run);
            if (!lowForAttackers(now)) break;
            const f = findFood(now);
            // The last food is gone: the guard's next run says what a bot without any does.
            if (!f) return;
            eaten = f;
            r = yield* bite(f);
        }
        if (!r.ok) {
            // The line falls when an attacker drops off, and HP may rise by itself: an eat no longer needed is no failure.
            if (!lowForAttackers(run.state())) {
                yield* log(`low hp: ${where}: eat of ${eaten.name} did not land, HP no longer low`);
                return;
            }
            const after = retries > 0 ? ` (after ${retries} held retries)` : '';
            return { fail: `${where}: could not eat ${eaten.name}: ${r.message}${after}`, code: 'low-hp' };
        }
        yield* log(`low hp: ${where}: ate ${eaten.name}, +${r.hpGained} hp`);
    },
};

/**
 * Clears level-up and other "click to continue" dialogs. Most BotActions methods do this themselves
 * (dismissBlockingUI); ops send raw, so this guard does, through the dismiss op. It answers no
 * choice itself (one nobody answers in DIALOG_STUCK_LIMIT consecutive stuck passes is declined or closed, clearStrayChoice), and does not fire on a skill make menu, which the op that opened it answers. A task that
 * drives dialogs on purpose sets `allow: ['dialog']`.
 */
export const dialogGuard: TaskGuard<{ stuckRuns: number; seen: Set<string> }, GuardName> = {
    name: 'dialog',
    policy: 'suspend',
    yieldsToUrgent: true,
    episode: () => ({ stuckRuns: 0, seen: new Set<string>() }),
    when: s => s.dialog.isOpen && !isSkillMenu(s.dialog),
    *run(_fired, run, episode) {
        const page = pageOf(run.state().dialog);
        const r = yield* dismiss(run, { modals: false });
        // A page cleared is progress: a conversation of pages and choices (a spirit tree's) is not a stuck dialog,
        // so the stuck count restarts when the dialog closed or moved on to a page not yet seen in this episode.
        // Pages already seen do not reset it, so a dialog cycling through the same few pages forever still reaches
        // DIALOG_STUCK_LIMIT and fails.
        const now = pageOf(run.state().dialog);
        episode.seen.add(page);
        const fresh = now !== page && !episode.seen.has(now);
        episode.seen.add(now);
        if (r.ok || fresh) episode.stuckRuns = 0;
        if (r.ok) return;
        // A choice is left alone (and a refused send waits for nothing): wait a tick so the loop
        // yields; a stray one is cleared once the stuck limit is reached.
        if (r.reason !== 'stuck') yield* ticks(1);
        // The op's own message: a fresh state's options are empty once the dialog has closed, and only the
        // message tells a choice from a stuck page or a refused send.
        if (++episode.stuckRuns < DIALOG_STUCK_LIMIT) return;
        // A choice no step answered in that long is a stray one (a dialog an earlier run opened and left): decline
        // it or close it (never an option that pays or accepts), and carry on.
        if (r.reason === 'choice') {
            yield* log(`dialog guard: nobody answered a choice (${r.message}): declining or closing it`);
            const cleared = yield* clearStrayChoice(run);
            if (cleared.ok) {
                episode.stuckRuns = 0;
                return;
            }
        }
        return { fail: `dialog stuck open: ${r.message}` };
    },
};

/**
 * Closes a leftover informational modal: while a main modal is open the server runs no loc or NPC
 * interaction (Player.tryInteract needs canAccess), so every chop would time out. Most BotActions
 * methods close these first (dismissBlockingUI); ops send raw, so this guard does, through the dismiss
 * op. A task that opens one on purpose sets `allow: ['interface']`.
 */
export const interfaceGuard: TaskGuard<{ stuckCloses: number }, GuardName> = {
    name: 'interface',
    policy: 'suspend',
    yieldsToUrgent: true,
    episode: () => ({ stuckCloses: 0 }),
    when: closableInterface,
    *run(fired, run, episode) {
        const id = fired.interface.interfaceId;
        const r = yield* dismiss(run, { dialogs: false });
        if (r.ok) return;
        // A refused close waited for nothing: wait a tick so the loop yields.
        if (r.reason !== 'stuck') yield* ticks(1);
        if (++episode.stuckCloses >= INTERFACE_STUCK_LIMIT)
            return { fail: `interface ${id} stuck open after ${INTERFACE_STUCK_LIMIT} closes: ${r.message}` };
    },
};

/** Ticks the work goes on for after a retaliate click that did not take (the server refuses one amid an obstacle). */
const RETALIATE_AGAIN_TICKS = 10;
/** The tick from which a run may click again. */
const retaliateAgain = new WeakMap<GuardRun, number>();
const mayClick = (s: BotWorldState, run: GuardRun) => s.tick >= (retaliateAgain.get(run) ?? -Infinity);

function* retaliate(run: GuardRun, on: boolean, why: string): Op<void> {
    yield* log(`auto-retaliate ${on ? 'on' : 'off'}: ${why}`);
    const r = yield* setAutoRetaliate(on);
    if (r.ok) return;
    yield* log(r.message);
    retaliateAgain.set(run, run.state().tick + RETALIATE_AGAIN_TICKS);
}

/** The click closes whatever is open. */
const nothingOpen = (s: BotWorldState) => !s.dialog.isOpen && !s.interface.isOpen && !s.modalOpen;

/** What `nothingOpen` found, for a reason. */
const whatIsOpen = (s: BotWorldState) =>
    s.dialog.isOpen
        ? `an open dialog (${s.dialog.options.map(o => o.text).join(' | ') || (s.dialog.text ?? '')})`
        : `an open interface (${s.interface.interfaceId})`;

/** The tries, a click or a look at what is open over it, before a run that would enter the Wilderness ends instead. */
export const RETALIATE_OFF_CALLS = 5;

/**
 * Keeps auto-retaliate off wherever the Wilderness is within a run's reach: a bot that hits a player back earns PvP XP,
 * which ends an Iron Man account's status past a limit for life (learnings/ironman.md). The server does the hitting, with
 * or without a client, so it must be off before anything can go wrong there: a run that may enter turns it off before its
 * first action, wherever it starts (a door may put it there at once), and does not go on until it is. Not even with
 * something open that keeps the click away: a level-up box is closed first, and anything else the guards above leave
 * open (a dialog the task answers itself, a trade) is somebody's, so the run ends.
 */
export const playerFightGuard: TaskGuard<{ failed: number }, GuardName> = {
    name: 'player-fight',
    policy: 'suspend',
    episode: () => ({ failed: 0 }),
    when: (s, run) =>
        s.autoRetaliateEnabled === true &&
        (s.player?.hp ?? 0) > 0 &&
        // in there already: leaving goes before the setting
        (standsInWilderness(s) ? mayClick(s, run) : !!run.entersWilderness),
    *run(_s, run, episode) {
        const before = run.state();
        const blocked = !standsInWilderness(before) && !nothingOpen(before);
        if (!blocked) yield* retaliate(run, false, 'the Wilderness');
        else if (isLevelUp(before)) yield* dismiss(run, { modals: false, page: levelUpPage });
        const s = run.state();
        if (blocked && nothingOpen(s)) return;
        if (s.autoRetaliateEnabled !== true || standsInWilderness(s)) return;
        if (++episode.failed >= RETALIATE_OFF_CALLS)
            return {
                fail: `auto-retaliate does not turn off${blocked ? ` under ${whatIsOpen(s)}` : ''}: not entering the Wilderness with it on`,
            };
        // a refused send, or a look, waited for nothing
        yield* ticks(1);
    },
};

/** Turns it on again for a run that stays out of the Wilderness, whatever left it off: a run there, or a Magic run. */
export const retaliateGuard: TaskGuard<object, GuardName> = {
    name: 'retaliate',
    policy: 'suspend',
    episode: noEpisode,
    when: (s, run) =>
        s.autoRetaliateEnabled === false &&
        !run.entersWilderness &&
        mayClick(s, run) &&
        (s.player?.hp ?? 0) > 0 &&
        !standsInWilderness(s) &&
        nothingOpen(s),
    run: (_s, run) => retaliate(run, true, 'out of the Wilderness'),
};

/** Priority order: the first whose `when` holds fires. */
export const GUARDS: readonly TaskGuard<object, GuardName>[] = [
    deathGuard,
    wildernessGuard,
    lowHpGuard,
    dialogGuard,
    interfaceGuard,
    playerFightGuard,
    retaliateGuard,
];

/**
 * The hits on the bot of the last RECENT_HIT_TICKS, the latest first. The client also tells a hit on an NPC the bot does not face as
 * `damage_taken`, by `other_player`: the bot's own spell that lands after a bite is one.
 */
export const recentHits = (s: BotWorldState): BotWorldState['combatEvents'] =>
    s.combatEvents
        .filter(e => e.type === 'damage_taken' && e.targetType === 'player' && s.tick - e.tick <= RECENT_HIT_TICKS)
        .sort((a, b) => b.tick - a.tick);

/**
 * The NPCs in view that the hits of the last RECENT_HIT_TICKS are laid to, the latest first. A hit does not name its
 * dealer: the client lays it to the NPC the bot faces, and to none when it faces none (every stun of a pickpocket).
 */
export const recentHitters = (s: BotWorldState): BotWorldState['nearbyNpcs'] =>
    recentHits(s).flatMap(hit =>
        hit.sourceType === 'npc' ? s.nearbyNpcs.filter(n => n.index === hit.sourceIndex) : [],
    );

/** `n` faces another player in the client's list, and no recent hit is laid to it: that player's fight. */
export const isOthersFight = (s: BotWorldState, n: BotWorldState['nearbyNpcs'][number]): boolean =>
    facesListedPlayer(s, n) && !recentHitters(s).includes(n);

/**
 * The NPCs that may be fighting the bot: within melee-ish reach and facing a player (the client packs
 * a player target as index + 32768). An NPC the bot only faces, such as a fishing spot or a pickpocket
 * victim, is never in this list. Nor is one that faces another player in the client's list, unless a recent hit is laid
 * to it. The bot's own index is not published, so one facing a player who is not listed (gone from view, or the bot)
 * counts. A hit laid to no NPC lets none back in: isAttacked holds on the hit itself.
 *
 * An NPC with no Attack option (one just talked to faces the bot: Velrak in the Taverley cell) counts only
 * while hits are landing: content does let some hit (the Ghast, an ignored Drunken Dwarf). A poisoned bot's hits
 * may be the poison's, so only the ones known to hit (UNATTACKABLE_HITTERS) count then.
 */
export function attackers(s: BotWorldState): BotWorldState['nearbyNpcs'] {
    const hit = recentlyHit(s);
    const poisoned = poisonedAt(s) !== null;
    return facingPlayer(s).filter(
        n =>
            n.distance <= ATTACKER_REACH &&
            !isOthersFight(s, n) &&
            (attackable(n) || (hit && (!poisoned || UNATTACKABLE_HITTERS.test(n.name)))),
    );
}

/** The highest combat level among `npcs`, or undefined with none. */
function strongest(npcs: BotWorldState['nearbyNpcs']): BotWorldState['nearbyNpcs'][number] | undefined {
    return [...npcs].sort((a, b) => b.combatLevel - a.combatLevel)[0];
}

const dialogWords = (s: BotWorldState) =>
    [s.dialog.text ?? '', ...(s.dialog.allComponents ?? []).map(c => c.text)].join(' ');
/** The level-up box (levelup.dbrow: "Congratulations, you just advanced an attack level."): not a quest dialog. */
export const isLevelUp = (s: BotWorldState) => /you just advanced an? \w+ level/i.test(dialogWords(s));
/**
 * The page a level-up opens after its click (levelup_unlocks_*.rs2 objbox: "You can now wield Steel Weaponry!",
 * "Members can now cook ...", "You are now qualified to enter ..."). The words alone also fit other text, so a
 * caller with a click to anchor on takes it as one only right after that click.
 */
export const isUnlockPage = (s: BotWorldState) => /\b(can|are) now\b/i.test(dialogWords(s));

/** For `dismiss`: a level-up's own pages only, the one its click opens included. */
const levelUpPage = (s: BotWorldState, clicks: number) => isLevelUp(s) || (clicks > 0 && isUnlockPage(s));

/** Took a hit (a 0 splat counts) within RECENT_HIT_TICKS, and not in the life before a death: a respawn ends the fight. */
export const recentlyHit = (s: BotWorldState): boolean => {
    const at = s.player?.combat.lastDamageTick ?? -1;
    return at >= 0 && s.tick - at <= RECENT_HIT_TICKS && at >= lastSystemMessage(s.gameMessages, DEATH_MESSAGE);
};

/**
 * In combat, and something attacks the bot: an attacker next to it, or a hit taken lately. A poisoned bot's hit
 * with no NPC facing a player that could have dealt it (facingFoes) is the poison's, not an attack.
 */
export const isAttacked = (s: BotWorldState): boolean =>
    !!s.player?.combat.inCombat && (attackers(s).length > 0 || (recentlyHit(s) && !poisonOnly(s)));

/**
 * In combat with an NPC the bot targets, whether or not it hits back: the target is in view, alive and
 * attackable. A fishing spot has no Attack option. The client publishes a target only while hits on the bot
 * or on it back the facing, or within a walk-up grace, so a target the bot only faced drops out by itself (after ~16 ticks, `FACING_GRACE_CYCLES` = 500 cycles).
 */
export const ownFight = (s: BotWorldState): boolean => {
    const c = s.player?.combat;
    if (!c?.inCombat || c.targetType !== 'npc') return false;
    const target = s.nearbyNpcs.find(n => n.index === c.targetIndex);
    return !!target && target.healthPercent !== 0 && target.options.some(o => ATTACK_OPTION.test(o));
};

/** The only NPC fighting the bot is the one it targets itself: a fight it chose, not one it was dragged into. */
export const onlyOwnFight = (s: BotWorldState): boolean =>
    ownFight(s) && attackers(s).every(n => n.index === s.player?.combat.targetIndex);

/**
 * Attacked, or still fighting its own target (one that is not hitting back, or not yet). What a plan's `inCombat` reads:
 * the client's flag alone stays up long after the last hit (COMBAT_FLAG_TICKS).
 */
export const inFight = (s: BotWorldState): boolean => isAttacked(s) || ownFight(s);

/** In a fight, or low on HP: a bot nothing is watching is not safe like this. */
export const inDanger = (state: BotWorldState): boolean => inFight(state) || isLowHp(state);

interface UnderAttackEpisode {
    /** The bot's highest hp this episode: the baseline for the unknown-attacker hp-loss check. */
    startHp: number | null;
    /** The tick the current run of consecutive unnamed-attacker ticks began; null while a foe is named. */
    unknownSince: number | null;
    /**
     * What was last seen and the tick any of it last changed, across named/unnamed flips: the bot's hp,
     * the named foe's healthPercent (kept while no foe is named) and lastDamageTick (a 0 splat; it counts
     * as progress only while a foe is named, as an unnamed attacker's hits must not extend its 40 ticks).
     */
    last: { hp: number; foePercent: number | null; damageTick: number; tick: number } | null;
}

/**
 * For a skilling task whose interaction (a chop, a mine, a fish) would cancel auto-retaliate: while
 * something attacks the bot it touches nothing and lets auto-retaliate finish the fight.
 *
 * "Attacked" (`isAttacked`) is not `combat.inCombat` alone: that is also true for the client's walk-up
 * grace after the bot merely faces an attackable NPC (a man it pickpockets or talks to). An NPC with no
 * Attack option, such as a fishing spot, is never published as a target. It needs an attacker next to
 * the bot, or a hit taken within RECENT_HIT_TICKS, on top of inCombat.
 *
 * A named attacker is waited out with no total tick cap, when winnable: auto-retaliate on (the guard turns
 * it on) and the attacker's combat level no higher than the bot's; otherwise the run fails at once, naming it. The
 * wait is bounded by progress instead: it fails when neither the bot's hp nor the attacker's health
 * percent changed for NO_PROGRESS_TICKS. Low HP is not handled here: the shared low-HP guard runs
 * before task guards and eats, or fails with no food in combat, so this guard never sees it.
 * When the attacker cannot be told from state (a hit with no attacker next to the bot: a player, a
 * ranged attacker) the fight is waited out for at most UNKNOWN_ATTACKER_TICK_LIMIT consecutive such ticks (a tick naming a foe restarts the count), and fails at
 * once if the bot lost UNKNOWN_ATTACKER_HP_LOSS hp meanwhile.
 * In the Wilderness with auto-retaliate off (playerFightGuard) no fight is waited out: the work goes on.
 * Not in GUARDS: a task opts in with `guards: [underAttackGuard]`.
 */
export const underAttackGuard: TaskGuard<UnderAttackEpisode> = {
    name: 'under-attack',
    policy: 'abort',
    outcomes: {
        attacked: 'The under-attack guard gave up on a fight it could not or would not wait out.',
    },
    episode: () => ({ startHp: null, unknownSince: null, last: null }),
    when: s => isAttacked(s) && !(s.autoRetaliateEnabled === false && standsInWilderness(s)),
    *run(_fired, _run, episode) {
        // The aborted step's cleanup may have taken ticks since the guard fired: decide on the state now.
        const s = yield* ticks(0);
        const p = s.player;
        if (!p || !isAttacked(s)) return;
        const foe = strongest(attackers(s));
        const who = foe ? `${foe.name} (level ${foe.combatLevel})` : 'an unknown attacker';
        const at = `(${p.worldX},${p.worldZ})`;
        if (s.autoRetaliateEnabled === false) {
            // A Magic run that was stopped hard, or that left a quest dialog open, leaves it off and the account saves it.
            const on = yield* setAutoRetaliate(true);
            if (!on.ok)
                return { fail: `attacked by ${who} with auto-retaliate off at ${at}: ${on.message}`, code: 'attacked' };
            return;
        }
        if (foe && foe.combatLevel > p.combatLevel)
            return {
                fail: `attacked by ${who}, above the bot's combat level ${p.combatLevel}, at ${at}`,
                code: 'attacked',
            };
        const damageTick = p.combat.lastDamageTick;
        const prev = episode.last;
        const changed =
            !prev ||
            prev.hp !== p.hp ||
            (foe !== undefined && (prev.foePercent !== foe.healthPercent || prev.damageTick !== damageTick));
        const last = changed
            ? { hp: p.hp, foePercent: foe ? foe.healthPercent : (prev?.foePercent ?? null), damageTick, tick: s.tick }
            : { ...prev, damageTick, foePercent: foe ? foe.healthPercent : prev.foePercent };
        episode.last = last;
        // With the foe in sight its damage is this fight's: the unknown-attacker loss counts from the last such tick, or
        // the hits of a foe the bot has just killed (the combat flag outlasts it) would read as a second, unseen one.
        episode.startHp = foe ? p.hp : Math.max(episode.startHp ?? p.hp, p.hp);
        const stalled = s.tick - last.tick;
        episode.unknownSince = foe ? null : (episode.unknownSince ?? s.tick);
        if (foe) {
            if (stalled >= NO_PROGRESS_TICKS)
                return {
                    fail: `fight with ${who} not finished: no hp change for ${NO_PROGRESS_TICKS} ticks at ${at}`,
                    code: 'attacked',
                };
        } else {
            if (episode.startHp - p.hp >= UNKNOWN_ATTACKER_HP_LOSS)
                return {
                    fail: `attacked by ${who} at ${at}: hp ${p.hp}/${p.maxHp}, down from ${episode.startHp}`,
                    code: 'attacked',
                };
            if (s.tick - (episode.unknownSince ?? s.tick) >= UNKNOWN_ATTACKER_TICK_LIMIT)
                return {
                    fail: `under attack by ${who} for ${UNKNOWN_ATTACKER_TICK_LIMIT} ticks at ${at}`,
                    code: 'attacked',
                };
        }
        yield* ticks(1);
    },
};
