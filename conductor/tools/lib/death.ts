// The account a death leaves behind, as a save: the server's own death (server/content/scripts/player/scripts/death.rs2,
// `player_death` and `player_death_lose_items`) applied to a save taken anywhere, so a route can be tried from there
// without getting a bot killed at the right moment (`load.ts <worker> <save> --died`).
//
// The rule, for a death to an NPC, a poison or a fall: the three single items of the highest base cost are kept, one of a
// stack (of 50,000 coins, 1), none of them with a PK skull, one more with Protect Item on. Everything else held or worn
// falls where the bot died, tradeable things in every player's sight at once, and lies 200 ticks. A few quest things are
// destroyed instead (`destroy_death`, `destroy_drop`). The bot stands in Lumbridge with every level restored, no poison,
// no prayers and full run energy. The bank and quest stages stay.
import { readConfigs } from '../../../wiki/world/sources/configs';
import { configId, configName, objInfo } from '../../lib/packs';
import { levelForXp } from '../../lib/xp';
import { verifySave } from './save-file';

/** Ticks what fell lies there (`^lootdrop_duration`, server/content/scripts/drop tables/configs/lootdrop.constant). */
export const DEATH_DROP_TICKS = 200;
/** Where a death leaves the bot: the tile its square search starts from (0_50_50_21_18), up to 2 off. */
export const RESPAWN = { x: 3221, z: 3218, level: 0 };
/** What an unskulled death keeps. */
const KEPT = 3;

/** `[id, count]` in a slot, null for an empty one. */
type Slot = [number, number] | null;
type Lost = { id: number; name: string; count: number };

export interface Death {
    kept: Lost[];
    /** What lies at the spot for DEATH_DROP_TICKS. */
    dropped: Lost[];
    /** Gone at once. */
    destroyed: Lost[];
}

const costOf = (id: number) => objInfo(configName('obj', id) ?? '')?.cost ?? 1;
const nameOf = (id: number) => objInfo(configName('obj', id) ?? '')?.name ?? `obj_${id}`;

let destroyed: Set<number> | undefined;
/** Objs a death deletes; `onDeath` ones are not kept as one of the three either. */
let destroyedOnDeath: Set<number> | undefined;
function readDestroyed(): { gone: Set<number>; onDeath: Set<number> } {
    if (!destroyed || !destroyedOnDeath) {
        destroyed = new Set();
        destroyedOnDeath = new Set();
        for (const [name, c] of readConfigs('obj')) {
            const id = configId('obj', name);
            if (id === undefined) continue;
            const has = (p: string) => (c.param ?? []).some(v => v.replace(/\s/g, '') === `${p},^true`);
            if (has('destroy_death')) destroyedOnDeath.add(id);
            if (has('destroy_death') || has('destroy_drop')) destroyed.add(id);
        }
    }
    return { gone: destroyed, onDeath: destroyedOnDeath };
}

/** Which of `inv` and `worn` a death keeps, drops and destroys. Neither list is changed. */
export function deathOf(
    inv: readonly Slot[],
    worn: readonly Slot[],
    o: { skulled?: boolean; protectItem?: boolean } = {},
): Death {
    const { gone, onDeath } = readDestroyed();
    // The pack is searched before the worn gear, and a later item must cost more to win.
    const all = [...inv, ...worn].flatMap(s => (s ? [{ id: s[0], count: s[1] }] : []));
    const kept: Lost[] = [];
    for (let n = (o.skulled ? 0 : KEPT) + (o.protectItem ? 1 : 0); n > 0; n--) {
        let best: (typeof all)[number] | undefined;
        for (const i of all)
            if (i.count > 0 && !onDeath.has(i.id) && costOf(i.id) > (best ? costOf(best.id) : 0)) best = i;
        if (!best) break;
        best.count--;
        kept.push({ id: best.id, name: nameOf(best.id), count: 1 });
    }
    const left = all.filter(i => i.count > 0).map(i => ({ ...i, name: nameOf(i.id) }));
    return {
        kept,
        dropped: left.filter(i => !gone.has(i.id)),
        destroyed: left.filter(i => gone.has(i.id)),
    };
}

/** Inv type ids (server/content/pack/inv.pack). */
const INV = 93;
const WORN = 94;
/** The save's fixed head: magic, version, then position (5 bytes), body (7), colours (5), gender. */
const POSITION_AT = 4;
const ENERGY_AT = POSITION_AT + 5 + 7 + 5 + 1;
const STATS_AT = ENERGY_AT + 2 + 4;
const STAT_COUNT = 21;
const FULL_ENERGY = 10_000;

