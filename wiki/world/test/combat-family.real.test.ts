import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
    combatRoll,
    effectiveLevel,
    expectedSwings,
    hitChance,
    hitpointsXpPerKill,
    maxHit,
    npcEffectiveLevel,
    type Swing,
} from '../model/combat';
import { DEATH_SOURCE, MELEE_IMMUNE_NPC, readDeathTicks } from '../model/families/combat';
import { buildFamilies } from '../model/families/index';
import { readEquipment } from '../model/items';
import { readNpcCombat } from '../model/npcs';
import { ModelError, ProfileError, type ActionModel } from '../model/family';
import { profileOf, readTools, type Profile } from '../model/profile';
import { resourceCap } from '../model/rate';
import { SKILLS, type Skill } from '../model/server';
import { SCRIPTS } from '../paths';
import type { Site } from '../types';
import { realWorld, gameData } from './real';

const data = gameData();
const combat = buildFamilies(data).get('combat')!;
const world = realWorld();
const tools = readTools(data.objs);
const npcs = readNpcCombat(data);
const equipment = readEquipment(data);

const profile = (levels: Partial<Record<Skill, number>>, worn: string[] = []): Profile =>
    profileOf(Object.fromEntries(SKILLS.map(s => [s, levels[s] ?? 1])) as Record<Skill, number>, { tools, worn });

const site = (id: string): Site => world.sites.find(s => s.id === id)!;

/** The model at `id` with every spawn's walk to each other spawn priced `run` ticks. */
function kill(
    id: string,
    params: { npc: string; style: string; kind?: string; spell?: string },
    p: Profile,
    run: number,
): ActionModel {
    const s = site(id);
    return combat.model(
        s,
        params,
        p,
        world,
        combat.walks!(s, params, world).map(() => run),
    );
}

/**
 * E[npc swings landing] by an independent sum over P(S = s): the npc's swing j lands when (s - 1) x playerRate >=
 * 1 + trunc(npcRate / 2) + j x npcRate (npcSwingsPerKill's derivation), so N(s) counts those j.
 */
function npcSwingsBySum(swing: Swing, hp: number, playerRate: number, npcRate: number): number {
    const h = Math.trunc(npcRate / 2);
    const landed = (s: number) => {
        const room = (s - 1) * playerRate - 1 - h;
        return room < 0 ? 0 : Math.floor(room / npcRate) + 1;
    };
    let alive = new Map([[hp, 1]]);
    let sum = 0;
    for (let s = 1; alive.size && s < 10_000; s++) {
        const next = new Map<number, number>();
        for (const [left, p] of alive) {
            // A miss, or a hit's randominc(max) roll of 0..max, each hit roll 1/(max + 1).
            const each = swing.hit / (swing.max + 1);
            const add = (k: number, q: number) => next.set(k, (next.get(k) ?? 0) + q);
            add(left, p * (1 - swing.hit + each));
            for (let d = 1; d <= swing.max; d++) {
                if (d >= left) sum += p * each * landed(s);
                else add(left - d, p * each);
            }
        }
        alive = new Map([...next].filter(([, p]) => p > 1e-15));
    }
    return sum;
}

test('the death delay is read from the real npc_death.rs2: 4 ticks', () => {
    expect(readDeathTicks(readFileSync(join(SCRIPTS, DEATH_SOURCE), 'utf8'))).toEqual({
        value: 4,
        at: `${DEATH_SOURCE}:24`,
    });
});

