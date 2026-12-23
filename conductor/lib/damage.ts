// Expected damage per tick of a whole melee or ranged set against one NPC: weapon, style, worn bonuses, boosts,
// prayers, the special attack and the ticks lost between two kills. The formulas are wiki/world/model/combat.ts's
// (each cites its script); this file puts a player's set together, adds what a kill costs beyond its swings, and
// adds the kills up over the tasks Chaeldar hands out from one Slayer level to another.
// `bun conductor/tools/damage.ts` prints the tables. Everything is a model: what the fights lose to walking and
// timing comes in as `switchTicks` and `missShare`, read off recordings.
import {
    combatRoll,
    effectiveLevel,
    hitChance,
    maxHit,
    MELEE_STYLE_BONUS,
    RANGED_STYLE_BONUS,
    swingDamage,
    type MeleeStyle,
    type RangedStyle,
    type Swing,
} from '../../wiki/world/model/combat';
import { readGameData } from '../../wiki/world/model/families/index';
import { readNpcCombat, type DamageType, type NpcCombat, type NpcCombats } from '../../wiki/world/model/npcs';
import { itemData, type ItemData } from './combat-data';
import { xpForLevel } from './xp';

/** A special attack that replaces a swing (skill_combat/scripts/player/specs/scripts/pvm_*.rs2). */
export interface Special {
    /** `sa_energy` of the obj, of 1000. */
    energy: number;
    /** Hits it makes in the one attack. */
    hits: number;
    /** Percent of the max hit and of the attack roll. */
    damage: number;
    accuracy: number;
    /** The defence rolled against, whatever the style. */
    against: DamageType;
}
/** The specials worth a look, by obj. Energy comes back 100 every 50 ticks (`sa_regen_*`, combat.constant), 2 a tick. */
export const SPECIALS: Readonly<Record<string, Special>> = {
    dragon_dagger: { energy: 250, hits: 2, damage: 115, accuracy: 115, against: 'slash' },
    dragon_dagger_p: { energy: 250, hits: 2, damage: 115, accuracy: 115, against: 'slash' },
    dragon_longsword: { energy: 250, hits: 1, damage: 125, accuracy: 100, against: 'slash' },
    dragon_mace: { energy: 250, hits: 1, damage: 150, accuracy: 125, against: 'crush' },
    granite_maul: { energy: 500, hits: 1, damage: 100, accuracy: 100, against: 'crush' },
};
export const ENERGY_PER_TICK = 2;

/** Current levels and the prayers' percentages (100 none, 105, 110, 115). */
export interface Boosts {
    attack: number;
    strength: number;
    ranged: number;
    attackPrayer: number;
    strengthPrayer: number;
}

export interface GearSet {
    name: string;
    weapon: string;
    /** `ranged` styles go with a bow or a thrown weapon. */
    style: MeleeStyle | RangedStyle;
    type: DamageType;
    /** Everything else worn, by display name; ammunition included. */
    worn: string[];
    boosts: Boosts;
    /** A weapon swapped in for its special whenever the energy is back; the main weapon's own name for its own. */
    special?: string;
    /** The weapon (and the special's) is poisoned: `simulate` counts it, `kill` does not. */
    poison?: boolean;
}

const item = (name: string): ItemData => {
    const d = itemData(name);
    if (!d) throw new Error(`no item ${name}`);
    return d;
};
const RANGED: readonly string[] = Object.keys(RANGED_STYLE_BONUS).filter(s => s !== 'accurate');
const isRanged = (set: GearSet) => set.type === 'ranged' || RANGED.includes(set.style);

const scale = (n: number, pct: number) => Math.trunc((n * pct) / 100);

