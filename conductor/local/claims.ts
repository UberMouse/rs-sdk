// Who holds which isolated stack, so two agents never pick the same instance number.
//
//   bun conductor/local/claims.ts take <auto|1..9> <owner> [--dry-run]   # prints "<n> new|own"
//   bun conductor/local/claims.ts release <n>
//   bun conductor/local/claims.ts list
//
// up.sh (--owner, --list) and down.sh call it. A claim is conductor/runs/server-<n>/owner in the MAIN checkout,
// whichever worktree asks (RS_CLAIMS_ROOT names another root, for tests). `auto` takes the lowest of 1..9 with
// neither a claim nor a listening port; 0, the shared stack, is never claimed. A claim outlives its stack until
// down.sh removes it, so an owner can bring the same instance up again.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { instancePorts, MAX_INSTANCE, parseInstance } from '../lib/instance';
import { errMessage, fail } from '../lib/util';

/** Whether anything listens on a TCP port of this machine. */
export type Probe = (port: number) => boolean;

const ownerFile = (root: string, n: number) => join(root, `conductor/runs/server-${n}/owner`);

export function ownerOf(root: string, n: number): string | undefined {
    try {
        return readFileSync(ownerFile(root, n), 'utf8').trim() || 'unknown';
    } catch {
        return undefined;
    }
}

export const answers = (n: number, listening: Probe): boolean => {
    const { gateway, web } = instancePorts(n);
    return listening(gateway) || listening(web);
};

/** Writes the claim unless there is one already: of two takers at once, one gets false. */
function create(root: string, n: number, owner: string): boolean {
    mkdirSync(dirname(ownerFile(root, n)), { recursive: true });
    try {
        writeFileSync(ownerFile(root, n), `${owner}\n`, { flag: 'wx' });
        return true;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw e;
    }
}

export interface Taken {
    instance: number;
    /** `own`: the owner held it already. */
    claim: 'new' | 'own';
}

/** Claim an instance for `owner`, or say why not by throwing. `dryRun` chooses without writing. */
export function take(
    root: string,
    which: 'auto' | number,
    owner: string,
    listening: Probe,
    { dryRun = false } = {},
): Taken {
    if (!/^[\w.-]+$/.test(owner)) throw new Error(`an owner is letters, digits, "_", "." and "-", got "${owner}"`);
    if (which === 'auto') {
        for (let n = 1; n <= MAX_INSTANCE; n++) {
            if (ownerOf(root, n) !== undefined || answers(n, listening)) continue;
            if (dryRun || create(root, n, owner)) return { instance: n, claim: 'new' };
        }
        throw new Error('no free instance: each of 1..9 is claimed or answering (up.sh --list)');
    }
    if (which === 0) throw new Error('instance 0 is the shared stack: it is not claimed');
    const holder = ownerOf(root, which);
    if (holder === owner) return { instance: which, claim: 'own' };
    if (holder !== undefined) throw new Error(`instance ${which} is claimed by ${holder}`);
    if (answers(which, listening)) throw new Error(`instance ${which} is already answering, with no claim: not yours`);
    if (!dryRun && !create(root, which, owner))
        throw new Error(`instance ${which} was just claimed by ${ownerOf(root, which)}`);
    return { instance: which, claim: 'new' };
}

export const release = (root: string, n: number): void => rmSync(ownerFile(root, n), { force: true });

export function list(root: string, listening: Probe): string[] {
    return Array.from({ length: MAX_INSTANCE + 1 }, (_, n) => {
        const p = instancePorts(n);
        const state = answers(n, listening) ? 'up' : 'down';
        const owner = n === 0 ? 'shared' : (ownerOf(root, n) ?? '-');
        return `${n}  gateway ${p.gateway}  web ${p.web}  management ${p.management}  ${state.padEnd(4)}  ${owner}`;
    });
}

function mainCheckout(): string {
    if (process.env.RS_CLAIMS_ROOT) return resolve(process.env.RS_CLAIMS_ROOT);
    const git = Bun.spawnSync(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
        cwd: import.meta.dir,
    });
    if (!git.success) throw new Error(`cannot find the main checkout: ${String(git.stderr).trim()}`);
    return dirname(git.stdout.toString().trim());
}

/** The listening ports, read once, as up.sh sees them. */
function listeningPorts(): Probe {
    const ss = Bun.spawnSync(['ss', '-ltnH']);
    if (!ss.success) throw new Error(`ss failed: ${String(ss.stderr).trim()}`);
    const lines = ss.stdout.toString().split('\n');
    const ports = new Set(lines.map(l => Number(l.trim().split(/\s+/)[3]?.split(':').at(-1))));
    return port => ports.has(port);
}

if (import.meta.main) {
    const usage = 'usage: claims.ts take <auto|1..9> <owner> [--dry-run] | release <n> | list';
    const [command, which, owner, ...rest] = process.argv.slice(2);
    try {
        if (command === 'list') console.log(list(mainCheckout(), listeningPorts()).join('\n'));
        else if (command === 'release' && which) release(mainCheckout(), parseInstance(which)!);
        else if (command === 'take' && which && owner) {
            const n = which === 'auto' ? which : parseInstance(which)!;
            const dryRun = rest.includes('--dry-run');
            const taken = take(mainCheckout(), n, owner, listeningPorts(), { dryRun });
            console.log(`${taken.instance} ${taken.claim}`);
        } else fail(usage, 2);
    } catch (e) {
        fail(errMessage(e));
    }
}
