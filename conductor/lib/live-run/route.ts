// A route on the live client: its legs (lib/route-run.ts runRoute) with live dependencies, each leg a plan run of its own
// (lib/plan-leg.ts), the bank opened first when a pending leg's predicates read it, and the journal and `LEG` lines at each leg's end.
import { readFileSync } from 'node:fs';
import { type BotSDK, deriveGatewayUrl } from '../../../sdk/index';
import { isLocalServer } from '../../../sdk/runner';
import type { BotWorldState } from '../../../sdk/types';
import { pinnedStates } from '../../core/drivers/live';
import { loadTask } from '../catalog';
import { routeClientRefusal, routeGatewayRefusal } from '../client-settings';
import {
    type Death,
    type DeathBook,
    deathBook,
    deathsPath,
    killsOnFile,
    MARK_TICKS,
    markLooked,
    openCommand,
    PLAYER_KILLS,
    takeReload,
} from '../deaths';
import { legGoesWild } from '../wild-leg';
import { escapeSpell, RECOVERY_SPELLS } from '../epilogue/teleport-out';
import type { BotEnv } from '../env';
import { attackers } from '../interrupts';
import { ironmanWatch, readIronmanStatus } from '../ironman-status';
import { legMayLogOut } from '../leaving';
import { type FailureLedger, repeatFailureBlock, rowName } from '../leg-failures';
import type { PlanResult } from '../plan';
import { newPlanLegHandles, runPlanLeg } from '../plan-leg';
import { restockBook, restocksPath } from '../restock';
import type { Leg, LegSpec, RouteDef } from '../route';
import { ownPlan } from '../route-leg';
import { bankOpenStopped, newAccountBank, openRouteBank, type RouteBankOpen } from '../route-bank';
import {
    codeHash,
    legFingerprint,
    ROUTE_CODE_DIRS,
    routeFailureLedger,
    routeFailuresPath,
    sharedCode,
} from '../route-failures';
import { restBeside, wakeAtStart } from '../plan/wake';
import { reservedFood } from '../food';
import { needsLost } from '../route-needs';
import { repeatRefusal, type RouteLegRow, type RouteResult, startRefusal } from '../route-result';
import { type LegRun, runRoute } from '../route-run';
import { routeReadsBank } from '../route-start';
import { routeStatusPath, writeRouteStatus } from '../route-status';
import { routeView } from '../route-view';
import { type LiveRun, reloadFile } from '../run-cli';
import { appendLegMet, appendLegRefill } from '../runs';
import type { StopCondition } from '../stop';
import type { TaskResult } from '../task';
import type { TickRateSource } from '../tick-rate';
import { errMessage, fileStamp } from '../util';
import { xpRateWatch } from '../xp-rate';
import type { Epilogues } from './epilogue';
import { startRun } from './run-start';
import { shelvesOf } from '../shelf-memory';
import { readPinned, type RouteRun, type RunSession, warn } from './session';
import { playTask } from './task';

const EDGEVILLE_BANK = { x: 3094, z: 3494, level: 0 };

/** Takes the account's save at a leg's start (tools/lib/leg-saves.ts takeBeforeSave); the path written. */
export type TakeBeforeSave = (env: BotEnv, bot: string, leg: string, o: { later: string[] }) => Promise<string>;

export interface RouteJob {
    session: RunSession;
    epilogues: Epilogues;
    sdk: BotSDK;
    route: RouteRun;
    rate: TickRateSource;
    takeBeforeSave: TakeBeforeSave;
    /** Set by playRoute where the route follows its deaths (`--go-on`). */
    deaths?: DeathBook;
}

