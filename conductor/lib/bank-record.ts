// The bank kept between processes, conductor/runs/<bot>/bank.json. A route whose predicates read the bank opens one
// before its first leg, about 50 ticks of walk and wait each time a process starts and up to 660 far from any bank. The
// bank changes only while it is open (but for Peer the Seer, who banks a whole pack: `emptied`), so what a run-task saw as
// it shut still holds, whatever ends the process, as long as nothing else has played the account since. Every run-task
// keeps the record, whatever it runs:
// - On disk before the first bank packet can go out it is marked `old` (in doubt), and it holds again once the bank is
//   shut and its contents are known. A process killed (SIGKILL) in between leaves it in doubt.
// - Beside it, bank-tick.json has the last tick the process saw (LastTick), written without holding up the run. A start
//   trusts a record that holds when the account is `asLeft`, or `untouched` says that nobody can have been at a bank
//   since that tick.
// A record in doubt only tells which leg is next where no bank can be reached (RouteDeps.oldBank).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import type { BankNote } from '../actions/context';
import { type BankMemory, bankMemory } from './bank-memory';
import { REPO_ROOT } from './env';
import { needsEpilogue } from './epilogue';
import { replaceFile } from './kept-file';
import { errMessage } from './util';

export const bankRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'bank.json');
export const lastTickPath = (recordPath: string): string => recordPath.replace(/\.json$/, '-tick.json');

/** The account as a process left it. */
interface Left {
    /** `bankKey` of that state. */
    key: string;
    x: number;
    z: number;
}

interface BankRecordFile extends Left {
    /** bot.env's SERVER: a worker moved to another stack has another bank. */
    server: string;
    /** '' while a process runs. */
    key: string;
    counts: [string, number][];
    /** In doubt: the bank as seen at some time before, which may have changed since. */
    old?: true;
}

/** The last tick a process saw, as far as it was written. */
export interface LastTick extends Left {
    /** The client's tick: a new client process counts from 0 again. */
    tick: number;
    /** Wall clock, ms. */
    at: number;
    xp: [string, number][];
}

const items = (list: BotWorldState['inventory']) => list.map(i => [i.slot, i.id, i.count]);
const xpOf = (s: BotWorldState): [string, number][] => s.skills.map(k => [k.name, k.experience]);

/**
 * What must be unchanged for a bank seen earlier to still hold: the XP in every skill, the pack and what is worn. Null
 * for a state that has no skills yet (the first ones after a login).
 */
export function bankKey(s: BotWorldState | null): string | null {
    if (!s?.player || s.skills.length === 0) return null;
    return JSON.stringify([xpOf(s), items(s.inventory), items(s.equipment)]);
}

/** How far a bot can still walk by itself after its process ended: a walk sent goes no further than the loaded map. */
const WALKS_ON = 64;
/** The account as it was left, and near there: someone else's trip to a bank may have ended with the same pack. */
const asLeft = (left: Left | null, s: BotWorldState): boolean =>
    left?.key === bankKey(s) &&
    Math.max(Math.abs(left!.x - s.player!.worldX), Math.abs(left!.z - s.player!.worldZ)) <= WALKS_ON;

/**
 * Everything carried and worn gone in a tick, with no bank open: Peer the Seer has banked it, without a word of what. (Or a
 * death took it; that costs one opening of a bank.)
 */
const emptied = (was: BotWorldState | null, s: BotWorldState): boolean =>
    !!was &&
    was.inventory.length + was.equipment.length > 1 &&
    s.inventory.length + s.equipment.length === 0 &&
    bankKey(s) !== null;

/** Wall time a tick may take, and what a start may add to it: more says another client counted the ticks. */
const SLOWEST_TICK_MS = 1000;
const WALL_SLACK_MS = 5000;

/**
 * Whether nobody can have been at a bank between `last` and `s`: the same client has counted fewer ticks since than the
 * way from the nearest bank to where the bot stands takes (`away`, asked only when the rest holds), and no XP is lower.
 */
export function untouched(last: LastTick, s: BotWorldState, now: number, away: () => number): boolean {
    const ticks = s.tick - last.tick;
    const wall = now - last.at;
    if (ticks < 0 || wall < 0 || wall > ticks * SLOWEST_TICK_MS + WALL_SLACK_MS) return false;
    const xp = new Map(xpOf(s));
    return last.xp.every(([name, was]) => (xp.get(name) ?? -1) >= was) && ticks < away();
}

/** How a run, or one leg of a route, ended. */
interface End {
    status: string;
    reason?: string;
}

