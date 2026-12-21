// A melee method end to end over the committed world.json and the real game data: a test-only hill giant record
// (methods.ts seeds none yet) resolved over the Edgeville dungeon's three giant sites, then rated through methodQuery
// on the style each skill picks, with its aggression hazard at two combat levels and its food: eaten by the hill
// giant's calibration record (methods.ts CALIBRATIONS), none without it.
import { describe, expect, test } from 'bun:test';
import { reachCollision } from '../collision';
import { CALIBRATIONS, type MethodDef } from '../methods';
import { combatLevel } from '../model/combat';
import { legFinder } from '../model/legs';
import {
    agrees,
    CALIBRATED_NPCS,
    calibrationMethod,
    calibrationProfile,
    killFigures,
    methodModel,
    methodModels,
    resolveMethod,
    styleParams,
    toWorldMethod,
    type MethodContext,
} from '../model/method';
import { profileAt, type Profile } from '../model/profile';
import { TICKS_PER_HOUR, type Skill } from '../model/server';
import { locSizes } from '../place';
import { methodQuery } from '../query';
import { reachGraph } from '../reach';
import { questFacts } from '../requirements';
import { realWorld, gameData, configs } from './real';

const world = realWorld();
const data = gameData();
const model = methodModel(data);
const ctx: MethodContext = { world, ...model, quests: questFacts(world.quests) };
const legs = legFinder(
    reachGraph({ world, collision: reachCollision, size: locSizes(configs('loc')) }),
    world.crossings,
);

/** The twelve hill giants of the Edgeville dungeon: within 14 tiles of (3113, 9840), across three npc sites. */
const giants: MethodDef = {
    id: 'test-hill-giants-edgeville',
    name: 'Hill giants in the Edgeville dungeon (test only)',
    family: 'combat',
    at: { level: 0, x: 3113, z: 9840 },
    area: 14,
    params: { npc: 'giant' },
    gear: ['rune_scimitar'],
    loot: { bones: 'bury' },
    food: 'lobster',
    sink: { mode: 'bank' },
};
const resolved = resolveMethod(giants, ctx, legs);
const query = methodQuery({ ...world, methods: [toWorldMethod(resolved)] }, model);

/** Every skill at `level`, the test method's rune scimitar worn (its gear, as the profile names none). */
const at = (level: number): Profile => profileAt('attack', level, { tools: model.tools });

/** The test method's Attack XP/hr at 60 in every skill, wearing `worn` over its gear. */
const rate = (worn: string[]) => query.methodRate(giants.id, { ...at(60), worn }).xpPerHour.attack!;

/** The record's ticks a kill at 60 in every skill wearing `worn`, its eats left out. */
const killTicks = (worn: string[]) => {
    const { trip } = query.methodRate(giants.id, { ...at(60), worn });
    return trip.gather / trip.successes;
};

/** The styles styleParams gives the record for `skill`, at 60 in every skill. */
const styles = (skill: Skill) => styleParams(giants, at(60), ctx, skill).map(p => (p as { style: string }).style);

/** Every combat-level skill at `n`. */
const levels = (n: number) => ({
    attack: n,
    strength: n,
    defence: n,
    hitpoints: n,
    prayer: n,
    ranged: n,
    magic: n,
});

describe('the record resolves', () => {
    test('its area gathers the spawns of three sites', () => {
        const sites = new Set(
            world.sites
                .filter(s => s.kind === 'npc' && s.features.some(i => world.features[i]!.subtype === 'giant'))
                .filter(s => s.id.startsWith('npc:edgeville-dungeon:'))
                .map(s => s.id),
        );
        expect([...sites].sort()).toEqual([
            'npc:edgeville-dungeon:5',
            'npc:edgeville-dungeon:7',
            'npc:edgeville-dungeon:8',
        ]);
        expect(sites.has(resolved.site.id)).toBe(true);
        // One walk per ordered pair of the 12 spawns: 12 x 11.
        expect(resolved.ways[0]!.walks).toHaveLength(132);
    });

    test("its skills are the scimitar's styles' and Prayer for the buried bones, in SKILLS order", () => {
        expect(resolved.skill).toBe('attack');
        expect(Object.keys(resolved.levels)).toEqual(['attack', 'defence', 'strength', 'hitpoints', 'prayer']);
        // The rune scimitar needs Attack 40 to wield (levelrequire/scripts/tier40.rs2:8).
        expect(resolved.levels.attack).toBe(40);
        expect(resolved.minLevel).toBe(40);
    });

    test('its npcs: the giants hunt up to combat 56, and hit for at most 4', () => {
        // giant: huntmode=cowardly (check_nottoostrong=outside_wilderness, all.hunt:37-45), huntrange 2, vislevel 28:
        // 28 x 2 = 56 (Npc.ts:1011). Max hit (npc_combat_melee.rs2:2-8, combat.rs2:7-8): strength 22 + 9 = 31,
        // 31 x (16 + 64) = 2480, (2480 + 320) / 640 = 4.375, 4.
        expect(resolved.npcs).toEqual({ maxHit: 4, hunters: [{ npc: 'giant', upTo: 56 }] });
    });
});

