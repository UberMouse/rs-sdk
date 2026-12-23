// The setup lint. A pure check of a combat phase's params against an account snapshot
// (levels, worn items, pack, bank) and the server's own data (lib/combat-data.ts), returning the faults a strong
// player would fix: armour that costs the style's accuracy, a better weapon or ammo held but unused, no protection
// prayer against what the target hits with, no offensive melee prayers, more food than a flicked fight needs. It
// only warns: a run goes on (`setupWarnings` in the RESULT, `plan-lint` warnings), a runner or the author reads them.
//
// Two kinds of account. A live one (`accountOf`, from a run's state and the bank record) knows its levels and what it
// holds, so every rule runs. A plan's (`PLAN_ACCOUNT`) knows nothing: only what the params name is checked, and the
// rules that depend on the account's levels are written as conditions ("with Prayer 43"), so a plan that fights a
// monster the prayers matter against is flagged whatever the account later holds.
import type { BotWorldState } from '../../sdk/types';
import type { CombatParams } from '../tasks/combat/params';
import {
    DEFAULT_ATTACK_RATE,
    defenceSum,
    itemData,
    itemsForSlot,
    npcAttack,
    prayerData,
    type HitStyle,
    type ItemData,
    type Slot,
} from './combat-data';
import { isUnwearableTwin } from './items';

/** The params of a combat phase the audit reads. */
export type SetupPhase = Pick<
    CombatParams,
    'skill' | 'target' | 'prayers' | 'flick' | 'food' | 'shield' | 'ammo' | 'wear'
> & {
    /** By name: what an intent means has been chosen. */
    weapon?: string;
};

export interface SetupAccount {
    /** Base levels by lower-case skill name; null when the account is not known (a plan's lint). */
    levels: Readonly<Record<string, number>> | null;
    /** Worn item names. */
    worn: readonly string[];
    inventory: readonly { name: string; count: number }[];
    /** The bank's count of an item by name; null when no bank has been seen. */
    bank: ((name: string) => number) | null;
    /** Whether the quest (id, lib/quests.ts) is done; undefined: not known, so a quest-gated item is not suggested. */
    questDone?: (id: string) => boolean;
}

export interface SetupWarning {
    /** What a plan or a runner branches on. */
    code: SetupCode;
    message: string;
    /** What to change. */
    fix: string;
}

const SETUP_CODES = [
    'slot-vs-style',
    'better-slot-item',
    'weapon-style',
    'better-weapon',
    'better-ammo',
    'no-protection-prayer',
    'no-offensive-prayer',
    'food-surplus',
    'style-at-99',
] as const;
export type SetupCode = (typeof SETUP_CODES)[number];

/** An NPC below this combat level is not worth praying against (cows, goblins): the prayer points cost more than the food. */
const PRAYER_MIN_NPC_LEVEL = 20;
/** A plan that does not know the account flags a protection prayer only for a target of at least this level (Prayer 37 to 43 is a level-40 account's). */
const STATIC_PRAYER_MIN_NPC_LEVEL = 40;
/** A flicked fight takes the hits the prayer does not stop; this many food is plenty for one trip. */
export const FLICKED_FOOD_MAX = 6;
/** A candidate melee weapon must beat the worn one's (attack plus strength) per tick by more than this (a small edge is noise; 3 points at the usual rate of 4). */
const WEAPON_MARGIN = 3 / DEFAULT_ATTACK_RATE;
/** A better ammo is suggested only when this many are held (a stack of 10 is not a setup). */
const MIN_AMMO_STACK = 100;

const PROTECT: Readonly<Record<HitStyle, string>> = {
    melee: 'Protect from Melee',
    ranged: 'Protect from Missiles',
    magic: 'Protect from Magic',
};
/** The offensive melee prayers, weakest first; their levels are read from prayers.dbrow (rev 291 has no ranged or magic ones). */
export const STRENGTH_PRAYERS = ['Burst of Strength', 'Superhuman Strength', 'Ultimate Strength'] as const;
export const ATTACK_PRAYERS = ['Clarity of Thought', 'Improved Reflexes', 'Incredible Reflexes'] as const;

/** The armour slots the rules compare (the weapon and ammo have their own rules). */
export const ARMOUR_SLOTS: readonly Slot[] = [
    'head',
    'cape',
    'neck',
    'body',
    'shield',
    'legs',
    'hands',
    'feet',
    'ring',
];

