import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a gateway that is down is told without the password', async () => {
    // Nothing listens on port 1 of this machine; the folder has no bots/, so no bot.env is read.
    const cli = Bun.spawn(['bun', join(import.meta.dir, '../cli.ts'), 'madeup', '--server', 'localhost'], {
        cwd: tmpdir(),
        env: { PATH: process.env.PATH, PASSWORD: 'madeupsecret', GATEWAY_URL: 'ws://127.0.0.1:1' },
        stdout: 'pipe',
        stderr: 'pipe'
    });
    const [out, err, code] = await Promise.all([
        new Response(cli.stdout).text(),
        new Response(cli.stderr).text(),
        cli.exited
    ]);

    expect(code).toBe(1);
    expect(err).toContain('Failed to reach gateway at http://127.0.0.1:1/state/madeup?password=[REDACTED]');
    expect(out + err).not.toContain('madeupsecret');
});
