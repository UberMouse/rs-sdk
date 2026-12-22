// Expressions of the scripts, evaluated as far as they are known offline: constants become their values, locals what
// they were set to, strings their text with a `{...}` where the script computes a part. What is left unknown stays an
// expression and prints as the script writes it (`show`).
import type { Tile } from '../types';
import { constantInt, type Constant } from '../sources/constants';
import { isCoordLiteral, coordTile, parseScript, type Expr } from '../sources/runescript';

const at0 = { line: 0 };
export const num = (n: number, text = String(n)): Expr => ({ t: 'num', n, text, ...at0 });
export const word = (name: string): Expr => ({ t: 'name', name, args: null, text: name, ...at0 });
export const str = (raw: string): Expr => ({ t: 'str', raw, text: JSON.stringify(raw), ...at0 });
export const call = (name: string, args: Expr[] | null): Expr => ({ t: 'name', name, args, text: name, ...at0 });
const coord = (tile: Tile, text: string): Expr => ({ t: 'coord', tile, text, ...at0 });
export const TRUE = word('true');
export const FALSE = word('false');
export const bool = (b: boolean): Expr => (b ? TRUE : FALSE);

/**
 * An expression as the script writes it. With `plain`, constants show as their numbers, so two spellings of one
 * value read alike: the key a condition is remembered by.
 */
export function show(e: Expr, plain = false): string {
    switch (e.t) {
        case 'num':
            return plain ? String(e.n) : e.text;
        case 'coord':
            return plain ? `${e.tile.level}_${e.tile.x}_${e.tile.z}` : e.text;
        case 'str':
            return JSON.stringify(e.raw ?? '');
        case 'name':
            return e.args ? `${e.name}(${e.args.map(a => show(a, plain)).join(', ')})` : e.name;
        case 'bin': {
            const side = (x: Expr) => (x.t === 'bin' ? `(${show(x, plain)})` : show(x, plain));
            return `${side(e.l)} ${e.op} ${side(e.r)}`;
        }
    }
}

/** A value as a truth: `true`, `false`, or a number (`^true` is 1); undefined when not known. */
export const truth = (e: Expr): boolean | undefined =>
    e.t === 'num'
        ? e.n !== 0
        : e.t === 'name' && e.args === null && (e.name === 'true' || e.name === 'false')
          ? e.name === 'true'
          : undefined;

const isBool = (e: Expr) => e.t === 'name' && (e.name === 'true' || e.name === 'false');

/** What the scripts name: which bare words are read at run time, and the constants. */
export interface Names {
    /** Commands that take no arguments (`coord`, `npc_type`, `last_useitem`): a bare word that is not one is a config. */
    runtime: ReadonlySet<string>;
    constants: ReadonlyMap<string, Constant>;
}

/** Whether an expression is a bare config name (or `null`), not something read at run time. */
export const isConfig = (e: Expr, names: Names): e is Expr & { t: 'name' } =>
    e.t === 'name' && e.args === null && /^[a-z0-9_:]+$/i.test(e.name) && !names.runtime.has(e.name) && !isBool(e);

/** Whether two values are equal; undefined when either is not known. */
export function same(a: Expr, b: Expr, names: Names): boolean | undefined {
    if (isBool(a) || isBool(b)) {
        const [x, y] = [truth(a), truth(b)];
        return x === undefined || y === undefined ? undefined : x === y;
    }
    if (a.t === 'num' && b.t === 'num') return a.n === b.n;
    if (a.t === 'coord' && b.t === 'coord') return show(a, true) === show(b, true);
    if (a.t === 'str' && b.t === 'str') return a.raw === b.raw;
    if (isConfig(a, names) && isConfig(b, names)) return a.name === b.name;
    return undefined;
}

const COMPARE: Readonly<Record<string, (a: number, b: number) => boolean>> = {
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b,
};
const ARITH: Readonly<Record<string, (a: number, b: number) => number>> = {
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '/': (a, b) => (b === 0 ? 0 : Math.trunc(a / b)),
};
const FUNCS: Readonly<Record<string, (...n: number[]) => number>> = {
    add: (a, b) => a! + b!,
    sub: (a, b) => a! - b!,
    multiply: (a, b) => a! * b!,
    divide: (a, b) => (b ? Math.trunc(a! / b) : 0),
    min: Math.min,
    max: Math.max,
    abs: a => Math.abs(a!),
};

/** `l op r`, computed when both sides are known. */
export function binary(op: string, l: Expr, r: Expr, names: Names): Expr {
    if (op === '=' || op === '!') {
        const eq = same(l, r, names);
        if (eq !== undefined) return bool(eq === (op === '='));
    } else if (op === '&' || op === '|') {
        const short = op === '|';
        const [x, y] = [truth(l), truth(r)];
        if (x === short || y === short) return bool(short);
        if (x !== undefined) return r;
        if (y !== undefined) return l;
    } else if (l.t === 'num' && r.t === 'num') {
        const cmp = COMPARE[op];
        if (cmp) return bool(cmp(l.n, r.n));
        const f = ARITH[op];
        if (f) return num(f(l.n, r.n));
    }
    return { t: 'bin', op, l, r, text: '', line: l.line };
}

/** A built-in command of known arguments, computed; else the call as it is. */
export function builtin(name: string, args: Expr[]): Expr {
    if (name === 'calc' && args.length === 1) return args[0]!;
    const f = FUNCS[name];
    if (f && args.every(a => a.t === 'num')) return num(f(...args.map(a => (a as { n: number }).n)));
    const [a, b] = args;
    if (name === 'tostring' && a?.t === 'num') return str(String(a.n));
    if (/^append(_num)?$/.test(name) && a && b) {
        const s = (e: Expr) => (e.t === 'str' ? (e.raw ?? '') : e.t === 'num' ? String(e.n) : `{${show(e)}}`);
        return str(s(a) + s(b));
    }
    return call(name, args);
}

/** A constant's value as an expression, keeping its name as the text; undefined for one with no plain value. */
export function constant(name: string, names: Names): Expr | undefined {
    const n = constantInt(names.constants, name);
    if (n !== undefined) return num(n, name);
    const v = names.constants.get(name)?.value;
    if (v === undefined) return undefined;
    if (isCoordLiteral(v)) return coord(coordTile(v), name);
    if (/^".*"$/.test(v)) return str(v.slice(1, -1));
    return /^[a-z0-9_:]+$/.test(v) ? word(v) : undefined;
}

const parsed = new Map<string, Expr | null>();
/** The expression inside a string's `<...>`; null for a tag (`<p,neutral>`) or one the parser does not read. */
export function interpolated(code: string): Expr | null {
    let e = parsed.get(code);
    if (e === undefined) {
        const s = /^[a-z]+,/.test(code) ? null : parseScript('', 0, `return(${code});`, { strings: true });
        const ret = s && !('error' in s) ? s.body[0] : undefined;
        parsed.set(code, (e = ret?.t === 'return' ? ret.value : null));
    }
    return e;
}
