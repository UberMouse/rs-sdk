// The `before-<leg>` saves: the route runner keeps the account's save at every leg boundary (RouteDeps.saveBefore), per
// bot in conductor/runs/<bot>/saves/ beside save.ts's snapshots (never in the committed library), so the shadow and a
// runner can restart a leg from its real predecessor state (`load.ts <worker> <path>`). Only the latest per leg is kept:
// a leg is a few dozen KB of save, and the routes have tens of legs.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type BotEnv, REPO_ROOT } from '../../lib/env';
import { FILE_STAMP_PREFIX, fileStamp } from '../../lib/util';
import { atomicWrite, exportSave, isBackupLabel } from './saves';

/** The label prefix of the route runner's leg-boundary saves; save.ts reserves it like the backups' `pre-`. */
export const LEG_LABEL_PREFIX = 'before-';
export const isLegLabel = (label: string): boolean => label.startsWith(LEG_LABEL_PREFIX);

const exempt = (label: string): boolean => isBackupLabel(label) || isLegLabel(label);

/**
 * The snapshots (file names, oldest first) a restore of `all[index]` would skip past: the newer ones, except the
 * backups restore/load.ts keep and the leg-boundary saves, which are not later states the account was snapshotted in
 * (unless the pick is itself one of them). Used by save.ts's resolveSave.
 */
export function newerSnapshots(all: string[], index: number): string[] {
    const pickExempt = exempt(labelOf(all[index]!));
    return all.slice(index + 1).filter(f => pickExempt || !exempt(labelOf(f)));
}

/** save.ts's snapshot directory of a bot (`snapshot`, `restore` and `list` read it too). */
export const botSavesDir = (bot: string, root: string = REPO_ROOT): string =>
    join(root, 'conductor/runs', bot, 'saves');

/** A leg's save label, in save.ts's label charset (letters, digits, dashes): `before-<leg>`. */
export const beforeLabel = (leg: string): string =>
    `${LEG_LABEL_PREFIX}${leg
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')}`;

const labelOf = (file: string) => file.replace(FILE_STAMP_PREFIX, '').replace(/\.sav$/, '');

/** The bot's saves with this label, oldest first (the stamp sorts). */
export function savesLabelled(dir: string, label: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
        .filter(f => f.endsWith('.sav') && labelOf(f) === label)
        .sort();
}

/** The newest `before-<leg>` save of a bot as an absolute path, or null when it has none. */
export function latestBeforeSave(bot: string, leg: string, root: string = REPO_ROOT): string | null {
    const dir = botSavesDir(bot, root);
    const newest = savesLabelled(dir, beforeLabel(leg)).at(-1);
    return newest ? join(dir, newest) : null;
}

/** Removes every save of the label but the newest, `keep` (a file name) included. Returns the names removed. */
export function pruneOlder(dir: string, label: string, keep: string): string[] {
    const gone: string[] = [];
    for (const f of savesLabelled(dir, label)) {
        if (f === keep) continue;
        rmSync(join(dir, f), { force: true });
        gone.push(f);
    }
    return gone;
}

const stampOf = (file: string, label: string) => file.slice(0, file.length - `-${label}.sav`.length);

/**
 * Takes the live save of `bot` (its bot.env `env`) as `<stamp>-before-<leg>.sav` (an export: no logout, no controller needed) and drops
 * the leg's older ones. Returns the path written; throws when the engine cannot be read.
 *
 * A leg being resumed or retried keeps its save: when the leg already has one and none of `later` (the names of the
 * route's later legs) has a save as new, the leg was entered and not finished since (a failed, stopped or killed run),
 * so the existing save is still its true predecessor state and is returned untouched, nothing exported. Once a later
 * leg has been saved the leg completed, and a fresh pass takes a new save and prunes the older ones.
 */
export async function takeBeforeSave(
    env: BotEnv,
    bot: string,
    leg: string,
    o: { root?: string; later?: string[]; export?: (env: BotEnv) => Promise<{ bytes: Uint8Array }> } = {},
): Promise<string> {
    const dir = botSavesDir(bot, o.root);
    const label = beforeLabel(leg);
    const held = savesLabelled(dir, label).at(-1);
    if (held) {
        const stamp = stampOf(held, label);
        const finished = (o.later ?? []).some(l => {
            const newest = savesLabelled(dir, beforeLabel(l)).at(-1);
            return newest !== undefined && stampOf(newest, beforeLabel(l)) > stamp;
        });
        if (!finished) return join(dir, held);
    }
    const save = await (o.export ?? exportSave)(env);
    const file = `${fileStamp()}-${label}.sav`;
    atomicWrite(join(dir, file), save.bytes);
    pruneOlder(dir, label, file);
    return join(dir, file);
}
