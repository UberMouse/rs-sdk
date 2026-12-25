import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poisonRecorder, wasPoisoned } from '../../lib/poison-record';
import { world } from '../world';

test('the next process knows of a poison the last one left, and of one that was cured nothing', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'poison-')), 'poison.json');
    const seen = poisonRecorder(path, () => {});
    seen(world().tick(5).message('You have been poisoned!').build());
    expect(wasPoisoned(path)).toBe(true);
    seen(world().tick(9).build());
    expect(wasPoisoned(path)).toBe(false);
});
