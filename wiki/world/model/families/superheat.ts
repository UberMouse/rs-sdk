// Casting Superheat Item on an ore in the inventory: [opheldt,magic:superheat_item] in
// skill_magic/scripts/spells/superheat.rs2, on the spell's magic_spell_table row (configs/magic_spells.dbrow) and the
// ore's bar's smelting struct. A process step in place, one cast a click, with no fail roll. Iron with 2 coal at
// Smithing 30 makes steel (:27-30); the model assumes no coal is carried.
import { ModelError, type ActionModel } from '../family';
import { clickTicks, param, requireLevel, stringParams, type FamilyFactory } from './common';
import { barStruct, barXp, GOLDSMITH } from './smelting';
import { itemSpell } from './spell';

/** `ore`: the ore's obj config (`iron_ore`). */
export interface SuperheatParams {
    ore?: string;
}

export const superheat: FamilyFactory = data => {
    const spell = itemSpell(data, '^superheat_item');
    return {
        id: 'superheat',
        skills: ['magic', 'smithing'],
        kinds: [],
        worn: [...spell.staves, GOLDSMITH],
        model(_site, params, profile): ActionModel {
            const p = stringParams(params, 'superheat', ['ore']);
            const cast = spell.cast(profile);
            if (!p.ore) throw new ModelError('superheat needs an ore param (the ore obj)');
            const bar = param(data.objs.get(p.ore), 'smeltsto');
            if (!bar) throw new ModelError(`${p.ore} has no smeltsto: superheat makes nothing of it`);
            const s = barStruct(data, bar);
            // ~check_spell_requirements (magic.rs2:22), then the bar's level (superheat.rs2:37-40).
            requireLevel(profile, 'magic', cast.level, 'superheat item');
            requireLevel(profile, 'smithing', s.levelrequired, `superheating ${bar}`);
            return {
                // p_delay(1) (superheat.rs2:67) holds the player: the next cast's click lands 3 ticks on, as
                // OpHeldT is refused while delayed (OpHeldTHandler.ts:16).
                ticksPerAttempt: clickTicks(1),
                success: 1,
                // ~give_spell_xp (magic.rs2:108-109) and the bar's productexp (superheat.rs2:56-60).
                xpTenths: { magic: cast.xp, smithing: barXp(s, profile) },
                products: [{ obj: bar, count: 1 }],
                // The struct's primary ore, one a cast, and its secondary ores (superheat.rs2:35, 61-65), then the
                // runes ~delete_spell_runes takes (magic.rs2:90-106).
                consumes: [{ obj: s.ingredient, count: 1 }, ...(s.secondary ? [s.secondary] : []), ...cast.runes],
                onWalk: true,
            };
        },
    };
};
