// Saves built byte for byte as the engine writes them (Player.save, server/engine/src/engine/entity/Player.ts)
// read back through decodeSave and verifySave.
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { type BotEnv, REPO_ROOT } from '../../../lib/env';
import { decodeSave, ironmanLoss, ironmanReasonName, saveProgress, verifySave } from '../../../tools/lib/save-file';
import { LIBRARY_DIR, unstackableStacks } from '../../../tools/lib/save-library';
import { writeSave } from '../../../tools/lib/saves';

/** Packet.getcrc (server/engine/src/io/Packet.ts): CRC-32, as a signed int. */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
function getcrc(src: Uint8Array, length: number): number {
    let crc = 0xffffffff;
    for (let i = 0; i < length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ src[i]!) & 0xff]!;
    return ~crc;
}

class Writer {
    private readonly bytes = new Uint8Array(4096);
    private readonly view = new DataView(this.bytes.buffer);
    pos = 0;
    p1(v: number) {
        this.view.setUint8(this.pos++, v);
    }
    p2(v: number) {
        this.view.setUint16(this.pos, v);
        this.pos += 2;
    }
    p4(v: number) {
        this.view.setInt32(this.pos, v);
        this.pos += 4;
    }
    p8(v: bigint) {
        this.view.setBigInt64(this.pos, v);
        this.pos += 8;
    }
    /** Packet.pVarInt. */
    pVarInt(v: number) {
        if ((v & 0xffffff80) !== 0) {
            if ((v & 0xffffc000) !== 0) {
                if ((v & 0xffe00000) !== 0) {
                    if ((v & 0xf0000000) !== 0) this.p1((v >>> 28) | 0x80);
                    this.p1(((v >>> 21) & 0xff) | 0x80);
                }
                this.p1(((v >>> 14) & 0xff) | 0x80);
            }
            this.p1(((v >>> 7) & 0xff) | 0x80);
        }
        this.p1(v & 0x7f);
    }
    /** The CRC over everything written, then the finished bytes. */
    finish(): Uint8Array {
        this.p4(getcrc(this.bytes, this.pos));
        return this.bytes.slice(0, this.pos);
    }
}

type Inv = { type: number; capacity: number; items: { slot: number; id: number; count: number }[] };

/** Player.save's field order. Version 9 adds 21 level-playtime ints before the CRC; version 10 adds playtimeMs, 21 level playtimes in ms and an optional IRON block then an RLOG block. */
function engineSave(
    version: number,
    opts: {
        stats: number[];
        varps: [number, number][];
        invs: Inv[];
        ironman?: { eligible: boolean; reason: number; tag?: number; cut?: boolean };
    },
) {
    const w = new Writer();
    w.p2(0x2004);
    w.p2(version);
    w.p2(3222); // x
    w.p2(3218); // z
    w.p1(0); // level
    for (let i = 0; i < 7; i++) w.p1(i);
    for (let i = 0; i < 5; i++) w.p1(0);
    w.p1(0); // gender
    w.p2(10000); // run energy
    w.p4(123456); // playtime
    for (let i = 0; i < 21; i++) {
        w.p4(opts.stats[i] ?? 0);
        w.p1(1); // current level
    }
    w.p2(opts.varps.length);
    for (const [id, value] of opts.varps) {
        w.p2(id);
        w.pVarInt(value);
    }
    w.p1(opts.invs.length);
    for (const inv of opts.invs) {
        w.p2(inv.type);
        w.p2(inv.capacity);
        for (let slot = 0; slot < inv.capacity; slot++) {
            const obj = inv.items.find(o => o.slot === slot);
            if (!obj) {
                w.p2(0);
                continue;
            }
            w.p2(obj.id + 1);
            if (obj.count >= 255) {
                w.p1(255);
                w.p4(obj.count);
            } else w.p1(obj.count);
        }
    }
    w.p1(2); // afk zones
    w.p4(111);
    w.p4(222);
    w.p2(0); // last afk zone
    w.p1((1 << 4) | (2 << 2) | 0); // chat modes
    w.p8(1_700_000_000_000n); // last login
    w.p2(1); // recovery items
    w.p2(995);
    w.p4(50);
    if (version >= 9) for (let i = 0; i < 21; i++) w.p4(1000 + i); // level playtimes
    if (version >= 10) {
        w.p8(5_000_000n); // playtimeMs
        for (let i = 0; i < 21; i++) w.p8(BigInt(i));
        if (opts.ironman) {
            w.p4(opts.ironman.tag ?? 0x49524f4e);
            w.p1(opts.ironman.eligible ? 1 : 0);
            if (opts.ironman.cut) return w.finish(); // block cut off after the eligible byte
            w.p1(opts.ironman.reason);
            w.p4(0);
            w.p4(0);
            w.p4(0x524c4f47); // RLOG block
            w.p4(3);
            for (let i = 0; i < 21; i++) w.p4(i);
        }
    }
    return w.finish();
}

