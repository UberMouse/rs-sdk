// Wakes the agent session that conducts a bot's run, through the Plannotator Inbox. Whose session that is stands in
// conductor/runs/<bot>/wake.json, read anew for each message: tools/supervise.ts and tools/run-host.ts write it when an agent
// starts them, tools/wake.ts when another one takes over. In a swarm the message goes to its ghost thread, for that member
// alone, so the person is not notified; else to the session itself.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Owed } from '../../lib/wake';

const fileOf = (dir: string) => join(dir, 'wake.json');

/** The session this process was started from, as `<host>:<id>`; null for a shell of a person's. */
export const ownSession = (env: Record<string, string | undefined> = process.env): string | null =>
    env.PLANNOTATOR_SESSION_TAG || (env.CLAUDE_CODE_SESSION_ID ? `claude-code:${env.CLAUDE_CODE_SESSION_ID}` : null);

export function wakeTarget(dir: string): string | null {
    try {
        const { session } = JSON.parse(readFileSync(fileOf(dir), 'utf8')) as { session?: unknown };
        return typeof session === 'string' ? session : null;
    } catch {
        return null;
    }
}
const owedFile = (dir: string) => join(dir, 'wake-owed.json');
/** What the supervisor before this one had not sent. */
export function readOwed(dir: string): Owed | null {
    try {
        const o = JSON.parse(readFileSync(owedFile(dir), 'utf8')) as Partial<Owed>;
        return Array.isArray(o.findings) && Array.isArray(o.reports) && typeof o.since === 'number'
            ? (o as Owed)
            : null;
    } catch {
        return null;
    }
}
export const writeOwed = (dir: string, owed: Owed): void => writeFileSync(owedFile(dir), JSON.stringify(owed));

export function setWakeTarget(dir: string, session: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileOf(dir), `${JSON.stringify({ session })}\n`);
}

/** Runs `plannotator inbox <args>`; its stdout, or why it refused. */
export type Inbox = (args: string[]) => Promise<{ ok: true; out: string } | { ok: false; why: string }>;
export const inbox: Inbox = args =>
    new Promise(resolve =>
        execFile('plannotator', ['inbox', ...args], { timeout: 20_000, maxBuffer: 2 ** 24 }, (e, out, err) =>
            resolve(e ? { ok: false, why: err.trim().split('\n')[0] || e.message } : { ok: true, out }),
        ),
    );

interface Swarm {
    thread_id?: string;
    swarm?: { members?: { session?: string; name?: string }[] };
}

/** Sends `text` to `session`; null when it was taken, else why not. */
export async function wake(session: string, bot: string, text: string, call: Inbox = inbox): Promise<string | null> {
    const as = ['--session', session];
    const id = session.slice(session.indexOf(':') + 1);
    const status = await call(['swarm', 'status', '--json', ...as]);
    if (status.ok) {
        const { thread_id: thread, swarm } = JSON.parse(status.out) as Swarm;
        const member = swarm?.members?.find(m => m.session === id)?.name;
        if (thread && member) {
            // its own member of the swarm: nobody can write to itself
            const name = ['--as', `Run of ${bot}`, ...as];
            const joined = await call(['swarm', 'join', thread, '--for', member, ...name]);
            const said = joined.ok
                ? await call(['swarm', 'say', text, '--to', member, '--thread', thread, ...name])
                : joined;
            if (said.ok) return null;
        }
    }
    const told = await call(['agents', 'message', id, text, '--name', `The run of ${bot}`, ...as]);
    return told.ok ? null : told.why;
}
