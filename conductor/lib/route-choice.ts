// Which leg a `--go-on` route plays next. Pure: it sees the account through `view` and changes nothing but what it notes itself.
import { asAfterDeath, type DeathBook, PLAYER_KILLS } from './deaths';
import { type FailureBook, PROGRESS_CEILING, type RepeatBlock } from './leg-failures';
import type { PlanView, Predicate } from './plan';
import type { RestockBook } from './restock';
import type { Leg, RouteDef } from './route';
import { legGoesWild } from './wild-leg';
import { EARN_MARGIN, holdings, ownedCoins, owning, sumsToGo, takes, untilOf } from './route-coins';
import { type Holdings, type LegSources, needsLost, waitsFor } from './route-needs';
import type { RouteStopKind } from './route-result';
import type { SkippedLeg } from './route-start';
import { known } from './route-view';

/** A leg a `--go-on` route has put off: how its last try ended. */
export interface PutOffLeg {
    leg: string;
    kind: RouteStopKind;
    reason: string;
    code?: string;
    /** The times it ran in this process; 0 for one its ledger refused at the start. */
    tries: number;
}
/** A leg that waits for another, and for what of it. */
export interface WaitingLeg {
    leg: string;
    for: string;
    why: string;
}

/** How often a `--go-on` process runs one leg: the first run and one retry. */
const GO_ON_TRIES = 2;
/** A leg that takes no more coins than this goes before one that earns and stands aside (Leg.topsUp): the legs put off hardly miss them. */
const SMALL_CHANGE = 1_000;

/**
 * Which leg a `--go-on` route plays next. Everything the choice hangs on is in here: what each leg waits for, what is put
 * off, left behind, made once, undone by a death, held back by one.
 */
export interface LegChoice {
    /** The first leg in order that can be played now; a put-off one only once no other can, and a leg has been done since it failed. */
    next(): Leg | undefined;
    /** The coins, pack and bank together, the leg `next` gave last is to earn up to (PlanView.purse `upTo`); none: its own goal. */
    readonly upTo: number | undefined;
    /** That leg has them: none are earned for the leg they are for again, whether it goes now or not. */
    earned(): void;
    /** Whether the route is through with the leg, in this process or one before (Leg.once): not merely put off. */
    isBehind(leg: Leg): boolean;
    /** Whether the leg's `until` holds, with the purse it would be played with; undefined when that is not known. */
    isMet(leg: Leg, view?: PlanView): boolean | undefined;
    /** What the leg and its preps run, as one text. */
    asItIs(leg: Leg): string;
    /** The ledger's block on the leg (or a prep of it) that would run now; none for one put off, which has had its try. */
    refusal(leg: Leg): RepeatBlock | null;
    /** The legs put off, how their last tries ended. */
    putOffs(): { leg: Leg; said: PutOffLeg }[];
    /** Its try ended in `stop`; `ran`: it counts as one. */
    putOff(leg: Leg, stop: { kind: RouteStopKind; reason: string; code?: string }, ran: boolean): PutOffLeg;
    /** It is through: done, or passed by. `ran`: it was played. */
    finished(leg: Leg, ran: boolean): void;
    /** The bot has died: a leg done before may be undone. */
    died(): void;
    /** The legs played to their end so far. */
    readonly done: number;
    /** Who waits for whom. */
    waiting(): WaitingLeg[];
    /** The legs still to be done, and those of them that deaths hold back. */
    undone(): { legs: Leg[]; barred: { leg: string; why: string }[] };
    /** Whether all of `undone` are held back by deaths, or wait for nothing but legs that are: another process would play none either. */
    allBarred(undone: readonly Leg[]): boolean;
    /** Whether the mark of a player's kill is all that holds the leg back: a wait brings it. */
    onlyResting(leg: Leg): boolean;
}

const names = (legs: readonly Leg[]) => legs.map(l => l.name).join(', ');

