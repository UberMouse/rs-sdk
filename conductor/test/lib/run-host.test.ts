import { describe, expect, test } from 'bun:test';
import { botOf, lastTrouble, nobodyTold, noRoom, otherOn, runArgs, shortOfMemory } from '../../lib/run-host';

const of = (cmd: string) => botOf(cmd.split(' '));
const p = (bot: string, root: string, server = 'far.example') => ({ bot, root, server, pid: 1 });

test('runArgs keeps what is for the supervisor and for the route, and never --looked', () => {
    expect(runArgs('r', [])).toEqual({ args: ['--route', 'r', '--'], looked: false });
    expect(runArgs('r', ['--hang', '30'])).toEqual({ args: ['--route', 'r', '--hang', '30', '--'], looked: false });
    for (const given of [
        ['--every', '70'],
        ['--', '--every', '70'],
    ])
        expect(runArgs('/a/s.ts', given, '--script').args).toEqual(['--script', '/a/s.ts', '--', '--every', '70']);
    for (const given of [
        ['--looked', '--', '--until', 'ticks:9'],
        ['--', '--until', 'ticks:9', '--looked'],
    ])
        expect(runArgs('r', given)).toEqual({ args: ['--route', 'r', '--', '--until', 'ticks:9'], looked: true });
});

test('botOf reads the bot of a client or a supervisor, and of nothing else', () => {
    expect(of('/nix/bin/bun src/lite/runner.ts hrb')).toBe('hrb');
    expect(of('bun --preload /a/clock/preload.ts src/lite/runner.ts hrb ')).toBe('hrb');
    expect(of('bun conductor/tools/supervise.ts hrb --route r')).toBe('hrb');
    expect(of('bun /a/conductor/tools/client.ts --headless hrb')).toBe('hrb');
    expect(of('bun conductor/tools/run-host.ts start hrb')).toBeNull();
    expect(of('bash -c bun src/lite/runner.ts hrb')).toBeNull();
});

describe('otherOn', () => {
    const self = { bot: 'mine', root: '/a' };
    test('another bot on the same server, or this one from another checkout', () => {
        expect(otherOn('far.example', self, [p('mine', '/a'), p('hrb', '/a')])?.bot).toBe('hrb');
        expect(otherOn('Far.example', self, [p('mine', '/b')])?.root).toBe('/b');
    });
    test('the UberBots may be several, beside each other and beside one that is to be alone', () => {
        const uber = { bot: 'UberBot1', root: '/a' };
        expect(otherOn('far.example', uber, [p('UberBot2', '/a'), p('hrb', '/b')])).toBeUndefined();
        expect(otherOn('far.example', self, [p('UberBot2', '/a')])).toBeUndefined();
        expect(otherOn('far.example', uber, [p('uberbot1', '/b')])?.root).toBe('/b');
    });
    test('not itself, nor a bot on another server', () => {
        expect(otherOn('far.example', self, [p('Mine', '/a'), p('hrb', '/b', 'localhost:8888')])).toBeUndefined();
    });
});

const mb = (n: number) => `MemTotal: 9 kB\nMemAvailable:    ${n * 1024} kB\n`;
test('a start leaves memory for the live run', () => {
    expect(shortOfMemory(mb(3_800), 'route')).toBeNull();
    expect(shortOfMemory(mb(3_799), 'route')).toContain('3799 MB');
    expect(shortOfMemory(mb(3_350), 'script')).toBeNull();
    expect(shortOfMemory('', 'script')).toContain('0 MB');
});
test('the memory rule is for the UberBots alone: any other bot starts, and comes back, whatever is left', () => {
    expect(noRoom('hrb', ['--route', 'r'], mb(10))).toBeNull();
    expect(noRoom('UberBot1', ['--route', 'r'], mb(3_799))).toContain('a route takes some 800');
    expect(noRoom('UberBot1', ['--script', 's'], mb(3_799))).toBeNull();
    expect(noRoom('uberbot1', ['--script', 's'], mb(3_349))).toContain('a script takes some 350');
});
test('a start needs somebody to tell: an owner is told through a session, a thread or a command without one', () => {
    expect(nobodyTold({ owner: 'ShopWatch' }, 'claude-code:a')).toBeNull();
    expect(nobodyTold({ owner: 'ShopWatch' }, null)).toContain('no agent session');
    for (const host of [
        { owner: 'ShopWatch', notify: 'x' },
        { owner: 'ShopWatch', thread: 't' },
        { owner: null, thread: 't' },
    ])
        expect(nobodyTold(host, null)).toBeNull();
    expect(nobodyTold({}, 'claude-code:a')).toContain('nobody would be told');
});
test('the last trouble is no line of a run that goes well', () => {
    const at = '2026-12-24T10:00:00.000Z ';
    const log = [`${at}put off fly-85 (try 1): failed: x`, `${at}route started`, `${at}LEG-REPORT a done: 5 ticks`];
    expect(lastTrouble(`${log.join('\n')}\n`)).toBe(log[0]!);
    expect(lastTrouble(`${at}route started\n`)).toBeNull();
    expect(lastTrouble('')).toBeNull();
});
