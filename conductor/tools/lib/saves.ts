// Player saves on the local server: read and write them through the engine, and kick. See conductor/docs/parallel-bots.md. Local server only, with the Grand Exchange
// off, so a .sav file is the whole saved state of an offline player.
//
// Writes go to the path the engine itself reports (GET /save on its management port) and are then
// read back through the engine, so a tool running in another worktree, or against an engine whose
// GE checkpoint would win, cannot report a write the engine never sees.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bankRecordPath, dropBankRecord } from '../../lib/bank-record';
import { poisonRecordPath } from '../../lib/poison-record';
import { deathsPath, dropDeaths } from '../../lib/deaths';
import { type BotEnv, FETCH_TIMEOUT_MS, gatewayStatus } from '../../lib/env';
import { managementPortFor } from '../../lib/instance';
import { dropPaceRecord, paceRecordPath } from '../../lib/pace-record';
import { dropRestocks, restocksPath } from '../../lib/restock';
import { routeFailuresPath } from '../../lib/route-failures';
import { dropShopLedger, shopLedgerPath } from '../../lib/shop-ledger';
import { gridRecordPath } from '../../lib/grid-memory';
import { theftRecordPath } from '../../lib/theft-memory';
import { errMessage, fileStamp } from '../../lib/util';
import { whileTimePasses } from '../../local/clock/stack';
import { sha1, verifySave } from './save-file';

/** The engine waits out a combat logout delay for up to 30s before answering a kick. */
const KICK_FETCH_TIMEOUT_MS = 40_000;
/** A library save name, and a snapshot label. */
export const SAVE_NAME = /^[a-z0-9-]+$/i;

/** The engine's management origin: the bot's engine host on its web port + 10 (8888 -> 8898), or RS_MANAGEMENT_ORIGIN. */
export function managementOrigin(env: BotEnv): string {
    if (process.env.RS_MANAGEMENT_ORIGIN) return process.env.RS_MANAGEMENT_ORIGIN;
    const url = new URL(env.webOrigin);
    url.port = String(managementPortFor(Number(url.port || 8888)));
    return url.origin;
}

/** fetch with a timeout and errors that say what went wrong: down, too slow, or an engine without the endpoints. */
async function managementFetch(env: BotEnv, path: string, init: RequestInit = {}, timeoutMs = FETCH_TIMEOUT_MS) {
    const url = `${managementOrigin(env)}${path}`;
    let res: Response;
    try {
        res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
        if (e instanceof Error && e.name === 'TimeoutError') {
            throw new Error(`${init.method ?? 'GET'} ${url} timed out after ${timeoutMs / 1000}s`, { cause: e });
        }
        throw new Error(`engine management port unreachable at ${url} (${errMessage(e)})`, { cause: e });
    }
    const isJson = res.headers.get('content-type')?.includes('json') === true;
    if (res.status === 404 && !isJson) {
        throw new Error(
            `the engine at ${managementOrigin(env)} has no ${path.split('/')[1]} endpoint: it runs code older than these tools. ${SHARED_RESTART}`,
        );
    }
    if (res.status === 403) {
        const body: unknown = isJson ? await res.json() : await res.text();
        const off = JSON.stringify(body).includes('SAVE_ENDPOINTS');
        throw new Error(`${url}: ${JSON.stringify(body)}${off ? `. ${SHARED_RESTART}` : ''}`);
    }
    return { res, isJson };
}

/** What an engine without (working) save endpoints means: other sessions share it, so don't restart it alone. */
const SHARED_RESTART =
    'The local stack is shared with other sessions: report it to the user rather than restarting the engine yourself (conductor/docs/parallel-bots.md)';

const SAVE_SOURCES = ['live', 'logout', 'checkpoint', 'file'] as const;
export type SaveSource = (typeof SAVE_SOURCES)[number];
/**
 * The player's save, as GET /save reports it. live: the player is online; logout: its logout save
 * is in flight to disk; checkpoint: a Grand Exchange checkpoint that the next login loads instead
 * of the .sav; file: the .sav; none: no save yet. `path` is the .sav file this engine reads.
 */
export type SaveStatus =
    | { source: 'none'; path: string }
    | { source: SaveSource; path: string; bytes: Uint8Array; sha1: string };
export type ExistingSave = Exclude<SaveStatus, { source: 'none' }>;
const isSaveSource = (s: string): s is SaveSource => (SAVE_SOURCES as readonly string[]).includes(s);

