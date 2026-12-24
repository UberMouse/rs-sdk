// The build report's lines (report-text.ts) and which of them fail the build (report.ts failed).
import { describe, expect, test } from 'bun:test';
import { failed, type BuildReport } from '../report';
import {
    formatChecks,
    formatCurated,
    formatMethods,
    formatNpcTeleports,
    formatReport,
    formatScripted,
    formatTeleports,
} from '../report-text';

const at = (x: number, z: number) => ({ level: 0, x, z });

describe('formatReport', () => {
    const report: BuildReport = {
        features: { bank: 3, tree: 2 },
        sites: { bank: 1, tree: 1 },
        uncovered: [],
        npcUncovered: [],
        unpacked: {},
        log: [],
        connectors: { derived: 3, locs: 2, oneWay: [], underived: {}, offLand: [] },
        quests: { count: 68, overrides: ['cog', 'ikov'], unread: [], stale: [] },
        transports: {
            ships: 19,
            routes: 9,
            curated: 2,
            windows: [],
            underived: [],
            unreached: [],
            staleOutOfScope: [],
            unusedRoutes: [],
            other: [],
            outOfScope: [],
        },
        gates: {
            candidates: 3,
            kinds: { gate: 2, 'side-effect': 1 },
            placed: 4,
            forms: { quest: 1, skill: 1 },
            unreviewed: [],
            stale: [],
            drifted: [],
            invalid: [],
            unnamed: [],
            unplaced: [],
            unclear: [],
            windows: [],
            other: [],
            skippedCheckers: [],
            untimedQueues: [],
            landings: {
                counts: { to: 0, landings: 0, opens: 0, underived: 0, windows: 0 },
                underived: [],
                offLand: [],
                unlanded: [],
                rolled: 0,
                unrolled: [],
                waited: [],
                stepped: [],
            },
        },
        scripted: {
            rows: 0,
            counts: { triggers: {}, locs: { rows: 0, unsettled: 0, duplicate: 0, door: 0, 'not-a-passage': 0 } },
            unsettled: [],
            duplicates: [],
        },
        teleports: { rows: 0, unstood: [], offLand: [] },
        npcTeleports: { rows: 0, unstood: [], offLand: [], unjoined: [], other: [] },
        curated: { rows: 0, unstood: [], offLand: [], stepped: [] },
        reach: {
            nodes: 64,
            reached: 10,
            free: 8,
            byLevel: [10, 0, 0, 0],
            sets: 2,
            labels: 11,
            edges: { connectors: 0, gates: 1, transports: 0, crossings: 0 },
            openTiles: 0,
            offLand: 0,
            bound: { max: 16, tiles: 0, sample: [] },
            skipped: [],
            ms: 1,
            bytes: 1024,
        },
        distance: {
            contexts: { bank: 1, furnace: 0, range: 0, anvil: 0 },
            sinks: { bank: 1, furnace: 0, range: 0, anvil: 0 },
            found: { bank: 1, furnace: 0, range: 0, anvil: 0 },
            missing: { bank: 0, furnace: 0, range: 0, anvil: 0 },
            settled: 10,
            ms: 1,
            bytes: 1024,
        },
        unpriced: [],
        stranded: [],
        unreached: { pockets: [], expected: 0, invalid: [], stale: [] },
        methods: { resolved: 6, errors: [] },
        checks: {
            unclaimed: {
                left: [],
                allowed: 3,
                invalid: [],
                stale: [],
                reasons: [
                    ['crop: 2.6', 2],
                    ['quest one-off', 1],
                ],
            },
            'near-miss': { left: [], allowed: 2, invalid: [], stale: [] },
            split: { left: [], allowed: 0, invalid: [], stale: [] },
            stand: { left: [], allowed: 0, invalid: [], stale: [] },
            moving: { left: [], allowed: 1, invalid: [], stale: [] },
        },
    };
    const gatesLine =
        'gates: 3 candidates, by kind gate 2, side-effect 1; 4 placed; requirement forms quest 1, skill 1';
    const landingsLine =
        'gate moves on objects: 0 to, 0 landings, 0 opens, 0 underived (rows; 0 quest windows left as they are); ' +
        '0 gate rows behind a roll';
    const scriptedLine =
        'scripted moves: 0 crossing rows; triggers ; placed locs rows 0, unsettled 0, duplicate 0, door 0, not-a-passage 0';
    const teleportsLine = 'dbrow teleports: 0 crossing rows (gates.ts DBROW_TELEPORTS)';
    const npcTeleportsLine = 'npc teleports: 0 crossing rows (gates.ts NPC_TELEPORTS)';
    const curatedLine = 'curated crossings: 0 crossing rows (gates.ts CURATED_CROSSINGS)';
    const tail = [
        'quests: 68, 2 of them from gates.ts overrides (cog, ikov)',
        'transports: 19 ship rows on 9 routes, 2 curated rows',
        gatesLine,
        landingsLine,
        scriptedLine,
        teleportsLine,
        npcTeleportsLine,
        curatedLine,
    ];

    test('counts, then coverage, then connectors, quests, transports and gates', () =>
        expect(formatReport(report)).toEqual([
            'features: bank 3, tree 2',
            'sites: bank 1, tree 1',
            'coverage: every site of a covered kind lies in an area',
            'connectors: 3 derived on 2 locs, 0 one-way, 0 underived',
            ...tail,
        ]));

    test('warns of the crossing costs the distances could not price, after the gate moves', () => {
        const unpriced = ['teleport item-on-loc air_talisman ruins (3214, 3221): no walk to its landing (3220, 3220)'];
        expect(formatReport({ ...report, unpriced }).slice(-2)).toEqual([
            'warning: 1 crossing costs the distances could not price, those edges not taken:',
            `  ${unpriced[0]}`,
        ]);
    });

    test('warns of the stranded landings after the unpriced crossing costs', () => {
        const stranded = ['teleport npc-op 4 aubury (3253, 3402) (essence_mine.rs2:25): (2895, 4838)'];
        expect(formatReport({ ...report, stranded }).slice(-2)).toEqual([
            "warning: 1 random landings no walk leaves for the rest of their row's, given no spread:",
            `  ${stranded[0]}`,
        ]);
        expect(failed({ ...report, stranded })).toBe(false);
    });

    test('lists the one-way and off-land connectors, and the underived ops by what stopped them', () => {
        const lines = formatReport({
            ...report,
            connectors: {
                derived: 3,
                locs: 2,
                oneWay: ['ladder (1, 2) op1 Climb-up -> (1, 3) L1 (ladders.rs2:81)'],
                offLand: ['ladder (5, 5) op1 Climb-up -> (5, 6) L4 (ladders.rs2:62)'],
                underived: {
                    '`@unhandled_stairs(loc_coord)` (stairs.rs2:41) does not move the player': [
                        'stairs (9, 9) op1',
                        'stairs (8, 8) op1',
                    ],
                },
            },
        });
        expect(lines.slice(3)).toEqual([
            'connectors: 3 derived on 2 locs, 1 one-way, 2 underived',
            'warning: 1 one-way connectors (none back within 5 tiles):',
            '  ladder (1, 2) op1 Climb-up -> (1, 3) L1 (ladders.rs2:81)',
            'warning: 1 connectors land off walkable land:',
            '  ladder (5, 5) op1 Climb-up -> (5, 6) L4 (ladders.rs2:62)',
            'warning: 2 connector ops with no landing, by what stopped them:',
            '  `@unhandled_stairs(loc_coord)` (stairs.rs2:41) does not move the player: 2',
            '    stairs (9, 9) op1, stairs (8, 8) op1',
            ...tail,
        ]);
    });

    test('lists the uncovered sites and the warnings', () => {
        const lines = formatReport({
            ...report,
            uncovered: ['tree:unnamed:0'],
            npcUncovered: ['npc:unnamed:0'],
            unpacked: { 'loc 9': 2 },
        });
        expect(lines.slice(2)).toEqual([
            'ERROR coverage: 1 sites outside every area:',
            '  tree:unnamed:0',
            'warning: 1 npc site outside every area:',
            '  npc:unnamed:0',
            'warning: placements with no config in the pack: loc 9 2',
            'connectors: 3 derived on 2 locs, 0 one-way, 0 underived',
            ...tail,
        ]);
    });

    test('counts the npc sites outside every area and lists the first ten', () => {
        const npcUncovered = Array.from({ length: 12 }, (_, i) => `npc:unnamed:${i}`);
        const lines = formatReport({ ...report, npcUncovered });
        expect(lines.slice(3)).toEqual([
            'warning: 12 npc sites outside every area, the first 10:',
            ...npcUncovered.slice(0, 10).map(id => `  ${id}`),
            'connectors: 3 derived on 2 locs, 0 one-way, 0 underived',
            ...tail,
        ]);
    });

    test('lists the quest and transport errors, warnings and notes, and failed says when to exit 1', () => {
        expect(failed(report)).toBe(false);
        const bad: BuildReport = {
            ...report,
            quests: { ...report.quests, unread: ['upass: `1` is not a varp (q.rs2:1)'], stale: ['ikov: not needed'] },
            transports: {
                ...report.transports,
                windows: ['ned (1, 2) -> port_sarim_to_crandor: `%dragonquest = ^x` (ned.rs2:4)'],
                underived: ['sailor (s.rs2:1): `while (true) {` (s.rs2:2): a loop is not followed'],
                unreached: ['boat.rs2:9'],
                staleOutOfScope: ['trawler.rs2:36'],
                unusedRoutes: ['crandor_to_port_sarim'],
                other: ['sailor -> karamja: other:`x = 1` (s.rs2:3)'],
                outOfScope: ['gliders (glider.rs2:7): a menu'],
            },
        };
        expect(formatReport(bad).slice(4)).toEqual([
            'quests: 68, 2 of them from gates.ts overrides (cog, ikov)',
            'ERROR quests: 1 journal calls or quests not read, with no override in gates.ts:',
            '  upass: `1` is not a varp (q.rs2:1)',
            'ERROR quests: 1 entries in gates.ts not needed:',
            '  ikov: not needed',
            'transports: 19 ship rows on 9 routes, 2 curated rows',
            'ERROR transports: 1 sail sites no npc op reaches (derive, curate or list them out of scope in gates.ts):',
            '  boat.rs2:9',
            'ERROR transports: 1 sail sites gates.ts lists out of scope are gone or now reached:',
            '  trawler.rs2:36',
            'warning: 1 sail scripts the walker could not finish:',
            '  sailor (s.rs2:1): `while (true) {` (s.rs2:2): a loop is not followed',
            'warning: 1 transport requirements in no other form:',
            '  sailor -> karamja: other:`x = 1` (s.rs2:3)',
            'sail paths left out as quest windows: 1',
            '  ned (1, 2) -> port_sarim_to_crandor: `%dragonquest = ^x` (ned.rs2:4)',
            'sail routes no npc sails: crandor_to_port_sarim',
            'transports out of scope (gates.ts): 1',
            '  gliders (glider.rs2:7): a menu',
            gatesLine,
            landingsLine,
            scriptedLine,
            teleportsLine,
            npcTeleportsLine,
            curatedLine,
        ]);
        expect(failed(bad)).toBe(true);
        for (const one of [
            { ...report, uncovered: ['bank:x'] },
            { ...report, quests: { ...report.quests, unread: ['x'] } },
            { ...report, quests: { ...report.quests, stale: ['x'] } },
            { ...report, transports: { ...report.transports, unreached: ['x'] } },
            { ...report, transports: { ...report.transports, staleOutOfScope: ['x'] } },
            { ...report, gates: { ...report.gates, unreviewed: ['x'] } },
            { ...report, gates: { ...report.gates, stale: ['x'] } },
            { ...report, gates: { ...report.gates, drifted: ['x'] } },
            { ...report, gates: { ...report.gates, invalid: ['x'] } },
            { ...report, gates: { ...report.gates, unnamed: ['x'] } },
            { ...report, scripted: { ...report.scripted, duplicates: ['x'] } },
            { ...report, unreached: { ...report.unreached, invalid: ['x'] } },
            { ...report, unreached: { ...report.unreached, stale: ['x'] } },
            { ...report, methods: { resolved: 5, errors: ['methods.ts x: no rock site holds (1, 2, 0)'] } },
        ])
            expect(failed(one)).toBe(true);
    });

    test('lists the stale EXPECTED_UNREACHED entries as an error', () => {
        const stale = {
            ...report,
            unreached: { pockets: [], expected: 0, invalid: [], stale: ['area isle (i.rs2:1)'] },
        };
        expect(formatReport(stale).slice(-2)).toEqual([
            'ERROR unreached: 1 areas.ts EXPECTED_UNREACHED entries no unreached site matches (reached now, or gone):',
            '  area isle (i.rs2:1)',
        ]);
        expect(failed(stale)).toBe(true);
    });

    test('lists the EXPECTED_UNREACHED entries naming no area or site as their own error', () => {
        const invalid = {
            ...report,
            unreached: {
                pockets: [],
                expected: 0,
                invalid: ['site rock (5, 6406, 0) (c.rs2:2): no site holds it'],
                stale: [],
            },
        };
        expect(formatReport(invalid).slice(-2)).toEqual([
            'ERROR unreached: 1 areas.ts EXPECTED_UNREACHED entries name no such area, or a site key no site or several sites hold (a typo?):',
            '  site rock (5, 6406, 0) (c.rs2:2): no site holds it',
        ]);
        expect(failed(invalid)).toBe(true);
    });

    test('the checks section: found and allowed by check, then what is left, invalid and stale, all errors', () => {
        expect(formatChecks(report.checks)).toEqual([
            'checks: unclaimed: 3 placed configs with a gather or processing trigger no rule claimed, 3 allowed by allow.ts UNCLAIMED_ALLOW',
            '  2 crop: 2.6',
            '  1 quest one-off',
            'checks: near-miss: 2 sites 1-3 tiles outside a leaf area not their own, 2 allowed by allow.ts NEAR_MISS_ALLOW',
            'checks: split: 0 same-config site pairs split across leaf areas with features within their SITE_RADIUS, 0 allowed by allow.ts SPLIT_ALLOW',
            'checks: stand: 0 stands cut off from most of their members or from a bank, 0 allowed by allow.ts STAND_ALLOW',
            'checks: moving: 1 fishing movement enums feeding several sites, or fishing sites whose spots move out of their area, 1 allowed by allow.ts MOVING_ALLOW',
        ]);
        expect(failed(report)).toBe(false);
        const bad = {
            ...report,
            checks: {
                ...report.checks,
                split: {
                    left: ['rock (1, 2, 0) and rock (3, 4, 0): rock:a:0 and rock:b:0, 2 tiles apart, both hold coal'],
                    allowed: 0,
                    invalid: ['rock (9, 9, 0) (maps/m0_0.jm2:1): rock (9, 9, 0): no site holds it'],
                    stale: ['rock (5, 6, 0) (maps/m0_0.jm2:2)'],
                },
            },
        };
        // Past the unclaimed check's three lines and near-miss's one.
        expect(formatChecks(bad.checks).slice(4)).toEqual([
            'checks: split: 1 same-config site pairs split across leaf areas with features within their SITE_RADIUS, 0 allowed by allow.ts SPLIT_ALLOW',
            'ERROR split: 1 same-config site pairs split across leaf areas with features within their SITE_RADIUS that allow.ts SPLIT_ALLOW does not allow:',
            '  rock (1, 2, 0) and rock (3, 4, 0): rock:a:0 and rock:b:0, 2 tiles apart, both hold coal',
            'ERROR split: 1 allow.ts SPLIT_ALLOW entries with a site key no site or several sites hold (a typo?):',
            '  rock (9, 9, 0) (maps/m0_0.jm2:1): rock (9, 9, 0): no site holds it',
            'ERROR split: 1 allow.ts SPLIT_ALLOW entries no finding matches (fixed now, or gone):',
            '  rock (5, 6, 0) (maps/m0_0.jm2:2)',
            'checks: stand: 0 stands cut off from most of their members or from a bank, 0 allowed by allow.ts STAND_ALLOW',
            'checks: moving: 1 fishing movement enums feeding several sites, or fishing sites whose spots move out of their area, 1 allowed by allow.ts MOVING_ALLOW',
        ]);
        for (const one of [
            { left: bad.checks.split.left, invalid: [], stale: [] },
            { left: [], invalid: bad.checks.split.invalid, stale: [] },
            { left: [], invalid: [], stale: bad.checks.split.stale },
        ])
            expect(failed({ ...report, checks: { ...report.checks, split: { ...one, allowed: 0 } } })).toBe(true);
    });

    test("the unclaimed check's invalid entries name configs, not site keys", () => {
        const invalid = ['loc nowhere (general_use/scripts/pickables.rs2:2): loc nowhere not placed'];
        const checks = { ...report.checks, unclaimed: { left: [], allowed: 0, invalid, stale: [] } };
        expect(formatChecks(checks).slice(1, 3)).toEqual([
            'ERROR unclaimed: 1 allow.ts UNCLAIMED_ALLOW entries naming no config, or a config no map places (a typo?):',
            `  ${invalid[0]}`,
        ]);
        expect(failed({ ...report, checks })).toBe(true);
    });

    test('the methods section: how many resolved, and an error per record that did not', () => {
        expect(formatMethods(report.methods)).toEqual(['methods: 6 resolved']);
        expect(formatMethods({ resolved: 5, errors: ['methods.ts x: no rock site holds (1, 2, 0)'] })).toEqual([
            'methods: 5 resolved',
            'ERROR methods: 1 records methods.ts does not resolve:',
            '  methods.ts x: no rock site holds (1, 2, 0)',
        ]);
    });

    test('lists the gate errors, warnings, unclear entries and quest windows; warnings alone do not fail', () => {
        const gates: BuildReport['gates'] = {
            ...report.gates,
            unreviewed: ['oploc1,newdoor (d.rs2:1): gate'],
            stale: ['oploc1,olddoor (d.rs2:9)'],
            drifted: ["oploc1,movedoor (m.rs2:3): the scan's proposal changed from 00000000; read the trigger again"],
            invalid: ['oploc1,chefdoor (c.rs2:4): the scan proposes side-effect'],
            unnamed: ['oploc1,x (x.rs2:2): quest:ball>=3'],
            unplaced: ['oploc1,ghost (g.rs2:1)'],
            other: ['oploc1,odd: other:`x = 1` (o.rs2:3)'],
            unclear: ['oploc1,maze (m.rs2:1): too many paths'],
            windows: ['oploc1,dragonshipgangplank_on (l.rs2:1): open only while the ship is bought'],
            skippedCheckers: ['~god_staff_checker (c.rs2:51): returns a staff under a cape check'],
            untimedQueues: ['`weakqueue(ferry_ride, 0)` (f.rs2:7)'],
        };
        expect(formatReport({ ...report, gates }).slice(-28)).toEqual([
            gatesLine,
            'ERROR gates: 1 candidates gates.ts does not review (confirm or reject each):',
            '  oploc1,newdoor (d.rs2:1): gate',
            'ERROR gates: 1 gates.ts entries the scan no longer finds:',
            '  oploc1,olddoor (d.rs2:9)',
            'ERROR gates: 1 gates.ts overrides whose scan proposal changed (read each trigger again):',
            "  oploc1,movedoor (m.rs2:3): the scan's proposal changed from 00000000; read the trigger again",
            'ERROR gates: 1 gates.ts entries malformed or at odds with the scan:',
            '  oploc1,chefdoor (c.rs2:4): the scan proposes side-effect',
            'ERROR gates: 1 quest stages no constant names:',
            '  oploc1,x (x.rs2:2): quest:ball>=3',
            'warning: 1 gates with no placed loc:',
            '  oploc1,ghost (g.rs2:1)',
            'warning: 1 gate requirements in no other form:',
            '  oploc1,odd: other:`x = 1` (o.rs2:3)',
            'warning: 1 *_checker procs not read as tool checkers (a script testing one reads as unread):',
            '  ~god_staff_checker (c.rs2:51): returns a staff under a cape check',
            'warning: 1 moving scripts queued with a delay or on the weak queue, run by the scan in the order queued and as if they ran:',
            '  `weakqueue(ferry_ride, 0)` (f.rs2:7)',
            "gates the scan can't settle (unclear): 1",
            '  oploc1,maze (m.rs2:1): too many paths',
            'quest windows, kept out of the fill: 1',
            '  oploc1,dragonshipgangplank_on (l.rs2:1): open only while the ship is bought',
            landingsLine,
            scriptedLine,
            teleportsLine,
            npcTeleportsLine,
            curatedLine,
        ]);
        expect(
            failed({
                ...report,
                gates: {
                    ...report.gates,
                    unplaced: ['x'],
                    other: ['y'],
                    unclear: ['z'],
                    skippedCheckers: ['w'],
                    untimedQueues: ['v'],
                },
            }),
        ).toBe(false);
    });

    test('counts the gate moves on objects, lists the underived rows by trigger, the landings off land, past a wait and stepped out of', () => {
        const landings: BuildReport['gates']['landings'] = {
            counts: { to: 1, landings: 2, opens: 3, underived: 3, windows: 1 },
            rolled: 0,
            unrolled: [],
            underived: [
                { trigger: 'oploc1,pipe', loc: 'pipe', tile: at(1, 1), reasons: ['no path moves (p.rs2:2)'] },
                {
                    trigger: 'oploc1,bridge',
                    loc: 'bridge',
                    tile: at(5, 5),
                    reasons: ['no tile on land reaches the loc'],
                },
                {
                    trigger: 'oploc1,bridge',
                    loc: 'bridge',
                    tile: at(5, 6),
                    reasons: ['no tile on land reaches the loc'],
                },
            ],
            offLand: [
                {
                    trigger: 'oploc1,rock',
                    loc: 'rock',
                    tile: at(9, 9),
                    stand: at(8, 9),
                    landing: at(10, 9),
                    at: 'r.rs2:7',
                },
            ],
            unlanded: [
                {
                    trigger: 'oploc1,rock',
                    loc: 'rock',
                    tile: at(9, 9),
                    stand: at(9, 8),
                    reasons: ['a (r.rs2:2)', 'b (r.rs2:3)'],
                },
            ],
            waited: [
                {
                    trigger: 'oploc1,pipe',
                    loc: 'pipe',
                    tile: at(1, 1),
                    stand: at(1, 0),
                    landing: at(1, 3),
                    waits: ['`%pipe_used >= map_clock` (p.rs2:5)'],
                },
            ],
            stepped: [
                {
                    trigger: 'oploc1,fence',
                    loc: 'fence',
                    tile: at(3, 3),
                    stand: at(3, 2),
                    landing: at(3, 3),
                    to: [at(3, 2), at(3, 4)],
                },
            ],
        };
        const lines = formatReport({ ...report, gates: { ...report.gates, landings } });
        expect(lines.slice(-18)).toEqual([
            'gate moves on objects: 1 to, 2 landings, 3 opens, 3 underived (rows; 1 quest windows left as they are); ' +
                '0 gate rows behind a roll',
            'warning: 3 gate rows on objects with no landing derived, by trigger:',
            '  oploc1,bridge: 2 (bridge (5, 5), bridge (5, 6))',
            '    no tile on land reaches the loc',
            '  oploc1,pipe: 1 (pipe (1, 1))',
            '    no path moves (p.rs2:2)',
            'warning: 1 gate landings off walkable land, left out:',
            '  oploc1,rock rock (9, 9) from (8, 9) -> (10, 9) (r.rs2:7)',
            'warning: 1 stands of gate rows with landings that give no landing, left out:',
            '  oploc1,rock rock (9, 9) from (9, 8): a (r.rs2:2); b (r.rs2:3)',
            'warning: 1 free gate landings reached past a wait only (a var against map_clock), read as free:',
            '  oploc1,pipe pipe (1, 1) from (1, 0) -> (1, 3): `%pipe_used >= map_clock` (p.rs2:5)',
            'warning: 1 gate landings on a tile of the loc itself, landed on the tiles stepped out to:',
            '  oploc1,fence fence (3, 3) from (3, 2) -> (3, 3): (3, 2), (3, 4)',
            scriptedLine,
            teleportsLine,
            npcTeleportsLine,
            curatedLine,
        ]);
        // Warnings: they do not fail the build.
        expect(failed({ ...report, gates: { ...report.gates, landings } })).toBe(false);
    });

    test('the scripted moves: rows and counts, duplicates of a connector (an error), then the unsettled by trigger', () => {
        const scripted: BuildReport['scripted'] = {
            rows: 3,
            counts: {
                triggers: { rows: 2, unsettled: 2 },
                locs: { rows: 2, unsettled: 6, duplicate: 1, door: 0, 'not-a-passage': 0 },
            },
            duplicates: ['oploc1,ladder ladder (5, 5) op1'],
            unsettled: [
                { trigger: 'oploc1,pit', loc: 'pit', tile: at(1, 1), reasons: ['`x` (p.rs2:2) is not known offline'] },
                ...[1, 2, 3, 4, 5].map(x => ({
                    trigger: 'oploc1,rope',
                    loc: 'rope',
                    tile: at(x, 9),
                    stand: at(x, 8),
                    reasons: [`lands on 2 tiles: (${x}, 10), (${x}, 11)`],
                })),
            ],
        };
        expect(formatScripted(scripted)).toEqual([
            'scripted moves: 3 crossing rows; triggers rows 2, unsettled 2; placed locs rows 2, unsettled 6, duplicate 1, door 0, not-a-passage 0',
            "ERROR scripted: 1 moves on a connector's loc and op, refused:",
            '  oploc1,ladder ladder (5, 5) op1',
            'warning: 6 scripted moves whose landing no bound run settles, by trigger:',
            '  oploc1,rope: 5 (rope (1, 9) from (1, 8), rope (2, 9) from (2, 8), rope (3, 9) from (3, 8), rope (4, 9) from (4, 8) and 1 more)',
            '    lands on 2 tiles: (1, 10), (1, 11)',
            '    lands on 2 tiles: (2, 10), (2, 11)',
            '    lands on 2 tiles: (3, 10), (3, 11)',
            '    lands on 2 tiles: (4, 10), (4, 11)',
            '    lands on 2 tiles: (5, 10), (5, 11)',
            '  oploc1,pit: 1 (pit (1, 1))',
            '    `x` (p.rs2:2) is not known offline',
        ]);
        expect(failed({ ...report, scripted })).toBe(true);
        expect(failed({ ...report, scripted: { ...scripted, duplicates: [] } })).toBe(false);
    });

    test('the dbrow teleports: rows, then the locs given none and the landings left out, as warnings', () => {
        const teleports: BuildReport['teleports'] = {
            rows: 2,
            unstood: [{ trigger: 'oploc1,_rc_exit_portal', config: 'portal', tile: at(4, 4) }],
            offLand: [{ trigger: 'oplocu,_rc_ruins', config: 'ruins', tile: at(1, 1), landing: at(9, 9) }],
        };
        expect(formatTeleports(teleports)).toEqual([
            'dbrow teleports: 2 crossing rows (gates.ts DBROW_TELEPORTS)',
            'warning: 1 dbrow teleport locs no tile on land is used from, no row:',
            '  oploc1,_rc_exit_portal portal (4, 4)',
            'warning: 1 dbrow teleport landings off walkable land, left out:',
            '  oplocu,_rc_ruins ruins (1, 1) -> (9, 9)',
        ]);
        expect(failed({ ...report, teleports })).toBe(false);
    });

    test('the npc teleports: rows, then the npcs and locs given none, the landings and ways back left out and other: requirements', () => {
        const npcTeleports: BuildReport['npcTeleports'] = {
            rows: 3,
            unstood: [{ trigger: 'opnpc3,wizard', config: 'wizard', tile: at(4, 4) }],
            offLand: [{ trigger: 'oploc1,portal', config: 'portal', tile: at(1, 1), landing: at(9, 9) }],
            unjoined: ['loc-op 1 portal (1, 1): other:came from hermit'],
            other: ['loc-op 1 portal: other:came from wizard'],
        };
        expect(formatNpcTeleports(npcTeleports)).toEqual([
            'npc teleports: 3 crossing rows (gates.ts NPC_TELEPORTS)',
            'warning: 1 npc teleport npcs and locs no tile on land is used from, no row:',
            '  opnpc3,wizard wizard (4, 4)',
            'warning: 1 npc teleport landings off walkable land, left out:',
            '  oploc1,portal portal (1, 1) -> (9, 9)',
            'warning: 1 npc teleport ways back to an npc no walk gets to the teleport of, no row:',
            '  loc-op 1 portal (1, 1): other:came from hermit',
            'warning: 1 npc teleport requirements in no other form:',
            '  loc-op 1 portal: other:came from wizard',
        ]);
        expect(failed({ ...report, npcTeleports })).toBe(false);
    });

    test('the curated crossings: rows, then the placements given none, the landings left out and those stepped out of', () => {
        const curated: BuildReport['curated'] = {
            rows: 2,
            unstood: [{ trigger: 'opnpc1,pilot', config: 'pilot', tile: at(4, 4) }],
            offLand: [{ trigger: 'oploc1,tree', config: 'tree', tile: at(1, 1), landing: at(9, 9) }],
            stepped: [
                { trigger: 'opheld1,whistle', config: 'zone', tile: at(2, 2), landing: at(5, 5), to: [at(5, 6)] },
            ],
        };
        expect(formatCurated(curated)).toEqual([
            'curated crossings: 2 crossing rows (gates.ts CURATED_CROSSINGS)',
            'warning: 1 curated crossing placements no tile on land is used from, no row:',
            '  opnpc1,pilot pilot (4, 4)',
            'warning: 1 curated crossing landings off walkable land, left out:',
            '  oploc1,tree tree (1, 1) -> (9, 9)',
            'warning: 1 curated crossing landings on a blocked tile, landed on the tiles stepped out to:',
            '  opheld1,whistle zone (2, 2) -> (5, 5): (5, 6)',
        ]);
        expect(failed({ ...report, curated })).toBe(false);
    });
});
