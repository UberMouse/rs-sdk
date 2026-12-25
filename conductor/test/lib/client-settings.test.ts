// The lite client's settings, those that change a run's ticks (lib/client-settings.ts): the tools' defaults, the warning of a
// run without them, and the refusal of a route.
import { describe, expect, test } from 'bun:test';
import {
    clientEnv,
    clientWarning,
    pairsPrayers,
    playedAs,
    routeClientRefusal,
    routeGatewayRefusal,
} from '../../lib/client-settings';
import { defineRoute } from '../../lib/route';
import { startRefusal } from '../../lib/route-result';

const ON = { LITE_PUBLISH: 'tick-end', LITE_PAIR_PRAYERS: '1', LITE_LOGIN_JITTER_MS: '0', LITE_RELOGIN: '1' };
const LOGIN = "[lite-runner] 'w1' logged into localhost:8888, state published at";

describe('the settings a client is started with', () => {
    test('the defaults where nothing sets them, an empty line among those; the rest of the environment is kept', () => {
        expect(clientEnv({ HOME: '/h' }, {})).toEqual({ HOME: '/h', ...ON });
        expect(clientEnv({ LITE_PUBLISH: '' }, { LITE_PAIR_PRAYERS: '' })).toEqual(ON);
    });

    test('bot.env wins, then the environment', () => {
        const off = {
            LITE_PUBLISH: 'player-info',
            LITE_PAIR_PRAYERS: '0',
            LITE_LOGIN_JITTER_MS: '5000',
            LITE_RELOGIN: '0',
        };
        expect(clientEnv({}, off)).toEqual(off);
        expect(clientEnv(off, {})).toEqual(off);
        expect(clientEnv(off, ON)).toEqual(ON);
    });

    test('a bot that waits for its turn to log in never does so by itself', () => {
        expect(clientEnv({}, {}, true).LITE_RELOGIN).toBe('0');
        expect(clientEnv({ LITE_RELOGIN: '1' }, {}, true).LITE_RELOGIN).toBe('0');
    });
});

describe('what a run says of its client', () => {
    test('the pairing is read from the line the client prints at its login', () => {
        expect(pairsPrayers(`x\n${LOGIN} tick-end, prayer flicks paired\ny`)).toBe(true);
        expect(pairsPrayers(`${LOGIN} player-info\n[lite-runner] Gateway connected`)).toBe(false);
        expect(pairsPrayers('[lite-runner] Connecting')).toBeUndefined();
    });

    test('one line names what is off, or what cannot be seen; none with both on', () => {
        expect(clientWarning({ tickEnd: true, prayersPaired: true })).toBeUndefined();
        const both = clientWarning({ tickEnd: false, prayersPaired: false })!;
        expect(both).toContain('without LITE_PUBLISH=tick-end and LITE_PAIR_PRAYERS=1');
        expect(both).not.toContain('\n');
        const unseen = clientWarning({ tickEnd: true })!;
        expect(unseen).toContain('cannot be seen');
        expect(unseen).not.toContain('runs without');
        expect(clientWarning({ tickEnd: false })).toContain('cannot be seen');
    });

    test('runs of two kinds are told apart', () => {
        expect(
            [{}, { tickEnd: false }, { tickEnd: true }, { tickEnd: true, prayersPaired: false }].map(playedAs),
        ).toEqual(['old', 'old', 'tick-end', 'unpaired']);
    });
});

describe('a route with such a client', () => {
    test('is refused, naming the missing lines, their file and the option', () => {
        const both = routeClientRefusal({ tickEnd: false, prayersPaired: false }, 'w1')!;
        for (const s of ['"LITE_PUBLISH=tick-end"', '"LITE_PAIR_PRAYERS=1"', 'bots/w1/bot.env', '--any-client'])
            expect(both).toContain(s);
        const one = routeClientRefusal({ tickEnd: true, prayersPaired: false }, 'w1')!;
        expect(one).toContain('LITE_PAIR_PRAYERS=1');
        expect(one).not.toContain('LITE_PUBLISH');
    });

    test('is not refused with both on, nor for a pairing that cannot be seen', () => {
        expect(routeClientRefusal({ tickEnd: true, prayersPaired: true }, 'w1')).toBeUndefined();
        expect(routeClientRefusal({ tickEnd: true }, 'w1')).toBeUndefined();
    });

    test('its RESULT is a failed route that ran no leg, with the settings in it', () => {
        const route = defineRoute({ name: 'r', legs: [{ name: 'a', plan: 'p', until: () => true }] } as never);
        expect(
            startRefusal('client-settings', route, 'w1', 'why', { tickEnd: false, prayersPaired: false }),
        ).toMatchObject({
            task: 'route:r',
            status: 'failed',
            tickEnd: false,
            prayersPaired: false,
            stop: { kind: 'client-settings', leg: null, reason: 'why' },
            legs: [],
        });
    });
});

describe("a route's gateway", () => {
    const FAR = 'wss://game.example/gateway';
    test('is refused when the server and it are both elsewhere, naming the line, its file and the option', () => {
        const why = routeGatewayRefusal('game.example', FAR, 'w1')!;
        for (const s of ['game.example', FAR, 'GATEWAY_URL=', 'bots/w1/bot.env', '--any-gateway'])
            expect(why).toContain(s);
        // a name that only begins like this machine's
        expect(routeGatewayRefusal('localhost.example', 'wss://localhost.example/gateway', 'w1')).toBeDefined();
    });

    test('is not with either on this machine', () => {
        for (const gateway of ['ws://localhost:7780', 'ws://127.0.0.1:7780', 'ws://[::1]:7780'])
            expect(routeGatewayRefusal('game.example', gateway, 'w1')).toBeUndefined();
        for (const server of [undefined, 'localhost', 'localhost:8888', '127.0.0.1:8888'])
            expect(routeGatewayRefusal(server, FAR, 'w1')).toBeUndefined();
    });
});
