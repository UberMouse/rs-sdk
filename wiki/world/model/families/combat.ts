// Killing an npc, one kill a success, by melee swing, ranged shot or combat spell: the player's swings
// (skill_combat/scripts/player/player_melee.rs2, player_ranged.rs2, player_magic.rs2), the
// npc's default melee AI hitting back (skill_combat/scripts/npc/npc_combat.rs2:1-4, npc_combat_melee.rs2), its death
// (npc_death.rs2) and respawn, and its drop table (sources/droptables.ts). Paths are under server/content/scripts/
// unless they name the engine (server/engine/src/engine). One bot fights: the hero of every kill, never out of a
// single-way lockout. Left out of the floor, as they only slow a kill or cut the damage taken: the npc's retreat
// (ActionModel.retreat) and its wandering off its spawn. An aggressive npc's swings before the player's first are a
// hazard, not modelled damage.
import { readDropTables, type DropTable, type DropTables } from '../../sources/droptables';
import type { Config } from '../../sources/configs';
import type { DbRow } from '../../sources/dbrows';
import type { Site, Tile, World } from '../../types';
import { cmp } from '../../util';
import {
    combatRoll,
    effectiveLevel,
    expectedSwings,
    hitChance,
    hitpointsXpPerKill,
    MELEE_STYLE_BONUS,
    RANGED_STYLE_BONUS,
    maxHit,
    npcEffectiveLevel,
    STYLE_SKILLS,
    styleXpPerKill,
    swingDamage,
    type MeleeStyle,
    type RangedStyle,
    type Swing,
} from '../combat';
import { ModelError, ProfileError, type ActionModel, type NpcHazard } from '../family';
import {
    readCombatStyles,
    readEquipment,
    type Bonus,
    type CombatStyle,
    type CombatStyles,
    type Equipments,
} from '../items';
import {
    huntsUpTo,
    readHuntModes,
    readNpcCombat,
    type DamageType,
    type HuntModes,
    type NpcCombat,
    type NpcCombats,
} from '../npcs';
import { paramValue } from '../params';
import { gearOf, readPrayers, type Gear, type Prayers, type Profile } from '../profile';
import { readDefault, type ServerDefault, type Skill } from '../server';
import {
    requireLevel,
    scaleByPlayercount,
    stringParams,
    targetFeatures,
    type FamilyFactory,
    type GameData,
} from './common';

/** What a kill is fought with: the swings of the weapon's style table, the bow or thrown weapon's shots, or a spell. */
export type CombatKind = CombatStyle['kind'];

/**
 * `npc`: the npc config (`giant`), omitted when the site has one kind of npc; `style`: the style fought in, which the
 * method resolves from the skill it trains: a melee style (`accurate`, `aggressive`, `defensive`, `controlled`), a
 * ranged one (`accurate`, `rapid`, `longrange`) or a spell's (`normal`); `kind`: `melee`, `ranged` or `magic`, which
 * the method takes from the worn weapon's style table (a bow's is ranged) and, when `spell` is set, from that; `spell`:
 * a combat spell by its `magic_spell_table` constant (`fire_strike`), cast by hand (a staff takes its element's rune
 * free) in place of the weapon's swings.
 */
export interface CombatParams {
    npc?: string;
    style: string;
    kind?: CombatKind;
    spell?: string;
}

/** The npc's death: `[proc,npc_death]`, which every death script runs before its drops. */
export const DEATH_SOURCE = 'skill_combat/scripts/npc/npc_death.rs2';

/**
 * Ticks from the killing swing to the npc's `npc_del`, when its drop lands. The swing queues the damage
 * (`npc_queue(2, $damage, 0)`, player_melee.rs2:40), which runs in the npc's turn the next tick (Npc.processQueue,
 * entity/Npc.ts:561-580; the npcs' turns come before the players', World.ts:414,425): +1. Its 0 HP queues the death
 * (`npc_queue(3, 0, 0)`, npc_combat.rs2:96) on the tail of the list being walked, which the walk does not reach
 * (datastruct/LinkList.ts:97-111 restores the cursor past the old tail): the next turn, +1. `npc_death` then waits
 * `npc_arrivedelay` (none for an npc that has not moved in two ticks, script/handlers/NpcOps.ts:580-593: one standing
 * in melee range) and `npc_delay(n)`, which resumes the script n + 1 turns on (NpcOps.ts:120-124, Npc.ts:112-117),
 * then `npc_del` (npc_death.rs2:24-25) and the drop's obj_add (npc_combat.rs2:99-104). So 2 + n + 1, from the one
 * `npc_delay(n)` line of `text` (npc_death.rs2:24, n = 1: 4 ticks).
 */