/** Runs the route's legs; `route.result` is what it came to, unless a signal ends it first. */
export async function playRoute(job: RouteJob): Promise<void> {
    const { session, sdk, route: r, rate } = job;
    const { args, bot: botName, env, mode, print, stopping } = session;
    const { stops } = args;
    // runRoute's first state read is not caught there: a lost client is a failed route here, with a RESULT.
    const first = readPinned(sdk);
    if (!first) {
        r.result = session.routeEnd('no world state from client', false);
        return;
    }
    const refused = refusedStart(session, r.def);
    if (refused) {
        r.result = refused;
        return;
    }
    const xpRate = xpRateWatch();
    if (!args.anyXpRate) {
        const unwatch = sdk.onStateUpdate(s => {
            xpRate.observe(s);
            if (xpRate.settled()) unwatch();
        });
    }
    const failures = routeFailureLedger(routeFailuresPath(botName), r.def.name);
    // the code as this process loaded it
    sharedCode();
    const fingerprintOf = (spec: LegSpec) => legFingerprint(spec, r.plans.get(spec)?.source);
    // a reload asked for before this process loaded the code is answered by its start
    const reloaded = args.goOn && takeReload(reloadFile(botName));
    if (reloaded || args.looked) markLooked(deathsPath(botName));
    const deaths =
        args.goOn &&
        deathBook(sdk, {
            path: deathsPath(botName),
            code: codeHash(ROUTE_CODE_DIRS),
            warn,
            onDeath: death => print(death.kill ? killLine(job, death) : `DEATH ${JSON.stringify(death)}`),
        });
    job.deaths = deaths || undefined;
    // a leg refused repeat-failure is refused before the bank open too: nothing runs (the route's end still sees to the bot)
    const repeated = !args.retry && !args.goOn && repeatedFailure(session, r.def, first, failures, fingerprintOf);
    if (repeated) {
        r.result = repeated;
        return;
    }
    const known = await knownBank(job, readPinned(sdk) ?? first);
    if ('status' in known) {
        r.result = known;
        return;
    }
    if (stopping()) return;
    const legRun = legPlayer(job);
    const restocks = args.goOn ? restockBook({ path: restocksPath(botName), warn, gains: session.gains }) : null;
    session.routeBook = restocks;
    if (restocks) pinnedStates(sdk).onStateUpdate(s => restocks.seen(s.tick));
    try {
        r.result = await runRoute(r.def, {
            ...(r.def.readsShelves && { shelves: shelvesOf(sdk) }),
            keptCounts: () => new Map(Object.entries(session.paceKept(sdk).kept().counts ?? {})),
            bot: botName,
            get tickMs() {
                return rate.get()?.tickMs;
            },
            get tickMsUnknown() {
                return rate.get()?.tickMsUnknown;
            },
            ...mode,
            get clock() {
                return rate.get()?.clock;
            },
            stops,
            ...(args.from !== undefined && { from: args.from }),
            plan: spec => {
                const loaded = r.plans.get(spec);
                if (!loaded) throw new Error(`leg "${spec.name}": its plan did not load`);
                return loaded.def;
            },
            readState: () => {
                const s = readPinned(sdk);
                if (!s) throw new Error('no world state from client');
                return s;
            },
            bank: known.bank,
            ...(known.unread !== undefined && { bankUnread: known.unread }),
            ...(session.oldBank && { oldBank: session.oldBank }),
            bankSeen: () => session.seenBank?.() ?? null,
            openBank: routeStops => openBankOnce(job, routeStops),
            runLeg: legRun,
            runPrep: legRun,
            // runRoute calls it as soon as the leg's runLeg returns, with nothing awaited between: a signal cannot
            // land after `r.leg` is cleared and before the leg is journaled
            appendJournal: (row: RouteLegRow, result: PlanResult) => {
                print(`LEG ${JSON.stringify(row)}`);
                session.journalLeg(`leg ${row.leg}`, result);
            },
            legMet: file => appendLegMet(file),
            legRefill: file => appendLegRefill(file),
            // each leg runs its own epilogue (runPlanLeg), before its floor check: none here
            killed: stopping,
            onKillable: soFar => {
                r.soFar = soFar;
            },
            writeStatus: status => {
                session.lastRouteStatus = status;
                writeRouteStatus(routeStatusPath(botName), status);
            },
            failures,
            fingerprintOf,
            ...(!args.notIronman && {
                ironman: ironmanWatch({ read: () => readIronmanStatus(env.webOrigin, env.username), warn }),
            }),
            xpRate,
            ...(args.retry && { retry: true }),
            ...(restocks && {
                goOn: {
                    ...(deaths && { deaths }),
                    restocks,
                    rest: ticks => restBeside(wakeHost(job, 'waiting out a kill'), ticks),
                    source: spec => r.plans.get(spec)?.source,
                    onPutOff: leg => print(`PUT-OFF ${JSON.stringify(leg)}`),
                    reload: specs => {
                        if (deaths) deaths.takeKillsLooked();
                        return takeReload(reloadFile(botName), deaths) ?? changedPlan(specs, r.plans);
                    },
                },
            }),
            // the account's save at each leg boundary, for a runner to restart the leg from. A server
            // elsewhere gives none: asked, it would hold the first leg up for the request's whole timeout.
            ...(isLocalServer(env.server) && {
                saveBefore: async (leg: string, index: number) => {
                    const later = r.def.legs.slice(index + 1).map(l => l.name);
                    const path = await job.takeBeforeSave(env, botName, leg, { later });
                    print(`SAVE before-${leg} ${path}`);
                },
            }),
        });
    } catch (e) {
        if (stopping()) return;
        // thrown, and no leg's own end: it rings as one nobody catches does (lib/supervise.ts crashLines)
        const error = errMessage(e);
        print(`CRASH ${JSON.stringify({ error, stack: (e instanceof Error && e.stack) || error })}`);
        r.result = session.routeEnd(error, false);
    }
}