describe('the style follows the queried skill', () => {
    test('styleParams: Attack accurate, Strength aggressive, Defence defensive; Hitpoints and Prayer every style', () => {
        expect(styles('attack')).toEqual(['accurate']);
        expect(styles('strength')).toEqual(['aggressive']);
        expect(styles('defence')).toEqual(['defensive']);
        // The scimitar's four, controlled (stab) among them (combat.dbrow's weapon_slash table).
        expect(styles('hitpoints')).toEqual(['accurate', 'aggressive', 'controlled', 'defensive']);
        expect(styles('prayer')).toEqual(['accurate', 'aggressive', 'controlled', 'defensive']);
    });

    test('bestMethods rates each melee skill on its own style: only that skill and Hitpoints gain XP', () => {
        const rated = (skill: Skill) => {
            const [r] = query.bestMethods(skill, at(60));
            expect(r?.method.def.id).toBe(giants.id);
            return r!;
        };
        for (const skill of ['attack', 'strength', 'defence'] as const) {
            const r = rated(skill);
            expect(Object.keys(r.rates.xpPerHour).sort()).toEqual([skill, 'hitpoints', 'prayer'].sort());
            expect(r.xpPerHour).toBeGreaterThan(0);
        }
        // Hitpoints XP is 4/3 per damage whatever the style (combat.rs2:168): the best style deals the most per hour.
        const hp = rated('hitpoints').xpPerHour;
        for (const skill of ['attack', 'strength', 'defence'] as const)
            expect(hp).toBeGreaterThanOrEqual(rated(skill).rates.xpPerHour.hitpoints!);
        expect(rated('prayer').xpPerHour).toBeGreaterThan(0);
        // methodRate by id rates the method's own skill, Attack, unless asked for another.
        expect(query.methodRate(giants.id, at(60)).xpPerHour.attack).toBe(rated('attack').xpPerHour);
        expect(query.methodRate(giants.id, at(60), 'strength').xpPerHour.strength).toBe(rated('strength').xpPerHour);
    });

    test("a profile's own worn objs take their slots; the record's gear keeps the rest", () => {
        // An iron med helm is no weapon: the test method's rune scimitar stays, and the helm has no attack or strength
        // bonus, so the kill takes as many ticks (its defence bonus cuts the calibrated giant's hits, so the eats and
        // the rate differ). A bronze scimitar in the weapon slot replaces the rune one, and its lower slash and
        // strength bonuses make the kill slower.
        expect(killTicks(['iron_med_helm'])).toBe(killTicks([]));
        expect(killTicks(['bronze_scimitar'])).toBeGreaterThan(killTicks([]));
        expect(rate(['bronze_scimitar'])).toBeLessThan(rate([]));
    });
});