describe('hill giants, 9 spawns in the Edgeville dungeon', () => {
    const at = 'npc:edgeville-dungeon:8';
    const giant = { npc: 'giant', style: 'aggressive' };

    test('Attack 40, Strength 62, Defence 40, a mithril scimitar, aggressive (survey §2)', () => {
        // Attack roll (40 + 8) x (21 + 64) = 4080 against the giant's (26 + 9) x 64 = 2240:
        // 1 - 2242 / (2 x 4081). Max: (62 + 8 + 3) x (20 + 64) = 6132; (6132 + 320) / 640 = 10.
        const swing = { hit: 1 - 2242 / (2 * 4081), max: 10 };
        const m = kill(
            at,
            giant,
            profile({ attack: 40, strength: 62, defence: 40, hitpoints: 50 }, ['mithril_scimitar']),
            3,
        );
        // Runs of 3 fit in the 4-tick cooldown: E[swings] x 4 a kill, 41.9 (survey §2).
        expect(m.ticksPerAttempt).toBeCloseTo(expectedSwings(swing, 35) * 4, 9);
        expect(m.ticksPerAttempt).toBeCloseTo(41.9, 1);
        expect(m.freeTicks).toBe(0);
        // The drop 4 ticks after the killing swing, the take at 5, the run of 3 on: max(4, 8) - max(4, 3) = 4.
        expect(m.pickupTicks).toBe(4);
        // Aggressive pays 40 x hp tenths to Strength: 1400; Hitpoints trunc(13.3 d) a hit, at most 13.3 x 35.
        expect(m.xpTenths.strength).toBeCloseTo(1400, 9);
        expect(m.xpTenths.hitpoints).toBeCloseTo(hitpointsXpPerKill(swing, 35, 1000), 9);
        expect(m.xpTenths.hitpoints!).toBeLessThan(465.5);
        // The giant's swing: (18 + 9) x (18 + 64) = 2214 against (40 + 8) x 64 = 3072: 2214 / (2 x 3073) = 0.36;
        // max (22 + 9) x (16 + 64) = 2480, (2480 + 320) / 640 = 4, 2 a hit on average.
        const npcSwings = npcSwingsBySum(swing, 35, 4, 6);
        expect(m.damage).toBeCloseTo(npcSwings * (2214 / (2 * 3073)) * 2, 9);
        expect(m.damage).toBeCloseTo(4.55, 2);
        // Respawn 60 scales to trunc(3999 x 60 / 4000) = 59; back 4 + 59 - 1 = 62 after the killing swing, the
        // kill's success ending 4 after it: 58. The cap with one bot: 9 / (41.9 + 58), 0.09 kills a tick.
        expect(m.deplete).toEqual({ chance: 1, respawnTicks: 58 });
        expect(m.features).toBe(9);
        expect(resourceCap(m, 9)).toBeCloseTo(9 / (m.ticksPerAttempt + 58), 12);
        expect(m.attackRate).toBe(4);
        expect(m.products).toContainEqual({ obj: 'big_bones', count: 1 });
        // The kills that drop what is taken (ActionModel.pAnyOf): the big bones every kill (death_drop, giant.rs2:8);
        // a limpwurt root on $random 76-86 of random(128) (giant.rs2:51-52), 11/128.
        expect(m.pAnyOf!(new Set(['big_bones']))).toBeCloseTo(1, 12);
        expect(m.pAnyOf!(new Set(['limpwurt_root']))).toBeCloseTo(11 / 128, 12);
        expect(m.pAnyOf!(new Set(['limpwurt_root', 'big_bones']))).toBeCloseTo(1, 12);
        expect(m.retreat).toBeUndefined();
    });

    test('Attack 54, Strength 70, Defence 60, accurate, runs of 6', () => {
        // (54 + 8 + 3) x 85 = 5525: 1 - 2242 / (2 x 5526). Max (70 + 8) x 84 = 6552; 6872 / 640 = 10.
        const swing = { hit: 1 - 2242 / (2 * 5526), max: 10 };
        const m = kill(
            at,
            { npc: 'giant', style: 'accurate' },
            profile({ attack: 54, strength: 70, defence: 60, hitpoints: 60 }, ['mithril_scimitar']),
            6,
        );
        // Each run of 6 is 2 past the cooldown: E[swings] x 4 + 2 (survey §2: 38.1 before it).
        expect(m.freeTicks).toBe(2);
        expect(m.ticksPerAttempt).toBeCloseTo(expectedSwings(swing, 35) * 4 + 2, 9);
        expect(m.ticksPerAttempt - 2).toBeCloseTo(38.1, 1);
        // max(4, 4 + 1 + 6) - max(4, 6) = 5.
        expect(m.pickupTicks).toBe(5);
        expect(m.xpTenths.attack).toBeCloseTo(1400, 9);
        expect(m.xpTenths.strength).toBeUndefined();
        // Defence 60: (60 + 8) x 64 = 4352; 2214 / (2 x 4353).
        expect(m.damage).toBeCloseTo(npcSwingsBySum(swing, 35, 4, 6) * (2214 / (2 * 4353)) * 2, 9);
        // 58 less the 2 free ticks the kill's success already counts.
        expect(m.deplete!.respawnTicks).toBe(56);
        expect(resourceCap(m, 9)).toBeCloseTo(9 / (m.ticksPerAttempt + 56), 12);
    });
});

