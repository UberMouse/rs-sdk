// The run watchdog's `visible-not-taken` half (retro #12): a plan phase that wants a ground item (its `loot` list, a
// pickup phase's `items`) while the item lies within one tile of the bot, reachable, for LOOT_MIN_SAMPLES samples in a
// row with none of it entering the pack. The stall that cost conductor5 88 minutes was this: combat's loot step
// skipped a Yellow bead at distance 0 (full pack, LOOT_RADIUS) and the progress watchdog's own `stall` alarms were
// judged "bead RNG". Pure, like run-watchdog.ts, which calls `visibleNotTaken` from `check`; `loadLootSamples` is the
// one file reader, over a phase's tick recording (core/drivers/recording.ts).
//
// A sample is one state publication, so a sample is one game tick. The samples come from the recording, not the task
// log (its progress events are 30 s apart), and so exist only for a phase whose recording is readable. Live, the signal
// is late by tens of seconds: the file is readable to within RECORDING_FLUSH_MS (5 s), but once read it is read again
// only after LOOT_REREAD_BYTES more compressed bytes, and the watchdogs ask every 60 s.
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { constants, gunzipSync } from 'node:zlib';
import { EmptyRecordingError, parseRecording, recordingFile, type Header } from '../core/drivers/recording';
import type { Finding } from './run-watchdog';
import { exactName } from './util';

/** An item this close (Chebyshev tiles, the state's `distance`) is within reach of a pickup. */
export const LOOT_NEAR_TILES = 1;
/**
 * Samples (game ticks) in a row an item must lie reachable within LOOT_NEAR_TILES, never taken, to be a finding. Ten
 * fired on healthy conductor4 runs (a feather, a herb, a prison key lying 10 to 14 ticks before the loot step or the
 * pickup took it); the stalls it exists for lay there 26 to 100 ticks.
 */
export const LOOT_MIN_SAMPLES = 20;

/** A wanted item on the ground near the bot. */
export interface NearLoot {
    name: string;
    x: number;
    z: number;
}

/** One tick: the wanted items within reach, and how many of each wanted name the pack holds. */
export interface LootSample {
    /**
     * Wall ms the state arrived (the record's `at`). In a recording without it, the run's latest recorded clock read,
     * or with none of those its start plus its ticks.
     */
    t: number;
    tick: number;
    near: NearLoot[];
    /** The bot is fighting (in combat): combat's loot step waits for the kill, so a drop lying by is not skipped yet. */
    inCombat: boolean;
    held: Record<string, number>;
}

export interface LootSamples {
    /** The names the phase wants, as its params gave them. */
    wanted: string[];
    samples: LootSample[];
}

/**
 * The item names a task's params want: `loot` (combat), `items[].item` (pickup). A combat run's `ammo` is left out:
 * its fallen arrows are picked up between fights on the task's own cadence, not by the loot step this watches.
 */
export function wantedNames(params: unknown): string[] {
    if (!params || typeof params !== 'object') return [];
    const p = params as Record<string, unknown>;
    const names: unknown[] = [];
    if (Array.isArray(p.loot)) names.push(...p.loot);
    if (Array.isArray(p.items)) for (const i of p.items) names.push((i as { item?: unknown } | null)?.item);
    const ammo = typeof p.ammo === 'string' ? p.ammo.toLowerCase() : undefined;
    return [
        ...new Set(names.filter((n): n is string => typeof n === 'string' && n !== '' && n.toLowerCase() !== ammo)),
    ];
}

/** The samples of a recording's bytes for the names its own header's params want; none when it wants nothing. */
export function lootSamplesOf(bytes: Uint8Array): LootSamples {
    const rec = parseRecording(bytes);
    const wanted = wantedNames(rec.header.run.params);
    if (wanted.length === 0) return { wanted, samples: [] };
    const tests = wanted.map(n => ({ name: n, re: exactName(n) }));
    const wantedName = (n: string) => tests.find(w => w.re.test(n))?.name;
    const tickMs = rec.header.run.tickMs ?? 400;
    const samples: LootSample[] = [];
    let ground: { name: string; x: number; z: number; distance: number; origin?: string; reachable?: boolean }[] = [];
    let inventory: { name: string; count: number }[] = [];
    let inCombat = false;
    let tick = 0;
    let firstTick: number | undefined;
    let clock: number | undefined;
    for (const r of rec.records) {
        // for a recording without `at`: the header's tick length may be unknown or assumed (a run's first phase)
        clock = r.w?.at(-1) ?? clock;
        if (r.k !== 'p') continue;
        const d = r.d as Record<string, unknown>;
        if (Array.isArray(d.groundItems)) ground = d.groundItems;
        if (Array.isArray(d.inventory)) inventory = d.inventory;
        if (d.player && typeof d.player === 'object')
            inCombat = (d.player as { combat?: { inCombat?: unknown } }).combat?.inCombat === true;
        if (typeof d.tick === 'number') tick = d.tick;
        firstTick ??= tick;
        const held: Record<string, number> = {};
        for (const i of inventory) {
            const w = wantedName(i.name);
            if (w) held[w] = (held[w] ?? 0) + i.count;
        }
        const near: NearLoot[] = [];
        for (const g of ground) {
            const w = wantedName(g.name);
            // another player's drop is left on purpose
            if (g.origin === 'revealed') continue;
            if (w && g.distance <= LOOT_NEAR_TILES && g.reachable === true) near.push({ name: w, x: g.x, z: g.z });
        }
        samples.push({ t: r.at ?? clock ?? rec.header.at + (tick - firstTick) * tickMs, tick, near, inCombat, held });
    }
    return { wanted, samples };
}

