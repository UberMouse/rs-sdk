// A .sav file's bytes: checked, and read as the player's position, levels, items and quest vars.
import { configName, packFile } from '../../lib/packs';
import { levelForXp } from '../../lib/xp';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';

/** Newest save format the engine reads (PlayerLoading.SAV_VERSION). */
const SAV_VERSION = 10;
const SAV_MAGIC = 0x2004;
/** Oldest format decodeSave reads: earlier ones omit inventory sizes. */
const MIN_DECODE_VERSION = 5;
/** Inv type ids (server/content/pack/inv.pack). */
const INV = { inv: 93, worn: 94, bank: 95 } as const;
/** Save stat order (PlayerStat); null for the unused slots. */
const STATS = [
    'Attack',
    'Defence',
    'Strength',
    'Hitpoints',
    'Ranged',
    'Prayer',
    'Magic',
    'Cooking',
    'Woodcutting',
    'Fletching',
    'Fishing',
    'Firemaking',
    'Crafting',
    'Smithing',
    'Mining',
    'Herblore',
    'Agility',
    'Thieving',
    'Slayer',
    null,
    'Runecraft',
] as const;
/** Tags the optional Iron Man block of a v10 save ('IRON'; Ironman.ts IRONMAN_SAVE_TAG) and its size: tag, eligible, reason, two counters. */
const IRONMAN_SAVE_TAG = 0x49524f4e;
const IRONMAN_SAVE_BYTES = 14;
/** Bytes between the position and the stats: body (7), colours (5), gender, run energy (2), playtime (4, v2+). */
const APPEARANCE_AND_ENERGY_BYTES = 7 + 5 + 1 + 2 + 4;

/** Mirror of Ironman.ts ironmanReasonName (server/ is not imported from here). */
const IRONMAN_REASONS = [
    'none',
    'legacy',
    'trade',
    'grand_exchange',
    'duel_stake',
    'ground_pickup',
    'pvp_loot',
    'party_room',
    'shop_unstocked',
    'shop_price_manipulation',
    'pvp_xp',
] as const;
export const ironmanReasonName = (reason: number): string => IRONMAN_REASONS[reason] ?? `unknown_${reason}`;

export function sha1(bytes: Uint8Array): string {
    return createHash('sha1').update(bytes).digest('hex');
}

export function verifySave(bytes: Uint8Array): number {
    if (bytes.length < 8) throw new Error(`not a save: ${bytes.length} bytes`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint16(0) !== SAV_MAGIC) throw new Error('not a save: bad magic');
    const version = view.getUint16(2);
    if (version > SAV_VERSION) throw new Error(`save version ${version} is newer than the engine's ${SAV_VERSION}`);
    const crc = view.getInt32(bytes.length - 4);
    if (crc !== (Bun.hash.crc32(bytes.subarray(0, bytes.length - 4)) | 0)) throw new Error('save CRC mismatch');
    return version;
}

/**
 * Item id -> config name, from this checkout's content pack (ids are the same in every checkout); `obj_<id>` for an id
 * it does not list, or with no pack in the checkout.
 */
const objName = (id: number): string => (existsSync(packFile('obj')) && configName('obj', id)) || `obj_${id}`;

export interface SaveItem {
    id: number;
    name: string;
    count: number;
}

export interface SaveSummary {
    saveVersion: number;
    position: { x: number; z: number; level: number };
    /** Base levels from XP, for skills above 1. */
    levels: Record<string, number>;
    /** Current (boosted or drained) levels: the hit points left and the prayer points among them. */
    current: Record<string, number>;
    inventory: SaveItem[];
    worn: SaveItem[];
    bank: SaveItem[];
    /** Non-zero perm varps (quest and tutorial progress among them). */
    varps: Record<number, number>;
    /** The v10 Iron Man block; null when the save has none (the engine loads that as ineligible, reason legacy). */
    ironman: { eligible: boolean; reason: string } | null;
}

/** "Iron Man eligible", "Iron Man ineligible (trade)" or "no Iron Man block: loads as ineligible, legacy". */
export function describeIronman(ironman: SaveSummary['ironman']): string {
    if (!ironman) return 'no Iron Man block: loads as ineligible, legacy';
    return ironman.eligible ? 'Iron Man eligible' : `Iron Man ineligible (${ironman.reason})`;
}

