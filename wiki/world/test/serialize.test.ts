// world.json's text (serialize.ts) and its reading back (load.ts).
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadWorld } from '../load';
import { serializeWorld } from '../serialize';
import { WORLD_FORMAT, type Crossing, type Feature, type Site, type World } from '../types';

const tree = (x: number, z: number, config = 'tree'): Feature => ({
    source: 'loc',
    id: 1276,
    config,
    tile: { level: 0, x, z },
    shape: 10,
    rotation: 0,
    kind: 'tree',
    subtype: 'normal',
    name: 'Tree',
});

const world: World = {
    format: WORLD_FORMAT,
    generatedFrom: 'abc',
    areas: [{ id: 'town', name: 'Town', rects: [{ x1: 0, z1: 0, x2: 9, z2: 9 }] }],
    features: [tree(1, 2), tree(3, 4)],
    sites: [],
    npcSpawns: [
        {
            config: 'man',
            areaPath: ['town'],
            centre: { level: 0, x: 5, z: 5 },
            bbox: { x1: 4, z1: 5, x2: 6, z2: 5, level: 0 },
            count: 2,
            f2p: true,
            wander: 0,
            respawnTicks: 100,
            roam: { x1: 4, z1: 5, x2: 6, z2: 5, level: 0 },
            reach: [[]],
        },
    ],
    connectors: [
        {
            feature: 0,
            loc: { level: 0, x: 1, z: 2 },
            op: 1,
            opName: 'Climb-up',
            direction: 'up',
            landing: { level: 1, x: 1, z: 3 },
            stand: { level: 0, x: 1, z: 3 },
            relative: true,
            source: 'ladders+stairs/scripts/ladders.rs2:81',
        },
        // A trapdoor: Open swaps in the open trapdoor, whose Climb-down moves the player.
        {
            feature: 1,
            loc: { level: 0, x: 3, z: 4 },
            op: 1,
            opName: 'Open',
            direction: 'down',
            landing: { level: 0, x: 2, z: 6404 },
            stand: { level: 0, x: 2, z: 4 },
            relative: true,
            source: 'general_use/scripts/trapdoors.rs2:11',
            thenOp: { op: 1, opName: 'Climb-down' },
        },
    ],
    quests: [
        {
            id: 'ball',
            varp: 'ballquest',
            varpId: 226,
            complete: 7,
            stages: {},
            source: 'boy.rs2:13',
            varpDecreases: 'witch.rs2:25: set back',
        },
    ],
    loadoutRules: {
        entrana: { forbidCategories: { weapon_axe: 'both', cannon_parts: 'carried' }, source: 'monk.rs2:26' },
    },
    transports: [
        {
            kind: 'ship',
            route: 'port_sarim_to_karamja',
            npc: 'captain_tobias',
            from: { level: 0, x: 3028, z: 3216 },
            to: { level: 1, x: 2956, z: 3143 },
            fare: 30,
            requires: ['coins:30'],
            source: 'sailors.rs2:31',
            paidAt: ['sailors.rs2:29'],
        },
    ],
    gates: [
        {
            trigger: 'oploc1,chefdoor',
            kind: 'gate',
            loc: 'chefdoor',
            tile: { level: 0, x: 3143, z: 3443 },
            shape: 0,
            angle: 1,
            requires: [['item:chefs_hat:worn', 'skill:cooking:32']],
            from: 'far',
            source: 'skill_cooking/scripts/cooking_guild.rs2:4',
        },
        {
            trigger: 'oploc1,miningguildladder',
            kind: 'gate',
            loc: 'miningguildladder',
            tile: { level: 0, x: 3018, z: 3339 },
            shape: 10,
            angle: 0,
            requires: [['skill:mining:60']],
            landings: [{ stand: { level: 0, x: 3017, z: 3339 }, landing: { level: 0, x: 3017, z: 9739 } }],
            source: 'areas/area_falador/scripts/mining_guild.rs2:2',
        },
        {
            trigger: 'oploc1,_jungle_bush',
            kind: 'gate',
            loc: 'kharazi_jungle_plant1',
            tile: { level: 0, x: 2760, z: 2937 },
            shape: 10,
            angle: 0,
            requires: [['category:weapon_axe:held', 'item:machette:held', 'quest:legends']],
            opens: true,
            source: 'quests/quest_legends/scripts/jungle_tree.rs2:8',
        },
    ],
    crossings: [
        // A teleport with a random landing of two tiles, and a rolled shortcut that fails onto another tile.
        {
            via: 'teleport',
            act: { kind: 'item-on-loc', obj: 'air_talisman', loc: 'airtemple_ruined' },
            at: { level: 0, x: 2984, z: 3291 },
            from: [{ level: 0, x: 2984, z: 3290 }],
            landings: [
                { tile: { level: 0, x: 2841, z: 4829 }, spread: 1 },
                { tile: { level: 0, x: 2842, z: 4829 }, spread: 1 },
            ],
            requires: [['item:air_talisman:held']],
            source: 'skill_runecraft/scripts/runecraft.rs2:45',
        },
        {
            via: 'scripted',
            act: { kind: 'loc-op', loc: 'log_balance', op: 1 },
            at: { level: 0, x: 2602, z: 3336 },
            from: [{ level: 0, x: 2603, z: 3336 }],
            landings: [{ tile: { level: 0, x: 2598, z: 3336 }, spread: 0 }],
            requires: [['skill:agility:33']],
            ticks: 5,
            roll: {
                stat: 'agility',
                low: 60,
                high: 250,
                source: 'agility.rs2:10',
                fail: {
                    ticks: 4,
                    to: { level: 0, x: 2600, z: 3330 },
                    damage: 3,
                    hpDamage: { a: 0, b: 1, c: 3 },
                    back: 4,
                },
            },
            source: 'agility.rs2:12',
        },
    ],
    methods: [
        {
            id: 'tree-drop',
            name: 'Trees, dropped',
            family: 'woodcutting',
            at: { level: 0, x: 1, z: 2 },
            params: { tree: 'normal' },
            sink: { mode: 'drop' },
            site: 'tree:town:0',
            stand: { level: 0, x: 1, z: 3 },
            skill: 'woodcutting',
            minLevel: 1,
            levels: { woodcutting: 1 },
            ways: [{ reach: [], legs: [] }],
        },
    ],
};

