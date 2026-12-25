// tools/run-host.ts and tools/supervise.ts as processes, for a bot that is never in the game. systemd is a stand-in that writes down
// what it was asked.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../..');
const BOT = `unitHost${process.pid}`;
const [botDir, runs] = [join(ROOT, 'bots', BOT), join(ROOT, 'conductor/runs', BOT)];
const tmp = mkdtempSync(join(tmpdir(), 'run-host-'));
const asked = join(tmp, 'asked');
const { PLANNOTATOR_SESSION_TAG: _tag, CLAUDE_CODE_SESSION_ID: _id, ...shell } = process.env;
// a home of its own: the login file is under it
const env = { ...shell, HOME: tmp, PATH: `${tmp}:${process.env.PATH}`, XDG_RUNTIME_DIR: tmp };
const removeAll = (...dirs: string[]) => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true }));
const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const botEnv = (port: number, server = `${BOT}.invalid`) => {
    const text = `BOT_USERNAME=${BOT}\nPASSWORD=x\nSERVER=${server}\nGATEWAY_URL=ws://localhost:${port}\n`;
    writeFileSync(join(botDir, 'bot.env'), text);
};
async function until(what: () => boolean): Promise<void> {
    for (const end = Date.now() + 15_000; !what();) {
        if (Date.now() > end) throw new Error('never came');
        await Bun.sleep(5);
    }
}
beforeEach(() => {
    removeAll(botDir, runs, asked);
    for (const dir of [botDir, runs]) mkdirSync(dir, { recursive: true });
    for (const name of ['systemctl', 'systemd-run']) {
        writeFileSync(join(tmp, name), `#!/bin/sh\necho "${name} $*" >> ${asked}\nexit 3\n`);
        chmodSync(join(tmp, name), 0o755);
    }
    botEnv(1);
});
afterAll(() => removeAll(botDir, runs, tmp));

/** Its gateway, which has not seen the bot. */
function emptyGateway() {
    const gateway = Bun.serve({ port: 0, fetch: () => Response.json({ inGame: false }) });
    botEnv(gateway.port!);
    return gateway;
}

async function start(host: object): Promise<{ code: number; said: string }> {
    const args = ['--route', 'fresh', '--'];
    writeFileSync(join(runs, 'host.json'), JSON.stringify({ args, thread: null, notify: null, startedAt: 1, ...host }));
    const p = Bun.spawn([process.execPath, 'conductor/tools/run-host.ts', 'start', BOT], {
        cwd: ROOT,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
    });
    const said = await new Response(p.stderr).text();
    return { code: await p.exited, said };
}
const checkLeftAlone = () => {
    expect(read(asked)).toContain('is-active');
    expect(read(asked)).not.toMatch(/ stop |systemd-run/);
};

test('a start that is refused does not stop the check of a run that is down', async () => {
    // something answers at the port of its own gateway
    using _ = emptyGateway();
    const { code, said } = await start({ notify: 'true' });
    expect(said).toContain('something already answers');
    expect(code).toBe(2);
    checkLeftAlone();
}, 20_000);

test('a start in a plain terminal is refused where only an owner would be told, and whom the run wakes stays', async () => {
    const wakes = '{"session":"claude-code:a","owner":"ShopWatch"}';
    writeFileSync(join(runs, 'wake.json'), wakes);
    const { code, said } = await start({ owner: 'ShopWatch' });
    expect(said).toContain('no agent session started it');
    expect(code).toBe(2);
    checkLeftAlone();
    expect(read(join(runs, 'wake.json'))).toBe(wakes);
}, 20_000);

test('a start on a public server is refused where its start check fails, before anybody is told of a start', async () => {
    const { code, said } = await start({ notify: `touch ${join(tmp, 'told')}` });
    expect(said).toContain('the start check fails: the route fresh does not load: no route file fresh');
    expect(code).toBe(2);
    expect(existsSync(join(tmp, 'told'))).toBe(false);
    checkLeftAlone();
}, 20_000);

test('with a command to tell, it goes on in a plain terminal; where that takes no message, whom the run wakes stays', async () => {
    // a server of our own: no start check
    botEnv(1, 'localhost');
    for (const wakes of ['{"session":"claude-code:a","owner":"ShopWatch"}', null]) {
        if (wakes) writeFileSync(join(runs, 'wake.json'), wakes);
        else rmSync(join(runs, 'wake.json'));
        const { said } = await start({ owner: 'ShopWatch', notify: 'false' });
        expect(said).toContain('its messages do not arrive');
        expect(read(join(runs, 'wake.json'))).toBe(wakes ?? '');
        checkLeftAlone();
    }
}, 20_000);