/** Bytes read from the start of a recording to find its header (the first line of the first gzip member). */
const HEADER_PEEK_BYTES = 16 * 1024;
/**
 * A recording that grew by less than this (compressed) since the last full read is not read again: a whole parse is too
 * costly for every check. Tens of seconds of play.
 */
export const LOOT_REREAD_BYTES = 32 * 1024;

/** The header of a recording file, read from its first bytes only; undefined when none is readable yet. */
function peekHeader(file: string): Header | undefined {
    const fd = openSync(file, 'r');
    try {
        const buf = Buffer.alloc(HEADER_PEEK_BYTES);
        const n = readSync(fd, buf, 0, HEADER_PEEK_BYTES, 0);
        if (n === 0) return undefined;
        const text = gunzipSync(buf.subarray(0, n), { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8');
        const nl = text.indexOf('\n');
        return nl < 0 ? undefined : (JSON.parse(text.slice(0, nl)) as Header);
    } finally {
        closeSync(fd);
    }
}

// Per file (a `watchdog.ts --watch` over several bots asks about several): `size` is the size at the last read ATTEMPT,
// so a failed re-read waits for another LOOT_REREAD_BYTES of growth; `wants` false: the phase wants nothing, so no
// later call reads more than the header. Oldest entries leave past LOOT_CACHE_FILES.
const LOOT_CACHE_FILES = 16;
const cache = new Map<string, { size: number; wants: boolean; loot: LootSamples }>();
const warned = new Set<string>();

function remember(file: string, entry: { size: number; wants: boolean; loot: LootSamples }): void {
    cache.delete(file);
    cache.set(file, entry);
    while (cache.size > LOOT_CACHE_FILES) cache.delete(cache.keys().next().value!);
}

function warnOnce(file: string, e: unknown): void {
    if (warned.has(file)) return;
    if (warned.size >= 4 * LOOT_CACHE_FILES) warned.clear();
    warned.add(file);
    console.error(`[loot-watch] cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
}

/**
 * The loot samples of a phase's recording, or undefined when it is missing or unreadable (a failure other than a
 * missing or still-empty file leaves one `[loot-watch]` stderr line per file). A phase that wants nothing costs a
 * header peek once; one that does is read whole the first time and again only after the file grew by
 * LOOT_REREAD_BYTES since the last attempt.
 */
export function loadLootSamples(phaseLogFile: string): LootSamples | undefined {
    const file = recordingFile(phaseLogFile);
    const hit = cache.get(file);
    try {
        const size = statSync(file).size;
        if (hit && (!hit.wants || size < hit.size + LOOT_REREAD_BYTES)) return hit.loot;
        if (hit) hit.size = size;
        if (!hit) {
            const header = peekHeader(file);
            if (!header) return undefined;
            const wanted = wantedNames(header.run.params);
            if (wanted.length === 0) {
                const loot = { wanted, samples: [] };
                remember(file, { size, wants: false, loot });
                return loot;
            }
        }
        const loot = lootSamplesOf(readFileSync(file));
        remember(file, { size, wants: true, loot });
        return loot;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT' || e instanceof EmptyRecordingError) return undefined;
        warnOnce(file, e);
        return hit?.loot;
    }
}

/** Forget the cached recording (tests). */
export function resetLootCache(): void {
    cache.clear();
    warned.clear();
}

export interface LootStall {
    name: string;
    x: number;
    z: number;
    /** Samples it lay within reach, by the first sample past the threshold. */
    samples: number;
    /** Wall ms of the sample that made it LOOT_MIN_SAMPLES. */
    t: number;
    tick: number;
}

/**
 * The first wanted item to lie reachable within LOOT_NEAR_TILES of the bot for LOOT_MIN_SAMPLES samples in a row on
 * one tile with none of its name entering the pack, among the samples at or before `now`. A run ends when the item
 * leaves reach (taken, despawned, the bot walked off) or when the pack gains one of its name.
 */
export function visibleNotTaken(loot: LootSamples, now: number): LootStall | null {
    const runs = new Map<string, { n: number; held: number }>();
    for (const s of loot.samples) {
        if (s.t > now) break;
        const here = new Set<string>();
        for (const i of s.inCombat ? [] : s.near) {
            const key = `${i.name}@${i.x},${i.z}`;
            here.add(key);
            const held = s.held[i.name] ?? 0;
            const run = runs.get(key);
            // a pack that gained the name restarts the count: something of it was taken
            if (!run || held > run.held) runs.set(key, { n: 1, held });
            else {
                run.n++;
                run.held = held;
                if (run.n >= LOOT_MIN_SAMPLES)
                    return { name: i.name, x: i.x, z: i.z, samples: run.n, t: s.t, tick: s.tick };
            }
        }
        for (const key of runs.keys()) if (!here.has(key)) runs.delete(key);
    }
    return null;
}

/** The `visible-not-taken` finding of the running phase, or null. `phase` and `runId` name the phase run. */
export function lootFinding(
    plan: string,
    phase: { name: string; task: string; runId: string },
    loot: LootSamples | undefined,
    now: number,
): Finding | null {
    if (!loot) return null;
    const hit = visibleNotTaken(loot, now);
    if (!hit) return null;
    return {
        signal: 'visible-not-taken',
        plan,
        key: `visible-not-taken:${phase.runId}`,
        evidence: `${phase.name} (${phase.task}) wants ${hit.name} and it lies reachable at (${hit.x},${hit.z}) within ${LOOT_NEAR_TILES} tile of the bot for ${hit.samples} ticks, never taken (wants: ${loot.wanted.join(', ')})`,
        detail: {
            phase: phase.name,
            runId: phase.runId,
            item: hit.name,
            x: hit.x,
            z: hit.z,
            ticks: hit.samples,
            tick: hit.tick,
        },
    };
}