/** The message loadWorld refuses `bad` with, less the file's name; `read` when it reads it. */
const refused = (bad: unknown): string => {
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, JSON.stringify(bad));
        try {
            loadWorld(file);
        } catch (e) {
            return (e as Error).message.replace(`${file} `, '');
        }
        return 'read';
    } finally {
        rmSync(dir, { recursive: true });
    }
};

/** loadWorld's refusal of gates[1] for `rule`. */
const refusedGate = (rule: string) => `is not a world.json: gates[1]: ${rule}: regenerate it with bun run world`;

describe('serializeWorld', () => {
    test('one area, feature, site, npc spawn cluster, connector, quest, rule, transport, gate, crossing or method per line, empty lists inline, a trailing newline', () => {
        expect(serializeWorld(world)).toBe(
            [
                '{',
                `  "format": ${WORLD_FORMAT},`,
                '  "generatedFrom": "abc",',
                '  "areas": [',
                '    {"id":"town","name":"Town","rects":[{"x1":0,"z1":0,"x2":9,"z2":9}]}',
                '  ],',
                '  "features": [',
                `    ${JSON.stringify(tree(1, 2))},`,
                `    ${JSON.stringify(tree(3, 4))}`,
                '  ],',
                '  "sites": [],',
                '  "npcSpawns": [',
                '    {"config":"man","areaPath":["town"],"centre":{"level":0,"x":5,"z":5},"bbox":{"x1":4,"z1":5,"x2":6,"z2":5,"level":0},"count":2,"f2p":true,"wander":0,"respawnTicks":100,"roam":{"x1":4,"z1":5,"x2":6,"z2":5,"level":0},"reach":[[]]}',
                '  ],',
                '  "connectors": [',
                '    {"feature":0,"loc":{"level":0,"x":1,"z":2},"op":1,"opName":"Climb-up","direction":"up","landing":{"level":1,"x":1,"z":3},"stand":{"level":0,"x":1,"z":3},"relative":true,"source":"ladders+stairs/scripts/ladders.rs2:81"},',
                '    {"feature":1,"loc":{"level":0,"x":3,"z":4},"op":1,"opName":"Open","direction":"down","landing":{"level":0,"x":2,"z":6404},"stand":{"level":0,"x":2,"z":4},"relative":true,"source":"general_use/scripts/trapdoors.rs2:11","thenOp":{"op":1,"opName":"Climb-down"}}',
                '  ],',
                '  "quests": [',
                '    {"id":"ball","varp":"ballquest","varpId":226,"complete":7,"stages":{},"source":"boy.rs2:13","varpDecreases":"witch.rs2:25: set back"}',
                '  ],',
                '  "loadoutRules": {',
                '    "entrana": {"forbidCategories":{"weapon_axe":"both","cannon_parts":"carried"},"source":"monk.rs2:26"}',
                '  },',
                '  "transports": [',
                '    {"kind":"ship","route":"port_sarim_to_karamja","npc":"captain_tobias","from":{"level":0,"x":3028,"z":3216},"to":{"level":1,"x":2956,"z":3143},"fare":30,"requires":["coins:30"],"source":"sailors.rs2:31","paidAt":["sailors.rs2:29"]}',
                '  ],',
                '  "gates": [',
                '    {"trigger":"oploc1,chefdoor","kind":"gate","loc":"chefdoor","tile":{"level":0,"x":3143,"z":3443},"shape":0,"angle":1,"requires":[["item:chefs_hat:worn","skill:cooking:32"]],"from":"far","source":"skill_cooking/scripts/cooking_guild.rs2:4"},',
                '    {"trigger":"oploc1,miningguildladder","kind":"gate","loc":"miningguildladder","tile":{"level":0,"x":3018,"z":3339},"shape":10,"angle":0,"requires":[["skill:mining:60"]],"landings":[{"stand":{"level":0,"x":3017,"z":3339},"landing":{"level":0,"x":3017,"z":9739}}],"source":"areas/area_falador/scripts/mining_guild.rs2:2"},',
                '    {"trigger":"oploc1,_jungle_bush","kind":"gate","loc":"kharazi_jungle_plant1","tile":{"level":0,"x":2760,"z":2937},"shape":10,"angle":0,"requires":[["category:weapon_axe:held","item:machette:held","quest:legends"]],"opens":true,"source":"quests/quest_legends/scripts/jungle_tree.rs2:8"}',
                '  ],',
                '  "crossings": [',
                `    ${JSON.stringify(world.crossings[0])},`,
                `    ${JSON.stringify(world.crossings[1])}`,
                '  ],',
                '  "methods": [',
                '    {"id":"tree-drop","name":"Trees, dropped","family":"woodcutting","at":{"level":0,"x":1,"z":2},"params":{"tree":"normal"},"sink":{"mode":"drop"},"site":"tree:town:0","stand":{"level":0,"x":1,"z":3},"skill":"woodcutting","minLevel":1,"levels":{"woodcutting":1},"ways":[{"reach":[],"legs":[]}]}',
                '  ]',
                '}',
                '',
            ].join('\n'),
        );
    });

    test('leaves out undefined fields, so an npc feature has no shape or rotation', () => {
        const npc: Feature = {
            source: 'npc',
            id: 2,
            config: 'man',
            tile: { level: 0, x: 1, z: 1 },
            kind: 'pickpocket',
            subtype: 'man',
            name: 'Man',
        };
        const line = serializeWorld({ ...world, features: [{ ...npc, shape: undefined }] })
            .split('\n')
            .find(l => l.includes('"config":"man"'))!;
        expect(JSON.parse(line)).toEqual(npc);
        expect(line).not.toContain('shape');
    });

    test('loadWorld reads back what serializeWorld wrote', () => {
        const dir = mkdtempSync(join(tmpdir(), 'world-'));
        try {
            const file = join(dir, 'world.json');
            writeFileSync(file, serializeWorld(world));
            expect(loadWorld(file)).toEqual(world);
            // An act, a roll, a gate's act with its choices, a free landing and a transport's act, written and
            // read back.
            const ladder = world.gates[1]!;
            const more: World = {
                ...world,
                gates: [
                    { ...world.gates[0]!, roll: world.crossings[1]!.roll! },
                    {
                        ...ladder,
                        landings: [{ ...ladder.landings![0]!, free: true }],
                        act: { kind: 'loc-op', loc: 'miningguildladder', op: 1, choices: ['Yes, let me down.'] },
                    },
                ],
                transports: [
                    {
                        ...world.transports[0]!,
                        act: { kind: 'npc-op', npc: 'captain_tobias', op: 1, choices: ['Yes please.'] },
                    },
                ],
            };
            writeFileSync(file, serializeWorld(more));
            expect(loadWorld(file)).toEqual(more);
            writeFileSync(file, `{"format":${WORLD_FORMAT},"areas":[]}`);
            expect(() => loadWorld(file)).toThrow(/not a world.json/);
            // A format-3 file written before quests and transports, with its format bumped by hand, is still
            // refused; so are a format-5 one without gates and one whose loadoutRules is not an object.
            const { quests: _, loadoutRules: _r, transports: _t, ...before } = world;
            writeFileSync(file, JSON.stringify(before));
            expect(() => loadWorld(file)).toThrow(
                /needs generatedFrom, areas, features, sites, npcSpawns, connectors, quests, loadoutRules, transports, gates, crossings and methods/,
            );
            const { gates: _g, ...noGates } = world;
            writeFileSync(file, JSON.stringify(noGates));
            expect(() => loadWorld(file)).toThrow(/not a world.json/);
            // A format-12 one, written before the methods, with its format bumped by hand.
            const { methods: _m, ...noMethods } = world;
            writeFileSync(file, JSON.stringify(noMethods));
            expect(() => loadWorld(file)).toThrow(/not a world.json/);
            writeFileSync(file, JSON.stringify({ ...world, loadoutRules: [] }));
            expect(() => loadWorld(file)).toThrow(/not a world.json/);
            const { crossings: _c, ...noCrossings } = world;
            writeFileSync(file, JSON.stringify(noCrossings));
            expect(() => loadWorld(file)).toThrow(/not a world.json/);
        } finally {
            rmSync(dir, { recursive: true });
        }
    });

    describe('loadWorld refuses a malformed crossing-model field, naming its row', () => {
        const [teleport, shortcut] = world.crossings as [Crossing, Crossing];
        const withCrossing = (c: unknown) => ({ ...world, crossings: [teleport, c] });
        const roll = shortcut.roll!;

        test.each([
            ['a via it does not know', { ...shortcut, via: 'ship' }, 'crossings[1]: a via of "ship"'],
            ['an act of no kind', { ...shortcut, act: { kind: 'swim' } }, 'crossings[1]: an act of kind "swim"'],
            [
                'an item-on-loc with both an obj and a category',
                { ...teleport, act: { kind: 'item-on-loc', obj: 'a', category: 'b', loc: 'c' } },
                'crossings[1]: an item-on-loc act needs a loc and one of an obj or a category',
            ],
            [
                'a loc-op of op 6',
                { ...shortcut, act: { kind: 'loc-op', loc: 'x', op: 6 } },
                'crossings[1]: a loc-op act needs a loc, an op 1-5, and choices, when it has them, as option texts',
            ],
            [
                'loc-op choices that are not texts',
                { ...shortcut, act: { kind: 'loc-op', loc: 'x', op: 1, choices: [''] } },
                'crossings[1]: a loc-op act needs a loc, an op 1-5, and choices, when it has them, as option texts',
            ],
            [
                'npc-op choices that are not texts',
                { ...shortcut, act: { kind: 'npc-op', npc: 'aubury', op: 3, choices: [2] } },
                'crossings[1]: an npc-op act needs an npc, an op 1-5, and choices, when it has them, as option texts',
            ],
            ['no landings', { ...teleport, landings: [] }, 'crossings[1]: no landings'],
            [
                'a spread that is not run ticks',
                { ...teleport, landings: [{ tile: teleport.landings[0]!.tile, spread: -1 }] },
                'crossings[1]: a landing needs a tile, spread, when it has one, as run ticks, and chance, when it has one, in (0, 1]',
            ],
            [
                'a chance past 1',
                { ...teleport, landings: [{ tile: teleport.landings[0]!.tile, chance: 1.5 }] },
                'crossings[1]: a landing needs a tile, spread, when it has one, as run ticks, and chance, when it has one, in (0, 1]',
            ],
            [
                'a chance on some landings only',
                {
                    ...teleport,
                    landings: [{ tile: teleport.landings[0]!.tile, chance: 0.5 }, { tile: teleport.landings[0]!.tile }],
                },
                'crossings[1]: its landings all carry a chance or none do',
            ],
            [
                'chances that sum past 1',
                {
                    ...teleport,
                    landings: [
                        { tile: teleport.landings[0]!.tile, chance: 0.6 },
                        { tile: teleport.landings[0]!.tile, chance: 0.5 },
                    ],
                },
                "crossings[1]: its landings' chances sum past 1",
            ],
            [
                'a roll with no fail',
                { ...shortcut, roll: { ...roll, fail: undefined } },
                "crossings[1]: a roll's fail needs ticks and damage",
            ],
            [
                'a way back with no fail tile',
                {
                    ...shortcut,
                    roll: { ...roll, fail: { ticks: 4, damage: 0, hpDamage: { a: 0, b: 1, c: 0 }, back: 2 } },
                },
                "crossings[1]: a roll's fail.back is run ticks from its fail.to",
            ],
            [
                'a damage form dividing by 0',
                { ...shortcut, roll: { ...roll, fail: { ...roll.fail, hpDamage: { a: 15, b: 0, c: 1 } } } },
                "crossings[1]: a roll's fail.hpDamage needs a and c whole, a not negative, and b a whole number above 0",
            ],
            [
                'a roll with no damage form',
                { ...shortcut, roll: { ...roll, fail: { ticks: 4, damage: 3 } } },
                "crossings[1]: a roll's fail.hpDamage needs a and c whole, a not negative, and b a whole number above 0",
            ],
            [
                'a damage that drifted from its form at 99 hitpoints',
                { ...shortcut, roll: { ...roll, fail: { ...roll.fail, damage: 4 } } },
                "crossings[1]: a roll's fail.damage is not its hpDamage at 99 hitpoints",
            ],
            [
                'success ticks that are not a count',
                { ...shortcut, ticks: -1 },
                'crossings[1]: its ticks, when it has them, is a count',
            ],
            ['a rolled row with no source', { ...shortcut, source: undefined }, 'crossings[1]: no source'],
            [
                'requires with no set (the free form is [[]])',
                { ...teleport, requires: [] },
                'crossings[1]: its requires has no set, so nothing makes the move ([[]] asks for nothing)',
            ],
        ])('%s', (_, row, why) => {
            expect(refused(withCrossing(row))).toBe(`is not a world.json: ${why}: regenerate it with bun run world`);
        });

        test("a gate's requires, roll, act, landings and oneWay and a transport's act are checked too", () => {
            expect(
                refused({ ...world, gates: [world.gates[0], { ...world.gates[1], roll: { stat: 'agility' } }] }),
            ).toBe(
                'is not a world.json: gates[1]: a roll needs a stat, whole low and high bounds, and a source: regenerate it with bun run world',
            );
            expect(
                refused({
                    ...world,
                    gates: [
                        world.gates[0],
                        { ...world.gates[1], act: { kind: 'loc-op', loc: 'x', op: 1, choices: 'Yes' } },
                    ],
                }),
            ).toBe(
                'is not a world.json: gates[1]: a loc-op act needs a loc, an op 1-5, and choices, when it has them, as option texts: regenerate it with bun run world',
            );
            // A gate's act is a loc-op of its own loc and its trigger's op.
            for (const act of [
                { kind: 'npc-op', npc: 'dwarf', op: 1 },
                { kind: 'loc-op', loc: 'chefdoor', op: 1 },
                { kind: 'loc-op', loc: 'miningguildladder', op: 2 },
            ])
                expect(refused({ ...world, gates: [world.gates[0], { ...world.gates[1], act }] })).toBe(
                    "is not a world.json: gates[1]: its act is not a loc-op of the row's loc and its trigger's op: regenerate it with bun run world",
                );
            const landing = world.gates[1]!.landings![0]!;
            for (const landings of [[{ ...landing, free: false }], [{ stand: landing.stand }], 'here'])
                expect(refused({ ...world, gates: [world.gates[0], { ...world.gates[1], landings }] })).toBe(
                    landings === 'here'
                        ? 'is not a world.json: gates[1]: its landings is not a list: regenerate it with bun run world'
                        : 'is not a world.json: gates[1]: a landing needs a stand and a landing tile, and free, when it has it, as true: regenerate it with bun run world',
                );
            // oneWay is true, and only on a row with from (gates[0] has one, gates[1] none).
            for (const g of [
                { ...world.gates[0], oneWay: 'yes' },
                { ...world.gates[1], oneWay: true },
            ])
                expect(refused({ ...world, gates: [g, world.gates[1]] })).toBe(
                    'is not a world.json: gates[0]: oneWay, when it has it, is true, on a row with from: regenerate it with bun run world',
                );
            // A gate's success ticks are a count, on a row whose landing is read (to or landings).
            const { landings: _, ...unlanded } = world.gates[1]!;
            for (const g of [
                { ...world.gates[1], ticks: 1.5 },
                { ...unlanded, ticks: 3 },
            ])
                expect(refused({ ...world, gates: [world.gates[0], g] })).toBe(
                    'is not a world.json: gates[1]: its ticks, when it has them, is a count, on a row with to or landings: regenerate it with bun run world',
                );
            expect(refused({ ...world, gates: [world.gates[0], { ...world.gates[1], ticks: 3 }] })).toBe('read');
            // Each stand's ticks sit beside the row's on a row with to, each stand once, a stand tile and a count, the
            // row's ticks the most of them.
            const stand = landing.stand;
            const { landings: __, ...toRow } = { ...world.gates[1]!, to: landing.landing, ticks: 3 };
            const why = (g: object) => refused({ ...world, gates: [world.gates[0], g] });
            const LIST = 'its standTicks, when it has them, is a list beside its ticks, on a row with to';
            expect(why({ ...toRow, ticks: undefined, standTicks: [{ stand, ticks: 3 }] })).toBe(refusedGate(LIST));
            expect(why({ ...toRow, standTicks: [] })).toBe(refusedGate(LIST));
            // A landings row has none: its stands can land on different tiles in different ticks.
            expect(why({ ...world.gates[1], ticks: 3, standTicks: [{ stand, ticks: 3 }] })).toBe(refusedGate(LIST));
            expect(why({ ...toRow, standTicks: [{ stand: 'here', ticks: 3 }] })).toBe(
                refusedGate('a standTicks entry needs a stand tile and ticks'),
            );
            expect(
                why({
                    ...toRow,
                    standTicks: [
                        { stand, ticks: 3 },
                        { stand, ticks: 2 },
                    ],
                }),
            ).toBe(refusedGate(`its standTicks has the stand (${stand.x}, ${stand.z}, ${stand.level}) twice`));
            for (const ticks of [2, 4])
                expect(why({ ...toRow, standTicks: [{ stand, ticks }] })).toBe(
                    refusedGate("its ticks is the most of its standTicks'"),
                );
            expect(why({ ...toRow, standTicks: [{ stand, ticks: 3 }] })).toBe('read');
            // A gate's requires has a set (the free form is [[]]); a quest window's is [].
            expect(refused({ ...world, gates: [world.gates[0], { ...world.gates[1], requires: [] }] })).toBe(
                'is not a world.json: gates[1]: a gate whose requires has no set, so nothing opens it ([[]] asks for nothing): regenerate it with bun run world',
            );
            expect(
                refused({
                    ...world,
                    gates: [world.gates[0], { ...world.gates[1], kind: 'quest-window', requires: [] }],
                }),
            ).toBe('read');
            expect(refused({ ...world, transports: [{ ...world.transports[0], act: { kind: 'interface' } }] })).toBe(
                'is not a world.json: transports[0]: an interface act needs a component: regenerate it with bun run world',
            );
        });
    });
});

