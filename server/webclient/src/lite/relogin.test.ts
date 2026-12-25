// The runner whose line to the game breaks: a session and a gateway that only this file speaks for.
import { afterEach, expect, spyOn, test } from 'bun:test';
import type { ServerWebSocket } from 'bun';

import './dom-shim.js';

import { type LineFile, PROBE_AFTER_MS, Silence } from './line.js';
import { LoginError } from './net/GameConnection.js';
import { isKept, LiteGatewayRunner, type RunnerOptions } from './runner.js';
import type { LiteSession, SessionEnd } from './session.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
    for (const f of cleanup.splice(0).reverse()) f();
});

async function until(done: () => boolean, ms = 5_000): Promise<void> {
    const end = performance.now() + ms;
    while (!done() && performance.now() < end) await Bun.sleep(5);
    expect(done()).toBe(true);
}

/** A session that only `tick` and `close` move. */
function session(name: string, again: LiteSession['again']) {
    let onTick: (() => void) | null = null;
    let end!: (e: SessionEnd) => void;
    const ran: string[] = [];
    const client = {
        conn: { stream: { received: 0 } },
        rebootSoon: false,
        logoutPresses: 0,
        setOnGameTickCallback: (f: (() => void) | null) => void (onTick = f),
        collectBotState: (tick: number) => ({ tick, from: name }),
        executeBotAction: (a: { type: string }) => {
            ran.push(a.type);
            if (a.type === 'logout') client.logoutPresses++;
            return { success: true, message: 'ok' };
        },
        getCredentials: () => ({ username: 'b', password: 'x' }),
        getMaxMessageLength: () => 80,
    };
    const s = { client, stopped: new Promise<SessionEnd>(r => (end = r)), stop: () => end({ reason: 'stopped' }), again } as unknown as LiteSession;
    return { s, ran, client, close: (reason: SessionEnd['reason']) => end({ reason }), tick: () => (client.conn.stream.received++, onTick?.()) };
}

async function drive(first: ReturnType<typeof session>, opts: RunnerOptions = { relogin: true }) {
    const got: { type: string; state?: { from: string; tick: number }; result?: { message: string } }[] = [];
    let peer: ServerWebSocket<unknown> | undefined;
    const server = Bun.serve({
        port: 0,
        fetch: (req, s) => (s.upgrade(req) ? undefined : new Response('x')),
        websocket: { open: ws => void (peer = ws), message: (_, m) => void got.push(JSON.parse(String(m))) },
    });
    const runner = new LiteGatewayRunner(first.s, `ws://localhost:${server.port}`, false, opts);
    cleanup.push(() => (runner.stop(), void server.stop(true)));
    runner.connect();
    await until(() => got.length > 0);
    const act = (type = 'eat') => void peer!.send(JSON.stringify({ type: 'action', actionId: 'a', action: { type } }));
    return { runner, got, act, states: () => got.filter(m => m.type === 'state').map(m => m.state!), answers: () => got.filter(m => m.type === 'actionResult') };
}

test('a line that closes: the same gateway connection goes on with a new login, and nothing is sent between the two', async () => {
    const second = session('second', async () => Promise.reject(new Error('no third')));
    let letIn!: () => void;
    const first = session('first', async () => {
        await new Promise<void>(r => (letIn = r));
        return second.s;
    });
    const said: LineFile[] = [];
    const g = await drive(first, { relogin: true, onLine: l => void said.push(l) });
    first.tick();
    await until(() => g.states().length === 1);
    first.close('disconnected');
    await until(() => !!letIn);
    g.act();
    await until(() => g.answers().length === 1);
    expect(g.answers()[0]!.result!.message).toBe('Bot not connected');
    expect(first.ran).toEqual([]);
    expect(said.at(-1)!.away).toBe(true);
    letIn();
    await until(() => said.at(-1)!.away === false);
    // decided on the first login's last state: a prayer toggled then does the opposite of what was meant
    g.act();
    await until(() => g.answers().length === 2);
    expect(g.answers()[1]!.result!.message).toBe('Bot not connected');
    expect(second.ran).toEqual([]);
    second.tick();
    await until(() => g.states().length === 2);
    expect(g.states()[1]).toMatchObject({ from: 'second', tick: 1 });
    g.act();
    await until(() => second.ran.length === 1);
    expect(g.got.filter(m => m.type === 'connected')).toHaveLength(1);
});

/** Whether a client in that state tries a login of its own once its line closes. */
async function triesAgain(before: (s: ReturnType<typeof session>, g: Awaited<ReturnType<typeof drive>>) => unknown, over: { reason?: SessionEnd['reason']; relogin?: boolean } = {}) {
    let tried = false;
    const s = session('one', async () => ((tried = true), Promise.reject(new LoginError(16, 'too many'))));
    const g = await drive(s, { relogin: over.relogin ?? true });
    s.tick();
    await before(s, g);
    s.close(over.reason ?? 'disconnected');
    await g.runner.ended;
    return tried;
}