export function legChoice(o: {
    route: RouteDef;
    pending: readonly Leg[];
    skipped: readonly SkippedLeg[];
    /** `--from`: what earlier processes noted of the legs does not count. */
    from?: string | undefined;
    view(): PlanView;
    sources: LegSources;
    failures: Pick<FailureBook, 'block' | 'fingerprintOf'>;
    deaths: DeathBook;
    restocks?: RestockBook | undefined;
    warn(line: string): void;
}): LegChoice {
    const { route, pending, skipped, view, sources, failures, deaths, restocks, warn } = o;
    const free = o.from === undefined;
    /** The legs left to play, in the route's order. */
    let open = [...pending];
    const isBehind = (leg: Leg) => !open.includes(leg);
    const isMet = (leg: Leg, v = view()) => known(untilOf(pending, leg, isBehind), v);
    /** The leg that does the rest of `leg` after a dead end (Leg.standIn), where this route has it. */
    const standInOf = (leg: Leg) => route.legs.find(l => l.name === leg.standIn);
    const asItIs = (leg: Leg) => [leg, ...(leg.prep ?? [])].map(l => failures.fingerprintOf(l, l.name)).join('|');
    // The process before went past these: until a leg is done they would end where they did, each walk and wait again.
    const isLeft = (leg: Leg) => {
        if (!free || leg.skip !== undefined) return false;
        const rest = standInOf(leg);
        if (rest && isMet(rest) === true) return false;
        return !!restocks?.isLeft(leg.name, asItIs(leg));
    };
    /** The errands made once in this process (Leg.once). */
    const errands = new Set<string>();
    const isMade = ({ skip, once }: Leg) =>
        free &&
        skip === undefined &&
        once !== undefined &&
        (errands.has(once.errand) || !!restocks?.isMade(once.errand));
    const noteMade = ({ once }: Leg) => {
        if (!once) return;
        errands.add(once.errand);
        restocks?.made(once.errand);
    };
    // what the visit brought is held: it was made, by a process that kept no note of it
    for (const { leg } of skipped) if (leg.once?.made && known(leg.once.made, view()) === true) noteMade(leg);
    const made = pending.filter(isMade);
    if (made.length) warn(`not played, made once before: ${names(made)}`);
    const behind = pending.filter(leg => !made.includes(leg) && isLeft(leg));
    if (behind.length)
        warn(
            `not played, left behind by an earlier process, no leg done since or its stand-in still to do: ${names(behind)}`,
        );
    open = pending.filter(leg => !made.includes(leg) && !behind.includes(leg));
    /** Those of them put off, each with the count of legs done when it was. */
    const off = new Map<Leg, { said: PutOffLeg; at: number }>();
    const close = (leg: Leg) => open.splice(open.indexOf(leg), 1);
    /** The legs that ran to their end: a put-off one is tried again only when one more has. */
    let done = 0;

    /** What a leg may need of an earlier one, read once a pair. */
    const needs = new Map<string, string | null>();
    /** The first leg before `leg` still to be played, and not `besides`, that it may need something of, and what. */
    const waitingFor = (leg: Leg, besides?: ReadonlySet<Leg>, v = view()): Omit<WaitingLeg, 'leg'> | null => {
        let now: Holdings | undefined;
        for (const earlier of open) {
            if (earlier === leg) return null;
            // a placeholder is never played, so nothing is got from it to wait for
            if (earlier.skip !== undefined || besides?.has(earlier) || isMet(earlier, v)) continue;
            const key = `${leg.name}\0${earlier.name}`;
            let why = needs.get(key);
            if (why === undefined) {
                why = waitsFor(leg, earlier, sources);
                needs.set(key, why);
            }
            // what is needed at all is read once; whether it is there by now, each time
            if (why !== null) {
                now ??= holdings(open, leg, v);
                why = waitsFor(leg, earlier, sources, now);
            }
            if (why !== null) return { for: earlier.name, why };
        }
        return null;
    };

    /** The legs whose `until` held when they were passed: a death may undo one. */
    const passed = new Set(free ? skipped.map(s => s.leg).filter(l => l.skip === undefined) : []);
    let undo = false;
    /** After a death: puts the legs that it undid back in `open`, in route order, as a new process would find them. */
    const reopen = () => {
        const v = view();
        undo = false;
        for (const leg of passed) {
            const is = isMet(leg, v);
            // hangs on a bank not read since: asked again
            if (is === undefined) undo = true;
            if (is !== false) continue;
            passed.delete(leg);
            if (!isMade(leg)) open.push(leg);
        }
        open.sort((a, b) => route.legs.indexOf(a) - route.legs.indexOf(b));
    };
    /** Why deaths keep a leg from being played, or null; `marked`: whether the mark of a kill counts. */
    const barred = (leg: Leg, marked = true): string | null => {
        const v = view();
        const wild = () => legGoesWild(leg, sources.plan, v);
        // the plans are asked only once the kills are many enough
        const tooWild = deaths.kills >= PLAYER_KILLS && wild();
        const killed = marked || tooWild ? deaths.heldByKills(leg.name, tooWild) : null;
        return killed ?? deaths.refuses(leg.name) ?? needsLost(leg, deaths.lost, sources, v);
    };

    const blockOn = (leg: Leg) => failures.block({ ...route, legs: [leg] }, view());
    /** Its rows let it have no retry: the ceiling is reached, or the time they refuse it for is not over. */
    const isSpent = (leg: Leg) =>
        blockOn(leg)?.rows.some(
            ({ rec }) => rec.refusedTill !== undefined || rec.count + (rec.progressedRuns ?? 0) >= PROGRESS_CEILING,
        ) ?? false;
    const isPlayable = (leg: Leg, besides?: ReadonlySet<Leg>) =>
        leg.skip !== undefined || isMet(leg) === true || (barred(leg) === null && waitingFor(leg, besides) === null);
    /** Whether the leg can be played but for those it stands in for, which will not come. */
    const isPlayableInstead = (leg: Leg) =>
        isPlayable(leg, new Set(open.filter(l => l.standIn === leg.name || l.name === leg.insteadOf)));
    // once: a capped leg costs its whole cap again. A death is no fault of the leg's, so it waits for no other to be
    // done first: `barred` counts those.
    const hasTryLeft = (leg: Leg) => (off.get(leg)?.said.tries ?? 0) < GO_ON_TRIES && !isSpent(leg);
    const isRetryable = (leg: Leg) => {
        const was = off.get(leg);
        return !!was && hasTryLeft(leg) && (was.at !== done || was.said.code === 'died');
    };
    /** The leg took process after process down: tried again when no other can be played, so it holds none up. */
    const isLast = (leg: Leg) => free && !!restocks?.isLast(leg.name, asItIs(leg));
    const crashes = (leg: Leg) => restocks?.crashes(leg.name) ?? 0;

    const isNext = (leg: Leg) => !off.has(leg) && isPlayable(leg) && !isLast(leg);

    /** The legs whose coins were earned, sum and all: another time none are, so no leg and its earner go round in turns. */
    const earnedFor = new Set<Leg>();
    /**
     * What `leg` is to earn up to, when legs before it that are not put off lack nothing but coins: the least that lets one of
     * them go. None for a leg whose turn has come, as nothing before it is left but what is put off or waits for more than
     * coins: its own goal stands.
     */
    const earnsFor = (leg: Leg): { sum: number; for: Leg } | undefined => {
        // one that is met is only passed
        if (!leg.refills || isMet(leg) === true) return;
        const v = view();
        let least: { sum: number; for: Leg } | undefined;
        for (const l of open.slice(0, open.indexOf(leg))) {
            if (l.skip !== undefined || l.refills || off.has(l) || earnedFor.has(l) || isLast(l)) continue;
            if (barred(l) !== null || blockOn(l)) continue;
            const goesWith = (coins: number) => waitingFor(l, undefined, owning(v, coins)) === null;
            const sum = sumsToGo(open, l, v).find(s => goesWith(s) && goesWith(s + EARN_MARGIN));
            if (sum !== undefined && sum < (least?.sum ?? Infinity)) least = { sum, for: l };
        }
        return least && { sum: least.sum + EARN_MARGIN, for: least.for };
    };
    /** What the leg `next` gave last earns, and for which leg: not known of a sum a process before set. */
    let earning: { sum: number; for?: Leg } | undefined;
    /** `leg` is played next, first try or retry: for the coins of a leg before it where one lacks only those. */
    const playing = (leg: Leg | undefined): Leg | undefined => {
        earning = leg && earnsFor(leg);
        if (leg && earning) warn(`${leg.name}: earns up to ${earning.sum} coins, for ${earning.for!.name}`);
        return leg;
    };
    /** Whether the leg whose pay `leg` tops up can still come: itself put off with a try left, or behind one that can be played. */
    const standsAside = (leg: Leg): boolean => {
        const pays = open.find(l => l.name === leg.topsUp);
        if (!pays || isMet(pays) === true || (off.has(pays) && !hasTryLeft(pays))) return false;
        return open
            .slice(0, open.indexOf(pays) + 1)
            .some(
                l => l.skip === undefined && (off.has(l) ? hasTryLeft(l) : isPlayableInstead(l)) && barred(l) === null,
            );
    };

    /** Come back for its shelf: before the legs in front of it, which this route has passed already. */
    const resume = [restocks?.waiting()];
    // Or cut off in it with the process before: nothing says the legs in front of it can be played from there. After a
    // death it takes its turn again, behind those that get back what was lost.
    // One that was to earn for another (`upTo`) and has is no more in the middle of anything: the choice is made afresh.
    const cut = free && !asAfterDeath(view().state) ? restocks?.cutOff() : null;
    if (cut && ownedCoins(view()) < (cut.upTo ?? Infinity)) resume.push(cut.leg);

    return {
        isBehind,
        isMet,
        asItIs,
        refusal: leg => (off.has(leg) ? null : blockOn(leg)),
        // a retry comes last: with the same code it mostly fails the same way, and each one costs its walk. Then only a leg
        // is left that stands in for one put off, and then those that go down with their process, in turns: the fewest times first.
        next() {
            if (undo) reopen();
            const back = resume
                .splice(0)
                .map(name => open.find(l => l.name === name))
                .find(l => l && l.skip === undefined && !isLast(l) && !isMet(l) && !barred(l));
            if (back && back.name === cut?.leg) {
                earning = cut.upTo === undefined ? undefined : { sum: cut.upTo };
                return back;
            }
            if (back) return playing(back);
            const first = open.find(isNext);
            const aside = first && !earnsFor(first) && standsAside(first) ? first : undefined;
            if (first && !aside) return playing(first);
            return playing(
                open.find(leg => leg !== aside && isNext(leg) && takes(leg, view()) <= SMALL_CHANGE) ??
                    open.find(leg => isRetryable(leg) && isPlayable(leg)) ??
                    open.find(leg => !off.has(leg) && isPlayableInstead(leg) && !isLast(leg)) ??
                    open
                        .filter(leg => !off.has(leg) && isPlayableInstead(leg))
                        .sort((a, b) => crashes(a) - crashes(b))[0] ??
                    aside,
            );
        },
        get upTo() {
            return earning?.sum;
        },
        earned() {
            if (earning?.for) earnedFor.add(earning.for);
        },
        putOffs: () => [...off].map(([leg, { said }]) => ({ leg, said })),
        putOff(leg, { kind, reason, code }, ran) {
            const tries = (off.get(leg)?.said.tries ?? 0) + (ran ? 1 : 0);
            const said: PutOffLeg = { leg: leg.name, kind, reason, ...(code !== undefined && { code }), tries };
            off.set(leg, { said, at: done });
            return said;
        },
        finished(leg, ran) {
            restocks?.ended(leg.name);
            close(leg);
            if (leg.skip === undefined && isMet(leg) === true) passed.add(leg);
            off.delete(leg);
            // with `made`, a leg found done on the bank counts too
            const isErrandMade: Predicate = v => leg.once?.made?.(v, ran) ?? ran;
            if (leg.once && known(isErrandMade, view()) === true) {
                noteMade(leg);
                open.filter(isMade).forEach(close);
            }
            if (!ran) return;
            done++;
            const v = view();
            if (isMet(leg, v) !== false) restocks?.reached();
            // one that has enough brings a supply, which the leg after it may use up
            else if (leg.onlySaves || !leg.enough || known(leg.enough, v) !== true)
                restocks?.leave(leg.name, asItIs(leg), standInOf(leg)?.name);
        },
        died: () => void (undo = true),
        get done() {
            return done;
        },
        waiting: () =>
            open.flatMap(leg => {
                const w = off.has(leg) ? null : waitingFor(leg);
                return w ? [{ leg: leg.name, ...w }] : [];
            }),
        undone() {
            const legs = open.filter(l => l.skip === undefined && isMet(l) !== true);
            return {
                legs,
                // a leg barred since an earlier process died in it was not even put off
                barred: legs.flatMap(l => {
                    const why = barred(l);
                    return why ? [{ leg: l.name, why }] : [];
                }),
            };
        },
        onlyResting: leg => deaths.resting(leg.name) > 0 && barred(leg, false) === null && waitingFor(leg) === null,
        allBarred(undone) {
            const stuck = new Set<Leg>();
            for (const l of undone)
                if (barred(l) !== null || (waitingFor(l) !== null && waitingFor(l, stuck) === null)) stuck.add(l);
            return undone.some(l => barred(l) !== null) && stuck.size === undone.length;
        },
    };
}
