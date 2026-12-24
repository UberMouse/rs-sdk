// One death is told once: by the run it came in, not by the runs of the route after it (lib/live-run/run-start.ts).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { type Death, deathBook } from '../../lib/deaths';
import { runEpilogue } from '../../lib/epilogue';
import { RESPAWN_SETTLE_TICKS, startRun } from '../../lib/live-run/run-start';
import { walking } from '../react';
import { world } from '../world';

/** Dead on tick 100. */
const respawned = world()
    .player({ at: { x: 3221, z: 3218 }, hp: 43, maxHp: 43, inCombat: true })
    .tick(100)
    .message('Oh dear you are dead!');
/** The game at `tick`, waited in. */
const game = (tick: number) => {
    let now = tick;
    const waits: number[] = [];
    const wait = async (n: number) => {
        waits.push(n);
        now += n;
    };
    return { waits, state: () => respawned.tick(now).build(), wait };
};

describe('startRun', () => {
    // magread2, 2026-12-25: nature-coins met a dead end 60 ticks after the death in the Ice dungeon, and had a DEATH line of its own
    test('a leg that fails after another one died is no second death', async () => {
        const session = { startTick: 0 as number | null };
        const sdk = game(160);
        await startRun(session, sdk.state, sdk.wait);
        const driver = new TimelineDriver(
            respawned
                .player({ inCombat: false })
                .tick(200)
                .series(5, w => w),
            { react: walking() },
        );
        const e = await runEpilogue(driver, {
            runStartTick: session.startTick!,
            leave: { exposed: () => null },
        });
        expect(e?.ended).not.toBe('died');
        expect(sdk.waits).toEqual([]);
    });

    // magread2: the bank open on the tick of the respawn "died" at (3220,3218) and ended the route
    test('a run on the heels of a death waits until it is over, however the process before ended', async () => {
        for (const [at, waits] of [
            [100, [RESPAWN_SETTLE_TICKS]],
            [112, [RESPAWN_SETTLE_TICKS - 12]],
            [120, []],
        ] as const) {
            const session = { startTick: null as number | null };
            const sdk = game(at);
            await startRun(session, sdk.state, sdk.wait);
            expect(sdk.waits).toEqual([...waits]);
            expect(session.startTick).toBe(120);
        }
    });
});

// lib/deaths.ts sees every state of the process, so a death no run was there for has its DEATH line and its row in deaths.json from it
describe('a death between two legs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-start-'));
    afterAll(() => rmSync(dir, { recursive: true }));

    /** Leg `a` is done at tick 100, the bot dies on `deaths`, and leg `b` starts at `starts` and fails 60 ticks later, alive. */
    const between = async (name: string, deaths: number[], starts: number) => {
        const path = join(dir, `${name}.json`);
        const at = (tick: number): BotWorldState => {
            const died = deaths.filter(d => d <= tick);
            const alive = world()
                .player({ at: { x: 3049, z: 9566 }, hp: 40, maxHp: 43 })
                .inv('Swordfish', 5, { id: 373 })
                .inv('Rune pickaxe', 1, { id: 1275 });
            const home = world()
                .player({ at: { x: 3221, z: 3218 }, hp: 43, maxHp: 43 })
                .inv('Rune pickaxe', 1, { id: 1275 });
            const w = died.reduce((s, d) => s.tick(d).message('Oh dear you are dead!'), died.length ? home : alive);
            const s = w.tick(tick).build();
            s.player!.respawnCount = died.length;
            return s;
        };
        let now = at(90);
        let listen: ((s: BotWorldState) => void) | undefined;
        const lines: Death[] = [];
        const sdk = {
            getState: () => now,
            onStateUpdate: (l: (s: BotWorldState) => void) => {
                listen = l;
                return () => {};
            },
        };
        const book = deathBook(sdk, {
            path,
            code: 'c',
            warn: m => expect(m).toBe(''),
            onDeath: d => void lines.push(d),
        });
        const wait = async (n: number) => {
            for (const end = now.tick + n; now.tick < end;) {
                now = at(now.tick + 1);
                listen?.(now);
            }
        };
        book.playing('a', () => '');
        await wait(starts - now.tick);
        const session = { startTick: 90 as number | null };
        book.playing('b', () => '');
        await startRun(session, () => now, wait);
        const began = now.tick;
        await wait(60);
        const e = await runEpilogue(new TimelineDriver([now], { react: walking() }), {
            runStartTick: session.startTick!,
            leave: { exposed: () => null },
        });
        // as lib/route-go-on.ts does
        if (e?.ended === 'died') book.died('b');
        return { lines, kept: (JSON.parse(readFileSync(path, 'utf8')) as { deaths: Death[] }).deaths, began };
    };

    test.each([
        ['after the first ended, before the next is chosen', [103], 110, 123],
        ['on the tick the next starts', [110], 110, 130],
        ['the tick before', [109], 110, 129],
    ] as const)('%s is told once', async (name, deaths, starts, began) => {
        const r = await between(name, [...deaths], starts);
        expect(r.lines).toHaveLength(1);
        expect(r.lines[0]).toMatchObject({ leg: 'a', tile: { x: 3049, z: 9566 }, lost: ['Swordfish'] });
        expect(r.kept).toHaveLength(1);
        expect(r.began).toBe(began);
    });

    test('one more in the wait after it is told as well, and waited out from there', async () => {
        const r = await between('twice', [103, 115], 110);
        expect(r.lines.map(d => d.leg)).toEqual(['a', 'b']);
        expect(r.kept).toHaveLength(2);
        expect(r.began).toBe(135);
    });

    test('one after the next has started is of that leg', async () => {
        const r = await between('inside', [140], 110);
        expect(r.lines.map(d => d.leg)).toEqual(['b']);
        expect(r.kept).toHaveLength(1);
    });
});
