import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimPidfile, releasePidfile, stopWatchdog } from '../../../tools/lib/watchdog-pid';

const dir = () => mkdtempSync(join(tmpdir(), 'watchdog-pid-'));

describe('the watchdog pidfile', () => {
    test('--stop signals only the pid the file names, then removes it', () => {
        const file = join(dir(), 'w.pid');
        writeFileSync(file, '4242\n');
        const killed: number[] = [];
        expect(
            stopWatchdog(
                file,
                'b1',
                p => killed.push(p),
                () => true,
            ),
        ).toEqual({ stopped: 4242 });
        expect(killed).toEqual([4242]);
        expect(existsSync(file)).toBe(false);
    });

    test('a pid that is no longer that watchdog (died, recycled) is not signalled', () => {
        const file = join(dir(), 'w.pid');
        writeFileSync(file, '4242\n');
        const killed: number[] = [];
        expect(
            stopWatchdog(
                file,
                'b1',
                p => killed.push(p),
                () => false,
            ),
        ).toEqual({ stale: 4242 });
        expect(killed).toEqual([]);
        expect(existsSync(file)).toBe(false);
    });

    test('claiming writes the pid; a live holder refuses, a dead one is replaced; release leaves a replacement alone', () => {
        const file = join(dir(), 'w.pid');
        expect(claimPidfile(file, 'b1', 10, () => true)).toBeNull();
        expect(readFileSync(file, 'utf8').trim()).toBe('10');
        expect(claimPidfile(file, 'b1', 11, () => true)).toBe(10);
        expect(readFileSync(file, 'utf8').trim()).toBe('10');
        expect(claimPidfile(file, 'b1', 11, () => false)).toBeNull();
        releasePidfile(file, 10);
        expect(existsSync(file)).toBe(true);
        releasePidfile(file, 11);
        expect(existsSync(file)).toBe(false);
    });
});
