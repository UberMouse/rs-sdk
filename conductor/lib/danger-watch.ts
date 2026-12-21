// The run watchdog's `danger` signal: the bot is at HP <= 40% of max with nothing to eat and is fighting, poisoned or
// still losing HP. A bot in that state dies with no other signal alarming (progress, XP and steps all look normal until
// the end). Pure, like loot-watch.ts, but for `loadDangerSamples`, the one file reader, over a phase's tick recording
// (core/drivers/recording.ts). It judges the plan's latest phase run, ended or not. run-watchdog.ts `check` includes
// it, and both watchdogs also run it alone every DANGER_INTERVAL_MS, since a fight is over long before their 60 s poll.
//
// Limits, stated plainly. The signal is retrospective: it alerts up to RECORDING_FLUSH_MS (the recording's lag) plus
// DANGER_MIN_TICKS plus DANGER_INTERVAL_MS after onset, about 12 s at 200 ms ticks. It cannot stop a fast kill; the
// engine's low-HP guard is the defence, this only flags a run that is, or was left, in danger. Plan runs only.
// Ended phases are mostly missed: that guard (LOW_HP_FRACTION, one half) ends a phase with no food above this signal's
// 40% line, and only the run's wind-down is recorded after it, so an ended phase is caught only if HP reached
// DANGER_HP_FRACTION for DANGER_MIN_TICKS ticks within its recording.
// Food is what the low-HP guard eats (`isFood`, lib/interrupts.ts: an inventory item with an Eat option). Poison is read
// from the game messages (lib/poison.ts) and is an approximation. It does not use that module's POISON_LASTS_TICKS or
// its renewal by later hits: this is an alarm that a bot is dying now, so a poison message counts for the short
// DANGER_POISON_TICKS only (later damage shows as losing HP anyway) rather than flag a poison long worn off.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { constants, gunzipSync } from 'node:zlib';
import { type Header, RECORDING_VERSION, recordingFile } from '../core/drivers/recording';
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { isFood } from './interrupts';
import { ANTIPOISON_MESSAGE, DEATH_MESSAGE, lastSystemMessage, POISONED_MESSAGE } from './poison';
import type { Finding, LogEvent } from './run-watchdog';

/** HP at or below this fraction of max, with no food, is the danger line (the low-HP guard eats below one half). */
export const DANGER_HP_FRACTION = 0.4;
/**
 * Distinct danger ticks an episode must collect to be a finding (gaps up to DANGER_CLEAR_TICKS are tolerated). A single
 * hit, or the one tick between an eat and the pack's update, must not fire; a fight with nothing to eat lasts far longer.
 */
export const DANGER_MIN_TICKS = 10;
/** A tick this long ago or less, with more HP than now, counts as "losing HP". */
export const DANGER_LOSS_TICKS = 10;
/** Ticks a poison message keeps the bot poisoned (it prints nothing when the poison ends). */
export const DANGER_POISON_TICKS = 100;
/** Ticks the danger must be absent for the episode to end, so a flicker of `inCombat` does not start a second one. */
export const DANGER_CLEAR_TICKS = 20;
/** How often the watchdogs check this signal alone (wall ms). */
export const DANGER_INTERVAL_MS = 5000;

/** One tick of the bot's state, as the signal reads it. */
export interface DangerSample {
    /**
     * Wall ms the state arrived (the record's `at`). In a recording without it, the run's latest recorded clock read,
     * or with none of those its start plus its ticks.
     */
    t: number;
    tick: number;
    hp: number;
    maxHp: number;
    inCombat: boolean;
    /** The pack holds no food item. */
    noFood: boolean;
    poisoned: boolean;
    x: number;
    z: number;
}

export interface DangerOptions {
    /** HP fraction of max at or below which a sample is low; default DANGER_HP_FRACTION. */
    fraction?: number;
    /** Danger ticks needed in an episode; default DANGER_MIN_TICKS. */
    minTicks?: number;
}

export interface DangerEpisode {
    /** Tick the danger started, and the tick and time it became a finding; the rest is as of its latest danger sample. */
    startTick: number;
    tick: number;
    t: number;
    ticks: number;
    hp: number;
    maxHp: number;
    poisoned: boolean;
    inCombat: boolean;
    x: number;
    z: number;
}

/** What reading a recording carries from one piece of it to the next. */
interface Reading {
    header?: Header;
    /** The last clock read recorded so far (`w`), once there is one. */
    clock?: number;
    player?: Record<string, unknown>;
    inventory?: InventoryItem[];
    poisonTick: number;
    /** The latest antipoison drink or death, which ends a poison. */
    curedTick: number;
    tick?: number;
    firstTick?: number;
    samples: DangerSample[];
}

const newReading = (): Reading => ({ poisonTick: -Infinity, curedTick: -Infinity, samples: [] });

