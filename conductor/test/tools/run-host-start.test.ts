// A start that is refused leaves the run as it was: its check goes on looking after a run whose unit is down. systemd is a stand-in that
// writes down what it was asked.
import { afterAll, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../..');
const BOT = `unitHost${process.pid}`;
const [botDir, runs] = [join(ROOT, 'bots', BOT), join(ROOT, 'conductor/runs', BOT)];
const tmp = mkdtempSync(join(tmpdir(), 'run-host-'));
afterAll(() => {
    for (const dir of [botDir, runs, tmp]) rmSync(dir, { recursive: true, force: true });
});

test('a start that is refused does not stop the check of a run that is down', async () => {
    const asked = join(tmp, 'asked');
    for (const name of ['systemctl', 'systemd-run']) {
        writeFileSync(join(tmp, name), `#!/bin/sh\necho "${name} $*" >> ${asked}\nexit 3\n`);
        chmodSync(join(tmp, name), 0o755);
    }
    // what refuses it: something answers at the port of its own gateway
    using gateway = Bun.serve({ port: 0, fetch: () => new Response('{}') });
    mkdirSync(botDir, { recursive: true });
    mkdirSync(runs, { recursive: true });
    writeFileSync(
        join(botDir, 'bot.env'),
        `BOT_USERNAME=${BOT}\nPASSWORD=x\nSERVER=${BOT}.invalid\nGATEWAY_URL=ws://localhost:${gateway.port}\n`,
    );
    const args = ['--route', 'fresh', '--'];
    writeFileSync(join(runs, 'host.json'), JSON.stringify({ args, thread: null, notify: 'true', startedAt: 1 }));

    const p = Bun.spawn([process.execPath, 'conductor/tools/run-host.ts', 'start', BOT], {
        cwd: ROOT,
        env: { ...process.env, PATH: `${tmp}:${process.env.PATH}`, XDG_RUNTIME_DIR: tmp },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const said = await new Response(p.stderr).text();
    expect(await p.exited).toBe(2);
    expect(said).toContain('something already answers');
    const calls = existsSync(asked) ? readFileSync(asked, 'utf8') : '';
    expect(calls).toContain('is-active');
    expect(calls).not.toMatch(/ stop |systemd-run/);
}, 20_000);
