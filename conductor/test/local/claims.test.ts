// The choosing and refusing of claims, on a made-up folder and made-up listening ports: no stack is touched.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { instancePorts } from '../../lib/instance';
import { ownerOf, take } from '../../local/claims';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'claims-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const up = (...instances: number[]) => {
    const ports = new Set(instances.flatMap(n => [instancePorts(n).gateway, instancePorts(n).web]));
    return (port: number) => ports.has(port);
};

describe('stack claims', () => {
    test('auto takes the lowest instance that neither answers nor is claimed, never the shared one', () => {
        expect(take(root, 'auto', 'ann', up(1))).toEqual({ instance: 2, claim: 'new' });
        expect(take(root, 'auto', 'ben', up(1))).toEqual({ instance: 3, claim: 'new' });
        expect([ownerOf(root, 2), ownerOf(root, 3)]).toEqual(['ann', 'ben']);
    });

    test('a number is refused when another holds it or an unclaimed stack answers on it', () => {
        take(root, 5, 'ann', up());
        expect(() => take(root, 5, 'ben', up())).toThrow('claimed by ann');
        expect(() => take(root, 4, 'ben', up(4))).toThrow('already answering');
        expect(() => take(root, 0, 'ben', up())).toThrow('shared stack');
        expect(ownerOf(root, 4)).toBeUndefined();
    });

    test('the owner may bring its own instance up again, running or not', () => {
        take(root, 5, 'ann', up());
        expect(take(root, 5, 'ann', up(5))).toEqual({ instance: 5, claim: 'own' });
    });
});
