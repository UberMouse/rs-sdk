import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotEnv } from '../../lib/env';
import {
    beforeLabel,
    botSavesDir,
    isLegLabel,
    latestBeforeSave,
    newerSnapshots,
    pruneOlder,
    savesLabelled,
    takeBeforeSave,
} from '../../tools/lib/leg-saves';

const root = mkdtempSync(join(tmpdir(), 'leg-saves-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const env = { username: 'w1' } as BotEnv;
const bytes = (n: number) => ({ bytes: new Uint8Array([n]) });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('before-<leg> saves', () => {
    test('the label is save.ts-safe', () => {
        expect(beforeLabel('Cook Shark!')).toBe('before-cook-shark');
        expect(beforeLabel('imp-catcher')).toBe('before-imp-catcher');
    });

    test('keeps the latest per leg, other legs and other snapshots untouched', async () => {
        const dir = botSavesDir('w1', root);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, '2026-12-22T09-00-00-000Z-pre-load.sav'), 'x');
        const first = await takeBeforeSave(env, 'w1', 'mining', { root, export: async () => bytes(1) });
        await sleep(3);
        const other = await takeBeforeSave(env, 'w1', 'smithing', { root, export: async () => bytes(2) });
        await sleep(3);
        const second = await takeBeforeSave(env, 'w1', 'mining', {
            root,
            later: ['smithing'],
            export: async () => bytes(3),
        });
        expect(first).not.toBe(second);
        expect(existsSync(first)).toBe(false);
        expect(existsSync(second) && existsSync(other)).toBe(true);
        expect(latestBeforeSave('w1', 'mining', root)).toBe(second);
        expect(latestBeforeSave('w1', 'smithing', root)).toBe(other);
        expect(latestBeforeSave('w1', 'fishing', root)).toBeNull();
        expect(latestBeforeSave('nobody', 'mining', root)).toBeNull();
        expect(readdirSync(dir).filter(f => f.includes('pre-load'))).toHaveLength(1);
        expect(savesLabelled(dir, 'before-mining')).toHaveLength(1);
    });

    test('a failing export leaves the previous save in place and throws', async () => {
        const before = latestBeforeSave('w1', 'mining', root);
        await expect(
            takeBeforeSave(env, 'w1', 'fishing', {
                root,
                export: async () => {
                    throw new Error('engine gone');
                },
            }),
        ).rejects.toThrow('engine gone');
        expect(latestBeforeSave('w1', 'mining', root)).toBe(before);
    });

    test('pruneOlder keeps the named file only', () => {
        const dir = botSavesDir('w2', root);
        mkdirSync(dir, { recursive: true });
        for (const stamp of ['2026-12-22T01-00-00-000Z', '2026-12-22T02-00-00-000Z'])
            writeFileSync(join(dir, `${stamp}-before-a.sav`), 'x');
        expect(pruneOlder(dir, 'before-a', '2026-12-22T02-00-00-000Z-before-a.sav')).toEqual([
            '2026-12-22T01-00-00-000Z-before-a.sav',
        ]);
    });
});

describe('a resumed leg keeps its predecessor save', () => {
    test('a retry (no later leg saved since) keeps the first save and exports nothing', async () => {
        let exports = 0;
        const take = (leg: string) =>
            takeBeforeSave(env, 'w3', leg, {
                root,
                later: ['b', 'c'],
                export: async () => bytes(++exports),
            });
        const first = await take('a');
        await sleep(3);
        expect(await take('a')).toBe(first);
        expect(exports).toBe(1);
        expect(savesLabelled(botSavesDir('w3', root), 'before-a')).toHaveLength(1);
    });

    test('once a later leg is saved, a fresh pass takes a new save and prunes, so the dir stays bounded', async () => {
        const take = (leg: string, later: string[]) =>
            takeBeforeSave(env, 'w4', leg, { root, later, export: async () => bytes(1) });
        const a1 = await take('a', ['b']);
        await sleep(3);
        await take('b', []);
        await sleep(3);
        const a2 = await take('a', ['b']);
        expect(a2).not.toBe(a1);
        expect(existsSync(a1)).toBe(false);
        expect(readdirSync(botSavesDir('w4', root)).filter(f => f.endsWith('-before-a.sav'))).toHaveLength(1);
    });
});

describe('before-* saves in save.ts', () => {
    const files = [
        '2026-12-22T01-00-00-000Z-early.sav',
        '2026-12-22T02-00-00-000Z-before-a.sav',
        '2026-12-22T03-00-00-000Z-pre-load.sav',
        '2026-12-22T04-00-00-000Z-late.sav',
    ];
    test('a restore of an earlier snapshot is not blocked by leg saves or backups, only by real snapshots', () => {
        expect(newerSnapshots(files, 0)).toEqual([files[3]!]);
    });
    test('restoring a leg save itself still needs --force past newer states', () => {
        expect(newerSnapshots(files, 1)).toEqual(files.slice(2));
    });
    test('the label is recognised', () => {
        expect(isLegLabel('before-a')).toBe(true);
        expect(isLegLabel('early')).toBe(false);
    });
});