/** The route refused for the client or the gateway it would be played through. */
function refusedStart(session: RunSession, def: RouteDef): RouteResult | null {
    const { args, bot, env, mode } = session;
    const badClient = args.anyClient ? undefined : routeClientRefusal(mode, bot);
    const badGateway = args.anyGateway ? undefined : routeGatewayRefusal(env.server, deriveGatewayUrl(env.server), bot);
    const refusal = badClient ?? badGateway;
    if (!refusal) return null;
    return startRefusal(badClient ? 'client-settings' : 'gateway', def, bot, refusal, session.tickRateNow());
}

/** The route refused as its next leg has failed the same way twice in a row, with the code and plan it has now. */
function repeatedFailure(
    session: RunSession,
    def: RouteDef,
    first: BotWorldState,
    failures: FailureLedger,
    fingerprintOf: (spec: LegSpec) => string,
): RouteResult | null {
    const { args, bot } = session;
    const block = repeatFailureBlock(def, routeView(first, null), {
        ...(args.from !== undefined && { from: args.from }),
        records: failures.records,
        // one that cannot be taken is '' here as in runRoute (which warns it in the RESULT)
        fingerprintOf: spec => {
            try {
                return fingerprintOf(spec);
            } catch (e) {
                warn(`route ${def.name}: leg ${spec.name}: fingerprint not taken: ${errMessage(e)}`);
                return '';
            }
        },
    });
    return block ? repeatRefusal(def, bot, block, session.tickRateNow()) : null;
}

type Bank = ReadonlyMap<string, number> | null;

/** The bank at the route's start: a new account's, the last process's, or opened where a pending leg reads it; else the route's end. */
/**
 * What wakes whoever conducts at a player's kill (the supervisor sends a WATCHDOG line on). Kills are counted over all
 * Wilderness legs; at PLAYER_KILLS it says what is held back and the one command that opens it again.
 */
export function killLine({ session, sdk, route: r }: RouteJob, death: Death): string {
    const { bot } = session;
    const path = deathsPath(bot);
    const { tile, foe, leg } = death;
    const at = tile ? `(${tile.x},${tile.z},${tile.level})` : 'a place not seen';
    const kills = killsOnFile(path);
    // the line rings whatever the reckoning of the held legs does
    let short: string[] = [];
    let wild: Leg[] = [];
    let unknown = '';
    try {
        const s = readPinned(sdk);
        // with no record of the bank all that was lost is taken for gone: a leg too many is named, none left out
        const view = s && routeView(s, bankNow(session) ?? new Map());
        // a task leg or prep has no plan loaded: its own is made of the task
        const planOf = (spec: LegSpec) => ownPlan({ plan: p => r.plans.get(p)!.def }, spec);
        if (view) {
            short = r.def.legs.flatMap(l => {
                const why = l.skip === undefined && needsLost(l, death.lost, { plan: planOf }, view);
                return why ? [`${l.name} (${why})`] : [];
            });
            if (kills >= PLAYER_KILLS)
                wild = r.def.legs.filter(l => l.skip === undefined && legGoesWild(l, planOf, view));
        }
    } catch (e) {
        unknown = '; held legs not known';
        warn(`held legs not known: ${errMessage(e)}`);
    }
    const head =
        `WATCHDOG ${bot} player-kill ${leg ?? 'between legs'}: at ${at}, killer's combat level ${foe ?? 'not seen'}, ` +
        `kill ${kills} of ${PLAYER_KILLS} since looked at; the leg waits ${MARK_TICKS} played ticks` +
        `; lost: ${death.lost.join(', ') || 'nothing'}` +
        unknown +
        // `kills-looked` leaves these held: a reload forgets what was lost
        (short.length ? `; held for want of it until a route-reload: ${short.join(', ')}` : '');
    if (kills < PLAYER_KILLS) return head;
    const named = wild.length ? ` (${wild.map(l => l.name).join(', ')})` : '';
    return `${head}. No Wilderness leg is played now${named}: ${openCommand(path)}`;
}