/** Throw unless the engine that answered is the one the bot plays on (its web port matches SERVER's). */
function requireSameEngine(env: BotEnv, webPort: unknown): void {
    const url = new URL(env.webOrigin);
    const expected = url.port || (url.protocol === 'https:' ? '443' : '80');
    if (String(webPort) !== expected) {
        throw new Error(
            `the management port at ${managementOrigin(env)} belongs to the engine on web port ${String(webPort)}, but ${env.username} plays on ${env.webOrigin}; set RS_MANAGEMENT_ORIGIN to that engine's management port`,
        );
    }
}

/** The player's current save as the engine sees it, without logging it out (GET /save). */
export async function saveStatus(env: BotEnv): Promise<SaveStatus> {
    const { res, isJson } = await managementFetch(env, `/save/${encodeURIComponent(env.username)}`);
    if (res.status === 404 && isJson) {
        const body = (await res.json()) as { path?: unknown; webPort?: unknown };
        if (typeof body.path !== 'string') throw new Error(`GET /save/${env.username}: 404 without a path`);
        requireSameEngine(env, body.webPort);
        return { source: 'none', path: body.path };
    }
    if (!res.ok) throw new Error(`GET /save/${env.username}: ${res.status} ${await res.text()}`);
    requireSameEngine(env, res.headers.get('x-engine-web-port'));
    const source = res.headers.get('x-save-source') ?? '';
    const path = res.headers.get('x-save-path');
    if (!isSaveSource(source) || !path) {
        throw new Error(`GET /save/${env.username}: unexpected headers (source "${source}", path "${path}")`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    verifySave(bytes);
    const hash = sha1(bytes);
    const sent = res.headers.get('x-save-sha1');
    if (sent && sent !== hash)
        throw new Error(`GET /save/${env.username}: body does not match X-Save-Sha1 (truncated?)`);
    return { source, path, bytes, sha1: hash };
}

/** Is the player in the world (online, or its logout save still in flight)? */
export const inWorld = (status: SaveStatus) => status.source === 'live' || status.source === 'logout';

/** The player's current save; throws when it has none. */
export async function exportSave(env: BotEnv): Promise<ExistingSave> {
    const status = await saveStatus(env);
    if (status.source === 'none') throw new Error(`${env.username} has no save`);
    return status;
}

/**
 * Throw while a script or task controls the bot, and when the gateway can't say. A controller can
 * be attached to an offline bot too, waiting for its client: it would resume on whatever save the
 * bot logs in with, so a write is refused as much as a logout. `doing` names what is refused.
 */
export async function requireNoController(env: BotEnv, doing: string): Promise<void> {
    let controllers: number;
    try {
        ({ controllers } = await gatewayStatus(env));
    } catch (e) {
        throw new Error(`could not check ${env.username} for a running controller (${errMessage(e)}); not ${doing}`, {
            cause: e,
        });
    }
    if (controllers > 0) {
        throw new Error(
            `${env.username} is controlled by ${controllers} connection(s) (a running task or script); not ${doing} under it. Wait for it to finish, or pass --takeover if that run is yours`,
        );
    }
}

/** Why a GE checkpoint blocks `doing`: the engine loads the checkpoint instead of the .sav. */
export const checkpointRefusal = (name: string, doing: string) =>
    `${name} has a Grand Exchange checkpoint that the engine loads instead of its .sav; not ${doing}. Retire data/market.sqlite (conductor/docs/parallel-bots.md)`;

/**
 * Log an in-world bot out server-side. Refuses (throws) while a script or task controls it, since
 * that would pull the bot from under it, unless `takeover`; and when the gateway can't say.
 */
export async function logOut(env: BotEnv, { takeover = false } = {}): Promise<void> {
    if (!takeover) await requireNoController(env, 'logging it out');
    if (!(await kick(env))) throw new Error(`${env.username} did not log out (in combat, or still busy); try again`);
}

/**
 * Clear the way to write a player's save, refusing before anything is touched: a GE checkpoint
 * (it would win over the write), or a controller attached in the world or out of it (unless
 * `takeover`). Then log a bot in the world out. `doing` names the write in the refusals.
 */
export async function prepareForWrite(env: BotEnv, status: SaveStatus, doing: string, takeover = false) {
    if (status.source === 'checkpoint') throw new Error(checkpointRefusal(env.username, doing));
    if (!takeover) await requireNoController(env, doing);
    if (inWorld(status)) await logOut(env, { takeover: true }); // controllers checked above
}

/** `pre-` labels are reserved for writeSave's backups; a user snapshot can't take one. */
export const RESERVED_LABEL_PREFIX = 'pre-';
/** The labels writeSave is called with; its backups are `pre-<label>`. */
const WRITE_LABELS = ['restore', 'load', 'write'] as const;
type WriteLabel = (typeof WRITE_LABELS)[number];
const backupLabel = (label: WriteLabel) => `${RESERVED_LABEL_PREFIX}${label}`;
/** Is this snapshot label one of writeSave's backups? */
export const isBackupLabel = (label: string) => WRITE_LABELS.some(l => backupLabel(l) === label);

/**
 * Log the player out server-side and wait until its save is on disk (POST /kick). Returns false
 * when it is still in the world after the engine's wait (combat); throws on anything else.
 */
export async function kick(env: BotEnv): Promise<boolean> {
    const path = `/kick/${encodeURIComponent(env.username)}`;
    const { res, isJson } = await whileTimePasses(env.server, () =>
        managementFetch(env, path, { method: 'POST' }, KICK_FETCH_TIMEOUT_MS),
    );
    const body: unknown = isJson ? await res.json() : await res.text();
    if (res.status === 200) return true;
    if (res.status === 409) return false;
    throw new Error(`POST ${path}: ${res.status} ${JSON.stringify(body)}`);
}

/** Write via a tmp file in the destination dir, so a reader never sees a half-written file. */
export function atomicWrite(dest: string, bytes: Uint8Array): void {
    mkdirSync(dirname(dest), { recursive: true });
    const tmp = join(dirname(dest), `.${Date.now()}-${process.pid}.tmp`);
    try {
        writeFileSync(tmp, bytes);
        renameSync(tmp, dest);
    } catch (e) {
        rmSync(tmp, { force: true });
        throw e;
    }
}

/**
 * Make `bytes` the player's save, at the path the engine reads, then check through the engine that
 * it now serves exactly these bytes. Refuses while the player is in the world (kick() first) or when
 * a GE checkpoint would win. The save it replaces is kept first as `<stamp>-pre-<label>.sav` in a
 * `conductor-backups/` directory beside the engine's save (it outlives the worktree that ran the
 * tool) and, with `backupDir`, there too. Returns the path written and the backup, if one was taken.
 */
export async function writeSave(
    env: BotEnv,
    bytes: Uint8Array,
    {
        backupDir,
        label = 'write',
        onWrite,
    }: {
        backupDir?: string;
        label?: WriteLabel;
        /** Called just before the save file is written. */ onWrite?: () => void;
    } = {},
): Promise<{ path: string; backup?: string }> {
    verifySave(bytes);
    const before = await saveStatus(env);
    if (inWorld(before))
        throw new Error(`${env.username} is in the world (${before.source}); kick it before writing its save`);
    if (before.source === 'checkpoint') throw new Error(checkpointRefusal(env.username, 'writing its save'));
    let backup: string | undefined;
    if (before.source !== 'none') {
        const file = `${fileStamp()}-${backupLabel(label)}.sav`;
        backup = join(dirname(before.path), 'conductor-backups', env.username.toLowerCase(), file);
        atomicWrite(backup, before.bytes);
        if (backupDir) {
            backup = join(backupDir, file);
            atomicWrite(backup, before.bytes);
        }
    }
    onWrite?.();
    dropBankRecord(bankRecordPath(env.username));
    dropPaceRecord(paceRecordPath(env.username));
    dropShopLedger(shopLedgerPath(env.username), env.server ?? '', line => console.error(line));
    dropDeaths(deathsPath(env.username));
    dropRestocks(restocksPath(env.username));
    // how the other life's legs failed would refuse this one's (`repeat-failure`), and nobody remembers its thefts
    rmSync(routeFailuresPath(env.username), { force: true });
    rmSync(theftRecordPath(env.username), { force: true });
    rmSync(poisonRecordPath(env.username), { force: true });
    rmSync(gridRecordPath(env.username), { force: true });
    atomicWrite(before.path, bytes);
    const after = await saveStatus(env);
    if (after.source !== 'file' || after.sha1 !== sha1(bytes)) {
        const served = after.source === 'none' ? 'nothing' : `"${after.source}" (sha1 ${after.sha1.slice(0, 12)})`;
        throw new Error(
            `wrote ${before.path}, but the engine now serves ${env.username}'s save from ${served}: ${inWorld(after) ? 'it logged in during the write, and its logout will overwrite it' : 'the write did not take'}${backup ? `; the previous save is in ${backup}` : ''}`,
        );
    }
    return { path: before.path, backup };
}

/** Throw unless the bytes are a save the engine will load: magic, a known version, a matching CRC. */
