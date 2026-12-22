// Deaths and lowest HP over a leg's plan runs, from the tick recordings of their phases.
import { existsSync, readFileSync } from 'node:fs';
import { readRecording, recordingFile, type Recording, StateDecoder } from '../../core/drivers/recording';
import { parseNdjson } from '../../lib/run-logs';

export interface Vitals {
    deaths: number | null;
    lowestHp: number | null;
}

/** The recordings in the order they were played: a death is a `lastDeathTick` newer than the one before. */
export function vitalsOf(recordings: Iterable<Recording>): Vitals {
    let deaths = 0;
    let lowestHp: number | null = null;
    let diedAt: number | null | undefined;
    for (const rec of recordings) {
        const decoder = new StateDecoder();
        for (const r of rec.records) {
            if (r.k !== 'p') continue;
            const s = decoder.decode(r.d, r.x);
            const p = s.player;
            if (!p || s.inGame === false || !(p.maxHp > 0)) continue;
            lowestHp = Math.min(lowestHp ?? p.hp, p.hp);
            const died = p.lastDeathTick ?? null;
            if (diedAt !== undefined && died !== null && died !== diedAt) deaths++;
            diedAt = died;
        }
    }
    return { deaths: lowestHp === null ? null : deaths, lowestHp };
}

/** vitalsOf the phase runs the plan logs `planLogs` name, read one recording at a time. */
export function decodeRecordingVitals(planLogs: readonly string[]): Vitals {
    const files = planLogs.flatMap(log =>
        parseNdjson<{ logFile?: string }>(readFileSync(log, 'utf8'), e => e.type === 'phase-start').flatMap(e =>
            e.logFile ? [recordingFile(e.logFile)] : [],
        ),
    );
    function* read() {
        for (const f of files) if (existsSync(f)) yield readRecording(f);
    }
    return vitalsOf(read());
}