/** Adds the whole lines of `text` to `r`; a cut last line is left out. */
function read(r: Reading, text: string): void {
    const lines = text.split('\n');
    lines.pop();
    for (const line of lines) {
        const rec = JSON.parse(line) as {
            k: string;
            v?: number;
            w?: number[];
            at?: number;
            d?: Record<string, unknown>;
        };
        if (!r.header) {
            if (rec.k !== 'h' || rec.v !== RECORDING_VERSION)
                throw new Error(`not a version ${RECORDING_VERSION} recording`);
            r.header = rec as unknown as Header;
            continue;
        }
        // `w` is the clock reads as deltas from the one before, the first from the header's `at`.
        if (rec.w) r.clock = rec.w.reduce((t, delta) => t + delta, r.clock ?? r.header.at);
        const d = rec.d;
        if (rec.k !== 'p' || !d) continue;
        if (d.player && typeof d.player === 'object') r.player = d.player as Record<string, unknown>;
        if (Array.isArray(d.inventory)) r.inventory = d.inventory as InventoryItem[];
        if (typeof d.tick === 'number') {
            r.tick = d.tick;
            r.firstTick ??= d.tick;
        }
        if (Array.isArray(d.gameMessages)) {
            const messages = d.gameMessages as BotWorldState['gameMessages'];
            const last = (re: RegExp) => lastSystemMessage(messages, re);
            const poisoned = last(POISONED_MESSAGE);
            if (poisoned >= 0) r.poisonTick = Math.max(r.poisonTick, poisoned);
            const cured = Math.max(last(ANTIPOISON_MESSAGE), last(DEATH_MESSAGE));
            if (cured >= 0) r.curedTick = Math.max(r.curedTick, cured);
        }
        const { player, inventory, tick, firstTick } = r;
        if (tick === undefined || firstTick === undefined) continue;
        if (!player || !inventory || typeof player.hp !== 'number' || typeof player.maxHp !== 'number') continue;
        r.samples.push({
            t: rec.at ?? r.clock ?? r.header.at + (tick - firstTick) * (r.header.run.tickMs ?? 400),
            tick,
            hp: player.hp,
            maxHp: player.maxHp,
            inCombat: (player.combat as { inCombat?: unknown } | undefined)?.inCombat === true,
            noFood: !inventory.some(i => isFood(i)),
            poisoned: r.curedTick < r.poisonTick && tick - r.poisonTick <= DANGER_POISON_TICKS,
            x: typeof player.worldX === 'number' ? player.worldX : -1,
            z: typeof player.worldZ === 'number' ? player.worldZ : -1,
        });
    }
}

