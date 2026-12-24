// The animations a fight plays on the player, so that one is not read as the effect of an op: a troll's hit
// plays the bot's block on the tick the bot sets off for a cave, a ladder or an altar.
import type { BotWorldState } from '../../sdk/types';
import { readConfigs } from '../../wiki/world/sources/configs';
import { configId } from './packs';

/** What the obj configs and their param defaults name an animation a player blocks or swings with. */
const PARAM = /^(defend_anim|(stab|slash|crush|range)attack_anim)$/;
/** Special attacks, which their scripts name themselves (skill_combat/scripts/player/specs). */
const SPECIALS = [
    'chainhit',
    'cleave',
    'dragon_halberd_special_attack',
    'impale',
    'puncture',
    'rampage',
    'sanctuary',
    'shatter',
    'shove',
    'slayer_abyssal_whip_attack',
    'slayer_granite_maul_special_attack',
    'snapshot',
];

function combatIds(): Set<number> {
    const names = [...SPECIALS];
    for (const c of readConfigs('obj').values())
        for (const param of c.param ?? []) {
            const [key, value] = param.split(',');
            if (value && PARAM.test(key!)) names.push(value);
        }
    // what a bare hand or an obj that names none plays
    for (const [name, c] of readConfigs('param')) if (PARAM.test(name)) names.push(...(c.default ?? []));
    names.push('human_unarmedblock', 'human_unarmedkick');
    return new Set(names.flatMap(n => configId('seq', n) ?? []));
}

/** Built with the module: reading the obj configs takes about 50 ms, which a fight's tick is not to pay. */
const IDS = combatIds();

/**
 * Whether the fight the bot is in explains the animation it plays: a block, a swing or a special attack. Out of
 * a fight the same swing is the op's own (a web slashed, a target shot at).
 */
export const combatExplains = (s: BotWorldState): boolean => !!s.player?.combat.inCombat && IDS.has(s.player.animId);
