// The record of a commit's quest legs, played by tools/quest-legs.ts and wanted by tools/land.ts --main:
// .durable-state/quest-legs/<commit>.json of the main checkout, beside the checks. The legs of one sweep are shared out
// among workers, so each play is added as it ends.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checksDir, type Git, locked, stamp, writeWhole } from './check-store';

/** One play of a leg, as the record keeps it. */
export interface KeptPlay {
    at: string;
    goal: boolean;
    deaths: number;
    ticks: number;
    /** `done`, or how it failed. */
    status: string;
    log: string;
}

export interface LegsRecord {
    commit: string;
    /** Every leg this commit's quest-legs.ts knows: what a whole sweep is. */
    wanted: string[];
    /** Each leg's plays, oldest first. */
    legs: Record<string, KeptPlay[]>;
}

const legsDir = (git: Git): string => join(dirname(checksDir(git)), 'quest-legs');
const fileOf = (git: Git, commit: string): string => join(legsDir(git), `${commit}.json`);

export function readLegs(git: Git, commit: string): LegsRecord | undefined {
    const file = fileOf(git, commit);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as LegsRecord) : undefined;
}

/** The commit whose files these are, or null: with anything uncommitted or new a play says nothing of a commit. */
export const commitPlayed = (git: Git): string | null =>
    git('status', '--porcelain') ? null : git('rev-parse', 'HEAD');

/** Puts one play to the record of `commit`; the file. */
export function keepPlay(
    git: Git,
    commit: string,
    wanted: readonly string[],
    leg: string,
    play: Omit<KeptPlay, 'at'>,
): string {
    return locked(legsDir(git), () => {
        const legs = readLegs(git, commit)?.legs ?? {};
        const { goal, deaths, ticks, status, log } = play;
        const plays = [...(legs[leg] ?? []), { at: stamp(), goal, deaths, ticks, status, log }];
        writeWhole(fileOf(git, commit), { commit, wanted: [...wanted], legs: { ...legs, [leg]: plays } });
        return fileOf(git, commit);
    });
}

/**
 * What the record lacks for a new `main`; nothing when every leg is at its goal and none ever died. A leg that fell short
 * is mended by a later play that does not; a death is not: another play does not take back that this commit can die.
 */
export function legsLacking(commit: string, record: LegsRecord | undefined): string[] {
    const short = commit.slice(0, 9);
    const how = 'quest-legs.ts <leg>... --instance <n>, in a clean checkout of it';
    if (!record) return [`no quest legs on record for ${short}: ${how}`];
    const plays = (leg: string) => record.legs[leg] ?? [];
    const missing = record.wanted.filter(leg => !plays(leg).length);
    const died = Object.keys(record.legs).filter(leg => plays(leg).some(p => p.deaths > 0));
    const failed = Object.keys(record.legs).filter(leg => !plays(leg).at(-1)!.goal);
    return [
        ...(record.wanted.length ? [] : [`the quest legs on record for ${short} name no leg that is wanted`]),
        ...(missing.length ? [`quest legs of ${short} not played: ${missing.join(', ')} (${how})`] : []),
        ...(failed.length
            ? [
                  `quest legs of ${short} not at their goal: ${failed.map(l => `${l} (${plays(l).at(-1)!.status})`).join(', ')}`,
              ]
            : []),
        ...(died.length ? [`the bot died in quest legs of ${short}: ${died.join(', ')}`] : []),
    ];
}
