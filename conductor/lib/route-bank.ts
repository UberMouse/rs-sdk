// The route's bank open (conductor/docs/route-runner-design.md, `--route` step 2): when a pending leg's predicates
// read the bank, the `bank` task runs before selection, depositing nothing, and the route takes the bank as seen open
// from then on (RouteDeps.bank). With no bank within reach the route goes on without the record and opens it again
// before the next leg or predicate that needs it. A bot restarted while something attacks it is first got clear
// (`escape`) and the bank opened again. The task run itself is the caller's (run-task.ts: a live run; a test: simulate).
import type { BotWorldState } from '../../sdk/types';
import { bankInView } from '../actions/bank';
import { bankMemory } from './bank-memory';
import { bankReached, NO_BANK_REACHED } from './banks';
import { PREFLIGHT_REASON } from './engine/end';
import { RESUME, type RouteResult, type RouteStatus } from './route-result';
import { describeStop, type StopCondition } from './stop';
import type { TaskResult, TaskStatus } from './task';
import { isInWilderness } from './wilderness';
import { type TickRate, tickRateFields } from './tick-rate';

/** Tutorial Island's surface and, 6400 tiles north, its mine. A brand-new account starts there. */
export const onTutorialIsland = (x: number, z: number): boolean =>
    x >= 3050 && x <= 3160 && z % 6400 >= 3055 && z % 6400 <= 3140;

/**
 * The bank of a bot that needs no bank open: on Tutorial Island it is a new account's, empty, and no bank can be
 * walked to from there, so a route starting there (its skip-tutorial leg) must not try. Null anywhere else.
 */
export function newAccountBank(s: BotWorldState | null): ReadonlyMap<string, number> | null {
    const p = s?.player;
    return p && onTutorialIsland(p.worldX, p.worldZ) ? new Map() : null;
}

/** The bank east of the Salve. */
const CANIFIS_BANK = { x: 3512, z: 3480, radius: 4 };
/**
 * East of the River Salve, the swamp's grotto included: the nearest listed bank is across it, and no walk leads back
 * (the holy barrier is no walked door), so the open goes to Canifis.
 */
const eastOfSalve = ({ worldX: x, worldZ: z }: { worldX: number; worldZ: number }) =>
    (z > 3200 && z < 3600 && (x >= 3424 || (x >= 3398 && z < 3460))) ||
    (x >= 3425 && x <= 3460 && z >= 9728 && z <= 9765);

/**
 * The `bank` task's params for an open that moves nothing: every item name in the pack is kept, so none is deposited.
 * `toRead` only with the bank in view: a trip to a bank out of sight rests first at low HP, as nothing flees on the way.
 */
export const bankOpenParams = (
    s: BotWorldState | null,
): { depositAllExcept: string[]; toRead: boolean; area?: typeof CANIFIS_BANK } => {
    const inView = !!s && bankInView(s);
    return {
        toRead: inView,
        depositAllExcept: [...new Set((s?.inventory ?? []).map(i => i.name))],
        ...(!inView && s?.player && eastOfSalve(s.player) && { area: CANIFIS_BANK }),
    };
};

export type RouteBankOpen =
    | { bank: ReadonlyMap<string, number>; result: TaskResult }
    /** No bank can be reached or opened from where the bot stands: the route goes on with the bank unread. */
    | { unread: string; result: TaskResult }
    /** `stopped`: the route's `--until` ticks ran out during the open. */
    | { status: TaskStatus | 'stopped'; reason: string; result: TaskResult };

/**
 * Opens the bank once and reads it: `run` runs the `bank` task with `params` and `stops`, handing `observe` every state
 * it reads. A run that ends without the bank seen open (refused, failed, cut by a stop) is the reason the route stops,
 * unless it failed for want of a bank within reach (Karamja, mid Troll Stronghold): the legs there may well need none,
 * and the route reads it again before a later leg that does (RouteDeps.openBank). A run refused because the bot is
 * under attack (a restart mid-fight) is followed by `escape`, lib/epilogue.ts live, and tried once more: still
 * attacked, or dead on the way, the route stops; from where no walk reaches a bank there is no escape, and the bank stays unread. A bot restarted in the Wilderness, where the `bank` task ends at once,
 * is walked out first (`leaveWilderness`).
 */
