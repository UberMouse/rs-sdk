// Casting High Level Alchemy on an item in the inventory: [opheldt,magic:highlvl_alchemy] ->
// [label,magic_spell_high_alch] in skill_magic/scripts/spells/alchemy.rs2, on the spell's magic_spell_table row
// (configs/magic_spells.dbrow). A process step in place, one cast a click, with no fail roll; its coins are kept.
import { readItems } from '../items';
import { ModelError, type ActionModel } from '../family';
import { clickTicks, param, requireLevel, stringParams, type FamilyFactory } from './common';
import { itemSpell } from './spell';

/** `item`: the alched item's obj config (`iron_platebody`). */
export interface AlchemyParams {
    item?: string;
}

const COINS = 'coins';

export const alchemy: FamilyFactory = data => {
    const items = readItems(data.objs);
    const spell = itemSpell(data, '^highlvl_alchemy');
    return {
        id: 'alchemy',
        skills: ['magic'],
        kinds: [],
        worn: spell.staves,
        model(_site, params, profile): ActionModel {
            const p = stringParams(params, 'alchemy', ['item']);
            const cast = spell.cast(profile);
            if (!p.item) throw new ModelError('alchemy needs an item param (the alched obj)');
            const { cost } = items(p.item);
            // ~is_alchable; the objs it names one by one (coins, a rune short) are no method's product.
            if (p.item === COINS || param(data.objs.get(p.item), 'no_alchemy') !== undefined)
                throw new ModelError(`${p.item} can't be alched`);
            // ~check_spell_requirements (magic.rs2:22).
            requireLevel(profile, 'magic', cast.level, 'high alchemy');
            return {
                // p_delay(3), the label's last line: the next cast's click lands 5 ticks on (OpHeldTHandler.ts:16).
                ticksPerAttempt: clickTicks(3),
                success: 1,
                xpTenths: { magic: cast.xp },
                // $profit = max(scale(6, 10, oc_cost), 1).
                products: [{ obj: COINS, count: Math.max(Math.trunc((6 * cost) / 10), 1) }],
                consumes: [{ obj: p.item, count: 1 }, ...cast.runes],
                onWalk: true,
            };
        },
    };
};
