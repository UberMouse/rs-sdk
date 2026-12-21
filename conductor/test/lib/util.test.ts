import { describe, expect, test } from 'bun:test';
import { chebyshev as viaConnectors } from '../../lib/connectors';
import { chebyshev } from '../../lib/util';

describe('chebyshev', () => {
    test('is the larger of the two axis gaps, either way round', () => {
        expect(chebyshev({ x: 0, z: 0 }, { x: 3, z: -7 })).toBe(7);
        expect(chebyshev({ x: 3, z: -7 }, { x: 0, z: 0 })).toBe(7);
        expect(chebyshev({ x: 5, z: 5 }, { x: 5, z: 5 })).toBe(0);
    });

    test('connectors re-exports it', () => {
        expect(viaConnectors).toBe(chebyshev);
    });
});