export function readDeathTicks(text: string): ServerDefault {
    const d = readDefault(DEATH_SOURCE, text, /^\s*npc_delay\((\d+)\);/);
    return { value: 2 + d.value + 1, at: d.at };
}

/**
 * The expected npc swings at the player during a kill that takes the player `swing`'s swings, `playerRate` ticks
 * apart, from `hp`. The first swing queues the retaliation (`~npc_retaliate(0)`, player_melee.rs2:39), which runs in
 * the npc's next turn, T0 + 1, and as the npc is not yet fighting sets `%npc_action_delay = map_clock + attackrate/2`
 * (npc_combat.rs2:16-24, `~npc_retal_ready` :318-322); later swings' retaliations find it fighting and change nothing.
 * Its attack waits on that delay (npc_combat.rs2:62) and each swing sets it `attackrate` on
 * (npc_combat_melee.rs2:28,32,39), so swing j comes at T0 + 1 + h + j * npcRate, h = trunc(npcRate / 2). The killing
 * swing at T0 + (S - 1) * playerRate takes the npc to 0 HP in its next turn, before that turn's attack (the queue runs
 * first, Npc.ts:179-181), and a melee npc at 0 HP deals nothing (npc_combat_melee.rs2:40-42); an npc swing in the
 * killing swing's own tick lands, as the npc's turn comes first. So swing j lands when (S - 1) * playerRate >= 1 + h
 * + j * npcRate, that is when S > ceil((1 + h + j * npcRate) / playerRate), and the expectation is the sum over j of
 * P(S > that). Infinity when no swing can damage the npc. A rate under 1 tick is a ModelError.
 */
export function npcSwingsPerKill(swing: Swing, hp: number, playerRate: number, npcRate: number): number {
    for (const [who, rate] of [
        ['player', playerRate],
        ['npc', npcRate],
    ] as const)
        if (!(rate >= 1)) throw new ModelError(`the ${who}'s attack rate ${rate} is under 1 tick`);
    const survival = swingSurvival(swing, hp);
    if (!survival) return Infinity;
    const h = Math.trunc(npcRate / 2);
    let sum = 0;
    for (let j = 0; ; j++) {
        const s = Math.ceil((1 + h + j * npcRate) / playerRate);
        if (s >= survival.length) return sum;
        sum += survival[s]!;
    }
}

/** P(S > s) below which the tail of the swings to a kill is dropped. */
const TAIL = 1e-12;
/** The most swings swingSurvival follows a kill for before it gives up (a ProfileError, not a cut tail). */
export const MAX_SWINGS = 100_000;
/** swingSurvival's tables by swing and HP, as a page asks for many profiles of one kill. */
const survivals = new Map<string, number[] | undefined>();

/**
 * P(S > s), the chance the npc is still alive after s swings, for s from 0 until it falls below TAIL; undefined when
 * no swing can damage (swingDamage's distribution, the HP left carried from swing to swing). A ProfileError when the
 * tail runs past MAX_SWINGS.
 */
function swingSurvival(swing: Swing, hp: number): number[] | undefined {
    const key = `${swing.hit} ${swing.max} ${hp}`;
    if (!survivals.has(key)) {
        if (survivals.size >= 1000) survivals.clear();
        survivals.set(key, survivalOf(swing, hp));
    }
    return survivals.get(key);
}

function survivalOf(swing: Swing, hp: number): number[] | undefined {
    if (!(swing.hit > 0 && swing.max >= 1)) return undefined;
    const dists = Array.from({ length: hp + 1 }, (_, h) => (h ? swingDamage(swing, h) : []));
    let alive: number[] = Array.from({ length: hp + 1 }, (_, h) => (h === hp ? 1 : 0));
    const out = [1];
    while (out[out.length - 1]! >= TAIL) {
        if (out.length > MAX_SWINGS)
            throw new ProfileError(
                `a kill of ${hp} HP at hit chance ${swing.hit}, max ${swing.max} runs past ${MAX_SWINGS} swings`,
            );
        const next = Array.from({ length: hp + 1 }, () => 0);
        for (let h = 1; h <= hp; h++) {
            if (!alive[h]) continue;
            dists[h]!.forEach((p, d) => {
                next[h - d]! += alive[h]! * p;
            });
        }
        next[0] = 0;
        alive = next;
        out.push(alive.reduce((a, b) => a + b, 0));
    }
    return out;
}