const stats = Array.from({ length: 21 }, () => 0);
stats[3] = 9800; // Hitpoints: getExpByLevel(10), in tenths
stats[8] = 73450; // Woodcutting: getExpByLevel(30)
stats[18] = 73450; // Slayer (save stat 18, between Thieving and the unused slot): level 30 too
const content = {
    stats,
    varps: [
        [281, 1000],
        [400, 1 << 20],
    ] as [number, number][],
    invs: [
        {
            type: 93,
            capacity: 28,
            items: [
                { slot: 0, id: 1351, count: 1 },
                { slot: 5, id: 995, count: 1000 },
            ],
        },
        { type: 94, capacity: 14, items: [{ slot: 3, id: 1351, count: 1 }] },
        { type: 95, capacity: 4, items: [{ slot: 1, id: 995, count: 254 }] },
    ],
};

describe('saves in the engine format', () => {
    for (const version of [8, 9, 10]) {
        test(`a version ${version} save verifies and decodes`, () => {
            const bytes = engineSave(version, content);
            expect(verifySave(bytes)).toBe(version);
            const summary = decodeSave(bytes);
            expect(summary.saveVersion).toBe(version);
            expect(summary.position).toEqual({ x: 3222, z: 3218, level: 0 });
            expect(summary.levels).toEqual({ Hitpoints: 10, Woodcutting: 30, Slayer: 30 });
            expect(summary.varps).toEqual({ 281: 1000, 400: 1 << 20 });
            expect(summary.inventory.map(i => [i.id, i.count])).toEqual([
                [1351, 1],
                [995, 1000],
            ]);
            expect(summary.worn.map(i => [i.id, i.count])).toEqual([[1351, 1]]);
            expect(summary.bank.map(i => [i.id, i.count])).toEqual([[995, 254]]);
        });
    }

    test('the playtime and each skill XP read back, XP in whole points', () => {
        const progress = saveProgress(engineSave(10, content));
        expect(progress.playtime).toBe(123456);
        expect(progress.xp).toMatchObject({ Hitpoints: 980, Woodcutting: 7345, Slayer: 7345, Runecraft: 0 });
    });

    test('the CRC covers the level playtimes of a version 9 save', () => {
        const bytes = engineSave(9, content);
        bytes[bytes.length - 5]! ^= 1; // last byte of the last playtime
        expect(() => verifySave(bytes)).toThrow('save CRC mismatch');
    });

    test('a version 11 save is refused', () => {
        const bytes = engineSave(11, content);
        expect(() => verifySave(bytes)).toThrow('save version 11 is newer than the engine');
        expect(() => decodeSave(bytes)).toThrow('save version 11 is newer than the engine');
    });

    test('the Iron Man block of a version 10 save decodes; without it the field is null', () => {
        const eligible = decodeSave(engineSave(10, { ...content, ironman: { eligible: true, reason: 0 } }));
        expect(eligible.ironman).toEqual({ eligible: true, reason: 'none' });
        expect(eligible.varps).toEqual({ 281: 1000, 400: 1 << 20 });
        const traded = decodeSave(engineSave(10, { ...content, ironman: { eligible: false, reason: 2 } }));
        expect(traded.ironman).toEqual({ eligible: false, reason: 'trade' });
        expect(decodeSave(engineSave(10, content)).ironman).toBeNull();
        expect(decodeSave(engineSave(9, content)).ironman).toBeNull();
        expect(ironmanReasonName(99)).toBe('unknown_99');
    });

    test('a version 10 save with a wrong tag or a cut IRON block decodes with no Iron Man block', () => {
        const wrongTag = engineSave(10, { ...content, ironman: { eligible: true, reason: 0, tag: 0x12345678 } });
        expect(decodeSave(wrongTag).ironman).toBeNull();
        const cut = engineSave(10, { ...content, ironman: { eligible: true, reason: 0, cut: true } });
        expect(decodeSave(cut).ironman).toBeNull();
    });

    test('a version 8 save has no Iron Man block', () => {
        expect(decodeSave(engineSave(8, content)).ironman).toBeNull();
    });

    test('restoring over an eligible account is refused unless the save is eligible too', () => {
        const iron = engineSave(10, { ...content, ironman: { eligible: true, reason: 0 } });
        const lost = engineSave(10, { ...content, ironman: { eligible: false, reason: 2 } });
        expect(ironmanLoss(iron, engineSave(10, content))).toContain('strip the Iron Man status');
        expect(ironmanLoss(iron, engineSave(9, content))).toContain('no Iron Man block');
        expect(ironmanLoss(iron, lost)).toContain('ineligible (trade)');
        expect(ironmanLoss(iron, iron)).toBeUndefined();
        expect(ironmanLoss(lost, engineSave(10, content))).toBeUndefined();
        expect(ironmanLoss(engineSave(10, content), engineSave(10, content))).toBeUndefined();
    });
});

