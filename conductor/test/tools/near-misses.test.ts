// near-misses.ts on small synthetic recordings: the episode levels, what saved the bot, deaths and the CLI end to end.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseRecording } from '../../core/drivers/recording';
import { REPO_ROOT } from '../../lib/env';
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

const name = (ms: number) => `${new Date(ms).toISOString().replace(/[:.]/g, '-')}-combat.ticks.ndjson.gz`;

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

    test('a low point with a failure screenshot as the last command is marked', () => {
        const shot = { k: 'c', id: 1, tick: 1, cmd: { type: 'screenshot', label: 'failed' } };
        const rec = recording(T0, state(1, 20, true), shot, state(12, 3, true), state(13, 20, false, 13));
        expect(summarise([scan(rec)], hit).deaths[0]!.afterScreenshot).toBe(true);
    });

    test('two of a kind on the bot, and one that left, stay on one row with their death', () => {
        const rec = recording(
            T0,
            state(1, 20, true),
            state(2, 3, true, null, [goblin, { ...goblin, index: 8 }, { ...goblin, id: 2, index: 9, name: 'Rat' }]),
            state(3, 3, true, null, [goblin, { ...goblin, index: 8 }]),
            state(4, 20, false, 4),
        );
        const s = summarise([scan(rec)], hit);
        expect(s.deaths.map(d => d.by)).toEqual(['Goblin+Rat']);
        expect(s.episodes.map(e => e.by)).toEqual(['Goblin+Rat']);
    });

    const root = mkdtempSync(join(tmpdir(), 'near-misses-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    test('the CLI reads the recordings of a checkout and compares the windows', () => {
        const dir = join(root, 'conductor/runs/bot1');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, name(T0)), eaten);
        writeFileSync(join(dir, name(T0 + 1000)), dead);
        const cli = join(REPO_ROOT, 'conductor/tools/near-misses.ts');
        const p = Bun.spawnSync(['bun', cli, '--root', root, '--since', new Date(T0 + 500).toISOString()]);
        const out = p.stdout.toString();
        expect(p.exitCode).toBe(0);
        expect(out).toContain('window: 1 recordings');
        expect(out).toContain('against: 1 recordings');
        expect(out).toContain('bot1 12-21T00:00:01 goblins/combat | Goblin');
        expect(Bun.spawnSync(['bun', cli, '--root', join(root, 'nowhere')]).exitCode).toBe(1);
    }, 60_000);
});
