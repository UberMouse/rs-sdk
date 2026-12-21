// The melee combat formulas (phase 4 survey §1.1-§1.3, §1.5-§1.7), as pure functions of levels, bonuses and NPC
// stats: the effective levels, the attack and defence rolls, the hit chance, the max hit, a swing's damage, the
// swings to a kill and the XP a kill pays. Paths are under server/content/scripts/ unless they name the engine.
// Integer steps truncate where the scripts' calc and scale do. The game data (NPC stats and params, worn bonuses)
// reaches these from the readers; the hit chance is not statRandomChance (roll.ts), a skilling roll.
import { readFileSync } from 'fs';
import { join } from 'path';
import { SCRIPTS } from '../paths';
import { blocks } from '../sources/triggers';
import { SKILLS, type Skill } from './server';

/** A melee damage style, by its `^style_melee_*` constant. */
export type MeleeStyle = 'accurate' | 'aggressive' | 'defensive' | 'controlled';

/** Each melee style's attack, strength and defence bonus: skill_combat/scripts/combat.rs2:52-58. */
export const MELEE_STYLE_BONUS: Record<MeleeStyle, { attack: number; strength: number; defence: number }> = {
    accurate: { attack: 3, strength: 0, defence: 0 },
    aggressive: { attack: 0, strength: 3, defence: 0 },
    defensive: { attack: 0, strength: 0, defence: 3 },
    controlled: { attack: 1, strength: 1, defence: 1 },
};

/** A ranged damage style, by its `^style_ranged_*` constant. */
export type RangedStyle = 'accurate' | 'rapid' | 'longrange';

/**
 * Each ranged style's bonus to the effective ranged level and to the effective defence: combat.rs2
 * `combat_get_damagestyle_bonuses` (accurate +3 ranged, longrange +3 defence, rapid none). Rapid also shortens the swing
 * by a tick (player_ranged.rs2:19-21).
 */
export const RANGED_STYLE_BONUS: Record<RangedStyle, { ranged: number; defence: number }> = {
    accurate: { ranged: 3, defence: 0 },
    rapid: { ranged: 0, defence: 0 },
    longrange: { ranged: 0, defence: 3 },
};

/** The proc that pays each damage style its XP. */
export const XP_SOURCE = { file: 'skill_combat/scripts/combat.rs2', proc: '[proc,give_combat_experience]' };

/**
 * The skills each damage style trains, by its `^style_<kind>_<style>` constant: the `stat_advance(<skill>, ...)` lines
 * under each `case` of the last `switch_int($damagestyle)` in give_combat_experience, the one off Tutorial Island
 * (combat.rs2:145-167). Hitpoints, which every style pays after the switch (:167), is not listed. Throws naming the
 * file and line when the proc or its switch is missing, or a stat_advance names no skill.
 */
export function readStyleSkills(text: string): Map<string, Skill[]> {
    const proc = blocks(XP_SOURCE.file, text).find(b => b.header === XP_SOURCE.proc);
    if (!proc) throw new Error(`${XP_SOURCE.file} has no ${XP_SOURCE.proc}`);
    const at = proc.body.lastIndexOf('switch_int($damagestyle)');
    if (at < 0) throw new Error(`${XP_SOURCE.file}:${proc.line}: no switch_int($damagestyle)`);
    const first = proc.line + proc.body.slice(0, at).split('\n').length;
    const out = new Map<string, Skill[]>();
    let current: string[] = [];
    for (const [i, raw] of proc.body.slice(at).split('\n').slice(1).entries()) {
        const line = raw.replace(/\/\/.*/, '');
        if (/^\s*\}\s*$/.test(line)) break;
        const c = line.match(/^\s*case (.+?) :/);
        if (c) {
            current = c[1] === 'default' ? [] : c[1]!.split(',').map(s => s.trim());
            for (const style of current) out.set(style, []);
        }
        const skill = line.match(/stat_advance\((\w+),/)?.[1];
        if (skill === undefined) continue;
        if (!(SKILLS as readonly string[]).includes(skill))
            throw new Error(`${XP_SOURCE.file}:${first + i}: stat_advance(${skill}) names no skill`);
        for (const style of current) out.get(style)!.push(skill as Skill);
    }
    return out;
}

/** Each damage style's trained skills, read from the content when the module loads. */
export const STYLE_SKILLS = readStyleSkills(readFileSync(join(SCRIPTS, XP_SOURCE.file), 'utf8'));

/**
 * A player's effective level: `~combat_effective_stat` (combat.rs2:4-5) is `scale(max(100, prayer), 100, level)`,
 * truncated, then +8 and the style's bonus (skill_combat/scripts/player/player_combat_stat.rs2:71-73). `level` is the
 * current (boosted) level (:37-41); `prayer` is the percentage a prayer gives (105, 110, 115; :214-230), 100 for none.
 */
