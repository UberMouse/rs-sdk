import { expect, test } from 'bun:test';
import { outputOf } from '../../tools/lib/output';

test('a child that prints a line at a time is read whole, a character in two chunks too', async () => {
    const lines = 50;
    // Each write is a chunk of its own; é in two of them.
    const child = Bun.spawn(
        [
            process.execPath,
            '-e',
            `for (let i = 0; i < ${lines}; i++) { process.stdout.write('line ' + i + '\\n'); await Bun.sleep(1); }
             process.stdout.write(new Uint8Array([0xc3])); await Bun.sleep(20); process.stdout.write(new Uint8Array([0xa9]));`,
        ],
        { stdout: 'pipe' },
    );
    const text = await outputOf(child.stdout);
    expect(text).toBe(`${Array.from({ length: lines }, (_, i) => `line ${i}\n`).join('')}é`);
});