describe('hazard and food', () => {
    test('aggressive at combat 56, not at 57: bestMethods({ aggressive: false }) keeps it only at 57', () => {
        // Every skill at 44: 10 x (44 + 44 + 22) + 13 x 88 = 2244, / 40 = 56; at 45: 1120 + 1170 = 2290, / 40 = 57
        // (combat_level.rs2:1-10).
        expect([combatLevel(levels(44)), combatLevel(levels(45))]).toEqual([56, 57]);
        const ids = (p: Profile) => query.bestMethods('attack', p, { aggressive: false }).map(r => r.method.def.id);
        expect(query.bestMethods('attack', at(44))[0]!.hazard).toEqual({
            wildernessLevel: 0,
            multiway: false,
            aggressive: true,
            maxHit: 4,
        });
        expect(ids(at(44))).toEqual([]);
        expect(ids(at(45))).toEqual([giants.id]);
        expect(query.bestMethods('attack', at(45))[0]!.hazard.aggressive).toBe(false);
    });

    test("the hill giant is calibrated (CALIBRATIONS): the named lobster is eaten for the model's damage", () => {
        expect(CALIBRATED_NPCS.has('giant')).toBe(true);
        const r = query.methodRate(giants.id, at(60));
        // Food/hr is the kills an hour (TICKS_PER_HOUR / the trip's ticks x its kills) times the HP each takes
        // (killFigures' damage, swinging accurate for Attack) over the lobster's heal.
        const { damage } = killFigures(resolved, at(60), ctx, 'attack');
        const kills = (TICKS_PER_HOUR / r.trip.total) * r.trip.successes;
        expect(r.suppliesPerHour).toEqual([{ obj: 'lobster', count: expect.any(Number) }]);
        expect(r.suppliesPerHour[0]!.count).toBeCloseTo((kills * damage) / model.foods.get('lobster')!, 6);
    });

    test('uncalibrated, the same kill eats no lobster and shows no Food/hr', () => {
        const shut = { ...model, calibrated: new Set<string>() };
        const r = methodQuery({ ...world, methods: [toWorldMethod(resolved)] }, shut).methodRate(giants.id, at(60));
        expect(r.suppliesPerHour).toEqual([]);
        expect(r.trip.eat).toBe(0);
    });

    test('a wield check that reads a quest varp joins the quest into every way', () => {
        // dragon_longsword: Attack 60 and %zanaris, Lost City (levelrequire/scripts/tier60.rs2:5).
        const lostCity = world.quests.find(q => q.varp === 'zanaris')!;
        const dragon = resolveMethod({ ...giants, id: 'test-dragon-giants', gear: ['dragon_longsword'] }, ctx, legs);
        expect(dragon.ways.length).toBeGreaterThan(0);
        for (const w of dragon.ways) expect(w.reach).toContain(`quest:${lostCity.id}`);
    });
});

describe('npc sites carry a nearest bank (distance.ts SINKS)', () => {
    test("every npc site has a nearest object; the giants' is Edgeville bank", () => {
        const npcSites = world.sites.filter(s => s.kind === 'npc');
        expect(npcSites.every(s => s.nearest !== undefined)).toBe(true);
        // Most have a bank: those with no stand, no reach, or no bank their reach gets to have {}.
        expect(npcSites.filter(s => s.nearest?.bank).length).toBeGreaterThan(npcSites.length / 2);
        const giantsSite = world.sites.find(s => s.id === 'npc:edgeville-dungeon:8')!;
        expect(giantsSite.nearest?.bank?.site).toBe('bank:edgeville-bank:0');
        expect(giantsSite.nearest?.bank?.runTicks).toBeGreaterThan(0);
        expect(resolved.sink).toEqual({ mode: 'bank', bank: world.sites.find(s => s.id === 'bank:edgeville-bank:0')! });
    });
});

describe('killFigures: a kill as a calibration run measures it', () => {
    test("the npc's damage and the ticks at the site a kill, as if calibrated", () => {
        const profile = { ...at(70), levels: { ...at(70).levels, defence: 1, hitpoints: 60 } };
        const m = resolveMethod({ ...giants, gear: ['mithril_scimitar'] }, ctx, legs);
        const f = killFigures(m, profile, ctx, 'strength');
        const { gather } = methodModels(m, profile, ctx, undefined, { npc: 'giant', style: 'aggressive' });
        if ('withdraw' in gather) throw new Error('a kill');
        expect(f.damage).toBe(gather.damage!);
        // A big bone every kill. The lobsters (12 HP) a kill's damage eats hold the next swing 3 x damage / 12 ticks
        // (EAT_DELAY), under the pickup's ticks, so they cost none; the bury's swing gap (BURY_SWING_GAP 3) is under
        // the scimitar's 4: the ticks are the kill's and the pickup's.
        expect((3 * f.damage) / 12).toBeLessThan(gather.pickupTicks!);
        expect(f.ticks).toBeCloseTo(gather.ticksPerAttempt + gather.pickupTicks!, 9);
        // The fight is the kill's swings but the last's cooldown: ticksPerAttempt is n x 4 (the scimitar's
        // attackrate) plus the free ticks before the next swing, so (n - 1) x 4. The gap is the rest of the kill.
        expect(f.fight).toBeCloseTo(gather.ticksPerAttempt - gather.freeTicks! - 4, 9);
        expect(f.gap).toBeCloseTo(f.ticks - f.fight, 9);
    });

    test('a skill every style trains (Hitpoints) has no one style: a ModelError', () => {
        expect(() => killFigures(resolved, at(60), ctx, 'hitpoints')).toThrow(/styles train hitpoints, not one/);
    });
});

