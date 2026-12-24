// The spell of lib/vitals.ts, kept between processes in conductor/runs/<bot>/vitals.json. A trip is written down with its
// price before the bot leaves for it, so a process that dies on the way finds it tried and paid for. What is in memory is
// what is on disk; where the two may differ the record is in doubt and no trip is begun.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod/v4';
import { errMessage } from './util';
import { NO_SPELL, type Spell, spellWith, type Trip } from './vitals';

const LevelSchema = z.object({ hp: z.number(), held: z.number() });
const SpellSchema = z.object({
    until: LevelSchema.nullable(),
    closedAt: LevelSchema.nullable(),
    tried: z.array(z.string()),
    spentTicks: z.number(),
    trip: z.object({ bank: z.string(), spentBefore: z.number() }).nullable(),
});

export interface VitalsBook {
    /** The spell as it is on disk; null while that is in doubt. */
    spell(): Spell | null;
    /** Takes a verdict's spell. */
    keep(spell: Spell | null): void;
    /** Writes the action down; false where it could not be or may not be begun, and then the bot must not leave. */
    begin(trip: Trip, price: number): boolean;
    /** The trip in hand is over, failed or not, after `ticks`: its bank is tried, and they are what it cost. */
    finish(ticks: number): void;
}

export function vitalsBook(o: { path: string; warn: (m: string) => void }): VitalsBook {
    let onDisk: Spell | null = NO_SPELL;
    /** What a failed write still owes the disk. */
    let owed: Spell | null = null;
    try {
        if (existsSync(o.path)) onDisk = SpellSchema.parse(JSON.parse(readFileSync(o.path, 'utf8')));
    } catch (e) {
        o.warn(`vitals not read: ${errMessage(e)}`);
        onDisk = null;
    }
    const write = (next: Spell): boolean => {
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, JSON.stringify(next));
            renameSync(`${o.path}.tmp`, o.path);
            onDisk = next;
            owed = null;
            return true;
        } catch (e) {
            o.warn(`vitals not kept: ${errMessage(e)}`);
            return false;
        }
    };
    /** A change that has happened whether or not it can be written. */
    const must = (next: Spell) => {
        if (!write(next)) owed = next;
    };
    const spell = () => (owed && !write(owed) ? null : onDisk);
    return {
        spell,
        keep(next) {
            if (next && next !== (owed ?? onDisk)) must(next);
        },
        begin(trip, price) {
            const s = spell();
            const next = s && spellWith(s, trip, price);
            return !!next && write(next);
        },
        finish(ticks) {
            const s = owed ?? onDisk;
            if (s?.trip) must({ ...s, spentTicks: s.trip.spentBefore + ticks, trip: null });
        },
    };
}
