// A phase run's tick recording (`<runId>.ticks.ndjson.gz`) as the "right now" panel needs it: the bot as last seen and every rise
// of its XP (lib/now/now.ts, `Seen`). Reads only what was added since the last read.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { constants, gunzipSync } from 'node:zlib';
import type { Seen } from '../../lib/now/now';
import { INVENTORY_SLOTS } from '../../lib/util';

interface Patch {
    tick?: number;
    player?: { worldX: number; worldZ: number; hp: number; maxHp: number } | null;
    skills?: { name: string; baseLevel: number; experience: number }[];
    inventory?: { name: string; count: number }[];
    prayers?: { prayerPoints: number };
}

export const newSeen = (): Seen => ({
    tick: 0,
    passed: 0,
    x: 0,
    z: 0,
    hp: 0,
    maxHp: 0,
    prayer: 0,
    xp: {},
    levels: {},
    pack: {},
    free: INVENTORY_SLOTS,
    rises: [],
});

/** Folds a recorded change of the state into `seen`. The first state names every skill, so a rise is one over it. */
function apply(seen: Seen, d: Patch): void {
    if (typeof d.tick === 'number') {
        // The client counts from 0 again after a login; the first state has none before it.
        if (seen.tick > 0) seen.passed += d.tick >= seen.tick ? d.tick - seen.tick : d.tick;
        seen.tick = d.tick;
    }
    if (d.player) {
        seen.x = d.player.worldX;
        seen.z = d.player.worldZ;
        seen.hp = d.player.hp;
        seen.maxHp = d.player.maxHp;
    }
    if (d.prayers) seen.prayer = d.prayers.prayerPoints;
    for (const { name, baseLevel, experience } of d.skills ?? []) {
        const before = seen.xp[name];
        // a login in between shows no skills for a tick, or zeros: neither is a rise when they are back
        if (before !== undefined && experience < before) continue;
        if (before !== undefined && experience > before)
            seen.rises.push({ tick: seen.tick, skill: name, xp: experience - before });
        seen.xp[name] = experience;
        seen.levels[name] = baseLevel;
    }
    if (d.inventory) {
        seen.pack = {};
        for (const i of d.inventory) seen.pack[i.name] = (seen.pack[i.name] ?? 0) + i.count;
        seen.free = INVENTORY_SLOTS - d.inventory.length;
    }
}

function fold(seen: Seen, text: string): void {
    for (const line of text.split('\n')) {
        if (!line.startsWith('{"k":"p"')) continue;
        try {
            apply(seen, (JSON.parse(line) as { d: Patch }).d);
        } catch {
            // a line cut short: the next one says it again
        }
    }
}

export class Recording {
    private offset = 0;
    private seen = newSeen();

    constructor(private readonly file: string) {}

    /** The bot as the recording last shows it; null while it holds no state. Kept to the end of what is written whole. */
    read(): Seen | null {
        let bytes: Buffer;
        try {
            const { size } = statSync(this.file);
            if (size < this.offset) {
                this.offset = 0;
                this.seen = newSeen();
            }
            if (size === this.offset) return this.said(this.seen);
            bytes = Buffer.alloc(size - this.offset);
            const fd = openSync(this.file, 'r');
            try {
                readSync(fd, bytes, 0, bytes.length, this.offset);
            } finally {
                closeSync(fd);
            }
        } catch {
            return this.said(this.seen);
        }
        try {
            fold(this.seen, gunzipSync(bytes).toString('utf8'));
            this.offset += bytes.length;
            return this.said(this.seen);
        } catch {
            // Its last part is still being written: read again next time. A file that ends in one for good gives what it holds.
            if (this.offset > 0) return this.said(this.seen);
            const seen = newSeen();
            try {
                fold(seen, gunzipSync(bytes, { finishFlush: constants.Z_SYNC_FLUSH }).toString('utf8'));
            } catch {
                return null;
            }
            return this.said(seen);
        }
    }

    private said(seen: Seen): Seen | null {
        return seen.maxHp > 0 && seen.xp.Hitpoints !== undefined ? seen : null;
    }
}
