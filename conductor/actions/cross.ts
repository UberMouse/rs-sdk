// Not ported: sdk/actions.ts has no crossing method; closest upstream is interactLoc, interactNpc and useItemOnLoc
// @ 4c2069cc0, which wait for an animation, dialog or interface that a scripted move need not show.
// Makes one move of the walk graph (lib/walk-graph.ts Move: a crossing row's act, a gate row's op): finds the loc,
// npc or obj by its config (lib/packs.ts), sends the act, answers the row's dialogue choices as they are shown and
// waits until the bot stands on one of the move's landings. A lock pick (a roll of Thieving) is sent again at once
// until it opens, up to the attempts its odds call for. The walk to the move's approach is the caller's
// (walkTo's); the client's own pathing covers the last tiles. Refusals are read as obstacle.ts reads them, and any
// other failed roll as obstacle.ts reads a fall: tried again while `retry` says the way through is still the better one.
import type { BotWorldState, InventoryItem, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { CROSSING_TICKS } from '../../wiki/world/distance';
import { actName } from '../../wiki/world/reach';
import { statRandomChance } from '../../wiki/world/roll';
import { type Op, scan, send, ticks, wait } from '../core/op';
import { configId, configName, objInfo } from '../lib/packs';
import { chebyshev, sameTile, type Tile } from '../lib/connectors';
import { hpBelow, LOW_HP_FRACTION } from '../lib/threat';
import { countItems, findSkill } from '../lib/util';
import type { Move } from '../lib/walk-graph';
import type { ActionContext, Failure } from './context';
import { cleanText } from './dismiss';
import { interactItem, interactLoc, interactNpc } from './interact';
import { PICK_FAILED, REFUSAL, TRAPPED } from './interaction';
import { CANT_REACH, messageCursor, messageSince, systemOnly } from './messages';
import { OBSTACLE_FELL, OBSTACLE_REFUSED } from './obstacle';

/** Ticks for the client's walk from the approach tile to the loc or npc, before the act runs. */
const CROSS_APPROACH_TICKS = 10;
/**
 * The move's own ticks are CROSSING_TICKS by its kind, which floors its script's delays (an npc's teleport talks
 * first); the wait gives it this many times that.
 */
const CROSS_SLACK = 4;
/** Attempts of a rolled move other than a lock pick however long `retry` holds: a bound, not a plan. */
export const CROSS_MAX_ATTEMPTS = 10;
/** How far from the row's tile a loc or npc may be found: a multi-tile loc reports one tile, an npc wanders. */
const LOC_SLACK = 3;
const NPC_SLACK = 16;
/**
 * Ticks an npc's act waits for the npc to come into sight: after a teleport the client lists the new area's npcs a
 * few ticks after the bot lands (Lumdo on Ape Atoll, conductor/test/integration/smoke/cross-monkey-madness.itest.ts).
 */
export const NPC_SIGHT_TICKS = 5;
/** A teleport that lands the bot this far from where it stood, off every landing, has still moved it. */
const TELEPORT_JUMP = 10;
/** A choice dialog has more than one option; a lone Continue is the dialog guard's. */
const CHOICE_MIN_OPTIONS = 2;

// skill_thieving/scripts/doors/locked_door.rs2: the answer to a pick from the free side, which then walks the player
// through (not the refusal REFUSAL's "already" reads it as).
const ALREADY_UNLOCKED = /already unlocked/i;
/** The chance a walk accepts of giving up on a lock it could have picked. */
export const LOCK_MISS_ODDS = 0.001;
/** Picks, trapped ones included, however the hitpoints hold: past any door's cap a bot can reach. */
export const LOCK_MAX_ATTEMPTS = 500;
/** The picks to make before the lock counts as shut: all of them fail with chance LOCK_MISS_ODDS at most. */
export const lockAttemptCap = (chance: number): number =>
    chance >= 1 ? 1 : chance <= 0 ? 0 : Math.ceil(Math.log(LOCK_MISS_ODDS) / Math.log(1 - chance));

/**
 * A door that lets a player through is another loc for 3 ticks (doors/scripts/open_and_close_doors.rs2), with a wall nobody
 * passes in its place, and the server discards a click that comes meanwhile. So the click is sent again, this many times,
 * this many ticks later and once the loc is back.
 */
export const DISCARD_RETRIES = 3;
/** The same for a loc that stayed in place: something else turns the click down, and each try waits crossWaitTicks. */
export const STAYED_RETRIES = 1;
const DISCARD_RETRY_TICKS = 3;
/**
 * The ticks a loc gets to come back: most doors stay open 3 for each passer, the Gnome Stronghold's tree door 6
 * (gnome_gate.rs2), and this is two passers of that one in a row, and one. Gone for longer, somebody left it open.
 */
export const LOC_BACK_TICKS = 13;
/** The ticks a walk through a door left open gets. */
const THROUGH_TICKS = 5;

/** A door's own words for shut to this bot, which no further click changes. */
const LOCKED = /\blocked\b|won't open/i;

/** The sends of a move besides its act: its dialogue choices. */
const CROSS_SEND_TICKS = 2;

/** The ticks one attempt of `m` waits for its move: the approach, the move's slack, a failed roll's delays. */
export const crossWaitTicks = (m: Move): number =>
    CROSS_APPROACH_TICKS + CROSS_SLACK * CROSSING_TICKS[m.via] + (m.roll?.fail.ticks ?? 0);

/** The ticks the act of `m` may wait before it is sent: for its npc to come into sight, or its loc to be back. */
const sightTicks = (m: Move): number =>
    m.act.kind === 'npc-op'
        ? NPC_SIGHT_TICKS
        : m.act.kind === 'loc-op' || m.act.kind === 'item-on-loc'
          ? LOC_BACK_TICKS
          : 0;

/** The ticks one attempt of `m` takes at its worst: the wait for its npc or loc, its wait and its sends. */
export const crossAttemptTicks = (m: Move): number => sightTicks(m) + crossWaitTicks(m) + CROSS_SEND_TICKS;

/** The ticks a failed roll of `m` waits before it is tried again: the failure's own delays. */
const retryDelayTicks = (m: Move): number => m.roll?.fail.ticks ?? 1;

/** Whether a retry of `m` at `tick`, its delay and another attempt at its worst, ends by `deadline`. */
export const retryFits = (m: Move, tick: number, deadline: number | undefined): boolean =>
    deadline === undefined || tick + retryDelayTicks(m) + crossAttemptTicks(m) <= deadline;

export type CrossResult =
    | { ok: true; at: Tile; attempts: number }
    /**
     * `refused`: the game said no (a message, a choice the row does not answer, a lock not picked in
     * lockAttemptCap picks); `hurt`: a trapped lock left the bot under the low-HP line; `fell`: a failed
     * roll not tried again; `discarded`: the server threw every click away, which says nothing of the next; `no-move`: nothing moved the bot in time; `no-target`, `no-item`, `send-failed`:
     * nothing reached the game.
     */
    /** `stayed`: with the loc in place all along, twice: no passer explains it. */
    | (Failure<'discarded'> & { stayed: boolean })
    | Failure<'refused' | 'fell' | 'hurt' | 'no-move' | 'no-target' | 'no-item' | 'send-failed'>;

interface CrossOptions {
    /** After a failed roll: whether to try again (the walk's plan still prices the move as the better way). */
    retry?(): boolean;
    /**
     * The tick the move is to be over by (a walk's deadline): a failed roll is tried again only when the retry's
     * delay and another attempt at its worst (crossAttemptTicks) end by it.
     */
    deadline?: number;
}

const here = (s: BotWorldState): Tile | undefined =>
    s.player ? { level: s.player.level, x: s.player.worldX, z: s.player.worldZ } : undefined;
/** A dialog's options as one string. */
const shown = (s: BotWorldState) => s.dialog.options.map(o => cleanText(o.text)).join(' / ');
const where = (m: Move) => `${actName(m)} at (${m.at.x}, ${m.at.z})`;

/** The move's loc in `locs`: by config id on its level within LOC_SLACK of its tile, else whatever is on its tile. */
function findLoc(locs: readonly NearbyLoc[], m: Move, loc: string): NearbyLoc | undefined {
    const id = configId('loc', loc);
    const near = locs.filter(l => l.level === m.at.level && chebyshev(l, m.at) <= LOC_SLACK);
    return (
        near.filter(l => l.id === id).sort((a, b) => chebyshev(a, m.at) - chebyshev(b, m.at))[0] ??
        near.find(l => l.x === m.at.x && l.z === m.at.z)
    );
}

/** The loc the move's act is done on is not there now: a door that is letting somebody through, or one left open. */
const locGone = (s: BotWorldState, m: Move): boolean => {
    if (m.act.kind !== 'loc-op' && m.act.kind !== 'item-on-loc') return false;
    const id = configId('loc', m.act.loc);
    return !s.nearbyLocs.some(l => l.id === id && l.level === m.at.level && chebyshev(l, m.at) <= LOC_SLACK);
};

/** The move's npc: by config id within NPC_SLACK of its spawn, the nearest to the bot. */
function findNpc(s: BotWorldState, m: Move, npc: string): NearbyNpc | undefined {
    const id = configId('npc', npc);
    return s.nearbyNpcs
        .filter(n => n.id === id && chebyshev(n, m.at) <= NPC_SLACK && n.reachable !== false)
        .sort((a, b) => a.distance - b.distance)[0];
}

/** The inventory item of an obj, or of any obj of a category. */
function findItem(s: BotWorldState, by: { obj: string } | { category: string }): InventoryItem | undefined {
    if ('obj' in by) {
        const id = configId('obj', by.obj);
        return s.inventory.find(i => i.id === id);
    }
    return s.inventory.find(i => {
        const obj = configName('obj', i.id);
        return !!obj && objInfo(obj)?.category === by.category;
    });
}

type Sent = { ok: true } | Failure<'no-target' | 'no-item' | 'send-failed'>;
const sentOrFailed = (r: { ok: true } | { ok: false; message: string }): Sent =>
    r.ok ? { ok: true } : { ok: false, reason: 'send-failed', message: r.message };

/** Sends the move's act once. */
function* sendAct(ctx: ActionContext, m: Move): Op<Sent> {
    const { act } = m;
    const s = ctx.state();
    switch (act.kind) {
        case 'loc-op':
        case 'item-on-loc': {
            const loc =
                findLoc(s.nearbyLocs, m, act.loc) ??
                findLoc(yield* scan(), m, act.loc) ??
                findLoc(
                    (yield* wait(`${act.loc} back`, st => !locGone(st, m), LOC_BACK_TICKS)).state.nearbyLocs,
                    m,
                    act.loc,
                );
            if (!loc) return { ok: false, reason: 'no-target', message: `No ${act.loc} in sight for ${where(m)}` };
            if (act.kind === 'loc-op') return sentOrFailed(yield* interactLoc(loc, act.op));
            const item = findItem(s, act);
            if (!item) return { ok: false, reason: 'no-item', message: `Nothing to use for ${where(m)}` };
            const sent = yield* send({
                type: 'useItemOnLoc',
                itemSlot: item.slot,
                x: loc.x,
                z: loc.z,
                locId: loc.id,
                reason: `use ${item.name} on ${loc.name}`,
            });
            return sent.success ? { ok: true } : { ok: false, reason: 'send-failed', message: sent.message };
        }
        case 'npc-op': {
            const npc =
                findNpc(s, m, act.npc) ??
                findNpc(
                    (yield* wait(`${act.npc} in sight`, st => !!findNpc(st, m, act.npc), NPC_SIGHT_TICKS)).state,
                    m,
                    act.npc,
                );
            if (!npc)
                return { ok: false, reason: 'no-target', message: `No reachable ${act.npc} in sight for ${where(m)}` };
            return sentOrFailed(yield* interactNpc(npc, act.op));
        }
        case 'item-op': {
            const item = findItem(s, { obj: act.obj });
            if (!item) return { ok: false, reason: 'no-item', message: `No ${act.obj} carried for ${where(m)}` };
            return sentOrFailed(yield* interactItem(item, act.op));
        }
        case 'interface': {
            const componentId = configId('interface', act.component);
            if (componentId === undefined)
                return { ok: false, reason: 'no-target', message: `No interface component ${act.component}` };
            const sent = yield* send({ type: 'clickComponent', componentId, reason: `click ${act.component}` });
            return sent.success ? { ok: true } : { ok: false, reason: 'send-failed', message: sent.message };
        }
    }
}

/**
 * Makes the move `m`: sends its act, answers its choices (Act `choices`, in order, by their text) as they are shown,
 * and waits until the bot stands on one of its landings, or, for a teleport, until it has carried the bot off (another
 * plane, or TELEPORT_JUMP tiles from where it stood). `refused` is the game turning it down (obstacle.ts's refusals,
 * "I can't reach that!", a refusal message while the bot has not moved, a choice dialog the row has no answer for);
 * a discarded op is sent again (DISCARD_RETRIES) while nothing shows that the act was done: no coins and
 * none of the act's item gone, no dialog, no message once the bot has left its tile, the bot still beside it; only STAYED_RETRIES times for a loc that never went
 * away; `discarded` when none got through;
 * `fell` a failed roll of a rolled move (obstacle.ts's fall messages, or the bot moved to the roll's fail tile), which is tried again while
 * `opts.retry` holds and another attempt fits before `opts.deadline`, up to CROSS_MAX_ATTEMPTS; `no-move` nothing in
 * crossWaitTicks. A lock pick's failed roll is sent again without `opts.retry`, `fell` only when no attempt fits
 * before the deadline: `refused` after lockAttemptCap misses (or LOCK_MAX_ATTEMPTS sends), `hurt` when a sprung trap
 * leaves the bot under the low-HP line. The bot should stand on or near the move's approach (walkTo there first).
 */
export function* cross(ctx: ActionContext, m: Move, opts: CrossOptions = {}): Op<CrossResult> {
    const lock = m.roll?.stat === 'thieving' ? m.roll : undefined;
    /** Picks that failed; a sprung trap spends no pick of the cap (HP bounds those). */
    let misses = 0;
    let discards = 0;
    let stays = 0;
    for (let attempt = 1; ; attempt++) {
        const before = ctx.state();
        const start = here(before);
        if (!start) return { ok: false, reason: 'no-move', message: 'No player state' };
        const cursor = messageCursor(before);
        const rejected = before.opFeedback?.opRejectedCount ?? 0;
        const used = m.act.kind === 'item-on-loc' ? findItem(before, m.act)?.id : undefined;
        /** The coins and the act's own item: what a move that was made may have taken. */
        const stakes = (s: BotWorldState) =>
            [countItems(s, /^coins$/i), s.inventory.reduce((n, i) => n + (i.id === used ? i.count : 0), 0)] as const;
        const [coins, items] = stakes(before);
        const sent = yield* sendAct(ctx, m);
        if (!sent.ok) return sent;

        const choices = m.act.kind === 'loc-op' || m.act.kind === 'npc-op' ? [...(m.act.choices ?? [])] : [];
        const landed = (s: BotWorldState): boolean => {
            const p = here(s);
            if (!p) return false;
            // A landing that is the tile the attempt started on is no arrival: the move has not been made yet.
            if (m.landings.some(l => sameTile(l, p) && !sameTile(l, start))) return true;
            return m.via === 'teleport' && (p.level !== start.level || chebyshev(p, start) >= TELEPORT_JUMP);
        };
        // REFUSAL's words are broad: they count only while the bot still stands where the attempt started.
        const refusal = (s: BotWorldState): string | null => {
            const p = here(s);
            return (
                messageSince(s, cursor, OBSTACLE_REFUSED) ??
                messageSince(s, cursor, CANT_REACH) ??
                (p && sameTile(p, start) && !messageSince(s, cursor, ALREADY_UNLOCKED)
                    ? messageSince(s, cursor, REFUSAL)
                    : null)
            );
        };
        // A fall message is a failed roll only on a move that has one.
        const fall = (s: BotWorldState): string | null => {
            if (lock) return messageSince(s, cursor, PICK_FAILED) ?? messageSince(s, cursor, TRAPPED);
            const said = m.roll ? messageSince(s, cursor, OBSTACLE_FELL) : null;
            if (said) return said;
            const to = m.roll?.fail.to;
            const p = here(s);
            return to && p && sameTile(to, p) ? `moved to the roll's fail tile (${to.x}, ${to.z})` : null;
        };
        // Told by the loc's id, so only for one the client listed under it as the click went out.
        const listed = !locGone(ctx.state(), m);
        const gone = (s: BotWorldState) => listed && locGone(s, m);
        const discarded = (s: BotWorldState) => (s.opFeedback?.opRejectedCount ?? 0) > rejected;
        // The signal alone is no proof (some scripts that ran send it too), and a toll or a key must not be spent twice.
        const untouched = (s: BotWorldState): boolean => {
            const p = here(s);
            return (
                !!p &&
                p.level === start.level &&
                chebyshev(p, m.at) <= Math.max(LOC_SLACK, chebyshev(start, m.at)) &&
                // Off its start tile and told something: the act ran (the druid bridge's fall ends on the far bank).
                (sameTile(p, start) || !messageSince(systemOnly(s), cursor, /./)) &&
                stakes(s)[0] >= coins &&
                stakes(s)[1] >= items &&
                !s.dialog.isOpen &&
                !s.interface.isOpen
            );
        };
        const choice = (s: BotWorldState) => s.dialog.isOpen && s.dialog.options.length >= CHOICE_MIN_OPTIONS;
        // From the send, so an npc's wait to come into sight does not eat the move's.
        const deadline = ctx.state().tick + crossWaitTicks(m);
        let w = yield* wait(
            `cross ${where(m)}`,
            s => landed(s) || !!refusal(s) || !!fall(s) || choice(s) || (discarded(s) && gone(s) && untouched(s)),
            crossWaitTicks(m),
        );
        // The row's choices, in order, as each is shown; one it does not answer ends the move.
        while (!landed(w.state) && !refusal(w.state) && !fall(w.state) && choice(w.state)) {
            const answered = shown(w.state);
            const want = choices[0];
            const pick =
                want && w.state.dialog.options.find(o => cleanText(o.text).toLowerCase() === want.toLowerCase());
            if (!pick)
                return {
                    ok: false,
                    reason: 'refused',
                    message: `${where(m)}: a choice the row does not answer (${answered})`,
                };
            choices.shift();
            const click = yield* send({ type: 'clickDialogOption', optionIndex: pick.index, reason: `${want}` });
            if (!click.success) return { ok: false, reason: 'send-failed', message: click.message };
            const left = Math.max(1, deadline - ctx.state().tick);
            w = yield* wait(
                `cross ${where(m)}`,
                s => landed(s) || !!refusal(s) || !!fall(s) || (choice(s) && shown(s) !== answered),
                left,
            );
            if (w.kind === 'timeout') break;
        }
        const at = here(w.state);
        if (landed(w.state) && at) return { ok: true, at, attempts: attempt };
        const no = refusal(w.state);
        if (no) return { ok: false, reason: 'refused', message: `${where(m)}: ${no}` };
        const slip = fall(w.state);
        if (slip && lock) {
            // The same pick again at once: nothing about the way has changed.
            if (TRAPPED.test(slip)) {
                if (hpBelow(w.state, LOW_HP_FRACTION))
                    return { ok: false, reason: 'hurt', message: `${where(m)}: a trap, and hitpoints are low` };
                // Bounds a bot whose hitpoints regenerate as fast as the traps take them.
                if (attempt >= LOCK_MAX_ATTEMPTS)
                    return { ok: false, reason: 'refused', message: `${where(m)}: not picked in ${attempt} attempts` };
            } else {
                const level = findSkill(w.state, 'Thieving')?.level ?? 1;
                const cap = lockAttemptCap(statRandomChance(level, lock.low, lock.high));
                if (++misses >= cap)
                    return { ok: false, reason: 'refused', message: `${where(m)}: not picked in ${misses} attempts` };
            }
            if (!retryFits(m, ctx.state().tick, opts.deadline))
                return { ok: false, reason: 'fell', message: `${where(m)}: ${slip}` };
            continue;
        }
        if (slip) {
            if (attempt >= CROSS_MAX_ATTEMPTS || !retryFits(m, ctx.state().tick, opts.deadline) || !opts.retry?.())
                return { ok: false, reason: 'fell', message: `${where(m)}: ${slip}` };
            // The failure's own delays, before the next try is sent.
            yield* ticks(retryDelayTicks(m));
            continue;
        }
        if (discarded(w.state)) {
            const locked = messageSince(systemOnly(w.state), cursor, LOCKED);
            if (locked) return { ok: false, reason: 'refused', message: `${where(m)}: ${locked}` };
            const stayed = !gone(w.state) && ++stays > STAYED_RETRIES;
            const failed = {
                ok: false,
                reason: 'discarded',
                stayed,
                message: `${where(m)}: the server discarded the op (${discards + 1} sent)`,
            } as const;
            const again = ['loc-op', 'item-on-loc', 'npc-op'].includes(m.act.kind) && untouched(w.state);
            if (!again || stayed || ++discards > DISCARD_RETRIES || !retryFits(m, w.state.tick, opts.deadline))
                return failed;
            const since = w.state.tick;
            const { state } = yield* wait(
                `${where(m)} back`,
                s => landed(s) || (s.tick - since >= DISCARD_RETRY_TICKS && !gone(s)),
                LOC_BACK_TICKS,
            );
            const now = here(state);
            if (landed(state) && now) return { ok: true, at: now, attempts: attempt };
            if (!untouched(state)) return failed;
            if (!gone(state)) continue;
            // Left open: there is nothing to click, and the way is free. The nearest landing is taken for the far side: two
            // near ones, one on each side, could end this on the bot's own (no move of today's index has them).
            const to = m.landings
                .filter(l => l.level === start.level && chebyshev(l, m.at) <= LOC_SLACK && !(now && sameTile(l, now)))
                .sort((a, b) => chebyshev(a, m.at) - chebyshev(b, m.at))[0];
            if (!to) return failed;
            yield* send({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: `through ${where(m)}, left open` });
            const through = (yield* wait(`through ${where(m)}`, landed, THROUGH_TICKS)).state;
            const arrived = here(through);
            return landed(through) && arrived ? { ok: true, at: arrived, attempts: attempt } : failed;
        }
        return {
            ok: false,
            reason: 'no-move',
            message: `${where(m)}: no move within ${crossWaitTicks(m)} ticks${at ? `; the bot is at (${at.x}, ${at.z})` : ''}`,
        };
    }
}
