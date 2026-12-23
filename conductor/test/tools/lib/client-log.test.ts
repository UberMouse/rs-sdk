import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepLastLog, OLD_LOG_FILE } from '../../../tools/lib/client';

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

test('a first client, or one that wrote nothing, leaves no entry', () => {
    keepLastLog(dir);
    wrote('', '2026-12-23T14:29:17Z');
    keepLastLog(dir);
    expect(existsSync(join(dir, OLD_LOG_FILE))).toBe(false);
});
