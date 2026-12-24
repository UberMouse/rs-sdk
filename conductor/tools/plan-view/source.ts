// A plan's source as the viewer reads it: where each phase is declared, and the conditions its
// author gave it. Text only: the viewer has the copy of the plan that ran, not its module, so it
// shows what was written rather than evaluating it. Pure, for the page and its tests.

/**
 * The line declaring a phase: its `name:`, the builder call that names it (see builderCalls), or for a phase named
 * after its task, the phase(<task>, ...) call.
 */
export function sourceLine(lines: string[], phase: string, task: string): number {
    const named = lines.findIndex(l => l.includes(`name: '${phase}'`));
    if (named >= 0) return named;
    const source = lines.join('\n');
    const built = builderCalls(source).get(phase);
    if (built) return lineOf(source, built.at);
    // The call may break after `phase(`: match across lines, then count the lines before it.
    const at = new RegExp(`phase\\(\\s*${escapeRe(toIdent(task))}\\b`).exec(lines.join('\n'))?.index;
    return at === undefined ? -1 : lines.join('\n').slice(0, at).split('\n').length - 1;
}
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Task name -> the identifier plans import it as: "fish-cook" -> "fishCook". */
const toIdent = (task: string) => task.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** A phase's options as written, each with its arrow's parameter dropped (`v => v.inv(x) > 0` -> `v.inv(x) > 0`). */
export interface PhaseConditions {
    when: string | null;
    until: string | null;
    onFail: string | null;
}

/**
 * Each phase's when, until and onFail from the options of its phase(...) call; null for a phase whose
 * call is not found (built by a helper of the plan's, say), rather than guess another call's.
 */
export function phaseConditions(
    source: string,
    phases: readonly { phase: string; task: string }[],
): Record<string, PhaseConditions | null> {
    const lines = source.split('\n');
    const starts: number[] = [];
    let at = 0;
    for (const l of lines) {
        starts.push(at);
        at += l.length + 1;
    }
    const out: Record<string, PhaseConditions | null> = {};
    const built = builderCalls(source);
    for (const { phase, task } of phases) {
        out[phase] = null;
        const builderCall = built.get(phase);
        if (builderCall) {
            out[phase] = builtConditions(source, builderCall);
            continue;
        }
        // A phase named apart from its task is found by its name only: its task's call may be another phase's.
        const line =
            phase === task || lines.some(l => l.includes(`name: '${phase}'`)) ? sourceLine(lines, phase, task) : -1;
        if (line < 0) continue;
        // The call this line belongs to: on it, or (a `name:` line) the nearest one above it.
        const call = source.lastIndexOf('phase(', starts[line]! + lines[line]!.length);
        if (call < 0) continue;
        const conditions: PhaseConditions = { when: null, until: null, onFail: null };
        out[phase] = conditions;
        const opts = spans(source, call + 'phase('.length)[2];
        if (!opts) continue;
        const props = properties(source, opts);
        for (const key of ['when', 'until', 'onFail'] as const) conditions[key] = props[key] ?? null;
    }
    return out;
}

/**
 * Where each phase builder of conductor/plans/lib/phases.ts takes its `when` and its options, by argument index (the
 * phase name is the first). test/tools/plan-view/source.test.ts checks it against the builders' parameters.
 */