test("loadWorld reads an agility-course site's course back, and refuses a malformed one, naming its row", () => {
    const tile = { level: 0, x: 1, z: 2 };
    const obstacle = (step: number, feature: number) => ({ step, feature, loc: 'log', tile, source: 'c.rs2:3' });
    const course = { varp: 'test_course_progress', lapBonus: 420, source: 'c.rs2:28', obstacles: [obstacle(1, 0)] };
    const site: Site = {
        id: 'agility-course:town:0',
        kind: 'agility-course',
        areaPath: ['town'],
        centre: tile,
        bbox: { x1: 1, z1: 2, x2: 3, z2: 4 },
        stand: tile,
        counts: { test: 2 },
        features: [0, 1],
        f2p: false,
        multiway: false,
        wildernessLevel: 0,
        reach: [[]],
        course: { ...course, obstacles: [obstacle(1, 0), obstacle(1, 1), obstacle(2, 1)] },
    };
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, serializeWorld({ ...world, sites: [site] }));
        expect(loadWorld(file).sites).toEqual([site]);
    } finally {
        rmSync(dir, { recursive: true });
    }
    const why = (s: unknown): string => refused({ ...world, sites: [site, s] });
    const { course: _, ...bare } = site;
    expect(why(bare)).toBe(
        'is not a world.json: sites[1]: an agility-course site, and only one, has a course: regenerate it with bun run world',
    );
    expect(why({ ...site, kind: 'tree' })).toBe(
        'is not a world.json: sites[1]: an agility-course site, and only one, has a course: regenerate it with bun run world',
    );
    expect(why({ ...site, course: { ...course, lapBonus: -1 } })).toBe(
        'is not a world.json: sites[1]: a course needs a varp, a lap bonus and a source: regenerate it with bun run world',
    );
    expect(why({ ...site, course: { ...course, obstacles: [] } })).toBe(
        'is not a world.json: sites[1]: a course with no obstacles: regenerate it with bun run world',
    );
    // world has two features, so 2 is none.
    expect(why({ ...site, course: { ...course, obstacles: [obstacle(1, 2)] } })).toBe(
        "is not a world.json: sites[1]: a course's obstacle needs a feature, a loc, a tile and a source: regenerate it with bun run world",
    );
    for (const steps of [[2], [1, 3], [1, 2, 1], [0, 1]])
        expect(why({ ...site, course: { ...course, obstacles: steps.map(n => obstacle(n, 0)) } })).toBe(
            "is not a world.json: sites[1]: a course's obstacles are in lap order from step 1, with no step missed: regenerate it with bun run world",
        );
});