/**
 * Ticks of a kill's gap past the player's swing cooldown, as the mean over the spawns (`walks`: each spawn's run
 * ticks to its nearest other spawn), and the ticks a pickup of the drop adds to it. The next kill starts the tick after
 * the killing swing (its damage and XP show the kill that tick: player_melee.rs2:21-23): the click is read at the start
 * of T + 1 (World.ts:402) and a run of w ticks lands the op at T + max(1, w), as the op runs in the tick the walk
 * arrives (processInteraction tries the op after the move, entity/Player.ts:1343-1347); the swing waits for `%action_delay` (player_melee.rs2:8-11), so it comes at
 * T + max(attackRate, w), w at least 1. A pickup waits for the drop, `deathTicks` after the swing; the take is the
 * next tick's click, the step onto the npc's tile and `obj_takeitem` with no delay (player/scripts/pickup.rs2:1-16),
 * and the walk on is clicked the tick after: T + max(attackRate, deathTicks + 1 + w).
 */
export function killGaps(
    walks: readonly number[],
    attackRate: number,
    deathTicks: number,
): { free: number; pickup: number } {
    const mean = (f: (w: number) => number) => walks.reduce((t, w) => t + f(Math.max(1, w)), 0) / walks.length;
    return {
        free: mean(w => Math.max(attackRate, w) - attackRate),
        pickup: mean(w => Math.max(attackRate, deathTicks + 1 + w) - Math.max(attackRate, w)),
    };
}

/**
 * The npcs whose melee rolls take a special case, not modelled: the TBWT beast's accuracy (pvm_hit_roll.rs2:3-8)
 * and Count Draynor's garlic (pvm_combat_damage.rs2:28-30).
 */
const SPECIAL_NPCS = ['tbwt_beast', 'count_draynor'];
/** The Dagannoth Mother forms melee never hurts (pvm_combat_damage.rs2:25-27); her `_melee` form and the rest do take it. */
export const MELEE_IMMUNE_NPC = /^horror_dagganoth_(air|water|earth|fire|ranged)$/;
/**
 * The slayer categories only a leaf-bladed spear hurts in melee (`~slayer_needs_leafblade`, pvm_combat_damage.rs2:11-15,
 * :31-33).
 */
const LEAFBLADE_CATEGORIES = ['^slayer_kurask', '^slayer_turoth'];
const LEAFBLADE = 'slayer_leafbladed_spear';
/**
 * The npcs ranged and magic take a special case with, not modelled: the Dagannoth Mother's forms (each takes only some
 * styles and spells, pvm_combat_damage.rs2:23-27, 97-117), and the two whose spell damage a script sets (Salarin the
 * Twisted, Chronozon: pvm_combat_damage.rs2:119-127).
 */
const OTHER_SPECIAL_NPC = /^(horror_dagganoth_|salarin_the_twisted$|chronozon$)/;
/**
 * The Slayer level an npc's `slayer_category` needs for a hit to do damage (`~slayer_level_met`,
 * pvm_combat_damage.rs2:3-8: below it every hit deals 0); a category the slayer_req enum lacks needs none.
 */
function slayerLevel(category: string, enums: ReadonlyMap<string, Config> | undefined): number | undefined {
    if (category === 'null') return undefined;
    const table = enums?.get('slayer_req');
    if (!table) throw new ModelError('no slayer_req enum: the Slayer level an npc needs is unknown');
    const row = (table.val ?? []).find(v => v.slice(0, v.indexOf(',')) === category);
    return row === undefined ? undefined : Number(row.slice(row.indexOf(',') + 1));
}
/** Worn objs that change a melee roll against an npc with a param (pvm_hit_roll.rs2:10-12, pvm_combat_damage.rs2:34-39). */
const SPECIAL_WORN: [obj: string, npcParam: string][] = [
    ['crystalshard_necklace', 'undead'],
    ['silverlight', 'demonbane_vulnerable'],
];
/** The values those params are on with: `undead` is an int set to `^true`, `demonbane_vulnerable` a boolean. */
const TRUE = ['^true', '1', 'yes'];

/** The worn-bonus param a damage type attacks or defends with (player_combat_stat.rs2:83-92). */
const ATTACK_BONUS: Partial<Record<DamageType, Bonus>> = {
    stab: 'stabattack',
    slash: 'slashattack',
    crush: 'crushattack',
};
const DEFENCE_BONUS: Partial<Record<DamageType, Bonus>> = {
    stab: 'stabdefence',
    slash: 'slashdefence',
    crush: 'crushdefence',
    ranged: 'rangedefence',
};

/**
 * Legends' Quest counts as not complete: the jewel table reads `%legendsquest` (drop
 * tables/scripts/shared_droptables.rs2:68) and a Profile holds no quest state, so the drops are the smaller set.
 */
const DROP_VARPS = { legendsquest: 0 };

/** The readers a model takes from the game data, built on its first use (a test's GameData may lack their scripts). */
interface Readers {
    npcs: NpcCombats;
    equipment: Equipments;
    styles: CombatStyles;
    prayers: Prayers;
    drops: DropTables;
    deathTicks: number;
    hunts: HuntModes;
}