const blames = (status: string, reason: string) =>
    (status === 'failed' || status === 'stuck' || status === 'error') && needsEpilogue({ status, reason }, true);

/**
 * Whether a run ended in a way that a wrong bank could be behind: it, or a leg it played on after, failed, got stuck or hit
 * an error, for another reason than a client that is gone. A stop (a kill, a cap, new code) says nothing against the bank.
 */
export function mayBlameBank(r: End & { stop?: { reason: string }; legs?: readonly End[] }): boolean {
    return blames(r.status, r.stop?.reason ?? r.reason ?? '') || !!r.legs?.some(l => blames(l.status, l.reason ?? ''));
}

/** Removes the bot's record: its save was replaced, and a bank with it. */
export function dropBankRecord(path: string): void {
    rmSync(path, { force: true });
    rmSync(lastTickPath(path), { force: true });
}

function readJson<T>(path: string, ok: (r: Partial<T>) => boolean): T | null {
    if (!existsSync(path)) return null;
    try {
        const r = JSON.parse(readFileSync(path, 'utf8')) as Partial<T> | null;
        return r && ok(r) ? (r as T) : null;
    } catch {
        return null;
    }
}
const readRecord = (path: string) =>
    readJson<BankRecordFile>(
        path,
        r => typeof r.server === 'string' && typeof r.key === 'string' && Array.isArray(r.counts),
    );
const readLastTick = (path: string) =>
    readJson<LastTick>(
        lastTickPath(path),
        r => typeof r.tick === 'number' && typeof r.at === 'number' && typeof r.key === 'string' && Array.isArray(r.xp),
    );

const leftAt = (s: BotWorldState, key: string): Left => ({ key, x: s.player!.worldX, z: s.player!.worldZ });

/** Ticks an unchanged account goes unwritten: they count as passed at the next start. */
const IDLE_WRITE_TICKS = 5;

/** Of a record while its process runs. */
const RUNNING: Left = { key: '', x: 0, z: 0 };

/** Writes the last tick beside the record, one write at a time and never waited for: a state that comes meanwhile is left out. */
function lastTickWriter(path: string, warn: (msg: string) => void) {
    const file = lastTickPath(path);
    let writing = false;
    let warned = false;
    let written = { tick: -Infinity, key: '' };
    return (s: BotWorldState): void => {
        if (writing || s.tick === written.tick) return;
        const key = bankKey(s);
        if (key === null || (key === written.key && s.tick >= written.tick && s.tick - written.tick < IDLE_WRITE_TICKS))
            return;
        written = { tick: s.tick, key };
        writing = true;
        const last: LastTick = { ...leftAt(s, key), tick: s.tick, at: Date.now(), xp: xpOf(s) };
        mkdir(dirname(file), { recursive: true })
            .then(() => writeFile(`${file}.tmp`, JSON.stringify(last)))
            .then(() => rename(`${file}.tmp`, file))
            .catch((e: unknown) => {
                if (!warned) warn(`last tick not kept: ${errMessage(e)}`);
                warned = true;
            })
            .finally(() => {
                writing = false;
            });
    };
}

/** What the recorder reads of the SDK. */
interface BankSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (s: BotWorldState) => void): () => void;
}

export interface BankRecorder {
    /** The last process's bank, where it still holds at this one's start; null otherwise. */
    readonly kept: ReadonlyMap<string, number> | null;
    /** The bank as last seen by any process before, where nothing says that it still holds; null when there is `kept`. */
    readonly old: ReadonlyMap<string, number> | null;
    /** The bank as this process has seen it open, while nothing puts that in doubt; else null. */
    seen(): ReadonlyMap<string, number> | null;
    /** What an op says of the moves it makes (BankMemory.note). */
    note(note: BankNote): void;
    /**
     * The safety step begins (after a run, also between a route's legs): it moves without notes, so a bank it works is in
     * doubt until the next opening. The function returned ends it.
     */
    unnoted(): () => void;
    /**
     * Writes the bank as last known for the next process, once. `failed`: `mayBlameBank` of its result; a kept bank it never saw for
     * itself is then put in doubt, so a wrong one is read afresh by the rerun and not trusted a second time.
     */
    save(failed: boolean): void;
}

const recorders = new WeakMap<object, BankRecorder>();

/** An op's bank note from a live run on `sdk` (openLiveRun). */
export const noteBank = (sdk: object, note: BankNote): void => recorders.get(sdk)?.note(note);
/** BankRecorder.unnoted of the live run on `sdk`. */
export const bankUnnoted = (sdk: object): (() => void) => recorders.get(sdk)?.unnoted() ?? (() => {});

