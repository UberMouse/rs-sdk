// The bot's gateway is asked, not the game server's own: in a run on a remote server the two are not the same one.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { botInGame, gatewayStatus, loadBotEnv } from '../../lib/env';

const root = mkdtempSync(join(tmpdir(), 'gateway-status-'));
/** A gateway that has this to say of every bot. */
const gateway = (status: object) => Bun.serve({ port: 0, fetch: () => Response.json(status) });
const ours = gateway({ inGame: true, stateAge: 120, controllers: ['sdk-1'] });
// what a server's own gateway says of a bot that is on another
const theirs = gateway({ inGame: false, stateAge: null, controllers: [] });
afterAll(() => {
    ours.stop(true);
    theirs.stop(true);
    rmSync(root, { recursive: true, force: true });
});

function envOf(name: string, lines: string[]) {
    const kept = { ...process.env };
    mkdirSync(join(root, 'bots', name), { recursive: true });
    writeFileSync(join(root, 'bots', name, 'bot.env'), [`BOT_USERNAME=${name}`, 'PASSWORD=x', ...lines].join('\n'));
    try {
        return loadBotEnv(name, root);
    } finally {
        process.env = kept;
    }
}

describe('the gateway asked for a bot', () => {
    test('is the one its client is on, whatever the game server says', async () => {
        const env = envOf('a', [`SERVER=localhost:${theirs.port}`, `GATEWAY_URL=ws://localhost:${ours.port}`]);
        expect(await gatewayStatus(env)).toEqual({ inGame: true, stateAge: 120, controllers: 1 });
        expect(await botInGame(env)).toBe(true);
    });

    test('is behind the web server where no GATEWAY_URL is given', async () => {
        const env = envOf('b', [`SERVER=localhost:${theirs.port}`]);
        expect(await gatewayStatus(env)).toEqual({ inGame: false, stateAge: null, controllers: 0 });
    });

    test('reads the address from every way a gateway is written', () => {
        expect(envOf('c', ['SERVER=rs.example']).gatewayOrigin).toBe('https://rs.example');
        expect(envOf('d', ['SERVER=wss://rs.example/gateway']).gatewayOrigin).toBe('https://rs.example');
        expect(envOf('e', ['SERVER=rs.example', 'GATEWAY_URL=wss://rs.example/gateway']).gatewayOrigin).toBe(
            'https://rs.example',
        );
        expect(envOf('f', ['SERVER=rs.example', 'GATEWAY_URL=ws://localhost:7780/']).gatewayOrigin).toBe(
            'http://localhost:7780',
        );
    });

    test('one that is down says nothing', async () => {
        const env = envOf('g', [`SERVER=localhost:${theirs.port}`, 'GATEWAY_URL=ws://localhost:1']);
        expect(await botInGame(env)).toBeNull();
        expect(gatewayStatus(env)).rejects.toThrow();
    });
});
