import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepClient, keepLastLog, OLD_LOG_CHARS, OLD_LOG_FILE, OLD_LOGS } from '../../../tools/lib/client';

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'client-log-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const old = () => readFileSync(join(dir, OLD_LOG_FILE), 'utf8');
const wrote = (text: string, at: string) => {
    writeFileSync(join(dir, 'lite-client.log'), text);
    utimesSync(join(dir, 'lite-client.log'), new Date(at), new Date(at));
};

test('every earlier client keeps its last words, under the time it wrote them', () => {
    wrote('Gateway connected\nconnection lost: reset\n', '2026-12-23T14:29:17Z');
    keepLastLog(dir);
    wrote('login refused: 5\n', '2026-12-23T14:29:34Z');
    keepLastLog(dir);
    expect(old()).toBe(
        '--- until 2026-12-23T14:29:17.000Z\nGateway connected\nconnection lost: reset\n' +
            '--- until 2026-12-23T14:29:34.000Z\nlogin refused: 5\n',
    );
});

test('two failed starts in a row keep the words of the client before them, and only the last starts are kept', () => {
    const at = '2026-12-23T18:00:43Z';
    wrote(`${'x'.repeat(OLD_LOG_CHARS)}\nconnection lost: reset\n`, at);
    keepLastLog(dir);
    for (const n of [1, 2]) {
        wrote(`failed start ${n}\n`, at);
        keepLastLog(dir);
    }
    expect(old()).toContain('connection lost: reset\n--- until');
    expect(old().length).toBeLessThan(OLD_LOG_CHARS + 200);
    for (let n = 3; n < OLD_LOGS + 3; n++) {
        wrote(`failed start ${n}\n`, at);
        keepLastLog(dir);
    }
    expect(old().match(/^--- until /gm)).toHaveLength(OLD_LOGS);
    expect(old()).not.toContain('failed start 2\n');
    expect(old()).toEndWith(`failed start ${OLD_LOGS + 2}\n`);
});

test('a supervisor that ends says that it no longer watches over the client', () => {
    const file = join(dir, 'lite-client.keeper');
    const leave = keepClient(dir);
    expect(readFileSync(file, 'utf8')).toBe(
        `${process.pid} ${readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1)!.split(' ')[19]}`,
    );
    leave();
    expect(() => readFileSync(file)).toThrow();
});
