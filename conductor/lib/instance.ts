// Isolated local stacks ("instances"): `conductor/local/up.sh --instance <n>` runs a second gateway and
// engine on shifted ports with their own saves and database, so a worker bot tests in a world no one
// else is in. Instance 0 is the shared stack. The port scheme is mirrored in up.sh; the one rule the
// tools rely on is that the engine's management port is its web port + 10 (8888 -> 8898).
import { readFileSync, writeFileSync } from 'node:fs';
import { isLocalServer } from '../../sdk/runner';

/** Instance n listens on web 8888 + n*10000 up to 5, the last under port 65535, and on 8888 + (n-5)*1000 from 6. */
export const MAX_INSTANCE = 9;
const portOffset = (n: number): number => (n <= 5 ? n * 10_000 : (n - 5) * 1_000);
const SHARED = { gateway: 7780, web: 8888, node: 43594 };
/** Engine management port = web port + this (the shared stack's 8898 - 8888). */
export const MANAGEMENT_PORT_OFFSET = 10;

export interface InstancePorts {
    instance: number;
    gateway: number;
    web: number;
    management: number;
    node: number;
}

/** Ports of instance `n` (0 = the shared stack, 1..9 = isolated stacks). */
export function instancePorts(n: number): InstancePorts {
    if (!Number.isInteger(n) || n < 0 || n > MAX_INSTANCE)
        throw new Error(`instance must be 0..${MAX_INSTANCE}, got ${n}`);
    const web = SHARED.web + portOffset(n);
    return {
        instance: n,
        gateway: SHARED.gateway + portOffset(n),
        web,
        management: web + MANAGEMENT_PORT_OFFSET,
        node: SHARED.node + n,
    };
}

/** The engine's management port for a web port. */
export const managementPortFor = (webPort: number): number => webPort + MANAGEMENT_PORT_OFFSET;

/** The instance a bot.env SERVER value ("localhost[:webPort]") points at, or null when it is no instance's web port. */
export function instanceOfServer(server: string | undefined): number | null {
    if (!isLocalServer(server)) return null;
    const port = server?.includes(':') ? Number(server.split(':')[1]) : SHARED.web;
    for (let n = 0; n <= MAX_INSTANCE; n++) if (instancePorts(n).web === port) return n;
    return null;
}

/** Parse a `--instance` flag value: undefined stays undefined, anything but 0..9 throws. */
export function parseInstance(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    if (!/^\d$/.test(value) || Number(value) > MAX_INSTANCE)
        throw new Error(`--instance must be 0..${MAX_INSTANCE}, got "${value}"`);
    return Number(value);
}

/**
 * bot.env text re-pointed at instance `n`: SERVER and GATEWAY_URL are replaced (or appended), every
 * other line is kept. Instance 0 writes the shared stack's values.
 */
export function pointBotEnvAt(text: string, n: number): string {
    const p = instancePorts(n);
    const values: Record<string, string> = { SERVER: `localhost:${p.web}`, GATEWAY_URL: `ws://localhost:${p.gateway}` };
    const lines = text.split('\n');
    for (const [key, value] of Object.entries(values)) {
        const at = lines.findIndex(l => l.trimStart().startsWith(`${key}=`));
        if (at >= 0) lines[at] = `${key}=${value}`;
        else {
            // Keep the trailing newline last.
            const end = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
            lines.splice(end, 0, `${key}=${value}`);
        }
    }
    return lines.join('\n');
}

/** Rewrite a bot.env file in place to point at instance `n`. */
export function pointBotEnvFileAt(path: string, n: number): void {
    writeFileSync(path, pointBotEnvAt(readFileSync(path, 'utf8'), n));
}