export async function openRouteBank(o: {
    state(): BotWorldState | null;
    /**
     * A bot that woke hurt gets fit first (lib/plan/wake.ts): the walk to a bank out of sight rests at low HP, and this is
     * the one thing a route does outside a plan, whose runner sees to it itself.
     */
    cure(): Promise<void>;
    /** The route's `--until` ticks: the bank trip counts against it. */
    stops: StopCondition[];
    run(params: unknown, stops: StopCondition[], observe: (s: BotWorldState) => void): Promise<TaskResult>;
    /** Deal with the attacker or get out of its reach, using what the pack holds. */
    escape?(refused: TaskResult): Promise<unknown>;
    /** Walk out of the Wilderness, whatever the pack holds. */
    leaveWilderness?(): Promise<TaskResult>;
    /** The process is being killed: nothing more is started. */
    stopping?(): boolean;
}): Promise<RouteBankOpen> {
    await o.cure();
    const memory = bankMemory();
    const open = () =>
        o.run(
            bankOpenParams(o.state()),
            o.stops.filter(c => c.kind === 'ticks'),
            s => void memory.observe(s),
        );
    const start = o.state()?.player;
    if (start && o.leaveWilderness && isInWilderness(start.level, start.worldX, start.worldZ)) {
        const left = await o.leaveWilderness();
        const now = o.state()?.player;
        if (now && (now.isDead || now.lifeId !== start.lifeId))
            return { status: 'failed', reason: 'bank open: the bot died walking out of the Wilderness', result: left };
        if (left.status !== 'done')
            return {
                status: left.status,
                reason: `bank open: way out of the Wilderness: ${left.reason}`,
                result: left,
            };
    }
    let result = await open();
    // No way to a bank from here (a cave): nothing to get clear for, and an escape may run deeper in. The legs' first phase
    // deals with the attacker (the ladder out).
    const from = o.state();
    if (result.code === 'under-attack' && from && !bankOpenParams(from).area && !bankReached(from))
        return { unread: `${NO_BANK_REACHED} (under attack)`, result };
    if (result.code === 'under-attack' && o.escape) {
        const life = o.state()?.player?.lifeId;
        await o.escape(result);
        const now = o.state()?.player;
        // A respawned bot is out of combat and would pass the second open, and the legs would run without what it lost.
        if (now && (now.isDead || now.lifeId !== life))
            return { status: 'failed', reason: 'bank open: the bot died getting clear of an attacker', result };
        if (!o.stopping?.()) result = await open();
    }
    const bank = memory.counts();
    if (result.status === 'done' && bank) return { bank, result };
    const capped = o.stops.some(c => c.kind === 'ticks' && result.reason === `reached ${describeStop(c)}`);
    if (result.status === 'done' && capped) return { status: 'stopped', reason: result.reason, result };
    const noBank = result.code === 'no-bank' || result.reason === `${PREFLIGHT_REASON}${NO_BANK_REACHED}`;
    if (result.status === 'failed' && noBank) return { unread: result.reason, result };
    return {
        status: result.status === 'done' ? 'failed' : result.status,
        reason: `bank open: ${result.status === 'done' ? 'the bank was never seen open' : result.reason}`,
        result,
    };
}

/** The route RESULT of a route stopped by its bank open: no leg ran. */
export function bankOpenStopped(
    route: string,
    bot: string,
    open: { status: RouteStatus; reason: string },
    rate?: TickRate,
): RouteResult {
    return {
        task: `route:${route}`,
        status: open.status,
        bot,
        ...tickRateFields(rate),
        stop: {
            kind: open.status === 'stopped' ? 'cap' : open.status === 'stuck' ? 'stuck' : 'failed',
            leg: null,
            reason: open.reason,
            resume: RESUME,
        },
        legs: [],
        ticks: 0,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
}