/** The save after a death where it was taken, and what the death took. Saves from version 5 (ones that size their invs). */
export function deathSave(
    bytes: Uint8Array,
    o: { protectItem?: boolean } = {},
): { bytes: Uint8Array; death: Death; at: { x: number; z: number; level: number } } {
    const version = verifySave(bytes);
    const src = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const head: number[] = [];
    const p1 = (v: number) => void head.push(v & 0xff);
    const p2 = (v: number) => (p1(v >> 8), p1(v));
    const p4 = (v: number) => (p2(v >>> 16), p2(v));

    const at = {
        x: src.getUint16(POSITION_AT),
        z: src.getUint16(POSITION_AT + 2),
        level: src.getUint8(POSITION_AT + 4),
    };
    let pos = STATS_AT + STAT_COUNT * 5;
    let skulled = false;
    const skull = configId('varp', 'pk_skull');
    const varps = src.getUint16(pos);
    pos += 2;
    for (let i = 0; i < varps; i++) {
        let id = i;
        let value = 0;
        if (version >= 7) {
            id = src.getUint16(pos);
            pos += 2;
            let byte = src.getUint8(pos++);
            while (byte & 0x80) {
                value = (value | (byte & 0x7f)) << 7;
                byte = src.getUint8(pos++);
            }
            value |= byte;
        } else {
            value = src.getInt32(pos);
            pos += 4;
        }
        if (id === skull && value > 0) skulled = true;
    }
    const invsAt = pos;
    const invs: { type: number; slots: Slot[] }[] = [];
    const count = src.getUint8(pos++);
    for (let i = 0; i < count; i++) {
        const type = src.getUint16(pos);
        const size = src.getUint16(pos + 2);
        pos += 4;
        const slots: Slot[] = [];
        for (let slot = 0; slot < size; slot++) {
            const id = src.getUint16(pos) - 1;
            pos += 2;
            if (id === -1) {
                slots.push(null);
                continue;
            }
            let n = src.getUint8(pos++);
            if (n === 255) {
                n = src.getInt32(pos);
                pos += 4;
            }
            slots.push([id, n]);
        }
        invs.push({ type, slots });
    }
    const pack = invs.find(i => i.type === INV);
    const worn = invs.find(i => i.type === WORN);
    const death = deathOf(pack?.slots ?? [], worn?.slots ?? [], { skulled, ...o });
    // Whatever it kept is put in the pack one by one, a stack's one item too.
    const kept = new Map<number, number>();
    for (const k of death.kept) kept.set(k.id, (kept.get(k.id) ?? 0) + 1);
    const back: Slot[] = [...kept].flatMap(([id, n]): Slot[] =>
        objInfo(configName('obj', id) ?? '')?.stackable ? [[id, n]] : Array.from({ length: n }, (): Slot => [id, 1]),
    );
    if (pack) pack.slots = pack.slots.map((_, i) => back[i] ?? null);
    if (worn) worn.slots = worn.slots.map(() => null);

    head.push(...bytes.subarray(0, invsAt));
    p1(invs.length);
    for (const { type, slots } of invs) {
        p2(type);
        p2(slots.length);
        for (const s of slots) {
            if (!s) {
                p2(0);
                continue;
            }
            p2(s[0] + 1);
            if (s[1] >= 255) {
                p1(255);
                p4(s[1]);
            } else p1(s[1]);
        }
    }
    head.push(...bytes.subarray(pos, bytes.length - 4), 0, 0, 0, 0);
    const out = Uint8Array.from(head);
    const view = new DataView(out.buffer);
    view.setUint16(POSITION_AT, RESPAWN.x);
    view.setUint16(POSITION_AT + 2, RESPAWN.z);
    view.setUint8(POSITION_AT + 4, RESPAWN.level);
    view.setUint16(ENERGY_AT, FULL_ENERGY);
    // every level back to its own: XP in tenths, then the level it stands at now
    for (let i = 0; i < STAT_COUNT; i++) {
        const stat = STATS_AT + i * 5;
        out[stat + 4] = levelOf(view.getInt32(stat));
    }
    view.setInt32(out.length - 4, Bun.hash.crc32(out.subarray(0, out.length - 4)) | 0);
    verifySave(out);
    return { bytes: out, death, at };
}

/** A stat's own level from its XP in tenths. */
const levelOf = (tenths: number) => levelForXp(tenths / 10);

const listed = (items: Lost[]) =>
    items.map(i => (i.count > 1 ? `${i.count} ${i.name}` : i.name)).join(', ') || 'nothing';

/** A death in one line, as load.ts prints it. */
export const deathLine = (d: Death, at: { x: number; z: number; level: number }): string =>
    `died at (${at.x},${at.z},${at.level}): keeps ${listed(d.kept)}; drops there for ${DEATH_DROP_TICKS} ticks ${listed(d.dropped)}` +
    (d.destroyed.length ? `; destroyed ${listed(d.destroyed)}` : '');
