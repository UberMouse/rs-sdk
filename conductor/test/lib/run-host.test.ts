import { describe, expect, test } from 'bun:test';
import { botOf, otherOn, runArgs } from '../../lib/run-host';

const of = (cmd: string) => botOf(cmd.split(' '));
const p = (bot: string, root: string, server = 'far.example') => ({ bot, root, server, pid: 1 });

test('runArgs keeps what is for the supervisor and for the route, and never --looked', () => {
    expect(runArgs('r', [])).toEqual({ args: ['--route', 'r', '--'], looked: false });
    expect(runArgs('r', ['--hang', '30'])).toEqual({ args: ['--route', 'r', '--hang', '30', '--'], looked: false });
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
    test('not itself, nor a bot on another server', () => {
        expect(otherOn('far.example', self, [p('Mine', '/a'), p('hrb', '/b', 'localhost:8888')])).toBeUndefined();
    });
});