/**
 * Why writing `incoming` over `current` would strip the account's Iron Man status, or undefined when
 * it would not (the current save is not eligible, or the incoming one is).
 */
export function ironmanLoss(current: Uint8Array, incoming: Uint8Array): string | undefined {
    const now = decodeSave(current).ironman;
    if (!now?.eligible) return undefined;
    const next = decodeSave(incoming).ironman;
    if (next?.eligible) return undefined;
    return `the account's current save is Iron Man eligible and the one being restored is not: ${describeIronman(next)}. Restoring it would silently strip the Iron Man status`;
}

/**
 * Decode the parts of a save worth describing. Mirrors PlayerLoading.load for versions 5-10 up to the
 * inventories, then skips AFK zones, chat modes, last login, recovery items and the playtimes to read the
 * optional Iron Man block (v10).
 */
export function decodeSave(bytes: Uint8Array): SaveSummary {
    const saveVersion = verifySave(bytes);
    if (saveVersion < MIN_DECODE_VERSION) throw new Error(`save version ${saveVersion} is too old to decode`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 4;
    const g1 = () => view.getUint8(pos++);
    const g2 = () => ((pos += 2), view.getUint16(pos - 2));
    const g4s = () => ((pos += 4), view.getInt32(pos - 4));
    const gVarInt = () => {
        let byte = g1();
        let result = 0;
        while ((byte & 0x80) !== 0) {
            result = (result | (byte & 0x7f)) << 7;
            byte = g1();
        }
        return (result | byte) >>> 0;
    };

    const position = { x: g2(), z: g2(), level: g1() };
    pos += APPEARANCE_AND_ENERGY_BYTES;
    const levels: Record<string, number> = {};
    const current: Record<string, number> = {};
    for (const skill of STATS) {
        const level = levelForXp(g4s() / 10);
        const now = g1();
        if (skill) current[skill] = now;
        if (skill && level > 1) levels[skill] = level;
    }
    const varps: Record<number, number> = {};
    const varpCount = g2();
    for (let i = 0; i < varpCount; i++) {
        const id = saveVersion >= 7 ? g2() : i;
        const value = saveVersion >= 7 ? gVarInt() | 0 : g4s(); // signed, as the engine treats them
        if (value !== 0) varps[id] = value;
    }
    const invs = new Map<number, SaveItem[]>();
    const invCount = g1();
    for (let i = 0; i < invCount; i++) {
        const type = g2();
        const size = g2();
        const items: SaveItem[] = [];
        for (let slot = 0; slot < size; slot++) {
            const id = g2() - 1;
            if (id === -1) continue;
            let count = g1();
            if (count === 255) count = g4s();
            items.push({ id, name: objName(id), count });
        }
        invs.set(type, items);
    }
    let ironman: SaveSummary['ironman'] = null;
    if (saveVersion >= 10) {
        const afkZones = g1();
        pos += afkZones * 4 + 2; // afk zones, last afk zone
        pos += 1 + 8; // chat modes, last login
        const recovery = g2();
        pos += recovery * 6; // recovery items
        pos += 21 * 4 + 8 * 22; // level playtimes, playtimeMs and level playtimeMs
        if (pos + IRONMAN_SAVE_BYTES <= bytes.length - 4 && g4s() === IRONMAN_SAVE_TAG) {
            const eligible = g1() === 1;
            ironman = { eligible, reason: ironmanReasonName(g1()) };
        }
    }
    return {
        saveVersion,
        position,
        levels,
        current,
        inventory: invs.get(INV.inv) ?? [],
        worn: invs.get(INV.worn) ?? [],
        bank: invs.get(INV.bank) ?? [],
        varps,
        ironman,
    };
}

/** The playtime stored in a save (ticks: the order saves were played in, whatever the clock said) and each skill's XP. */
export function saveProgress(bytes: Uint8Array): { playtime: number; xp: Record<string, number> } {
    verifySave(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Magic, version and position, then appearance and energy, whose last four bytes are the playtime.
    const stats = 4 + 5 + APPEARANCE_AND_ENERGY_BYTES;
    const xp: Record<string, number> = {};
    STATS.forEach((skill, i) => {
        // Five bytes a stat: XP in tenths, then the current level.
        if (skill) xp[skill] = view.getInt32(stats + i * 5) / 10;
    });
    return { playtime: view.getInt32(stats - 4), xp };
}
