import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ModelError } from '../model/family';
import { readSpots } from '../model/families/fishing';
import { buildFamilies } from '../model/families/index';
import { profileAt, readTools } from '../model/profile';
import { SCRIPTS } from '../paths';
import type { Site } from '../types';
import { realWorld, gameData } from './real';

const data = gameData();
const families = buildFamilies(data);
const world = realWorld();
const tools = readTools(data.objs);
const script = (file: string): string => readFileSync(join(SCRIPTS, file), 'utf8');

/** The first site of `kind` whose id starts with `prefix` and that has `subtype`. */
function site(kind: Site['kind'], prefix: string, subtype: string): Site {
    const s = world.sites.find(x => x.kind === kind && x.id.startsWith(prefix) && subtype in x.counts);
    if (!s) throw new Error(`No ${kind} site ${prefix}* with ${subtype}`);
    return s;
}

describe('the script values the families port as constants (families.test.ts runs them on the real rows)', () => {
    test('woodcutting, mining, thieving, cooking, superheat, smelting and smithing', () => {
        const woodcut = script('skill_woodcutting/scripts/woodcut.rs2');
        expect(woodcut.split('%action_delay = calc(map_clock + 3);').length - 1).toBe(2);
        expect(woodcut).toContain('def_int $deplete_chance = 8; // 1/8 chance to deplete');
        expect(woodcut).toContain('$respawnrate = add(120, random(80));');
        const mining = script('skill_mining/scripts/mining.rs2');
        expect(mining).toContain('[oploc3,_mining_rock_normal] @mining_continue(get_ore_normal);');
        expect(mining).toContain('[oploc3,_mining_rock_fast] @mining_continue(get_ore_fast);');
        expect(mining).toContain('[oploc3,blankrunestone] @mining_continue(get_ore_essence);');
        expect(mining).toContain('%action_delay = calc(map_clock + $mining_rate);');
        expect(mining).toContain('$chance = 86;');
        // Only get_ore_normal holds the player after an ore (get_ore_gem_rock's is commented out).
        expect(mining.match(/^\s*p_delay\(0\);/gm)).toHaveLength(1);
        expect(mining).toContain('if ($rand < 2) return (uncut_diamond);\nif ($rand < 10) return (uncut_ruby);');
        expect(mining).toContain('if ($rand < 26) return (uncut_emerald);\nif ($rand < 58) return (uncut_sapphire);');
        const thieving = script('skill_thieving/scripts/thieving.rs2');
        const proc = (name: string): string => thieving.split(`[proc,${name}]`)[1]!.split('\n[')[0]!;
        expect(proc('pick_pocket').match(/p_delay\(0\);/g)).toHaveLength(1);
        expect(proc('fail_pick_pocket').match(/p_delay\(0\);/g)).toHaveLength(2);
        expect(proc('fail_pick_pocket')).toContain('%stunned = calc(map_clock + $stun_ticks);');
        expect(proc('steal_from_stall').match(/p_delay\(0\);/g)).toHaveLength(1);
        expect(proc('pick_pocket_check_for_reward')).toContain('def_int $reward_rarity_denominator = 128;');
        expect(script('skill_thieving/scripts/pickpocketing/pickpocket.rs2')).toContain(
            'if(%stunned > map_clock) {\n    return;\n}',
        );
        expect(script('skill_cooking/scripts/cooking.rs2').match(/p_delay\((\d+)\);/g)).toEqual(['p_delay(1);']);
        const superheat = script('skill_magic/scripts/spells/superheat.rs2');
        expect(superheat.match(/p_delay\((\d+)\);/g)).toEqual(['p_delay(1);']);
        expect(superheat).toContain('inv_del(inv, $ore1, 1);');
        const alchemy = script('skill_magic/scripts/spells/alchemy.rs2');
        const high = alchemy.slice(alchemy.indexOf('[label,magic_spell_high_alch]'));
        expect(high.match(/p_delay\((\d+)\);/)![0]).toBe('p_delay(3);');
        expect(high).toContain('def_int $profit = max(scale(6, 10, oc_cost($item)), 1);');
        const smelting = script('skill_smithing/scripts/smelting/smelting.rs2');
        expect(smelting).toContain(
            'weakqueue*(start_smelt_ore, calc(%action_delay - map_clock - 1))($struct, $count);',
        );
        expect(smelting).toContain('weakqueue*(smelting_ore, 3)($struct, $count);');
        expect(smelting).toContain('} else if (randominc(1) = 1) {');
        expect(smelting.split('%action_delay = add(map_clock, 1);').length - 1).toBe(2);
        expect(smelting).toContain('if (inv_total(worn, ring_of_forging) > 0 & map_members = ^true) {');
        expect(smelting).toContain(
            'if ($product = gold_bar & inv_total(worn, gauntlets_of_goldsmithing) > 0) {\n    $xp = scale(5, 2, $xp);',
        );
        expect(superheat).toContain(
            'if ($bar = gold_bar & inv_total(worn, gauntlets_of_goldsmithing) > 0) {\n    $smith_xp = scale(5, 2, $smith_xp);',
        );
        // The Make buttons stop at 10; more takes Make X's count dialog.
        expect(new Set(smelting.match(/@smelt_ore\(\w+, (\d+)\)/g)!.map(x => x.match(/(\d+)\)$/)![1]))).toEqual(
            new Set(['1', '5', '10']),
        );
        expect(smelting).toContain('[label,smelt_ore_makex](obj $bar)\np_countdialog;');
        const ring = script('general/scripts/enchanted_jewellry/ring_of_forging.rs2');
        expect(ring).toContain('if (%ring_of_forging >= 140) {');
        expect(ring).toContain('inv_del(worn, ring_of_forging, 1);');
        const smithing = script('skill_smithing/scripts/smithing/smithing.rs2');
        const anvil = smithing.split('[proc,smithing_anvil]')[1]!;
        expect(anvil.split('\n[')[0]!.match(/p_delay\((\d+)\);/g)).toEqual(['p_delay(1);', 'p_delay(2);']);
        // The anvil's buttons make 1, 5 or 10, with no Make X.
        expect(new Set(smithing.match(/@attempt_smithing\(last_item, (\d+)\)/g))).toEqual(
            new Set([
                '@attempt_smithing(last_item, 1)',
                '@attempt_smithing(last_item, 5)',
                '@attempt_smithing(last_item, 10)',
            ]),
        );
        expect(smithing).toContain(
            'case bronze_dart_tip, iron_dart_tip, steel_dart_tip, mithril_dart_tip, adamant_dart_tip, rune_dart_tip :\n         if (%desertrescue < ^desertrescue_learned_darts) {',
        );
        expect(script('general/scripts/player_count.rs2')).toContain(
            'return (scale(sub(4000, $playercount), 4000, $base));',
        );
    });

    test('spinning, fletching, firemaking and flax picking', () => {
        const spin = script('skill_crafting/scripts/spinning/spinning.rs2');
        expect(spin).toContain('weakqueue*(crafting_spinning, 3)($obj, $struct, $amt, loc_type, loc_coord);');
        expect(spin).toContain('weakqueue*(crafting_spinning, 2)($spinning_obj, $struct, $amt, $loc, $coord);');
        expect(spin).toContain('if(loc_type = viking_spinningwheel) {\n    if(%viking < ^viking_complete) {');
        // ~skill_multi2_header and ~skill_multi3 return 1, 5 or 10, or Make X's count.
        const chat = script('interface_chat/scripts/chat.rs2');
        for (const proc of ['skill_multi2_header', 'skill_multi2', 'skill_multi3']) {
            const body = chat.split(`[proc,${proc}]`)[1]!.split('\n[')[0]!;
            expect(new Set(body.match(/return\(\$obj\d, (\w+)\)/g)!.map(x => x.match(/, (\w+)\)$/)![1]))).toEqual(
                new Set(['last_int', '10', '5', '1']),
            );
        }
        const cut = script('skill_fletching/scripts/cut_logs.rs2');
        expect(cut.split('%action_delay = add(map_clock, 2);').length - 1).toBe(2);
        expect(cut).toContain('weakqueue*(fletch_logs, sub(%action_delay, map_clock))');
        expect(cut).toContain('def_int $fletching_experience = multiply($shaft_count, 5);');
        const bows = script('skill_fletching/scripts/bows.rs2');
        expect(bows).not.toMatch(/p_delay|queue/);
        expect(bows).toContain('inv_del(inv, bow_string, 1);');
        const fire = script('skill_firemaking/scripts/firemaking.rs2');
        const inv = fire.split('[label,light_logs_inv]')[1]!.split('\n[')[0]!;
        expect(inv).toContain('stat_random(firemaking, 64, 512)');
        expect(inv.split('%action_delay = calc(map_clock + 3);').length - 1).toBe(1);
        expect(inv.split('%action_delay = calc(map_clock + 4);').length - 1).toBe(2);
        expect(inv).toContain('p_opobj(4);');
        const flax = script('general_use/scripts/pickables.rs2').split('[oploc2,flax]')[1]!.split('\n[')[0]!;
        expect(flax.match(/p_delay\((\d+)\);/g)).toEqual(['p_delay(0);']);
        expect(flax).toContain('inv_add(inv, flax, 1);');
        expect(flax).toContain('if (random(16) < 3) {\n        loc_del(10);');
    });

    test('the runecraft script lines it ports', () => {
        const rc = script('skill_runecraft/scripts/runecraft.rs2');
        expect(rc).toContain('[oploc1,_rc_altar] @runecraft_runes;');
        const craft = rc.split('[label,runecraft_runes]')[1]!.split('\n[')[0]!;
        expect(craft).toContain('~get_runecraft_data(loc_param(rune_type))');
        expect(craft).toContain(
            '$rune_count_per_ess = calc($level / db_getfield($data, runecraft_table:multiplier, 0) + 1);',
        );
        expect(craft).toContain('def_int $total_ess = inv_total(inv, blankrune);');
        expect(craft).toContain(
            'stat_advance(runecraft, calc($total_ess * db_getfield($data, runecraft_table:experience, 0)));',
        );
        // One delay, after the runes.
        expect(craft.match(/p_delay\((\d+)\);/g)).toEqual(['p_delay(3);']);
    });
});