describe('the calibration records (methods.ts CALIBRATIONS)', () => {
    test('CALIBRATED_NPCS is their npcs, one record each', () => {
        const npcs = CALIBRATIONS.map(c => c.npc);
        expect(new Set(npcs).size).toBe(npcs.length);
        expect([...CALIBRATED_NPCS].sort()).toEqual([...npcs].sort());
    });

    for (const c of CALIBRATIONS)
        test(`${c.npc}: the model still gives the recorded figures, its damage and fight within the runs'`, () => {
            const m = resolveMethod(calibrationMethod(c), ctx, legs);
            const f = killFigures(m, calibrationProfile(c, model.tools), ctx, c.skill);
            for (const k of ['damage', 'fight', 'ticks', 'gap'] as const) expect(f[k]).toBeCloseTo(c.model[k], 6);
            expect(agrees(f.damage, c.measured.damage)).toBe(true);
            expect(agrees(f.fight, c.measured.fight)).toBe(true);
            for (const se of [c.measured.damageSe, c.measured.fightSe, c.measured.ticksSe, c.measured.gapSe])
                expect(Number.isFinite(se)).toBe(true);
        });
});

const rangedGiants = (gear: string[], params: object = { npc: 'giant' }): MethodDef => ({
    ...giants,
    id: 'test-ranged-giants-edgeville',
    gear,
    params,
});

describe('a ranged record: the bow in the gear picks the ranged styles', () => {
    const def = rangedGiants;
    const rangedStyles = (skill: Skill, gear = ['shortbow', 'iron_arrow']) =>
        styleParams(def(gear), at(60), ctx, skill).map(p => p as { npc: string; style: string; kind: string });

    test('every ranged style trains Ranged, so all are rated and the best taken; Defence only on long range', () => {
        expect(rangedStyles('ranged').map(p => p.style)).toEqual(['accurate', 'rapid', 'longrange']);
        expect(rangedStyles('defence')).toEqual([{ npc: 'giant', kind: 'ranged', style: 'longrange' }]);
    });

    test('its skills are Ranged, Defence (long range), Hitpoints and Prayer for the bones, in SKILLS order', () => {
        const ranged = resolveMethod(def(['shortbow', 'iron_arrow']), ctx, legs);
        expect(Object.keys(ranged.levels)).toEqual(['defence', 'hitpoints', 'ranged', 'prayer']);
    });

    test('a worn bow and quiver take the record’s weapon, and the rate is Ranged XP, with arrows as supplies', () => {
        const ranged = resolveMethod(def(['shortbow', 'iron_arrow']), ctx, legs);
        const q = methodQuery({ ...world, methods: [toWorldMethod(ranged)] }, model);
        // The profile's magic shortbow takes the record's shortbow slot, and its own arrows the quiver.
        const r = q.methodRate(
            'test-ranged-giants-edgeville',
            { ...at(60), worn: ['shortbow', 'iron_arrow'] },
            'ranged',
        );
        expect(r.xpPerHour.ranged).toBeGreaterThan(0);
        expect(r.xpPerHour.attack).toBeUndefined();
        expect(r.suppliesPerHour.map(s => s.obj)).toContain('iron_arrow');
    });

    test('the curated Taverley record is a ranged one: the bow takes its Ranged floor', () => {
        const curated = world.methods.find(m => m.id === 'baby-blue-dragons-taverley-ranged')!;
        expect(Object.keys(curated.levels)).toContain('ranged');
        expect(curated.plans).toEqual(['ranged-dragons']);
        const q = methodQuery(world, model);
        const r = q.methodRate(curated.id, { ...at(90), worn: ['magic_shortbow', 'iron_arrow'] }, 'ranged');
        expect(r.xpPerHour.ranged).toBeGreaterThan(500_000);
    });
});