export const styleOf = (skill: SetupPhase['skill']): HitStyle =>
    skill === 'Ranged' ? 'ranged' : skill === 'Magic' ? 'magic' : 'melee';

/** The account of a plan's lint: nothing known. */
export const PLAN_ACCOUNT: SetupAccount = { levels: null, worn: [], inventory: [], bank: null };

/**
 * The account as a run's state shows it. `bank` is the run's record of the bank (`ctx.bank`), null when none was seen;
 * `questDone` reads the quest tab.
 */
export function accountOf(
    state: BotWorldState,
    bank: ((name: string) => number) | null,
    questDone?: (id: string) => boolean,
): SetupAccount {
    const levels: Record<string, number> = {};
    for (const s of state.skills) levels[s.name.toLowerCase()] = s.baseLevel;
    return {
        levels,
        worn: state.equipment.map(i => i.name),
        // an unstrung bow is not the bow its name says (nor in the bank record, lib/items.ts `bankName`)
        inventory: state.inventory.filter(i => !isUnwearableTwin(i)).map(i => ({ name: i.name, count: i.count })),
        bank,
        ...(questDone && { questDone }),
    };
}

/** How good an item is for the style: the accuracy and strength its hits get (armour carries only the bonus it costs or gives). */
function styleScore(i: ItemData, style: HitStyle): number {
    const b = i.bonus;
    if (style === 'ranged') return b.range + b.rangeStrength;
    if (style === 'magic') return b.magic;
    return Math.max(b.stab, b.slash, b.crush) + b.strength;
}
/** The bonus a negative of which costs the style accuracy: Range Attack for Ranged, Magic Attack for Magic. */
function accuracyBonus(i: ItemData, style: HitStyle): number {
    return style === 'ranged' ? i.bonus.range : style === 'magic' ? i.bonus.magic : 0;
}
const ACCURACY_LABEL: Record<HitStyle, string> = { ranged: 'Range Attack', magic: 'Magic Attack', melee: '' };

/** What the account holds of an item by name: pack plus bank (worn items are counted by the caller). */
function heldCount(a: SetupAccount, name: string): number {
    const lower = name.toLowerCase();
    const pack = a.inventory.filter(i => i.name.toLowerCase() === lower).reduce((n, i) => n + i.count, 0);
    return pack + (a.bank?.(name) ?? 0);
}

/** Whether the account can wear the item: every level it needs is met, and its quest done. Unknown levels: no. */
function wearable(a: SetupAccount, i: ItemData): boolean {
    if (!a.levels) return false;
    if (i.requires.some(r => (a.levels![r.skill] ?? 0) < r.level)) return false;
    return i.quests.every(q => a.questDone?.(q) === true);
}

/** The items of `slot` the account holds in the pack or the bank and can wear. */
function heldFor(a: SetupAccount, slot: Slot): ItemData[] {
    if (!a.levels) return [];
    return itemsForSlot(slot).filter(i => heldCount(a, i.name) > 0 && wearable(a, i));
}

/** What the phase puts on, by slot, over what is worn: the phase's named items replace what is in their slots. */
function effectiveWorn(phase: SetupPhase, a: SetupAccount): Map<Slot, ItemData> {
    const out = new Map<Slot, ItemData>();
    for (const name of a.worn) {
        const d = itemData(name);
        if (d?.slot) out.set(d.slot, d);
    }
    const named = [phase.weapon, phase.shield, phase.ammo, ...phase.wear];
    for (const name of named) {
        const d = name ? itemData(name) : undefined;
        if (d?.slot) out.set(d.slot, d);
        if (d?.twoHanded) out.delete('shield');
    }
    return out;
}

/** The slots the phase names an item for: its choice, so a better one in the bank is not a fault of the setup. */
function namedSlots(phase: SetupPhase): Set<Slot> {
    const out = new Set<Slot>();
    for (const name of [phase.shield, ...phase.wear]) {
        const slot = name ? itemData(name)?.slot : undefined;
        if (slot) out.add(slot);
    }
    return out;
}

const level = (a: SetupAccount, skill: string): number | undefined => a.levels?.[skill];

// ─── Rules ──────────────────────────────────────────────────────────────────