describe('moss giants, 5 spawns in Kandarin', () => {
    test('Attack, Strength and Defence 60, a rune scimitar, aggressive', () => {
        // (60 + 8) x (45 + 64) = 7412 against (30 + 9) x 64 = 2496: 1 - 2498 / (2 x 7413). Max (60 + 8 + 3) x
        // (44 + 64) = 7668; 7988 / 640 = 12.
        const swing = { hit: 1 - 2498 / (2 * 7413), max: 12 };
        const m = kill(
            'npc:kandarin:108',
            { npc: 'mossgiant', style: 'aggressive' },
            profile({ attack: 60, strength: 60, defence: 60, hitpoints: 60 }, ['rune_scimitar']),
            2,
        );
        expect(m.ticksPerAttempt).toBeCloseTo(expectedSwings(swing, 60) * 4, 9);
        expect(m.xpTenths.strength).toBeCloseTo(2400, 9);
        expect(m.xpTenths.hitpoints).toBeCloseTo(hitpointsXpPerKill(swing, 60, 1000), 9);
        // The moss giant: (30 + 9) x (33 + 64) = 3783 against (60 + 8) x 64 = 4352: 3783 / (2 x 4353); max
        // (30 + 9) x (31 + 64) = 3705, 4025 / 640 = 6, 3 a hit.
        expect(m.damage).toBeCloseTo(npcSwingsBySum(swing, 60, 4, 6) * (3783 / (2 * 4353)) * 3, 9);
        expect(m.deplete).toEqual({ chance: 1, respawnTicks: 58 });
        expect(m.features).toBe(5);
        expect(resourceCap(m, 5)).toBeCloseTo(5 / (m.ticksPerAttempt + 58), 12);
    });
});

/** Moss giants' site, the one the ranged and magic cases fight. */
const MOSS = 'npc:kandarin:108';
/** The sum of a worn bonus over `worn`, from the game data. */
const wornBonus = (worn: string[], b: 'rangeattack' | 'rangebonus') =>
    worn.reduce((n, o) => n + equipment(o).bonuses[b], 0);
/** A cast of `spell` at the moss giants by `p`. */
const castAtMoss = (spell: string, p: Profile) => kill(MOSS, { npc: 'mossgiant', style: 'normal', spell }, p, 2);
/** The styles the family offers `worn` (ranged, magic and attack 60) for `params`. */
const stylesFor = (params: object, worn: string[]) =>
    combat.styles!(params, profile({ ranged: 60, magic: 60, attack: 60 }, worn)).styles;

