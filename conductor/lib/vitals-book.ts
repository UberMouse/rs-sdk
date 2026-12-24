// The open spell of lib/vitals.ts, kept between processes in conductor/runs/<bot>/vitals.json. A trip is written down with
// its whole price before the bot leaves for it, so a process that dies on the way finds it tried and paid for.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod/v4';
import { errMessage } from './util';
import { type Need, NO_SPELL, type Spell, spellAfter, type Trip, tripKey } from './vitals';

const SpellSchema = z.object({
    open: z.boolean(),
    closedAt: z.object({ hp: z.number(), held: z.number() }).nullable(),
    tried: z.array(z.string()),
    spentTicks: z.number(),
});

export interface VitalsBook {
    spell(): Spell;
    /** Opens or closes the spell by what the bot has. */
    observe(hp: number, held: number, need: Need): Spell;
    /** Writes the trip down; false where it could not be, and then the bot must not leave: it could go for ever. */
    begin(trip: Trip, price: number): boolean;
    /** The trip begun last took `ticks`, whether it brought food or not. */
    finish(ticks: number): void;
}

export function vitalsBook(o: { path: string; warn: (m: string) => void }): VitalsBook {
    let spell: Spell = NO_SPELL;
    let begunPrice = 0;
    try {
        if (existsSync(o.path)) spell = SpellSchema.parse(JSON.parse(readFileSync(o.path, 'utf8')));
    } catch (e) {
        o.warn(`vitals not read: ${errMessage(e)}`);
    }
    const keep = (next: Spell): boolean => {
        if (next === spell) return true;
        spell = next;
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, JSON.stringify(next));
            renameSync(`${o.path}.tmp`, o.path);
            return true;
        } catch (e) {
            o.warn(`vitals not kept: ${errMessage(e)}`);
            return false;
        }
    };
    return {
        spell: () => spell,
        observe(hp, held, need) {
            keep(spellAfter(spell, hp, held, need));
            return spell;
        },
        begin(trip, price) {
            begunPrice = price;
            return keep({
                ...spell,
                open: true,
                tried: [...spell.tried, tripKey(trip.do, trip.bank)],
                spentTicks: spell.spentTicks + price,
            });
        },
        finish(ticks) {
            keep({ ...spell, spentTicks: Math.max(0, spell.spentTicks - begunPrice + ticks) });
            begunPrice = 0;
        },
    };
}
