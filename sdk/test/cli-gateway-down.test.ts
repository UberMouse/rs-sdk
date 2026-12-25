import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOOLS = [
    ['cli.ts', 'state/madeup?password='],
    ['chat.ts', 'chat/madeup?limit=20&password=']
] as const;

test.each(TOOLS)('%s tells a gateway that is down without the password', async (tool, asked) => {
    // Nothing listens on port 1 of this machine; the folder has no bots/, so no bot.env is read.
    const cli = Bun.spawn(['bun', join(import.meta.dir, '..', tool), 'madeup', '--server', 'localhost'], {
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
    expect(err).toContain(`Failed to reach gateway at http://127.0.0.1:1/${asked}[REDACTED]`);
    expect(out + err).not.toContain('madeupsecret');
});
