// Reads the conditions the quest facts keep as the script writes them (`needs.other`, a journal line's `shown`):
// comparisons of vars, bits and the pack. What it cannot read is null, and the game assumes it holds, saying so.
import { type Constant, constantInt, readConstants } from '../../wiki/world/sources/constants';

/** What a condition may ask the game. A null is "not known". */
export interface Asked {
    varp(name: string): number | null;
    held(obj: string): number;
    free(): number;
    /** Whether one is in reach; `within` tiles of the player where the script says how near. */
    npc(name: string, within?: number): boolean;
}
let constants: Map<string, Constant> | undefined;
const constant = (name: string) => constantInt((constants ??= readConstants()), name) ?? null;

/** Splits `f(a, b(c, d))`'s arguments. */
function args(s: string): string[] {
    const out = [''];
    let depth = 0;
    for (const c of s) {
        if (c === ',' && depth === 0) {
            out.push('');
            continue;
        }
        if (c === '(') depth++;
        if (c === ')') depth--;
        out[out.length - 1] += c;
    }
    return out.map(a => a.trim());
}

/** A script expression's value: a number, a constant, a var, a bit of one, a count of the pack; else null. */
export function value(text: string, game: Asked): number | null {
    const s = text.trim();
    if (/^-?\d+$/.test(s)) return Number(s);
    if (s === 'true' || s === 'false') return s === 'true' ? 1 : 0;
    if (/^\^\w+$/.test(s)) return constant(s);
    if (/^%\w+$/.test(s)) return game.varp(s.slice(1));
    const plus = /^(%\w+) ([+-]) (\d+)$/.exec(s);
    const call = /^[~.]?(\w+)\((.*)\)$/.exec(s);
    if (plus) {
        const was = value(plus[1]!, game);
        return was === null ? null : was + Number(plus[3]) * (plus[2] === '+' ? 1 : -1);
    }
    if (!call) return null;
    const [, f, rest] = call;
    const a = args(rest!);
    if (f === 'calc') return value(rest!, game);
    if (f === 'inv_total' && a[0] === 'inv') return game.held(a[1]!);
    if (f === 'obj_gettotal') return game.held(a[0]!);
    if (f === 'inv_freespace' && a[0] === 'inv') return game.free();
    if (f === 'npc_find') return game.npc(a[1]!, a[0] === 'coord' ? Number(a[2]) : undefined) ? 1 : 0;
    if (f === 'clearbit_range') {
        const [was, from, to] = a.map(x => value(x, game));
        return was == null || from == null || to == null ? null : was & ~((2 << to) - (1 << from));
    }
    if (f !== 'testbit' && f !== 'setbit' && f !== 'clearbit') return null;
    const [bits, bit] = [value(a[0]!, game), value(a[1]!, game)];
    if (bits === null || bit === null) return null;
    if (f === 'testbit') return (bits >> bit) & 1;
    return f === 'setbit' ? bits | (1 << bit) : bits & ~(1 << bit);
}

/** Whether a condition holds, or null when it cannot be read. */
export function holds(text: string, game: Asked): boolean | null {
    const m = /^(.*?) (>=|<=|=|!|>|<) ([^<>=!]+)$/.exec(text);
    if (!m) return null;
    let left = value(m[1]!, game);
    const right = value(m[3]!, game);
    // `f(x) > 0 = false`: the test itself is compared.
    const inner = /^(true|false)$/.test(m[3]!.trim()) && left === null ? holds(m[1]!, game) : null;
    if (inner !== null) left = inner ? 1 : 0;
    if (left === null || right === null) return null;
    switch (m[2]) {
        case '=':
            return left === right;
        case '!':
            return left !== right;
        case '>=':
            return left >= right;
        case '<=':
            return left <= right;
        case '>':
            return left > right;
        default:
            return left < right;
    }
}