test("loadWorld reads a method's npcs back, and refuses a malformed one, naming its row", () => {
    const method = world.methods[0]!;
    const npcs = {
        maxHit: 4,
        hunters: [
            { npc: 'giant', upTo: 56 },
            { npc: 'dragon', upTo: null },
        ],
        retreat: 3,
    };
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, serializeWorld({ ...world, methods: [{ ...method, npcs }] }));
        expect(loadWorld(file).methods[0]!.npcs).toEqual(npcs);
    } finally {
        rmSync(dir, { recursive: true });
    }
    const why = (n: unknown): string => refused({ ...world, methods: [method, { ...method, npcs: n }] });
    const shape =
        'is not a world.json: methods[1]: its npcs needs a maxHit, a list of hunters, and a retreat, when it has one, as a count: regenerate it with bun run world';
    expect(why({ ...npcs, maxHit: -1 })).toBe(shape);
    expect(why({ maxHit: 4 })).toBe(shape);
    expect(why({ ...npcs, retreat: 'low' })).toBe(shape);
    expect(why({ ...npcs, hunters: [{ npc: 'giant' }] })).toBe(
        'is not a world.json: methods[1]: a hunter needs an npc and an upTo, a combat level or null: regenerate it with bun run world',
    );
});

test("loadWorld reads a method's area hazard back, and refuses a malformed one, naming its row", () => {
    const method = world.methods[0]!;
    const areaHazard = { wildernessLevel: 3, multiway: true };
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, serializeWorld({ ...world, methods: [{ ...method, areaHazard }] }));
        expect(loadWorld(file).methods[0]!.areaHazard).toEqual(areaHazard);
    } finally {
        rmSync(dir, { recursive: true });
    }
    const why = (a: unknown): string => refused({ ...world, methods: [method, { ...method, areaHazard: a }] });
    const shape =
        'is not a world.json: methods[1]: its areaHazard needs a wildernessLevel, a count, and multiway, a boolean: regenerate it with bun run world';
    expect(why({ ...areaHazard, wildernessLevel: -1 })).toBe(shape);
    expect(why({ wildernessLevel: 3 })).toBe(shape);
    expect(why(true)).toBe(shape);
});

