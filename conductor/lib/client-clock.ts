// One clock for a bot over all the game clients that play it. A client process counts its ticks from 0, and its message
// numbers and its count of lives with them, so one that takes another's place in the middle of a run (a crash, a kill)
// would set back every deadline and stamp the run holds. Here its ticks go on from the last one seen by the time that has
// passed, as they do for a client that played on while the line was down: to the run it is a gap in the states.
//
// It is the one place that does so: `pinOf` (core/drivers/live.ts) reads every state a run, a plan or a recording sees
// through it. What listens to the SDK itself (bank-record.ts, theft-memory.ts, shop-audit.ts, deaths.ts, and in the pin
// poison.ts and hidden-drops.ts) still sees the client's own ticks and tells a new login by their going back.
import type { BotWorldState } from '../../sdk/types';
import { DIED_UNSEEN_TICKS, diedUnseen } from './deaths';
import { GAME_MESSAGE_SYSTEM } from './poison';
import { TICK_MS } from './util';

/** The states kept to know a late one by. They come in order over one connection, so one that is late at all is not older. */
const KEPT_STATES = 50;
/** The last tick lengths a tick is taken from (their median), and the fewest that give one: until then the real server's. */
const GAPS_KEPT = 15;
const GAPS_NEEDED = 5;
/** The death message of a death no client saw; it matches DEATH_MESSAGE. */
export const UNSEEN_DEATH_MESSAGE = 'Oh dear, you are dead! (no client saw it)';
/** How long it stands among the messages. */
const UNSEEN_DEATH_TICKS = 100;

/** A state read by a `clientClock`. */
interface ClockedState extends BotWorldState {
    /** The tick of the first state of the client it is from; absent for the first client. */
    clientSince?: number;
}
/** The tick before which nothing is known of the ticks just gone: another client played then, or none. 0 for the first one. */
export const clientSince = (s: BotWorldState): number => (s as ClockedState).clientSince ?? 0;

/** What a new client's counts are off by. */
interface Shift {
    since: number;
    tick: number;
    revision: number;
    lives: number;
    respawns: number;
    refused: number;
    unset: number;
}
const NONE: Shift = { since: 0, tick: 0, revision: 0, lives: 0, respawns: 0, refused: 0, unset: 0 };

/** Logged in, with the account sent: a state from before shows no Hitpoints, which reads as dead. */
const usable = (s: BotWorldState): boolean => s.inGame && !!s.player && s.player.maxHp > 0;

const same = (a: BotWorldState, b: BotWorldState): boolean =>
    a.tick === b.tick && a.revision === b.revision && JSON.stringify(a) === JSON.stringify(b);

/** `s` with every tick and count of its client moved by `by`. */
function shifted(s: BotWorldState, by: Shift): ClockedState {
    // -1 and null say never
    const at = <T extends number | null | undefined>(tick: T): T =>
        (typeof tick === 'number' && tick >= 0 ? tick + by.tick : tick) as T;
    const event = <T extends { tick: number; observationId?: number }>(e: T): T => ({
        ...e,
        tick: at(e.tick),
        ...(e.observationId !== undefined && { observationId: e.observationId + by.revision }),
    });
    const fast = <T extends { tick: number }>(e: T): T => ({ ...e, tick: at(e.tick) });
    const p = s.player;
    return {
        ...s,
        clientSince: by.since,
        tick: at(s.tick),
        ...(s.revision !== undefined && { revision: s.revision + by.revision }),
        player: p && {
            ...p,
            lifeId: p.lifeId + by.lives,
            respawnCount: p.respawnCount + by.respawns,
            lastDeathTick: at(p.lastDeathTick),
            combat: { ...p.combat, lastDamageTick: at(p.combat.lastDamageTick) },
        },
        nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, lastCombatTick: at(n.lastCombatTick) })),
        gameMessages: s.gameMessages.map(event),
        recentDialogs: s.recentDialogs.map(event),
        combatEvents: s.combatEvents.map(event),
        ...(s.opFeedback && {
            opFeedback: {
                ...s.opFeedback,
                mapFlagUnsetCount: s.opFeedback.mapFlagUnsetCount + by.unset,
                lastMapFlagUnsetTick: at(s.opFeedback.lastMapFlagUnsetTick),
                opRejectedCount: s.opFeedback.opRejectedCount + by.refused,
                lastOpRejectedTick: at(s.opFeedback.lastOpRejectedTick),
            },
        }),
        ...(s.fastKbdAttackTick !== undefined && { fastKbdAttackTick: at(s.fastKbdAttackTick) }),
        ...(s.fastKbdPrayerOn && { fastKbdPrayerOn: fast(s.fastKbdPrayerOn) }),
        ...(s.fastKbdPrayerOff && { fastKbdPrayerOff: fast(s.fastKbdPrayerOff) }),
    };
}