describe('a save written by the real engine', () => {
    test('decodes to the summary recorded beside it in the library', () => {
        const name = 'rune-mysteries-done';
        const bytes = new Uint8Array(readFileSync(join(LIBRARY_DIR, `${name}.sav`)));
        const { summary } = JSON.parse(readFileSync(join(LIBRARY_DIR, `${name}.json`), 'utf8'));
        // The library JSON predates the ironman and current fields, so compare without them.
        const { saveVersion, ironman, current, ...decoded } = decodeSave(bytes);
        expect(ironman).toBeNull();
        expect(current.Hitpoints).toBeGreaterThan(0);
        expect(saveVersion).toBe(8);
        expect(decoded).toEqual(summary);
        verifySave(bytes);
    });
});

describe('a version 10 save written by the real engine', () => {
    // Runs are gitignored, so this only runs where a worker's snapshot exists.
    const file = join(import.meta.dir, '../../../runs/conductor4w1/saves/2026-12-20T01-58-00-992Z-smoke1.sav');
    test.skipIf(!existsSync(file))('decodes its Iron Man block', () => {
        const summary = decodeSave(new Uint8Array(readFileSync(file)));
        expect(summary.saveVersion).toBe(10);
        expect(summary.ironman).toEqual({ eligible: false, reason: 'legacy' });
    });
});

describe('unstackableStacks', () => {
    test('flags several of a non-stackable obj in one slot, not one copy, a stackable obj or none', () => {
        expect(unstackableStacks([{ id: 373, count: 20 }])).toEqual(['swordfish (id 373) x20']);
        expect(
            unstackableStacks([
                { id: 373, count: 1 },
                { id: 373, count: 1 },
            ]),
        ).toEqual([]);
        expect(unstackableStacks([{ id: 995, count: 3000 }])).toEqual([]);
        expect(unstackableStacks(undefined)).toEqual([]);
    });

    test('treats a noted item as stackable', () => {
        expect(unstackableStacks([{ id: 374, count: 20 }])).toEqual([]);
    });

    test('no library save holds several of a non-stackable obj in one slot', () => {
        const names = readdirSync(LIBRARY_DIR).filter(f => f.endsWith('.sav'));
        expect(names.length).toBeGreaterThan(0);
        for (const file of names) {
            const { inventory } = decodeSave(new Uint8Array(readFileSync(join(LIBRARY_DIR, file))));
            expect({ file, stacked: unstackableStacks(inventory) }).toEqual({ file, stacked: [] });
        }
    });
});

describe('another save written for a bot', () => {
    test('the failed legs and the thefts of the life before go, the shelves of the server stay', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'write-save-'));
        const path = join(dir, 'x.sav');
        const username = `sv${process.pid}`;
        const runs = join(REPO_ROOT, 'conductor/runs', username);
        // the engine's GET /save: the file as it lies there
        const engine = Bun.serve({
            port: 0,
            fetch: () =>
                existsSync(path)
                    ? new Response(readFileSync(path), {
                          headers: { 'x-engine-web-port': '8888', 'x-save-source': 'file', 'x-save-path': path },
                      })
                    : Response.json({ path, webPort: 8888 }, { status: 404 }),
        });
        const origin = process.env.RS_MANAGEMENT_ORIGIN;
        process.env.RS_MANAGEMENT_ORIGIN = `http://localhost:${engine.port}`;
        try {
            mkdirSync(runs, { recursive: true });
            for (const f of ['route-failures.json', 'thefts.json', 'shelves.json']) writeFileSync(join(runs, f), '{}');
            const env = { username, server: 'localhost', webOrigin: 'http://localhost:8888' } as BotEnv;
            await writeSave(env, engineSave(10, content));
            expect(readdirSync(runs)).toEqual(['shelves.json']);
        } finally {
            if (origin === undefined) delete process.env.RS_MANAGEMENT_ORIGIN;
            else process.env.RS_MANAGEMENT_ORIGIN = origin;
            await engine.stop(true);
            rmSync(runs, { recursive: true, force: true });
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