describe('the real sites the hand-worked cases stand for (their numbers are in families.test.ts)', () => {
    test('a profile at Woodcutting 60 holds a rune axe', () => {
        expect(profileAt('woodcutting', 60, { tools }).axe).toBe('rune_axe');
    });

    test('the Falador guards, the Lumbridge cook-o-matic and the earth altar', () => {
        expect(site('pickpocket', 'pickpocket:falador', 'guard1').areaPath).toContain('falador');
        const kitchen = world.sites.find(
            s => s.kind === 'range' && s.features.some(i => world.features[i]!.config === 'cooksquestrange'),
        )!;
        expect(kitchen.areaPath).toContain('lumbridge');
        // The ruins outside let in only a player holding the talisman: the altar's reach says so.
        expect(world.sites.find(s => s.id === 'rc-altar:earth-altar:0')!.reach).toEqual([['item:earth_talisman:held']]);
    });

    test('the Rellekka wheel spins as the Seers one; the Seers flax field picks 48 plants in turn', () => {
        const p = profileAt('crafting', 40, { tools });
        const wheel = world.sites.find(s => s.id === 'spinning-wheel:seers-village:0')!;
        const rellekka = world.sites.find(s => s.id === 'spinning-wheel:rellekka:0')!;
        expect(families.get('spinning')!.model(rellekka, { obj: 'flax' }, p, world)).toEqual(
            families.get('spinning')!.model(wheel, { obj: 'flax' }, p, world),
        );
        const field = world.sites.find(s => s.id === 'flax:flax:0')!;
        expect(families.get('pick')!.model(field, {}, p, world).features).toBe(48);
    });
});

