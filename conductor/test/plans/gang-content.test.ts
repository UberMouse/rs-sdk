// What the four gang plans say of the world, held against the game's own data (server/content): the npcs and locs they
// click, by name, option and place; the kits' landing after a death; and what a script gives without taking a slot for it.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configName, objInfo } from '../../lib/packs';
import { MAPS } from '../../../wiki/world/paths';
import { parseMapSquare } from '../../../wiki/world/sources/maps';
import { needsSlot, paramsNow } from '../../lib/plan/room';
import { locName, locs, npcName, npcs, optionsOf, placed } from '../../rehearse/data';
import arrav from '../../plans/shield-of-arrav';
import arravPartner from '../../plans/shield-of-arrav-partner';
import heroes from '../../plans/heroes-quest';
import heroesPartner from '../../plans/heroes-quest-partner';
import { ARRAV, ARRAV_PARTNER, HEROES, HEROES_PARTNER } from './gang-journals';
import { resumedView } from './resumed';

const CONTENT = join(import.meta.dir, '../../../server/content/scripts');
const PLANS = { arrav, arravPartner, heroes, heroesPartner };
const quest = (name: string) => (name.startsWith('arrav') ? 'blackarmgang' : 'hero');
interface Spot {
    x: number;
    z: number;
    level?: number;
}
interface Click {
    target?: string;
    npc?: string;
    name?: string;
    option?: string;
    tile?: Spot;
    at?: Spot;
    area?: Spot & { radius: number };
}
/** The npcs the map squares around a tile place within `r` of it, by config name. */
const spawned = (from: Spot, r: number): string[] =>
    [-1, 0, 1].flatMap(dx =>
        [-1, 0, 1].flatMap(dz => {
            const [mx, mz] = [(from.x >> 6) + dx, (from.z >> 6) + dz];
            const file = join(MAPS, `m${mx}_${mz}.jm2`);
            if (!existsSync(file)) return [];
            return parseMapSquare(mx, mz, readFileSync(file, 'utf8'))
                .npcs.filter(
                    n =>
                        n.tile.level === (from.level ?? 0) &&
                        Math.max(Math.abs(n.tile.x - from.x), Math.abs(n.tile.z - from.z)) <= r,
                )
                .flatMap(n => configName('npc', n.id) ?? []);
        }),
    );
/** The game's text for it, on any case. */
const says = (re: string | undefined, text: string) => re === undefined || new RegExp(re, 'i').test(text);
/** Doors and chests carry another name's options while open: any loc on the tile whose name fits, or one it turns into. */
const offers = (config: string, option?: string) => optionsOf(locs.get(config)).some(o => says(option, o.text));
/** Every config a script may put in a loc's place has the options its scripts answer. */
const NAMES = new Map<string, string[]>();
for (const id of locs.keys()) NAMES.set(locName(id), [...(NAMES.get(locName(id)) ?? []), id]);

/** Phases on a script's word alone: the fire the bot lit, what stands where only while the quest runs. */
const MADE: readonly string[] = ['cook'];

describe.each(Object.entries(PLANS))('%s: what it clicks is in the game', (name, plan) => {
    const view = resumedView(plan, { quest: quest(name), at: { x: 3222, z: 3218 } });
    const clicks = plan.phases.map(p => [p.name, p.task.name, paramsNow(p, view) as Click] as const);

    test('npcs talked to or fought', () => {
        const wrong = clicks.flatMap(([phase, task, p]) => {
            const who =
                task === 'combat' ? p.target : task === 'talk' ? p.npc : p.target === 'npc' ? p.name : undefined;
            const spot = p.at ?? p.area;
            if (!who || !spot) return [];
            const option = task === 'combat' ? 'Attack' : (p.option ?? 'Talk-to');
            const re = task === 'combat' ? `^${who}$` : who;
            const found = spawned(spot, 24).some(
                n => says(re, npcName(n)) && optionsOf(npcs.get(n)).some(o => says(option, o.text)),
            );
            return found ? [] : [`${phase}: ${who} with ${option} near ${JSON.stringify(spot)}`];
        });
        expect(wrong).toEqual([]);
    });
    test('locs clicked, on their tiles', () => {
        const wrong = clicks.flatMap(([phase, , p]) => {
            if (p.target !== 'loc' || !p.name || MADE.includes(phase)) return [];
            const spot = p.tile ?? p.at!;
            const level = p.tile?.level ?? p.at?.level ?? 0;
            const here = placed('locs', { x: spot.x, z: spot.z, level }, p.tile ? 0 : 5).filter(l =>
                says(p.name, locName(l.name)),
            );
            // An opened one keeps its name and shows other options.
            const found = here.some(l => (NAMES.get(locName(l.name)) ?? []).some(id => offers(id, p.option)));
            return found ? [] : [`${phase}: ${p.name} with ${p.option} at ${JSON.stringify(spot)}`];
        });
        expect(wrong).toEqual([]);
    });
});

test.each([
    ['Ice warrior', 2849, 9911, 0],
    ['Ice Queen', 2866, 9952, 0],
    ['Entrana Fire Bird', 2847, 3386, 0],
    ['Grip', 2777, 3198, 0],
    ['Chaos druid', 2933, 9849, 0],
    ['Jailer', 2931, 9693, 0],
    ['Blue dragon', 2895, 9790, 0],
    ['Pirate', 2791, 3170, 0],
    ['Jonny the beard', 3223, 3395, 0],
    ['Weaponsmaster', 3247, 3384, 1],
])('%s fights there (gang-quests-sweep.test.ts)', (name, x, z, level) => {
    const there = spawned({ x, z, level }, 24).filter(n => npcName(n) === name);
    expect(there.some(n => optionsOf(npcs.get(n)).some(o => o.text === 'Attack'))).toBe(true);
});

