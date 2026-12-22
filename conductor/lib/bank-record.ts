// The bank kept between processes, conductor/runs/<bot>/bank.json. A route whose predicates read the bank opens one
// before its first leg, about 50 ticks of walk and wait each time a process starts (1,573 ticks over 31 starts in
// c5time5's journey). The bank changes only through the pack, so what the last run-task saw of it still holds when XP,
// pack and worn items are exactly as that process left them. Every run-task keeps one, whatever it runs. While a process
// has the file it is marked `old`, as is what one killed outright (SIGKILL) leaves: the next start opens the bank, and
// goes by the old one only to tell which leg is next where no bank can be reached (RouteDeps.oldBank).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { type BankMemory, bankMemory } from './bank-memory';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const bankRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'bank.json');

interface BankRecordFile {
    /** bot.env's SERVER: a worker moved to another stack has another bank. */
    server: string;
    /** `bankKey` when the process that wrote it ended. */
    key: string;
    counts: [string, number][];
    /** The bank as seen at some time in a process that did not get to say how it ended. */
    old?: true;
}

const items = (list: BotWorldState['inventory']) => list.map(i => [i.slot, i.id, i.count]);

/**
 * What must be unchanged for a bank seen earlier to still hold: the XP in every skill, the pack and what is worn. Null
 * for a state that has no skills yet (the first ones after a login).
 */
export function bankKey(s: BotWorldState | null): string | null {
    if (!s?.player || s.skills.length === 0) return null;
    return JSON.stringify([s.skills.map(k => [k.name, k.experience]), items(s.inventory), items(s.equipment)]);
}

/** Removes the bot's record: its save was replaced, and a bank with it. */
export const dropBankRecord = (path: string): void => rmSync(path, { force: true });

function readRecord(path: string): BankRecordFile | null {
    if (!existsSync(path)) return null;
    try {
        const r = JSON.parse(readFileSync(path, 'utf8')) as Partial<BankRecordFile> | null;
        return r && typeof r.server === 'string' && typeof r.key === 'string' && Array.isArray(r.counts)
            ? (r as BankRecordFile)
            : null;
    } catch {
        return null;
    }
}

/** What the recorder reads of the SDK. */
export interface BankSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (s: BotWorldState) => void): () => void;
}

export interface BankRecorder {
    /** The last process's bank, where it still holds at this one's start; null otherwise. */
    readonly kept: ReadonlyMap<string, number> | null;
    /** The bank as last seen by any process before, where nothing says that it still holds; null when there is `kept`. */
    readonly old: ReadonlyMap<string, number> | null;
    /** The bank's contents as an op worked them out (BankMemory.note). */
    note(counts: ReadonlyMap<string, number>): void;
    /**
     * Writes the bank as last known for the next process, once. `failed`: the run failed; a kept bank it never saw for
     * itself is then not passed on, so a wrong one is read afresh by the rerun and not a second time.
     */
    save(failed: boolean): void;
}

const recorders = new WeakMap<object, BankRecorder>();

/** An op's bank note from a live run on `sdk` (openLiveRun). */
export const noteBank = (sdk: object, counts: ReadonlyMap<string, number>): void => recorders.get(sdk)?.note(counts);

/** Follows the bank on `sdk` for the life of the process, from the last process's record where that still holds. */
export function recordBank(
    sdk: BankSource,
    o: { path: string; server: string; warn(msg: string): void },
): BankRecorder {
    const first = sdk.getState();
    const file = readRecord(o.path);
    const known = file?.server === o.server ? new Map(file.counts) : null;
    const held = known !== null && !file?.old && file?.key === bankKey(first);
    const kept = held ? known : null;
    const write = (record: Omit<BankRecordFile, 'server'>) => {
        const tmp = `${o.path}.tmp`;
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(tmp, `${JSON.stringify({ server: o.server, ...record })}\n`);
            renameSync(tmp, o.path);
        } catch (e) {
            o.warn(`bank record not kept: ${errMessage(e)}`);
        }
    };
    const writeOld = (counts: ReadonlyMap<string, number>) => write({ key: '', counts: [...counts], old: true });
    dropBankRecord(o.path);
    if (known) writeOld(known);
    const memory: BankMemory = bankMemory(kept);
    let last = first;
    let saved = false;
    let written = memory.counts();
    const watch = (s: BotWorldState) => {
        memory.observe(s);
        if (bankKey(s) !== null) last = s;
        // once a visit, as the bank shuts
        const counts = memory.counts();
        if (saved || s.bank.isOpen || !counts || counts === written) return;
        written = counts;
        writeOld(counts);
    };
    if (first) watch(first);
    sdk.onStateUpdate(watch);
    const recorder: BankRecorder = {
        kept,
        old: held ? null : known,
        note: counts => memory.note(counts),
        save(failed) {
            if (saved) return;
            saved = true;
            const counts = memory.counts();
            const key = bankKey(last);
            if (!counts || !key || (failed && counts === kept)) return;
            write({ key, counts: [...counts] });
        },
    };
    recorders.set(sdk, recorder);
    return recorder;
}