test('the list names a login nobody saw the end of', async () => {
    const server = `${BOT}.invalid`;
    const logins = join(tmp, '.local/state/rs-sdk/logins');
    mkdirSync(logins, { recursive: true });
    const trying = { bot: 'UberBot7', at: 0, gateway: 'http://localhost:7807' };
    writeFileSync(join(logins, `${server.toLowerCase()}.json`), JSON.stringify({ logins: [0], trying }));
    const args = ['conductor/tools/bots.ts', 'list', '--server', server];
    const p = Bun.spawn([process.execPath, ...args], { cwd: ROOT, env, stdout: 'pipe', stderr: 'inherit' });
    expect(await new Response(p.stdout).text()).toContain('UberBot7 began to log in at 1970-01-01T00:00:00.000Z');
}, 20_000);

test('a supervisor told to stop as soon as it can be found ends in order', async () => {
    using _ = emptyGateway();
    writeFileSync(join(tmp, 's.ts'), '');
    const p = Bun.spawn([process.execPath, 'conductor/tools/supervise.ts', BOT, '--script', join(tmp, 's.ts')], {
        cwd: ROOT,
        env,
        stdout: 'ignore',
        stderr: 'ignore',
    });
    await until(() => existsSync(join(runs, 'supervise.pid')));
    p.kill('SIGTERM');
    await p.exited;
    expect(p.signalCode).toBeNull();
    expect(read(join(runs, 'supervise.log'))).toEndWith(' stopped\n');
}, 20_000);

test('a route has its logout loaded before it starts: the code on disk may be another by the time it is needed', async () => {
    using _ = emptyGateway();
    const loaded = join(tmp, 'loaded');
    writeFileSync(
        join(tmp, 'seen.ts'),
        `import { appendFileSync, readFileSync } from 'node:fs';
        Bun.plugin({ name: 'seen', setup: b => void b.onLoad({ filter: /tools\\/lib\\/logout\\.ts$/ }, ({ path }) => {
            appendFileSync(${JSON.stringify(loaded)}, readFileSync(${JSON.stringify(join(runs, 'supervise.log'))}, { encoding: 'utf8', flag: 'a+' }) + 'loaded');
            return { contents: readFileSync(path, 'utf8'), loader: 'ts' };
        }) });`,
    );
    const p = Bun.spawn(
        [process.execPath, '--preload', join(tmp, 'seen.ts'), 'conductor/tools/supervise.ts', BOT, '--route', 'fresh'],
        { cwd: ROOT, env, stdout: 'ignore', stderr: 'ignore' },
    );
    await until(() => existsSync(join(runs, 'supervise.pid')));
    p.kill('SIGTERM');
    await p.exited;
    // nothing was in the log yet
    expect(read(loaded)).toBe('loaded');
}, 30_000);

test('all processes of an UberBot are the first to go when memory is short, those of another bot are as they were', async () => {
    const root = join(tmp, 'host');
    mkdirSync(join(root, 'conductor/tools'), { recursive: true });
    mkdirSync(join(root, 'server/gateway'), { recursive: true });
    copyFileSync(join(ROOT, 'conductor/tools/run-host.sh'), join(root, 'conductor/tools/run-host.sh'));
    const bun = join(tmp, 'bun-stub');
    writeFileSync(bun, '#!/bin/sh\necho "$1 $(cat /proc/$$/oom_score_adj)" >> "$OUT"\nsleep 9\n');
    chmodSync(bun, 0o755);
    const own = readFileSync('/proc/self/oom_score_adj', 'utf8').trim();
    for (const [bot, score] of [
        ['UberBot7', '300'],
        ['hrb', own],
    ] as const) {
        const out = join(tmp, `score-${bot}`);
        mkdirSync(join(root, 'conductor/runs', bot), { recursive: true });
        const p = spawn('sh', [join(root, 'conductor/tools/run-host.sh'), bot, bun, '1', '', bot], {
            env: { ...env, OUT: out },
            stdio: 'ignore',
            detached: true,
        });
        try {
            await until(() => read(out).split('\n').length > 2);
        } finally {
            process.kill(-p.pid!, 'SIGKILL');
        }
        expect(read(out).trim().split('\n').toSorted()).toEqual([
            `conductor/tools/supervise.ts ${score}`,
            `gateway.ts ${score}`,
        ]);
    }
}, 20_000);