function readers(data: GameData): Readers {
    const death = data.scripts.find(([f]) => f === DEATH_SOURCE)?.[1];
    if (death === undefined) throw new ModelError(`no ${DEATH_SOURCE}`);
    return {
        npcs: readNpcCombat(data),
        equipment: readEquipment(data),
        styles: readCombatStyles(data),
        prayers: readPrayers(data),
        drops: readDropTables(data),
        deathTicks: readDeathTicks(death).value,
        hunts: readHuntModes(data.hunts ?? new Map()),
    };
}

/** The styles of each kind of fighting, as the `style` param names them. */
const STYLES: Record<CombatKind, readonly string[]> = {
    melee: Object.keys(MELEE_STYLE_BONUS),
    ranged: Object.keys(RANGED_STYLE_BONUS),
    magic: ['normal'],
};

/**
 * The most spawns of the npc a site may have: their pairs grow as its square (method.ts searches a walk for each),
 * and 64 holds the largest npc site in the index (58 rats).
 */
export const MAX_SPAWNS = 64;

/**
 * Each spawn's tile to every other's, in spawn order: the pairs `walks` asks method.ts to price. A ModelError past
 * MAX_SPAWNS. Every pair is priced, as no cheaper bound on a run picks the nearest spawn for certain.
 */
function pairsOf(tiles: Tile[]): { from: Tile; to: Tile }[] {
    if (tiles.length > MAX_SPAWNS)
        throw new ModelError(
            `${tiles.length} spawns of the npc: the walks between them past ${MAX_SPAWNS} are not priced`,
        );
    return tiles.flatMap((from, i) => tiles.flatMap((to, j) => (i === j ? [] : [{ from, to }])));
}

const paramsOf = (params: unknown) => stringParams(params, 'combat', ['npc', 'style', 'kind', 'spell']);

/** The site's spawns of the npc, whatever the style. */
const spawns = (site: Site, params: unknown, world: Pick<World, 'features'>) =>
    targetFeatures(site, world, 'npc', paramsOf(params).npc);

/**
 * The kind of fighting a record's params and gear ask for: `kind` if set, else magic for a `spell`, else the kind of
 * the weapon's style table (its first style's: a table is all melee or all ranged), melee for no weapon.
 */
function kindOf(p: { kind?: string; spell?: string }, weaponStyles: readonly CombatStyle[]): CombatKind {
    if (p.kind !== undefined && !Object.hasOwn(STYLES, p.kind)) throw new ModelError(`combat has no kind ${p.kind}`);
    if (p.spell !== undefined && p.kind !== undefined && p.kind !== 'magic')
        throw new ModelError(`combat casts a spell as kind magic, not ${p.kind}`);
    return (p.kind as CombatKind | undefined) ?? (p.spell !== undefined ? 'magic' : (weaponStyles[0]?.kind ?? 'melee'));
}

/** The params' style and the site's spawns of the npc. */
function target(site: Site, params: unknown, world: Pick<World, 'features'>) {
    const p = paramsOf(params);
    return { style: p.style, ...spawns(site, params, world) };
}

/** The player's side of a kill: its swings (or casts, or shots), their rate, the XP and supplies they pay or take. */
interface Fight {
    swing: Swing;
    /** Expected swings to a kill. */
    n: number;
    /** Ticks between swings. */
    rate: number;
    /** The style's bonus to the effective defence the npc's swings meet. */
    defence: number;
    /** The XP a kill pays by skill, in tenths. */
    xp: Partial<Record<Skill, number>>;
    consumes: { obj: string; count: number }[];
}

/** The weapon categories that fire the quiver's ammo, and the ammo category each takes (player_ranged.rs2:48-80). */
const AMMO_CATEGORY: Record<string, string> = { weapon_bow: 'arrows', weapon_crossbow: 'bolts' };
const OGRE_BOW = 'ogre_bow';
const OGRE_ARROWS = 'ogre_arrows';
/** The weapon categories thrown by hand: the weapon is its own ammo (player_ranged.rs2:9-12, 90). */
const THROWN = ['weapon_thrown', 'weapon_javelin'];
/** Broad arrows, the only ranged hit a turoth or kurask takes, from a bow (pvm_combat_damage.rs2:31-33). */
const BROAD_ARROWS = 'slayer_broad_arrows';
/** Magic Dart: the one spell a turoth or kurask takes, and the one whose max hit grows with the level. */
const MAGIC_DART = 'magic_dart';
/** Ticks between casts: `%action_delay = map_clock + 5` (player_magic.rs2:185), whatever the weapon. */
const MAGIC_CAST_TICKS = 5;

