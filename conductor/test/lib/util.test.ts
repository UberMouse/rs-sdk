import { describe, expect, spyOn, test } from 'bun:test';
import { chebyshev as viaConnectors } from '../../lib/connectors';
import { botClientUrl } from '../../lib/env';
import { chebyshev, errMessage, errStack, fail } from '../../lib/util';

describe('chebyshev', () => {
    test('is the larger of the two axis gaps, either way round', () => {
        expect(chebyshev({ x: 0, z: 0 }, { x: 3, z: -7 })).toBe(7);
        expect(chebyshev({ x: 3, z: -7 }, { x: 0, z: 0 })).toBe(7);
        expect(chebyshev({ x: 5, z: 5 }, { x: 5, z: 5 })).toBe(0);
    });

    test('connectors re-exports it', () => {
        expect(viaConnectors).toBe(chebyshev);
    });
});

test('no text of an error holds the password of the address it names', () => {
    const url = botClientUrl({
        username: 'madeup',
        password: 'made/up&secret',
        server: undefined,
        webOrigin: 'http://localhost:1',
        gatewayOrigin: 'http://localhost:1',
        raw: {},
    });
    // As Chrome says it when the page does not load (tools/client.ts).
    const e = new Error(`net::ERR_CONNECTION_REFUSED at ${url}&fps=10`);
    const exit = spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exited');
    });
    const printed = spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => fail(e.message)).toThrow('exited');
    const told = [errMessage(e), errMessage(e.message), errStack(e), printed.mock.calls[0]?.[0]];
    exit.mockRestore();
    printed.mockRestore();
    for (const text of told) {
        expect(text).toContain(
            'net::ERR_CONNECTION_REFUSED at http://localhost:1/bot?bot=madeup&password=[REDACTED]&fps=10',
        );
        expect(text).not.toContain('secret');
    }
});