test('loadWorld refuses a file of another format, or of none, and says how to regenerate it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, serializeWorld({ ...world, format: WORLD_FORMAT + 1 }));
        expect(() => loadWorld(file)).toThrow(`format ${WORLD_FORMAT + 1}, this code reads format ${WORLD_FORMAT}`);
        const { format: _, ...old } = world;
        writeFileSync(file, JSON.stringify(old));
        expect(() => loadWorld(file)).toThrow(/format none.*regenerate it with bun run world/);
        // Format 10 was written before sites and npc spawn clusters had their reach.
        writeFileSync(file, serializeWorld({ ...world, format: 10 }));
        expect(() => loadWorld(file)).toThrow(`format 10, this code reads format ${WORLD_FORMAT}`);
        // Format 11 was written before resource and processor sites had their nearest bank.
        writeFileSync(file, serializeWorld({ ...world, format: 11 }));
        expect(() => loadWorld(file)).toThrow(`format 11, this code reads format ${WORLD_FORMAT}`);
        // Format 12 was written before the curated methods.
        writeFileSync(file, serializeWorld({ ...world, format: 12 }));
        expect(() => loadWorld(file)).toThrow(`format 12, this code reads format ${WORLD_FORMAT}`);
        // Format 13 was written two ways: with the methods (main), or before a gate row could carry its act, a
        // loc-op act its choices and a gate's landing that it is free (the crossing model); format 14 is the
        // second with its acts but no methods.
        writeFileSync(file, serializeWorld({ ...world, format: 13 }));
        expect(() => loadWorld(file)).toThrow(`format 13, this code reads format ${WORLD_FORMAT}`);
        writeFileSync(file, serializeWorld({ ...world, format: 14 }));
        expect(() => loadWorld(file)).toThrow(`format 14, this code reads format ${WORLD_FORMAT}`);
        // Format 16 was written before crossing and gate rows carried their success ticks and a roll's failure its
        // damage at the player's hitpoints (hpDamage).
        writeFileSync(file, serializeWorld({ ...world, format: 16 }));
        expect(() => loadWorld(file)).toThrow(`format 16, this code reads format ${WORLD_FORMAT}`);
        // Format 17 was written before a method's sink could run process steps (`process`, its sites `processors`)
        // and a source withdraw from the bank.
        writeFileSync(file, serializeWorld({ ...world, format: 17 }));
        expect(() => loadWorld(file)).toThrow(`format 17, this code reads format ${WORLD_FORMAT}`);
        // Format 18 was written before a gate row carried each stand's ticks (standTicks) and a method way's walks
        // could be null (a pair no walk joins).
        writeFileSync(file, serializeWorld({ ...world, format: 18 }));
        expect(() => loadWorld(file)).toThrow(`format 18, this code reads format ${WORLD_FORMAT}`);
    } finally {
        rmSync(dir, { recursive: true });
    }
});

test('loadWorld names a file that is not valid JSON and says how to regenerate it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'world-'));
    try {
        const file = join(dir, 'world.json');
        writeFileSync(file, '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n');
        expect(() => loadWorld(file)).toThrow(/world\.json is not valid JSON \(.*\): regenerate it with bun run world/);
    } finally {
        rmSync(dir, { recursive: true });
    }
});
