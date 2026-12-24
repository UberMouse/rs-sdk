// The way out of a bank, learned: the first walk click of the phase that follows a done `bank` run is handed to that
// bank phase's next run as its `walkOut` (tasks/bank.ts), which sends it behind the last bank click. No plan names it.
// The learned tile holds while the same phase follows, with the same params, and walks. It is never moved on from a
// trip that walked out, whose clicks are sent from further along; every RELEARN_AFTER walk-outs one trip goes without,
// and learns afresh. Another phase or other params following, or a first action that is neither a walk click nor a
// click near the tile, drops it after one wrong step. Any walk click from the same next phase keeps it, so a phase
// that picks its destination from state can be walked the wrong way for up to RELEARN_AFTER trips.
import type { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../sdk/types';
// The one task whose params the runner adds to.
import bankTask from '../../tasks/bank';
import { WALK_OUT_MAX_TILES } from '../../tasks/bank/params';
import type { Phase } from '../plan';
import type { TaskResult } from '../task';
import { chebyshev, distance } from '../util';
import { isInWilderness } from '../wilderness';

/** Sends that neither move the bot nor tie it to where it stands: they do not count as a run's first action. */
const NOT_ACTIONS: ReadonlySet<BotAction['type']> = new Set([
    'none',
    'closeModal',
    'wait',
    'say',
    'privateMessage',
    'setTab',
    'setCombatStyle',
    'togglePrayer',
    'scanNearbyLocs',
    'scanGroundItems',
]);

/** Walk-outs a learned tile is given to before a trip goes without, in case where the next phase walks has moved. */
export const RELEARN_AFTER = 10;
/** A click on a thing this near the learned tile is at the end of the way walked out, not a sign of standing work. */
const END_OF_WAY_TILES = 8;

interface Tile {
    x: number;
    z: number;
    level: number;
}

interface Learned {
    /** The phase that walked there and its params: the tile is kept only while it is the one that follows. */
    next: string;
    tile: Tile;
    /** Where it was clicked from, at the bank. */
    from: Tile;
    /** False after a miss, until the same phase has followed twice (so phases taking turns are left alone). */
    sure: boolean;
    /** Walk-outs given the tile. */
    uses: number;
}

/** A run's first action: the tile it names, if it names one away from the bot, and where the bot stood. */
interface Click {
    tile: Tile | null;
    walk: boolean;
    from: Tile | null;
}

/** The phase run in progress: its first action (null before one), and whether the runner gave it a `walkOut`. */
interface Watched {
    /** Its phase name and params. */
    key: string;
    first: Click | null;
    injected: boolean;
    /** The plan named its own `walkOut`: nothing to learn. */
    own: boolean;
    /** The `walkOut` a bank run was given, the plan's or a learned one; its walk click may not go out. */
    walkOut: { x: number; z: number } | null;
    walkedOut: boolean;
}

export interface WalkOuts {
    /** The params to run `phase` with: `params`, plus a learned `walkOut` where the task cannot refuse it. */
    begin(phase: Phase, params: unknown, s: BotWorldState): unknown;
    /** A send of the run in progress, with the bot as last seen. */
    sent(action: BotAction, player: BotWorldState['player']): void;
    /** Returns whether the run left the bot walking: a done bank run that sent the walk click to its `walkOut`. */
    ran(phase: Phase, result: TaskResult): boolean;
}

type BankParams = Pick<z.input<typeof bankTask.params>, 'area' | 'walkOut'>;

/**
 * Whether the bank task takes the learned tile without refusing the run, on the bank's floor. Without `area` the bank is
 * where the tile was clicked from (the task itself sends nothing from too far off).
 */
function fits({ tile, from }: Learned, { area }: BankParams, s: BotWorldState): boolean {
    return (
        (area?.level ?? s.player?.level) === tile.level &&
        chebyshev(area ?? from, tile) <= WALK_OUT_MAX_TILES &&
        !isInWilderness(0, tile.x, tile.z)
    );
}

/** Whether `first`, sent after walking out, is a walk on: a walk click, or a click on a thing where the way ends. */
const walksOn = (first: Click, { tile }: Learned): boolean =>
    !!first.tile && (first.walk || distance(first.tile, tile) <= END_OF_WAY_TILES);

function clickOf(action: BotAction, player: BotWorldState['player']): Click {
    const from = player && { x: player.worldX, z: player.worldZ, level: player.level };
    const named = 'x' in action && from && (action.x !== from.x || action.z !== from.z);
    return {
        tile: named ? { x: action.x, z: action.z, level: from.level } : null,
        walk: action.type === 'walkTo',
        from,
    };
}

export function walkOuts(): WalkOuts {
    /** By bank phase name. */
    const learned = new Map<string, Learned>();
    /** Bank phases whose learned tile was wrong once. */
    const missed = new Set<string>();
    let watched: Watched | null = null;
    /** The done bank run the next run follows. */
    let after: { bank: string; injected: boolean } | null = null;

    /** What the run after the bank run `after` says about its way out. */
    function judge({ bank, injected }: NonNullable<typeof after>, next: string, first: Click | null): void {
        const old = learned.get(bank);
        if (injected) {
            if (old?.next === next && first && walksOn(first, old)) return;
            learned.delete(bank);
            missed.add(bank);
        } else if (first?.walk && first.tile && first.from) {
            const sure = !missed.has(bank) || old?.next === next;
            learned.set(bank, { next, tile: first.tile, from: first.from, sure, uses: 0 });
        } else {
            learned.delete(bank);
        }
    }

    return {
        begin(phase, params, s) {
            const key = `${phase.name} ${JSON.stringify(params)}`;
            watched = { key, first: null, injected: false, own: false, walkOut: null, walkedOut: false };
            if (phase.task.name !== bankTask.name) return params;
            const given = (params ?? {}) as BankParams;
            watched.own = given.walkOut !== undefined;
            watched.walkOut = given.walkOut ?? null;
            const known = learned.get(phase.name);
            if (watched.own || !known?.sure || known.uses >= RELEARN_AFTER || !fits(known, given, s)) return params;
            known.uses++;
            watched.injected = true;
            watched.walkOut = { x: known.tile.x, z: known.tile.z };
            return { ...given, walkOut: watched.walkOut };
        },
        sent(action, player) {
            if (!watched) return;
            const out = watched.walkOut;
            if (out && action.type === 'walkTo' && action.x === out.x && action.z === out.z) watched.walkedOut = true;
            if (watched.first || NOT_ACTIONS.has(action.type)) return;
            watched.first = clickOf(action, player);
        },
        ran(phase, result) {
            const run = watched;
            watched = null;
            // A look that did nothing is not what follows the bank.
            if (!run || (phase.task.observes && !run.first)) return false;
            if (after) judge(after, run.key, run.first);
            after =
                phase.task.name === bankTask.name && result.status === 'done' && !run.own
                    ? { bank: phase.name, injected: run.injected }
                    : null;
            return result.status === 'done' && run.walkedOut;
        },
    };
}