/** The samples of a recording's bytes, cut off or not. A state with no inventory or player yet gives no sample. */
export function dangerSamplesOf(bytes: Uint8Array): DangerSample[] {
    const r = newReading();
    read(r, gunzipSync(bytes, { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8'));
    return r.samples;
}

/**
 * The latest danger episode among the samples at or before `now` that is still active then, or null (an episode is
 * active while its last danger tick is within DANGER_CLEAR_TICKS of the newest sample at or before `now`). A sample is dangerous when HP is at or
 * below `fraction` of max, the pack holds no food, and the bot is in combat, poisoned, or has less HP than
 * DANGER_LOSS_TICKS ticks before. An episode becomes a finding at its `minTicks`-th danger tick (a repeated tick
 * counts once) and ends after DANGER_CLEAR_TICKS ticks without danger. A new episode drops the one before it.
 */
export function dangerAt(samples: DangerSample[], now: number, opts: DangerOptions = {}): DangerEpisode | null {
    const fraction = opts.fraction ?? DANGER_HP_FRACTION;
    const minTicks = opts.minTicks ?? DANGER_MIN_TICKS;
    let found: DangerEpisode | null = null;
    let newest = -Infinity;
    let run: { startTick: number; lastTick: number; n: number; fired?: { tick: number; t: number } } | undefined;
    let lastDanger = -Infinity;
    const hist: { tick: number; hp: number }[] = [];
    for (const s of samples) {
        if (s.t > now) break;
        newest = s.tick;
        while (hist.length > 1 && hist[1]!.tick <= s.tick - DANGER_LOSS_TICKS) hist.shift();
        const before = hist[0] && hist[0].tick <= s.tick - DANGER_LOSS_TICKS ? hist[0].hp : undefined;
        if (hist.at(-1)?.tick !== s.tick) hist.push({ tick: s.tick, hp: s.hp });
        const low = s.maxHp > 0 && s.hp <= s.maxHp * fraction;
        const danger = low && s.noFood && (s.inCombat || s.poisoned || (before !== undefined && s.hp < before));
        if (!danger) {
            if (run && s.tick - lastDanger > DANGER_CLEAR_TICKS) run = undefined;
            continue;
        }
        lastDanger = s.tick;
        if (!run) {
            run = { startTick: s.tick, lastTick: s.tick, n: 1 };
            found = null;
        } else if (s.tick > run.lastTick) {
            run.n++;
            run.lastTick = s.tick;
        }
        if (run.n >= minTicks) {
            run.fired ??= { tick: s.tick, t: s.t };
            found = {
                startTick: run.startTick,
                ...run.fired,
                ticks: run.n,
                hp: s.hp,
                maxHp: s.maxHp,
                poisoned: s.poisoned,
                inCombat: s.inCombat,
                x: s.x,
                z: s.z,
            };
        }
    }
    return found && newest - lastDanger <= DANGER_CLEAR_TICKS ? found : null;
}

const CACHE_FILES = 16;
/** Per recording: how far it has been read, always to the end of a whole gzip member. */
const cache = new Map<string, Reading & { offset: number }>();
const warned = new Set<string>();

/**
 * The danger samples of a phase's recording, or undefined when it is missing or still empty. Each call reads only the
 * gzip members appended since the last (a whole parse of a long fight's recording takes most of a second, too long on
 * the run's own event loop every few seconds). A member still being written is left for the next call; a file that
 * ends in one on its first read gives what it holds, and is read again. An unreadable one leaves one `[danger-watch]`
 * stderr line per file and keeps what was read.
 */
export function loadDangerSamples(phaseLogFile: string): DangerSample[] | undefined {
    const file = recordingFile(phaseLogFile);
    let hit = cache.get(file);
    try {
        const size = statSync(file).size;
        if (size === 0) return undefined;
        if (!hit || size < hit.offset) hit = { ...newReading(), offset: 0 };
        if (size === hit.offset) return hit.samples;
        const bytes = Buffer.alloc(size - hit.offset);
        const fd = openSync(file, 'r');
        try {
            readSync(fd, bytes, 0, bytes.length, hit.offset);
        } finally {
            closeSync(fd);
        }
        let text: string;
        try {
            text = gunzipSync(bytes).toString('utf8');
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'Z_BUF_ERROR') throw e;
            return hit.offset === 0 ? dangerSamplesOf(bytes) : hit.samples;
        }
        // Past these bytes even if a line of them fails to parse, so no sample is added twice.
        hit.offset = size;
        cache.delete(file);
        cache.set(file, hit);
        while (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value!);
        read(hit, text);
        return hit.samples;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        if (!warned.has(file)) {
            if (warned.size >= 4 * CACHE_FILES) warned.clear();
            warned.add(file);
            console.error(`[danger-watch] cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
        }
        return hit?.samples;
    }
}

/** Forget the cached recordings (tests). */
export function resetDangerCache(): void {
    cache.clear();
    warned.clear();
}

/** The plan's latest phase run, ended or not, as its log's events tell it. */
const latestPhase = (events: LogEvent[]): LogEvent | undefined => events.findLast(e => e.type === 'phase-start');

/** The log file of the phase run `dangerFinding` judges, whose recording `loadDangerSamples` reads. */
export function dangerLogFile(events: LogEvent[]): string | undefined {
    const phase = latestPhase(events);
    return phase && String(phase.logFile);
}

/** The `danger` finding of a plan log's latest phase run, or null. */
export function dangerFinding(
    events: LogEvent[],
    samples: DangerSample[] | undefined,
    now: number,
    opts?: DangerOptions,
): Finding | null {
    const start = events.find(e => e.type === 'start');
    const phase = latestPhase(events);
    if (!start || !phase || !samples) return null;
    const e = dangerAt(samples, now, opts);
    if (!e) return null;
    const name = String(phase.phase);
    const runId = String(phase.runId);
    const task =
        (start.phases as { phase: string; task: string }[] | undefined)?.find(p => p.phase === name)?.task ?? '?';
    const ended = events.some(x => x.type === 'phase-end' && x.runId === phase.runId);
    const why = [e.inCombat && 'in combat', e.poisoned && 'poisoned'].filter(Boolean).join(', ') || 'losing HP';
    return {
        signal: 'danger',
        plan: String(start.plan ?? '?'),
        key: `danger:${runId}:${e.startTick}`,
        evidence: `${name} (${task}${ended ? ', ended' : ''}) HP ${e.hp}/${e.maxHp} with no food in the pack for ${e.ticks} ticks (${why}) at (${e.x},${e.z}), poison ${e.poisoned ? 'yes' : 'no'}`,
        detail: {
            phase: name,
            runId,
            ended,
            hp: e.hp,
            maxHp: e.maxHp,
            poisoned: e.poisoned,
            inCombat: e.inCombat,
            x: e.x,
            z: e.z,
            ticks: e.ticks,
            tick: e.tick,
            startTick: e.startTick,
        },
    };
}
