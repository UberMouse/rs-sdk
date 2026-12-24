// A fixture account the engine takes for an Iron Man. Generated saves are of version 6, which it loads as an account
// from before the status was kept ('legacy'), so a test could not see the status being lost on them.
import { crc32 } from 'node:zlib';
import { verifySave } from '../../tools/lib/save-file';

const GENERATED_VERSION = 6;
const VERSION = 10;
/** Where the varps begin: header, position, looks, energy, playtime, and 21 skills of 5 bytes. */
const VARPS_AT = 28 + 21 * 5;
const CRC_BYTES = 4;
/** Version 8's count of recovery items, 9's ticks per level, 10's durations: all zero. */
const NEW_FIELDS = 2 + 21 * 4 + 22 * 8;
const IRON_TAG = 0x49524f4e;

function varInt(value: number): number[] {
    const out = [value & 0x7f];
    for (let rest = value >>> 7; rest; rest >>>= 7) out.unshift((rest & 0x7f) | 0x80);
    return out;
}

/** createSaveData's bytes as a version 10 save (PlayerLoading.ts) with the status on. */
export function ironSave(generated: Uint8Array): Uint8Array {
    if (verifySave(generated) !== GENERATED_VERSION) throw new Error('ironSave takes a save from createSaveData');
    const from = new DataView(generated.buffer, generated.byteOffset, generated.byteLength);
    const count = from.getUint16(VARPS_AT);
    const varps: number[] = [];
    for (let id = 0; id < count; id++) varps.push(id >> 8, id & 0xff, ...varInt(from.getInt32(VARPS_AT + 2 + id * 4)));
    const iron = new Uint8Array(14);
    new DataView(iron.buffer).setInt32(0, IRON_TAG);
    iron[4] = 1;
    const out = Buffer.concat([
        generated.subarray(0, VARPS_AT + 2),
        Uint8Array.from(varps),
        generated.subarray(VARPS_AT + 2 + count * 4, -CRC_BYTES),
        new Uint8Array(NEW_FIELDS),
        iron,
        new Uint8Array(CRC_BYTES),
    ]);
    out.writeUInt16BE(VERSION, 2);
    out.writeInt32BE(crc32(out.subarray(0, -CRC_BYTES)) | 0, out.length - CRC_BYTES);
    return Uint8Array.from(out);
}
