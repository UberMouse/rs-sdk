import { describe, expect, test } from 'bun:test';
import type { BotEnv } from '../../lib/env';
import { managementOrigin } from '../../tools/lib/saves';
import { instanceOfServer, instancePorts, managementPortFor, parseInstance, pointBotEnvAt } from '../../lib/instance';

describe('instancePorts', () => {
    test('instance 0 is the shared stack', () => {
        expect(instancePorts(0)).toEqual({ instance: 0, gateway: 7780, web: 8888, management: 8898, node: 43594 });
    });
    test('instance n shifts every port', () => {
        expect(instancePorts(1)).toEqual({ instance: 1, gateway: 17780, web: 18888, management: 18898, node: 43595 });
        expect(instancePorts(5).web).toBe(58888);
    });
    test('refuses out-of-range instances', () => {
        expect(() => instancePorts(10)).toThrow();
        expect(() => instancePorts(-1)).toThrow();
        expect(() => instancePorts(1.5)).toThrow();
    });
    test('6 to 9 step by 1000, clear of the ports of 0 to 5', () => {
        expect(instancePorts(6)).toMatchObject({ gateway: 8780, web: 9888 });
        expect(instancePorts(9)).toMatchObject({ gateway: 11780, web: 12888 });
        const ports = Array.from({ length: 10 }, (_, n) => Object.values(instancePorts(n))).flat();
        expect(new Set(ports).size).toBe(ports.length);
    });
    test('management is web + 10 for every instance', () => {
        for (let n = 0; n <= 9; n++) expect(instancePorts(n).management).toBe(managementPortFor(instancePorts(n).web));
    });
});

describe('instanceOfServer', () => {
    test('maps a local SERVER to its instance', () => {
        expect(instanceOfServer('localhost:8888')).toBe(0);
        expect(instanceOfServer('localhost')).toBe(0);
        expect(instanceOfServer(undefined)).toBe(0);
        expect(instanceOfServer('localhost:18888')).toBe(1);
        expect(instanceOfServer('localhost:12345')).toBeNull();
        expect(instanceOfServer('rs-sdk.maxbittker.com')).toBeNull();
    });
});

describe('parseInstance', () => {
    test('accepts 0..9 and undefined', () => {
        expect(parseInstance(undefined)).toBeUndefined();
        expect(parseInstance('0')).toBe(0);
        expect(parseInstance('3')).toBe(3);
    });
    test('rejects anything else', () => {
        for (const bad of ['10', '-1', 'x', '', '1.5']) expect(() => parseInstance(bad)).toThrow();
    });
});

describe('pointBotEnvAt', () => {
    const base = 'BOT_USERNAME=w\nPASSWORD=p\nSERVER=localhost:8888\nGATEWAY_URL=ws://localhost:7780\nWORKER=true\n';
    test('replaces SERVER and GATEWAY_URL in place, keeping other lines', () => {
        expect(pointBotEnvAt(base, 1)).toBe(
            'BOT_USERNAME=w\nPASSWORD=p\nSERVER=localhost:18888\nGATEWAY_URL=ws://localhost:17780\nWORKER=true\n',
        );
    });
    test('appends missing keys before the trailing newline', () => {
        expect(pointBotEnvAt('BOT_USERNAME=w\nPASSWORD=p\n', 2)).toBe(
            'BOT_USERNAME=w\nPASSWORD=p\nSERVER=localhost:28888\nGATEWAY_URL=ws://localhost:27780\n',
        );
    });
    test('instance 0 restores the shared stack and is idempotent', () => {
        const there = pointBotEnvAt(base, 1);
        expect(pointBotEnvAt(there, 0)).toBe(base);
        expect(pointBotEnvAt(pointBotEnvAt(base, 3), 3)).toBe(pointBotEnvAt(base, 3));
    });
});

const envFor = (webOrigin: string) => ({ webOrigin }) as BotEnv;

describe('managementOrigin', () => {
    test('is the engine host on its web port + 10', () => {
        const saved = process.env.RS_MANAGEMENT_ORIGIN;
        delete process.env.RS_MANAGEMENT_ORIGIN;
        try {
            expect(managementOrigin(envFor('http://localhost:8888'))).toBe('http://localhost:8898');
            expect(managementOrigin(envFor('http://localhost:18888'))).toBe('http://localhost:18898');
            process.env.RS_MANAGEMENT_ORIGIN = 'http://elsewhere:1';
            expect(managementOrigin(envFor('http://localhost:18888'))).toBe('http://elsewhere:1');
        } finally {
            if (saved === undefined) delete process.env.RS_MANAGEMENT_ORIGIN;
            else process.env.RS_MANAGEMENT_ORIGIN = saved;
        }
    });
});

describe('port range', () => {
    test('every port of every instance is valid and none collide', () => {
        const seen = new Set<number>();
        for (let n = 0; n <= 5; n++) {
            const p = instancePorts(n);
            for (const port of [p.gateway, p.web, p.management, p.node, p.web + 1]) {
                expect(port).toBeLessThanOrEqual(65535);
                expect(seen.has(port)).toBe(false);
                seen.add(port);
            }
        }
    });
});

describe('up.sh instance engine directory', () => {
    // The engine resolves ../content and ../webclient/out against its working directory; an instance
    // runs from <logs>/engine, so both must be linked next to it or the world loads without a map.
    const up = require('node:fs').readFileSync(new URL('../../local/up.sh', import.meta.url), 'utf8') as string;
    test('links content and the webclient build beside the engine directory', () => {
        expect(up).toContain('ln -sfn "$ROOT/server/content" "$LOGS/content"');
        expect(up).toContain('ln -sfn "$ROOT/server/webclient/out" "$LOGS/webclient/out"');
    });
});