export function effectiveLevel(level: number, styleBonus: number, prayer = 100): number {
    return Math.trunc((level * Math.max(100, prayer)) / 100) + 8 + styleBonus;
}

/**
 * An NPC's effective level: no prayer and a fixed +9 ("'style bonus' of 1" on the +8) for its attack, strength and
 * defence (skill_combat/scripts/npc/npc_combat_melee.rs2:5-6,14-15; npc_combat.rs2:334-335).
 */
export function npcEffectiveLevel(level: number): number {
    return level + 9;
}

/** An attack or defence roll, and the strength product a max hit is taken from: `~combat_stat` (combat.rs2:11-12). */
export function combatRoll(effective: number, bonus: number): number {
    return effective * (bonus + 64);
}

/**
 * The chance a swing hits: it hits when `randominc(attack) > randominc(defence)` (player_combat.rs2:55 for the player,
 * npc_combat_melee.rs2:27 for an NPC), each `randominc(n)` uniform on 0..n (engine
 * engine/script/handlers/NumberOps.ts:37-40). Summed over the defence draw: with A > D, 1 - (D+2)/(2(A+1)); else
 * A/(2(D+1)).
 */
export function hitChance(attackRoll: number, defenceRoll: number): number {
    const [a, d] = [attackRoll, defenceRoll];
    return a > d ? 1 - (d + 2) / (2 * (a + 1)) : a / (2 * (d + 1));
}

/**
 * The melee max hit: `~combat_maxhit(~combat_stat(eff_strength, strengthbonus))` (player_combat_stat.rs2:94,99 for the
 * player, npc_combat_melee.rs2:2-8 for an NPC), `(product + 320) / 640` truncated (combat.rs2:7-8).
 */
export function maxHit(effectiveStrength: number, strengthBonus: number): number {
    return Math.trunc((combatRoll(effectiveStrength, strengthBonus) + 320) / 640);
}

/** One attacker's swings at one defender: the chance a swing hits, and the max hit. */
export interface Swing {
    hit: number;
    max: number;
}

/**
 * The damage one swing deals with `remaining` HP left: a hit rolls `randominc(max)`, 0..max uniform, so a hit can
 * deal 0 (pvm_combat_damage.rs2:18, player_melee.rs2:21); a miss deals 0. The damage is capped at the remaining HP (player_melee.rs2:22), so every roll at or
 * past it lands on `remaining`. Entry k is the chance of k damage, for k in 0..min(max, remaining).
 */
export function swingDamage(swing: Swing, remaining: number): number[] {
    const each = swing.hit / (swing.max + 1);
    const top = Math.min(swing.max, remaining);
    const dist = Array.from({ length: top + 1 }, () => each);
    dist[0] = 1 - swing.hit + each;
    dist[top] = (dist[top] ?? 0) + each * (swing.max - top);
    return dist;
}

/**
 * The expected total of `perSwing(d)` over the swings that take an NPC from `hp` to 0, each swing's capped damage d
 * drawn from swingDamage. A DP over the remaining HP h: V(0) = 0 and, solving for the 0-damage swings that leave h
 * as it is, V(h) = (Σ_d P(d)·perSwing(d) + Σ_{d≥1} P(d)·V(h-d)) / (1 - P(0)). Infinity when no swing can damage (a hit
 * chance or max hit of 0).
 */
function perKill(swing: Swing, hp: number, perSwing: (damage: number) => number): number {
    // Every roll 1..max damages (a roll past the cap folds onto the cap), so the chance a swing damages is
    // hit*max/(max+1) whatever the remaining HP, without the cancellation of 1 - P(0) at a tiny hit chance.
    const damaging = (swing.hit * swing.max) / (swing.max + 1);
    if (!(damaging > 0)) return Infinity;
    const v = [0];
    for (let h = 1; h <= hp; h++) {
        let sum = 0;
        swingDamage(swing, h).forEach((p, d) => {
            sum += p * (perSwing(d) + (d > 0 ? (v[h - d] ?? 0) : 0));
        });
        v.push(sum / damaging);
    }
    return v[hp] ?? 0;
}

/** The expected swings to take an NPC from `hp` to 0 (swingDamage's distribution); Infinity when none can damage. */
export function expectedSwings(swing: Swing, hp: number): number {
    return perKill(swing, hp, () => 1);
}

