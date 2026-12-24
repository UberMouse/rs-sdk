// Wakes the agent session that conducts a bot's run, through the Plannotator Inbox. Whose session that is stands in
// conductor/runs/<bot>/wake.json, read anew for each message: tools/supervise.ts and tools/run-host.ts write it when an agent
// starts them, tools/wake.ts when another one takes over. In a swarm the message goes to its ghost thread, for that member
// alone, so the person is not notified; else to the session itself. A supervisor started in a session can wake no other one.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errMessage } from '../../lib/util';
import type { Owed, WakeQueue } from '../../lib/wake';

const fileOf = (dir: string) => join(dir, 'wake.json');

/** The session this process was started from, as `<host>:<id>`; null for a shell of a person's. */
export const ownSession = (env: Record<string, string | undefined> = process.env): string | null =>
    env.PLANNOTATOR_SESSION_TAG || (env.CLAUDE_CODE_SESSION_ID ? `claude-code:${env.CLAUDE_CODE_SESSION_ID}` : null);

const readTarget = (dir: string, key: 'session' | 'owner'): string | null => {
    try {
        const value = (JSON.parse(readFileSync(fileOf(dir), 'utf8')) as Record<string, unknown>)[key];
        return typeof value === 'string' ? value : null;
    } catch {
        return null;
    }
};
export const wakeTarget = (dir: string): string | null => readTarget(dir, 'session');
/** The member of the session's swarm that has the run, where it is not the session itself: one agent starts the bots of several. */
export const wakeOwner = (dir: string): string | null => readTarget(dir, 'owner');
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
/** Beside it and then in its place: a crash halfway leaves the file before. */
function replaceFile(file: string, text: string): void {
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
}
export const writeOwed = (dir: string, owed: Owed): void => replaceFile(owedFile(dir), JSON.stringify(owed));

export function setWakeTarget(dir: string, session: string, owner?: string | null): void {
    mkdirSync(dir, { recursive: true });
    replaceFile(fileOf(dir), `${JSON.stringify({ session, ...(owner && { owner }) })}\n`);
}
/** Set for a supervisor that run-host.sh starts: the host has written whom this run wakes, and nothing of a shell reaches it. */
export const HOSTED = 'RS_RUN_HOST';
/** Whom the run wakes now, to be put back when its start is refused after all. */
export function keepWakeTarget(dir: string): () => void {
    let was: string | null = null;
    try {
        was = readFileSync(fileOf(dir), 'utf8');
    } catch {
        // nobody
    }
    return () => (was === null ? rmSync(fileOf(dir), { force: true }) : replaceFile(fileOf(dir), was));
}
/** A run wakes the session that starts it. One that no session starts wakes nobody, rather than whoever had the run before. */
export function claimWakeTarget(dir: string, env: Record<string, string | undefined> = process.env): void {
    const session = ownSession(env);
    if (session) setWakeTarget(dir, session);
    else if (!env[HOSTED]) rmSync(fileOf(dir), { force: true });
}

/**
 * Why `session` can't be woken by the supervisor whose environment is `env`; null when it can. Plannotator takes a message only in the
 * name of the session it is sent from, so one started in a session wakes that session alone.
 */
export function cannotWake(session: string, env: Record<string, string | undefined> | null): string | null {
    if (env === null) return 'which session its supervisor was started in cannot be read';
    const own = ownSession(env);
    return own === null || own === session ? null : `its supervisor was started in ${own}, and can wake that one alone`;
}

/** A send that has not come back by then is one that was not taken: a command that never ends holds up no later message. */
const SEND_LIMIT_MS = 100_000;

/** Sends what the queue owes, one message at a time. None of it throws, and nothing of the run waits for it. */
export class Waker {
    private sending: Promise<void> | null = null;
    /** What went wrong with the last message, said once. */
    private unheard = '';

    constructor(
        private readonly queue: WakeQueue,
        /** Null when it was taken, else why not. */
        private readonly send: (text: string) => Promise<string | null>,
        /** After each message: what is owed has changed. */
        private readonly keep: () => void,
        private readonly note: (line: string) => void,
        private readonly limitMs = SEND_LIMIT_MS,
    ) {}

