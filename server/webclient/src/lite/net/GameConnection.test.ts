// What the server's side of a login says, from a server that only this file speaks for.
import { expect, test } from 'bun:test';

import { GameConnection, LoginError } from './GameConnection.js';

/** How a login ends on a server that answers each message with the next of `answers`, and then closes the line. */
async function login(...answers: number[][]): Promise<Error> {
    const server = Bun.serve({
        port: 0,
        fetch: (req, s) => (s.upgrade(req) ? undefined : new Response('x')),
        websocket: {
            message: ws => {
                const next = answers.shift();
                if (next?.length) ws.send(new Uint8Array(next));
                if (answers.length === 0) ws.close();
            },
        },
    });
    try {
        return await GameConnection.connect({
            host: `localhost:${server.port}`,
            secured: false,
            username: 'bot',
            password: 'x',
            checksums: new Array(9).fill(0),
        } as Parameters<typeof GameConnection.connect>[0]).then(() => new Error('it is in'), (e: Error) => e);
    } finally {
        void server.stop(true);
    }
}

// a refusal puts every bot here on hold until somebody has looked
test('a line that closes before the server has answered is no refusal; an answer is', async () => {
    const ignored = new Array(8).fill(0);
    const nonce = new Array(8).fill(1);
    expect(await login(ignored)).not.toBeInstanceOf(LoginError);
    expect(await login([...ignored, 0, ...nonce], [])).not.toBeInstanceOf(LoginError);
    expect(await login([...ignored, 16])).toMatchObject({ code: 16 });
    expect(await login([...ignored, 0, ...nonce], [5])).toMatchObject({ code: 5 });
});