/** Hitpoints' XP rate per 100 of damage*10, for every style (combat.rs2:168). */
const HITPOINTS_XP_RATE = 133;
/** The rate per 100 for accurate, aggressive and defensive melee and for accurate and rapid ranged, to the one skill the style trains (combat.rs2:146-151,154). */
const STYLE_XP_RATE = 400;
/** The rate per 100 for controlled melee, to each of Attack, Strength and Defence; written apart from Hitpoints' (combat.rs2:152-154). */
const CONTROLLED_XP_RATE = 133;
/** The rate per 100 for long range, to each of Ranged and Defence (combat.rs2:155-157), and for a normal spell to Magic (:158-159). */
const SPLIT_XP_RATE = 200;

/**
 * The XP, in the script's tenths before the XP_RATE multiplier (model/server.ts), one hit of `damage` pays at `rate`
 * per 100 (HITPOINTS_XP_RATE, STYLE_XP_RATE or CONTROLLED_XP_RATE above)
 * and the NPC's `combat_xp_multiplier` per 1000: `scale(mult, 1000, scale(rate, 100, damage*10))`, each scale
 * truncated (combat.rs2:90,147-168).
 */
function hitXp(damage: number, rate: number, multiplier: number): number {
    return Math.trunc((multiplier * Math.trunc((rate * damage * 10) / 100)) / 1000);
}

/**
 * The expected Hitpoints XP a kill pays, in tenths before XP_RATE: every hit pays `scale(133, 100, damage*10)`, so
 * trunc(13.3·d), whatever the style (combat.rs2:168), on the damage capped at the NPC's HP (player_melee.rs2:22-23).
 * `multiplier` is the NPC's `combat_xp_multiplier` param.
 */
export function hitpointsXpPerKill(swing: Swing, hp: number, multiplier: number): number {
    return perKill(swing, hp, d => hitXp(d, HITPOINTS_XP_RATE, multiplier));
}

/** A damage style's `^style_<kind>_<style>` constant, and the XP rate per 100 it pays each skill it trains. */
export type DamageStyle =
    | { kind: 'melee'; style: MeleeStyle }
    | { kind: 'ranged'; style: RangedStyle }
    | { kind: 'magic'; style: 'normal' };

function styleRate({ kind, style }: DamageStyle): number {
    if (kind === 'melee') return style === 'controlled' ? CONTROLLED_XP_RATE : STYLE_XP_RATE;
    if (kind === 'ranged') return style === 'longrange' ? SPLIT_XP_RATE : STYLE_XP_RATE;
    return SPLIT_XP_RATE;
}

/**
 * The expected XP a kill pays the skills a damage style trains, in tenths before XP_RATE (Hitpoints apart:
 * hitpointsXpPerKill): accurate, aggressive and defensive melee, and accurate and rapid ranged, pay
 * `scale(400, 100, damage*10)` to the one skill STYLE_SKILLS gives them; controlled pays `scale(133, 100, ...)` to
 * each of its three, long range and a normal spell `scale(200, 100, ...)` to each of theirs (combat.rs2:146-165).
 * With the capped damage summing to the NPC's HP, a single-skill style pays 40·hp at a multiplier of 1000, whatever
 * the accuracy.
 */
export function styleXpPerKill(
    style: MeleeStyle | DamageStyle,
    swing: Swing,
    hp: number,
    multiplier: number,
): Partial<Record<Skill, number>> {
    const s: DamageStyle = typeof style === 'string' ? { kind: 'melee', style } : style;
    const key = `^style_${s.kind}_${s.style}`;
    const skills = STYLE_SKILLS.get(key);
    if (!skills?.length) throw new Error(`${XP_SOURCE.file} gives ${key} no skill`);
    const each = perKill(swing, hp, d => hitXp(d, styleRate(s), multiplier));
    return Object.fromEntries(skills.map(sk => [sk, each]));
}

/** The base levels the combat level is taken from. */
export interface CombatLevels {
    attack: number;
    strength: number;
    defence: number;
    hitpoints: number;
    prayer: number;
    ranged: number;
    magic: number;
}

/**
 * The combat level (player/scripts/combat_level.rs2:1-10), from base levels: `10*(def + hp + prayer/2)` plus the
 * largest of `13*(att + str)`, `13*scale(3, 2, ranged)` and `13*scale(3, 2, magic)`, over 40, each division truncated.
 */
export function combatLevel(l: CombatLevels): number {
    const base = 10 * (l.defence + l.hitpoints + Math.trunc(l.prayer / 2));
    const melee = 13 * (l.attack + l.strength);
    const ranged = 13 * Math.trunc((3 * l.ranged) / 2);
    const magic = 13 * Math.trunc((3 * l.magic) / 2);
    return Math.trunc((base + Math.max(melee, ranged, magic)) / 40);
}
