// Why a fight may not start: gear, spell, prayers, level and area; and the audit of the setup, which only warns.
import { type BotWorldState, PRAYER_LEVELS } from '../../../sdk/types';
import { prayerIndex } from '../../actions/prayer';
import { rethrowIfCancelled } from '../../core/op';
import { refuseArea } from '../../lib/area';
import { ableOf, describe, isIntent, toWield } from '../../lib/intents';
import { foodCount } from '../../lib/interrupts';
import { carried, held, heldCount, isUnwearableTwin } from '../../lib/items';
import { questProgress } from '../../lib/quests';
import { accountOf, auditSetup, weaponOverStaff } from '../../lib/setup-audit';
import { COMBAT_SPELLS, STAFF_RUNES } from '../../lib/spells';
import { countItems, exactName, findSkill } from '../../lib/util';
import { wildernessFoodRefusal, wildernessWorkRefusal } from '../../lib/wilderness';
import { MAX_XP } from '../../lib/xp';
import { skillNow } from './gear';
import { type CombatParams, type Ctx, finisherFor, FINISHERS, NO_FOOD_MAX_NPC_LEVEL, weaponOf } from './params';
import { levelLimit, levelWanted, matches, sustained, targetLabel } from './targets';

/** Why a `wilderness` run may not start (its range, work area or food), or null. */
function wildernessRefusal(s: BotWorldState, p: CombatParams): string | null {
    if (p.targetRange !== 'area')
        return '`wilderness` needs targetRange "area" so the fight stays inside its bounded area';
    return wildernessWorkRefusal(p.area) ?? wildernessFoodRefusal(foodCount(s), p.minFood, 'a Wilderness fight');
}

/** Why the spell cannot be cast from this state (level, or a rune short that no worn staff covers), or null. */
export function refuseSpell(s: BotWorldState, p: CombatParams): string | null {
    if (!p.spell) return 'Magic needs `spell` (e.g. "Wind Strike")';
    const spell = COMBAT_SPELLS[p.spell];
    const level = findSkill(s, 'Magic')?.level ?? 0;
    if (level < spell.level) return `${p.spell} needs Magic ${spell.level}, the bot has ${level}`;
    // A staff stands in for its own element's rune: the one the run wields (`weapon`), else the one worn.
    const named = typeof p.weapon === 'string' ? STAFF_RUNES[p.weapon] : undefined;
    const supplied = named ?? s.equipment.map(i => STAFF_RUNES[i.name]).find(Boolean);
    for (const [rune, n] of Object.entries(spell.runes)) {
        if (rune === supplied) continue;
        const have = countItems(s, exactName(rune));
        if (have < n) return `${p.spell} needs ${n} ${rune}, the bot has ${have}`;
    }
    return null;
}

export function preflight(ctx: Ctx): string | null {
    const s = ctx.state();
    const p = ctx.params;
    const { weapon } = p;
    if (isIntent(weapon)) {
        ctx.memory.weapon = toWield(weapon, { ...ableOf(s), held: name => heldCount(s, exactName(name)) });
        if (!ctx.memory.weapon) return `no ${describe(weapon)} held that the bot can wield`;
    }
    const named = weaponOf(ctx);
    for (const item of [named, p.shield, p.ammo, ...p.wear]) {
        if (!item || held(s, item)) continue;
        const unstrung = s.inventory.some(i => exactName(item).test(i.name) && isUnwearableTwin(i));
        return unstrung
            ? `${item} in the inventory is unstrung (no Wield option) and none is worn`
            : `${item} is neither worn nor in the inventory`;
    }
    if (!p.finisher && finisherFor(p.target))
        return `${p.target} is finished by item (${finisherFor(p.target)?.item}): set \`finisher: true\``;
    if (p.finisher) {
        const fin = finisherFor(p.target);
        if (!fin) return `\`finisher\` has no item for ${p.target} (known: ${Object.keys(FINISHERS).join(', ')})`;
        if (!carried(s, fin.item)) return `${fin.item} (the finisher for ${p.target}) is not in the inventory`;
    }
    if (!s.player) return 'no player state';
    if (p.overFence && p.skill !== 'Ranged') return '`overFence` needs Ranged: only a bow reaches over a fence';
    if (p.skill === 'Ranged' && (!p.weapon || !p.ammo)) return 'Ranged needs `weapon` (a bow) and `ammo`';
    if (p.skill !== 'Magic' && !p.allowMaxed) {
        const xp = findSkill(s, p.skill)?.experience ?? 0;
        if (xp >= MAX_XP && skillNow(s, p) === p.skill)
            return `${p.skill} is level 99; pick an unmaxed skill (allowMaxed: true to override)`;
    }
    if (p.skill === 'Magic') {
        const refusal = refuseSpell(s, p);
        if (refusal) return refusal;
    }
    for (const name of p.prayers) {
        const i = prayerIndex(name) ?? 0;
        if (s.prayers.prayerLevel < (PRAYER_LEVELS[i] ?? 1))
            return `${name} needs Prayer ${PRAYER_LEVELS[i]}, the bot has ${s.prayers.prayerLevel}`;
    }
    if (p.prayers.length > 0 && s.prayers.prayerPoints <= 0) return 'no prayer points left for prayers';
    const seen = s.nearbyNpcs.filter(n => matches(n, p) && levelWanted(n, p));
    const lowest = Math.min(...seen.map(n => n.combatLevel));
    const limit = levelLimit(s, p);
    if (seen.length > 0 && lowest > limit)
        return `${targetLabel(p)} is level ${lowest}, above the limit ${limit} (combat ${s.player.combatLevel} + ${p.maxLevelGap}${sustained(s, p) ? '' : `, capped at ${NO_FOOD_MAX_NPC_LEVEL} without food`})`;
    const refusedArea = p.wilderness ? wildernessRefusal(s, p) : refuseArea(p.area);
    if (refusedArea) return refusedArea;
    // Warn only: a failed audit must not refuse a run.
    try {
        const bank = ctx.bank;
        const account = accountOf(s, bank ? n => bank.call(ctx, n) : null, id => questProgress(s, id) === 'done');
        ctx.memory.weapon ??= weaponOverStaff({ ...p, weapon: named }, account);
        ctx.memory.setupWarnings = auditSetup({ ...p, weapon: weaponOf(ctx) }, account);
    } catch (e) {
        rethrowIfCancelled(e);
        ctx.memory.setupWarnings = [];
        ctx.log(`setup audit failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    return null;
}