/** The swing one weapon of the set makes at `npc`, with a special's multipliers when given. */
export function swingOf(set: GearSet, npc: NpcCombat, weapon = set.weapon, spec?: Special): Swing & { rate: number } {
    const w = item(weapon);
    // a two-handed weapon has no room for the shield
    const worn = set.worn.map(item).filter(i => !(w.twoHanded && i.slot === 'shield'));
    const sum = (b: keyof ItemData['bonus']) => [w, ...worn].reduce((n, i) => n + i.bonus[b], 0);
    const b = set.boosts;
    const defence = (type: DamageType) => combatRoll(npc.levels.defence + 9, npc.defenceBonus[type]);
    if (isRanged(set)) {
        const style = RANGED_STYLE_BONUS[set.style as RangedStyle];
        const eff = effectiveLevel(b.ranged, style.ranged);
        return {
            hit: hitChance(combatRoll(eff, sum('range')), defence('ranged')),
            max: Math.min(maxHit(eff, sum('rangeStrength')), npc.maxDealt),
            rate: w.attackRate - (set.style === 'rapid' ? 1 : 0),
        };
    }
    const style = MELEE_STYLE_BONUS[set.style as MeleeStyle];
    // a dagger brought in for its special stabs; its own aggressive style
    const type: DamageType = weapon === set.weapon ? set.type : w.category === 'weapon_stab' ? 'stab' : 'crush';
    const attack = combatRoll(effectiveLevel(b.attack, style.attack, b.attackPrayer), sum(type as 'stab'));
    const max = maxHit(effectiveLevel(b.strength, style.strength, b.strengthPrayer), sum('strength'));
    return {
        hit: hitChance(scale(attack, spec?.accuracy ?? 100), defence(spec?.against ?? type)),
        max: Math.min(scale(max, spec?.damage ?? 100), npc.maxDealt),
        rate: w.attackRate,
    };
}

/** What a fight loses beside its swings, off the recordings. */
export interface Losses {
    /** Ticks from a killing swing to the first swing at the next monster, were the weapon always ready. */
    switchTicks: number;
    /** Share of the swing times that pass without a swing (a late click, an eaten fish's delay). */
    missShare: number;
}
export const NO_LOSS: Losses = { switchTicks: 0, missShare: 0 };

export interface Kill {
    hit: number;
    max: number;
    rate: number;
    /** Expected swings, specials counted as one. */
    swings: number;
    /** Ticks from one kill to the next, respawns and walks beyond `switchTicks` not counted. */
    ticks: number;
    /** Hitpoints a tick over those ticks: ten times this is the Slayer XP a tick. */
    perTick: number;
}

/** Expected swings from each HP down to 0, index 0..hp. */
function swingsTable(swing: Swing, hp: number): number[] {
    const damaging = (swing.hit * swing.max) / (swing.max + 1);
    if (!(damaging > 0)) return Array.from({ length: hp + 1 }, (_, h) => (h === 0 ? 0 : Infinity));
    const v = [0];
    for (let h = 1; h <= hp; h++) {
        const p = swingDamage(swing, h);
        let sum = 1;
        for (let d = 1; d < p.length; d++) sum += p[d]! * v[h - d]!;
        v.push(sum / damaging);
    }
    return v;
}

/**
 * One kill of `npc`. The special opens the fight as often as the energy allows (`energy / 2` ticks apart), so its share
 * of the kills is found by iterating on the kill's own length. A swap costs no tick (`swapTicks` says otherwise).
 */
export function kill(set: GearSet, npc: NpcCombat, losses: Losses = NO_LOSS, swapTicks = 0): Kill {
    const hp = npc.levels.hitpoints;
    const main = swingOf(set, npc);
    const v = swingsTable(main, hp);
    const length = (swings: number, extra = 0) =>
        ((swings - 1) * main.rate + extra) / (1 - losses.missShare) + Math.max(main.rate, losses.switchTicks);
    const plain = length(v[hp]!);
    let ticks = plain;
    let swings = v[hp]!;
    const spec = set.special ? SPECIALS[item(set.special).config] : undefined;
    if (set.special && spec) {
        const s = swingOf(set, npc, set.special, spec);
        // HP left after the special's hits
        let left = [1];
        for (let i = 0; i < spec.hits; i++) {
            const next: number[] = [];
            left.forEach((p, dealt) =>
                swingDamage(s, hp - dealt).forEach((q, d) => (next[dealt + d] = (next[dealt + d] ?? 0) + p * q)),
            );
            left = Array.from(next, x => x ?? 0);
        }
        const after = left.reduce((n, p, dealt) => n + p * v[hp - dealt]!, 0);
        const withSpec = length(after + 1, s.rate - main.rate + swapTicks);
        const every = spec.energy / ENERGY_PER_TICK;
        // fixed point: one special each `every` ticks, never more than one a kill's opening
        for (let i = 0; i < 50; i++) {
            const share = Math.min(1, ticks / every);
            ticks = share * withSpec + (1 - share) * plain;
            swings = share * (after + 1) + (1 - share) * v[hp]!;
        }
    }
    return { hit: main.hit, max: main.max, rate: main.rate, swings, ticks, perTick: hp / ticks };
}

