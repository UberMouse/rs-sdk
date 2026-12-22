// Reads sdk/collision-data.json (28 MB, 1.3 million tile rows) without building it in memory. An `import` of it, or
// JSON.parse, holds an array per row for the life of the process: about 190 MB in every bot process. The file is
// mapped instead and its rows are handed out one at a time, into one reused buffer.
//
// The format is what the server's /api/exportCollision writes (sdk/fetch-collision-data.ts): one object whose lists
// are lists of rows of whole numbers, with nothing else inside a list.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = join(import.meta.dir, 'collision-data.json');

/** The lists of the file and the numbers in a row of each. */
export const ROW_WIDTHS = {
    /** [level, x, z, flags] */
    tiles: 4,
    /** [level, x, z] of each zone's first tile. */
    zones: 3,
    /** [level, x, z, shape, angle, blockrange] */
    doors: 6,
} as const;
export type CollisionList = keyof typeof ROW_WIDTHS;

const [COMMA, MINUS, ZERO, NINE, OPEN, CLOSE] = [44, 45, 48, 57, 91, 93];

/**
 * The file's bytes: a private mapping that is never written to, so its pages are the page cache's (processes share
 * them and the kernel can drop them). Windows has no mmap and reads a copy.
 */
export function collisionBytes(file: string = FILE): Uint8Array {
    return process.platform === 'win32' ? readFileSync(file) : Bun.mmap(file, { shared: false });
}

/**
 * Calls `f` with each row of the `list` in `bytes`, in file order. The row is one buffer, overwritten by the next, so
 * `f` copies what it keeps. Throws on a file that is not of the format: a missing list, a short or long row, or a list
 * that ends early (a truncated download).
 */
export function eachRow(list: CollisionList, f: (row: Int32Array) => void, bytes: Uint8Array = collisionBytes()): void {
    const width = ROW_WIDTHS[list];
    const bad = (why: string): never => {
        throw new Error(
            `sdk/collision-data.json: ${why} in its "${list}" list; refetch it (sdk/fetch-collision-data.ts)`,
        );
    };
    const key = `"${list}":[`;
    const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let i = view.indexOf(key);
    if (i < 0) bad('no start');
    i += key.length;
    const row = new Int32Array(width);
    if (bytes[i] === CLOSE) return;
    for (;;) {
        if (bytes[i++] !== OPEN) bad('not a row');
        for (let k = 0; k < width; k++) {
            const negative = bytes[i] === MINUS;
            if (negative) i++;
            let n = 0;
            let c = bytes[i]!;
            if (!(c >= ZERO && c <= NINE)) bad('not a whole number');
            do {
                n = n * 10 + c - ZERO;
                c = bytes[++i]!;
            } while (c >= ZERO && c <= NINE);
            row[k] = negative ? -n : n;
            if (c !== (k === width - 1 ? CLOSE : COMMA)) bad(`a row that is not ${width} numbers`);
            i++;
        }
        f(row);
        const after = bytes[i++];
        if (after === CLOSE) return;
        if (after !== COMMA) bad('no end');
    }
}

/** Every row of the `list`, end to end in one array. */
export function readRows(list: CollisionList, bytes?: Uint8Array): Int32Array {
    let out = new Int32Array(ROW_WIDTHS[list] * 4096);
    let n = 0;
    eachRow(
        list,
        row => {
            if (n === out.length) {
                const grown = new Int32Array(out.length * 2);
                grown.set(out);
                out = grown;
            }
            out.set(row, n);
            n += row.length;
        },
        bytes,
    );
    return out.slice(0, n);
}