/**
 * Follows the bank on `sdk` for the life of the process, from the last process's record where that still holds.
 * `ticksFromBank`: the least ticks from a bank to where the bot stands (lib/bank-away.ts).
 */
export function recordBank(
    sdk: BankSource,
    o: { path: string; server: string; warn(msg: string): void; ticksFromBank(s: BotWorldState): number },
): BankRecorder {
    const first = sdk.getState();
    const file = readRecord(o.path);
    const lastTick = readLastTick(o.path);
    const known = file?.server === o.server ? new Map(file.counts) : null;
    // Two ways to be wrong are accepted here. A save loaded from another worktree does not drop this worktree's record
    // (each has its own conductor/runs): do not load saves from several worktrees onto one worker. And a script or a person
    // who works the bank and comes back near the same place with the same pack, worn items and XP is not noticed.
    const holds = (): boolean => {
        if (!known || file?.old || !first || bankKey(first) === null) return false;
        if (asLeft(file, first) || asLeft(lastTick, first)) return true;
        return !!lastTick && untouched(lastTick, first, Date.now(), () => o.ticksFromBank(first));
    };
    const held = holds();
    const kept = held ? known : null;
    /** The record on disk is in doubt, or there is none. */
    let doubt = !held;
    const write = (counts: ReadonlyMap<string, number>, how: Left | 'old') => {
        const record: BankRecordFile = {
            server: o.server,
            ...(how === 'old' ? RUNNING : how),
            counts: [...counts],
            ...(how === 'old' && { old: true }),
        };
        try {
            replaceFile(o.path, `${JSON.stringify(record)}\n`);
            doubt = how === 'old';
        } catch (e) {
            o.warn(`bank record not kept: ${errMessage(e)}`);
            doubt = true;
            // the one still there may say that it holds
            try {
                dropBankRecord(o.path);
            } catch (err) {
                o.warn(`bank record not removed: ${errMessage(err)}`);
            }
        }
    };
    dropBankRecord(o.path);
    if (known) write(known, held ? RUNNING : 'old');
    const memory: BankMemory = bankMemory(kept);
    const writeTick = lastTickWriter(o.path, o.warn);
    let last = first;
    let saved = false;
    let open = false;
    /** The contents were listed or worked out since the bank last opened. */
    let fresh = false;
    /** An op's packets are under way. */
    let moving = false;
    /** An op was cut short with moves it had not seen land: what the bank holds is known again at its next opening. */
    let unsure = false;
    /** Safety steps under way: a kill runs its own over the one it cuts. */
    let unnoted = 0;
    /** The contents as last known are the bank's. An empty list may be one that has not come yet. */
    const isKnown = () => fresh && !moving && !unsure && !!memory.counts()?.size;

    const putInDoubt = () => {
        if (!saved && !doubt) write(memory.counts() ?? new Map(), 'old');
    };
    const settle = () => {
        if (!saved && !open && doubt && isKnown()) write(memory.counts()!, RUNNING);
    };
    const watch = (s: BotWorldState) => {
        if (s.bank.isOpen && !open) {
            putInDoubt();
            open = true;
            fresh = false;
            unsure = unnoted > 0;
        }
        if (!open && !moving && emptied(last, s)) {
            putInDoubt();
            unsure = true;
        }
        const before = memory.counts();
        memory.observe(s);
        if (memory.counts() !== before) fresh = true;
        if (bankKey(s) !== null) last = s;
        open = s.bank.isOpen;
        settle();
        if (!saved) writeTick(s);
    };
    if (first) watch(first);
    sdk.onStateUpdate(watch);
    const recorder: BankRecorder = {
        kept,
        old: held ? null : known,
        seen: () => (isKnown() ? memory.counts() : null),
        note(n) {
            memory.note(n);
            moving = n === 'moving';
            if (n === 'moving') {
                putInDoubt();
                return;
            }
            fresh = true;
            unsure ||= !n.sure;
            settle();
        },
        unnoted() {
            unnoted++;
            unsure ||= open;
            let over = false;
            return () => {
                if (!over) unnoted--;
                over = true;
            };
        },
        save(failed) {
            if (saved) return;
            const counts = memory.counts();
            const key = bankKey(last);
            if (doubt ? isKnown() : !failed || counts !== kept) {
                if (key) write(counts!, leftAt(last!, key));
            } else putInDoubt();
            saved = true;
        },
    };
    recorders.set(sdk, recorder);
    return recorder;
}