/** The bank as last seen in this process, else as the one before left it. */
const bankNow = (session: RunSession) => session.seenBank?.() ?? session.keptBank;

/** What the cure of a bot that woke hurt plays through (lib/plan/wake.ts). */
export const wakeHost = (job: RouteJob, journal = 'woke hurt') => {
    const { session, sdk } = job;
    return {
        owes: () => !!job.deaths?.owesCure(),
        state: () => readPinned(sdk),
        bank: bankNow(session),
        // the route opens no plan here, so nothing else says what a quest still wants of the food (Tenzing's Trout)
        reserve: (s: BotWorldState) => new Map([['Trout', reservedFood(routeView(s, bankNow(session)), 'Trout')]]),
        stopping: session.stopping,
        play: async (task: { name: string }, params: unknown, observe: (s: BotWorldState) => void) => {
            await beginRun(session, sdk);
            const stops = session.args.stops.filter(c => c.kind === 'ticks');
            const result = await playTask(session, sdk, await loadTask(task.name), { params, stops, observe });
            session.journalLeg(journal, result);
            return result;
        },
    };
};

async function knownBank(job: RouteJob, first: BotWorldState): Promise<{ bank: Bank; unread?: string } | RouteResult> {
    const { session, sdk, route: r } = job;
    const { args, bot, keptBank, print } = session;
    const bank = newAccountBank(sdk.getState()) ?? keptBank;
    if (bank === keptBank && bank) print('run-task: bank taken from the last run, not opened');
    if (bank || !routeReadsBank(r.def, routeView(first, null), args.from)) return { bank };
    const opened = await openBankOnce(job, args.stops);
    if ('status' in opened) return bankOpenStopped(r.def.name, bot, opened, session.tickRateNow());
    if ('bank' in opened) return { bank: opened.bank };
    print(`run-task: bank not read, going on: ${opened.unread}`);
    return { bank, unread: opened.unread };
}

const beginRun = (session: RunSession, sdk: BotSDK) =>
    startRun(
        session,
        () => readPinned(sdk),
        n => sdk.waitForTicks(n),
    );