describe('ranged: a bow and the quiver, 5 moss giants in Kandarin', () => {
    const giant = npcs('mossgiant');
    const levels = { ranged: 60, hitpoints: 60, defence: 60 };
    const gear = ['shortbow', 'iron_arrow'];
    /** The swing the formulas give with the worn bonuses read from the game data, as player_combat_stat.rs2:51-99. */
    const swingAt = (style: 'accurate' | 'rapid' | 'longrange'): Swing => {
        const effective = effectiveLevel(60, style === 'accurate' ? 3 : 0);
        return {
            hit: hitChance(
                combatRoll(effective, wornBonus(gear, 'rangeattack')),
                combatRoll(npcEffectiveLevel(giant.levels.defence), giant.defenceBonus.ranged),
            ),
            max: maxHit(effective, wornBonus(gear, 'rangebonus')),
        };
    };

    test('accurate pays Ranged 4 a point of damage, uses an arrow a shot, swings at the bow rate', () => {
        const swing = swingAt('accurate');
        expect(swing.max).toBeGreaterThan(0);
        const n = expectedSwings(swing, 60);
        const m = kill(MOSS, { npc: 'mossgiant', style: 'accurate', kind: 'ranged' }, profile(levels, gear), 2);
        const rate = equipment('shortbow').attackRate;
        expect(m.attackRate).toBe(rate);
        expect(m.ticksPerAttempt).toBeCloseTo(n * rate + (m.freeTicks ?? 0), 9);
        // 40 XP a point of HP at a multiplier of 1000, whatever the accuracy: 60 HP.
        expect(m.xpTenths.ranged).toBeCloseTo(2400, 9);
        expect(m.xpTenths.hitpoints).toBeCloseTo(hitpointsXpPerKill(swing, 60, 1000), 9);
        expect(m.xpTenths.attack).toBeUndefined();
        expect(m.consumes).toEqual([{ obj: 'iron_arrow', count: expect.closeTo(n, 9) }]);
    });

    test('the style omitted from kind is the weapon table’s: a bow shoots, a sword swings', () => {
        const m = kill(MOSS, { npc: 'mossgiant', style: 'rapid' }, profile(levels, gear), 2);
        expect(m.xpTenths.ranged).toBeCloseTo(2400, 9);
        const sword = kill(
            MOSS,
            { npc: 'mossgiant', style: 'accurate' },
            profile({ attack: 60, hitpoints: 60 }, ['rune_scimitar']),
            2,
        );
        expect(sword.xpTenths.attack).toBeCloseTo(2400, 9);
        expect(sword.consumes).toEqual([]);
    });

    test('rapid swings a tick sooner; long range pays half to Ranged and half to Defence and defends at +3', () => {
        const rate = equipment('shortbow').attackRate;
        const rapid = kill(MOSS, { npc: 'mossgiant', style: 'rapid', kind: 'ranged' }, profile(levels, gear), 2);
        expect(rapid.attackRate).toBe(rate - 1);
        expect(rapid.ticksPerAttempt).toBeCloseTo(
            expectedSwings(swingAt('rapid'), 60) * (rate - 1) + (rapid.freeTicks ?? 0),
            9,
        );
        const far = kill(MOSS, { npc: 'mossgiant', style: 'longrange', kind: 'ranged' }, profile(levels, gear), 2);
        expect(far.xpTenths.ranged).toBeCloseTo(1200, 9);
        expect(far.xpTenths.defence).toBeCloseTo(1200, 9);
        // The +3 on the defence the giant's swings meet lowers the damage taken against accurate's +0.
        const accurate = kill(MOSS, { npc: 'mossgiant', style: 'accurate', kind: 'ranged' }, profile(levels, gear), 2);
        expect(far.damage! / (far.ticksPerAttempt - (far.freeTicks ?? 0))).toBeLessThan(
            accurate.damage! / (accurate.ticksPerAttempt - (accurate.freeTicks ?? 0)),
        );
    });

    test('a thrown weapon is its own ammo; a crossbow takes bolts, not arrows; the quiver must be filled', () => {
        const knives = kill(
            MOSS,
            { npc: 'mossgiant', style: 'accurate', kind: 'ranged' },
            profile(levels, ['iron_thrownaxe']),
            2,
        );
        expect(knives.consumes).toEqual([{ obj: 'iron_thrownaxe', count: expect.any(Number) }]);
        const shoot = (worn: string[]) =>
            kill(MOSS, { npc: 'mossgiant', style: 'accurate', kind: 'ranged' }, profile(levels, worn), 2);
        expect(shoot(['crossbow', 'bolt']).consumes[0]!.obj).toBe('bolt');
        expect(() => shoot(['crossbow', 'iron_arrow'])).toThrow(/no ammo for crossbow \(it takes bolts\)/);
        expect(() => shoot(['shortbow', 'bolt'])).toThrow(/it takes arrows/);
        expect(() => shoot(['shortbow'])).toThrow(/none is worn/);
        expect(() => shoot([])).toThrow(ProfileError);
    });

    test('a leaf-bladed slayer monster takes arrows only from a bow with broad arrows', () => {
        const turoth = 'slayer_turoth_child';
        const turoths = world.sites.find(s => s.counts?.[turoth])!;
        const params = { npc: turoth, style: 'accurate', kind: 'ranged' };
        const shoot = (worn: string[]) =>
            combat.model(
                turoths,
                params,
                profile({ ...levels, slayer: 55 }, worn),
                world,
                combat.walks!(turoths, params, world).map(() => 6),
            );
        expect(() => shoot(gear)).toThrow(/only from a bow's worn slayer_broad_arrows/);
        expect(shoot(['shortbow', 'slayer_broad_arrows']).consumes[0]!.obj).toBe('slayer_broad_arrows');
    });
});

describe('magic: a combat spell, 5 moss giants in Kandarin', () => {
    const giant = npcs('mossgiant');
    const levels = { magic: 60, hitpoints: 60, defence: 60 };

    test('fire strike from a staff of fire: no fire rune, a cast every 5 ticks, the cast and the hit pay Magic', () => {
        const effective = effectiveLevel(60, 1);
        const swing: Swing = {
            hit: hitChance(
                combatRoll(effective, equipment('staff_of_fire').bonuses.magicattack),
                combatRoll(npcEffectiveLevel(giant.levels.magic), giant.defenceBonus.magic),
            ),
            max: 8,
        };
        const n = expectedSwings(swing, 60);
        const m = kill(
            MOSS,
            { npc: 'mossgiant', style: 'normal', spell: 'fire_strike' },
            profile(levels, ['staff_of_fire']),
            2,
        );
        expect(m.attackRate).toBe(5);
        expect(m.ticksPerAttempt).toBeCloseTo(n * 5 + (m.freeTicks ?? 0), 9);
        // dbrow experience 115 tenths a cast, and 2 XP a point of damage on a hit: 120 tenths of 60 HP... 20 x 60.
        expect(m.xpTenths.magic).toBeCloseTo(1200 + 115 * n, 9);
        expect(m.xpTenths.hitpoints).toBeCloseTo(hitpointsXpPerKill(swing, 60, 1000), 9);
        // mindrune 1, firerune 3 (the staff's: free), airrune 2.
        expect(m.consumes).toEqual([
            { obj: 'mindrune', count: expect.closeTo(n, 9) },
            { obj: 'airrune', count: expect.closeTo(2 * n, 9) },
        ]);
    });

    test('without the staff every rune is paid; the level, the worn requirement and a non-damaging spell refuse', () => {
        const cast = castAtMoss;
        expect(cast('fire_strike', profile(levels)).consumes.map(c => c.obj)).toEqual([
            'mindrune',
            'firerune',
            'airrune',
        ]);
        expect(() => cast('fire_strike', profile({ ...levels, magic: 12 }))).toThrow(ProfileError);
        expect(() => cast('magic_dart', profile({ ...levels, magic: 60 }))).toThrow(/needs a worn slayer_staff/);
        expect(() => cast('no_such_spell', profile(levels))).toThrow(ModelError);
        expect(() => kill(MOSS, { npc: 'mossgiant', style: 'normal', kind: 'magic' }, profile(levels), 2)).toThrow(
            /needs a spell param/,
        );
        expect(() =>
            kill(MOSS, { npc: 'mossgiant', style: 'normal', kind: 'melee', spell: 'fire_strike' }, profile(levels), 2),
        ).toThrow(/as kind magic/);
    });

    test('magic dart’s max hit is 10 + level / 10', () => {
        const m = kill(
            MOSS,
            { npc: 'mossgiant', style: 'normal', spell: 'magic_dart' },
            profile({ ...levels, magic: 70, slayer: 55 }, ['slayer_staff']),
            2,
        );
        const swing: Swing = {
            hit: hitChance(
                combatRoll(effectiveLevel(70, 1), equipment('slayer_staff').bonuses.magicattack),
                combatRoll(npcEffectiveLevel(giant.levels.magic), giant.defenceBonus.magic),
            ),
            max: 17,
        };
        expect(m.ticksPerAttempt).toBeCloseTo(expectedSwings(swing, 60) * 5 + (m.freeTicks ?? 0), 9);
    });
});

describe('Family.styles: the kind the worn weapon asks for', () => {
    const styles = stylesFor;

    test('a bow offers the three ranged styles, the skills each trains, and Hitpoints', () => {
        const got = styles({ npc: 'mossgiant' }, ['shortbow', 'iron_arrow']);
        expect(got.map(s => (s.params as { style: string }).style)).toEqual(['accurate', 'rapid', 'longrange']);
        expect(got.map(s => (s.params as { kind: string }).kind)).toEqual(['ranged', 'ranged', 'ranged']);
        expect(got[0]!.skills).toEqual(['ranged', 'hitpoints']);
        expect(got[2]!.skills).toEqual(['ranged', 'defence', 'hitpoints']);
    });

    test('a sword offers melee only; a spell offers its one style whatever is wielded', () => {
        expect(
            styles({ npc: 'mossgiant' }, ['rune_scimitar']).every(s => (s.params as { kind: string }).kind === 'melee'),
        ).toBe(true);
        for (const worn of [[], ['staff_of_fire'], ['shortbow', 'iron_arrow']]) {
            const got = styles({ npc: 'mossgiant', spell: 'fire_strike' }, worn);
            expect(got).toEqual([
                {
                    params: { npc: 'mossgiant', spell: 'fire_strike', kind: 'magic', style: 'normal' },
                    skills: ['magic', 'hitpoints'],
                },
            ]);
        }
    });
});

describe('chickens, 9 spawns in Lumbridge', () => {
    test('level 1, unarmed, accurate', () => {
        // Unarmed punches crush (weapon_unarmed_table). (1 + 8 + 3) x 64 = 768 against (1 + 9) x (64 - 42) = 220:
        // 1 - 222 / (2 x 769). Max (1 + 8) x 64 = 576, 896 / 640 = 1: a swing deals 1 with chance hit / 2, so
        // 3 HP take 6 / hit swings.
        const hit = 1 - 222 / (2 * 769);
        const m = kill('npc:misthalin:38', { npc: 'chicken', style: 'accurate' }, profile({ hitpoints: 10 }), 6);
        // Unarmed swings every 4 (player_melee.rs2:46-47); runs of 6 are 2 past it.
        expect(m.attackRate).toBe(4);
        expect(m.ticksPerAttempt).toBeCloseTo((6 / hit) * 4 + 2, 9);
        // Accurate: 40 x 3 = 120 Attack tenths; three hits of 1, trunc(13.3) = 13 each, 39 Hitpoints.
        expect(m.xpTenths).toEqual({ attack: 120, hitpoints: 39 });
        // The chicken's max: (1 + 9) x (64 - 42) = 220, 540 / 640 = 0. It can't hurt anyone: no damage.
        expect(m.damage).toBeUndefined();
        expect(m.retreat).toBe(1);
        expect(m.products).toEqual([
            { obj: 'bones', count: 1 },
            { obj: 'feather', count: 5 },
            { obj: 'raw_chicken', count: 1 },
        ]);
        // Feathers on $rng 0-63 of random(128) (chicken.rs2:17-22): 1/2 of the kills; nothing drops coins.
        expect(m.pAnyOf!(new Set(['feather']))).toBeCloseTo(1 / 2, 12);
        expect(m.pAnyOf!(new Set(['coins']))).toBe(0);
        // Respawn 50 scales to 49: 4 + 49 - 1 - 4 - 2 = 46. The cap with one bot: 9 / (ticks + 46).
        expect(m.deplete).toEqual({ chance: 1, respawnTicks: 46 });
        expect(resourceCap(m, 9)).toBeCloseTo(9 / (m.ticksPerAttempt + 46), 12);
    });
});

describe('what is not modelled', () => {
    const chickens = site('npc:misthalin:38');
    const params = { npc: 'chicken', style: 'accurate' };
    const level1 = profile({ hitpoints: 10 });

    test('a target whose melee AI a script overrides', () => {
        const dragon = world.sites.find(s => s.kind === 'npc' && 'green_dragon' in s.counts)!;
        const run = () => combat.model(dragon, { npc: 'green_dragon', style: 'aggressive' }, level1, world, []);
        expect(run).toThrow(ModelError);
        expect(run).toThrow(/\[ai_opplayer2\] at npc\/scripts\/dragon.rs2:17/);
    });

    test("a worn obj that changes the roll against the npc's kind", () => {
        // pvm_hit_roll.rs2:10-12: the crystalshard necklace scales the melee attack roll against an undead npc.
        const skeletons = site('npc:bone-yard:1');
        const worn = profile({ hitpoints: 10 }, ['crystalshard_necklace']);
        expect(() => combat.model(skeletons, { npc: 'skeleton_armed', style: 'accurate' }, worn, world, [])).toThrow(
            /crystalshard_necklace worn against npc skeleton_armed \(undead\) is not modelled/,
        );
    });

    test('a slayer monster takes damage only at its Slayer level', () => {
        // pvm_combat_damage.rs2:3-8, :22-24: below slayer_req's level for the npc's slayer_category every hit deals 0;
        // cave crawlers (^slayer_cavecrawler) need 10 (slayer_req.enum).
        const npc = 'slayer_cave_crawler_1';
        const crawlers = world.sites.find(s => s.counts?.[npc])!;
        const levels = { hitpoints: 30, attack: 30, strength: 30 };
        const model = (slayer: number) =>
            combat.model(
                crawlers,
                { npc, style: 'accurate' },
                profile({ ...levels, slayer }),
                world,
                combat.walks!(crawlers, { npc, style: 'accurate' }, world).map(() => 6),
            );
        expect(() => model(9)).toThrow(ProfileError);
        expect(() => model(9)).toThrow(/needs slayer 10/);
        expect(model(10).ticksPerAttempt).toBeGreaterThan(0);
    });

    test('a turoth takes melee damage only from a worn leaf-bladed spear', () => {
        // pvm_combat_damage.rs2:11-15, :31-33.
        const npc = 'slayer_turoth_child';
        const turoths = world.sites.find(s => s.counts?.[npc])!;
        const levels = { hitpoints: 60, attack: 60, strength: 60, slayer: 55 };
        const model = (worn: string[], style: string) =>
            combat.model(turoths, { npc, style }, profile(levels, worn), world, []);
        expect(() => model([], 'accurate')).toThrow(/only from a worn slayer_leafbladed_spear/);
        // With the spear the next check is its own styles: the spear table has no accurate style.
        expect(() => model(['slayer_leafbladed_spear'], 'accurate')).toThrow(/has no accurate melee style/);
    });

    test('a style the weapon lacks is the profile’s, not the record’s', () => {
        // The unarmed table has no controlled style.
        expect(() => kill('npc:misthalin:38', { npc: 'chicken', style: 'controlled' }, level1, 6)).toThrow(
            ProfileError,
        );
    });

    test('the spawn walks: priced, and each spawn reaching another', () => {
        expect(() => combat.model(chickens, params, level1, world)).toThrow(/needs its 72 spawn walks priced/);
        const walks: (number | null)[] = combat.walks!(chickens, params, world).map(() => 3);
        // The first spawn's 8 walks, none of them joined.
        walks.fill(null, 0, 8);
        expect(() => combat.model(chickens, params, level1, world, walks)).toThrow(/walks to no other spawn/);
    });

    test('a style is one of the four melee styles; the walks, priced before a style is picked, need none', () => {
        const walks = combat.walks!(chickens, { npc: 'chicken' }, world).map(() => 3);
        expect(walks).toHaveLength(72);
        expect(() => combat.model(chickens, { npc: 'chicken' }, level1, world, walks)).toThrow(ModelError);
        expect(() => combat.model(chickens, { npc: 'chicken', style: 'rapid' }, level1, world, walks)).toThrow(
            /one of accurate, aggressive/,
        );
    });

    test('walks: each spawn to every other, in spawn order', () => {
        const tiles = chickens.features.map(i => world.features[i]!.tile);
        const pairs = combat.walks!(chickens, params, world);
        expect(pairs).toHaveLength(9 * 8);
        expect(pairs.slice(0, 2)).toEqual([
            { from: tiles[0]!, to: tiles[1]! },
            { from: tiles[0]!, to: tiles[2]! },
        ]);
        expect(pairs[8]).toEqual({ from: tiles[1]!, to: tiles[0]! });
    });
});

test('the melee-immune Dagannoth Mother forms are the five pvm_combat_damage.rs2 zeroes, not her other forms', () => {
    const text = readFileSync(join(SCRIPTS, 'skill_combat/scripts/player/pvm_combat_damage.rs2'), 'utf8');
    const line = text.split('\n').find(l => l.includes('npc_type = horror_dagganoth_air'))!;
    const listed = [...line.matchAll(/npc_type = horror_dagganoth_(\w+)/g)].map(m => m[1]);
    expect(listed.toSorted()).toEqual(['air', 'earth', 'fire', 'ranged', 'water']);
    for (const form of listed) expect(MELEE_IMMUNE_NPC.test(`horror_dagganoth_${form}`)).toBe(true);
    for (const other of ['horror_dagganoth_melee', 'horror_dagganoth_jr', 'horror_dagganoth_aira'])
        expect(MELEE_IMMUNE_NPC.test(other)).toBe(false);
});