test('nobody is logged in again who is meant to be out', async () => {
    const nothing = () => {};
    expect(await triesAgain(nothing)).toBe(true);
    // the server's LOGOUT: the button, or another login that took the player over (World.ts "Taking over existing session")
    expect(await triesAgain(nothing, { reason: 'logged-out' })).toBe(false);
    expect(await triesAgain(nothing, { relogin: false })).toBe(false);
    // the line breaks while the logout is under way
    const pressed = async (s: ReturnType<typeof session>, g: Awaited<ReturnType<typeof drive>>) => {
        g.act('logout');
        await until(() => s.ran.length === 1);
    };
    expect(await triesAgain(pressed)).toBe(false);
    // it was refused, and the player plays on
    expect(await triesAgain(async (s, g) => (await pressed(s, g), Array.from({ length: 30 }, () => s.tick())))).toBe(true);
    expect(await triesAgain(s => void (s.client.rebootSoon = true))).toBe(false);
    expect(await triesAgain((_, g) => g.runner.stop())).toBe(false);
});

/** A runner whose line falls silent once its first state is out, for as long as the returned `silent` says. */
async function silenced(again: LiteSession['again'], opts?: RunnerOptions) {
    let ms = 0;
    const look = spyOn(Silence.prototype, 'look').mockImplementation(() => ms);
    cleanup.push(() => look.mockRestore());
    const s = session('one', again);
    const g = await drive(s, opts);
    s.tick();
    await until(() => g.states().length === 1);
    ms = PROBE_AFTER_MS;
    return { s, g, silent: (to: number) => void (ms = to) };
}

test.each([
    ['a logout pressed into a silent line', (g: Awaited<ReturnType<typeof drive>>) => g.act('logout')],
    ['a stop of the client', (g: Awaited<ReturnType<typeof drive>>) => g.runner.stop()],
])('%s ends the try at a login', async (_, end) => {
    let waits = false;
    let gaveUp = false;
    const { g } = await silenced(async ({ beforeLogin }) => {
        waits = true;
        gaveUp = !(await beforeLogin!());
        throw new Error('given up');
    });
    await until(() => waits);
    await Bun.sleep(50);
    expect(gaveUp).toBe(false);
    end(g);
    await until(() => gaveUp, 1_000);
});

test('a login that is refused ends it, and the line file and the other bots get the code', async () => {
    const said: LineFile[] = [];
    const s = session('one', async () => Promise.reject(new LoginError(16, 'too many')));
    const refused: number[] = [];
    const turn = { mayKnock: () => true, mayLogIn: () => true, refused: (code: number) => void refused.push(code) };
    const g = await drive(s, { relogin: true, turn, onLine: l => void said.push(l) });
    s.close('disconnected');
    expect((await g.runner.ended).error).toBeInstanceOf(LoginError);
    expect(said.at(-1)).toMatchObject({ away: false, refused: 16 });
    expect(refused).toEqual([16]);
});

// the gateway counts a bot's silence from its last state, and the supervisor replaces the client by that
test('a click on a silent line does not send the old state again; the first new one goes out', async () => {
    const { s, g, silent } = await silenced(async () => Promise.reject(new Error('no')), { relogin: false });
    await Bun.sleep(50);
    g.act();
    await until(() => g.answers().length === 1);
    expect(g.states()).toHaveLength(1);
    silent(0);
    s.tick();
    await until(() => g.states().length === 2);
});

test('a refusal that cannot be put on file at once is put there as soon as it can', async () => {
    let locked = 2;
    const refused: number[] = [];
    const turn = {
        mayKnock: () => true,
        mayLogIn: () => true,
        refused: (code: number) => {
            if (locked-- > 0) throw new Error('the lock is held');
            refused.push(code);
        },
    };
    const s = session('one', async () => Promise.reject(new LoginError(16, 'too many')));
    const g = await drive(s, { relogin: true, turn });
    s.close('disconnected');
    await g.runner.ended;
    expect(refused).toEqual([16]);
});

test('a client that nobody drives and no supervisor watches over does not log in again', async () => {
    let controllers = ['somebody'];
    const gateway = Bun.serve({ port: 0, fetch: () => Response.json({ controllers }) });
    cleanup.push(() => void gateway.stop(true));
    const url = `ws://localhost:${gateway.port}`;
    expect(await isKept('/nothing/there', url, 'b')).toBe(true);
    controllers = [];
    expect(await isKept('/nothing/there', url, 'b')).toBe(false);
    expect(await isKept(undefined, 'ws://localhost:1', 'b')).toBe(false);
    let tried = false;
    const s = session('one', async () => ((tried = true), Promise.reject(new Error('no'))));
    const g = await drive(s, { relogin: true, kept: () => isKept(undefined, url, 'b') });
    s.close('disconnected');
    await g.runner.ended;
    expect(tried).toBe(false);
});
