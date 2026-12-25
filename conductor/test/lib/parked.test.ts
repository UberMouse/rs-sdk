// What a parked route rings (lib/parked.ts). That the supervisor tells it of a route with nothing left: supervise.test.ts.
import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LegFailure } from '../../lib/leg-failures';
import { ParkedRings } from '../../lib/parked';
import { wakes } from '../../lib/wake';

test('a refused leg rings once over restarts, when its line is out, and again when refused after changed code', () => {
    const dir = mkdtempSync(join(tmpdir(), 'parked-'));
    const failures = join(dir, 'route-failures.json');
    const have = (of: Partial<LegFailure>) =>
        writeFileSync(
            failures,
            JSON.stringify({
                r: {
                    slayer: { phase: 'fight', reason: 'died', count: 2, planFingerprint: 'a', ...of },
                    // put off for a second try, and one that is played again by itself
                    bones: { phase: 'bury', reason: 'no bones', count: 1, planFingerprint: 'a' },
                    shop: { phase: 'buy', reason: 'sold out', count: 2, planFingerprint: 'a', refusedTill: 1 },
                },
            }),
        );
    const rung: string[] = [];
    let fails = true;
    const supervisor = () =>
        new ParkedRings({
            bot: 'b',
            failures,
            route: 'r',
            kept: join(dir, 'parked.json'),
            ping: line => {
                if (fails) throw new Error('no line');
                rung.push(line);
            },
            log: () => {},
        });
    have({});
    supervisor().look();
    fails = false;
    const s = supervisor();
    s.look();
    s.look();
    supervisor().look();
    expect(rung).toEqual([expect.stringContaining('WATCHDOG b leg-refused slayer: ')]);
    expect(rung[0]).toContain('--retry. Its last failure: fight: died');
    expect(wakes(rung[0]!)).toBe(true);
    have({ planFingerprint: 'b' });
    supervisor().look();
    expect(rung).toHaveLength(2);
});
