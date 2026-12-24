// The recorded phase runs of a plan, and states sampled from them for the corpus of lib/plan-equiv.ts.
import { type Rec, readRecording, StateDecoder } from '../core/drivers/recording';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CorpusState } from './plan-equiv-cases';
import type { Rng } from './plan-literals';

/** A recorded phase run of a plan, from the plan's log. */
export interface PlanRecording {
    path: string;
    phase: string;
}

/**
 * Every plan's recorded phase runs under `runsDirs` (each a `conductor/runs`), by the plan name in its log's file name
 * (`<stamp>-plan-<name>.ndjson`): a plan log's `phase-start` events name each run, whose recording sits beside it.
 */
export function planRecordingIndex(runsDirs: string[]): Map<string, PlanRecording[]> {
    const index = new Map<string, PlanRecording[]>();
    for (const runs of runsDirs) {
        if (!existsSync(runs)) continue;
        for (const bot of readdirSync(runs).sort()) {
            const dir = join(runs, bot);
            if (bot === 'plan-equiv' || !statSync(dir).isDirectory()) continue;
            for (const f of readdirSync(dir).sort()) {
                const m = /-plan-(.+)\.ndjson$/.exec(f);
                if (!m) continue;
                const list = index.get(m[1]!) ?? [];
                for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
                    if (!line.includes('"phase-start"')) continue;
                    try {
                        const e = JSON.parse(line) as { runId?: string; phase?: string };
                        const path = join(dir, `${e.runId}.ticks.ndjson.gz`);
                        if (e.runId && existsSync(path)) list.push({ path, phase: e.phase ?? '' });
                    } catch {
                        // A line cut off by a kill.
                    }
                }
                index.set(m[1]!, list);
            }
        }
    }
    return index;
}

/** Recordings larger than this are skipped: decoding one costs seconds and adds states much like a smaller one's. */
export const MAX_RECORDING_BYTES = 1_500_000;

/**
 * Up to `perRecording` states from each of up to `maxRecordings` recordings, picked by `rng` round-robin over the
 * phases they record, so each phase's states are in. A recording that won't read is skipped.
 */
export function recordingStates(
    recs: PlanRecording[],
    rng: Rng,
    { maxRecordings = 10, perRecording = 8 }: { maxRecordings?: number; perRecording?: number } = {},
): CorpusState[] {
    const byPhase = new Map<string, PlanRecording[]>();
    for (const r of recs) {
        if (statSync(r.path).size > MAX_RECORDING_BYTES) continue;
        byPhase.set(r.phase, [...(byPhase.get(r.phase) ?? []), r]);
    }
    const chosen: PlanRecording[] = [];
    const queues = [...byPhase.values()].map(q => [...q]);
    while (chosen.length < maxRecordings && queues.some(q => q.length))
        for (const q of queues) {
            if (!q.length || chosen.length >= maxRecordings) continue;
            chosen.push(q.splice(Math.floor(rng() * q.length), 1)[0]!);
        }
    const out: CorpusState[] = [];
    for (const r of chosen) {
        let pubs: Extract<Rec, { k: 'p' }>[];
        try {
            pubs = readRecording(r.path).records.filter((x): x is Extract<Rec, { k: 'p' }> => x.k === 'p');
        } catch {
            continue;
        }
        // Every `perRecording`th publication and the last, each materialised through a StateDecoder as a replay
        // decodes it; the deltas in between are only applied, as decoding each costs a parse of the whole state.
        const step = Math.max(1, Math.floor(pubs.length / perRecording));
        const wanted = new Set([...Array.from({ length: perRecording }, (_, k) => k * step), pubs.length - 1]);
        const name = `${basename(dirname(r.path))}/${basename(r.path)}`;
        const now = new Map<string, unknown>();
        pubs.forEach((pub, i) => {
            for (const k of pub.x ?? []) now.delete(k);
            for (const [k, v] of Object.entries(pub.d)) now.set(k, v);
            if (!wanted.has(i)) return;
            const state = new StateDecoder().decode(Object.fromEntries(now));
            // The decoder's skills are a Proxy; a plan reads them thousands of times over a corpus.
            const byName = Object.fromEntries(state.skills.map(k => [k.name, k]));
            const skills = Object.assign([...state.skills], byName);
            if (state.player) out.push({ state: { ...state, skills }, label: `${name}#${i}` });
        });
    }
    return out;
}
