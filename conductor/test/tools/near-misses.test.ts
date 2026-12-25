// near-misses.ts on small synthetic recordings: the episode levels, what saved the bot, deaths and the CLI end to end.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseRecording } from '../../core/drivers/recording';
import { scanRecording, summarise } from '../../tools/near-misses';

const T0 = Date.parse('2026-12-21T00:00:00.000Z');
/** Every NPC's config max hit in these tests. */
const hit = () => 5;

const goblin = { id: 1, index: 7, name: 'Goblin', distance: 1, targetIndex: 32768, options: ['Attack'] };

/** A state publication: HP, whether the goblin is on the bot, and the last death. */
const state = (tick: number, hp: number, attacked: boolean, died: number | null = null, npcs = [goblin]) => ({
    k: 'p',
    d: {
        tick,
        inGame: true,
        player: {
            hp,
            maxHp: 20,
            worldX: 3200,
            worldZ: 3200,
            lastDeathTick: died,
            combat: { inCombat: attacked, lastDamageTick: attacked ? tick : -1 },
        },
        nearbyNpcs: attacked ? npcs : [],
        gameMessages: [],
        combatEvents: [],
    },
});

const eat = (tick: number) => ({
    k: 'c',
    id: tick,
    tick,
    cmd: { type: 'send', action: { type: 'useInventoryItem', reason: 'Eat Trout' } },
});

const recording = (at: number, ...records: object[]) => {
    const header = { k: 'h', v: 1, at, run: { task: 'combat', runId: `r${at}`, partOf: '2026Z-plan-goblins' } };
    return gzipSync([header, ...records].map(r => JSON.stringify(r) + '\n').join(''));
};

/** HP 5 under attack (one hit), an eat, then 12. */
const eaten = recording(T0, state(1, 20, true), state(2, 5, true), eat(2), state(3, 12, true), state(4, 12, false));
/** HP 3 under attack, then dead. */
const dead = recording(T0 + 1000, state(1, 20, true), state(2, 3, true), state(3, 20, false, 3));

const scan = (bytes: Uint8Array) => scanRecording(parseRecording(bytes), 'bot1', new Map(), hit);

describe('near misses', () => {
    test('one hit from death, saved by the eat', () => {
        const s = summarise([scan(eaten)], hit);
        expect(s.ticks).toBe(3);
        expect(s.episodes).toEqual([expect.objectContaining({ place: 'goblins/combat', by: 'Goblin', level: 'L1' })]);
        expect(s.episodes[0]!.saved).toBe('eat');
        expect(s.deaths).toEqual([]);
    });

    test('a death counts once though two logs hold it, and only in its window', () => {
        const scans = [scan(eaten), scan(dead), scan(dead)];
        const s = summarise(scans, hit);
        expect(s.deaths.map(d => [d.by, d.place])).toEqual([['Goblin', 'goblins/combat']]);
        expect(s.episodes.filter(e => e.saved === 'DIED')).toHaveLength(2);
        expect(summarise(scans, hit, -Infinity, T0 + 1000).deaths).toEqual([]);
    });

    const root = mkdtempSync(join(tmpdir(), 'near-misses-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
});
