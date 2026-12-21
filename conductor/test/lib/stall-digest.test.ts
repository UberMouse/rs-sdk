import { describe, expect, test } from 'bun:test';
import { formatDigest, legLootLines, lootLines, phaseRunIds, stallDigest } from '../../lib/stall-digest';
import { world } from '../world';

const log = (msg: string) => JSON.stringify({ t: 1, type: 'log', msg });

describe('stallDigest', () => {
    test('lists the ground items in view nearest first with distance and reachability, and the pack', () => {
        const s = world()
            .player({ at: { x: 3200, z: 3200 } })
            .ground('Logs', 3200, 3200)
            .ground('Bones', 3205, 3200, 1, { reachable: false })
            .inv('Coins', 40)
            .inv('Logs', 1)
            .build();
        const d = stallDigest(s);
        expect(d.ground).toEqual([
            { name: 'Logs', count: 1, distance: 0, reachable: true },
            { name: 'Bones', count: 1, distance: 5, reachable: false },
        ]);
        expect(d).toMatchObject({ groundMore: 0, packUsed: 2, packFree: 26, pack: ['Coins x40', 'Logs'] });
    });

    test('caps the list and counts the rest', () => {
        let w = world().player({ at: { x: 3200, z: 3200 } });
        for (let i = 0; i < 11; i++) w = w.ground('Logs', 3200 + i, 3200);
        const d = stallDigest(w.build());
        expect(d.ground).toHaveLength(8);
        expect(d.groundMore).toBe(3);
    });
});

describe('formatDigest', () => {
    test('is the one line that would have caught the imp-catcher stall: a bead at distance 0, never picked up', () => {
        const d = stallDigest(
            world()
                .player({ at: { x: 3200, z: 3200 } })
                .ground('Logs', 3200, 3200)
                .build(),
        );
        const line = formatDigest(d, ["pickup Logs: I can't reach that", 'take Logs']);
        expect(line).toBe(
            "ground in view: Logs d0 reachable; pack 0/28, 28 free: empty; recent loot/pickup: pickup Logs: I can't reach that | take Logs",
        );
    });

    test('says none when nothing is in view or logged', () => {
        expect(formatDigest(stallDigest(world().build()))).toBe(
            'ground in view: none; pack 0/28, 28 free: empty; recent loot/pickup: none logged',
        );
    });
});

describe('lootLines', () => {
    test('keeps the last n log messages about loot or pickups, in order', () => {
        const text = [
            log('guard interrupt:dialog (suspend)'),
            log('loot: Yellow bead'),
            JSON.stringify({ type: 'step', step: 'loot' }),
            log('pickup Yellow bead failed'),
            'not json {',
            log('walk to the area'),
            log('taking Yellow bead'),
        ].join('\n');
        expect(lootLines(text, 2)).toEqual(['pickup Yellow bead failed', 'taking Yellow bead']);
        expect(lootLines(text)).toEqual(['loot: Yellow bead', 'pickup Yellow bead failed', 'taking Yellow bead']);
    });
});

describe('legLootLines', () => {
    const files: Record<string, string> = {
        '/runs/plan.ndjson': [
            JSON.stringify({ type: 'phase-end', runId: 'old-task' }),
            JSON.stringify({ type: 'phase-end', runId: 'new-task' }),
        ].join('\n'),
        '/runs/old-task.ndjson': log('pickup Bones'),
        '/runs/new-task.ndjson': [log('loot Yellow bead'), log('pickup Yellow bead failed')].join('\n'),
    };
    const read = (p: string) => files[p] ?? null;

    test('reads the task logs of the plan log phase runs, the newest phase last', () => {
        expect(phaseRunIds(files['/runs/plan.ndjson']!)).toEqual(['new-task', 'old-task']);
        expect(legLootLines('/runs/plan.ndjson', 5, read)).toEqual([
            'pickup Bones',
            'loot Yellow bead',
            'pickup Yellow bead failed',
        ]);
        expect(legLootLines('/runs/plan.ndjson', 2, read)).toEqual(['loot Yellow bead', 'pickup Yellow bead failed']);
    });

    test('no log, an unreadable one or a reader that throws is no lines', () => {
        expect(legLootLines(null, 5, read)).toEqual([]);
        expect(legLootLines('/runs/missing.ndjson', 5, read)).toEqual([]);
        expect(
            legLootLines('/runs/plan.ndjson', 5, () => {
                throw new Error('EIO');
            }),
        ).toEqual([]);
    });
});