export interface ClientClock {
    /** A client took another's place this often, and the ticks no state came for at the last time. */
    readonly replaced: number;
    readonly missed: number;
    /**
     * `raw`, a state as the SDK has it, read by `pin` and moved to the one clock. The last state again for one that came
     * late or twice, and for a new client's until its login is complete: neither says anything of now, nor does `pin` see it.
     */
    read(raw: BotWorldState): BotWorldState;
}

/** Fed every state of one bot in order; one asked for again is not counted twice. */
export function clientClock(pin: (s: BotWorldState) => BotWorldState, now = () => performance.now()): ClientClock {
    const kept: BotWorldState[] = [];
    let raw: BotWorldState | null = null;
    let out: BotWorldState | null = null;
    /** When the newest tick came, and the milliseconds between the last ticks that came one after another. */
    let tickAt = 0;
    let gaps: number[] = [];
    let by = NONE;
    let replaced = 0;
    let missed = 0;
    /** The last state before this client, while it may still show that the bot died after it. */
    let before: BotWorldState | null = null;
    let diedAt: number | null = null;

    /** The ticks since the newest one, at the first state `s` of a new client: at least all it has counted. */
    const ticksSince = (s: BotWorldState): number => {
        const tickMs = gaps.length < GAPS_NEEDED ? TICK_MS : gaps.toSorted((a, b) => a - b)[gaps.length >> 1]!;
        return Math.max(1, s.tick, Math.round((now() - tickAt) / Math.max(1, tickMs)));
    };
    const takeOver = (last: BotWorldState, s: BotWorldState) => {
        missed = ticksSince(s);
        replaced++;
        by = {
            since: last.tick + missed,
            tick: last.tick + missed - s.tick,
            revision: last.revision ?? 0,
            lives: (last.player?.lifeId ?? 0) - s.player!.lifeId,
            respawns: (last.player?.respawnCount ?? 0) - s.player!.respawnCount,
            refused: last.opFeedback?.opRejectedCount ?? 0,
            unset: last.opFeedback?.mapFlagUnsetCount ?? 0,
        };
        gaps = [];
        // one that came and went before the pack showed knew no more than this one
        before ??= last;
        diedAt = null;
    };
    /** `s` with the server's word of a death that came while no client was there. */
    const withDeath = (s: BotWorldState): BotWorldState => {
        if (before && diedUnseen(before, s)) {
            diedAt = s.tick;
            before = null;
        } else if (before && s.tick - by.since > DIED_UNSEEN_TICKS) before = null;
        if (diedAt === null || s.tick - diedAt > UNSEEN_DEATH_TICKS) return s;
        const message = {
            type: GAME_MESSAGE_SYSTEM,
            text: UNSEEN_DEATH_MESSAGE,
            sender: '',
            tick: diedAt,
            fromSelf: false,
            // newer than all the client before it said
            observationId: by.revision + 1,
        };
        return { ...s, gameMessages: [message, ...s.gameMessages] };
    };

    return {
        get replaced() {
            return replaced;
        },
        get missed() {
            return missed;
        },
        read(s) {
            if (s === raw && out) return out;
            if (raw && out) {
                // The numbers of its publications tell a new client from a last one hardly older: a client gives each
                // number once, so the last one again with something else in it is another client's.
                const back = s.tick < raw.tick || (s.revision ?? Infinity) <= (raw.revision ?? -1);
                if (kept.some(k => k !== s && same(k, s))) return out;
                if (back) {
                    if (!usable(s)) return out;
                    takeOver(out, s);
                }
            }
            const t = now();
            if (raw && s.tick === raw.tick + 1) gaps.push(t - tickAt);
            if (gaps.length > GAPS_KEPT) gaps.shift();
            if (s.tick !== raw?.tick) tickAt = t;
            raw = s;
            kept.push(s);
            if (kept.length > KEPT_STATES) kept.shift();
            const pinned = pin(s);
            out = by === NONE ? pinned : withDeath(shifted(pinned, by));
            return out;
        },
    };
}