    /** Sends what is due, unless a message is on its way. `last`: none comes later. */
    due(now = Date.now(), last = false): Promise<void> {
        if (this.sending) return this.sending;
        const text = this.queue.due(now, last);
        if (text === null) return Promise.resolve();
        let timer: Timer | undefined;
        const late = new Promise<string>(resolve => (timer = setTimeout(resolve, this.limitMs, 'no answer')));
        this.sending = Promise.race([this.send(text), late])
            .catch(errMessage)
            .then(why => {
                this.queue.sent(!why, Date.now());
                this.keep();
                if (why && why !== this.unheard) this.note(`nobody could be woken, it is tried again: ${why}`);
                this.unheard = why ?? '';
            })
            .finally(() => {
                clearTimeout(timer);
                this.sending = null;
            });
        return this.sending;
    }

    /** The run is over: the message on its way, then the rest, for `limitMs` at most. What is not taken is owed to the next start. */
    async finish(limitMs: number): Promise<void> {
        const rest = async () => {
            await this.sending;
            await this.due(Date.now(), true);
        };
        let timer: Timer | undefined;
        await Promise.race([rest(), new Promise<void>(resolve => (timer = setTimeout(resolve, limitMs)))]);
        clearTimeout(timer);
    }
}

type Answer = { ok: true; out: string } | { ok: false; why: string };
/** Runs a command; its stdout, or why it refused. One that takes longer is killed outright, as it may ignore a plain stop. */
export const runFor = (ms: number, file: string, args: string[]): Promise<Answer> =>
    new Promise(resolve =>
        execFile(file, args, { timeout: ms, killSignal: 'SIGKILL', maxBuffer: 2 ** 24 }, (e, out, err) =>
            resolve(e ? { ok: false, why: err.trim().split('\n')[0] || e.message } : { ok: true, out }),
        ),
    );
/** Runs `plannotator inbox <args>`. */
export type Inbox = (args: string[]) => Promise<Answer>;
export const inbox: Inbox = args => runFor(20_000, 'plannotator', ['inbox', ...args]);

interface Swarm {
    thread_id?: string;
    swarm?: { members?: { session?: string; name?: string }[] };
}

/** Whom a run's message goes to beside the session. */
export interface Owner {
    /** A member of the session's swarm. */
    name: string | null;
    /**
     * The message is no trouble: it goes to the owner alone. Trouble goes to the session too, as a sub-agent hears nothing of the swarm
     * while it is at work (messages to one lay in the thread for an hour, 2026-12-24).
     */
    quiet?: boolean;
}
/** Sends `text` to `session`, or to its swarm's `owner`; null when it was taken, else why not. An owner who has left is no reason to tell nobody. */
export async function wake(
    session: string,
    bot: string,
    text: string,
    call: Inbox = inbox,
    owner: Owner = { name: null },
): Promise<string | null> {
    const as = ['--session', session];
    const id = session.slice(session.indexOf(':') + 1);
    const toSession = (words: string) => call(['agents', 'message', id, words, '--name', `The run of ${bot}`, ...as]);
    const status = await call(['swarm', 'status', '--json', ...as]);
    if (status.ok) {
        const { thread_id: thread, swarm } = JSON.parse(status.out) as Swarm;
        const members = swarm?.members ?? [];
        const own = members.find(m => m.session === id)?.name;
        const other = members.find(m => owner.name !== null && m.name === owner.name && m.name !== own)?.name;
        const member = other ?? own;
        if (thread && member) {
            // its own member of the swarm: nobody can write to itself
            const name = ['--as', `Run of ${bot}`, ...as];
            const say = (to: string, words: string) =>
                call(['swarm', 'say', words, '--to', to, '--thread', thread, ...name]);
            const joined = await call(['swarm', 'join', thread, '--for', member, ...name]);
            const said = joined.ok ? await say(member, text) : joined;
            if (said.ok && (!other || !own || owner.quiet)) return null;
            // the owner has it: whatever becomes of the session's own copy, it is not sent again
            if (said.ok) {
                const copy = `(${other} has this bot and was told) ${text}`;
                if (!(await say(own!, copy)).ok) await toSession(copy);
                return null;
            }
        }
    }
    const told = await toSession(text);
    return told.ok ? null : told.why;
}