/** Longer than any energy takes to come back: the special is ready at every kill. */
const RESTED: Losses = { switchTicks: 1000 / ENERGY_PER_TICK, missShare: 0 };
/**
 * Ticks a kill takes with `weapon` and what else is `worn`, no prayer, the weapon's own special counted (a fight that
 * leaves the special off is 1 to 3% slower with a Dragon dagger than this says): from one kill to the next with no wait between them, or `rested` from the first swing to the last with the special ready every time, as
 * against an npc that is fought once or is slow to come back.
 */
export function ticksToKill(
    weapon: { name: string; style: MeleeStyle; type: DamageType },
    npc: NpcCombat,
    levels: { attack: number; strength: number },
    rested = false,
    worn: string[] = [],
): number {
    const set: GearSet = {
        ...weapon,
        weapon: weapon.name,
        worn,
        boosts: { ...levels, ranged: 1, attackPrayer: 100, strengthPrayer: 100 },
        ...(SPECIALS[item(weapon.name).config] && { special: weapon.name }),
    };
    return rested ? kill(set, npc, RESTED).ticks - RESTED.switchTicks : kill(set, npc).ticks;
}

/** Severity of a poisoned weapon's poison, and the ticks between two of its hits (weapon configs, npc_poison.rs2). */
const POISON_SEVERITY = 20;
const POISON_TICKS = 30;

/**
 * The same fights played out swing by swing over `kills` monsters, with what `kill` leaves out: poison, and a special
 * that finds the energy back in the middle of a fight. `random` returns 0..1. Ticks a kill, as `Kill.ticks`.
 */
export function simulate(set: GearSet, npc: NpcCombat, kills: number, losses: Losses = NO_LOSS, random = Math.random) {
    const main = swingOf(set, npc);
    const spec = set.special ? SPECIALS[item(set.special).config] : undefined;
    const extra = set.special && spec ? swingOf(set, npc, set.special, spec) : undefined;
    const roll = (s: Swing) => (random() < s.hit ? Math.floor(random() * (s.max + 1)) : 0);
    let clock = 0;
    let energy = 1000;
    let energyAt = 0;
    for (let k = 0; k < kills; k++) {
        let hp = npc.levels.hitpoints;
        let severity = 0;
        let poisonAt = Infinity;
        for (;;) {
            // poison falling due before this swing
            while (hp > 0 && poisonAt <= clock) {
                severity--;
                if (severity <= 0) {
                    poisonAt = Infinity;
                    break;
                }
                hp -= Math.trunc((severity + 4) / 5);
                if (hp <= 0) clock = poisonAt;
                poisonAt += POISON_TICKS;
            }
            if (hp <= 0) break;
            energy = Math.min(1000, energy + (clock - energyAt) * ENERGY_PER_TICK);
            energyAt = clock;
            const special = extra !== undefined && spec !== undefined && energy >= spec.energy;
            if (special) energy -= spec.energy;
            const s = special ? extra : main;
            for (let i = 0; i < (special ? spec.hits : 1) && hp > 0; i++) {
                const d = roll(s);
                hp -= d;
                // 1 hit in 4 that hurts; a stronger poison replaces a weaker one and starts its timer again
                if (set.poison && d > 0 && random() < 0.25 && POISON_SEVERITY > severity) {
                    severity = POISON_SEVERITY;
                    poisonAt = clock + POISON_TICKS;
                }
            }
            clock += s.rate;
            if (hp <= 0) {
                clock += Math.max(0, losses.switchTicks - s.rate);
                break;
            }
        }
    }
    return clock / kills;
}

let combats: NpcCombats | undefined;
/** An npc's combat config, by its config name. */
export const npc = (config: string): NpcCombat => (combats ??= readNpcCombat(readGameData()))(config);

// ─── Chaeldar's tasks ───────────────────────────────────────────────────────

