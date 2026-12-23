// A spell cast on an obj in the inventory (superheat.ts, alchemy.ts): its row of magic_spell_table
// (skill_magic/configs/magic_spells.dbrow), the runes a cast takes and those a worn staff stands in for.
import type { DbRow } from '../../sources/dbrows';
import { ModelError } from '../family';
import type { Profile } from '../profile';
import { int, type GameData } from './common';

export interface ItemSpell {
    /** Every staff that stands in for a rune, as `Family.worn` takes them. */
    staves: string[];
    /** The spell's level and XP (tenths), and the runes a cast takes at `profile`. */
    cast(profile: Profile): { level: number; xp: number; runes: { obj: string; count: number }[] };
}

/** The spell whose `spell` column is `constant` (`^superheat_item`); a cast of one with no or a malformed row throws. */
export function itemSpell(data: GameData, constant: string): ItemSpell {
    const spell: DbRow | undefined = data.dbrows.find(
        r => r.table === 'magic_spell_table' && r.data.spell?.[0]?.[0] === constant,
    );
    // runesrequired: three (rune, count) pairs, null for none.
    const fields = spell?.data.runesrequired?.[0] ?? [];
    const runes: { obj: string; count: number }[] = [];
    for (let i = 0; i < fields.length; i += 2)
        if (fields[i] && fields[i] !== 'null') runes.push({ obj: fields[i]!, count: Number(fields[i + 1]) });
    // The rune each staff stands in for: a staff in two magic_staff_table rows (lava) stands in for both.
    const staffRunes = new Map<string, string[]>();
    for (const row of data.dbrows.filter(r => r.table === 'magic_staff_table')) {
        const rune = row.data.rune?.[0]?.[0];
        if (!rune) continue;
        for (const [staff] of row.data.staff ?? []) staffRunes.set(staff!, [...(staffRunes.get(staff!) ?? []), rune]);
    }
    return {
        staves: [...staffRunes.keys()],
        cast(profile) {
            if (!spell) throw new ModelError(`no magic_spell_table row for ${constant}`);
            if (runes.some(r => !Number.isInteger(r.count) || r.count < 1))
                throw new ModelError(`${spell.row} has a malformed runesrequired: ${fields.join(',')}`);
            // ~staff_runes (magic.rs2:53-88): the worn staff's runes cost nothing.
            const free = new Set(profile.worn.flatMap(o => staffRunes.get(o) ?? []));
            return {
                level: int(spell, 'levelrequired'),
                xp: int(spell, 'experience'),
                runes: runes.filter(r => !free.has(r.obj)),
            };
        },
    };
}