/** Plays a leg, or a prep, as a plan run of its own. */
function legPlayer(job: RouteJob): (lr: LegRun) => Promise<PlanResult> {
    const { session, epilogues, sdk, route: r, rate } = job;
    const { args, stopping } = session;
    const underAttack = () => {
        const s = readPinned(sdk);
        return !!s && (!!s.player?.combat.inCombat || attackers(s).length > 0);
    };
    // what each leg's log names its route by: stats.ts counts the legs of one runId as one route run
    const routeRunId = `${fileStamp()}-route-${r.def.name}`;
    const play = async (lr: LegRun): Promise<PlanResult> => {
        const handles = newPlanLegHandles();
        const leg: NonNullable<RouteRun['leg']> = { run: lr, handles, held: null };
        r.leg = leg;
        const loaded = r.plans.get(lr.leg);
        let result: PlanResult;
        try {
            result = await runPlanLeg(sdk, lr.def, {
                ...session.planSettings(sdk, rate, epilogues.safe),
                route: { name: r.def.name, runId: routeRunId, leg: rowName(lr) },
                bank: lr.bank,
                purse: lr.purse,
                ...(lr.handover && { handover: lr.handover }),
                ...(lr.waitsOut && { waitsOut: lr.waitsOut }),
                owesCure: () => !!job.deaths?.owesCure(),
                ...(loaded && { file: loaded.path }),
                stops: lr.stops,
                handles,
                onResult: held => {
                    leg.held = held;
                },
                // As the plan path: the epilogue, then the floor check. A clean boundary (done, not under attack) runs none.
                // No logout after a done leg: the next one takes over, and after the last `leaveRoute` sees to the bot.
                epilogue: (res, append) =>
                    epilogues.keeps(res).status !== 'done' || underAttack()
                        ? epilogues.after(res, append, { leaving: legMayLogOut(res, !!args.goOn) })
                        : Promise.resolve(res),
            });
        } catch (e) {
            if (stopping()) return killedLeg();
            handles.watchdog?.finish();
            r.leg = null;
            throw e;
        }
        // A kill (SIGTERM, SIGHUP or SIGINT) printed the route so far with this leg: it is not handed back to the route.
        if (stopping()) return killedLeg();
        const found = handles.watchdog?.finish() ?? [];
        r.leg = null;
        session.lastLegLog = handles.log;
        return found.length > 0 ? { ...result, watchdog: found } : result;
    };
    return async lr => {
        await beginRun(session, sdk);
        return play(lr);
    };
}

/** Never settles: a leg cut short by a signal hands nothing back to the route, whose RESULT is the signal path's. */
const killedLeg = (): Promise<never> => new Promise<never>(() => {});

/** A plan of `specs` whose file is no longer what this process loaded, as the reason for a new one to take over. */
function changedPlan(specs: LegSpec[], plans: RouteRun['plans']): string | null {
    for (const spec of specs) {
        const loaded = plans.get(spec);
        if (!loaded) continue;
        try {
            if (readFileSync(loaded.path, 'utf8') !== loaded.source) return `${spec.name}: ${loaded.path} has changed`;
        } catch {
            // being written: asked again after the next leg
        }
    }
    return null;
}

/**
 * One of the route's bank opens (lib/route-bank.ts: before selection, and again before a later leg that needs it) as a
 * live task run of its own, with its log, recording and journal line; the epilogue follows a run that stops the route.
 */
async function openBankOnce(job: RouteJob, stops: StopCondition[]): Promise<RouteBankOpen> {
    const { session, epilogues, sdk } = job;
    const task = await loadTask('bank');
    await beginRun(session, sdk);
    let last: LiveRun | null = null;
    const append = (event: Record<string, unknown>) => last?.append(event);
    const play = (
        def: typeof task,
        params: unknown,
        runStops: StopCondition[],
        observe?: (s: BotWorldState) => void,
    ): Promise<TaskResult> =>
        playTask(session, sdk, def, {
            params,
            stops: runStops,
            observe,
            opened: live => {
                last = live;
            },
        });
    const opened = await openRouteBank({
        state: () => readPinned(sdk),
        cure: () => wakeAtStart(wakeHost(job)),
        stops,
        // Out by a teleport the pack can cast, Lumbridge (no bank) last; the epilogue deals with what still attacks.
        // Not to be left: the route goes on from where the bot gets to.
        escape: async refused => {
            const s = sdk.getState();
            const spell = s && escapeSpell(s, RECOVERY_SPELLS);
            if (spell) session.journalLeg('bank open escape', await play(await loadTask('teleport'), { spell }, []));
            await epilogues.after(refused, append, { leaving: false });
        },
        leaveWilderness: async () => {
            // by a `travel` that asks for no food
            const out = { to: EDGEVILLE_BANK, tolerance: 3, wilderness: true, flee: true };
            const left = await play(await loadTask('travel'), out, stops);
            session.journalLeg('bank open way out', left);
            return left;
        },
        run: (params, bankStops, observe) => play(task, params, bankStops, observe),
        stopping: session.stopping,
    });
    session.journalLeg('bank open', opened.result);
    if ('status' in opened) await epilogues.after(opened.result, append);
    return opened;
}