function slotRules(phase: SetupPhase, a: SetupAccount, worn: Map<Slot, ItemData>, out: SetupWarning[]): void {
    const style = styleOf(phase.skill);
    const exempt = namedSlots(phase);
    for (const slot of ARMOUR_SLOTS) {
        const cur = worn.get(slot);
        // a shield slot a two-handed weapon covers holds nothing
        if (slot === 'shield' && worn.get('weapon')?.twoHanded) continue;
        const best = heldFor(a, slot)
            .filter(c => c.name !== cur?.name)
            .map(c => ({ c, s: styleScore(c, style), d: defenceSum(c.bonus) }))
            .sort((x, y) => y.s - x.s || y.d - x.d)[0];
        const accuracy = cur ? accuracyBonus(cur, style) : 0;
        const label = ACCURACY_LABEL[style];
        if (cur && accuracy < 0) {
            const alt = best && accuracyBonus(best.c, style) > accuracy ? best.c : undefined;
            out.push({
                code: 'slot-vs-style',
                message: `${cur.name} (${slot}) has ${accuracy} ${label} while the phase trains ${phase.skill}`,
                fix: alt
                    ? `wear ${alt.name} (${accuracyBonus(alt, style) >= 0 ? '+' : ''}${accuracyBonus(alt, style)} ${label}) in the ${slot} slot`
                    : `wear a ${slot} item with no ${label} penalty (none is held)`,
            });
            continue;
        }
        if (exempt.has(slot) || !best) continue;
        const curScore = cur ? styleScore(cur, style) : 0;
        const curDef = cur ? defenceSum(cur.bonus) : 0;
        const beats = best.s > curScore || (best.s === curScore && best.d > curDef);
        if (!beats) continue;
        out.push({
            code: 'better-slot-item',
            message: cur
                ? `${best.c.name} is held and beats ${cur.name} in the ${slot} slot for ${phase.skill} (${best.s > curScore ? `${best.s} vs ${curScore} ${style} bonus` : `${best.d} vs ${curDef} defence`})`
                : `the ${slot} slot is empty while ${best.c.name} is held`,
            fix: `wear ${best.c.name}`,
        });
    }
}

const perTick = (i: ItemData | undefined, style: HitStyle) => (i ? styleScore(i, style) / i.attackRate : 0);

/** The held weapon that beats the worn one for the style, if any does. */
function betterWeapon(style: HitStyle, a: SetupAccount, worn: Map<Slot, ItemData>): ItemData | undefined {
    const cur = worn.get('weapon');
    const shield = worn.get('shield');
    const ammo = worn.get('ammo');
    const candidates = heldFor(a, 'weapon').filter(c => {
        if (c.name === cur?.name) return false;
        // a rune axe or pickaxe in the pack is a tool, not a weapon to switch to (unless a tool is what is wielded)
        if (c.skillingTool && !cur?.skillingTool) return false;
        if (c.twoHanded && shield && !cur?.twoHanded) return false;
        if (style === 'melee') return !isRangedWeapon(c) && Math.max(c.bonus.stab, c.bonus.slash, c.bonus.crush) > 0;
        if (style === 'ranged') return !!cur && c.category === cur.category && c.bonus.range > 0 && fitsAmmo(c, ammo);
        return c.bonus.magic > 0;
    });
    const margin = style === 'melee' ? WEAPON_MARGIN : 0;
    const better = candidates.sort((x, y) => perTick(y, style) - perTick(x, style))[0];
    const curScoreOk = !cur || (style === 'ranged' ? isRangedWeapon(cur) : style === 'magic' || !isRangedWeapon(cur));
    return better && curScoreOk && perTick(better, style) > perTick(cur, style) + margin ? better : undefined;
}

/**
 * The melee weapon in the pack to wield over a staff in hand (a Dramen staff left on after Zanaris): a melee run that
 * names no `weapon` would hit with the staff. Undefined when the staff is not in hand, the run asks for a weapon in
 * `wear`, or nothing carried beats it.
 */
export function weaponOverStaff(phase: SetupPhase, a: SetupAccount): string | undefined {
    if (styleOf(phase.skill) !== 'melee' || phase.weapon) return undefined;
    if (phase.wear.some(name => itemData(name)?.slot === 'weapon')) return undefined;
    const worn = effectiveWorn(phase, a);
    if (worn.get('weapon')?.category !== 'weapon_staff') return undefined;
    return betterWeapon('melee', { ...a, bank: null }, worn)?.name;
}