/** Every `inv_add(inv, x` of the scripts that serve the two quests. */
const scripts = (dir: string): string[] =>
    readdirSync(join(CONTENT, dir), { recursive: true })
        .map(String)
        .filter(f => f.endsWith('.rs2'))
        .map(f => readFileSync(join(CONTENT, dir, f), 'utf8'));
const gives = (dir: string) =>
    scripts(dir).flatMap(text => [...text.matchAll(/inv_add\(inv, (\w+), (\d+)\)/g)].map(m => m[1]!));

describe('a full pack', () => {
    /** Who gives it there with nothing taken for it: the plan and the steps that ask. */
    const GIVEN: Record<string, [keyof typeof PLANS, string][]> = {
        the_shield_of_arrav: [['arrav', 'take-book']],
        arravshield1: [['arrav', 'search-chest']],
        phoenixkey2: [['arrav', 'straven-key']],
        id_papers: [['heroesPartner', 'trobert']],
        misc_key: [['heroesPartner', 'grip-key']],
        master_thief_armband: [['heroes', 'straven-armband']],
        blamish_snail_slime: [['heroes', 'slime']],
        dusty_key: [['heroes', 'velrak']],
    };
    const junk = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`Junk ${i}`, 1]));
    test.each(Object.entries(GIVEN))('%s: a slot is freed first', (obj, steps) => {
        for (const [name, step] of steps) {
            const plan = PLANS[name];
            const p = plan.phases.find(x => x.name === step)!;
            const v = resumedView(plan, { quest: quest(name), at: { x: 3222, z: 3218 }, held: junk });
            expect(needsSlot(p, v)).toBe(true);
        }
        expect(objInfo(obj)).toBeDefined();
    });
    test('nothing else is given by the two quests without a word here', () => {
        /** `roomFor` sees to the two candlesticks and the Black Arm half; the rod, the empty vial and the reward come for something taken. */
        const known = ['petecandlestick', 'oily_fishing_rod', 'vial_empty', 'coins', 'arravshield2'];
        const given = new Set([...gives('quests/quest_hero'), ...gives('quests/quest_blackarmgang')]);
        expect([...given].filter(o => !GIVEN[o] && !known.includes(o))).toEqual([]);
    });
    const FULL = { ...Object.fromEntries(Object.entries(junk).slice(0, 21)), 'Fire feather': 1, Swordfish: 6 };
    test.each([
        ['heroesPartner', HEROES_PARTNER.DEPUTY, { x: 2775, z: 3191 }, 3],
        ['arravPartner', ARRAV_PARTNER.SEEK, { x: 3251, z: 3388 }, 4],
        ['heroes', HEROES.GRIP_DEAD, { x: 2791, z: 3186 }, 1],
        ['arrav', ARRAV.JOINED, { x: 3222, z: 3474 }, 1],
    ] as const)('%s makes room for what comes by hand or in pairs', (name, journal, spot, slots) => {
        const plan = PLANS[name];
        const v = resumedView(plan, { quest: quest(name), at: spot, held: FULL, journal });
        const room = plan.phases.find(p => p.name === 'pack-room')!;
        expect(paramsNow(room, v)).toEqual({ drop: [{ item: '^Swordfish$', count: slots }] });
    });
});

test('what the givers look for in the bank, a plan fetches from there', () => {
    const givers = ['quests/quest_hero', 'quests/quest_blackarmgang']
        .flatMap(dir => readdirSync(join(CONTENT, dir), { recursive: true }).map(f => join(dir, String(f))))
        .filter(f => f.endsWith('.rs2') && !f.endsWith('_journal.rs2'))
        .concat(['straven', 'katrine'].map(f => `areas/area_varrock/scripts/${f}.rs2`))
        .concat('areas/area_port_sarim/scripts/gerrant.rs2');
    const looked = new Set(
        givers.flatMap(f =>
            [...readFileSync(join(CONTENT, f), 'utf8').matchAll(/(?:~obj_gettotal\(|inv_total\(bank, )(\w+)\)/g)].map(
                m => m[1]!,
            ),
        ),
    );
    const bank: Record<string, number> = {};
    for (const obj of looked) bank[objInfo(obj)!.name!] = 1;
    const fetched = Object.keys(PLANS).flatMap(name => {
        const plan = PLANS[name as keyof typeof PLANS];
        const v = resumedView(plan, { quest: quest(name as keyof typeof PLANS), at: { x: 3222, z: 3218 }, bank });
        return plan.phases
            .filter(p => p.name.startsWith('fetch-'))
            .flatMap(p => (paramsNow(p, v) as { withdraw: { item: string }[] }).withdraw.map(w => w.item));
    });
    expect(looked.size).toBeGreaterThan(6);
    expect(Object.keys(bank).filter(name => !fetched.includes(name))).toEqual([]);
});

test('a death lands within two tiles of (3221,3218) in Lumbridge, where the sweep begins again', () => {
    const death = readFileSync(join(CONTENT, 'player/scripts/death.rs2'), 'utf8');
    expect(death).toContain('p_teleport(map_findsquare(0_50_50_21_18, 0, 2,');
});
