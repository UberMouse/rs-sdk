// The animations a fight plays on the player, so that one is not read as the effect of an op: a troll's hit
// plays the bot's block on the tick the bot sets off for a cave, a ladder or an altar.
import type { BotWorldState } from '../../sdk/types';
import { readConfigs } from '../../wiki/world/sources/configs';
import { configId } from './packs';

/**
 * What a player blocks with: `defend_anim` of the obj configs and its default. No script plays one as the sign of an
 * act of the player's, and a bolt or arrow on its way plays it before the hit has put the bot in combat.
 */
const DEFEND = /^defend_anim$/;
/** What a player swings with: out of a fight the same swing is the op's own (a web slashed, a target shot at). */
const SWING = /^(stab|slash|crush|range)attack_anim$/;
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

/** The seq ids the obj configs and param defaults give a param matching `key`, with `extra` seqs by name. */
function seqIds(key: RegExp, extra: string[]): Set<number> {
    const names = [...extra];
    for (const c of readConfigs('obj').values())
        for (const param of c.param ?? []) {
            const [k, value] = param.split(',');
            if (value && key.test(k!)) names.push(value);
        }
    // what a bare hand or an obj that names none plays
    for (const [name, c] of readConfigs('param')) if (key.test(name)) names.push(...(c.default ?? []));
    return new Set(names.flatMap(n => configId('seq', n) ?? []));
}

// Built with the module: reading the obj configs takes about 50 ms, which a fight's tick is not to pay.
const BLOCKS = seqIds(DEFEND, ['human_unarmedblock']);
const SWINGS = seqIds(SWING, [...SPECIALS, 'human_unarmedkick']);

/** Whether a fight explains the animation the bot plays: a block always, a swing only while the bot is in one. */
export const combatExplains = (s: BotWorldState): boolean =>
    !!s.player && (BLOCKS.has(s.player.animId) || (s.player.combat.inCombat && SWINGS.has(s.player.animId)));