export const BUILDER_ARGS: Readonly<Record<string, { when: number; opts: number }>> = {
    talkTo: { when: 2, opts: 3 },
    dialog: { when: 1, opts: 2 },
    talkUse: { when: 5, opts: 6 },
    locOp: { when: 4, opts: 5 },
    ladderUp: { when: 2, opts: 3 },
    ladderDown: { when: 2, opts: 3 },
    stairs: { when: 4, opts: 5 },
    openLoc: { when: 3, opts: 4 },
    search: { when: 5, opts: 6 },
    interactUse: { when: 4, opts: 5 },
    itemOp: { when: 3, opts: 4 },
    eat: { when: 2, opts: 3 },
    walk: { when: 2, opts: 3 },
    flee: { when: 2, opts: 3 },
    cast: { when: 2, opts: 3 },
    bankAt: { when: 3, opts: 4 },
    buy: { when: 4, opts: 5 },
    wear: { when: 2, opts: 3 },
    unequipAll: { when: 1, opts: 2 },
    combine: { when: 2, opts: 3 },
};
const BUILDER_IMPORT = /import\s*\{([^}]*)\}\s*from\s*['"]@conductor\/plans\/lib\/phases['"]/g;

/** A builder call: where it starts, which builder (by its exported name) and its argument spans. */
interface BuilderCall {
    at: number;
    builder: string;
    args: [number, number][];
}

/**
 * The calls of builders the source imports from @conductor/plans/lib/phases, by the phase name their first argument
 * gives as a string literal (the first call per name). A plan's own helper of a builder's name is not one.
 */
function builderCalls(source: string): Map<string, BuilderCall> {
    const local = new Map<string, string>();
    for (const m of source.matchAll(BUILDER_IMPORT))
        for (const part of m[1]!.split(',')) {
            const [imported, alias] = part.trim().split(/\s+as\s+/);
            if (imported && BUILDER_ARGS[imported]) local.set(alias ?? imported, imported);
        }
    const out = new Map<string, BuilderCall>();
    if (!local.size) return out;
    const call = new RegExp(`(?<![\\w$.])(${[...local.keys()].map(escapeRe).join('|')})\\s*\\(`, 'g');
    for (const m of source.matchAll(call)) {
        const args = spans(source, m.index + m[0].length);
        const first =
            args[0] &&
            source
                .slice(...args[0])
                .replace(LEADING_COMMENTS, '')
                .trim();
        const name = first ? /^(['"])((?:(?!\1)[^\\]|\\.)*)\1$/.exec(first)?.[2] : undefined;
        if (name !== undefined && !out.has(name)) out.set(name, { at: m.index, builder: local.get(m[1]!)!, args });
    }
    return out;
}

/** A builder call's when, and the until and onFail of its options when they are an object literal or `F(n)`. */
function builtConditions(source: string, { builder, args }: BuilderCall): PhaseConditions {
    const text = (i: number) => {
        const span = args[i];
        return span
            ? source
                  .slice(...span)
                  .replace(LEADING_COMMENTS, '')
                  .trim()
            : undefined;
    };
    const { when: w, opts: o } = BUILDER_ARGS[builder]!;
    const when = text(w);
    const opts = text(o);
    const props = opts?.startsWith('{') ? properties(source, args[o]!) : {};
    return {
        when: when === undefined || when === 'undefined' ? null : tidy(when),
        until: props.until ?? null,
        onFail: props.onFail ?? (opts !== undefined && /^F\s*\(/.test(opts) ? "'continue'" : null),
    };
}

/** The line holding source index `i`. */
const lineOf = (source: string, i: number) => source.slice(0, i).split('\n').length - 1;

/** The plan's own until, as written in its definePlan({ ... }); null without one. */
export function planUntil(source: string): string | null {
    const call = source.indexOf('definePlan(');
    if (call < 0) return null;
    const def = spans(source, call + 'definePlan('.length)[0];
    return def ? (properties(source, def).until ?? null) : null;
}

/** An object literal's properties as one-line text, when the span holds one. */
function properties(source: string, [start, end]: [number, number]): Record<string, string> {
    const out: Record<string, string> = {};
    const brace = source.indexOf('{', start);
    if (brace < 0 || brace >= end) return out;
    for (const [from, to] of spans(source, brace + 1)) {
        const m = /^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/.exec(source.slice(from, to).replace(LEADING_COMMENTS, ''));
        if (m) out[m[1]!] = tidy(m[2]!);
    }
    return out;
}

/**
 * The reads a condition's text makes off its view with literal arguments, keyed as the engine's
 * recordReads notes them (`v.inv("Coins")` -> `inv('Coins')`, `v.free` -> `free`), in order. A call
 * with a variable argument is left out: its key holds the variable's value, which text can't know.
 */
export function conditionReads(expr: string): string[] {
    const out: string[] = [];
    const add = (key: string) => {
        if (!out.includes(key)) out.push(key);
    };
    const re = /\bv\.([A-Za-z_$][\w$]*)(\s*\()?/g;
    for (let m = re.exec(expr); m; m = re.exec(expr)) {
        if (m[2] === undefined) {
            if (m[1] !== 'state') add(m[1]!);
            continue;
        }
        const args = spans(expr, m.index + m[0].length).map(([a, b]) => literal(expr.slice(a, b).trim()));
        if (args.every(a => a !== null)) add(`${m[1]}(${args.join(', ')})`);
    }
    return out;
}
/** A literal argument as recordReads writes it (strings single-quoted); null for anything else. */
function literal(arg: string): string | null {
    const str = /^(['"`])((?:(?!\1)[^\\]|\\.)*)\1$/.exec(arg);
    if (str) return `'${str[2]}'`;
    return /^\/.+\/[a-z]*$/.test(arg) || /^-?\d+(\.\d+)?$/.test(arg) ? arg : null;
}

/** Whitespace and the comments a property follows. */
const LEADING_COMMENTS = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/;

/** One line, without the arrow's parameter. */
const tidy = (expr: string) =>
    expr
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:\(\s*)?[A-Za-z_$][\w$]*(?:\s*\))?\s*=>\s*/, '');

const OPEN = '([{';
const CLOSE = ')]}';

/**
 * The comma-separated parts of a bracketed list whose contents start at `from`, as [start, end)
 * spans, up to the bracket that closes it; empty parts (a trailing comma) are left out.
 */
function spans(src: string, from: number): [number, number][] {
    const out: [number, number][] = [];
    const push = (a: number, b: number) => {
        if (src.slice(a, b).trim()) out.push([a, b]);
    };
    let depth = 0;
    let start = from;
    for (let i = from; i < src.length;) {
        const next = skipLiteral(src, i);
        if (next !== i) {
            i = next;
            continue;
        }
        const c = src[i]!;
        if (OPEN.includes(c)) depth++;
        else if (CLOSE.includes(c)) {
            if (depth === 0) {
                push(start, i);
                return out;
            }
            depth--;
        } else if (c === ',' && depth === 0) {
            push(start, i);
            start = i + 1;
        }
        i++;
    }
    return out;
}

/** The index past a string, comment or regex literal starting at `i`; `i` when none starts there. */
function skipLiteral(src: string, i: number): number {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
        const end = src.indexOf('\n', i);
        return end < 0 ? src.length : end;
    }
    if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        return end < 0 ? src.length : end + 2;
    }
    if (c === "'" || c === '"' || c === '`') {
        for (let j = i + 1; j < src.length; j++) {
            if (src[j] === '\\') j++;
            else if (src[j] === c) return j + 1;
        }
        return src.length;
    }
    // A slash starts a regex where an expression may start, i.e. not after a value.
    if (c === '/' && /[(,=:[!&|?{};>]|^$/.test(prevChar(src, i))) {
        let inClass = false;
        for (let j = i + 1; j < src.length && src[j] !== '\n'; j++) {
            if (src[j] === '\\') j++;
            else if (src[j] === '[') inClass = true;
            else if (src[j] === ']') inClass = false;
            else if (src[j] === '/' && !inClass) {
                while (/[a-z]/.test(src[j + 1] ?? '')) j++;
                return j + 1;
            }
        }
    }
    return i;
}

/** The last non-space character before `i`, or '' at the start. */
function prevChar(src: string, i: number): string {
    for (let j = i - 1; j >= 0; j--) if (!/\s/.test(src[j]!)) return src[j]!;
    return '';
}