/** The player's melee swing: of the style's damage types (a weapon may list the style twice), the one that kills fastest. */
function meleeFight(npc: NpcCombat, profile: Profile, gear: Gear, style: MeleeStyle): Fight {
    const chosen = gear.styles.styles.filter(s => s.kind === 'melee' && s.style === style);
    if (!chosen.length)
        throw new ProfileError(`${gear.weapon?.obj ?? 'no weapon'} has no ${style} melee style (${gear.styles.table})`);
    const prayer = profile.prayers ?? {};
    const bonus = MELEE_STYLE_BONUS[style];
    // The player's swing (player_combat_stat.rs2:63-99). The damage roll is capped by the npc's max_dealt
    // (`~pvm_melee_maxhit`, pvm_combat_damage.rs2:41, player_melee.rs2:21).
    const max = Math.min(
        maxHit(effectiveLevel(profile.levels.strength, bonus.strength, prayer.strength), gear.bonuses.strengthbonus),
        npc.maxDealt,
    );
    const attack = effectiveLevel(profile.levels.attack, bonus.attack, prayer.attack);
    const hp = npc.levels.hitpoints;
    const swings = chosen.map(s => {
        const key = ATTACK_BONUS[s.damageType];
        if (!key) throw new ModelError(`a ${s.damageType} melee style is not modelled`);
        const npcDefence = combatRoll(npcEffectiveLevel(npc.levels.defence), npc.defenceBonus[s.damageType]);
        const swing: Swing = { hit: hitChance(combatRoll(attack, gear.bonuses[key]), npcDefence), max };
        return { swing, n: expectedSwings(swing, hp) };
    });
    const { swing, n } = swings.reduce((a, b) => (b.n < a.n ? b : a));
    if (!Number.isFinite(n))
        throw new ProfileError(
            `the profile's ${style} swing can't damage npc ${npc.npc} (hit ${swing.hit}, max ${max})`,
        );
    return {
        swing,
        n,
        rate: gear.attackRate,
        defence: bonus.defence,
        xp: styleXpPerKill(style, swing, hp, npc.xpMultiplier),
        consumes: [],
    };
}