test('the anvils, furnaces and spinning wheel a quest locks need it (gates.ts USE_GATES)', () => {
    const ids = ['anvil:asgarnia:1', 'anvil:rellekka:0', 'furnace:rellekka:0', 'spinning-wheel:rellekka:0'];
    expect(ids.map(id => world.sites.find(s => s.id === id)?.reach)).toEqual([
        [['quest:doric']],
        [['quest:viking']],
        [['quest:viking']],
        [['quest:viking']],
    ]);
});

test('every gathering and thieving site models at 99, or fails with a ModelError', () => {
    // At 99 with the best tools, no level or tool is missing: what is left is data the families don't model
    // (gem rocks, staged limestone, jungle trees no axe has a row for), each a ModelError, never a crash.
    const p = profileAt('thieving', 99, { tools });
    const spots = readSpots(data.scripts);
    const param = { tree: 'tree', rock: 'rock', pickpocket: 'npc', stall: 'stall' } as const;
    const by = { tree: 'woodcutting', rock: 'mining', pickpocket: 'pickpocket', stall: 'stall' } as const;
    /** The family runs at a site: each subtype, each modelled tool of a spot, salmon on a range or fire. */
    type Run = [family: string, params: unknown];
    const runsAt = (s: Site): Run[] => {
        const subs = Object.keys(s.counts);
        if (s.kind === 'fishing-spot')
            return subs.flatMap(spot =>
                [...(spots.get(spot)?.catches.keys() ?? [])].map((tool): Run => ['fishing', { spot, tool }]),
            );
        if (s.kind === 'range' || s.kind === 'fire') return [['cooking', { food: 'raw_salmon' }]];
        if (!(s.kind in by)) return [];
        const kind = s.kind as keyof typeof by;
        return subs.map((sub): Run => [by[kind], { [param[kind]]: sub }]);
    };
    let modelled = 0;
    for (const s of world.sites) {
        for (const [id, args] of runsAt(s)) {
            try {
                families.get(id)!.model(s, args, p, world);
                modelled++;
            } catch (e) {
                if (!(e instanceof ModelError)) throw e;
            }
        }
    }
    expect(modelled).toBeGreaterThan(1000);
});
