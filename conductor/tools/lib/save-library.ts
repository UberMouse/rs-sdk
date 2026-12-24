// The library of scenario saves, conductor/saves: a .sav and what is known of it beside it.
import { REPO_ROOT } from '../../lib/env';
import { configName, objInfo } from '../../lib/packs';
import { errMessage } from '../../lib/util';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/v4';
import { sha1, decodeSave } from './save-file';
import { SAVE_NAME, atomicWrite } from './saves';

export const LIBRARY_DIR = join(REPO_ROOT, 'conductor/saves');

const ItemSchema = z.object({ id: z.number(), name: z.string(), count: z.number() });
const LibraryEntrySchema = z.object({
    name: z.string(),
    purpose: z.string(),
    source: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('snapshot'), bot: z.string() }),
        z.object({ kind: z.literal('generated'), spec: z.unknown() }),
        z.object({ kind: z.literal('file'), path: z.string() }),
    ]),
    sha1: z.string(),
    createdAt: z.iso.datetime(),
    saveVersion: z.number(),
    summary: z.object({
        position: z.object({ x: z.number(), z: z.number(), level: z.number() }),
        levels: z.record(z.string(), z.number()),
        inventory: z.array(ItemSchema),
        worn: z.array(ItemSchema),
        bank: z.array(ItemSchema),
        varps: z.record(z.string(), z.number()),
        ironman: z.object({ eligible: z.boolean(), reason: z.string() }).nullable().optional(),
    }),
});
/** conductor/saves/<name>.json: what a library save is for, where it came from, what it holds. */
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;
type LibrarySource = LibraryEntry['source'];

function libraryPaths(name: string): { sav: string; json: string } {
    if (!SAVE_NAME.test(name)) throw new Error(`library save names are letters, digits and dashes: "${name}"`);
    return { sav: join(LIBRARY_DIR, `${name}.sav`), json: join(LIBRARY_DIR, `${name}.json`) };
}

function readEntry(jsonPath: string): LibraryEntry {
    let json: unknown;
    try {
        json = JSON.parse(readFileSync(jsonPath, 'utf8'));
    } catch (e) {
        throw new Error(`${jsonPath} is not valid JSON: ${errMessage(e)}`, { cause: e });
    }
    const parsed = LibraryEntrySchema.safeParse(json);
    if (!parsed.success) throw new Error(`${jsonPath} is not a valid library entry: ${parsed.error.message}`);
    return parsed.data;
}

/** Every library entry, by name, plus any entry files that don't parse (one bad file never hides the rest). */
export function listLibrary(): { entries: LibraryEntry[]; invalid: { file: string; error: string }[] } {
    const entries: LibraryEntry[] = [];
    const invalid: { file: string; error: string }[] = [];
    if (!existsSync(LIBRARY_DIR)) return { entries, invalid };
    for (const file of readdirSync(LIBRARY_DIR)
        .filter(f => f.endsWith('.json'))
        .sort()) {
        try {
            entries.push(readEntry(join(LIBRARY_DIR, file)));
        } catch (e) {
            invalid.push({ file, error: errMessage(e) });
        }
    }
    return { entries, invalid };
}

/**
 * The inventory items of a spec that put more than one of a non-stackable obj in a single inventory slot (`{ id: 373, count: 20 }`
 * is 20 swordfish in one slot). The engine loads such a slot as is, and the first use or eat of one of them
 * removes the whole slot: 20 held swordfish vanished with one eat. List the item once per copy instead.
 */
export function unstackableStacks(items: ReadonlyArray<{ id: number; count: number }> | undefined): string[] {
    const bad: string[] = [];
    for (const { id, count } of items ?? []) {
        const obj = configName('obj', id);
        if (count > 1 && obj && objInfo(obj)?.stackable === false) bad.push(`${obj} (id ${id}) x${count}`);
    }
    return bad;
}

/**
 * Add a library save; its summary is decoded from the bytes, never hand-written. Refuses when an
 * entry of that name exists, even half-written (other agents' tests depend on them), unless
 * `replace`. The .sav and .json are two writes: a reader between them sees a sha1 mismatch, which
 * readLibrarySave reports. The existence check is not a lock: don't let two agents add one name.
 */
export function writeLibrarySave(
    name: string,
    bytes: Uint8Array,
    meta: { purpose: string; source: LibrarySource; replace?: boolean },
): LibraryEntry {
    if (!meta.purpose.trim()) throw new Error('a library save needs a purpose');
    const paths = libraryPaths(name);
    if ((existsSync(paths.json) || existsSync(paths.sav)) && !meta.replace) {
        throw new Error(`library save "${name}" exists; pick another name, or replace it explicitly`);
    }
    const { saveVersion, ...summary } = decodeSave(bytes);
    const entry: LibraryEntry = {
        name,
        purpose: meta.purpose.trim(),
        source: meta.source,
        sha1: sha1(bytes),
        createdAt: new Date().toISOString(),
        saveVersion,
        summary,
    };
    // A replace keeps the old pair in memory and puts it back if either write fails.
    const old = [paths.sav, paths.json].map(p => (existsSync(p) ? { p, bytes: readFileSync(p) } : { p }));
    try {
        atomicWrite(paths.sav, bytes);
        atomicWrite(paths.json, new TextEncoder().encode(`${JSON.stringify(entry, null, 4)}\n`));
    } catch (e) {
        for (const o of old) {
            if (o.bytes) atomicWrite(o.p, o.bytes);
            else rmSync(o.p, { force: true });
        }
        throw e;
    }
    return entry;
}

/** A library save's bytes, checked against the hash its entry recorded. */
export function readLibrarySave(name: string): { bytes: Uint8Array; entry: LibraryEntry } {
    const paths = libraryPaths(name);
    if (!existsSync(paths.sav) || !existsSync(paths.json)) {
        throw new Error(`no library save "${name}" in ${LIBRARY_DIR}`);
    }
    const bytes = new Uint8Array(readFileSync(paths.sav));
    const entry = readEntry(paths.json);
    if (sha1(bytes) !== entry.sha1) throw new Error(`${paths.sav} does not match the sha1 in ${paths.json}`);
    return { bytes, entry };
}
