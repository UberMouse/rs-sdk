// The arguments the tools over past runs have in common. A bad one is a usage error (exit 2).
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { fail } from '../../lib/util';

/** The `values` parseCli gave. */
type Values = Readonly<Record<string, string | boolean | undefined>>;

/** `--<flag> <ISO date or time>` in ms, `none` when it is not given. */
export function timeArg<T>(values: Values, flag: string, none: T, usage: string): number | T {
    const text = values[flag];
    const t = text === undefined ? none : Date.parse(String(text));
    return Number.isNaN(t) ? fail(`bad --${flag} "${text}": expected an ISO date or time\n${usage}`, 2) : t;
}

/** `--<flag> <n>`, 0 or more; `none` when it is not given. */
export function countArg(values: Values, flag: string, none: number, usage: string): number {
    const n = Number(values[flag] ?? none);
    return n >= 0 ? n : fail(`bad --${flag} "${values[flag]}": expected a number, 0 or more\n${usage}`, 2);
}

/** `--root <checkout>`: this one when it is not given. */
export const rootArg = (values: Values): string => resolve(String(values.root ?? REPO_ROOT));

export const runsOf = (root: string, bot: string): string => join(root, 'conductor/runs', bot);