/** A task of Chaeldar's list in its order (slayer_master_tasks.dbrow), as the plan fights it. */
export interface Task {
    key: string;
    weight: number;
    /** Slayer level it needs (slayer_req.enum). */
    slayer: number;
    /** The config fought; absent: rerolled at Turael. */
    npc?: string;
    kills: number;
    /** The task's own weapon, whatever the set (a leaf-bladed spear, two-handed). */
    weapon?: string;
}
const t = (key: string, weight: number, slayer: number, config?: string, weapon?: string, kills = 70): Task => ({
    key,
    weight,
    slayer,
    kills,
    ...(config && { npc: config }),
    ...(weapon && { weapon }),
});
/** Without Horror from the Deep, Regicide and Legends' Quest: dagannoths, elves and shadow warriors are never assigned. */
export const CHAELDAR: readonly Task[] = [
    t('fire giants', 12, 1, 'firegiant'),
    t('bronze dragons', 11, 1, undefined, undefined, 15),
    t('trolls', 11, 1),
    t('hellhounds', 9, 1, 'hellhound'),
    t('lesser demons', 9, 1, 'lesser_demon'),
    t('blue dragons', 8, 1, 'babybluedragon'),
    t('basilisks', 7, 40, 'slayer_basilisk'),
    t('pyrefiends', 6, 30, 'slayer_pyrefiend_1'),
    t('cave crawlers', 5, 10, 'slayer_cave_crawler_1'),
    t('cockatrice', 8, 25, 'slayer_cockatrice'),
    t('crawling hands', 6, 5, 'slayer_crawling_hand_1'),
    t('abyssal demons', 12, 85),
    t('iron dragons', 12, 1, undefined, undefined, 70),
    t('kurask', 12, 70, 'slayer_kursk_1', 'Leaf-bladed spear'),
    t('nechryael', 12, 80),
    t('gargoyles', 11, 75),
    t('kalphite', 11, 1, 'kalphite_worker'),
    t('black demons', 10, 1, 'black_demon'),
    t('jellies', 10, 52, 'slayer_jelly_1'),
    t('turoth', 10, 55, 'slayer_turoth', 'Leaf-bladed spear'),
    t('greater demons', 9, 1, 'greater_demon'),
    t('steel dragons', 9, 1, undefined, undefined, 15),
    t('aberrant specters', 8, 60, 'slayer_abberant_spectre_1'),
    t('bloodveld', 8, 50, 'slayer_bloodveld'),
    t('infernal mages', 7, 45, 'slayer_infernal_mage_1'),
    t('banshees', 5, 15, 'slayer_banshee_1'),
    t('rockslugs', 5, 20),
];

/** The chance of each task at a Slayer level: her list is walked in order, each task taken with 1/weight, again from the top when none was (slayer_task.rs2 `generate_slayer_task`). */
export function taskChances(level: number, tasks: readonly Task[] = CHAELDAR): Map<string, number> {
    const open = tasks.filter(x => x.slayer <= level);
    let left = 1;
    const once = open.map(x => {
        const p = left / x.weight;
        left -= p;
        return [x.key, p] as const;
    });
    return new Map(once.map(([k, p]) => [k, p / (1 - left)]));
}

export interface Block {
    /** Ticks fighting from Slayer `from` to 99, and the tasks' own ticks with them. */
    fight: number;
    /** Slayer XP a tick while fighting. */
    xpPerTick: number;
    byTask: Map<string, { xp: number; ticks: number; xpPerTick: number }>;
}

/**
 * The fights from one Slayer level to another with `set`, each task's share of the XP by `taskChances`. Rerolled tasks
 * pay nothing here. `setFor` may change the set by task (a spear, a bow for one kind).
 */
export function slayerBlock(
    set: GearSet,
    losses: Losses,
    { from = 1, to = 99, setFor = (_: Task, s: GearSet) => s } = {},
): Block {
    const byTask = new Map<string, { xp: number; ticks: number; xpPerTick: number }>();
    const rate = new Map<string, Kill>();
    let fight = 0;
    let total = 0;
    for (let level = from; level < to; level++) {
        const need = xpForLevel(level + 1) - xpForLevel(level);
        const chances = taskChances(level);
        const fought = CHAELDAR.filter(x => x.npc && x.slayer <= level);
        const xpOf = (x: Task) => (chances.get(x.key) ?? 0) * x.kills * npc(x.npc!).levels.hitpoints * 10;
        const sum = fought.reduce((n, x) => n + xpOf(x), 0);
        for (const x of fought) {
            const xp = (need * xpOf(x)) / sum;
            let k = rate.get(x.key);
            if (!k) {
                const own = setFor(x, x.weapon ? spearSet(set, x.weapon) : set);
                rate.set(x.key, (k = kill(own, npc(x.npc!), losses)));
            }
            const ticks = xp / (10 * k.perTick);
            const row = byTask.get(x.key) ?? { xp: 0, ticks: 0, xpPerTick: 10 * k.perTick };
            byTask.set(x.key, { ...row, xp: row.xp + xp, ticks: row.ticks + ticks });
            fight += ticks;
            total += xp;
        }
    }
    return { fight, xpPerTick: total / fight, byTask };
}

/** The set with a task's own weapon: a spear has no aggressive style, only controlled (weapon_spear_table), and no shield. */
const spearSet = (set: GearSet, weapon: string): GearSet => {
    const { special: _, poison: __, ...rest } = set;
    return { ...rest, weapon, style: 'controlled', type: 'stab' };
};