export const combat: FamilyFactory = data => {
    let read: Readers | undefined;
    /** Drop tables by npc, worn objs and spawn tile, as a page asks for many profiles of one kill. */
    const drops = new Map<string, DropTable>();
    /** The rows of magic_spell_table by spell constant, and of magic_staff_table by staff, built on first use. */
    let spells: Map<string, DbRow> | undefined;
    let staffRunes: Map<string, string[]> | undefined;
    const spellRow = (spell: string): DbRow => {
        spells ??= new Map(
            data.dbrows.flatMap(r => {
                const name = r.table === 'magic_spell_table' ? r.data.spell?.[0]?.[0] : undefined;
                return name ? [[name.replace(/^\^/, ''), r] as const] : [];
            }),
        );
        const row = spells.get(spell);
        if (!row) throw new ModelError(`no combat spell ${spell} in magic_spell_table`);
        return row;
    };
    const runesOf = (staff: string | undefined): string[] => {
        staffRunes ??= new Map();
        if (staffRunes.size === 0)
            for (const r of data.dbrows)
                if (r.table === 'magic_staff_table')
                    for (const [obj] of r.data.staff ?? [])
                        staffRunes.set(obj!, [
                            ...(staffRunes.get(obj!) ?? []),
                            ...(r.data.rune ?? []).map(([x]) => x!),
                        ]);
        return staff === undefined ? [] : (staffRunes.get(staff) ?? []);
    };

    /**
     * The player's shot (player_ranged.rs2, player_combat_stat.rs2:51-99): the ranged level plus the style's bonus
     * against the npc's ranged defence, the max hit from the same effective level and the worn `rangebonus`, one
     * ammo used per shot (the 4 in 5 that fall to the floor, ranged_dropammo_npc, count as lost: no pickup is priced).
     * Left out: the ammo's own levelrequire against the bow's (player_ranged.rs2:77-80).
     */
    const rangedFight = (
        npc: NpcCombat,
        profile: Profile,
        gear: Gear,
        style: RangedStyle,
        leafbladed: boolean,
    ): Fight => {
        const chosen = gear.styles.styles.find(s => s.kind === 'ranged' && s.style === style);
        const weapon = gear.weapon;
        if (!chosen || !weapon)
            throw new ProfileError(`${weapon?.obj ?? 'no weapon'} has no ${style} ranged style (${gear.styles.table})`);
        const category = weapon.category ?? '';
        let ammo = weapon.obj;
        if (!THROWN.includes(category)) {
            const quiver = profile.worn.map(read!.equipment).find(e => e.wearpos[0] === 'quiver');
            if (!quiver) throw new ProfileError(`${weapon.obj} fires from the quiver, and none is worn`);
            const want = weapon.obj === OGRE_BOW ? OGRE_ARROWS : AMMO_CATEGORY[category];
            if (want === undefined)
                throw new ProfileError(`${weapon.obj} (${category || 'no category'}) fires no ammo from a quiver`);
            if (quiver.category !== want)
                throw new ProfileError(`${quiver.obj} is no ammo for ${weapon.obj} (it takes ${want})`);
            ammo = quiver.obj;
        }
        if (leafbladed && !(category === 'weapon_bow' && profile.worn.includes(BROAD_ARROWS)))
            throw new ProfileError(`npc ${npc.npc} takes ranged damage only from a bow's worn ${BROAD_ARROWS}`);
        const bonus = RANGED_STYLE_BONUS[style];
        // Ranged has no prayer (combat_effective_stat(level, 100)); the style bonus raises both roll and max hit.
        const effective = effectiveLevel(profile.levels.ranged, bonus.ranged);
        const max = Math.min(maxHit(effective, gear.bonuses.rangebonus), npc.maxDealt);
        const npcDefence = combatRoll(npcEffectiveLevel(npc.levels.defence), npc.defenceBonus.ranged);
        const swing: Swing = { hit: hitChance(combatRoll(effective, gear.bonuses.rangeattack), npcDefence), max };
        const hp = npc.levels.hitpoints;
        const n = expectedSwings(swing, hp);
        if (!Number.isFinite(n))
            throw new ProfileError(
                `the profile's ${style} shot can't damage npc ${npc.npc} (hit ${swing.hit}, max ${max})`,
            );
        return {
            swing,
            n,
            // Rapid fires a tick sooner (player_ranged.rs2:19-21).
            rate: Math.max(1, gear.attackRate - (style === 'rapid' ? 1 : 0)),
            defence: bonus.defence,
            xp: styleXpPerKill({ kind: 'ranged', style }, swing, hp, npc.xpMultiplier),
            consumes: [{ obj: ammo, count: n }],
        };
    };

    /**
     * The player's cast of a combat spell (player_magic.rs2): its Magic level (no prayer, a style bonus of 1) plus
     * the worn `magicattack` against the npc's Magic and magic defence, the spell's `maxhit` (Magic Dart's grows with
     * the level), the runes less those the wielded staff's element gives, a cast every 5 ticks, and the spell's own XP
     * for every cast, hit or splash (give_spell_xp) beside the hit's. Left out: the spell's freeze and stat effects,
     * and the gauntlets of chaos' +3 on a bolt (pvm_combat_damage.rs2:85-87).
     */
    const magicFight = (
        npc: NpcCombat,
        profile: Profile,
        gear: Gear,
        spell: string | undefined,
        leafbladed: boolean,
    ): Fight => {
        if (spell === undefined) throw new ModelError('a magic combat record needs a spell param');
        const row = spellRow(spell);
        const field = (name: string) => row.data[name]?.[0];
        const int = (name: string): number | undefined => {
            const v = field(name)?.[0];
            if (v === undefined) return undefined;
            if (!Number.isFinite(Number(v))) throw new ModelError(`${spell}'s ${name} is not a number: ${v}`);
            return Number(v);
        };
        const level = int('levelrequired') ?? 1;
        requireLevel(profile, 'magic', level, `casting ${spell}`);
        const worn = field('wornrequired')?.[0];
        if (worn !== undefined && !profile.worn.includes(worn)) throw new ProfileError(`${spell} needs a worn ${worn}`);
        if (leafbladed && spell !== MAGIC_DART)
            throw new ProfileError(`npc ${npc.npc} takes only Magic Dart's damage from a spell`);
        const listed = row.data.maxhit === undefined ? undefined : int('maxhit');
        if (listed === undefined || !Number.isFinite(listed))
            throw new ModelError(`${spell} deals no damage: not a combat spell here`);
        const maxCast = spell === MAGIC_DART ? Math.trunc(profile.levels.magic / 10) + 10 : listed;
        const max = Math.min(maxCast, npc.maxDealt);
        const effective = effectiveLevel(profile.levels.magic, 1);
        // npc_defence_roll_specific: a magic hit rolls against the npc's Magic, not its Defence.
        const npcDefence = combatRoll(npcEffectiveLevel(npc.levels.magic), npc.defenceBonus.magic);
        const swing: Swing = { hit: hitChance(combatRoll(effective, gear.bonuses.magicattack), npcDefence), max };
        const hp = npc.levels.hitpoints;
        const n = expectedSwings(swing, hp);
        if (!Number.isFinite(n))
            throw new ProfileError(`the profile's ${spell} can't damage npc ${npc.npc} (hit ${swing.hit}, max ${max})`);
        const free = runesOf(gear.weapon?.obj);
        const need = field('runesrequired') ?? [];
        const consumes: Fight['consumes'] = [];
        for (let i = 0; i + 1 < need.length; i += 2) {
            const [rune, count] = [need[i]!, Number(need[i + 1])];
            if (rune !== 'null' && !Number.isFinite(count))
                throw new ModelError(`${spell}'s rune count for ${rune} is not a number: ${need[i + 1]}`);
            if (rune === 'null' || !(count > 0) || free.includes(rune)) continue;
            consumes.push({ obj: rune, count: count * n });
        }
        const xp = styleXpPerKill({ kind: 'magic', style: 'normal' }, swing, hp, npc.xpMultiplier);
        // stat_advance(magic, experience) is in tenths, as the hit's XP is.
        const cast = (int('experience') ?? 0) * n;
        return {
            swing,
            n,
            rate: MAGIC_CAST_TICKS,
            defence: 0,
            xp: { ...xp, magic: (xp.magic ?? 0) + cast },
            consumes,
        };
    };

    return {
        id: 'combat',
        skills: ['attack', 'strength', 'defence', 'hitpoints'],
        kinds: ['npc'],
        worn: 'all',
        walks(site, params, world) {
            return pairsOf(spawns(site, params, world).features.map(f => f.tile));
        },
        styles(params, profile) {
            const p = paramsOf(params);
            read ??= readers(data);
            const gear = gearOf(profile, read);
            const kind = kindOf(p, gear.styles.styles);
            if (kind === 'magic') {
                // The spell is the swing, whatever the weapon: a style of its own that trains Magic (STYLE_SKILLS).
                const skills = STYLE_SKILLS.get('^style_magic_normal') ?? [];
                return {
                    styles: [{ params: { ...p, kind, style: 'normal' }, skills: [...skills, 'hitpoints'] }],
                    quests: gear.quests,
                };
            }
            // A weapon may list a style twice, once per damage type: `model` swings the better of them.
            const own = gear.styles.styles.filter(s => s.kind === kind);
            const styles = own.filter((s, i) => own.findIndex(o => o.style === s.style) === i);
            return {
                styles: styles.map(s => ({
                    params: { ...p, kind, style: s.style },
                    skills: [...s.skills, 'hitpoints'],
                })),
                quests: gear.quests,
            };
        },
        hazard(site, params, world) {
            const { subtype } = spawns(site, params, world);
            read ??= readers(data);
            const configs = [
                ...new Set(
                    site.features.map(i => world.features[i]!).flatMap(f => (f.kind === 'npc' ? [f.subtype] : [])),
                ),
            ].sort(cmp);
            let max = 0;
            const hunters: NpcHazard['hunters'] = [];
            for (const config of configs) {
                const n = read.npcs(config);
                max = Math.max(max, maxHit(npcEffectiveLevel(n.levels.strength), n.strengthBonus));
                const upTo = huntsUpTo(n, read.hunts);
                if (upTo !== undefined) hunters.push({ npc: config, upTo });
            }
            const retreat = read.npcs(subtype).retreat;
            return { maxHit: max, hunters, ...(retreat !== undefined ? { retreat } : {}) };
        },
        model(site, params, profile, world, walks): ActionModel {
            const { style, subtype, features } = target(site, params, world);
            read ??= readers(data);
            const npc: NpcCombat = read.npcs(subtype);
            if (npc.aiOverrides.length)
                throw new ModelError(
                    `npc ${subtype}'s melee AI is overridden: ${npc.aiOverrides.map(o => `[${o.trigger}] at ${o.at}`).join(', ')}`,
                );
            const gear = gearOf(profile, read);
            const kind = kindOf(paramsOf(params), gear.styles.styles);
            if (!STYLES[kind].includes(style!))
                throw new ModelError(`combat needs a style param, one of ${STYLES[kind].join(', ')}, not ${style}`);
            if (
                SPECIAL_NPCS.includes(subtype) ||
                (kind === 'melee' ? MELEE_IMMUNE_NPC : OTHER_SPECIAL_NPC).test(subtype)
            )
                throw new ModelError(`npc ${subtype} takes a special case in the ${kind} scripts: not modelled`);
            const npcConfig = data.npcs.get(subtype)!;
            const category = paramValue(npcConfig, 'slayer_category', data, subtype);
            const slayer = slayerLevel(category, data.enums);
            if (slayer !== undefined) requireLevel(profile, 'slayer', slayer, `damaging npc ${subtype} (${category})`);
            const leafbladed = LEAFBLADE_CATEGORIES.includes(category);
            if (leafbladed && kind === 'melee' && !profile.worn.includes(LEAFBLADE))
                throw new ProfileError(`npc ${subtype} (${category}) takes melee damage only from a worn ${LEAFBLADE}`);
            if (kind === 'melee')
                for (const [obj, key] of SPECIAL_WORN)
                    if (profile.worn.includes(obj) && TRUE.includes(paramValue(npcConfig, key, data, subtype)))
                        throw new ModelError(`${obj} worn against npc ${subtype} (${key}) is not modelled`);
            const prayer = profile.prayers ?? {};
            const hp = npc.levels.hitpoints;
            const fight: Fight =
                kind === 'ranged'
                    ? rangedFight(npc, profile, gear, style as RangedStyle, leafbladed)
                    : kind === 'magic'
                      ? magicFight(npc, profile, gear, paramsOf(params).spell, leafbladed)
                      : meleeFight(npc, profile, gear, style as MeleeStyle);
            const { swing, n, rate } = fight;

            // The npc's default melee swing at the player's defence (npc_combat_melee.rs2:20-32,
            // player_combat_stat.rs2:65,73,84-92): a hit deals randominc(max), max/2 on average.
            const defenceKey = DEFENCE_BONUS[npc.damageType];
            if (!defenceKey) throw new ModelError(`npc ${subtype} deals ${npc.damageType} damage: not modelled`);
            const npcMax = maxHit(npcEffectiveLevel(npc.levels.strength), npc.strengthBonus);
            const npcHit = hitChance(
                combatRoll(npcEffectiveLevel(npc.levels.attack), npc.attackBonus),
                combatRoll(
                    effectiveLevel(profile.levels.defence, fight.defence, prayer.defence),
                    gear.bonuses[defenceKey],
                ),
            );
            const damage = npcSwingsPerKill(swing, hp, rate, npc.attackRate) * npcHit * (npcMax / 2);

            // Each spawn's run to its nearest other spawn; a lone spawn's next kill is its own respawn, which the
            // resource cap times.
            let nearest = [1];
            if (features.length > 1) {
                const pairs = pairsOf(features.map(f => f.tile));
                if (!walks || walks.length !== pairs.length)
                    throw new ModelError(
                        `a kill at ${site.id} needs its ${pairs.length} spawn walks priced (Family.walks)`,
                    );
                nearest = features.map((f, i) => {
                    const own = walks.slice(i * (features.length - 1), (i + 1) * (features.length - 1));
                    const best = Math.min(...own.filter((w): w is number => w !== null));
                    if (!Number.isFinite(best))
                        throw new ModelError(`the ${subtype} spawn at ${f.tile.x},${f.tile.z} walks to no other spawn`);
                    return best;
                });
            }
            const gaps = killGaps(nearest, rate, read.deathTicks);

            // Drops by spawn tile (the jewel table reads the coord), averaged over the spawns.
            const sums = new Map<string, number>();
            const readDrops = read.drops;
            const tables = features.map(f => {
                const key = `${subtype} ${profile.worn.join(',')} ${f.tile.level},${f.tile.x},${f.tile.z}`;
                let table = drops.get(key);
                if (!table)
                    drops.set(
                        key,
                        (table = readDrops(subtype, { worn: profile.worn, varps: DROP_VARPS, coord: f.tile })),
                    );
                for (const [obj, c] of table.counts) sums.set(obj, (sums.get(obj) ?? 0) + c);
                return table;
            });

            // npc_del's removeNpc counts the scaled respawnrate down from that turn (World.ts:1525-1551,
            // 2061-2065; Npc.ts:121), so the npc is back deathTicks + R - 1 after the killing swing. The kill's
            // success ends attackRate + free after it, so that leaves deathTicks + R - 1 - attackRate - free.
            const respawn = scaleByPlayercount(npc.respawnRate);
            return {
                ticksPerAttempt: n * rate + gaps.free,
                success: 1,
                xpTenths: { ...fight.xp, hitpoints: hitpointsXpPerKill(swing, hp, npc.xpMultiplier) },
                products: [...sums].map(([obj, sum]) => ({ obj, count: sum / features.length })),
                consumes: fight.consumes,
                // An npc whose max hit is 0 can't hurt any profile: no damage, so no food.
                ...(npcMax > 0 ? { damage } : {}),
                attackRate: rate,
                freeTicks: gaps.free,
                pickupTicks: gaps.pickup,
                pAnyOf: objs => tables.reduce((t, x) => t + 1 - x.pNone(objs), 0) / tables.length,
                deplete: {
                    chance: 1,
                    // 0: the npc is back before the next kill could start, so the player is the binding side.
                    respawnTicks: Math.max(0, read.deathTicks + respawn - 1 - rate - gaps.free),
                },
                features: features.length,
                ...(npc.retreat !== undefined ? { retreat: npc.retreat } : {}),
            };
        },
    };
};
