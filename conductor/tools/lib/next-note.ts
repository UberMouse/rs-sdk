// Reads and writes .durable-state/next.json, the note of what the branch `next` holds (lib/land.ts nextNote).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checksDir, commitOf, type Git, locked, mainCheckout, readRecords, stamp, writeWhole } from './check-store';
import { type Landed, type NextNote, nextNote } from './land';

const nextFile = (git: Git): string => join(mainCheckout(git), '.durable-state', 'next.json');

/** Writes .durable-state/next.json for the branch `next` as it stands, with `now` put to its landings; the file. */
export function writeNextNote(git: Git, now?: Landed): string {
    return locked(checksDir(git), () => writeNote(git, now));
}

function writeNote(git: Git, now: Landed | undefined): string {
    const file = nextFile(git);
    const old = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as NextNote) : undefined;
    const line = git('rev-list', '--first-parent', '-n', '200', 'next').split('\n');
    const note = nextNote(old, { next: line[0]!, at: stamp(), line, records: readRecords(checksDir(git)) }, now);
    writeWhole(file, note);
    return file;
}

/** After a check of `commit`: the note says so when that is what `next` holds. */
export function noteCheck(git: Git, commit: string | undefined): void {
    if (commit && existsSync(nextFile(git)) && commitOf(git, 'next') === commit) writeNextNote(git);
}