function weaponRules(phase: SetupPhase, a: SetupAccount, worn: Map<Slot, ItemData>, out: SetupWarning[]): void {
    const style = styleOf(phase.skill);
    const cur = worn.get('weapon');
    if (style === 'melee' && cur && isRangedWeapon(cur))
        out.push({
            code: 'weapon-style',
            message: `${cur.name} is a ranged weapon while the phase trains ${phase.skill}`,
            fix: 'wield a melee weapon (`weapon`)',
        });
    if (style === 'ranged' && cur && !isRangedWeapon(cur) && cur.bonus.range <= 0)
        out.push({
            code: 'weapon-style',
            message: `${cur.name} is not a ranged weapon while the phase trains Ranged`,
            fix: 'wield a bow or crossbow (`weapon`)',
        });
    if (!a.levels) return;

    const ammo = worn.get('ammo');
    const better = betterWeapon(style, a, worn);
    // per tick: a 2h sword's bonuses come every 7 ticks, a scimitar's every 4
    const scoreOf = (i?: ItemData) => perTick(i, style);
    if (better)
        out.push({
            code: 'better-weapon',
            message: `${better.name} is held and beats ${cur ? cur.name : 'the empty weapon slot'} for ${phase.skill} (${scoreOf(better).toFixed(1)} vs ${scoreOf(cur).toFixed(1)} per tick)`,
            fix: `set \`weapon: "${better.name}"\``,
        });

    // ammo: the best of the cur ammo's category the bow takes, held in numbers
    if (style !== 'ranged' || !ammo) return;
    const ammoBetter = itemsForSlot('ammo')
        .filter(
            c =>
                c.category === ammo.category &&
                c.name !== ammo.name &&
                c.bonus.rangeStrength > ammo.bonus.rangeStrength &&
                heldCount(a, c.name) >= MIN_AMMO_STACK &&
                wearable(a, c) &&
                (c.tier === undefined || cur?.tier === undefined || c.tier <= cur.tier),
        )
        .sort((x, y) => y.bonus.rangeStrength - x.bonus.rangeStrength)[0];
    if (ammoBetter)
        out.push({
            code: 'better-ammo',
            message: `${heldCount(a, ammoBetter.name)} ${ammoBetter.name} are held and beat ${ammo.name} (+${ammoBetter.bonus.rangeStrength} vs +${ammo.bonus.rangeStrength} Range Strength)`,
            fix: `set \`ammo: "${ammoBetter.name}"\``,
        });
}

const isRangedWeapon = (i?: ItemData) => i?.category === 'weapon_bow' || i?.category === 'weapon_crossbow';

/** Whether a bow takes the ammo worn: the arrow's tier is at most the bow's, and an unknown ammo is taken. */
function fitsAmmo(bow: ItemData, ammo?: ItemData): boolean {
    return !ammo || ammo.tier === undefined || bow.tier === undefined || ammo.tier <= bow.tier;
}

/** Whether the prayer exists and the account's Prayer level allows it (a plan's account, with no level known, allows any). */
function allowedPrayer(a: SetupAccount, name: string): boolean {
    const data = prayerData(name);
    if (!data) return false;
    const lvl = level(a, 'prayer');
    return lvl === undefined || lvl >= data.level;
}

function prayerRules(phase: SetupPhase, a: SetupAccount, out: SetupWarning[]): void {
    const target = npcAttack(phase.target);
    if (!target.known) return;
    const known = a.levels !== null;
    const minLevel = known ? PRAYER_MIN_NPC_LEVEL : STATIC_PRAYER_MIN_NPC_LEVEL;
    const on = new Set(phase.prayers.map(p => p.trim().toLowerCase()));
    const when = (name: string) => (known ? '' : ` (needs Prayer ${prayerData(name)?.level})`);

    // protection is worth the points against anything hitting at minLevel or above (a flick makes it free)
    if (target.level >= minLevel && target.styles.length > 0) {
        const covers = target.styles.some(s => on.has(PROTECT[s].toLowerCase()));
        const usable = target.styles.filter(s => allowedPrayer(a, PROTECT[s]));
        if (!covers && usable.length > 0) {
            const wanted = PROTECT[usable[0]!];
            out.push({
                code: 'no-protection-prayer',
                message: `${phase.target} (combat ${target.level}) hits in ${target.styles.join(' and ')}; ${wanted}${when(wanted)} is not in \`prayers\`${phase.prayers.length ? ` (${phase.prayers.join(', ')})` : ''}`,
                fix: `add "${wanted}" to \`prayers\` and \`flick: "${wanted}"\` so it costs no points`,
            });
        }
    }

    // offensive melee prayers
    if (styleOf(phase.skill) !== 'melee' || target.level < minLevel) return;
    const missing: string[] = [];
    let heldGroups = 0;
    for (const group of [STRENGTH_PRAYERS, ATTACK_PRAYERS]) {
        const best = group.toReversed().find(n => allowedPrayer(a, n));
        if (!best) continue;
        const bestLevel = prayerData(best)!.level;
        const held = group.some(n => on.has(n.toLowerCase()) && (prayerData(n)?.level ?? 0) >= bestLevel);
        if (held) heldGroups++;
        else missing.push(best);
    }
    // the flick takes 2 prayers (a third lands a tick late): a protection prayer on takes one slot, so only the
    // offensive prayers that still fit are asked for
    const protectionOn = Object.values(PROTECT).some(n => on.has(n.toLowerCase()));
    missing.splice(Math.max(0, (protectionOn ? 1 : 2) - heldGroups));
    if (missing.length > 0)
        out.push({
            code: 'no-offensive-prayer',
            message: `${phase.target} (combat ${target.level}) is fought with ${missing.map(n => `${n}${when(n)}`).join(' and ')} off`,
            fix: `add "${missing[0]}" to \`prayers\` (every prayer there is flicked with \`flick\`, at most 2: the protection prayer plus one offensive prayer)`,
        });
}

const MELEE_SKILLS = ['Attack', 'Strength', 'Defence'] as const;

/**
 * The melee style a skill trains is its own (Attack accurate, Strength aggressive, Defence defensive). Once Attack or
 * Defence is 99 (needs the account: a plan's lint cannot know it) its XP is wasted and the style is not the one with the
 * highest max hit. The fix is to train the lowest melee skill below 99, or with all three at 99 the aggressive style
 * (Strength, with `allowMaxed`), which has the highest max hit.
 */
function styleRules(phase: SetupPhase, a: SetupAccount, out: SetupWarning[]): void {
    if (phase.skill !== 'Attack' && phase.skill !== 'Defence') return;
    const levelOf = (s: string) => level(a, s.toLowerCase()) ?? 0;
    if (levelOf(phase.skill) < 99) return;
    const lowest = MELEE_SKILLS.filter(s => levelOf(s) < 99).sort((x, y) => levelOf(x) - levelOf(y))[0];
    out.push({
        code: 'style-at-99',
        message: `${phase.skill} is 99 and trains the ${phase.skill === 'Attack' ? 'accurate' : 'defensive'} style, not the highest max hit`,
        fix: lowest
            ? `set \`skill: "${lowest}"\` (${lowest} is ${levelOf(lowest)}, the lowest melee skill below 99)`
            : 'set `skill: "Strength"` with `allowMaxed: true` (aggressive, the style with the highest max hit; all melee skills are 99)',
    });
}

function foodRules(phase: SetupPhase, a: SetupAccount, out: SetupWarning[]): void {
    if (!phase.flick || phase.food.length === 0) return;
    const target = npcAttack(phase.target);
    const style = (Object.keys(PROTECT) as HitStyle[]).find(
        s => PROTECT[s].toLowerCase() === phase.flick!.toLowerCase(),
    );
    // only a flick that stops every hit of the target makes food a spare
    if (!style || !target.known || target.unprotectable || target.styles.some(s => s !== style)) return;
    const carried = phase.food.reduce((n, f) => n + heldCount({ ...a, bank: null }, f), 0);
    if (carried > FLICKED_FOOD_MAX)
        out.push({
            code: 'food-surplus',
            message: `${carried} food carried while ${phase.flick} flicked stops every hit of ${phase.target}; ${FLICKED_FOOD_MAX} cover the hits that land`,
            fix: `carry ${FLICKED_FOOD_MAX} food and lower the food minimum the plan keeps (a Slayer spot's \`food.min\` and \`food.take\`) with it`,
        });
}

/** Every setup fault of a combat phase for the account, in a fixed order; empty when the setup is what a strong player would run. */
export function auditSetup(phase: SetupPhase, account: SetupAccount): SetupWarning[] {
    const out: SetupWarning[] = [];
    const worn = effectiveWorn(phase, account);
    slotRules(phase, account, worn, out);
    weaponRules(phase, account, worn, out);
    styleRules(phase, account, out);
    prayerRules(phase, account, out);
    foodRules(phase, account, out);
    return out;
}

/** A warning as one line, for a log, `plan-lint` and a RESULT's `warnings`. */
export const formatSetupWarning = (w: SetupWarning): string => `setup ${w.code}: ${w.message}: ${w.fix}`;
